#!/usr/bin/env node
// usage-report [log]: the usage log per /usage-mark label and provider: messages, tokens,
// cache hit share, and the plan's weekly utilization at the first and last reading.

import { readFileSync } from "node:fs";
import { homedir } from "node:os";

const file = process.argv[2] ?? `${homedir()}/.pi/agent/usage-log.jsonl`;
const rows = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const groups = new Map();
let label = "(no mark)";
for (const r of rows) {
	if (r.kind === "mark") {
		label = r.label || "(no label)";
		continue;
	}
	const key = `${label}\t${r.provider ?? ""}`;
	const g = groups.get(key) ?? { label, provider: "", messages: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, first: null, last: null };
	if (r.kind === "message") {
		g.provider = r.provider;
		g.messages += 1;
		for (const k of ["input", "output", "cacheRead", "cacheWrite"]) g[k] += r.usage?.[k] ?? 0;
	} else if (r.kind === "limits") {
		const u = r.limits["anthropic-ratelimit-unified-7d-utilization"];
		if (u !== undefined) {
			g.first ??= u;
			g.last = u;
		}
	}
	groups.set(key, g);
}
const out = [...groups.values()].filter((g) => g.messages).map((g) => {
	const prompt = g.input + g.cacheRead + g.cacheWrite;
	return {
		label: g.label,
		provider: g.provider,
		messages: g.messages,
		input: g.input,
		output: g.output,
		cacheRead: g.cacheRead,
		cacheWrite: g.cacheWrite,
		cacheHit: prompt ? `${Math.round((100 * g.cacheRead) / prompt)}%` : "-",
		week: g.first === null ? "-" : `${g.first} → ${g.last}`,
	};
});
console.table(out);
