// Plan limits from anthropic-ratelimit-unified-* headers (pi-claude-bridge passes them on), as one status line.
// A window's header pair: `<w>-utilization` (0..1) and `<w>-reset` (unix seconds). Windows: 5h, 7d.

const WINDOWS = [
	["5h", "5h"],
	["7d", "week"],
] as const;
const PREFIX = "anthropic-ratelimit-unified-";

export type Limits = Record<string, string>;

export const limitsOf = (headers: Record<string, string>): Limits =>
	Object.fromEntries(Object.entries(headers).filter(([k]) => k.startsWith(PREFIX)));

// "Fri 14:00" in local time; a reset under a day away shows the time only.
const when = (resetSec: number, now: Date) => {
	const d = new Date(resetSec * 1000);
	const hm = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
	return d.getTime() - now.getTime() < 864e5 ? hm : `${d.toLocaleDateString("en-GB", { weekday: "short" })} ${hm}`;
};

// "week 26% · resets Fri 14:00", "5h 40% · week 26% · resets Fri 14:00"; null when no window is there.
export const limitsText = (l: Limits, now = new Date()): string | null => {
	const parts: string[] = [];
	let reset = 0;
	for (const [w, label] of WINDOWS) {
		const u = Number.parseFloat(l[`${PREFIX}${w}-utilization`] ?? "");
		if (!Number.isFinite(u)) continue;
		parts.push(`${label} ${Math.round(u * 100)}%`);
		reset = Number(l[`${PREFIX}${w}-reset`]) || reset;
	}
	if (!parts.length) return null;
	// The reset that binds: the header's own pick (representative claim), else the last window read.
	const claim = l[`${PREFIX}representative-claim`] === "five_hour" ? "5h" : l[`${PREFIX}representative-claim`] === "seven_day" ? "7d" : "";
	reset = Number(l[`${PREFIX}${claim}-reset`]) || reset;
	const blocked = l[`${PREFIX}status`] && l[`${PREFIX}status`] !== "allowed" ? ` · ${l[`${PREFIX}status`]}` : "";
	return `${parts.join(" · ")}${reset ? ` · resets ${when(reset, now)}` : ""}${blocked}`;
};
