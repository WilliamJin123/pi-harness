import assert from "node:assert/strict";
import { test } from "node:test";
import { claudeTranscript } from "../lib/claude-transcript.ts";

test("pi tool calls and results read as Claude tool_use and tool_result", () => {
	const session = [
		{ type: "session", id: "s" },
		{ type: "message", timestamp: "2026-12-20T00:00:00.000Z", message: { role: "user", content: [{ type: "text", text: "go" }] } },
		{
			type: "message",
			message: {
				role: "assistant",
				timestamp: 1,
				content: [
					{ type: "thinking", thinking: "hm" },
					{ type: "toolCall", id: "t1", name: "bash", arguments: { command: "scripts/start.sh x" } },
					{ type: "toolCall", id: "t2", name: "read", arguments: { path: "/a" } },
				],
			},
		},
		{ type: "message", message: { role: "toolResult", toolCallId: "t1", toolName: "bash", content: [{ type: "text", text: "port 9201" }], isError: false } },
	]
		.map((e) => JSON.stringify(e))
		.join("\n");
	const rows = claudeTranscript(session, { sessionId: "s", cwd: "/w" })
		.trim()
		.split("\n")
		.map((l) => JSON.parse(l));
	assert.equal(rows.length, 3);
	assert.deepEqual(rows[1].message.content, [
		{ type: "tool_use", id: "t1", name: "Bash", input: { command: "scripts/start.sh x" } },
		{ type: "tool_use", id: "t2", name: "Read", input: { file_path: "/a" } },
	]);
	assert.equal(rows[1].timestamp, new Date(1).toISOString());
	assert.deepEqual(rows[2].message.content[0], { type: "tool_result", tool_use_id: "t1", content: "port 9201", is_error: false });
});
