// Reads pi's session tree for /rewind: the prompts to go back to, and the tool calls between two points.

export const ENTRY = "rewind";
/** A subagent's edits, filed on the main session's branch: { callId, agent }. */
export const AGENT_ENTRY = "rewind-agent";
/** From here on, shell commands report the files they change (peers does it, for subagents too). */
export const SHELL_ENTRY = "rewind-shell";
export type RewindData = { from: string | null; moved: boolean; files: boolean; callId?: string };
export type Prompt = { id: string; text: string; at: number };
/**
 * edits: every call that may have records. direct: the edit and write calls that worked, so each must have one.
 * shell, agents: how many ran with no report of what they changed. seen: shell commands that did report.
 */
export type Calls = { edits: string[]; direct: string[]; shell: number; agents: number; seen: number };

const textOf = (content: any): string =>
	typeof content === "string" ? content : (content ?? []).filter((b: any) => b.type === "text").map((b: any) => b.text).join(" ");

const hasContent = (content: any): boolean =>
	typeof content === "string" ? content.trim() !== "" : (content ?? []).some((b: any) => b.type !== "text" || b.text.trim() !== "");

/** The user's messages on a branch, newest first. One with nothing in it is not his: pi-context-view leaves such a turn. */
export function prompts(branch: any[]): Prompt[] {
	return branch
		.filter((e) => e.type === "message" && e.message.role === "user" && hasContent(e.message.content))
		.map((e) => ({ id: e.id, text: textOf(e.message.content).replace(/\s+/g, " ").trim() || "(picture)", at: Date.parse(e.timestamp) }))
		.reverse();
}

const isMark = (e: any) => e.type === "custom" && e.customType === SHELL_ENTRY;

/**
 * The calls in these entries; `earlier` holds the ones before them on the branch.
 * A files-only rewind counts as an edit, so a later one starts from what it left.
 */
export function calls(entries: any[], earlier: any[] = []): Calls {
	const out: Calls = { edits: [], direct: [], shell: 0, agents: 0, seen: 0 };
	let reports = earlier.some(isMark);
	for (const e of entries) {
		if (e.type === "custom" && e.customType === ENTRY && !e.data?.moved && e.data?.callId) out.edits.push(e.data.callId);
		if (e.type === "custom" && e.customType === AGENT_ENTRY && e.data?.callId) out.edits.push(e.data.callId);
		reports ||= isMark(e);
		if (e.type !== "message") continue;
		const m = e.message;
		if (m.role === "toolResult" && !m.isError && (m.toolName === "edit" || m.toolName === "write")) out.direct.push(m.toolCallId);
		if (m.role !== "assistant") continue;
		for (const b of m.content) {
			if (b.type !== "toolCall") continue;
			if (/agent|workflow/i.test(b.name)) {
				if (!reports && !/^(get|steer)_/.test(b.name)) out.agents++;
				continue;
			}
			out.edits.push(b.id);
			if (b.name === "bash") out[reports ? "seen" : "shell"]++;
		}
	}
	return out;
}

/** What only the old branch has, and what only the new one has. */
export function between(from: any[], to: any[]): { left: any[]; joined: any[] } {
	let i = 0;
	while (i < from.length && i < to.length && from[i].id === to[i].id) i++;
	return { left: from.slice(i), joined: to.slice(i) };
}

/** The last rewind, while no prompt came after it. */
export function lastRewind(branch: any[]): RewindData | undefined {
	for (const e of [...branch].reverse()) {
		if (e.type === "custom" && e.customType === ENTRY) return e.data?.undone ? undefined : e.data;
		if (e.type === "message") return undefined;
	}
}

export function ago(ms: number): string {
	const min = Math.max(0, Math.round(ms / 60_000));
	return min < 60 ? `${min}m` : min < 1440 ? `${Math.round(min / 60)}h` : `${Math.round(min / 1440)}d`;
}
