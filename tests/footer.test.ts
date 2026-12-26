import assert from "node:assert/strict";
import { test } from "node:test";
import { footerParts, footerRows, place } from "../lib/footer.ts";

const footerLine = (...a: Parameters<typeof footerParts>) => footerParts(...a).join(a[3](" · "));
const rows = (parts: string[], width: number) => footerRows(parts, width, (t) => t.length, " · ");

test("folder first, then the status line, then the rest in order, on one row", () => {
	const s = new Map([
		["subagents", "1 agent"],
		["pi-code-status", "Opus 5.5 · high · 7d 26%"],
		["empty", "  "],
		["voice", "mic\non"],
	]);
	assert.equal(footerLine(undefined, "~/x", s, (t) => t), "~/x · Opus 5.5 · high · 7d 26% · 1 agent · mic on");
	assert.equal(footerLine(undefined, "", new Map(), (t) => t), "");
	assert.equal(footerLine("fix login", "~/x", new Map([["a", "1"]]), (t) => `<${t}>`, (t) => `[${t}]`), "[fix login]< · ><~/x>< · ><1>");
});

test("place: home as ~, the branch in brackets", () => {
	assert.equal(place("/u/w/Documents/pi-harness", "/u/w", "main"), "~/Documents/pi-harness (main)");
	assert.equal(place("/u/w", "/u/w", null), "~");
	assert.equal(place("/u/wx", "/u/w", undefined), "/u/wx");
});

test("two rows only when one is too narrow, broken between parts", () => {
	const parts = ["amazonprep", "~/Documents", "Opus 5.6", "high", "7d 4%", "⌊75k⌋ ⌈220k⌉"];
	assert.deepEqual(rows(parts, 80), [parts.join(" · ")]);
	assert.deepEqual(rows(parts, 55), ["amazonprep · ~/Documents · Opus 5.6 · high · 7d 4%", "⌊75k⌋ ⌈220k⌉"]);
	assert.deepEqual(rows(parts, 5), ["amazonprep", parts.slice(1).join(" · ")]);
	assert.deepEqual(rows(["one long part"], 5), ["one long part"]);
	assert.deepEqual(rows([], 5), [""]);
});
