import assert from "node:assert/strict";
import { test } from "node:test";
import { catalogModel, definitionOf } from "../catalog.ts";

test("a gateway entry becomes a definition pi-ai accepts", () => {
	const model = catalogModel({
		id: "a/b",
		owned_by: "combo",
		capabilities: { vision: true, pdf: true, reasoning: true, thinkingCanDisable: false },
		thinking_levels: ["low", "high"],
		context_length: 1000,
		max_completion_tokens: 100,
		pricing: { input: 1, output: 4 },
	});
	assert.ok(model);
	const definition = definitionOf(model);
	// pi-ai takes no `pdf`.
	assert.deepEqual(definition.input, ["text", "image"]);
	assert.equal(definition.thinkingLevelMap?.low, "low");
	assert.equal(definition.thinkingLevelMap?.medium, null);
	assert.equal(definition.thinkingLevelMap?.off, null);
	assert.equal(definition.label, "combo");
	assert.equal(catalogModel({ id: "" }), undefined);
});
