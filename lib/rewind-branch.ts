// Reads pi's session tree for /rewind: the prompts to go back to, and the tool calls between two points.

export const ENTRY = "rewind";
export type RewindData = { from: string | null; moved: boolean; files: boolean; callId?: string };
export type Prompt = { id: string; text: string; at: number };
/** edits: every call that may have records. direct: the edit and write calls that worked, so each must have one. */
export type Calls = { edits: string[]; direct: string[]; shell: number; agents: number };

const textOf = (content: any): string =>
	typeof content === "string" ? content : (content ?? []).filter((b: any) => b.type === "text").map((b: any) => b.text).join(" ");

/** The user's messages on a branch, newest first. */
export function prompts(branch: any[]): Prompt[] {
	return branch
		.filter((e) => e.type === "message" && e.message.role === "user")
		.map((e) => ({ id: e.id, text: textOf(e.message.content).replace(/\s+/g, " ").trim() || "(picture)", at: Date.parse(e.timestamp) }))
		.reverse();
}

/** The calls in these entries. A files-only rewind counts as an edit, so a later one starts from what it left. */
export function calls(entries: any[]): Calls {
	const out: Calls = { edits: [], direct: [], shell: 0, agents: 0 };
	for (const e of entries) {
		if (e.type === "custom" && e.customType === ENTRY && !e.data?.moved && e.data?.callId) out.edits.push(e.data.callId);
		if (e.type !== "message") continue;
		const m = e.message;
		if (m.role === "toolResult" && !m.isError && (m.toolName === "edit" || m.toolName === "write")) out.direct.push(m.toolCallId);
		if (m.role !== "assistant") continue;
		for (const b of m.content) {
			if (b.type !== "toolCall") continue;
			if (b.name === "bash") out.shell++;
			else if (/agent|workflow/i.test(b.name) && !/^(get|steer)_/.test(b.name)) out.agents++;
			else out.edits.push(b.id);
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
