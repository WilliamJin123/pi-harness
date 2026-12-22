// The /btw panel: a column at the right in a wide terminal, a box over the bottom in a narrow one.

import { type ExtensionUIContext, getMarkdownTheme, type Theme } from "@earendil-works/pi-coding-agent";
import { type Component, type Focusable, HStack, Input, isViewportTUI, Key, Markdown, matchesKey, type OverlayHandle, Text, type TUI, type TuiMouseEvent, truncateToWidth } from "@earendil-works/pi-tui";

export type Part = { text: string } | { tool: string; failed?: boolean };
export interface Turn {
	question: string;
	parts: Part[];
	error?: string;
	/** When the answer began; unset once it is done. */
	since?: number;
	/** Share of the input that the prompt cache served. */
	cached?: string;
}
export interface Chat {
	turns: Turn[];
	ask(question: string): void;
	stop(): void;
	changed: () => void;
}
/** `sideFrom`: columns from which the panel goes to the side. `sideWidth`: its share there, in percent. */
export interface Size {
	sideFrom: number;
	sideWidth: number;
}

const BOTTOM_HEIGHT = 0.6; // of the terminal, when narrow
const FRAME_ROWS = 5; // three borders, the input and the keys
const LAYOUT = Symbol.for("@earendil-works/pi-tui/layout-node");

class Panel implements Component, Focusable {
	leave = () => {};
	private readonly input = new Input({ placeholder: "Ask a follow-up" });
	private readonly blocks = new Map<Turn | Part, Text | Markdown>();
	private readonly clock: ReturnType<typeof setInterval>;
	private top = 0;
	private page = 1;
	private pinned = true; // the newest question stays in view, at the top once its answer is long
	private readonly chat: Chat;
	private readonly tui: TUI;
	private readonly theme: Theme;
	private readonly size: Size;
	private readonly close: () => void;

	constructor(chat: Chat, tui: TUI, theme: Theme, size: Size, close: () => void) {
		this.chat = chat;
		this.tui = tui;
		this.theme = theme;
		this.size = size;
		this.close = close;
		chat.changed = () => tui.requestRender();
		this.clock = setInterval(() => this.last?.since && tui.requestRender(), 1000);
		this.input.onSubmit = (text) => {
			if (!text.trim() || this.last?.since) return;
			this.input.setValue("");
			this.pinned = true;
			chat.ask(text.trim());
		};
	}

	private get last() {
		return this.chat.turns.at(-1);
	}
	get atSide() {
		return this.tui.terminal.columns >= this.size.sideFrom;
	}
	get width() {
		const { columns } = this.tui.terminal;
		return this.atSide ? Math.floor((columns * this.size.sideWidth) / 100) : columns;
	}
	get height() {
		const { rows } = this.tui.terminal;
		return this.atSide ? rows : Math.floor(rows * BOTTOM_HEIGHT);
	}
	get focused() {
		return this.input.focused;
	}
	set focused(on: boolean) {
		this.input.focused = on;
	}

	handleInput(key: string) {
		if (matchesKey(key, Key.escape)) return this.close();
		if (matchesKey(key, Key.tab)) return this.atSide ? this.leave() : undefined;
		if (matchesKey(key, Key.up)) this.scroll(-1);
		else if (matchesKey(key, Key.down)) this.scroll(1);
		else if (matchesKey(key, Key.pageUp)) this.scroll(-this.page);
		else if (matchesKey(key, Key.pageDown)) this.scroll(this.page);
		else this.input.handleInput(key);
		this.tui.requestRender();
	}
	// A drag stays pi's, so text in the panel can be selected.
	handleMouse(event: TuiMouseEvent) {
		if (event.type === "click") return { focus: true };
		if (event.type !== "wheel") return undefined;
		this.scroll(event.wheelDelta ?? 0);
		return { handled: true };
	}
	private scroll(lines: number) {
		this.pinned = false;
		this.top += lines;
	}

	private block<T extends Text | Markdown>(of: Turn | Part, make: () => T): T {
		if (!this.blocks.has(of)) this.blocks.set(of, make());
		return this.blocks.get(of) as T;
	}
	private lines(turn: Turn, width: number): string[] {
		const { theme } = this;
		const question = this.block(turn, () => new Text(turn.question, 1, 0, (s) => theme.bg("userMessageBg", theme.fg("userMessageText", s))));
		const out = [...question.render(width), ""];
		let after: "text" | "tool" | undefined;
		for (const part of turn.parts) {
			if ("tool" in part) {
				if (after === "text") out.push("");
				out.push(truncateToWidth(theme.fg(part.failed ? "error" : "dim", part.tool.replace(/\s+/g, " ")), width, "…"));
				after = "tool";
			} else if (part.text.trim()) {
				if (after) out.push("");
				const block = this.block(part, () => new Markdown("", 0, 0, getMarkdownTheme()));
				block.setText(part.text);
				out.push(...block.render(width));
				after = "text";
			}
		}
		if (turn.error) out.push(...(after ? [""] : []), ...new Text(theme.fg("error", turn.error), 0, 0).render(width));
		return [...out, ""];
	}

	render(width: number): string[] {
		const { theme } = this;
		const inner = width - 4;
		const border = (s: string) => theme.fg(this.focused ? "border" : "borderMuted", s);
		const row = (s: string) => border("│ ") + truncateToWidth(s, inner, "…", true) + border(" │");
		const body: string[] = [];
		let newest = 0;
		for (const turn of this.chat.turns) {
			newest = body.length;
			body.push(...this.lines(turn, inner));
		}
		this.page = Math.max(1, this.height - FRAME_ROWS);
		const end = Math.max(0, body.length - this.page);
		this.top = Math.max(0, Math.min(this.pinned ? newest : this.top, end));
		const shown = body.slice(this.top, this.top + this.page);
		if (this.atSide) while (shown.length < this.page) shown.push("");
		const below = end - this.top;
		const since = this.last?.since;
		const keys = [
			...(since ? [`Answering… ${Math.round((Date.now() - since) / 1000)}s`] : []),
			"esc close",
			...(this.atSide ? [this.focused ? "tab to the chat" : "/btw to come back"] : []),
			...(end ? [below ? `↑↓ ${below} more` : "↑↓ scroll"] : []),
			...(this.last?.cached && !since ? [`${this.last.cached} from cache`] : []),
		].join(" · ");
		const title = "─ btw ";
		return [
			border(`╭${title}${"─".repeat(Math.max(0, width - 2 - title.length))}╮`),
			...shown.map(row),
			border(`├${"─".repeat(width - 2)}┤`),
			row(this.input.render(inner)[0] ?? ""),
			row(theme.fg("dim", keys)),
			border(`╰${"─".repeat(width - 2)}╯`),
		];
	}

	invalidate() {
		this.blocks.clear();
	}
	dispose() {
		clearInterval(this.clock);
		this.chat.stop();
		this.chat.changed = () => {};
	}
}

/** In fullscreen pi, puts the chat in a left column while the panel is at the side. Returns the undo. */
function makeRoom(tui: TUI, panel: Panel): () => void {
	const roots = () => (tui as unknown as { getMountedRoots?(): Component[] }).getMountedRoots?.() ?? [];
	const [root] = roots();
	if (!isViewportTUI(tui) || !root || !(LAYOUT in root)) return () => {};
	// One blank line as wide as the panel sets the column's width. pi divides `grow` shares unevenly.
	const column: Component = { render: () => [" ".repeat(panel.width)], invalidate() {} };
	const split = new HStack([
		{ component: root, basis: 0, grow: 1 },
		{ component: column, shrink: 0, visible: () => panel.atSide },
	]);
	tui.setLayoutRoot(split);
	return () => {
		if (roots()[0] === split) tui.setLayoutRoot(root);
	};
}

export interface OpenPanel {
	focus(): void;
	close(): void;
}

export function openPanel(ui: ExtensionUIContext, chat: Chat, size: Size, closed: () => void): OpenPanel {
	let handle: OverlayHandle | undefined;
	let close = () => {};
	let panel: Panel;
	// Getters: pi reads the place on every frame, so a resize moves the panel.
	const place = {
		get anchor() {
			return panel.atSide ? ("top-right" as const) : ("bottom-center" as const);
		},
		get width() {
			return panel.width;
		},
		get maxHeight() {
			return panel.height;
		},
	};
	ui.custom<void>(
		(tui, theme, _keys, done) => {
			close = () => done();
			panel = new Panel(chat, tui, theme, size, close);
			panel.leave = () => handle?.unfocus();
			const giveBack = makeRoom(tui, panel);
			const dispose = panel.dispose.bind(panel);
			panel.dispose = () => {
				dispose();
				giveBack();
				closed();
			};
			return panel;
		},
		{ overlay: true, overlayOptions: () => place, onHandle: (h) => (handle = h) },
	).catch((e) => ui.notify(`/btw: ${(e as Error)?.message ?? e}`, "error"));
	return { focus: () => handle?.focus(), close: () => close() };
}
