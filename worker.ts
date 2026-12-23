// The model provider kind on a session's worker: pi-ai's own `openai-completions` provider, since a 9router gateway
// speaks that API at its address. The key and address of one request come from the server (`authorize`), never here.

import { createProvider } from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { NINEROUTER_NAME, NINEROUTER_PROVIDER, NinerouterKind } from "./contract.ts";

export default defineFacet((_host, self) => {
	thingHarness(self, NinerouterKind);
	self.contribute(ModelProviderCode, [{ kind: NinerouterKind.name, load: async () => gateway() }]);
});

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
