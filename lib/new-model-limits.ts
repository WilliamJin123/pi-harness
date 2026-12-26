// A new model version takes the limits of the version before it: context window (models.json) and
// compaction tokens (settings.json). Both files take exact ids only, so each release needed an edit.

import type { Model } from "./short-model.ts";

export interface Sized extends Model {
	contextWindow: number;
}
type Obj = Record<string, any>;

const parts = (id: string) => /^claude-([a-z]+)-(\d+(?:-\d+)*)$/.exec(id);

/** The newest version of each family with the one before it. */
export function successors(models: Sized[]): { next: Sized; prev: Sized }[] {
	const families = new Map<string, Sized[]>();
	for (const m of models) {
		const p = parts(m.id);
		if (p) families.set(p[1], [...(families.get(p[1]) ?? []), m]);
	}
	return [...families.values()].flatMap((list) => {
		const [next, prev] = list.sort((a, b) => b.id.localeCompare(a.id, "en", { numeric: true }));
		return prev ? [{ next, prev }] : [];
	});
}

/** models.json as pi reads it: comments and trailing commas are fine. `plain`: there were none. */
export function parseModels(text: string): { value: Obj; plain: boolean } {
	const body = text.replace(/^\uFEFF/, "");
	const bare = body
		.replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[^]*?\*\//g, (m) => (m[0] === '"' ? m : ""))
		.replace(/"(?:\\.|[^"\\])*"|,(\s*[}\]])/g, (m, end) => end ?? m);
	return { value: JSON.parse(bare), plain: bare === body };
}

/** Whether to write `value` over what was read. Throws when the write would drop comments. */
export function savable(plain: boolean, was: Obj, value: Obj, file = "models.json"): boolean {
	if (JSON.stringify(was) === JSON.stringify(value)) return false;
	if (!plain) throw new Error(`${file} has comments or trailing commas, so it was not rewritten. Add the entries there by hand.`);
	return true;
}

/** Adds the missing entries to both objects; returns the ids it changed. An entry already set stays. */
export function inherit(provider: string, models: Sized[], modelsJson: Obj, settings: Obj, declared: (id: string) => number | undefined): string[] {
	const changed = new Set<string>();
	for (const { next, prev } of successors(models.filter((m) => m.provider === provider))) {
		const window = Math.min(prev.contextWindow, declared(next.id) ?? prev.contextWindow);
		const overrides = modelsJson.providers?.[provider]?.modelOverrides ?? {};
		// A window set by hand goes on, also when it is under the new version's own.
		const byHand = overrides[prev.id]?.contextWindow !== undefined;
		const take = next.contextWindow < window || (byHand && next.contextWindow !== window);
		const set = overrides[next.id]?.contextWindow;
		if (take && set === undefined) {
			modelsJson.providers ??= {};
			modelsJson.providers[provider] ??= {};
			modelsJson.providers[provider].modelOverrides = { ...overrides, [next.id]: { ...overrides[next.id], contextWindow: window } };
			changed.add(next.id);
		}
		const tokens = settings.compaction?.modelOverrides;
		const old = tokens?.[`${provider}/${prev.id}`];
		// The old numbers fit only the same window.
		if (old && !tokens[`${provider}/${next.id}`] && (set ?? (take ? window : next.contextWindow)) === prev.contextWindow) {
			tokens[`${provider}/${next.id}`] = { ...old };
			changed.add(next.id);
		}
	}
	return [...changed];
}
