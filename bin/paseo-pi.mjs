#!/usr/bin/env node
// Paseo runs this in place of `pi`. While a terminal has the session open, it links Paseo to that
// terminal (extensions/paseo.ts holds the other end). Else it runs a pi of its own, and only when
// a message needs one, so a session file never has two writers.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { connect } from "node:net";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { asCard } from "../lib/paseo-card.mjs";

const args = process.argv.slice(2);
const beside = join(dirname(process.execPath), "pi");
const PI = process.env.PASEO_PI_BIN || (existsSync(beside) ? beside : "pi");
const DIR = process.env.PASEO_PI_DIR || join(process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent"), "paseo");
const RELOAD_MS = 15_000; // how long a terminal's /reload may keep Paseo waiting
const LOOK_MS = 250; // how often to look for a terminal that opened the session

const after = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
if (after("--mode") !== "rpc" || args.includes("--no-session")) passThrough();
else link();

/** `pi --version`, `pi update` and the like. */
function passThrough() {
	const child = spawn(PI, args, { stdio: "inherit" });
	for (const s of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(s, () => child.kill(s));
	child.on("error", (e) => (console.error(String(e)), process.exit(127)));
	child.on("exit", (code) => process.exit(code ?? 1));
}

function link() {
	mkdirSync(DIR, { recursive: true, mode: 0o700 });
	// `--session` is an id, or a file named <time>_<id>.jsonl.
	let id = after("--session")?.replace(/^.*[/_]/, "").replace(/\.jsonl$/, "");
	let end; // { kind: "terminal" | "own", send(line), close() }
	let opening; // the promise of the next end
	let waiting = []; // lines for an end that is not up yet
	let busy = false; // a run is going on
	let reloadUntil = 0;
	let joined = false; // a terminal had the session, so its model and thinking level win
	let ranAt = 0; // when our own pi last ended a run
	const asked = new Map(); // request id -> { command, line }, no answer yet
	const cards = new Set();
	const socket = () => id && join(DIR, `${id}.sock`);
	const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);

	const fromEnd = (text) => {
		let event;
		try {
			event = JSON.parse(text);
		} catch {
			return;
		}
		if (event.type === "link_closing") {
			reloadUntil = event.reason === "reload" ? Date.now() + RELOAD_MS : 0;
			// Its answers all came before this line, so it took none of the requests that still wait.
			const again = [...asked.values()].filter((a) => a.command !== "compact").map((a) => a.line);
			for (const [key, a] of asked) if (a.command !== "compact") asked.delete(key);
			lost();
			for (const l of again) take(l);
			return;
		}
		if (event.type === "response") {
			asked.delete(event.id);
			if (event.command === "get_state" && event.data?.sessionId) id = event.data.sessionId;
		}
		if (event.type === "agent_start") busy = true;
		if (event.type === "agent_settled") {
			busy = false;
			if (end?.kind === "own") ranAt = Date.now();
		}
		const shown = asCard(event, cards);
		if (shown === event) process.stdout.write(`${text}\n`);
		else out(shown);
		if (end?.kind === "own" && !busy && !asked.size) setImmediate(takeOver);
	};

	/** The end is gone: close what Paseo still waits for, so its turn does not hang. */
	const lost = () => {
		end = undefined;
		cards.clear();
		for (const [key, { command }] of asked) out({ id: key, type: "response", command, success: false, error: "The terminal closed this session. Send the message again." });
		asked.clear();
		if (busy) {
			busy = false;
			out({ type: "agent_end", messages: [], willRetry: false });
			out({ type: "agent_settled" });
		}
	};

	const lines = (stream, each) => {
		let rest = "";
		stream.setEncoding("utf8");
		stream.on("data", (d) => {
			const parts = (rest + d).split("\n");
			rest = parts.pop();
			for (const p of parts) if (p.trim()) each(p);
		});
	};

	const openTerminal = () =>
		new Promise((resolve) => {
			if (!socket() || !existsSync(socket())) return resolve(undefined);
			const s = connect(socket());
			s.once("error", () => resolve(undefined)); // a socket file left by a crash
			s.once("connect", () => {
				const me = { kind: "terminal", send: (l) => s.write(`${l}\n`), close: () => s.destroy() };
				joined = true;
				lines(s, fromEnd);
				s.on("error", () => {});
				s.on("close", () => {
					if (end === me) lost();
				});
				resolve(me);
			});
		});

	const openOwn = () => {
		let list = args;
		if (id) {
			const dropped = new Set(joined ? ["--session", "--model", "--thinking"] : ["--session"]);
			list = args.filter((a, i) => !dropped.has(a) && !dropped.has(args[i - 1]));
			list.push("--session", after("--session") ?? id);
		}
		const child = spawn(PI, list, { stdio: ["pipe", "pipe", "inherit"], env: { ...process.env, PI_IN_PASEO: "1" } });
		const me = {
			kind: "own",
			send: (l) => child.stdin.write(`${l}\n`),
			close: () =>
				new Promise((done) => {
					child.once("exit", done);
					child.kill("SIGTERM");
					setTimeout(() => child.kill("SIGKILL"), 5000).unref();
				}),
		};
		child.stdin.on("error", () => {});
		lines(child.stdout, fromEnd);
		child.on("error", (e) => (console.error(String(e)), process.exit(127)));
		child.on("exit", (code) => {
			if (end === me) process.exit(code ?? 1); // a real crash: Paseo must see it
		});
		return me;
	};

	const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
	const open = () => {
		opening ??= (async () => {
			let next = await openTerminal();
			while (!next && Date.now() < reloadUntil) {
				await sleep(150);
				next = await openTerminal();
			}
			end = next ?? openOwn();
			opening = undefined;
			for (const l of waiting.splice(0)) end.send(l);
		})();
		return opening;
	};

	/** A terminal opened the session. Move there, once our own pi has nothing left to do. */
	async function takeOver() {
		if (opening || end?.kind === "terminal" || !socket() || !existsSync(socket())) return;
		if (end && (busy || asked.size)) return;
		const own = end;
		opening = (async () => {
			const next = await openTerminal();
			if (next && own) {
				end = undefined;
				await own.close();
				// The terminal read the file before this run was in it.
				if (ranAt > statSync(socket()).birthtimeMs) next.send(JSON.stringify({ type: "link_stale" }));
			}
			end = next ?? own;
			opening = undefined;
			if (end) for (const l of waiting.splice(0)) end.send(l);
			else if (waiting.length) await open();
		})();
	}
	// Not fs.watch: Paseo's daemon outlives a logout, and macOS then refuses its children file events (EMFILE).
	const made = () => (socket() && statSync(socket(), { throwIfNoEntry: false })?.birthtimeMs) || 0;
	let seen = made();
	setInterval(() => {
		const now = made();
		if (now === seen) return;
		seen = now;
		if (now) void takeOver();
	}, LOOK_MS).unref();

	/** One line from Paseo. */
	function take(l) {
		try {
			const command = JSON.parse(l);
			if (command.id && command.type !== "extension_ui_response") asked.set(command.id, { command: command.type, line: l });
		} catch {}
		if (end && !opening) return end.send(l);
		waiting.push(l);
		void open();
	}
	lines(process.stdin, take);
	const stop = async () => {
		const last = end;
		end = undefined;
		await last?.close();
		process.exit(0);
	};
	process.stdin.on("end", stop);
	for (const s of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(s, stop);
	process.stdout.on("error", stop);
}
