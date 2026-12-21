import assert from "node:assert/strict";
import { test } from "node:test";
import { footerLine } from "../lib/footer.ts";

test("the status line goes first; the rest keep their order on one row", () => {
	const s = new Map([
		["subagents", "1 agent"],
		["pi-code-status", "Opus 5.5 · high · 7d 26%"],
		["empty", "  "],
		["voice", "mic\non"],
	]);
	assert.equal(footerLine(s, (t) => t), "Opus 5.5 · high · 7d 26% · 1 agent · mic on");
});

test("no statuses: an empty row", () => {
	assert.equal(footerLine(new Map(), (t) => t), "");
});
