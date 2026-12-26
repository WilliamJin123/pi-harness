import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { askSummary, askThrough } from "../lib/paseo-ask.ts";
import { asCard, cardArgs } from "../lib/paseo-card.mjs";
import { PaseoLink, slim } from "../lib/paseo-link.ts";
import { alone, setCommand } from "../lib/paseo-list.ts";

const Q = [
	{ question: "Which color?", options: [{ label: "Red", reason: "warm" }, { label: "Blue" }] },
	{ question: "Which sizes?", multiSelect: true, options: [{ label: "S" }, { label: "M" }, { label: "L" }] },
];
const replies = (...list: (string | undefined)[]) => {
	const next = async () => list.shift();
	return { select: next, input: next };
};
const wait = async (ok: () => unknown, ms = 5000) => {
	for (const end = Date.now() + ms; !ok(); ) {
		if (Date.now() > end) throw new Error("timed out");
		await new Promise((r) => setTimeout(r, 20));
	}
};

test("ask through dialogs: a pick, several picks, own words, a dismissal", async () => {
	const picked = await askThrough(Q, replies("1. Red — warm", "1,3"));
	assert.deepEqual(picked, { kind: "submit", answers: [{ index: 0, question: "Which color?", selected: [0] }, { index: 1, question: "Which sizes?", selected: [0, 2] }], skipped: [] });
	assert.equal(askSummary(picked, Q), "Answered 2 of 2 questions.\n1. Which color? => Red\n2. Which sizes? => S, L");
	const own = await askThrough(Q, replies("3. Type something.", "green", "any 2"));
	assert.equal(askSummary(own, Q), "Answered 2 of 2 questions.\n1. Which color? => custom: green\n2. Which sizes? => custom: any 2");
	assert.deepEqual(await askThrough(Q, replies("2. Blue", undefined)), { kind: "abort" });
});

test("the card: named as Paseo expects, and only when its limits hold", () => {
	assert.equal(cardArgs({ questions: Q })?.questions[1].header, "Question 2");
	assert.equal(cardArgs({ questions: [{ question: "?", options: [{ label: "only" }] }] }), undefined);
	const open = new Set<string>();
	assert.equal(asCard({ type: "tool_execution_start", toolName: "ask", toolCallId: "a", args: { questions: Q } }, open).toolName, "ask_user_question");
	assert.equal(asCard({ type: "tool_execution_end", toolName: "ask", toolCallId: "a" }, open).toolName, "ask_user_question");
	assert.equal(open.size, 0);
	assert.equal(asCard({ type: "tool_execution_end", toolName: "ask", toolCallId: "b" }, open).toolName, "ask");
});

test("a delta goes out without the message it repeats", () => {
	const big = { role: "assistant", responseId: "r", content: "x".repeat(999) };
	assert.deepEqual(slim({ type: "message_update", message: big, assistantMessageEvent: { type: "text_delta", delta: "x", partial: big } }), {
		type: "message_update",
		message: { role: "assistant", responseId: "r" },
		assistantMessageEvent: { type: "text_delta", delta: "x" },
	});
});

test("imports run one after the other, and a lock left by a crash does not block", async () => {
	const lock = join(mkdtempSync(join(tmpdir(), "lock-")), "l");
	mkdirSync(lock);
	utimesSync(lock, 1, 1);
	let inside = 0;
	let most = 0;
	const work = async () => {
		most = Math.max(most, ++inside);
		await new Promise((r) => setTimeout(r, 30));
		inside--;
	};
	await Promise.all([alone(work, lock), alone(work, lock), alone(work, lock)]);
	assert.equal(most, 1);
	assert.equal(existsSync(lock), false);
	await assert.rejects(alone(() => Promise.reject(new Error("x")), lock));
	assert.equal(existsSync(lock), false);
});

test("setup keeps the rest of Paseo's config", () => {
	const file = join(mkdtempSync(join(tmpdir(), "pc-")), "config.json");
	writeFileSync(file, '{"version":1,"daemon":{"relay":{"enabled":true}}}');
	assert.equal(setCommand(["node", "x"], file), true);
	assert.equal(setCommand(["node", "x"], file), false);
	assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { version: 1, daemon: { relay: { enabled: true } }, agents: { providers: { pi: { command: ["node", "x"] } } } });
});

// A terminal session, as far as the link sees one.
function terminal(dir: string, id: string) {
	const sent: any[] = [];
	const set: any[] = [];
	const notes: string[] = [];
	const state = { idle: true };
	const model = { provider: "p", id: "here" };
	const other = { provider: "p", id: "other" };
	const ctx: any = {
		isIdle: () => state.idle,
		abort: () => (state.idle = true),
		model,
		ui: { notify: (t: string) => notes.push(t), select: (_t: string, _o: string[], o: any) => new Promise((r) => o.signal?.addEventListener("abort", () => r(undefined))) },
		sessionManager: { getSessionId: () => id, getSessionFile: () => `/x/1_${id}.jsonl`, getEntries: () => [{ id: "e1", type: "message", message: { role: "user", content: "hi" } }] },
		modelRegistry: { getAvailable: () => [model, other], find: (_p: string, m: string) => [model, other].find((x) => x.id === m) },
		getContextUsage: () => ({ tokens: 1 }),
	};
	const pi: any = { getThinkingLevel: () => "high", getSessionName: () => "n", getCommands: () => [], sendUserMessage: (text: string, o: any) => sent.push([text, o.deliverAs]), setModel: async (m: any) => set.push(m) };
	return { link: new PaseoLink(pi, ctx, dir), ctx, sent, set, notes, state };
}

// The stand-in, as Paseo starts it, with a fake pi that logs each start and stop.
function standIn(dir: string, args: string[]) {
	const bin = join(dir, "pi");
	const log = join(dir, "log");
	writeFileSync(
		bin,
		`#!/usr/bin/env node
const fs = require("fs"); const log = (t) => fs.appendFileSync(${JSON.stringify(log)}, t + "\\n");
log("start " + process.argv.slice(2).join(" "));
process.on("SIGTERM", () => { log("stop"); process.exit(0); });
let rest = ""; const out = (o) => console.log(JSON.stringify(o));
process.stdin.on("data", (d) => { const p = (rest + d).split("\\n"); rest = p.pop(); for (const l of p) { const m = JSON.parse(l); if (m.message === "work") out({ type: "agent_start" }); out({ id: m.id, type: "response", command: m.type, success: true, data: { from: "own", sessionId: "s1" } }); if (m.message === "work") setTimeout(() => out({ type: "agent_settled" }), 700); } });
process.stdin.on("end", () => process.exit(0));
`,
	);
	chmodSync(bin, 0o755);
	const child: ChildProcess = spawn(process.execPath, [fileURLToPath(new URL("../bin/paseo-pi.mjs", import.meta.url)), "--mode", "rpc", ...args], { env: { ...process.env, PASEO_PI_BIN: bin, PASEO_PI_DIR: dir }, stdio: ["pipe", "pipe", "inherit"] });
	const got: any[] = [];
	let rest = "";
	child.stdout!.on("data", (d) => {
		const parts = (rest + d).split("\n");
		rest = parts.pop()!;
		got.push(...parts.map((p) => JSON.parse(p)));
	});
	let n = 0;
	const ask = async (m: any) => {
		const id = `q${++n}`;
		child.stdin!.write(`${JSON.stringify({ id, ...m })}\n`);
		await wait(() => got.some((g) => g.id === id && g.type === "response"));
		return got.find((g) => g.id === id && g.type === "response");
	};
	return { child, got, ask, log: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []) };
}

test("joins the open terminal, survives its reload, and falls back to a pi of its own", async () => {
	const dir = mkdtempSync(join(tmpdir(), "pl-"));
	const one = terminal(dir, "s1");
	await one.link.open();
	assert.equal(statSync(join(dir, "s1.sock")).mode & 0o777, 0o600);
	const p = standIn(dir, ["--session", "/x/1_s1.jsonl", "--thinking", "low"]);
	try {
		assert.equal((await p.ask({ type: "get_state" })).data.model.id, "here");
		assert.deepEqual((await p.ask({ type: "prompt", message: "hello" })).data, { disposition: "started" });
		one.state.idle = false;
		assert.deepEqual((await p.ask({ type: "steer", message: "wait" })).data, { disposition: "queued" });
		assert.deepEqual(one.sent, [["hello", "followUp"], ["wait", "steer"]]);
		assert.deepEqual(p.log(), [], "no second pi while the terminal has the session");

		// Paseo puts its remembered model back right after it lists the models; a person's choice comes later.
		await p.ask({ type: "get_available_models" });
		assert.equal((await p.ask({ type: "set_model", provider: "p", modelId: "other" })).data.id, "here");
		assert.equal(one.set.length, 0);

		one.link.event({ type: "agent_start" }, one.ctx);
		await wait(() => p.got.some((g) => g.type === "agent_start"));
		one.link.close("reload");
		await wait(() => p.got.some((g) => g.type === "agent_settled"));
		const two = terminal(dir, "s1");
		const late = p.ask({ type: "prompt", message: "after reload" });
		await new Promise((r) => setTimeout(r, 400));
		await two.link.open();
		await late;
		assert.deepEqual(two.sent, [["after reload", "followUp"]]);

		two.link.close("quit");
		assert.equal((await p.ask({ type: "prompt", message: "work" })).data.from, "own");
		assert.deepEqual(p.log(), ["start --mode rpc --session /x/1_s1.jsonl"], "the session's own thinking level wins");

		// A terminal opens the session while our pi works: it moves over when the run ends, and says what was missed.
		const three = terminal(dir, "s1");
		await three.link.open();
		await new Promise((r) => setTimeout(r, 300));
		assert.equal(p.log().length, 1);
		await wait(() => p.log().includes("stop") && three.link.linked);
		await wait(() => three.notes.length === 1);
		await p.ask({ type: "prompt", message: "there" });
		assert.deepEqual(three.sent, [["there", "followUp"]]);
		three.link.close("quit");
	} finally {
		p.child.kill();
	}
});

test("a session that Paseo started moves to a terminal that opens it", async () => {
	const dir = mkdtempSync(join(tmpdir(), "pn-"));
	const p = standIn(dir, []);
	try {
		assert.equal((await p.ask({ type: "get_state" })).data.from, "own");
		const t = terminal(dir, "s1");
		await t.link.open();
		await wait(() => t.link.linked);
		await wait(() => p.log().includes("stop"));
		assert.equal(p.child.exitCode, null);
		t.link.close("quit");
	} finally {
		p.child.kill();
	}
});

test("Stop answers only when the run is over", async () => {
	const dir = mkdtempSync(join(tmpdir(), "ps-"));
	const t = terminal(dir, "s1");
	await t.link.open();
	const p = standIn(dir, ["--session", "s1"]);
	try {
		await p.ask({ type: "get_state" });
		t.state.idle = false;
		t.ctx.abort = () => setTimeout(() => (t.state.idle = true), 300);
		const start = Date.now();
		await p.ask({ type: "abort" });
		assert.ok(Date.now() - start >= 290);
		assert.deepEqual((await p.ask({ type: "prompt", message: "instead" })).data, { disposition: "started" });
	} finally {
		p.child.kill();
		t.link.close("quit");
	}
});

test("a dialog during a run shows on both sides, and Paseo's answer closes the terminal's", async () => {
	const dir = mkdtempSync(join(tmpdir(), "pd-"));
	const t = terminal(dir, "s1");
	await t.link.open();
	t.link.shareDialogs(t.ctx.ui);
	const p = standIn(dir, ["--session", "s1"]);
	try {
		await p.ask({ type: "get_state" });
		t.state.idle = false;
		const answer = t.ctx.ui.select("Allow?", ["Yes", "No"]);
		await wait(() => p.got.some((g) => g.method === "select"));
		const id = p.got.find((g) => g.method === "select").id;
		p.child.stdin!.write(`${JSON.stringify({ type: "extension_ui_response", id, value: "No" })}\n`);
		assert.equal(await answer, "No");
	} finally {
		p.child.kill();
		t.link.close("quit");
	}
});
