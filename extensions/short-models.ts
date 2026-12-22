// A subagent call or workflow script with a bare model name ("sonnet") runs the newest one of the
// session's provider. An exact id or a version ("claude-opus-4-6", "opus 4.6") passes through.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { newestInScript, newestOf } from "../lib/short-model.ts";

export default function (pi: ExtensionAPI) {
	pi.on("tool_call", (event, ctx) => {
		const provider = ctx.model?.provider;
		if (event.toolName === "Agent") {
			const input = event.input as { model?: unknown };
			const model = newestOf(input.model, provider, ctx.modelRegistry.getAvailable());
			if (model) input.model = model;
		}
		if (event.toolName === "SubagentWorkflow") {
			const input = event.input as { script?: string; scriptPath?: string };
			let script = input.script;
			// scriptPath wins over script. The file stays as it is: a changed script goes inline.
			if (input.scriptPath) {
				try {
					script = readFileSync(resolve(ctx.cwd, input.scriptPath), "utf8");
				} catch {
					return;
				}
			}
			if (typeof script !== "string") return;
			const next = newestInScript(script, provider, ctx.modelRegistry.getAvailable());
			if (next === script) return;
			input.script = next;
			delete input.scriptPath;
		}
	});
}
