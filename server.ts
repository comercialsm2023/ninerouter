// The model provider kind on the server: the gateway's catalog from `GET /v1/models`, fetched on its first live
// generation and then when it is due (`fetchedAt + REFRESH_MS`, a failure retried after `RETRY_MS`), kept in the thing's
// own value so a gateway that answers nothing at boot still lists what it listed last. Every model speaks
// `openai-completions` at the gateway's address. The key is read from its file on the server for each request, never
// stored here.
import { readFile } from "node:fs/promises";
import {
	type Ctx,
	constant,
	defineFacet,
	type EpochMs,
	invalid,
	type JsonValue,
	method,
	nul,
	obj,
	type PiRoamPrincipal,
	reportError,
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
	CheckSchedule,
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
	type RouterId,
	RouterId as RouterIdSchema,
	StoredCatalog,
} from "./contract.ts";
import { ninerouterPlugin } from "./plugin.ts";

/** How long a fetched catalog is good for (pi-endpoints and pi.dev's catalogs use four hours). */
const REFRESH_MS = 4 * 60 * 60_000;

/** How long after a failed fetch the next one waits. */
const RETRY_MS = 15 * 60_000;

/** How long a fetch may take before it counts as failed. */
const TIMEOUT_MS = 15_000;

/** A gateway's catalog as it is kept. */
const CatalogValue = ninerouterPlugin.thingValue(NinerouterKind, "models", {
	version: 1,
	schema: StoredCatalog,
	empty: { fetchedAt: 0, models: [] },
});

/** A gateway's prompt cache settings. */
const PromptCacheValue = ninerouterPlugin.thingValue(NinerouterKind, "prompt-cache", {
	version: 1,
	schema: PromptCache,
	empty: DEFAULT_PROMPT_CACHE,
});

/** One gateway's catalog and the request definitions made from it. */
const Gateway = ninerouterPlugin.local("gateway", {
	version: 1,
	params: { router: RouterIdSchema },
	members: {
		rows: ModelRows,
		refreshedAt: ModelsRefreshedAt,
		catalog: ModelCatalog,
		definition: method(obj({ model: ModelId }), unknown()),
		refresh: method(obj({}), nul()),
	},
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
	const levels = Array.isArray(model.thinking_levels)
		? model.thinking_levels.filter((level): level is string => typeof level === "string")
		: [];
	return {
		id,
		name: id,
		ownedBy: typeof model.owned_by === "string" ? model.owned_by : "",
		contextWindow: number(model.context_length) ?? number(capabilities.contextWindow) ?? 0,
		maxTokens: number(model.max_completion_tokens) ?? number(capabilities.maxOutput) ?? 0,
		reasoning: capabilities.reasoning === true,
		input: [
			"text",
			...(capabilities.vision === true ? ["image"] : []),
			...(capabilities.pdf === true ? ["pdf"] : []),
		],
		levels,
		canDisable: capabilities.thinkingCanDisable === true,
		tools: capabilities.tools === true,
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
		const response = await fetch(address, {
			headers: { authorization: `Bearer ${key}` },
			signal: AbortSignal.timeout(TIMEOUT_MS),
		});
		if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
		body = await response.json();
	} catch (error) {
		throw invalid("args", `ninerouter: ${address} answered nothing usable (${String(error)})`);
	}
	const data = (body as { data?: unknown }).data;
	if (!Array.isArray(data)) throw invalid("args", `ninerouter: ${address} answered no model list`);
	return data.map(catalogModel).filter((model): model is CatalogModel => model !== undefined);
}

/** pi-ai's thinking levels, in the order the gateway names them too. */
const LEVELS = ["minimal", "low", "medium", "high", "xhigh", "max"] as const;

/**
 * The model's thinking levels as pi-ai's map: a level the gateway serves maps to the gateway's own name for it, one it
 * does not is `null` (unsupported), and `off` is unsupported where the gateway cannot turn thinking off. `undefined`
 * where the gateway names none: pi-ai's provider defaults then apply.
 */
function thinkingOf(model: CatalogModel) {
	if (model.levels.length === 0) return undefined;
	const map: Record<string, string | null> = {};
	for (const level of LEVELS) map[level] = model.levels.includes(level) ? level : null;
	if (model.canDisable === true || model.levels.includes("none")) map.off = model.canDisable === true ? "none" : null;
	else map.off = null;
	return map;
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
		// pi-ai takes `text` and `image` only.
		input: model.input.filter((one) => one !== "pdf"),
		cost: model.cost,
		contextWindow: model.contextWindow,
		maxTokens: model.maxTokens,
		...(thinkingOf(model) === undefined ? {} : { thinkingLevelMap: thinkingOf(model) }),
		// The gateway's own routes: a combo is a model that picks a provider, worth naming in a list.
		...(model.ownedBy === "combo" ? { label: "combo" } : {}),
	};
}

/** A model as a picker lists it. */
function summary({ id, name, reasoning, contextWindow, cost }: CatalogModel): ModelInfo {
	return { model: id as ModelId, name, reasoning, contextWindow, cost };
}

/** The definitions of this kind's models, for pi-ai to build each request's model from. */
const DEFINITIONS: ModelDefinitionSource = {
	kind: NinerouterKind.name,
	definition: async (provider, model, ctx) => {
		const gateway = await ctx.get(Gateway, { router: provider as string as RouterId });
		return ((await gateway.definition({ model }, ctx)) ?? undefined) as JsonValue | undefined;
	},
	typed: async () => [],
};

export default defineFacet((host, self) => {
	host.serve(Gateway, ({ router }, object) => {
		const saved = CatalogValue.at(object, router);
		const schedule = new CheckSchedule();
		let failed = false;
		/** When the next fetch is due: at once with nothing kept, else `REFRESH_MS` after the last one. */
		const dueAt = () => {
			if (failed) return Date.now() + RETRY_MS;
			const { fetchedAt } = saved.value.value;
			return fetchedAt === 0 ? 0 : fetchedAt + REFRESH_MS;
		};
		const plan = () => schedule.dueAt(dueAt());
		const fetchAndSave = async (ctx: Ctx<PiRoamPrincipal>) => {
			const models = await fetchCatalog();
			await saved.update(() => ({ fetchedAt: Date.now(), models }), ctx);
		};
		object.onLive(async (ctx) => {
			plan();
			await schedule.run(async () => {
				if (dueAt() <= Date.now()) {
					try {
						await fetchAndSave(ctx);
						failed = false;
					} catch (error) {
						// The last good catalog stays: a gateway that answers nothing loses no model.
						if (ctx.abortSignal?.aborted === true) return;
						reportError("ninerouter: catalog refresh failed", error, ctx);
						failed = true;
					}
				}
				plan();
			}, ctx);
		});
		return {
			rows: modelRows(
				object,
				object.derive([saved.value], ([catalog]) => catalog.models.map(summary)),
			),
			refreshedAt: object.derive(
				[saved.value],
				([{ fetchedAt, models }]): ModelsRefreshedAt =>
					fetchedAt === 0
						? models.length === 0
							? { kind: "never" }
							: { kind: "none" }
						: { kind: "refreshed", at: fetchedAt as EpochMs },
			),
			catalog: constant<ModelCatalog>({ kind: "listed" }),
			definition: async ({ model }) => {
				const found = saved.value.value.models.find((one) => one.id === model);
				return found === undefined ? null : (definitionOf(found) as JsonValue);
			},
			refresh: async (_args, ctx) => {
				await fetchAndSave(ctx);
				failed = false;
				plan();
				return null;
			},
		};
	});

	thingServer(host, NinerouterKind, {
		values: [PromptCacheValue, CatalogValue],
		implement: ({ thing, self: object }) => {
			const gateway = object.get(Gateway, { router: thing });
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
				// The whole gateway: its own API, with its key, on its address only.
				call: async ({ method, path, body }, _ctx) => {
					const origin = GATEWAY_URL.replace(/\/v1\/*$/, "");
					if (path.startsWith("/api/") === false && path.startsWith("/v1/") === false)
						throw invalid("args", "ninerouter: a path under /api/ or /v1/ of the gateway");
					const key = (await readFile(GATEWAY_KEY_FILE, "utf8")).trim();
					const response = await fetch(`${origin}${path}`, {
						method,
						headers: {
							authorization: `Bearer ${key}`,
							...(body === undefined ? {} : { "content-type": "application/json" }),
						},
						...(body === undefined ? {} : { body: JSON.stringify(body) }),
						signal: AbortSignal.timeout(120_000),
					});
					const type = response.headers.get("content-type") ?? "text/plain";
					if (type.includes("json") || type.startsWith("text/"))
						return {
							status: response.status,
							body: type.includes("json") ? await response.json() : await response.text(),
						} as JsonValue;
					return {
						status: response.status,
						mimeType: type,
						base64: Buffer.from(await response.arrayBuffer()).toString("base64"),
					} as JsonValue;
				},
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
