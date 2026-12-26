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

// pi stores what the model sent: a list, one object or a JSON string under `edits`, or the old flat pair.
test("each replacement of a pi edit reads as a Claude Edit with its result", () => {
	const two = [{ oldText: "a", newText: "b" }, { oldText: "c", newText: "d" }];
	const calls = [{ edits: two }, { edits: two[0] }, { edits: JSON.stringify(two) }, two[0]!];
	for (const args of calls) {
		const session = [
			{ type: "message", message: { role: "assistant", content: [{ type: "toolCall", id: "t", name: "edit", arguments: { path: "/f", ...args } }] } },
			{ type: "message", message: { role: "toolResult", toolCallId: "t", content: "ok", isError: false } },
		];
		const rows = claudeTranscript(session.map((e) => JSON.stringify(e)).join("\n"), { sessionId: "s", cwd: "/" })
			.trim()
			.split("\n")
			.map((l) => JSON.parse(l).message.content);
		const uses = rows[0];
		assert.deepEqual(uses[0].input, { file_path: "/f", old_string: "a", new_string: "b" });
		if (uses.length > 1) assert.deepEqual(uses[1].input, { file_path: "/f", old_string: "c", new_string: "d" });
		assert.equal(uses.length, "edits" in args && args.edits !== two[0] ? 2 : 1);
		assert.deepEqual(rows.slice(1).map((r) => r[0].tool_use_id), uses.map((u: any) => u.id));
		assert.equal(new Set(uses.map((u: any) => u.id)).size, uses.length);
	}
});
