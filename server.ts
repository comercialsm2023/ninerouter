// The model provider kind on the server: the gateway's address and key file per thing, and its models from the
// gateway's live catalog (`GET /v1/models`), refreshed by `refreshModels` and once when the provider is made.
import { readFile } from "node:fs/promises";
import { constant, defineFacet, invalid, json, method, obj, opt, str, ThingId, type Tx } from "@earendil-works/pi-roam/v1";
import { DEFAULT_PROMPT_CACHE, PromptCache } from "@earendil-works/pi-roam/v1/providers";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { ModelDefinitions } from "@earendil-works/pi-roam/v1/server/providers";
import { type CatalogModel, NINEROUTER_API, NINEROUTER_NAME, NINEROUTER_PROVIDER, NinerouterKind } from "./contract.ts";
import { ninerouterPlugin } from "./plugin.ts";

/** Each gateway's address and key file. */
const Gateways = ninerouterPlugin.table("gateways", {
	version: 1,
	columns: { thing: ThingId, baseUrl: str(), keyFile: str() },
	key: ["thing"],
});

/** The store of the gateways (server code of this plugin). */
const GatewayStore = ninerouterPlugin.local("gateways-store", {
	version: 1,
	params: {},
	members: {
		put: method(obj({ thing: ThingId, baseUrl: str(), keyFile: str() })),
		get: method(obj({ thing: ThingId }), obj({ baseUrl: str(), keyFile: str() })),
		remove: method(obj({ thing: ThingId })),
	},
});

/** A gateway's catalog as JSON (its models, in the gateway's own order). */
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

export default defineFacet((host) => {
	host.serve(GatewayStore, (_params, object) => {
		const gateways = object.table(Gateways);
		const read = (thing: ThingId, tx: Tx) => tx.get(gateways, { thing });
		return {
			put: ({ thing, baseUrl, keyFile }, ctx) =>
				object.tx(async (tx) => {
					tx.put(gateways, { thing, baseUrl, keyFile });
					return null;
				}, ctx),
			get: async ({ thing }, ctx) =>
				object.tx(async (tx) => {
					const row = await read(thing, tx);
					if (row === undefined) throw invalid("args", `ninerouter: no gateway stored for ${thing}`);
					return { baseUrl: row.baseUrl, keyFile: row.keyFile };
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
			const models = (): CatalogModel[] => {
				const text = catalog.value;
				if (text === "") return [];
				try {
					return JSON.parse(text) as CatalogModel[];
				} catch {
					return [];
				}
			};
			const gateway = () => store.get({ thing });
			return {
				info: constant({
					providerType: NINEROUTER_PROVIDER,
					providerName: NINEROUTER_NAME,
					method: "api_key" as const,
					status: "signedIn" as const,
					catalog: constant({ kind: "listed" as const }),
				}),
				// Read whole: the gateway's catalog, as it last answered.
				models: () =>
					models().map(({ id, name, reasoning, contextWindow, cost }) => ({
						model: id,
						name,
						reasoning,
						contextWindow,
						cost,
					})),
				// One request's auth: the gateway's key, read from its file on the server each time.
				authorize: async () => {
					const { keyFile } = await gateway();
					return { auth: { apiKey: (await readFile(keyFile.trim(), "utf8")).trim() } };
				},
				signInAgain: async () => {
					throw invalid("args", "ninerouter: a gateway's key is its file's: edit it on the server");
				},
				modelsRefreshedAt: () => (models().length === 0 ? constant({ kind: "never" as const }) : constant({ kind: "refreshed" as const, at: Date.now() })),
				refreshModels: async (_params, ctx) => {
					const { baseUrl, keyFile } = await gateway();
					const list = await fetchCatalog(baseUrl, keyFile);
					await catalog.update(() => JSON.stringify(list), ctx);
					return null;
				},
				promptCache: () => promptCache.value,
				setPromptCache: (change, ctx) =>
					promptCache.update(
						(current) => ({ retention: change.retention ?? current.retention, warm: change.warm ?? current.warm }),
						ctx,
					),
				// One request's auth is a value; the models' definitions follow the catalog the gateway answered.
				__gateway: gateway,
			};
		},
		making: async ({ thing, input }, ctx) => {
			const baseUrl = input.baseUrl;
			const keyFile = input.keyFile;
			if (typeof baseUrl !== "string" || typeof keyFile !== "string") {
				throw invalid("args", "ninerouter: a gateway is made with its address and its key file");
			}
			const list = await fetchCatalog(baseUrl, keyFile);
			await (await ctx.get(GatewayStore, {})).put({ thing, baseUrl, keyFile }, ctx);
			await Catalog.at(ctx.get(NinerouterKind, {}), thing).update(() => JSON.stringify(list), ctx);
		},
		deleted: async (thing, ctx) => {
			await (await ctx.get(GatewayStore, {})).remove({ thing }, ctx);
		},
	});

	self.contribute(ModelDefinitions, [
		{
			kind: NinerouterKind.name,
			definition: async (thing, model, ctx) => {
				const { baseUrl } = await (await ctx.get(GatewayStore, {})).get({ thing });
				const text = Catalog.at(ctx.get(NinerouterKind, {}), thing).value;
				const found = (text === "" ? [] : (JSON.parse(text) as CatalogModel[])).find((one) => one.id === model);
				return found === undefined ? undefined : definitionOf(baseUrl, found);
			},
			typed: async () => [],
		},
	]);
});
