// Claude Code's user-scope hook config, read for the events pi-harness runs itself.

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type RunResult, runBash } from "./run.ts";

export interface HookCommand {
	type?: string;
	command?: string;
	timeout?: number;
}
export interface HookMatcher {
	matcher?: string;
	hooks?: HookCommand[];
}

export function claudeSettingsFile(): string {
	return join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "settings.json");
}

export function readHooks(event: string, file = claudeSettingsFile()): HookMatcher[] {
	try {
		const parsed = JSON.parse(readFileSync(file, "utf8"));
		if (parsed.disableAllHooks === true) return [];
		const list = parsed.hooks?.[event];
		return Array.isArray(list) ? list : [];
	} catch {
		return [];
	}
}

/** Claude's matcher: empty or "*" matches all; otherwise a regex on the whole value. */
export function matches(matcher: string | undefined, value: string): boolean {
	if (!matcher || matcher === "*") return true;
	try {
		return new RegExp(`^(?:${matcher})$`).test(value);
	} catch {
		return matcher === value;
	}
}

export function commandsFor(matchers: HookMatcher[], value: string): HookCommand[] {
	return matchers
		.filter((m) => matches(m.matcher, value))
		.flatMap((m) => m.hooks ?? [])
		.filter((h) => (h.type ?? "command") === "command" && typeof h.command === "string");
}

export function runHook(hook: HookCommand, payload: unknown, cwd: string): Promise<RunResult> {
	return runBash(hook.command as string, { cwd, stdin: JSON.stringify(payload), timeoutMs: (hook.timeout ?? 60) * 1000 });
}
