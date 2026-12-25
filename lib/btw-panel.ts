// The /btw panel: beside the transcript in a wide terminal, between it and the input box in a narrow one.
// It is never over the input box, so the main session takes text while the panel is open.

import { type ExtensionUIContext, getMarkdownTheme, type Theme } from "@earendil-works/pi-coding-agent";
import { type Component, type Focusable, Input, isViewportTUI, Key, Markdown, matchesKey, ScrollView, Text, type TUI, type TuiMouseEvent, truncateToWidth } from "@earendil-works/pi-tui";
import { splitHandoff } from "./btw.ts";

export type Part = { text: string } | { tool: string; failed?: boolean };
export interface Turn {
	question: string;
	parts: Part[];
	error?: string;
	/** When the answer began; unset once it is done. */
	since?: number;
	/** A message for the main session. A draft waits for Enter. */
	handoff?: { text: string; state: "draft" | "sent" | "dropped" };
}
export interface Chat {
	turns: Turn[];
	/** False when it cannot start; the reason is shown. */
	ask(question: string): boolean;
	/** Has a handoff written and sends it. */
	send(about: string): boolean;
	/** Sends a draft that waits. */
	sendDraft(): void;
	stop(): void;
	changed: () => void;
}
/** `sideFrom`: columns from which the panel goes to the side. `sideWidth`: its share there, in percent. */
export interface Size {
	sideFrom: number;
	sideWidth: number;
}

const BELOW_HEIGHT = 0.5; // of the terminal at most, when narrow
const HEAD_AND_FOOT = 4;
const LAYOUT = Symbol.for("@earendil-works/pi-tui/layout-node");

interface Entry {
	component: Component;
	basis?: number;
	grow?: number;
	shrink?: number;
	minSize?: number;
}
type Stack = { type: "vstack" | "hstack"; entries: readonly Entry[]; gap: number; align: "stretch" };
const stack = (type: Stack["type"], entries: Entry[]): Stack => ({ type, entries, gap: 0, align: "stretch" });
const part = (render: (width: number) => readonly string[]): Component => ({ render, invalidate() {} });
/** A stack that pi lays out anew on each frame, so a resize moves the panel. */
const live = (render: (width: number) => readonly string[], node: () => Stack): Component => Object.assign(part(render), { [LAYOUT]: node });

/** What has the keys. pi's TUI type leaves this method out. */
const focusOf = (tui: TUI) => (tui as unknown as { getFocusedComponent(): Component | null }).getFocusedComponent();

/** Keeps the newest question in view, at the top once its answer is long, until the user scrolls. */
class Body extends ScrollView {
	pinned = true;
	newest = 0;
	override scrollBy(lines: number) {
		this.pinned = false;
		return super.scrollBy(lines);
	}
	override updateLayout(content: number, height: number, requestRender: () => void) {
		super.updateLayout(content, height, requestRender);
		if (this.pinned) super.scrollTo(this.newest);
	}
}

export class Panel implements Component, Focusable {
	private readonly input = new Input({ prompt: "❯ ", placeholder: "Ask a side question" });
	private readonly blocks = new Map<Turn | Part, Text | Markdown>();
	private readonly clock: ReturnType<typeof setInterval>;
	private readonly body = new Body(part((width) => this.lines(width)), { scrollbar: "auto", overscroll: "contain" });
	/** False in pi's regular mode, where nothing can stand beside the transcript. */
	canSplit = false;
	private back: Component | null = null; // where the keys went before
	private readonly inner = live(
		(width) => this.render(width),
		() => stack("vstack", [{ component: part((w) => this.head(w)), shrink: 0 }, { component: this.body, basis: 0, grow: 1 }, { component: part((w) => this.foot(w)), shrink: 0 }]),
	);
	private readonly chat: Chat;
	private readonly tui: TUI;
	private readonly theme: Theme;
	private readonly size: Size;
	private readonly hide: () => void;

	constructor(chat: Chat, tui: TUI, theme: Theme, size: Size, hide: () => void) {
		this.chat = chat;
		this.tui = tui;
		this.theme = theme;
		this.size = size;
		this.hide = hide;
		chat.changed = () => tui.requestRender();
		this.clock = setInterval(() => this.last?.since && tui.requestRender(), 1000);
		this.input.onSubmit = (typed) => this.submit(typed.trim());
	}

	private submit(text: string) {
		if (text === "/btw") return this.hide();
		if (this.last?.since) return;
		if (!text) return this.draft ? this.chat.sendDraft() : undefined;
		const send = /^\/send(?:\s+([^]*))?$/.exec(text);
		if (!(send ? this.chat.send(send[1] ?? "") : this.chat.ask(text))) return;
		this.input.setValue("");
		this.body.pinned = true;
	}

	private get last() {
		return this.chat.turns.at(-1);
	}
	private get draft() {
		return this.last?.handoff?.state === "draft" ? this.last.handoff : undefined;
	}
	get atSide() {
		return this.canSplit && this.tui.terminal.columns >= this.size.sideFrom;
	}
	get width() {
		return Math.floor((this.tui.terminal.columns * this.size.sideWidth) / 100);
	}
	/** Rows it takes when narrow: what it shows, up to its share. */
	heightBelow(width: number) {
		return Math.min(this.lines(width).length + HEAD_AND_FOOT, Math.max(HEAD_AND_FOOT + 1, Math.floor(this.tui.terminal.rows * BELOW_HEIGHT)));
	}
	get focused() {
		return this.input.focused;
	}
	set focused(on: boolean) {
		this.input.focused = on;
		// pi's page and jump keys scroll the primary view, so they work here while the panel has the keys.
		(this.body as { primary: boolean }).primary = on;
	}
	/** Takes the keys. pi's own dialogs still take them over and give them to the input box after. */
	enter() {
		const now = focusOf(this.tui);
		if (now === this) return;
		this.back = now;
		this.tui.setFocus(this);
		this.tui.requestRender();
	}
	leave() {
		if (focusOf(this.tui) === this) this.tui.setFocus(this.back);
		this.tui.requestRender();
	}

	handleInput(key: string) {
		const page = Math.max(1, this.body.viewportHeight - 1);
		if (matchesKey(key, Key.escape)) this.escape();
		else if (matchesKey(key, Key.ctrl("c"))) this.input.getValue() ? this.input.setValue("") : this.escape();
		else if (matchesKey(key, Key.tab)) this.leave();
		else if (matchesKey(key, Key.up)) this.body.scrollBy(-1);
		else if (matchesKey(key, Key.down)) this.body.scrollBy(1);
		else if (matchesKey(key, Key.pageUp)) this.body.scrollBy(-page);
		else if (matchesKey(key, Key.pageDown)) this.body.scrollBy(page);
		else this.input.handleInput(key);
		this.tui.requestRender();
	}
	private escape() {
		if (this.last?.since) this.chat.stop();
		else if (this.draft) this.draft.state = "dropped";
		else this.hide();
	}
	// Only a click: a drag stays pi's, so text in the panel can be selected.
	handleMouse(event: TuiMouseEvent) {
		if (event.type !== "click") return undefined;
		if (event.y === 0 && event.x >= event.width - 3) this.hide();
		else this.enter();
		return { handled: true };
	}

	private block<T extends Text | Markdown>(of: Turn | Part, make: () => T): T {
		if (!this.blocks.has(of)) this.blocks.set(of, make());
		return this.blocks.get(of) as T;
	}
	private turnLines(turn: Turn, width: number): string[] {
		const { theme } = this;
		const question = this.block(turn, () => new Text(turn.question, 1, 0, (s) => theme.bg("userMessageBg", theme.fg("userMessageText", s))));
		const out = [...question.render(width)];
		let after: "text" | "tool" | undefined;
		const gap = (next: "text" | "tool") => {
			if (after !== "tool" || next !== "tool") out.push("");
			after = next;
		};
		for (const part of turn.parts) {
			if ("tool" in part) {
				gap("tool");
				out.push(truncateToWidth(theme.fg(part.failed ? "error" : "dim", part.tool.replace(/\s+/g, " ")), width, "…"));
				continue;
			}
			const { text, handoff } = splitHandoff(part.text);
			if (text) {
				gap("text");
				const block = this.block(part, () => new Markdown("", 0, 0, getMarkdownTheme()));
				block.setText(text);
				out.push(...block.render(width));
			}
			if (handoff) {
				gap("text");
				const state = { draft: "enter sends it, esc drops it", sent: "sent", dropped: "not sent" }[turn.handoff?.state ?? "dropped"];
				const label = turn.since ? "To the main session" : `To the main session · ${state}`;
				out.push(...new Text(`${theme.fg("customMessageLabel", label)}\n${theme.fg("customMessageText", handoff)}`, 1, 0, (s) => theme.bg("customMessageBg", s)).render(width));
			}
		}
		const note = turn.error ? theme.fg("error", turn.error) : turn.since ? theme.fg("dim", `Answering… ${Math.round((Date.now() - turn.since) / 1000)}s`) : "";
		if (note) out.push("", ...new Text(note, 0, 0).render(width));
		return out;
	}
	/** The chat. One column stays free at each side; at the right of a split the divider gives the left one. */
	private lines(width: number): string[] {
		const pad = this.atSide ? "" : " ";
		const inner = Math.max(1, width - pad.length - 1);
		const out: string[] = [];
		for (const turn of this.chat.turns) {
			this.body.newest = out.length;
			out.push(...this.turnLines(turn, inner), "");
		}
		if (!out.length) out.push(...new Text(this.theme.fg("muted", "Ask about this conversation while the work goes on. It can look things up, but change nothing."), 0, 0).render(inner), "");
		return out.map((line) => pad + line);
	}
	private rule(width: number) {
		return this.theme.fg(this.focused ? "border" : "borderMuted", "─".repeat(Math.max(0, width)));
	}
	private head(width: number): string[] {
		const { theme } = this;
		const title = theme.fg(this.focused ? "accent" : "muted", "btw");
		const x = theme.fg("muted", "×");
		return [this.atSide ? `${title}${" ".repeat(Math.max(1, width - 5))}${x} ` : `${this.rule(1)} ${title} ${this.rule(width - 9)} ${x} `];
	}
	private foot(width: number): string[] {
		const pad = this.atSide ? "" : " ";
		const keys = !this.focused
			? "tab to type here · /btw to hide"
			: this.last?.since
				? "esc to stop · tab to the main input"
				: this.draft
					? "enter to send · esc to drop"
					: `esc to hide · tab to main${this.last ? " · /send hands off" : ""}`;
		return [
			this.rule(width),
			pad + (this.input.render(Math.max(4, width - pad.length - 1))[0] ?? ""),
			pad + truncateToWidth(this.theme.fg("dim", keys), Math.max(1, width - pad.length - 1), "…"),
		];
	}

	[LAYOUT](): Stack {
		if (!this.atSide) return (this.inner as unknown as Record<symbol, () => Stack>)[LAYOUT]();
		const divider = part(() => Array(this.tui.terminal.rows).fill(`${this.theme.fg(this.focused ? "border" : "borderMuted", "│")} `));
		return stack("hstack", [{ component: divider, basis: 2, shrink: 0 }, { component: this.inner, basis: 0, grow: 1 }]);
	}
	render(width: number): string[] {
		return [...this.head(width), ...this.lines(width), ...this.foot(width)];
	}
	/** For pi's inline mode, which lays out no stacks: the same, cut to its share. */
	renderInline(width: number): string[] {
		const lines = this.lines(width);
		const room = this.heightBelow(width) - HEAD_AND_FOOT;
		this.body.updateLayout(lines.length, room, () => {});
		return [...this.head(width), ...lines.slice(this.body.scrollTop, this.body.scrollTop + room), ...this.foot(width)];
	}

	invalidate() {
		this.blocks.clear();
	}
	dispose() {
		clearInterval(this.clock);
		this.leave();
		this.chat.changed = () => {};
	}
}

const roots = (tui: TUI) => (tui as unknown as { getMountedRoots?(): Component[] }).getMountedRoots?.() ?? [];

/** Puts the panel into fullscreen pi's own layout: the transcript, and the input dock under it. */
export function mount(tui: TUI, panel: Panel): { mounted(): boolean; undo(): void } {
	const none = { mounted: () => false, undo() {} };
	const [root] = roots(tui);
	if (!isViewportTUI(tui) || !root) return none;
	const node = (root as unknown as Partial<Record<symbol, () => Stack>>)[LAYOUT]?.();
	if (node?.type !== "vstack" || node.entries.length !== 2) return none;
	const [transcript, dock] = node.entries;
	const split: Component = live(
		(width) => transcript.component.render(width),
		() => stack("hstack", [{ component: transcript.component, basis: 0, grow: 1 }, { component: panel, basis: panel.width, shrink: 0 }]),
	);
	const mine = live(
		(width) => root.render(width),
		() =>
			stack("vstack", panel.atSide
				? [{ ...transcript, component: split }, dock]
				: [transcript, { component: panel, basis: panel.heightBelow(tui.terminal.columns), shrink: 1, minSize: HEAD_AND_FOOT + 1 }, dock]),
	);
	mine.invalidate = () => {
		root.invalidate();
		panel.invalidate();
	};
	panel.canSplit = true;
	tui.setLayoutRoot(mine);
	return {
		mounted: () => roots(tui)[0] === mine,
		undo: () => {
			if (roots(tui)[0] === mine) tui.setLayoutRoot(root);
		},
	};
}

export interface OpenPanel {
	focus(): void;
	close(): void;
}

const KEY = "btw";

export function openPanel(ui: ExtensionUIContext, chat: Chat, size: Size, closed: () => void): OpenPanel {
	let panel: Panel | undefined;
	const close = () => ui.setWidget(KEY, undefined);
	let unlisten = () => {};
	// A widget, so pi removes it on /reload and in a new session. It draws only where the layout cannot.
	ui.setWidget(KEY, (tui, theme) => {
		const mine = new Panel(chat, tui, theme, size, close);
		panel = mine;
		const place = mount(tui, mine);
		// Tab in the empty input box comes here. With text in it, or in a dialog, Tab keeps its own job.
		unlisten = ui.onTerminalInput((data) => {
			const at = focusOf(tui);
			if (!matchesKey(data, Key.tab) || !at || !("getText" in at) || ui.getEditorText()) return undefined;
			mine.enter();
			return { consume: true };
		});
		return {
			render: (width) => (place.mounted() ? [] : mine.renderInline(width)),
			invalidate: () => mine.invalidate(),
			dispose() {
				unlisten();
				mine.dispose();
				place.undo();
				closed();
			},
		};
	});
	return { focus: () => panel?.enter(), close };
}
