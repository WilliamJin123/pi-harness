// The footer: the session name (bright, first), the folder (and git branch), then every extension status, joined by " · ";
// `pi-code-status` (the Claude Code status line) first among the statuses.

const FIRST = "pi-code-status";

// "~/Documents/pi-harness (main)"
export const place = (cwd: string, home: string | undefined, branch: string | null | undefined): string => {
	const dir = home && (cwd === home || cwd.startsWith(`${home}/`)) ? `~${cwd.slice(home.length)}` : cwd;
	return branch ? `${dir} (${branch})` : dir;
};

/** The parts in order, each already colored. A status that holds " · " itself gives several parts. */
export const footerParts = (
	name: string | undefined,
	where: string,
	statuses: ReadonlyMap<string, string>,
	dim: (t: string) => string,
	bright: (t: string) => string = dim,
): string[] => [
	...(name ? [bright(name)] : []),
	...[where, ...[...statuses.keys()].sort((a, b) => Number(b === FIRST) - Number(a === FIRST)).map((k) => statuses.get(k) ?? "")]
		.flatMap((t) => t.replace(/\s+/g, " ").split(" · "))
		.map((t) => t.trim())
		.filter(Boolean)
		.map(dim),
];

/** One row when all parts fit, else two, broken between parts. The caller cuts a row that is still too wide. */
export function footerRows(parts: string[], width: number, widthOf: (t: string) => number, sep: string): string[] {
	const all = parts.join(sep);
	if (widthOf(all) <= width) return [all];
	let n = parts.length - 1;
	while (n > 1 && widthOf(parts.slice(0, n).join(sep)) > width) n--;
	return n < 1 ? [all] : [parts.slice(0, n).join(sep), parts.slice(n).join(sep)];
}
