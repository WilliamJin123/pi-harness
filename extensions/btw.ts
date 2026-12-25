// /btw <question>, as in Claude Code: a side chat about the conversation in a panel, while the
// work goes on. It can look things up but change nothing, and nothing enters the conversation.

import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runToolCall } from "@earendil-works/pi-agent-core";
import { convertToLlm, createBashTool, createFindTool, createGrepTool, createLsTool, createReadTool, type ExtensionAPI, type ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { hasConversation, settled, shareTranscript, sideQuestion } from "../lib/btw.ts";
import { type Chat, type OpenPanel, openPanel, type Part, type Size, type Turn } from "../lib/btw-panel.ts";
import { blockedByHook } from "../lib/claude-hooks.ts";
import { canReadOnly, readOnly } from "../lib/read-only-shell.ts";

const SIZE: Size = { sideFrom: 130, sideWidth: 45 }; // `piHarness.btw` in pi settings changes it

type Message = ReturnType<typeof convertToLlm>[number];
type Reply = Extract<Message, { role: "assistant" }>;
type ToolCall = Extract<Reply["content"][number], { type: "toolCall" }>;

/** One side chat, on a copy of the conversation as it was at the first question. */
class SideChat implements Chat {
	turns: Turn[] = [];
	changed = () => {};
	private abort?: AbortController;
	private readonly id = randomUUID();
	private readonly scratch = mkdtempSync(join(realpathSync(tmpdir()), "btw-"));
	private readonly messages: Message[];
	private readonly start: number;
	private readonly running;
	private readonly forget: () => void;
	private readonly cwd: string;
	private readonly models;
	private readonly model;
	private readonly level; // another level would miss the cache
	private readonly tools;

	constructor(pi: ExtensionAPI, ctx: ExtensionCommandContext) {
		const now = settled(convertToLlm(ctx.sessionManager.buildSessionProjection().messages));
		this.messages = [...now.messages];
		this.start = this.messages.length;
		this.running = now.running;
		this.forget = shareTranscript(ctx.sessionManager.getSessionId(), this.id);
		this.cwd = ctx.cwd;
		this.models = ctx.modelRegistry;
		this.model = ctx.model!;
		this.level = pi.getThinkingLevel();
		const bash = createBashTool(ctx.cwd, {
			spawnHook: (spawn) => ({ ...spawn, command: readOnly(spawn.command, this.scratch), env: { ...spawn.env, TMPDIR: this.scratch, GIT_OPTIONAL_LOCKS: "0" } }),
		});
		const looks = [createReadTool(ctx.cwd), createGrepTool(ctx.cwd), createFindTool(ctx.cwd), createLsTool(ctx.cwd), ...(canReadOnly ? [bash] : [])];
		const active = pi.getActiveTools();
		this.tools = looks.filter((tool) => active.includes(tool.name));
	}

	private get toolNames() {
		return this.tools.map((tool) => tool.name);
	}

	ask(question: string) {
		const turn: Turn = { question, parts: [], since: Date.now() };
		this.turns.push(turn);
		const before = this.messages.length;
		const abort = new AbortController();
		this.abort = abort;
		const content = before === this.start ? sideQuestion(question, this.running, this.toolNames) : question;
		this.messages.push({ role: "user", content, timestamp: Date.now() });
		this.answer(turn, abort.signal)
			.catch((e) => {
				this.messages.length = before + 1; // a half answer goes, its question stays
				turn.error = abort.signal.aborted ? "Stopped." : String((e as Error)?.message ?? e);
			})
			.finally(() => {
				turn.since = undefined;
				this.changed();
			});
		this.changed();
	}

	private async answer(turn: Turn, signal: AbortSignal) {
		let cached = 0;
		let sent = 0;
		for (;;) {
			const part = { text: "" };
			turn.parts.push(part);
			const reasoning = this.level === "off" ? undefined : this.level;
			const stream = this.models.streamSimple(this.model, { messages: [...this.messages] }, { signal, sessionId: this.id, reasoning });
			for await (const event of stream) {
				if (event.type !== "text_delta") continue;
				part.text += event.delta;
				this.changed();
			}
			const reply = await stream.result();
			if (reply.stopReason === "error" || reply.stopReason === "aborted") throw new Error(reply.errorMessage ?? "The request failed.");
			this.messages.push(reply);
			cached += reply.usage.cacheRead;
			sent += reply.usage.input + reply.usage.cacheRead + reply.usage.cacheWrite;
			turn.cached = `${Math.round((100 * cached) / Math.max(1, sent))}%`;
			const calls = reply.content.filter((c): c is ToolCall => c.type === "toolCall");
			if (!calls.length) return;
			this.messages.push(...(await Promise.all(calls.map((call) => this.look(call, reply, turn, signal)))));
		}
	}

	private async look(call: ToolCall, reply: Reply, turn: Turn, signal: AbortSignal): Promise<Message> {
		const { command, pattern, path } = call.arguments as Record<string, string | undefined>;
		const line: Part = { tool: [call.name, ...(command ? [command] : [pattern, path])].filter(Boolean).join(" ") };
		turn.parts.push(line);
		this.changed();
		const { result, isError } = await runToolCall(call, {
			tools: this.tools,
			assistantMessage: reply,
			context: { messages: this.messages, tools: this.tools },
			signal,
			// pi's tool events do not fire for these calls, so the hooks (a secret guard, say) run here.
			beforeToolCall: async ({ args }) => {
				const reason = await blockedByHook(call.name, args as Record<string, unknown>, { id: this.id, cwd: this.cwd });
				return reason ? { block: true, reason } : undefined;
			},
			missingToolError: () => `Refused: a side question can only look. These tools work here: ${this.toolNames.join(", ")}.`,
		});
		line.failed = isError;
		this.changed();
		return { role: "toolResult", toolCallId: call.id, toolName: call.name, content: result.content, isError, timestamp: Date.now() };
	}

	stop() {
		if (this.turns.at(-1)?.since) this.abort?.abort();
	}
	end() {
		this.stop();
		this.forget();
		rmSync(this.scratch, { recursive: true, force: true });
	}
}

export default function (pi: ExtensionAPI) {
	let chat: SideChat | undefined;
	let panel: OpenPanel | undefined;
	const end = () => {
		panel?.close();
		chat?.end();
		chat = undefined;
	};
	pi.on("session_shutdown", end);

	pi.registerCommand("btw", {
		description: "Ask a side question about this conversation while the work goes on. Alone: back to the last one",
		handler: async (args, ctx) => {
			const question = args.trim();
			if (ctx.mode !== "tui") return ctx.ui.notify("/btw needs the terminal UI.", "warning");
			if (question) {
				if (!ctx.model) return ctx.ui.notify("/btw: pick a model first, with /model.", "info");
				if (!hasConversation(ctx.sessionManager.buildSessionProjection().messages)) return ctx.ui.notify("Send a first message, then use /btw.", "info");
				end();
				chat = new SideChat(pi, ctx);
				chat.ask(question);
			}
			if (!chat) return ctx.ui.notify("Usage: /btw <question>", "info");
			if (panel) return panel.focus();
			const { btw } = (pi.getSettings() as { piHarness?: { btw?: Partial<Size> } }).piHarness ?? {};
			// Not awaited: with the panel at the side, the chat keeps taking input.
			panel = openPanel(ctx.ui, chat, { ...SIZE, ...btw }, () => (panel = undefined));
		},
	});
}
