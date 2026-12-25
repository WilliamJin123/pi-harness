// The terminal's end of the Paseo bridge: answers pi's RPC protocol on a private socket, for the
// session that is open in this terminal. bin/paseo-pi.mjs is the other end.

import { randomUUID } from "node:crypto";
import { chmodSync, mkdirSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { type AskOutcome, type AskQuestion, askThrough, type Dialogs } from "./paseo-ask.ts";

type Json = Record<string, any>;
const TOO_FAR_BEHIND = 64 * 1024 * 1024; // bytes a stuck client may hold before it is dropped

const words = (content: unknown): string =>
	typeof content === "string" ? content : Array.isArray(content) ? content.filter((p) => p?.type === "text").map((p) => p.text).join("\n\n") : "";
const userRow = (e: Json) => ({ id: e.id, parentId: e.parentId ?? null, text: words(e.message.content) });

/** pi repeats the whole message in every delta. Paseo needs only the delta. */
export function slim(event: Json): Json {
	if (event.type !== "message_update") return event;
	const { partial: _partial, message: _message, ...delta } = event.assistantMessageEvent ?? {};
	return { type: event.type, message: { role: event.message?.role, responseId: event.message?.responseId }, assistantMessageEvent: delta };
}

export class PaseoLink {
	private server?: Server;
	private readonly path: string;
	private readonly clients = new Set<Socket>();
	private readonly answers = new Map<string, (reply: Json) => void>();
	private readonly unsaved: unknown[] = []; // user messages that have no entry id yet
	private readonly asks = new Map<string, Json>(); // open `ask` calls: id -> arguments
	private held: (() => void)[] = []; // prompts that wait for the end of a compaction
	private compacting = false;
	private closed = false;
	private fromPaseo = 0; // commands that Paseo started and that still run
	private showOpenAsk?: () => void;

	private readonly pi: ExtensionAPI;
	private ctx: ExtensionContext;
	private readonly dir: string;

	constructor(pi: ExtensionAPI, ctx: ExtensionContext, dir: string) {
		this.pi = pi;
		this.ctx = ctx;
		this.dir = dir;
		this.path = join(dir, `${ctx.sessionManager.getSessionId()}.sock`);
	}

	get linked(): boolean {
		return this.clients.size > 0;
	}

	open(): Promise<void> {
		mkdirSync(this.dir, { recursive: true, mode: 0o700 });
		chmodSync(this.dir, 0o700);
		rmSync(this.path, { force: true });
		this.server = createServer((s) => this.join(s));
		this.server.unref();
		return new Promise((resolve, reject) => {
			this.server!.once("error", reject);
			this.server!.listen(this.path, () => {
				chmodSync(this.path, 0o600);
				resolve();
			});
		});
	}

	close(reason: string): void {
		this.closed = true; // what comes after this line is sent again, to the next end
		this.send({ type: "link_closing", reason });
		for (const c of this.clients) c.end();
		this.server?.close();
		rmSync(this.path, { force: true });
	}

	/** One pi event. */
	event(event: Json, ctx: ExtensionContext = this.ctx): void {
		this.ctx = ctx;
		if (event.type === "message_end" && event.message?.role === "user") this.unsaved.push(event.message);
		if (event.type === "tool_execution_start" && event.toolName === "ask") this.asks.set(event.toolCallId, event.args);
		if (event.type === "tool_execution_end") this.asks.delete(event.toolCallId);
		if (event.type === "message_start" && event.message?.role === "assistant") this.sendSaved();
		this.send(slim(event));
		if (event.type === "turn_end") {
			this.sendSaved();
			this.sendTree("turn_end");
		}
	}

	compaction(type: "compaction_start" | "compaction_end", reason: string): void {
		this.compacting = type === "compaction_start";
		this.send({ type, reason });
		if (!this.compacting) setTimeout(() => this.held.splice(0).forEach((go) => go()), 50);
	}

	/** Dialogs in the terminal also go to Paseo, and the first answer closes both. */
	shareDialogs(ui: Json): void {
		if (ui.paseoShared) return;
		ui.paseoShared = true;
		const both = async (method: string, fields: Json, opts: Json | undefined, local: (o: Json) => Promise<unknown>, read: (r: Json) => unknown) => {
			// A dialog that the person opened at the terminal stays there.
			if (!this.linked || (this.ctx.isIdle() && !this.fromPaseo)) return local(opts ?? {});
			const stop = new AbortController();
			const signal = opts?.signal ? AbortSignal.any([opts.signal, stop.signal]) : stop.signal;
			const remote = this.dialog(method, fields, signal).then((reply) => reply && { value: read(reply) });
			const mine = local({ ...opts, signal }).then((value) => ({ value }));
			// `remote` gives nothing when the link drops: then only the terminal can answer.
			const first = await Promise.race([mine, remote.then((r) => r ?? mine)]);
			stop.abort();
			return first.value;
		};
		const { select, confirm, input, custom } = ui;
		const value = (r: Json) => (r.cancelled ? undefined : r.value);
		ui.select = (title: string, options: string[], o?: Json) => both("select", { title, options }, o, (x) => select(title, options, x), value);
		ui.confirm = (title: string, message: string, o?: Json) => both("confirm", { title, message }, o, (x) => confirm(title, message, x), (r) => r.confirmed === true);
		ui.input = (title: string, placeholder?: string, o?: Json) => both("input", { title, placeholder }, o, (x) => input(title, placeholder, x), value);
		// The `ask` form is a custom component: answer it from Paseo through its own `done`.
		ui.custom = (factory: (...a: any[]) => any, options?: unknown) => {
			const ask = [...this.asks.values()].at(-1) as { questions: AskQuestion[] } | undefined;
			if (!ask || this.showOpenAsk) return custom(factory, options);
			const stop = new AbortController();
			let done: ((o: AskOutcome) => void) | undefined;
			const show = () => {
				if (this.linked) void askThrough(ask.questions, this.dialogs(stop.signal)).then((o) => stop.signal.aborted || done?.(o));
			};
			this.showOpenAsk = show;
			show();
			return custom((tui: unknown, theme: unknown, keys: unknown, finish: (o: AskOutcome) => void) => factory(tui, theme, keys, (done = finish)), options).finally(() => {
				stop.abort();
				this.showOpenAsk = undefined;
			});
		};
	}

	/** Dialogs that only Paseo shows. They stay open when the link drops, since the terminal has them too. */
	private dialogs(signal: AbortSignal): Dialogs {
		const ask = async (method: string, fields: Json) => {
			const reply = await this.dialog(method, fields, signal);
			if (!reply) return new Promise<undefined>(() => {});
			return reply.cancelled ? undefined : (reply.value as string);
		};
		return { select: (title, options) => ask("select", { title, options }), input: (title, placeholder) => ask("input", { title, placeholder }) };
	}

	/** The reply, or undefined when `signal` or a dropped link ends the wait. */
	private dialog(method: string, fields: Json, signal: AbortSignal): Promise<Json | undefined> {
		const id = randomUUID();
		return new Promise((resolve) => {
			const end = (reply?: Json) => {
				this.answers.delete(id);
				resolve(reply);
			};
			this.answers.set(id, (reply) => end(reply.gone ? undefined : reply));
			signal.addEventListener("abort", () => end(), { once: true });
			this.send({ type: "extension_ui_request", id, method, ...fields });
		});
	}

	private send(o: Json, to?: Socket): void {
		if (!to && !this.clients.size) return;
		const line = `${JSON.stringify(o)}\n`;
		for (const c of to ? [to] : this.clients) {
			if (c.writableLength > TOO_FAR_BEHIND) c.destroy();
			else c.write(line);
		}
	}

	private mark(name: string, data: Json, to?: Socket): void {
		this.send({ type: "extension_ui_request", id: randomUUID(), method: "notify", notifyType: "info", message: `${name} ${JSON.stringify(data)}` }, to);
	}

	private userEntries(): Json[] {
		return this.ctx.sessionManager.getEntries().filter((e: Json) => e.type === "message" && e.message?.role === "user");
	}

	private sendTree(reason: string, requestId?: string, to?: Socket): void {
		if (this.linked) this.mark("PASEO_ENTRY_CAPTURE", { reason, requestId, treeEntries: this.userEntries().map(userRow) }, to);
	}

	/** User messages, with the entry id that a rewind in Paseo needs. */
	private sendSaved(): void {
		if (!this.unsaved.length) return;
		const entries = this.userEntries();
		for (const message of this.unsaved.splice(0)) {
			const entry = entries.find((e) => e.message === message);
			if (entry) this.mark("PASEO_SUBMITTED_USER_ENTRY", { entry: userRow(entry) });
			else this.unsaved.push(message);
		}
	}

	private join(s: Socket): void {
		const me = { listed: 0, shown: false };
		let rest = "";
		this.clients.add(s);
		s.setEncoding("utf8");
		s.on("data", (d) => {
			const parts = (rest + d).split("\n");
			rest = parts.pop()!;
			for (const p of parts) if (p.trim() && !this.closed) void this.command(JSON.parse(p), s, me);
		});
		const gone = () => {
			this.clients.delete(s);
			if (!this.linked) for (const answer of [...this.answers.values()]) answer({ gone: true });
		};
		s.on("error", gone);
		s.on("close", gone);
	}

	/** Paseo joined in the middle of a run: say so, and show the question that is open. */
	private catchUp(s: Socket): void {
		if (s.destroyed) return;
		if (!this.ctx.isIdle()) for (const type of ["agent_start", "turn_start"]) this.send({ type }, s);
		for (const [toolCallId, args] of this.asks) this.send({ type: "tool_execution_start", toolCallId, toolName: "ask", args }, s);
		this.showOpenAsk?.();
	}

	private async command(m: Json, s: Socket, me: { listed: number; shown: boolean }): Promise<void> {
		const ok = (data?: unknown) => this.send({ id: m.id, type: "response", command: m.type, success: true, data }, s);
		const bad = (error: string) => this.send({ id: m.id, type: "response", command: m.type, success: false, error }, s);
		const { pi, ctx } = this;
		try {
			switch (m.type) {
				case "link_stale":
					return ctx.ui.notify("Paseo finished a turn in this session while it opened here. Run /resume and pick it again to load that turn.", "warning");
				case "extension_ui_response":
					return this.answers.get(m.id)?.(m);
				case "prompt":
				case "steer":
				case "follow_up":
					return this.prompt(m, s, ok);
				case "abort":
					ctx.abort();
					// Paseo sends its next message on this answer, so give it when the run is over, as pi does.
					for (const end = Date.now() + 30_000; !this.ctx.isIdle(); await new Promise((r) => setTimeout(r, 25))) if (Date.now() > end) return bad("The run did not stop within 30 s.");
					return void setTimeout(ok, 25);
				case "get_state":
					if (!me.shown) {
						me.shown = true;
						// Paseo listens to events only after it has this answer.
						setTimeout(() => this.catchUp(s), 400);
					}
					return ok({
						model: ctx.model,
						thinkingLevel: pi.getThinkingLevel(),
						isStreaming: !ctx.isIdle(),
						isCompacting: this.compacting,
						autoCompactionEnabled: true,
						sessionFile: ctx.sessionManager.getSessionFile(),
						sessionId: ctx.sessionManager.getSessionId(),
						sessionName: pi.getSessionName(),
						messageCount: ctx.sessionManager.getEntries().filter((e) => e.type === "message").length,
						// Paseo drops a session after an idle hour unless something is pending. The open terminal is.
						pendingMessageCount: 1,
					});
				case "get_available_models":
					me.listed = Date.now();
					return ok({ models: ctx.modelRegistry.getAvailable() });
				case "set_model": {
					// Right after it lists the models, Paseo puts back the model it remembers. The terminal's wins.
					if (Date.now() - me.listed < 3000) return ok(ctx.model);
					const model = ctx.modelRegistry.find(m.provider, m.modelId);
					if (!model) return bad(`Model not found: ${m.provider}/${m.modelId}`);
					if (!(await pi.setModel(model))) return bad(`No login for ${m.provider}`);
					return ok(model);
				}
				case "set_thinking_level":
					pi.setThinkingLevel(m.level);
					return ok();
				case "get_session_stats":
					return ok({ contextUsage: ctx.getContextUsage() });
				case "get_commands":
					return ok({ commands: pi.getCommands() });
				case "compact":
					return ctx.compact({ customInstructions: m.customInstructions, onComplete: () => ok({}), onError: (e) => bad(e.message) });
				default:
					return bad(`Unknown command: ${m.type}`);
			}
		} catch (e) {
			bad(e instanceof Error ? e.message : String(e));
		}
	}

	private prompt(m: Json, s: Socket, ok: (data?: unknown) => void): void {
		const { pi, ctx } = this;
		const [, name, payload] = /^\/(\S+)\s*(.*)$/s.exec(m.message) ?? [];
		if (name === "paseo_capture_entries") {
			this.sendTree("command", JSON.parse(Buffer.from(payload, "base64url").toString()).requestId, s);
			return ok({ disposition: "handled" });
		}
		// Moving in the tree needs a command's context, so it goes through /paseo.
		const text = name === "paseo_tree" ? `/paseo tree ${payload}` : m.message;
		const isCommand = name === "paseo_tree" || pi.getCommands().some((c) => c.source === "extension" && c.name === name);
		const go = () => {
			const content = m.images?.length ? [{ type: "text", text }, ...m.images] : text;
			// `deliverAs` counts only while a run goes on.
			(pi.sendUserMessage as (c: unknown, o: Json) => void)(content, { expandPromptTemplates: true, deliverAs: m.type === "steer" ? "steer" : "followUp" });
		};
		if (isCommand) {
			this.fromPaseo++;
			setTimeout(() => this.fromPaseo--, 60_000);
			go();
			return ok({ disposition: "handled" });
		}
		const queued = this.compacting || !ctx.isIdle();
		if (this.compacting) this.held.push(go);
		else go();
		ok({ disposition: queued ? "queued" : "started" });
	}

	/** `/paseo tree <payload>`: a rewind of the conversation, asked for in Paseo. */
	async tree(payload: string, navigate: (id: string) => Promise<{ cancelled: boolean }>): Promise<void> {
		const { targetId, requestId } = JSON.parse(Buffer.from(payload, "base64url").toString());
		try {
			const result = await navigate(targetId);
			if (result.cancelled) throw new Error("The rewind was cancelled in the terminal.");
			// pi reopens a session at its last entry, so leave one on the new branch, as Paseo does.
			this.pi.appendEntry("paseo_rewind", { targetId });
			this.sendTree("tree_navigation");
			this.mark("PASEO_COMMAND_RESULT", { requestId, ok: true, result });
		} catch (e) {
			this.mark("PASEO_COMMAND_RESULT", { requestId, ok: false, error: e instanceof Error ? e.message : String(e) });
		}
	}
}
