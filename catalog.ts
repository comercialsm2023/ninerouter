// The gateway's catalog entry and pi-ai's definition made from it: pure, so a test reads them.
import { type CatalogModel, GATEWAY_URL, NINEROUTER_API, NINEROUTER_PROVIDER } from "./contract.ts";

/** One entry of `GET /v1/models` as this plugin's catalog model: the gateway's own limits, prices and capabilities. */
export function catalogModel(entry: unknown): CatalogModel | undefined {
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
export function definitionOf(model: CatalogModel) {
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
