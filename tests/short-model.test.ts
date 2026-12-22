import assert from "node:assert/strict";
import { test } from "node:test";
import { newestInScript, newestOf } from "../lib/short-model.ts";

const ids = ["claude-opus-5", "claude-opus-4-6", "claude-opus-5-9", "claude-opus-5-10", "claude-sonnet-5-6"];
const models = [...ids.map((id) => ({ provider: "claude-bridge", id })), { provider: "openrouter", id: "anthropic/claude-opus-9" }];

test("a bare name gives the newest of the session's provider", () => {
	assert.equal(newestOf("opus", "claude-bridge", models), "claude-bridge/claude-opus-5-10");
	assert.equal(newestOf("Sonnet", "claude-bridge", models), "claude-bridge/claude-sonnet-5-6");
});

test("versions, ids, unknown names and no name pass through", () => {
	for (const name of ["claude-opus-4-6", "opus 4.6", "claude-bridge/opus", "gemini", "", undefined])
		assert.equal(newestOf(name, "claude-bridge", models), undefined);
});

test("a workflow script gets full ids for bare names only", () => {
	const script = `agent(p, { model: 'opus' }); agent(q, {"model": "sonnet", label: "opus"}); agent(r, { model: 'claude-opus-4-6' }); agent(s, { model: pick })`;
	assert.equal(
		newestInScript(script, "claude-bridge", models),
		`agent(p, { model: 'claude-bridge/claude-opus-5-10' }); agent(q, {"model": "claude-bridge/claude-sonnet-5-6", label: "opus"}); agent(r, { model: 'claude-opus-4-6' }); agent(s, { model: pick })`,
	);
});
