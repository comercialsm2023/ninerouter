// The model provider kind on the server: the gateway's catalog from `GET /v1/models`, fetched when the Pi starts and
// on its Refresh, and every model's definition for pi-ai (they all speak `openai-completions` at the gateway's
// address). The key is read from its file on the server for each request, never stored here.
import { readFile } from "node:fs/promises";
import {
	constant,
	defineFacet,
	type EpochMs,
	invalid,
	type JsonValue,
	method,
	obj,
	reportError,
	sleep,
	unknown,
} from "@earendil-works/pi-roam/v1";
import {
	DEFAULT_PROMPT_CACHE,
	ModelCatalog,
	ModelId,
	type ModelInfo,
	type ModelProviderInfo,
	ModelsRefreshedAt,
	PromptCache,
} from "@earendil-works/pi-roam/v1/providers";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import {
	type ModelDefinitionSource,
	ModelDefinitions,
	ModelRows,
	modelRows,
	setPromptCache,
} from "@earendil-works/pi-roam/v1/server/providers";
import {
	type CatalogModel,
	GATEWAY_KEY_FILE,
	GATEWAY_URL,
	NINEROUTER_API,
	NINEROUTER_NAME,
	NINEROUTER_PROVIDER,
	NinerouterKind,
} from "./contract.ts";
import { ninerouterPlugin } from "./plugin.ts";

/** How often the catalog is fetched again. */
const REFRESH_MS = 30 * 60_000;

/** The gateway's models and when they were last fetched (`at`: `null`, never). */
type Listing = { readonly models: readonly CatalogModel[]; readonly at: EpochMs | null };

/** The gateway as this plugin serves it: its model list, when it was fetched, and how to fetch it now. */
const Gateway = ninerouterPlugin.local("gateway", {
	version: 1,
	params: {},
	members: {
		rows: ModelRows,
		refreshedAt: ModelsRefreshedAt,
		catalog: ModelCatalog,
		definition: method(obj({ model: ModelId }), unknown()),
		refresh: method(obj({})),
	},
});

/** A gateway's prompt cache settings. */
const PromptCacheValue = ninerouterPlugin.thingValue(NinerouterKind, "prompt-cache", {
	version: 1,
	schema: PromptCache,
	empty: DEFAULT_PROMPT_CACHE,
});

/** One entry of `GET /v1/models` as this plugin's catalog model: the gateway's own limits, prices and capabilities. */
function catalogModel(entry: unknown): CatalogModel | undefined {
	if (typeof entry !== "object" || entry === null) return undefined;
	const model = entry as Record<string, unknown>;
	const id = model.id;
	if (typeof id !== "string" || id === "") return undefined;
	const capabilities = (model.capabilities ?? {}) as Record<string, unknown>;
	const pricing = (model.pricing ?? {}) as Record<string, unknown>;
	const number = (value: unknown): number | undefined => (typeof value === "number" ? value : undefined);
	return {
		id,
		name: id,
		contextWindow: number(model.context_length) ?? number(capabilities.contextWindow) ?? 0,
		maxTokens: number(model.max_completion_tokens) ?? number(capabilities.maxOutput) ?? 0,
		reasoning: capabilities.reasoning === true,
		input: capabilities.vision === true ? ["text", "image"] : ["text"],
		cost: {
			input: number(pricing.input) ?? 0,
			output: number(pricing.output) ?? 0,
			cacheRead: number(pricing.cached) ?? 0,
			cacheWrite: number(pricing.cache_creation) ?? 0,
		},
	};
}

/** Reads a gateway's catalog: its key from the server's file, its models from `GET <baseUrl>/models`. */
async function fetchCatalog(): Promise<CatalogModel[]> {
	const key = (await readFile(GATEWAY_KEY_FILE, "utf8")).trim();
	const address = `${GATEWAY_URL.replace(/\/+$/, "")}/models`;
	let body: unknown;
	try {
		const response = await fetch(address, { headers: { authorization: `Bearer ${key}` } });
		if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
		body = await response.json();
	} catch (error) {
		throw invalid("args", `ninerouter: ${address} answered nothing usable (${String(error)})`);
	}
	const data = (body as { data?: unknown }).data;
	if (!Array.isArray(data)) throw invalid("args", `ninerouter: ${address} answered no model list`);
	return data.map(catalogModel).filter((model): model is CatalogModel => model !== undefined);
}

/** The gateway's models as pi-ai's definition: every one speaks `openai-completions` at the gateway's address. */
function definitionOf(model: CatalogModel) {
	return {
		id: model.id,
		name: model.name,
		api: NINEROUTER_API,
		provider: NINEROUTER_PROVIDER,
		baseUrl: GATEWAY_URL,
		reasoning: model.reasoning,
		input: model.input,
		cost: model.cost,
		contextWindow: model.contextWindow,
		maxTokens: model.maxTokens,
	};
}

/** A model as a picker lists it. */
function summary({ id, name, reasoning, contextWindow, cost }: CatalogModel): ModelInfo {
	return { model: id as ModelId, name, reasoning, contextWindow, cost };
}

/** The definitions of this kind's models, for pi-ai to build each request's model from. */
const DEFINITIONS: ModelDefinitionSource = {
	kind: NinerouterKind.name,
	definition: async (_thing, model, ctx) => {
		const gateway = await ctx.get(Gateway, {});
		return ((await gateway.definition({ model }, ctx)) ?? undefined) as JsonValue | undefined;
	},
	typed: async () => [],
};

export default defineFacet((host, self) => {
	host.serve(Gateway, (_params, object) => {
		const listing = object.writable<Listing>({ models: [], at: null });
		const check = async () => {
			const models = await fetchCatalog();
			listing.set({ models, at: Date.now() as EpochMs });
		};
		// The catalog when the object goes live, then every 30 minutes; a failed fetch keeps the last list.
		object.onLive(async (ctx) => {
			for (;;) {
				try {
					await check();
				} catch (error) {
					reportError("ninerouter: catalog fetch failed", error);
				}
				await sleep(REFRESH_MS, ctx);
			}
		});
		return {
			rows: modelRows(
				object,
				object.derive([listing], ([{ models }]) => models.map(summary)),
			),
			refreshedAt: object.derive(
				[listing],
				([{ models, at }]): ModelsRefreshedAt =>
					at !== null ? { kind: "refreshed", at } : models.length === 0 ? { kind: "never" } : { kind: "none" },
			),
			catalog: constant<ModelCatalog>({ kind: "listed" }),
			definition: async ({ model }) => {
				const found = listing.value.models.find((one) => one.id === model);
				return found === undefined ? null : (definitionOf(found) as JsonValue);
			},
			refresh: async () => {
				await check();
				return null;
			},
		};
	});

	thingServer(host, NinerouterKind, {
		values: [PromptCacheValue],
		implement: ({ thing, self: object }) => {
			const gateway = object.get(Gateway, {});
			const promptCache = PromptCacheValue.at(object, thing);
			return {
				info: constant<ModelProviderInfo>({
					providerType: NINEROUTER_PROVIDER,
					providerName: NINEROUTER_NAME,
					method: "api_key",
					status: "signedIn",
					catalog: { kind: "listed" },
				}),
				// Read whole: a picker shows every model its gateway offers.
				models: object.list("models", gateway.rows).value,
				// One request's auth: the gateway's key, read from its file on the server each time.
				authorize: async () => ({
					auth: { apiKey: (await readFile(GATEWAY_KEY_FILE, "utf8")).trim() },
				}),
				signInAgain: async () => {
					throw invalid("args", "ninerouter: a gateway's key is its file's: edit it on the server");
				},
				modelsRefreshedAt: gateway.refreshedAt,
				refreshModels: (_args, ctx) => gateway.refresh({}, ctx),
				promptCache: promptCache.value,
				setPromptCache: (change, ctx) => setPromptCache(promptCache, change, ctx),
			};
		},
	});

	self.contribute(ModelDefinitions, [DEFINITIONS]);
});
