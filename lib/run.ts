// One shell runner for skill lines and hooks.

import { spawn } from "node:child_process";

export interface RunResult {
	code: number | null;
	stdout: string;
	stderr: string;
}

export function runBash(cmd: string, opts: { cwd: string; stdin?: string; timeoutMs?: number }): Promise<RunResult> {
	return new Promise((resolve) => {
		const child = spawn("bash", ["-c", cmd], { cwd: opts.cwd, env: process.env });
		let stdout = "";
		let stderr = "";
		const timer = setTimeout(() => child.kill("SIGTERM"), opts.timeoutMs ?? 30_000);
		child.stdout.on("data", (d) => (stdout += d));
		child.stderr.on("data", (d) => (stderr += d));
		child.on("error", (err) => {
			clearTimeout(timer);
			resolve({ code: 127, stdout, stderr: String(err) });
		});
		child.on("close", (code) => {
			clearTimeout(timer);
			resolve({ code, stdout, stderr });
		});
		child.stdin.on("error", () => {});
		child.stdin.end(opts.stdin ?? "");
	});
}
