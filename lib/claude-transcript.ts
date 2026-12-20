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
	if (name === "edit") {
		if ("oldText" in out) out.old_string = out.oldText;
		if ("newText" in out) out.new_string = out.newText;
		delete out.oldText;
		delete out.newText;
	}
	return out;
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
			const content = (Array.isArray(msg.content) ? (msg.content as Block[]) : []).flatMap((b) => {
				if (b.type === "text") return [{ type: "text", text: b.text }];
				if (b.type === "toolCall") {
					const name = String(b.name);
					return [
						{
							type: "tool_use",
							id: b.id,
							name: claudeToolName(name),
							input: claudeToolInput(name, (b.arguments as Record<string, unknown>) ?? {}),
						},
					];
				}
				return [];
			});
			rows.push(JSON.stringify({ ...base, type: "assistant", message: { role: "assistant", content } }));
		} else if (msg.role === "toolResult") {
			const block = { type: "tool_result", tool_use_id: msg.toolCallId, content: text(msg.content), is_error: !!msg.isError };
			rows.push(JSON.stringify({ ...base, type: "user", message: { role: "user", content: [block] } }));
		} else if (msg.role === "user") {
			rows.push(JSON.stringify({ ...base, type: "user", message: { role: "user", content: text(msg.content) } }));
		}
	}
	return rows.length ? `${rows.join("\n")}\n` : "";
}
