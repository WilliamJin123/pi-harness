// At start: a model version that is new takes the limits of the version before it.
// Writes only missing entries, to models.json and settings.json in pi's agent folder.

import { readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type ExtensionAPI, getAgentDir } from "@earendil-works/pi-coding-agent";
import { inherit } from "../lib/new-model-limits.ts";

const PROVIDER = "claude-bridge";

function read(path: string): { text: string; value: Record<string, any> } {
	try {
		const text = readFileSync(path, "utf8");
		return { text, value: JSON.parse(text) };
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === "ENOENT") return { text: "", value: {} };
		throw e;
	}
}

function save(path: string, was: string, value: unknown): void {
	const text = `${JSON.stringify(value, null, 2)}\n`;
	if (was && JSON.stringify(JSON.parse(was)) === JSON.stringify(value)) return;
	const real = was ? realpathSync(path) : path;
	writeFileSync(`${real}.${process.pid}.tmp`, text, { mode: 0o600 });
	renameSync(`${real}.${process.pid}.tmp`, real);
}

export default function (pi: ExtensionAPI) {
	pi.on("session_start", async (_event, ctx) => {
		try {
			const files = { models: join(getAgentDir(), "models.json"), settings: join(getAgentDir(), "settings.json") };
			const models = read(files.models);
			const settings = read(files.settings);
			const ids = inherit(PROVIDER, ctx.modelRegistry.getAll(), models.value, settings.value, (id) => ctx.modelRegistry.find("anthropic", id)?.contextWindow);
			if (!ids.length) return;
			save(files.models, models.text, models.value);
			save(files.settings, settings.text, settings.value);
			if (ctx.hasUI) ctx.ui.notify(`New model limits set for ${ids.join(", ")}. Run /reload to use them.`, "info");
		} catch (e) {
			if (ctx.hasUI) ctx.ui.notify(`New model limits not set: ${(e as Error).message}`, "warning");
		}
	});
}
