// /btw <question>, as in Claude Code: one answer about the conversation in a panel, while the
// work goes on. No tools, and nothing enters the conversation.

import { randomUUID } from "node:crypto";
import { convertToLlm, type ExtensionAPI, type ExtensionCommandContext, getMarkdownTheme, type Theme } from "@earendil-works/pi-coding-agent";
import { type Component, Key, Markdown, matchesKey, type TUI, truncateToWidth } from "@earendil-works/pi-tui";
import { settled, shareTranscript, sideQuestion } from "../lib/btw.ts";

const HEIGHT = 0.6; // of the terminal

class Panel implements Component {
	text = "";
	error = "";
	note = "";
	private top = 0;
	private readonly start = Date.now();
	private readonly clock: ReturnType<typeof setInterval>;

	constructor(
		private readonly question: string,
		private readonly tui: TUI,
		private readonly theme: Theme,
		private readonly close: () => void,
	) {
		this.clock = setInterval(() => this.text || this.error || this.tui.requestRender(), 1000);
	}

	set(change: Partial<Pick<Panel, "text" | "error" | "note">>) {
		Object.assign(this, change);
		this.tui.requestRender();
	}

	handleInput(key: string) {
		const page = Math.floor(this.tui.terminal.rows * HEIGHT) - 4;
		if (matchesKey(key, Key.escape) || matchesKey(key, Key.enter) || matchesKey(key, Key.space)) return this.close();
		if (matchesKey(key, Key.up)) this.top -= 1;
		else if (matchesKey(key, Key.down)) this.top += 1;
		else if (matchesKey(key, Key.pageUp)) this.top -= page;
		else if (matchesKey(key, Key.pageDown)) this.top += page;
		this.tui.requestRender();
	}

	render(width: number): string[] {
		const { theme } = this;
		const inner = width - 4;
		const row = (s: string) => theme.fg("border", "│ ") + truncateToWidth(s, inner, "…", true) + theme.fg("border", " │");
		const body = this.error
			? new Markdown(this.error, 0, 0, getMarkdownTheme(), { color: (s) => theme.fg("error", s) }).render(inner)
			: this.text
				? new Markdown(this.text, 0, 0, getMarkdownTheme()).render(inner)
				: [theme.fg("dim", `Answering… ${Math.round((Date.now() - this.start) / 1000)}s`)];
		const rows = Math.max(3, Math.floor(this.tui.terminal.rows * HEIGHT) - 4);
		this.top = Math.max(0, Math.min(this.top, body.length - rows));
		const keys = ["esc close", ...(body.length > rows ? ["↑↓ scroll"] : []), ...(this.note ? [this.note] : [])].join(" · ");
		return [
			theme.fg("border", `╭${"─".repeat(width - 2)}╮`),
			row(theme.fg("muted", `/btw ${this.question.replace(/\s+/g, " ")}`)),
			...body.slice(this.top, this.top + rows).map(row),
			row(theme.fg("dim", keys)),
			theme.fg("border", `╰${"─".repeat(width - 2)}╯`),
		];
	}

	invalidate() {}
	dispose() {
		clearInterval(this.clock);
	}
}

async function answer(pi: ExtensionAPI, ctx: ExtensionCommandContext, question: string, signal: AbortSignal, panel: Panel) {
	const { messages, running } = settled(convertToLlm(ctx.sessionManager.buildSessionContext().messages));
	const side = randomUUID();
	const forget = shareTranscript(ctx.sessionManager.getSessionId(), side);
	const level = pi.getThinkingLevel(); // another level would miss the cache
	try {
		const stream = ctx.modelRegistry.streamSimple(
			ctx.model!,
			{ messages: [...messages, { role: "user", content: sideQuestion(question, running), timestamp: Date.now() }] },
			{ signal, sessionId: side, reasoning: level === "off" ? undefined : level },
		);
		const textOf = (m: { content: { type: string; text?: string }[] }) => m.content.map((c) => (c.type === "text" ? c.text : "")).join("");
		for await (const event of stream) if (event.type === "text_delta") panel.set({ text: textOf(event.partial) });
		const reply = await stream.result();
		if (reply.stopReason === "error" || reply.stopReason === "aborted") throw new Error(reply.errorMessage ?? "The request failed.");
		const { input, cacheRead, cacheWrite } = reply.usage;
		panel.set({ text: textOf(reply) || "It wanted to use a tool, which /btw can't. Ask it in the chat.", note: `${Math.round((100 * cacheRead) / Math.max(1, input + cacheRead + cacheWrite))}% from cache` });
	} finally {
		forget();
	}
}

export default function (pi: ExtensionAPI) {
	pi.registerCommand("btw", {
		description: "Ask a side question about this conversation; the work goes on",
		handler: async (args, ctx) => {
			const question = args.trim();
			if (!question) return ctx.ui.notify("Usage: /btw <question>", "info");
			if (ctx.mode !== "tui") return ctx.ui.notify("/btw needs the terminal UI.", "warning");
			if (!ctx.model || !ctx.sessionManager.buildSessionContext().messages.some((m) => m.role === "user")) return ctx.ui.notify("/btw: nothing to ask about yet.", "info");
			const abort = new AbortController();
			await ctx.ui.custom<void>(
				(tui, theme, _keys, done) => {
					const panel = new Panel(question, tui, theme, done);
					// Aborting after the answer ends the child process, also when it asked for a tool.
					answer(pi, ctx, question, abort.signal, panel)
						.catch((e) => abort.signal.aborted || panel.set({ error: String((e as Error)?.message ?? e) }))
						.finally(() => abort.abort());
					return panel;
				},
				{ overlay: true, overlayOptions: { anchor: "bottom-center", width: "100%", maxHeight: `${HEIGHT * 100}%` } },
			);
			abort.abort();
		},
	});
}
