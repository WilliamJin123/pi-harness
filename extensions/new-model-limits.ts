// At start: a model version that is new takes the limits of the version before it.
// Writes only missing entries, to models.json and settings.json in pi's agent folder.
// A window changed in models.json takes effect at the next turn, without /reload.

import { readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type ExtensionAPI, type ExtensionContext, getAgentDir } from "@earendil-works/pi-coding-agent";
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

const modelsPath = () => join(getAgentDir(), "models.json");
const stamp = () => statSync(modelsPath(), { throwIfNoEntry: false })?.mtimeMs;

export default function (pi: ExtensionAPI) {
	let seen = stamp();
	// Reads models.json again and gives the session's model its new window.
	const refresh = async (ctx: ExtensionContext) => {
		seen = stamp();
		await ctx.modelRegistry.refresh({ allowNetwork: false });
		const now = ctx.model && ctx.modelRegistry.find(ctx.model.provider, ctx.model.id);
		if (!now || now.contextWindow === ctx.model?.contextWindow) return;
		const level = pi.getThinkingLevel(); // setModel puts the default level back
		await pi.setModel(now);
		pi.setThinkingLevel(level);
	};
	pi.on("before_agent_start", async (_event, ctx) => {
		if (stamp() !== seen) await refresh(ctx);
	});
	pi.on("session_start", async (_event, ctx) => {
		try {
			const files = { models: modelsPath(), settings: join(getAgentDir(), "settings.json") };
			const models = read(files.models);
			const settings = read(files.settings);
			const ids = inherit(PROVIDER, ctx.modelRegistry.getAll(), models.value, settings.value, (id) => ctx.modelRegistry.find("anthropic", id)?.contextWindow);
			if (!ids.length) return;
			save(files.models, models.text, models.value);
			save(files.settings, settings.text, settings.value);
			await refresh(ctx);
			if (ctx.hasUI) ctx.ui.notify(`New model limits set for ${ids.join(", ")}.`, "info");
		} catch (e) {
			if (ctx.hasUI) ctx.ui.notify(`New model limits not set: ${(e as Error).message}`, "warning");
		}
	});
}
