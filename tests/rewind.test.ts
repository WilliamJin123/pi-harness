import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { type Edit, EditStore, plan, together, writeChange } from "../lib/rewind.ts";
import { between, calls, lastRewind, prompts } from "../lib/rewind-branch.ts";
import { toolPath } from "../lib/tool-path.ts";

const dir = mkdtempSync(join(tmpdir(), "rewind-test-"));
const B = (s: string | null) => (s === null ? null : Buffer.from(s));
let n = 0;
const file = (s?: string) => {
	const path = join(dir, `f${n++}`);
	if (s !== undefined) writeFileSync(path, s);
	return path;
};
const edit = (path: string, at: number, before: string | null, after: string | null): Edit => ({ path, at, before: B(before), after: B(after) });
const go = async (undo: Edit[], redo: Edit[] = []) => {
	const p = await plan(undo, redo);
	for (const c of p.changes) await writeChange(c);
	return p;
};
const ten = (over: Record<number, string> = {}) => Array.from({ length: 10 }, (_, i) => over[i] ?? `line ${i}`).join("\n") + "\n";

test("edits come back in reverse, and redo puts them on again", async () => {
	const f = file("c");
	const edits = [edit(f, 1, "a", "b"), edit(f, 2, "b", "c")];
	await go(edits);
	assert.equal(readFileSync(f, "utf8"), "a");
	await go([], edits);
	assert.equal(readFileSync(f, "utf8"), "c");
});

test("another session's work in the same file stays, before, between and after ours", async () => {
	const f = file(ten({ 0: "theirs", 4: "ours", 8: "ours too", 6: "" + "theirs again" }));
	await go([edit(f, 1, ten({ 0: "theirs" }), ten({ 0: "theirs", 4: "ours" })), edit(f, 2, ten({ 0: "theirs", 4: "ours" }), ten({ 0: "theirs", 4: "ours", 8: "ours too" }))]);
	assert.equal(readFileSync(f, "utf8"), ten({ 0: "theirs", 6: "theirs again" }));
});

test("the same lines changed since: the file is left alone and named", async () => {
	const f = file(ten({ 4: "theirs over ours" }));
	const p = await go([edit(f, 1, ten(), ten({ 4: "ours" }))]);
	assert.deepEqual(p, { changes: [], conflicts: [f] });
	assert.equal(readFileSync(f, "utf8"), ten({ 4: "theirs over ours" }));
});

test("a file we made goes away, unless someone changed it since", async () => {
	const [mine, shared] = [file("new"), file("new, and more")];
	const p = await go([edit(mine, 1, null, "new"), edit(shared, 2, null, "new")]);
	assert.equal(existsSync(mine), false);
	assert.deepEqual(p.conflicts, [shared]);
	assert.equal(existsSync(shared), true);
});

test("two parallel edits of one file, both read before either wrote", async () => {
	const f = file(ten({ 1: "A", 8: "B" }));
	await go([edit(f, 1, ten(), ten({ 1: "A" })), edit(f, 2, ten(), ten({ 1: "A", 8: "B" }))]);
	assert.equal(readFileSync(f, "utf8"), ten());
});

test("records are private, hold any bytes, and a nested call is found by its parent", async () => {
	const s = new EditStore(join(dir, "store"));
	const raw = Buffer.from([0, 255, 10, 13]);
	await s.save("toolu_1", "toolu_1", { path: "/x", at: 1, before: null, after: raw });
	await s.save("toolu_1", "child:2", { path: "/y", at: 2, before: raw, after: null });
	const got = (await s.load(["toolu_1", "toolu_none"])).get("toolu_1")!;
	assert.equal(got.length, 2);
	assert.deepEqual(got.find((e) => e.path === "/x")!.after, raw);
	assert.equal(statSync(join(s.dir, readdirSync(s.dir)[0]!)).mode & 0o777, 0o600);
	await s.prune(-1);
	assert.equal(readdirSync(s.dir).length, 0);
});

const msg = (id: string, role: string, content: any, more = {}) => ({ id, type: "message", timestamp: "2026-01-01T00:00:00Z", message: { role, content, ...more } });
const call = (id: string, name: string) => ({ type: "toolCall", id, name, arguments: {} });

test("reads the branch: prompts, calls, and where two branches part", () => {
	const branch = [
		msg("1", "user", "first\n thing"),
		msg("2", "assistant", [call("e1", "edit"), call("s1", "bash"), call("a1", "Agent")]),
		msg("3", "toolResult", [], { toolCallId: "e1", toolName: "edit", isError: false }),
		msg("4", "toolResult", [], { toolCallId: "e2", toolName: "write", isError: true }),
		msg("5", "user", [{ type: "image" }]),
		msg("6", "user", [{ type: "text", text: "" }]),
		msg("7", "user", []),
	];
	assert.deepEqual(prompts(branch).map((p) => p.text), ["(picture)", "first thing"]);
	assert.deepEqual(calls(branch), { edits: ["e1", "s1"], direct: ["e1"], shell: 1, agents: 1, seen: 0 });
	const { left, joined } = between(branch, [...branch.slice(0, 2), msg("9", "user", "x")]);
	assert.deepEqual([left.map((e) => e.id), joined.map((e) => e.id)], [["3", "4", "5", "6", "7"], ["9"]]);
});

test("a rewind can be undone until the next message", () => {
	const r = { id: "r", type: "custom", customType: "rewind", data: { from: "5", moved: true, files: true } };
	assert.equal(lastRewind([msg("1", "user", "a"), r])?.from, "5");
	assert.equal(lastRewind([r, msg("1", "user", "a")]), undefined);
	assert.equal(lastRewind([r, { ...r, data: { ...r.data, undone: true } }]), undefined);
});

const mark = (customType: string, data = {}) => ({ id: customType, type: "custom", customType, data });

test("shell commands count as reported from the mark on; a subagent's edits are found by their entry", () => {
	const old = msg("1", "assistant", [call("s1", "bash")]);
	const now = [msg("2", "assistant", [call("s2", "bash"), call("a2", "Agent")]), mark("rewind-agent", { agent: "x", callId: "agent_1" })];
	assert.deepEqual(calls([old, mark("rewind-shell"), ...now]), { edits: ["s1", "s2", "agent_1"], direct: [], shell: 1, agents: 0, seen: 1 });
	assert.deepEqual(calls(now, [mark("rewind-shell")]), { edits: ["s2", "agent_1"], direct: [], shell: 0, agents: 0, seen: 1 });
	assert.equal(lastRewind([mark("rewind", { from: "5" }), mark("rewind-agent")])?.from, "5");
});

test("a list in one record, missed files change nothing, a deleted script comes back executable", async () => {
	const s = new EditStore(join(dir, "store2"));
	const [script, big] = [file(), file("big now")];
	await s.save("c", "c", [{ ...edit(script, 1, "#!/bin/sh\n", null), exec: true }, { ...edit(big, 1, null, null), missed: true }]);
	const got = (await s.load(["c"])).get("c")!;
	assert.equal(got.length, 2);
	assert.deepEqual((await go(got)).conflicts, []);
	assert.equal(readFileSync(script, "utf8"), "#!/bin/sh\n");
	assert.equal(statSync(script).mode & 0o111, 0o111);
	assert.equal(readFileSync(big, "utf8"), "big now");
});

test("a file in a folder that is gone is no clash", async () => {
	assert.deepEqual(await plan([edit(join(dir, "gone", "f"), 1, "a", "b")]), { changes: [], conflicts: [] });
	assert.deepEqual((await plan([edit(join(dir, "f-gone"), 1, "a", "b")])).conflicts, [join(dir, "f-gone")]);
});

test("one path for a file, before and after it exists, through a linked folder", () => {
	mkdirSync(join(dir, "real"));
	symlinkSync(join(dir, "real"), join(dir, "link"));
	const before = toolPath("link/new/x", dir, false);
	mkdirSync(join(dir, "real", "new"));
	writeFileSync(join(dir, "real", "new", "x"), "");
	assert.equal(before, toolPath("link/new/x", dir, false));
	assert.equal(before, realpathSync(join(dir, "real", "new", "x")));
});

test("a long command and edits made while it ran come back as one", async () => {
	const f = file("D");
	const long = { ...edit(f, 9, "A", "D"), from: 1 };
	const inside = [edit(f, 3, "A", "B"), edit(f, 5, "B", "C")];
	assert.deepEqual((await go([...inside, long])).conflicts, []);
	assert.equal(readFileSync(f, "utf8"), "A");
	await go([], [long, ...inside]);
	assert.equal(readFileSync(f, "utf8"), "D");
	// Two commands that overlap: first text to last text. One after them stays its own.
	const [x, y, z] = [{ ...edit(f, 5, "A", "C"), from: 1 }, { ...edit(f, 8, "B", "D"), from: 3 }, edit(f, 9, "D", "E")];
	assert.deepEqual(together([z, y, x]).map((e) => [String(e.before), String(e.after)]), [["A", "D"], ["D", "E"]]);
});
