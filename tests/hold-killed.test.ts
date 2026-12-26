import assert from "node:assert/strict";
import { test } from "node:test";
import { holdKilled } from "../lib/hold-killed.ts";

function session() {
	const sent: [string, boolean | undefined][] = [];
	let end = () => {};
	const pi = holdKilled({ on: (_e: string, h: () => void) => (end = h), sendMessage: (m: any, o: any) => void sent.push([m.content, o?.triggerTurn]) }, 30);
	return { sent, end: () => end(), notice: (content: string) => pi.sendMessage({ content }, { triggerTurn: true }) };
}
const KILLED = 'Background command b1 ("npm test") failed (exit code 137). Output: /tmp/x';
const later = () => new Promise((r) => setTimeout(r, 60));

test("a command that ends by itself wakes the model at once", () => {
	const s = session();
	s.notice('Background command b1 ("npm test") failed (exit code 1). Output: /tmp/x');
	assert.equal(s.sent[0][1], true);
});

test("a killed command wakes the model a moment later, once", async () => {
	const s = session();
	s.notice(KILLED);
	assert.equal(s.sent.length, 0);
	await later();
	s.end();
	assert.deepEqual(s.sent, [[KILLED, true]]);
});

test("a command killed as pi ends is saved, and starts no reply", async () => {
	const s = session();
	s.notice(KILLED);
	s.end();
	await later();
	assert.deepEqual(s.sent, [[KILLED, false]]);
});
