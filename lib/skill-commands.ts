// Claude Code skill lines: a line that is only !`cmd` is replaced by the command's output.
// pi delivers SKILL.md raw, so the model would see the command instead of its output.

import { type RunResult, runBash } from "./run.ts";

// Optional line-number prefix ("12│ ", "12\t") so a numbered read also expands.
const LINE = /^(\s*(?:\d+\s*[│|:\t]\s?)?)!`([^`\n]+)`\s*$/;

export type Runner = (cmd: string) => Promise<RunResult>;

export function commandLines(text: string): { index: number; prefix: string; cmd: string }[] {
	const out: { index: number; prefix: string; cmd: string }[] = [];
	text.split("\n").forEach((line, index) => {
		const m = LINE.exec(line);
		if (m) out.push({ index, prefix: m[1] ?? "", cmd: m[2] ?? "" });
	});
	return out;
}

export function bashRunner(opts: { cwd: string; timeoutMs?: number }): Runner {
	return (cmd) => runBash(cmd, opts);
}

/** Replace each command line with its output; commands run in parallel. */
export async function expandSkillText(text: string, run: Runner): Promise<string> {
	const found = commandLines(text);
	if (found.length === 0) return text;
	const results = await Promise.all(found.map((f) => run(f.cmd)));
	const lines = text.split("\n");
	found.forEach((f, i) => {
		const r = results[i] as RunResult;
		const body =
			r.code === 0
				? r.stdout.replace(/\n+$/, "")
				: `(command failed, exit ${r.code ?? "killed"}: ${f.cmd}${r.stderr.trim() ? `\n${r.stderr.trim()}` : ""})`;
		lines[f.index] = f.prefix + body;
	});
	return lines.join("\n");
}
