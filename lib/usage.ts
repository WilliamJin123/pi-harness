// What /usage shows: each account's limits, and which pi sessions used the tokens.

type Json = Record<string, any>;
export type Tone = "accent" | "dim" | "success" | "warning" | "error" | "text";
export type Paint = (tone: Tone, text: string) => string;

export interface Limit {
	label: string;
	used: number; // percent
	resetsAt?: number;
	tone: Tone;
}
export interface Account {
	name: string;
	about: string; // plan and login
	limits: Limit[];
	lines: string[];
	problem?: string;
	at?: number;
}
export interface Row {
	name: string;
	messages: number;
	output: number;
	prompt: number;
	cached: number;
	cost: number;
	costToday: number;
}
export interface Price {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
}

const toneOf = (used: number): Tone => (used >= 90 ? "error" : used >= 70 ? "warning" : "success");
const amount = (n: number, unit?: string) => (unit === "usd" ? `$${n.toFixed(2)}` : `${n}${unit ? ` ${unit}` : ""}`);

/** Accounts from `paseo usage --json`: those that work first. */
export function fromPaseo(reports: Json[]): Account[] {
	return reports
		.map((r): Account => {
			const { status, problem, planLabel, windows = [], balances = [], details = [] } = r.report ?? {};
			return {
				name: r.sourceLabel ?? r.sourceId,
				about: [planLabel, r.account?.label].filter(Boolean).join(" · "),
				limits: windows.map((w: Json) => ({ label: w.label, used: w.usedPct, resetsAt: w.resetsAt ? Date.parse(w.resetsAt) : undefined, tone: toneOf(w.usedPct) })),
				lines: [
					...balances.map((b: Json) => `${b.label}: ${[b.used !== undefined && `${amount(b.used, b.unit)} used`, b.remaining !== undefined && `${amount(b.remaining, b.unit)} left`, b.limit !== undefined && `limit ${amount(b.limit, b.unit)}`].filter(Boolean).join(", ")}`),
					...details.map((d: Json) => `${d.label}: ${d.value}`),
				],
				problem: status === "available" ? undefined : problem?.status === 401 ? "login rejected, sign in again" : (problem?.message ?? problem?.kind ?? "no data"),
				at: r.successfulAt ? Date.parse(r.successfulAt) : undefined,
			};
		})
		.sort((a, b) => Number(!!a.problem) - Number(!!b.problem) || b.limits.length - a.limits.length);
}

const WINDOWS: Record<string, string> = { "5h": "5 hours", "7d": "Weekly", "7d_oi": "Weekly with extra usage" };

/** Without Paseo: the last limits that Claude sent with a reply, from the usage log. */
export function fromLog(rows: Json[]): Account[] {
	const limits = new Map<string, Limit>();
	let at: number | undefined;
	for (const r of rows) {
		if (r.kind !== "limits") continue;
		for (const [key, value] of Object.entries(r.limits)) {
			const id = /^anthropic-ratelimit-unified-(.+)-utilization$/.exec(key)?.[1];
			if (!id) continue;
			const used = Math.round(Number(value) * 100);
			const reset = r.limits[`anthropic-ratelimit-unified-${id}-reset`];
			limits.set(id, { label: WINDOWS[id] ?? id, used, resetsAt: reset ? Number(reset) * 1000 : undefined, tone: toneOf(used) });
			at = Date.parse(r.at);
		}
	}
	return limits.size ? [{ name: "Claude", about: "as of the last reply", limits: [...limits.values()], lines: [], at }] : [];
}

/** Totals per group since `from`, the most costly first. `group` gives a session's name, `price` a model's list price. */
export function totals(rows: Json[], from: number, today: number, group: (r: Json) => string, price: (model: string) => Price | undefined): Row[] {
	const out = new Map<string, Row>();
	for (const r of rows) {
		const at = Date.parse(r.at);
		if (r.kind !== "message" || at < from) continue;
		const { input = 0, output = 0, cacheRead = 0, cacheWrite = 0 } = r.usage ?? {};
		const name = group(r);
		const row = out.get(name) ?? { name, messages: 0, output: 0, prompt: 0, cached: 0, cost: 0, costToday: 0 };
		const p = price(r.model);
		const cost = p ? (input * p.input + output * p.output + cacheRead * p.cacheRead + cacheWrite * p.cacheWrite) / 1e6 : 0;
		row.messages++;
		row.output += output;
		row.prompt += input + cacheRead + cacheWrite;
		row.cached += cacheRead;
		row.cost += cost;
		if (at >= today) row.costToday += cost;
		out.set(name, row);
	}
	return [...out.values()].sort((a, b) => b.cost - a.cost || b.output - a.output);
}

export const short = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : `${n}`);

export function until(at: number, now: number): string {
	const m = Math.max(0, Math.round((at - now) / 60_000));
	const left = m >= 1440 ? `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h` : m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
	return m ? `resets in ${left} (${new Date(at).toLocaleString("en-US", { weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false })})` : "has reset";
}

export function accountLines(accounts: Account[], now: number, paint: Paint, barWidth: number): string[] {
	const label = Math.max(0, ...accounts.flatMap((a) => a.limits.map((l) => l.label.length)));
	return accounts.flatMap((a) => {
		if (a.problem) return [`${a.name}  ${paint("dim", a.problem)}`, ""];
		const age = a.at ? Math.round((now - a.at) / 60_000) : 0;
		const about = [a.about, age > 1 && `${age} min ago`].filter(Boolean).join(" · ");
		return [
			`${paint("accent", a.name)}  ${paint("dim", about)}`,
			...a.limits.map((l) => {
				const full = Math.round((Math.min(100, l.used) / 100) * barWidth);
				return `  ${l.label.padEnd(label)}  ${paint(l.tone, "█".repeat(full))}${paint("dim", "░".repeat(barWidth - full))} ${paint(l.tone, `${String(l.used).padStart(3)}%`)}${l.resetsAt ? paint("dim", `  ${until(l.resetsAt, now)}`) : ""}`;
			}),
			...a.lines.map((l) => paint("dim", `  ${l}`)),
			"",
		];
	});
}

export function tableLines(title: string, rows: Row[], most: number, nameWidth: number, paint: Paint): string[] {
	if (!rows.length) return [];
	const cost = rows.reduce((sum, r) => sum + r.cost, 0);
	const today = rows.reduce((sum, r) => sum + r.costToday, 0);
	// A row that rounds to 0% goes into the last line.
	most = Math.min(most, rows.filter((r) => !cost || r.cost / cost >= 0.005 || r.costToday / today >= 0.005).length);
	const share = (part: number, all: number) => (all ? `${Math.round((100 * part) / all)}%` : "-").padStart(6);
	const line = (r: Row) => `  ${(r.name.length > nameWidth ? `${r.name.slice(0, nameWidth - 1)}…` : r.name).padEnd(nameWidth)}${share(r.cost, cost)}${share(r.costToday, today)}${short(r.messages).padStart(9)}${short(r.output).padStart(9)}${share(r.cached, r.prompt)}`;
	const rest = rows.slice(most).reduce((a, r) => ({ ...a, messages: a.messages + r.messages, output: a.output + r.output, prompt: a.prompt + r.prompt, cached: a.cached + r.cached, cost: a.cost + r.cost, costToday: a.costToday + r.costToday }), { name: `${rows.length - most} more`, messages: 0, output: 0, prompt: 0, cached: 0, cost: 0, costToday: 0 });
	return [
		paint("accent", title),
		paint("dim", `  ${"".padEnd(nameWidth)}${"week".padStart(6)}${"today".padStart(6)}${"replies".padStart(9)}${"output".padStart(9)}${"cache".padStart(6)}`),
		...rows.slice(0, most).map(line),
		...(rows.length > most ? [paint("dim", line(rest))] : []),
		"",
	];
}
