// The plan's limits in pi's footer, as Claude Code's status line shows them: weekly % (and 5-hour %
// when the plan reports it) with the reset time. Read from each claude-bridge response's headers.
// Until the first response: the last reading in the spend log (`piHarness.usageLog`), if it is on.

import { closeSync, openSync, readSync, statSync } from "node:fs";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { type Limits, limitsOf, limitsText } from "../lib/plan-limits.ts";

const KEY = "plan-limits";

// The last `limits` row in the spend log's final 256 KB.
const lastLogged = (file: string): Limits | null => {
	try {
		const size = statSync(file).size;
		const n = Math.min(size, 256 * 1024);
		const buf = Buffer.alloc(n);
		const fd = openSync(file, "r");
		readSync(fd, buf, 0, n, size - n);
		closeSync(fd);
		const lines = buf.toString("utf8").split("\n").reverse();
		for (const line of lines) {
			if (!line.includes('"kind":"limits"')) continue;
			try {
				return (JSON.parse(line) as { limits?: Limits }).limits ?? null;
			} catch {}
		}
	} catch {}
	return null;
};

export default function (pi: ExtensionAPI) {
	const show = (ctx: ExtensionContext, l: Limits | null) => {
		const text = l && limitsText(l);
		if (text && ctx.hasUI) ctx.ui.setStatus(KEY, text);
	};

	pi.on("session_start", (_e, ctx) => {
		const path = (pi.getSettings() as { piHarness?: { usageLog?: unknown } }).piHarness?.usageLog;
		if (typeof path === "string") show(ctx, lastLogged(path.replace(/^~(?=\/)/, process.env.HOME ?? "~")));
	});

	pi.on("after_provider_response", (event, ctx) => {
		const l = limitsOf((event as { headers?: Record<string, string> }).headers ?? {});
		if (Object.keys(l).length) show(ctx, l);
	});
}
