// Claude Code SubagentStop hooks for @tintinweb/pi-subagents runs. The hook gets Claude's
// payload, with agent_transcript_path pointing at a Claude-format copy of the agent's session.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { commandsFor, readHooks, runHook } from "../lib/claude-hooks.ts";
import { claudeTranscript } from "../lib/claude-transcript.ts";

interface AgentEvent {
	id?: string;
	type?: string;
	status?: string;
	result?: string;
	sessionFile?: string;
}

function transcriptFor(agent: AgentEvent, sessionId: string, cwd: string): string | undefined {
	if (!agent.sessionFile) return undefined;
	try {
		const body = claudeTranscript(readFileSync(agent.sessionFile, "utf8"), { sessionId, cwd });
		const dir = join(tmpdir(), `pi-harness-${process.getuid?.() ?? 0}`);
		mkdirSync(dir, { recursive: true, mode: 0o700 });
		const path = join(dir, `${agent.id ?? "agent"}.jsonl`);
		writeFileSync(path, body, { mode: 0o600 });
		return path;
	} catch {
		return undefined;
	}
}

export default function (pi: ExtensionAPI) {
	let ctx: ExtensionContext | undefined;
	pi.on("session_start", (_e, c) => {
		ctx = c;
	});

	const onEnd = async (data: unknown) => {
		const agent = (data ?? {}) as AgentEvent;
		if (!ctx || !agent.type) return;
		const hooks = commandsFor(readHooks("SubagentStop"), agent.type);
		if (hooks.length === 0) return;
		const cwd = ctx.cwd;
		const sessionId = ctx.sessionManager.getSessionId();
		const path = transcriptFor(agent, sessionId, cwd);
		const payload = {
			session_id: sessionId,
			cwd,
			hook_event_name: "SubagentStop",
			stop_hook_active: false,
			agent_id: agent.id,
			agent_type: agent.type,
			...(path ? { agent_transcript_path: path } : {}),
			...(agent.result !== undefined ? { last_assistant_message: agent.result } : {}),
		};
		await Promise.all(hooks.map((h) => runHook(h, payload, cwd)));
	};
	pi.events.on("subagents:completed", onEnd);
	pi.events.on("subagents:failed", onEnd);
}
