// The model provider kind on a session's worker: pi-ai's own `openai-completions` provider, since a 9router gateway
// speaks that API at its address (the key and address of one request come from the server), and the agents' one tool
// over the gateway's own API (`call`, granted by the kind's `control` tick): the whole gateway, models and
// administration alike, through the thing in effect.
import {
	type Ctx,
	contribute,
	defineFacet,
	forbidden,
	idOf,
	num,
	obj,
	oneOf,
	openObject,
	opt,
	type PiRoamPrincipal,
	type Static,
	str,
	unknown,
} from "@earendil-works/pi-roam/v1";
import { chord, createProvider, openAICompletionsApi } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	getThingWith,
	HeldThings,
	type Holding,
	thingHarness,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { NINEROUTER_NAME, NINEROUTER_PROVIDER, NinerouterKind } from "./contract.ts";
import { ninerouterPlugin } from "./plugin.ts";

/** The holding as a tool reads it: the things of the kind in effect, nearest last. */
type Held = { readonly value: Holding | undefined | null };

/** What a call answers: JSON, or a file's bytes for an answer that is not text. */
const Answer = openObject({
	status: num(),
	mimeType: opt(str()),
	base64: opt(str()),
});

export default defineFacet((host, self) => {
	thingHarness(self, NinerouterKind);
	self.contribute(ModelProviderCode, [{ kind: NinerouterKind.name, load: async () => gateway() }]);
	contribute(host, ninerouterPlugin.id("gateway-tools"), (part) => {
		const held = part.registry(HeldThings);
		thingTools(part, NinerouterKind, {
			description:
				"9router gateway: its own API (`/api/` administration, `/v1/` chat, images, audio, embeddings, " +
				"search, fetch) with its key, as `call` serves it.",
			tools: () => gatewayTools(held),
		});
	});
});

/** The kind's one tool: the gateway's own API, with its key, as `call` serves it. */
function gatewayTools(held: Held) {
	return [
		defineTool({
			name: "call",
			description:
				"Calls the 9router gateway's own API with its key: any `path` under `/api/` (administration: combos, " +
				"connections, keys, usage, models, settings, health) or `/v1/` (chat, images, audio, embeddings, search, " +
				"fetch), any method, `body` sent as JSON. Answers `{ status, body }`, or `{ status, mimeType, base64 }` " +
				"when the answer is a file (audio, an image).",
			parameters: obj({
				method: oneOf("GET", "POST", "PUT", "PATCH", "DELETE"),
				path: str({ min: 1, max: 2000 }),
				body: opt(unknown()),
			}),
			structuredOutputSchema: Answer,
			// Not replay safe: the gateway acts on every call, and a replay would act twice.
			execute: async ({ method, path, body }, _api, context) =>
				answered(
					await chord(async (ctx) => {
						const gateway = await inEffect(held, ctx);
						const call = gateway.call;
						if (call === undefined) throw forbidden("ninerouter: this gateway cannot be called here");
						return (await call({ method, path, ...(body === undefined ? {} : { body }) }, ctx)) as Static<
							typeof Answer
						>;
					}, context),
				),
		}),
	];
}

/** The gateway in effect for this call, with Use (its methods). */
async function inEffect(held: Held, ctx: Ctx<PiRoamPrincipal>) {
	const nearest = held.value?.things.get(NinerouterKind.name)?.at(-1);
	const thing = nearest === undefined ? undefined : idOf(NinerouterKind, nearest);
	if (thing === undefined) throw forbidden("ninerouter: no 9router gateway is in effect here");
	return await getThingWith(NinerouterKind, thing, "use", ctx);
}

/** The gateway's provider: every request carries its own address and key (`authorize`), so nothing is fixed here. */
function gateway() {
	return createProvider({
		id: NINEROUTER_PROVIDER,
		name: NINEROUTER_NAME,
		auth: { apiKey: { name: "9router API key", resolve: async () => ({ auth: {} }) } },
		models: [],
		api: { "openai-completions": openAICompletionsApi() },
	});
}
