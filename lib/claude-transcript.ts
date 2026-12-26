// pi session → Claude Code transcript JSONL, so a Claude hook that parses
// agent_transcript_path reads a pi subagent's run unchanged.

const TOOL_NAMES: Record<string, string> = {
	bash: "Bash",
	read: "Read",
	edit: "Edit",
	write: "Write",
	grep: "Grep",
	find: "Glob",
	ls: "LS",
};

export function claudeToolName(name: string): string {
	return TOOL_NAMES[name] ?? name;
}

export function claudeToolInput(name: string, input: Record<string, unknown>): Record<string, unknown> {
	const out: Record<string, unknown> = { ...input };
	if (["read", "edit", "write"].includes(name) && "path" in out) {
		out.file_path = out.path;
		delete out.path;
	}
	return out;
}

/** Claude's Edit takes one replacement, so a pi edit with several reads as that many calls. */
function claudeInputs(name: string, args: Record<string, unknown>): Record<string, unknown>[] {
	if (name !== "edit") return [claudeToolInput(name, args)];
	const { edits, oldText, newText, ...rest } = args;
	let list = edits;
	if (typeof list === "string") {
		try {
			list = JSON.parse(list);
		} catch {}
	}
	const pairs = [list, { oldText, newText }]
		.flat()
		.filter((e): e is { oldText: string; newText: string } => typeof (e as any)?.oldText === "string" && typeof (e as any)?.newText === "string");
	const file = claudeToolInput(name, rest);
	return pairs.length ? pairs.map((e) => ({ ...file, old_string: e.oldText, new_string: e.newText })) : [claudeToolInput(name, args)];
}

type Block = { type: string; [k: string]: unknown };
interface PiMessage {
	role: string;
	content?: unknown;
	toolCallId?: string;
	isError?: boolean;
	timestamp?: number;
}

const iso = (ms: unknown, fallback: string) => (typeof ms === "number" ? new Date(ms).toISOString() : fallback);

function text(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return (content as Block[])
		.filter((b) => b.type === "text")
		.map((b) => String(b.text ?? ""))
		.join("\n");
}

/** pi session JSONL (entries of type "message") → Claude Code transcript lines. */
export function claudeTranscript(sessionJsonl: string, meta: { sessionId: string; cwd: string }): string {
	const rows: string[] = [];
	const split = new Map<unknown, string[]>(); // a call's id -> the ids it reads as
	for (const line of sessionJsonl.split("\n")) {
		if (!line.trim()) continue;
		let entry: { type?: string; timestamp?: string; message?: PiMessage };
		try {
			entry = JSON.parse(line);
		} catch {
			continue;
		}
		const msg = entry.message;
		if (entry.type !== "message" || !msg) continue;
		const at = iso(msg.timestamp, entry.timestamp ?? new Date().toISOString());
		const base = { isSidechain: true, sessionId: meta.sessionId, cwd: meta.cwd, timestamp: at };
		if (msg.role === "assistant") {
			const content = (Array.isArray(msg.content) ? (msg.content as Block[]) : []).flatMap<object>((b) => {
				if (b.type === "text") return [{ type: "text", text: b.text }];
				if (b.type === "toolCall") {
					const name = String(b.name);
					const inputs = claudeInputs(name, (b.arguments as Record<string, unknown>) ?? {});
					const ids = inputs.map((_, i) => (i ? `${b.id}_${i + 1}` : String(b.id)));
					split.set(b.id, ids);
					return inputs.map((input, i) => ({ type: "tool_use", id: ids[i], name: claudeToolName(name), input }));
				}
				return [];
			});
			rows.push(JSON.stringify({ ...base, type: "assistant", message: { role: "assistant", content } }));
		} else if (msg.role === "toolResult") {
			for (const id of split.get(msg.toolCallId) ?? [msg.toolCallId]) {
				const block = { type: "tool_result", tool_use_id: id, content: text(msg.content), is_error: !!msg.isError };
				rows.push(JSON.stringify({ ...base, type: "user", message: { role: "user", content: [block] } }));
			}
		} else if (msg.role === "user") {
			rows.push(JSON.stringify({ ...base, type: "user", message: { role: "user", content: text(msg.content) } }));
		}
	}
	return rows.length ? `${rows.join("\n")}\n` : "";
}
