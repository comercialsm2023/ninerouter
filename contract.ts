// The model provider kind (`ninerouter.router`): a 9router gateway at an address, its models the gateway's live
// catalog (`GET /v1/models`), its key the one in a file on the server (mode 600). It is seeded: one gateway, made by
// this plugin's own server code, never by a person's form. Data only: every facet imports it.
import { arr, bool, type IdOf, num, obj, type Static, str } from "@earendil-works/pi-roam/v1";
import { ModelProvider, type ProviderTypeId } from "@earendil-works/pi-roam/v1/providers";
import { ninerouterPlugin } from "./plugin.ts";

/** The pi-ai provider id of this kind's models: no pi-ai provider has this one. */
export const NINEROUTER_PROVIDER = "ninerouter" as ProviderTypeId;

/** The kind's provider name, as everyone let in sees it: a label, never the address. */
export const NINEROUTER_NAME = "9router";

/** The API every model of a 9router gateway speaks. */
export const NINEROUTER_API = "openai-completions";

/** The gateway this Pi uses: its address (`…/v1`) and the file holding its API key on the server. */
export const GATEWAY_URL = "https://debiandick.tail19f889.ts.net/v1";
export const GATEWAY_KEY_FILE = "/home/trixiedick/.config/9router/api-key";

/** A 9router gateway: seeded once, at Global. */
export const NinerouterKind = ninerouterPlugin.thing("router", {
	implements: ModelProvider,
	version: 1,
	seed: { name: "9router", input: {} },
	ticks: {},
});

/** The gateway itself: seeded once, so its id is the one thing of the kind. */
export type RouterId = IdOf<typeof NinerouterKind>;
export const RouterId = str<RouterId>();

/**
 * One model of the gateway's catalog, as pi-ai's definition needs it (the parts the gateway answers). Stored with the
 * catalog: a gateway that answers nothing at boot still lists the models it listed last.
 */
export const StoredModel = obj({
	id: str(),
	name: str(),
	contextWindow: num(),
	maxTokens: num(),
	reasoning: bool(),
	input: arr(str()),
	cost: obj({ input: num(), output: num(), cacheRead: num(), cacheWrite: num() }),
});
export type CatalogModel = Static<typeof StoredModel>;

/** A gateway's catalog as it is kept: its models and when they were last fetched (`0`: never). */
export const StoredCatalog = obj({ fetchedAt: num(), models: arr(StoredModel) });
export type StoredCatalog = Static<typeof StoredCatalog>;
