// Claude Code's user-scope hook config, read for the events pi-harness runs itself.

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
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

const CLAUDE_NAMES: Record<string, string> = { bash: "Bash", read: "Read", grep: "Grep", find: "Glob", ls: "LS" };

/** What a PreToolUse hook's result says: the reason to block the call, or undefined. A hook that timed out blocks. */
export function blockReason({ code, stdout, stderr }: RunResult): string | undefined {
	if (code === 2) return stderr.trim() || "Blocked by a hook.";
	if (code === null) return "A PreToolUse hook timed out.";
	try {
		const said = JSON.parse(stdout);
		const verdict = said.hookSpecificOutput?.permissionDecision ?? said.decision;
		if (["deny", "ask", "block"].includes(verdict)) return said.hookSpecificOutput?.permissionDecisionReason ?? said.reason ?? "Blocked by a hook.";
	} catch {}
	return undefined;
}

/** Runs the PreToolUse hooks for a call that pi's own tool events do not see. */
export async function blockedByHook(tool: string, input: Record<string, unknown>, session: { id: string; cwd: string }): Promise<string | undefined> {
	const tool_name = CLAUDE_NAMES[tool] ?? tool;
	const tool_input = typeof input.path === "string" ? { ...input, file_path: resolve(session.cwd, input.path) } : input;
	const payload = { session_id: session.id, cwd: session.cwd, hook_event_name: "PreToolUse", tool_name, tool_input };
	const results = await Promise.all(commandsFor(readHooks("PreToolUse"), tool_name).map((hook) => runHook(hook, payload, session.cwd)));
	return results.map(blockReason).find(Boolean);
}
