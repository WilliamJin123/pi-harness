// Opt-in (`piHarness.paseo: true`): every pi session that is open in a terminal is also open in
// Paseo, on the phone and the desktop. Both sides see and steer the same session.

import { existsSync, mkdirSync, unwatchFile, watchFile } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type ExtensionAPI, type ExtensionContext, getAgentDir } from "@earendil-works/pi-coding-agent";
import { type AskQuestion, askSummary, askThrough } from "../lib/paseo-ask.ts";
import { PaseoLink } from "../lib/paseo-link.ts";
import { daemonPid, daemonUp, listSession, paseoHome, pidFile, rename, setCommand } from "../lib/paseo-list.ts";

const FORWARD = ["agent_start", "agent_end", "agent_settled", "turn_start", "turn_end", "message_start", "message_update", "message_end", "tool_execution_start", "tool_execution_update", "tool_execution_end"] as const;
const STAND_IN = fileURLToPath(new URL("../bin/paseo-pi.mjs", import.meta.url));

export default function (pi: ExtensionAPI) {
	let link: PaseoLink | undefined;
	let agent: string | undefined;
	let problem: string | undefined;
	let listing: "no" | "running" | "done" = "no";
	let stopWatch = () => {};
	const on = () => (pi.getSettings() as { piHarness?: { paseo?: unknown } }).piHarness?.paseo === true;

	const list = async (ctx: ExtensionContext) => {
		const file = ctx.sessionManager.getSessionFile();
		// pi writes the file with the first reply. Before that there is nothing to list.
		if (!link || listing !== "no" || !file || !existsSync(file) || !daemonUp()) return;
		listing = "running";
		const mine = link;
		const result = await listSession(ctx.sessionManager.getSessionId(), ctx.cwd, () => mine.linked);
		if (mine !== link) return;
		({ agent, error: problem } = result);
		listing = "done";
		const name = pi.getSessionName();
		if (agent && name) void rename(agent, name);
	};

	pi.on("session_start", async (_e, ctx) => {
		if (ctx.mode !== "tui" || !on() || !ctx.sessionManager.getSessionFile()) return;
		listing = "no";
		link = new PaseoLink(pi, ctx, process.env.PASEO_PI_DIR ?? join(getAgentDir(), "paseo"));
		link.shareDialogs(ctx.ui);
		try {
			await link.open();
		} catch (e) {
			problem = String(e);
			link = undefined;
			return;
		}
		void list(ctx);
		// Paseo may start later. Terminals then take their turn over 10 s, not all at once.
		// It also touches its pid file every few minutes, so only a new pid counts.
		let known = daemonPid();
		const changed = () => {
			const pid = daemonPid();
			if (pid === known) return;
			known = pid;
			if (!pid) return;
			listing = "no";
			setTimeout(() => void list(ctx).catch(() => {}), 3000 + Math.random() * 10_000).unref();
		};
		watchFile(pidFile(), { interval: 10_000, persistent: false }, changed);
		stopWatch = () => unwatchFile(pidFile(), changed);
	});
	pi.on("session_shutdown", (e) => {
		stopWatch();
		link?.close(e.reason);
		link = undefined;
	});

	for (const name of FORWARD) (pi.on as (n: string, h: (e: any, c: ExtensionContext) => void) => void)(name, (e, ctx) => link?.event(e, ctx));
	pi.on("turn_end", (_e, ctx) => void list(ctx));
	pi.on("tool_execution_start", (_e, ctx) => void list(ctx));
	pi.on("thinking_level_select", (e) => link?.event({ type: "thinking_level_changed", level: e.level }));
	pi.on("session_before_compact", (e) => link?.compaction("compaction_start", e.reason));
	pi.on("session_compact", (e) => link?.compaction("compaction_end", e.reason));
	pi.on("session_compact_failed", (e) => link?.compaction("compaction_end", e.reason));
	pi.on("session_info_changed", (e) => {
		if (agent && e.name) void rename(agent, e.name);
	});

	// A pi that Paseo runs has no terminal, so the `ask` form fails there. Ask through Paseo's dialogs.
	pi.on("tool_result", async (e, ctx) => {
		if (e.toolName !== "ask" || !e.isError || ctx.mode !== "rpc" || !process.env.PI_IN_PASEO) return;
		const questions = (e.input as { questions?: AskQuestion[] }).questions;
		if (!Array.isArray(questions) || !e.content.some((c) => c.type === "text" && c.text.includes("interactive TUI"))) return;
		const outcome = await askThrough(questions, ctx.ui);
		const details = outcome.kind === "submit" ? { answers: outcome.answers, skipped: outcome.skipped, aborted: false } : { answers: [], aborted: true };
		return { content: [{ type: "text", text: askSummary(outcome, questions) }], details, isError: false };
	});

	pi.registerCommand("paseo", {
		description: "This session in Paseo: status, or `setup`",
		handler: async (args, ctx) => {
			const [verb, payload] = args.trim().split(/\s+/);
			if (verb === "tree" && payload) return link?.tree(payload, (id) => ctx.navigateTree(id, { summarize: false }));
			if (verb === "setup") {
				mkdirSync(paseoHome(), { recursive: true, mode: 0o700 });
				const changed = setCommand([process.execPath, STAND_IN]);
				return ctx.ui.notify(changed ? "Paseo now runs pi through pi-harness. Run `paseo restart` if Paseo is open." : "Paseo is already set up.", "info");
			}
			if (!on()) return ctx.ui.notify('Off. Set "piHarness": { "paseo": true } in pi\'s settings, run /reload, then /paseo setup.', "info");
			const state = !daemonUp() ? "Paseo is not running" : link?.linked ? "open in Paseo" : problem ? `not in Paseo: ${problem}` : listing === "done" ? "in Paseo's list, not open there now" : "goes to Paseo with the first reply";
			ctx.ui.notify(`This session: ${state}.`, problem ? "warning" : "info");
		},
	});
}
