// The model provider kind on a session's worker: pi-ai's own `openai-completions` provider, since a 9router gateway
// speaks that API at its address (the key and address of one request come from the server), and the agents' one tool
// over the gateway's own API (`call`, granted by the kind's `control` tick): the whole gateway, models and
// administration alike, through the thing in effect.
import {
	agentTool,
	type Context,
	defineFacet,
	type IdOf,
	num,
	obj,
	oneOf,
	openObject,
	opt,
	type Static,
	str,
	unknown,
} from "@earendil-works/pi-roam/v1";
import { chord, createProvider, openAICompletionsApi } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, getThingWith, thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { Multipart, NINEROUTER_NAME, NINEROUTER_PROVIDER, NinerouterKind } from "./contract.ts";
import { findRoutes, summarize } from "./gateway.ts";
import { GATEWAY_VERSION } from "./routes.ts";

/** What a call answers: JSON, or a file's bytes for an answer that is not text. */
const Answer = openObject({
	status: num(),
	mimeType: opt(str()),
	base64: opt(str()),
});

export default defineFacet((_host, self) => {
	self.contribute(ModelProviderCode, [{ kind: NinerouterKind.name, load: async () => gateway() }]);
	// The part is called with every gateway the agent holds, nearest last.
	thingHarness(self, NinerouterKind, (things) => {
		const nearest = things.at(-1);
		return {
			instructions:
				"Ask the person before deleting keys, combos or connections, and before restarting or updating the " +
				"gateway: it serves their models.",
			description:
				"9router gateway: its own API (`/api/` administration, `/v1/` chat, images, audio, embeddings, " +
				"search, fetch) with its key, as `call` serves it.",
			tools: nearest === undefined ? [] : gatewayTools(nearest.thing),
		};
	});
});

/** The kind's one tool: the gateway's own API, with its key, as `call` serves it. */
function gatewayTools(thing: IdOf<typeof NinerouterKind>) {
	const read = async (path: string, context: Context) =>
		await chord(async (ctx) => {
			const gateway = await getThingWith(NinerouterKind, thing, "control", ctx);
			return ((await gateway.call({ method: "GET", path }, ctx)) as { body?: unknown }).body;
		}, context);
	return [
		defineTool({
			name: agentTool(NinerouterKind.name, "routes"),
			description:
				`The map of the gateway's API (9router-go ${GATEWAY_VERSION}, from its source): each route's method, ` +
				"what it does, query parameters and body fields. `search` keeps the routes holding every word; " +
				"without it, the route groups and how many each has.",
			parameters: obj({ search: opt(str()) }),
			structuredOutputSchema: openObject({}),
			replay: "safe",
			execute: async ({ search }) => answered(findRoutes(search)),
		}),
		defineTool({
			name: agentTool(NinerouterKind.name, "status"),
			description:
				"The gateway now: health, version, every provider account with its state (those not working first), " +
				"model breakers, how many combos and keys, and usage totals.",
			parameters: obj({}),
			structuredOutputSchema: openObject({}),
			replay: "safe",
			execute: async (_args, _api, context) => {
				const [health, version, connections, breakers, combos, keys, usage] = await Promise.all(
					["health", "version", "connections", "model-breakers", "combos", "keys", "usage/stats"].map((path) =>
						read(`/api/${path}`, context),
					),
				);
				return answered(summarize({ health, version, connections, breakers, combos, keys, usage }));
			},
		}),
		defineTool({
			name: agentTool(NinerouterKind.name, "call"),
			description:
				"Calls the 9router gateway's own API with its key: `body` sent as JSON, or `multipart` for a route " +
				"taking files (base64). Answers `{ status, body }` (a list is `body`, an array), or " +
				"`{ status, mimeType, base64 }` for a file. Find the route, its query and body fields with `routes`; " +
				"see how the gateway is doing with `status`.",
			parameters: obj({
				method: oneOf("GET", "POST", "PUT", "PATCH", "DELETE"),
				path: str({ min: 1, max: 2000 }),
				body: opt(unknown()),
				multipart: opt(Multipart),
			}),
			structuredOutputSchema: Answer,
			// Not replay safe: the gateway acts on every call, and a replay would act twice.
			execute: async ({ method, path, body, multipart }, _api, context) =>
				answered(
					await chord(async (ctx) => {
						const gateway = await getThingWith(NinerouterKind, thing, "control", ctx);
						return (await gateway.call(
							{
								method,
								path,
								...(body === undefined ? {} : { body }),
								...(multipart === undefined ? {} : { multipart }),
							},
							ctx,
						)) as Static<typeof Answer>;
					}, context),
				),
		}),
	];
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
