import assert from "node:assert/strict";
import { test } from "node:test";
import { settled, shareTranscript, sideQuestion } from "../lib/btw.ts";

const user = { role: "user", content: "go" };
const calls = (...ids: string[]) => ({ role: "assistant", content: ids.map((id) => ({ type: "toolCall", id })) });
const result = (toolCallId: string) => ({ role: "toolResult", toolCallId, content: [] });

test("a turn with a tool call still open is left out, and the question names the call", () => {
	const done = [user, calls("a"), result("a")];
	const open = settled([...done, calls("b", "c"), result("b")]);
	assert.deepEqual(open.messages, done);
	assert.deepEqual(open.running.map((c) => c.id), ["c"]);
	assert.match(sideQuestion("why?", [{ type: "toolCall", name: "bash", arguments: { command: "sleep 9" } }], ["read"]), /^why\?[^]*bash \{"command":"sleep 9"\}/);
	assert.equal(settled([...done, calls("b", "c"), result("b"), result("c")]).messages.length, 6);
	assert.deepEqual(settled([user]), { messages: [user], running: [] });
});

test("a side session starts from a copy of the main transcript link and leaves no trace", () => {
	const KEY = Symbol.for("claude-bridge:sessionRegistry");
	const main = { ccSessionId: "cc1", digests: ["x"], dirtyTail: false };
	const sessions = { states: new Map<string, any>([["main", main]]), loaded: new Set(["main"]) };
	(globalThis as any)[KEY] = sessions;
	const forget = shareTranscript("main", "side");
	assert.equal(sessions.states.get("side").ccSessionId, "cc1");
	sessions.states.get("side").digests.push("y");
	assert.deepEqual(main, { ccSessionId: "cc1", digests: ["x"], dirtyTail: false });
	forget();
	assert.deepEqual([...sessions.states.keys(), ...sessions.loaded], ["main", "main"]);
	delete (globalThis as any)[KEY];
	shareTranscript("main", "side")(); // no bridge: nothing to do
});
