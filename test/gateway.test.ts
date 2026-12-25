import assert from "node:assert/strict";
import { test } from "node:test";
import { findRoutes, summarize } from "../gateway.ts";

test("the route map is searched and the state puts what fails first, without secrets", () => {
	const found = findRoutes("post /api/combos");
	assert.ok((found.total as number) > 0);
	assert.ok("/api/oauth" in (findRoutes(undefined).groups as object));
	const state = summarize({
		health: {},
		version: {},
		connections: [
			{ id: "1", effectiveStatus: "active", apiKeyMasked: "sk-x" },
			{ id: "2", effectiveStatus: "error" },
		],
		breakers: [],
		combos: [],
		keys: [],
		usage: {},
	});
	const connections = state.connections as { id: string }[];
	assert.equal(connections[0]?.id, "2");
	assert.ok(!JSON.stringify(state).includes("sk-x"));
});
