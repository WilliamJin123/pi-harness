import assert from "node:assert/strict";
import { test } from "node:test";
import { bashRunner, commandLines, expandSkillText } from "../lib/skill-commands.ts";

test("only whole !`cmd` lines count", () => {
	const text = "intro\n!`echo a`\nsee ``!`cmd` `` in prose\n12\t!`echo b`\n  !`echo c`  ";
	assert.deepEqual(
		commandLines(text).map((l) => l.cmd),
		["echo a", "echo b", "echo c"],
	);
});

test("lines become output; a failure says so", async () => {
	const run = bashRunner({ cwd: process.cwd() });
	const out = await expandSkillText("# t\n!`printf 'x\\ny\\n'`\n!`exit 3`\nend", run);
	const lines = out.split("\n");
	assert.deepEqual(lines.slice(0, 3), ["# t", "x", "y"]);
	assert.match(lines[3] ?? "", /^\(command failed, exit 3: exit 3\)$/);
	assert.equal(lines.at(-1), "end");
});

test("a text with no command lines is unchanged", async () => {
	const t = "plain\ntext";
	assert.equal(await expandSkillText(t, async () => assert.fail("ran")), t);
});
