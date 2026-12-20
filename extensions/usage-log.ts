// Opt-in spend log for comparing providers: one JSON line per model message (tokens, cache
// reads and writes, cost) and per plan-limit reading (anthropic-ratelimit-unified-* headers,
// which claude-bridge passes on). `/usage-mark <label>` tags the work that follows.
// On with `piHarness.usageLog` in pi settings: a file path.

import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
	let file: string | undefined;
	let session = "";
	const write = (row: Record<string, unknown>) => {
		if (!file) return;
		try {
			mkdirSync(dirname(file), { recursive: true });
			appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), session, ...row })}\n`);
		} catch {
			// a log must never break a turn
		}
	};

	pi.on("session_start", (_e, ctx: ExtensionContext) => {
		const path = (pi.getSettings() as { piHarness?: { usageLog?: unknown } }).piHarness?.usageLog;
		file = typeof path === "string" ? path.replace(/^~(?=\/)/, process.env.HOME ?? "~") : undefined;
		session = ctx.sessionManager.getSessionId();
	});

	pi.on("message_end", (event) => {
		const m = event.message as { role?: string; provider?: string; model?: string; usage?: unknown; stopReason?: string };
		if (m.role !== "assistant" || !m.usage) return;
		write({ kind: "message", provider: m.provider, model: m.model, stop: m.stopReason, usage: m.usage });
	});

	pi.on("after_provider_response", (event, ctx) => {
		const headers = (event as { headers?: Record<string, string> }).headers ?? {};
		const limits = Object.fromEntries(Object.entries(headers).filter(([k]) => k.startsWith("anthropic-ratelimit-unified")));
		if (Object.keys(limits).length) write({ kind: "limits", provider: ctx.model?.provider, status: (event as { status?: number }).status, limits });
	});

	pi.registerCommand("usage-mark", {
		description: "Tag the following usage-log lines with a task label",
		handler: async (args, ctx) => {
			write({ kind: "mark", label: args.trim() });
			ctx.ui.notify(file ? `usage-log: ${args.trim()}` : "usage-log is off (piHarness.usageLog)", "info");
		},
	});
}
