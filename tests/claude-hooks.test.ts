import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { blockedByHook, blockReason } from "../lib/claude-hooks.ts";

test("a PreToolUse result blocks on exit 2, a deny or a timeout, and on nothing else", () => {
	const result = (code: number | null, stdout = "", stderr = "") => ({ code, stdout, stderr });
	assert.equal(blockReason(result(2, "", "no secrets")), "no secrets");
	assert.equal(blockReason(result(0, '{"hookSpecificOutput":{"permissionDecision":"deny","permissionDecisionReason":"why"}}')), "why");
	assert.ok(blockReason(result(null)));
	assert.equal(blockReason(result(0, '{"hookSpecificOutput":{"permissionDecision":"allow"}}')), undefined);
	assert.equal(blockReason(result(1, "", "hook broke")), undefined);
	assert.equal(blockReason(result(0, "plain text")), undefined);
});

test("a side call goes to the user's hooks under Claude's tool name and input", async () => {
	const dir = mkdtempSync(join(tmpdir(), "hooks-"));
	const before = process.env.CLAUDE_CONFIG_DIR;
	process.env.CLAUDE_CONFIG_DIR = dir;
	writeFileSync(join(dir, "settings.json"), JSON.stringify({ hooks: { PreToolUse: [{ matcher: "Read", hooks: [{ command: "cat >&2; exit 2" }] }] } }));
	try {
		const said = JSON.parse((await blockedByHook("read", { path: "a.txt" }, { id: "s", cwd: dir })) as string);
		assert.equal(said.tool_name, "Read");
		assert.equal(said.tool_input.file_path, join(dir, "a.txt"));
		assert.equal(await blockedByHook("bash", { command: "ls" }, { id: "s", cwd: dir }), undefined);
	} finally {
		if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR;
		else process.env.CLAUDE_CONFIG_DIR = before;
		rmSync(dir, { recursive: true });
	}
});
