// A subagent call with a bare model name ("sonnet") runs the newest one of the session's provider.
// An exact id or a version ("claude-opus-4-6", "opus 4.6") passes through.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { newestOf } from "../lib/short-model.ts";

export default function (pi: ExtensionAPI) {
	pi.on("tool_call", (event, ctx) => {
		if (event.toolName !== "Agent") return;
		const input = event.input as { model?: unknown };
		const model = newestOf(input.model, ctx.model?.provider, ctx.modelRegistry.getAvailable());
		if (model) input.model = model;
	});
}
