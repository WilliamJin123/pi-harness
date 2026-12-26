// One shell runner for skill lines and hooks.

import { spawn } from "node:child_process";

export interface RunResult {
	code: number | null;
	stdout: string;
	stderr: string;
}

const DRAIN_MS = 200; // quiet time after the shell exits before a background job's output is left behind

export function runBash(cmd: string, opts: { cwd: string; stdin?: string; timeoutMs?: number }): Promise<RunResult> {
	return new Promise((resolve) => {
		// Its own process group, so a timeout reaches what the shell started.
		const child = spawn("bash", ["-c", cmd], { cwd: opts.cwd, env: process.env, detached: true });
		let stdout = "";
		let stderr = "";
		let exited = false;
		let timedOut = false;
		let drain: NodeJS.Timeout | undefined;
		const leave = () => {
			child.stdout.destroy();
			child.stderr.destroy();
		};
		const kill = (signal: NodeJS.Signals) => {
			try {
				process.kill(-child.pid!, signal);
			} catch {
				child.kill(signal);
			}
		};
		const timer = setTimeout(() => {
			if (exited) return leave(); // only a background job is left: it goes on
			timedOut = true;
			kill("SIGTERM");
			setTimeout(() => kill("SIGKILL"), 1000); // for what ignores SIGTERM
		}, opts.timeoutMs ?? 30_000);
		const done = (code: number | null, err = stderr) => {
			clearTimeout(timer);
			clearTimeout(drain);
			resolve({ code: timedOut ? null : code, stdout, stderr: err });
		};
		const read = (add: (d: string) => void) => (d: string) => {
			add(d);
			drain?.refresh();
		};
		child.stdout.setEncoding("utf8").on("data", read((d) => (stdout += d)));
		child.stderr.setEncoding("utf8").on("data", read((d) => (stderr += d)));
		child.on("exit", () => {
			exited = true;
			drain = setTimeout(leave, DRAIN_MS);
		});
		child.on("error", (err) => done(127, String(err)));
		child.on("close", (code) => done(code));
		child.stdin.on("error", () => {});
		child.stdin.end(opts.stdin ?? "");
	});
}
