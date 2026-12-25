// What the agent tools answer from data alone: the route map searched, and the gateway's state summed up.
import type { JsonValue } from "@earendil-works/pi-roam/v1";
import { ROUTES } from "./routes.ts";

/** The routes with every word of `search` in method, path or description; without it, each group's count. */
export function findRoutes(search: string | undefined): { [key: string]: JsonValue } {
	const words = (search ?? "").toLowerCase().split(/\s+/).filter(Boolean);
	if (words.length === 0) {
		const groups: Record<string, number> = {};
		for (const { path } of ROUTES) {
			const group = path.split("/").slice(0, 3).join("/");
			groups[group] = (groups[group] ?? 0) + 1;
		}
		return { groups };
	}
	const found = ROUTES.filter((route) => {
		const text = `${route.method} ${route.path} ${route.does ?? ""}`.toLowerCase();
		return words.every((word) => text.includes(word));
	});
	return { total: found.length, routes: found.slice(0, 40) as unknown as JsonValue };
}

type Row = Record<string, unknown>;
const rows = (value: unknown): Row[] => (Array.isArray(value) ? (value as Row[]) : []);

/** The gateway's state from its raw answers: the accounts not working first, no key or secret among them. */
export function summarize(raw: {
	health: unknown;
	version: unknown;
	connections: unknown;
	breakers: unknown;
	combos: unknown;
	keys: unknown;
	usage: unknown;
}): { [key: string]: JsonValue } {
	const connections = rows(raw.connections)
		.map(({ id, provider, name, isActive, effectiveStatus, testStatus }) => ({
			id,
			provider,
			name,
			active: Boolean(isActive),
			status: effectiveStatus ?? testStatus ?? null,
		}))
		.sort((a, b) => Number(a.status === "active") - Number(b.status === "active"));
	return {
		health: raw.health,
		version: raw.version,
		connections,
		breakers: raw.breakers,
		combos: rows(raw.combos).length,
		keys: rows(raw.keys).length,
		usage: raw.usage,
	} as { [key: string]: JsonValue };
}
