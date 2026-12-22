// "sonnet" -> the newest sonnet of one provider. pi-subagents takes the shortest id that
// matches, so a bare family name ran claude-sonnet-5 with claude-sonnet-5-6 on the list.

export interface Model {
	provider: string;
	id: string;
}

/** Full `provider/id` for a bare family name; undefined for anything else (a version, an id, no match). */
export function newestOf(name: unknown, provider: string | undefined, models: Model[]): string | undefined {
	if (typeof name !== "string" || !/^[a-z]+$/i.test(name.trim())) return undefined;
	const word = name.trim().toLowerCase();
	const newest = models
		.filter((m) => m.provider === provider && m.id.toLowerCase().split(/[-/.:]/).includes(word))
		.sort((a, b) => b.id.localeCompare(a.id, "en", { numeric: true }))[0];
	return newest && `${newest.provider}/${newest.id}`;
}

/** A workflow script with each bare `model: "opus"` made a full id; the same text when there is none. */
export function newestInScript(script: string, provider: string | undefined, models: Model[]): string {
	return script.replace(/(\bmodel\b["']?\s*[:=]\s*)(["'`])([a-z]+)\2/gi, (all, key, quote, name) => {
		const model = newestOf(name, provider, models);
		return model ? key + quote + model + quote : all;
	});
}
