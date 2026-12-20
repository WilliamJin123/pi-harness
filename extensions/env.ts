// `piHarness.env` in pi's settings: variables set for the session and every tool it runs.
// Named keys only, unlike importing Claude's whole env block: that block can carry
// CLAUDE_CODE_* switches that would reach the Claude Code child a bridge provider starts.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
	const apply = () => {
		const env = (pi.getSettings() as { piHarness?: { env?: Record<string, unknown> } }).piHarness?.env;
		if (!env || typeof env !== "object") return;
		for (const [key, value] of Object.entries(env)) {
			if (typeof value === "string") process.env[key] = value.replace(/^~(?=\/)/, process.env.HOME ?? "~");
		}
	};
	try {
		apply(); // settings may not be ready while extensions load
	} catch {}
	pi.on("session_start", apply);
}
