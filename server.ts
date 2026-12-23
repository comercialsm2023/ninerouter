// The model provider kind on the server: the gateway's address and key file per thing, and its models from the
// gateway's live catalog (`GET /v1/models`), refreshed by `refreshModels` and once when the provider is made.
import { readFile } from "node:fs/promises";
import {
	constant,
	defineFacet,
	type EpochMs,
	invalid,
	method,
	obj,
	str,
	ThingId,
	type Tx,
} from "@earendil-works/pi-roam/v1";
import {
	DEFAULT_PROMPT_CACHE,
	type ModelId,
	type ModelInfo,
	type ModelProviderInfo,
	type ModelsRefreshedAt,
	PromptCache,
} from "@earendil-works/pi-roam/v1/providers";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import {
	type ModelDefinitionSource,
	ModelDefinitions,
	modelRows,
	setPromptCache,
} from "@earendil-works/pi-roam/v1/server/providers";
import { type CatalogModel, NINEROUTER_API, NINEROUTER_NAME, NINEROUTER_PROVIDER, NinerouterKind } from "./contract.ts";
import { ninerouterPlugin } from "./plugin.ts";

/** Each gateway: its address, its key file, and its catalog as the gateway last answered (JSON). */
const Gateways = ninerouterPlugin.table("gateways", {
	version: 1,
	columns: { thing: ThingId, baseUrl: str(), keyFile: str(), catalog: str() },
	key: ["thing"],
});

/** The gateways as the server reads them: one row per gateway, and its catalog's JSON. */
const GatewayStore = ninerouterPlugin.local("gateways-store", {
	version: 1,
	params: {},
	members: {
		put: method(obj({ thing: ThingId, baseUrl: str(), keyFile: str(), catalog: str() })),
		get: method(obj({ thing: ThingId }), obj({ baseUrl: str(), keyFile: str(), catalog: str() })),
		remove: method(obj({ thing: ThingId })),
	},
});

/** A gateway's catalog, as it last answered (the thing's live copy, which its model list follows). */
const Catalog = ninerouterPlugin.thingValue(NinerouterKind, "catalog", { version: 1, schema: str(), empty: "" });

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
async function fetchCatalog(baseUrl: string, keyFile: string): Promise<CatalogModel[]> {
	const key = (await readFile(keyFile.trim(), "utf8")).trim();
	const address = `${baseUrl.replace(/\/+$/, "")}/models`;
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
function definitionOf(baseUrl: string, model: CatalogModel) {
	return {
		id: model.id,
		name: model.name,
		api: NINEROUTER_API,
		provider: NINEROUTER_PROVIDER,
		baseUrl,
		reasoning: model.reasoning,
		input: model.input,
		cost: model.cost,
		contextWindow: model.contextWindow,
		maxTokens: model.maxTokens,
	};
}

/** The catalog's JSON as this plugin reads it: the gateway's models, in its own order. */
function parse(text: string): CatalogModel[] {
	if (text === "") return [];
	try {
		const list = JSON.parse(text) as CatalogModel[];
		return Array.isArray(list) ? list : [];
	} catch {
		return [];
	}
}

/** A model as a picker lists it. */
function summary({ id, name, reasoning, contextWindow, cost }: CatalogModel): ModelInfo {
	return { model: id as ModelId, name, reasoning, contextWindow, cost };
}

/** The definitions of this kind's models, for pi-ai to build each request's model from. */
const DEFINITIONS: ModelDefinitionSource = {
	kind: NinerouterKind.name,
	definition: async (thing, model, ctx) => {
		const row = await (await ctx.get(GatewayStore, {})).get({ thing }, ctx);
		const found = parse(row.catalog).find((one) => one.id === model);
		return found === undefined ? undefined : definitionOf(row.baseUrl, found);
	},
	typed: async () => [],
};

export default defineFacet((host, self) => {
	host.serve(GatewayStore, (_params, object) => {
		const gateways = object.table(Gateways);
		const read = (thing: ThingId, tx: Tx) => tx.get(gateways, { thing });
		return {
			put: ({ thing, baseUrl, keyFile, catalog }, ctx) =>
				object.tx(async (tx) => {
					tx.put(gateways, { thing, baseUrl, keyFile, catalog });
					return null;
				}, ctx),
			get: async ({ thing }, ctx) =>
				object.tx(async (tx) => {
					const row = await read(thing, tx);
					if (row === undefined) throw invalid("args", `ninerouter: no gateway stored for ${thing}`);
					return { baseUrl: row.baseUrl, keyFile: row.keyFile, catalog: row.catalog };
				}, ctx),
			remove: ({ thing }, ctx) =>
				object.tx(async (tx) => {
					tx.delete(gateways, { thing });
					return null;
				}, ctx),
		};
	});

	thingServer(host, NinerouterKind, {
		values: [Catalog, PromptCacheValue],
		implement: ({ thing, self: object }) => {
			const store = object.get(GatewayStore, {});
			const catalog = Catalog.at(object, thing);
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
				models: object.list(
					"models",
					modelRows(
						object,
						object.derive([catalog.value], ([text]) => parse(text).map(summary)),
					),
				).value,
				// One request's auth: the gateway's key, read from its file on the server each time.
				authorize: async (_args, ctx) => {
					const { keyFile } = await store.get({ thing }, ctx);
					return { auth: { apiKey: (await readFile(keyFile.trim(), "utf8")).trim() } };
				},
				signInAgain: async () => {
					throw invalid("args", "ninerouter: a gateway's key is its file's: edit it on the server");
				},
				modelsRefreshedAt: object.derive(
					[catalog.value],
					([text]): ModelsRefreshedAt =>
						text === "" ? { kind: "never" } : { kind: "refreshed", at: Date.now() as EpochMs },
				),
				refreshModels: async (_params, ctx) => {
					const { baseUrl, keyFile } = await store.get({ thing }, ctx);
					const list = await fetchCatalog(baseUrl, keyFile);
					await catalog.update(() => JSON.stringify(list), ctx);
					await store.put({ thing, baseUrl, keyFile, catalog: JSON.stringify(list) }, ctx);
					return null;
				},
				promptCache: promptCache.value,
				setPromptCache: (change, ctx) => setPromptCache(promptCache, change, ctx),
			};
		},
		making: async ({ thing, input }, ctx) => {
			const { baseUrl, keyFile } = input;
			const list = await fetchCatalog(baseUrl, keyFile);
			await (await ctx.get(GatewayStore, {})).put({ thing, baseUrl, keyFile, catalog: JSON.stringify(list) }, ctx);
		},
		deleted: async (thing, ctx) => {
			await (await ctx.get(GatewayStore, {})).remove({ thing }, ctx);
		},
	});

	self.contribute(ModelDefinitions, [DEFINITIONS]);
});
