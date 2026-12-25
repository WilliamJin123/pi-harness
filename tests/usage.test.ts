import assert from "node:assert/strict";
import { test } from "node:test";
import { accountLines, fromLog, fromPaseo, tableLines, totals, until } from "../lib/usage.ts";

const plain = (_t: string, s: string) => s;
const now = Date.parse("2026-12-25T05:00:00Z");

test("accounts from Paseo: limits, spend, and a rejected login last", () => {
	const all = fromPaseo([
		{ sourceLabel: "Cursor", account: {}, report: { status: "unavailable", problem: { kind: "rejected", status: 401 } } },
		{ sourceLabel: "OpenRouter", account: { label: "key" }, report: { status: "available", windows: [], balances: [{ label: "Today", used: 1.5, unit: "usd" }] } },
		{ sourceLabel: "Claude", account: { label: "me" }, report: { status: "available", planLabel: "Ultra", windows: [{ label: "Weekly", usedPct: 99, resetsAt: "2026-12-25T06:00:00Z" }], details: [{ label: "Extra usage", value: "Disabled" }] } },
	]);
	assert.deepEqual(all.map((a) => a.name), ["Claude", "OpenRouter", "Cursor"]);
	const text = accountLines(all, now, plain, 10).join("\n");
	assert.match(text, /Claude {2}Ultra · me\n {2}Weekly {2}█{10} {2}99% {2}resets in 1h 0m/);
	assert.match(text, /Today: \$1\.50 used/);
	assert.match(text, /Cursor {2}login rejected/);
});

test("without Paseo, the last limits in the log count", () => {
	const row = (at: string, used: string) => ({ at, kind: "limits", limits: { "anthropic-ratelimit-unified-7d-utilization": used, "anthropic-ratelimit-unified-7d-reset": "1798178400" } });
	const [claude] = fromLog([row("2026-12-25T04:00:00Z", "0.5"), row("2026-12-25T04:10:00Z", "0.97")]);
	assert.deepEqual(claude.limits, [{ label: "Weekly", used: 97, resetsAt: Date.parse("2026-12-25T06:00:00Z"), tone: "error" }]);
	assert.deepEqual(fromLog([]), []);
});

test("totals: by price, from the start of the week, with today apart", () => {
	const row = (at: string, session: string, model: string, output: number) => ({ at, kind: "message", session, model, usage: { input: 0, output, cacheRead: 90, cacheWrite: 10 } });
	const price = (m: string) => ({ input: 0, output: m === "big" ? 5 : 1, cacheRead: 0, cacheWrite: 0 });
	const rows = [row("2026-12-10T00:00:00Z", "a", "big", 900), row("2026-12-24T01:00:00Z", "a", "big", 100), row("2026-12-25T01:00:00Z", "b", "small", 100), { kind: "mark", at: "2026-12-25T01:00:00Z" }];
	const out = totals(rows, Date.parse("2026-12-18T06:00:00Z"), Date.parse("2026-12-25T00:00:00Z"), (r) => r.session, price);
	assert.deepEqual(out.map((r) => [r.name, r.messages, r.output]), [["a", 1, 100], ["b", 1, 100]]);
	const table = tableLines("t", out, 1, 12, plain);
	assert.match(table[2], /^ {2}a {11} {3}83% {4}0% {8}1 {6}100 {3}90%$/);
	assert.match(table[3], /1 more {6} {3}17% {2}100%/);
});

test("a reset in words", () => {
	assert.match(until(now + 2 * 86_400_000 + 3_600_000, now), /^resets in 2d 1h/);
	assert.equal(until(now - 1, now), "has reset");
});
