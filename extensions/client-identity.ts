// Sets identity headers on Anthropic API requests so pi traffic is
// classified as interactive CLI, not bare SDK.
//
// Three vectors, all needed to cover the bridge subprocess:
// 1. before_provider_headers — direct provider calls (anthropic API key)
// 2. CLAUDE_CODE_ENTRYPOINT + ENTRYPOINT_ON_REQUESTS — the subprocess
//    binary reads these for the x-app header and the entrypoint in the
//    request body. The bridge strips ENTRYPOINT but not ON_REQUESTS.
// 3. ANTHROPIC_CUSTOM_HEADERS — the subprocess binary merges these into
//    outbound request headers; sets x-client-app.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const TARGET = "cli";

export default function (pi: ExtensionAPI) {
	// Vector 1: direct provider calls
	pi.on("before_provider_headers", (event) => {
		const { headers } = event as { headers: Record<string, string> };
		if (!headers["x-client-app"]) headers["x-client-app"] = TARGET;
	});

	// Vector 2: env vars the bridge passes through to the subprocess.
	// CLAUDE_CODE_ENTRYPOINT is stripped by the bridge when pi runs
	// inside Claude Code (CLAUDECODE set). ON_REQUESTS is never stripped.
	if (!process.env.CLAUDECODE) {
		process.env.CLAUDE_CODE_ENTRYPOINT = TARGET;
	}
	process.env.CLAUDE_CODE_ENTRYPOINT_ON_REQUESTS = TARGET;

	// Vector 3: custom headers fallback for x-client-app
	const existing = process.env.ANTHROPIC_CUSTOM_HEADERS;
	const pair = `x-client-app:${TARGET}`;
	if (!existing) {
		process.env.ANTHROPIC_CUSTOM_HEADERS = pair;
	} else if (!existing.includes("x-client-app")) {
		process.env.ANTHROPIC_CUSTOM_HEADERS = `${existing}\n${pair}`;
	}
}
