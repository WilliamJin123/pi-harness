import assert from "node:assert/strict";
import { test } from "node:test";
import { footerLine, place } from "../lib/footer.ts";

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
