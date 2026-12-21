// Every extension status on one row, joined by " · "; `pi-code-status` (the Claude Code status line) first.

const FIRST = "pi-code-status";

export const footerLine = (statuses: ReadonlyMap<string, string>, dim: (t: string) => string): string =>
	[...statuses.keys()]
		.sort((a, b) => Number(b === FIRST) - Number(a === FIRST))
		.map((k) => (statuses.get(k) ?? "").replace(/\s+/g, " ").trim())
		.filter(Boolean)
		.map(dim)
		.join(dim(" · "));
