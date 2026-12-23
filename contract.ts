// The model provider kind (`ninerouter.router`): a 9router gateway at an address, its models the gateway's live
// catalog (`GET /v1/models`), its key the one in a file on the server (mode 600). Data only: every facet imports it.
import { editor, obj, str } from "@earendil-works/pi-roam/v1";
import { type ProviderTypeId, ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { ninerouterPlugin } from "./plugin.ts";

/** The pi-ai provider id of this kind's models: no pi-ai provider has this one. */
export const NINEROUTER_PROVIDER = "ninerouter" as ProviderTypeId;

/** The kind's provider name, as everyone let in sees it: a label, never the address. */
export const NINEROUTER_NAME = "9router";

/** The API every model of a 9router gateway speaks. */
export const NINEROUTER_API = "openai-completions";

/** A 9router gateway: its address (`…/v1`) and the file holding its API key on the server. */
export const NinerouterKind = ninerouterPlugin.thing("router", {
	implements: ModelProvider,
	version: 1,
	make: { atLeast: editor, for: "people" },
	ticks: {},
	input: obj({
		baseUrl: str({ min: 1, max: 2000 }),
		keyFile: str({ min: 1, max: 2000 }),
	}),
});

/** One model of the gateway's catalog, as pi-ai's definition needs it (the parts the gateway answers). */
export type CatalogModel = {
	readonly id: string;
	readonly name: string;
	readonly contextWindow: number;
	readonly maxTokens: number;
	readonly reasoning: boolean;
	readonly input: string[];
	readonly cost: { input: number; output: number; cacheRead: number; cacheWrite: number };
};
