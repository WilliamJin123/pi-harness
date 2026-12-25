// /usage: how much of each plan is used, when it resets, and which pi sessions used it.
// The accounts come from Paseo when it runs, else from the limits in the usage log.

import { execFile } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import { type ExtensionAPI, type ExtensionContext, getAgentDir } from "@earendil-works/pi-coding-agent";
import { type Component, Key, matchesKey, truncateToWidth } from "@earendil-works/pi-tui";
import { daemonUp, paseoUsage } from "../lib/paseo-list.ts";
import { type Account, accountLines, fromLog, fromPaseo, type Paint, type Price, type Row, tableLines, totals } from "../lib/usage.ts";

const WEEK = 7 * 86_400_000;
const SESSIONS = 8;

interface Report {
	accounts: Account[];
	sessions: Row[];
	models: Row[];
	note?: string;
}

/** Session id -> its file. A subagent's file lies in a folder named as the session that started it. */
function sessionFiles(): Map<string, string> {
	const root = join(getAgentDir(), "sessions");
	if (!existsSync(root)) return new Map();
	const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".jsonl"));
	return new Map(files.map((f) => [basename(f, ".jsonl").split("_").at(-1)!, join(root, f)]));
}

/** The session's last `/name`. grep, because a session file can pass 200 MB. */
async function nameOf(file: string | undefined, id: string): Promise<string> {
	const found = file && (await promisify(execFile)("grep", ["^{\"type\":\"session_info\"", file], { maxBuffer: 1 << 24 }).catch(() => undefined));
	try {
		const name = found && JSON.parse(found.stdout.trim().split("\n").at(-1)!).name;
		if (name) return name;
	} catch {}
	return `unnamed ${id.slice(-6)}`;
}

async function report(pi: ExtensionAPI, ctx: ExtensionContext): Promise<Report> {
	const path = (pi.getSettings() as { piHarness?: { usageLog?: unknown } }).piHarness?.usageLog;
	const log = typeof path === "string" ? path.replace(/^~(?=\/)/, process.env.HOME ?? "~") : undefined;
	const rows = (log && existsSync(log) ? readFileSync(log, "utf8") : "").split("\n").flatMap((l) => {
		try {
			return [JSON.parse(l)];
		} catch {
			return [];
		}
	});
	const reports = daemonUp() ? await paseoUsage() : undefined;
	const accounts = reports ? fromPaseo(reports) : fromLog(rows);

	const files = sessionFiles();
	const parent = (id: string): string => {
		const above = basename(dirname(files.get(id) ?? ""));
		return above !== id && files.has(above) ? parent(above) : id;
	};
	// The plan's own week when it is known, so the shares match the bar above them.
	const reset = accounts.find((a) => a.name === "Claude")?.limits.find((l) => l.label === "Weekly")?.resetsAt;
	const from = reset && reset > Date.now() ? reset - WEEK : Date.now() - WEEK;
	const price = (model: string): Price | undefined => {
		const known = ctx.modelRegistry.getAll().filter((m) => m.cost?.output);
		const family = /opus|sonnet|haiku|fable/.exec(model)?.[0];
		return (known.find((m) => m.id === model) ?? known.findLast((m) => m.provider === "anthropic" && family && m.id.includes(family)))?.cost;
	};
	const prices = new Map<string, Price | undefined>();
	const priceOf = (m: string) => (prices.has(m) ? prices.get(m) : prices.set(m, price(m)).get(m));
	const today = new Date().setHours(0, 0, 0, 0);
	const sessions = totals(rows, from, today, (r) => parent(r.session), priceOf);
	await Promise.all(sessions.slice(0, SESSIONS).map(async (s) => (s.name = await nameOf(files.get(s.name), s.name))));
	const notes = [!reports && "Paseo is not running, so this shows Claude only.", !log && "For the split per session, set piHarness.usageLog to a file path."];
	return { accounts, sessions, models: totals(rows, from, today, (r) => r.model, priceOf), note: notes.filter(Boolean).join(" ") || undefined };
}

function lines(r: Report, paint: Paint, width: number): string[] {
	const name = Math.max(12, Math.min(32, width - 40));
	return [
		...accountLines(r.accounts, Date.now(), paint, Math.max(8, Math.min(24, width - 60))),
		...tableLines("pi sessions, with their subagents", r.sessions, SESSIONS, name, paint),
		...tableLines("Models in pi", r.models, 6, name, paint),
		...(r.sessions.length ? [paint("dim", "Shares are by list price. Claude Code's own sessions are not in them.")] : []),
		...(r.note ? [paint("dim", r.note)] : []),
	];
}

class Panel implements Component {
	private top = 0;
	private rows: string[] = [];
	report?: Report;
	error?: string;
	private readonly o: { paint: Paint; height: () => number; close: () => void; refresh: () => void };
	constructor(o: { paint: Paint; height: () => number; close: () => void; refresh: () => void }) {
		this.o = o;
	}
	invalidate() {}
	private get page() {
		return Math.max(5, this.o.height() - 6);
	}
	render(width: number): string[] {
		const { paint } = this.o;
		this.rows = this.report ? lines(this.report, paint, width - 2) : [this.error ? paint("error", this.error) : paint("dim", "Reading usage…")];
		this.top = Math.max(0, Math.min(this.top, this.rows.length - this.page));
		const more = this.rows.length > this.page ? " · ↑↓ scroll" : "";
		return [paint("dim", "─".repeat(width)), ...this.rows.slice(this.top, this.top + this.page).map((l) => truncateToWidth(` ${l}`, width)), paint("dim", truncateToWidth(` esc close · r refresh${more}`, width))];
	}
	handleInput(data: string) {
		if (matchesKey(data, Key.escape) || matchesKey(data, Key.enter) || matchesKey(data, Key.ctrl("c")) || data === "q") this.o.close();
		else if (data === "r") this.o.refresh();
		else if (matchesKey(data, Key.up)) this.top--;
		else if (matchesKey(data, Key.down)) this.top++;
	}
}

export default function (pi: ExtensionAPI) {
	pi.registerCommand("usage", {
		description: "Plan limits, when they reset, and which pi sessions used them",
		handler: async (_args, ctx) => {
			if (ctx.mode !== "tui") return ctx.ui.notify(lines(await report(pi, ctx), (_t, s) => s, 80).join("\n"), "info");
			// Not awaited: the panel can stay open while the work goes on.
			void ctx.ui.custom<void>((tui, theme, _keys, done) => {
				const read = () => {
					report(pi, ctx)
						.then((r) => (panel.report = r), (e) => (panel.error = String(e?.message ?? e)))
						.finally(() => tui.requestRender());
				};
				const panel: Panel = new Panel({ paint: (tone, s) => theme.fg(tone, s), height: () => tui.terminal.rows, close: () => done(), refresh: read });
				read();
				return panel;
			});
		},
	});
}
