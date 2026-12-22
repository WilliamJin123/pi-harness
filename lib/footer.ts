// One footer row: the session name (bright, first, so a narrow window cuts it last), the folder (and git branch), then every extension status, joined by " · ";
// `pi-code-status` (the Claude Code status line) first among the statuses.

const FIRST = "pi-code-status";

// "~/Documents/pi-harness (main)"
export const place = (cwd: string, home: string | undefined, branch: string | null | undefined): string => {
	const dir = home && (cwd === home || cwd.startsWith(`${home}/`)) ? `~${cwd.slice(home.length)}` : cwd;
	return branch ? `${dir} (${branch})` : dir;
};

export const footerLine = (
	name: string | undefined,
	where: string,
	statuses: ReadonlyMap<string, string>,
	dim: (t: string) => string,
	bright: (t: string) => string = dim,
): string =>
	[
		name && bright(name),
		...[
			where,
			...[...statuses.keys()]
				.sort((a, b) => Number(b === FIRST) - Number(a === FIRST))
				.map((k) => (statuses.get(k) ?? "").replace(/\s+/g, " ").trim()),
		]
			.filter(Boolean)
			.map(dim),
	]
		.filter(Boolean)
		.join(dim(" · "));
