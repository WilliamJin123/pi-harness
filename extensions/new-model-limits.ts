// At start: a model version that is new takes the limits of the version before it.
// Writes only missing entries, to models.json and settings.json in pi's agent folder.
// A window changed in models.json takes effect at the next turn, without /reload.

import { readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { type ExtensionAPI, type ExtensionContext, getAgentDir } from "@earendil-works/pi-coding-agent";
import { inherit, parseModels, savable } from "../lib/new-model-limits.ts";

const PROVIDER = "claude-bridge";

function read(path: string): { text: string; value: Record<string, any>; plain: boolean } {
	try {
		const text = readFileSync(path, "utf8");
		return { text, ...parseModels(text) };
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === "ENOENT") return { text: "", value: {}, plain: true };
		throw e;
	}
}

function save(path: string, { text: was, plain }: { text: string; plain: boolean }, value: Record<string, any>): void {
	const text = `${JSON.stringify(value, null, 2)}\n`;
	if (was && !savable(plain, parseModels(was).value, value, basename(path))) return;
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
		let ids: string[] = [];
		try {
			const files = { models: modelsPath(), settings: join(getAgentDir(), "settings.json") };
			const models = read(files.models);
			const settings = read(files.settings);
			ids = inherit(PROVIDER, ctx.modelRegistry.getAll(), models.value, settings.value, (id) => ctx.modelRegistry.find("anthropic", id)?.contextWindow);
			if (!ids.length) return;
			save(files.models, models, models.value);
			save(files.settings, settings, settings.value);
			await refresh(ctx);
			if (ctx.hasUI) ctx.ui.notify(`New model limits set for ${ids.join(", ")}.`, "info");
		} catch (e) {
			if (ctx.hasUI) ctx.ui.notify(`New model limits not set${ids.length ? ` for ${ids.join(", ")}` : ""}: ${(e as Error).message}`, "warning");
		}
	});
}
