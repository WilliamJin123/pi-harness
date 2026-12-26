import assert from "node:assert/strict";
import { test } from "node:test";
import { runBash } from "../lib/run.ts";

const timed = async (cmd: string, timeoutMs?: number) => {
	const since = Date.now();
	return { ...(await runBash(cmd, { cwd: "/", timeoutMs })), ms: Date.now() - since };
};

test("a timeout ends the whole command, not only its shell", async () => {
	for (const cmd of ["sleep 5; echo late", "trap '' TERM; sleep 5; echo late"]) {
		const r = await timed(cmd, 300);
		assert.equal(r.code, null);
		assert.equal(r.stdout, "");
		assert.ok(r.ms < 3000, `${cmd}: ${r.ms} ms`);
	}
});

test("a job left in the background does not hold the result, and goes on", async () => {
	const r = await timed('(sleep 5; echo never) & echo "$!"');
	assert.equal(r.code, 0);
	assert.ok(r.ms < 3000, `${r.ms} ms`);
	assert.doesNotThrow(() => process.kill(Number(r.stdout), 0));
	process.kill(Number(r.stdout));
});

test("a character split between two writes stays whole", async () => {
	const r = await runBash("printf '\\303'; printf '\\303' >&2; sleep 0.2; printf '\\251'; printf '\\251' >&2", { cwd: "/" });
	assert.equal(r.stdout, "é");
	assert.equal(r.stderr, "é");
});
