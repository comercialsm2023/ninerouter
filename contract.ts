// The model provider kind (`ninerouter.router`): a 9router gateway at an address, its models the gateway's live
// catalog (`GET /v1/models`), its key the one in a file on the server (mode 600) or one a person typed into the vault.
// It is seeded: one gateway, made by this plugin's own server code, never by a person's form; its fields are its
// page's. Data only: every facet imports it.
import {
	admin,
	arr,
	bool,
	type IdOf,
	method,
	num,
	obj,
	oneOf,
	opt,
	participant,
	type Static,
	str,
	unknown,
} from "@earendil-works/pi-roam/v1";
import { ModelProvider, type ProviderTypeId } from "@earendil-works/pi-roam/v1/providers";
import { messages } from "./messages.ts";
import { ninerouterPlugin } from "./plugin.ts";

/** The pi-ai provider id of this kind's models: no pi-ai provider has this one (9router's own table key). */
export const NINEROUTER_PROVIDER = "9router" as ProviderTypeId;

/** The kind's provider name, as everyone let in sees it: a label, never the address. */
export const NINEROUTER_NAME = "9router";

/** The API every model of a 9router gateway speaks, as 9router's own `connect` writes it for pi. */
export const NINEROUTER_API = "openai-completions";

/** Where the gateway this Pi starts from lives, and the file its key may be in until one is typed into the vault. */
export const GATEWAY_URL = "https://debiandick.tail19f889.ts.net/v1";
export const GATEWAY_KEY_FILE = "/home/trixiedick/.config/9router/api-key";

/** A form upload: text fields and files (their bytes in base64), for the gateway's `multipart/form-data` routes. */
export const Multipart = obj({
	fields: opt(arr(obj({ name: str(), value: str() }))),
	files: arr(obj({ field: str(), name: str(), base64: str(), type: opt(str()) })),
});

/** A 9router gateway: seeded once, at Global. */
export const NinerouterKind = ninerouterPlugin.thing("router", {
	implements: ModelProvider,
	version: 1,
	seed: { name: "9router", input: {} },
	methods: {
		/**
		 * Calls the gateway's own API (`path` under `/api/` or `/v1/` of its address, any method, `body` as JSON): the
		 * whole gateway, not only its models. Answers `{ status, body }`, or `{ status, mimeType, base64 }` when the
		 * answer is not text.
		 */
		call: method(
			obj({
				method: oneOf("GET", "POST", "PUT", "PATCH", "DELETE"),
				path: str({ min: 1, max: 2000 }),
				body: opt(unknown()),
				multipart: opt(Multipart),
			}),
			unknown(),
		),
	},
	ticks: {
		control: {
			label: messages.message("tickControl"),
			// Agents write on the gateway (the owner's choice); among people only an Admin.
			atLeast: { people: admin, agents: participant },
			gives: ["call"],
		},
	},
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
	/** The connection or combo it comes through (`owned_by`); `combo` is one of the gateway's own routes. */
	ownedBy: str(),
	contextWindow: num(),
	maxTokens: num(),
	reasoning: bool(),
	/** pi-ai's input modalities the gateway says it takes: `text`, `image`, `pdf`. */
	input: arr(str()),
	/** The thinking levels the gateway says it serves (`low`, `medium`, `high`, …), as it names them. */
	levels: arr(str()),
	/** false: the gateway cannot turn thinking off for it. */
	canDisable: bool(),
	tools: bool(),
	cost: obj({ input: num(), output: num(), cacheRead: num(), cacheWrite: num() }),
});
export type CatalogModel = Static<typeof StoredModel>;

/** A gateway's catalog as it is kept: its models and when they were last fetched (`0`: never). */
export const StoredCatalog = obj({ fetchedAt: num(), models: arr(StoredModel) });
export type StoredCatalog = Static<typeof StoredCatalog>;
