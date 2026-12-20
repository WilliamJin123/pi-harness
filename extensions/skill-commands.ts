// Runs Claude Code's !`cmd` skill lines in pi: when the model reads a loaded skill's
// SKILL.md, and on /skill:name. Only skills pi itself loaded run (a stray SKILL.md in a
// checked-out repo does not), so project trust still gates project skills.

import { readFileSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { bashRunner, commandLines, expandSkillText } from "../lib/skill-commands.ts";

function real(path: string): string {
	try {
		return realpathSync(path);
	} catch {
		return path;
	}
}

function stripFrontmatter(text: string): string {
	return text.startsWith("---\n") ? text.replace(/^---\n[\s\S]*?\n---\n?/, "") : text;
}

export default function (pi: ExtensionAPI) {
	const skills = () =>
		pi
			.getCommands()
			.filter((c) => c.source === "skill")
			.map((c) => ({ name: c.name.replace(/^skill:/, ""), path: c.sourceInfo.path }));
	const isSkillFile = (path: string) => {
		const want = real(path);
		return skills().some((s) => real(s.path) === want);
	};

	pi.on("tool_result", async (event, ctx) => {
		if (event.toolName !== "read" || event.isError) return;
		const raw = event.input.path ?? event.input.file_path;
		if (typeof raw !== "string" || !raw.endsWith("SKILL.md")) return;
		if (!isSkillFile(resolve(ctx.cwd, raw.replace(/^~(?=\/)/, process.env.HOME ?? "~")))) return;
		const text = event.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
		if (commandLines(text).length === 0) return;
		const expanded = await expandSkillText(text, bashRunner({ cwd: ctx.cwd }));
		return { content: [{ type: "text", text: expanded }, ...event.content.filter((c) => c.type !== "text")] };
	});

	// pi expands /skill:name after this event and skips text that no longer starts with "/skill:".
	pi.on("input", async (event, ctx) => {
		if (!event.text.startsWith("/skill:")) return;
		const space = event.text.indexOf(" ");
		const name = space === -1 ? event.text.slice(7) : event.text.slice(7, space);
		const args = space === -1 ? "" : event.text.slice(space + 1).trim();
		const skill = skills().find((s) => s.name === name);
		if (!skill) return;
		const body = stripFrontmatter(readFileSync(skill.path, "utf8")).trim();
		if (commandLines(body).length === 0) return;
		const expanded = await expandSkillText(body, bashRunner({ cwd: ctx.cwd }));
		const block = `<skill name="${name}" location="${skill.path}">\nReferences are relative to ${dirname(skill.path)}.\n\n${expanded}\n</skill>`;
		return { action: "transform", text: args ? `${block}\n\n${args}` : block };
	});
}
