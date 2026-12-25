// /btw <question>, as in Claude Code: a side chat about the conversation in a panel, while the
// work goes on. It can look things up but change nothing. Only a handoff the user sends enters the
// conversation, and only the one this chat is about.

import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runToolCall } from "@earendil-works/pi-agent-core";
import { convertToLlm, createBashTool, createFindTool, createGrepTool, createLsTool, createReadTool, type ExtensionAPI, type ExtensionCommandContext, getMarkdownTheme } from "@earendil-works/pi-coding-agent";
import { Box, Markdown, Text } from "@earendil-works/pi-tui";
import { handoffMessage, hasConversation, sendRequest, settled, shareTranscript, sideQuestion, splitHandoff } from "../lib/btw.ts";
import { type Chat, type OpenPanel, openPanel, type Part, type Size, type Turn } from "../lib/btw-panel.ts";
import { blockedByHook } from "../lib/claude-hooks.ts";
import { canReadOnly, readOnly } from "../lib/read-only-shell.ts";

const SIZE: Size = { sideFrom: 100, sideWidth: 40 }; // `piHarness.btw` in pi settings changes it

const HANDOFF = "btw";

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
	private readonly deliver: (text: string) => string | undefined;

	/** `deliver` hands a message to the parent session, or returns why it cannot. */
	constructor(pi: ExtensionAPI, ctx: ExtensionCommandContext, deliver: (text: string) => string | undefined) {
		this.deliver = deliver;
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
		return this.begin(question, question, false);
	}
	send(about: string) {
		return this.begin(`/send ${about}`.trim(), sendRequest(about), true);
	}
	sendDraft() {
		const turn = this.turns.at(-1);
		if (turn?.handoff?.state !== "draft") return;
		turn.error = this.deliver(turn.handoff.text);
		if (!turn.error) turn.handoff.state = "sent";
		this.changed();
	}
	/** Only `/send` lets a handoff go without Enter: the model cannot send one of its own accord. */
	private finish(turn: Turn, send: boolean) {
		const text = turn.parts.map((part) => ("text" in part ? splitHandoff(part.text).handoff : undefined)).findLast(Boolean);
		if (text) turn.handoff = { text, state: "draft" };
		if (send && text) this.sendDraft();
		else if (send) turn.error = "No message came back, so nothing was sent.";
	}

	private begin(shown: string, question: string, send: boolean) {
		const older = this.turns.at(-1)?.handoff;
		if (older?.state === "draft") older.state = "dropped";
		const turn: Turn = { question: shown, parts: [], since: Date.now() };
		this.turns.push(turn);
		const before = this.messages.length;
		const abort = new AbortController();
		this.abort = abort;
		const content = before === this.start ? sideQuestion(question, this.running, this.toolNames) : question;
		this.messages.push({ role: "user", content, timestamp: Date.now() });
		this.answer(turn, abort.signal)
			.then(() => this.finish(turn, send))
			.catch((e) => {
				this.messages.length = before + 1; // a half answer goes, its question stays
				turn.error = abort.signal.aborted ? "Stopped." : String((e as Error)?.message ?? e);
			})
			.finally(() => {
				turn.since = undefined;
				this.changed();
			});
		this.changed();
		return true;
	}

	private async answer(turn: Turn, signal: AbortSignal) {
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

/** The panel's chat. It takes its copy of the conversation at the first question, not when the panel opens. */
class LazyChat implements Chat {
	changed = () => {};
	private chat?: SideChat;
	private readonly start: () => SideChat | undefined;
	constructor(start: () => SideChat | undefined) {
		this.start = start;
	}
	get turns() {
		return this.chat?.turns ?? [];
	}
	private get started() {
		this.chat ??= this.start();
		if (this.chat) this.chat.changed = () => this.changed();
		return this.chat;
	}
	ask(question: string) {
		return this.started?.ask(question) ?? false;
	}
	send(about: string) {
		return this.started?.send(about) ?? false;
	}
	sendDraft() {
		this.chat?.sendDraft();
	}
	stop() {
		this.chat?.stop();
	}
	end() {
		this.chat?.end();
	}
}

export default function (pi: ExtensionAPI) {
	let chat: LazyChat | undefined;
	let panel: OpenPanel | undefined;
	let working = false;
	const end = () => {
		panel?.close();
		chat?.end();
		chat = undefined;
	};
	pi.on("session_shutdown", end);
	pi.on("agent_start", () => void (working = true));
	pi.on("agent_settled", () => void (working = false));

	const newChat = (ctx: ExtensionCommandContext) =>
		new LazyChat(() => {
			const refuse = (why: string) => void ctx.ui.notify(why, "info");
			if (!ctx.model) return refuse("/btw: pick a model first, with /model.");
			if (!hasConversation(ctx.sessionManager.buildSessionProjection().messages)) return refuse("Send a first message, then use /btw.");
			const parent = ctx.sessionManager.getSessionId();
			// pi.sendMessage reaches this terminal's open session and no other; the check holds it to the chat's own.
			return new SideChat(pi, ctx, (text) => {
				if (ctx.sessionManager.getSessionId() !== parent) return "Not sent: this chat belongs to another session.";
				// A send during /compact starts a turn in the middle of it.
				if (!ctx.isIdle() && !working) return "Not sent: the session is compacting. Press Enter to send it once that is done.";
				pi.sendMessage({ customType: HANDOFF, content: handoffMessage(text), display: true, details: { text } }, { deliverAs: "steer", triggerTurn: true });
				return undefined;
			});
		});

	pi.registerMessageRenderer<{ text: string }>(HANDOFF, (message, { outputPad }, theme) => {
		if (!message.details?.text) return undefined;
		const box = new Box(outputPad, 0, (s) => theme.bg("customMessageBg", s));
		box.addChild(new Text(theme.fg("customMessageLabel", "From the side chat"), 0, 0));
		box.addChild(new Markdown(message.details.text, 0, 0, getMarkdownTheme()));
		return box;
	});

	pi.registerCommand("btw", {
		description: "Ask a side question while the work goes on. Alone: show or hide the side chat",
		handler: async (args, ctx) => {
			const question = args.trim();
			if (ctx.mode !== "tui") return ctx.ui.notify("/btw needs the terminal UI.", "warning");
			if (!question && panel) return panel.close();
			if (question) {
				const next = newChat(ctx);
				if (!next.ask(question)) return;
				end();
				chat = next;
			}
			chat ??= newChat(ctx);
			const { btw } = (pi.getSettings() as { piHarness?: { btw?: Partial<Size> } }).piHarness ?? {};
			panel = openPanel(ctx.ui, chat, { ...SIZE, ...btw }, () => (panel = undefined));
			if (!chat.turns.length) panel.focus(); // opened to type in; else the main input keeps the keys
		},
	});
}
