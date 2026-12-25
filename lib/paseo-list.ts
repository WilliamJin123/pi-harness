// Puts terminal sessions in Paseo's list, through Paseo's own command line.

import { execFile } from "node:child_process";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

type Json = Record<string, any>;
const LABEL = "pi-session";
const APP = "/Applications/Paseo.app/Contents";
const APP_CLI = `${APP}/Resources/bin/paseo`;
const APP_NODE = `${APP}/Frameworks/Paseo Helper (Plugin).app/Contents/MacOS/Paseo Helper (Plugin)`;
const APP_CLIENT = `${APP}/Resources/app.asar/node_modules/@getpaseo/client/dist/node/lean.js`;
const IMPORT = fileURLToPath(new URL("../bin/paseo-import.mjs", import.meta.url));

export const paseoHome = () => process.env.PASEO_HOME ?? join(homedir(), ".paseo");
export const pidFile = () => join(paseoHome(), "paseo.pid");

export function daemonUp(): boolean {
	try {
		process.kill(JSON.parse(readFileSync(pidFile(), "utf8")).pid, 0);
		return true;
	} catch {
		return false;
	}
}

type Result = { ok: boolean; out: string; err: string };

const run = (args: string[]) =>
	new Promise<Result>((resolve) => {
		const tryCli = (cli: string, next?: string) =>
			execFile(cli, [...args, "--json"], { timeout: 60_000, maxBuffer: 32 * 1024 * 1024 }, (e, out, err) => {
				if ((e as Json | null)?.code === "ENOENT" && next) return tryCli(next);
				resolve({ ok: !e, out, err: err || (e?.message ?? "") });
			});
		tryCli("paseo", existsSync(APP_CLI) ? APP_CLI : undefined);
	});

const parse = (text: string): any => {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
};

/** Every account's plan usage, as Paseo reads it. Undefined when Paseo gives none. */
export async function paseoUsage(): Promise<Json[] | undefined> {
	const all = parse((await run(["usage", "--refresh"])).out);
	return Array.isArray(all) && all.length ? all : undefined;
}

async function agentOf(sessionId: string): Promise<string | undefined> {
	const list = parse((await run(["ls", "--label", `${LABEL}=${sessionId}`])).out);
	return Array.isArray(list) ? list[0]?.id : undefined;
}

/** Imports the session into a workspace of its own, or, where the app has no such call, beside the others. */
async function importOwn(id: string, cwd: string): Promise<Result> {
	const socket = parse(existsSync(pidFile()) ? readFileSync(pidFile(), "utf8") : "")?.ownerEndpoint;
	if (socket && existsSync(APP_NODE)) {
		const own = await new Promise<Result>((resolve) =>
			execFile(APP_NODE, [IMPORT, APP_CLIENT, socket, id, cwd, LABEL], { timeout: 60_000, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } }, (e, out, err) =>
				resolve({ ok: !e, out, err: err || (e?.message ?? "") }),
			),
		);
		if (own.ok || /already imported/i.test(own.err)) return own;
	}
	return run(["import", id, "--provider", "pi", "--cwd", cwd, "--label", `${LABEL}=${id}`]);
}

/** Names the agent, and its row in the sidebar when no other agent shares that row. */
export async function rename(agent: string, name: string): Promise<void> {
	await run(["agent", "update", agent, "--name", name]);
	const all = parse((await run(["ls", "-a"])).out);
	const row = Array.isArray(all) ? all.find((a) => a.id === agent)?.workspaceId : undefined;
	if (row && all.filter((a: Json) => a.workspaceId === row).length === 1) await run(["workspace", "rename", row, name]);
}

/** Lists the session, or links the entry it has. `linked` tells whether Paseo joined meanwhile. */
export async function listSession(id: string, cwd: string, linked: () => boolean): Promise<{ agent?: string; error?: string }> {
	const made = await importOwn(id, cwd);
	if (made.ok) return { agent: parse(made.out)?.agentId ?? (await agentOf(id)) };
	if (!/already imported/i.test(made.err + made.out)) return { error: (made.err || made.out).trim().slice(0, 300) };
	const agent = await agentOf(id);
	// Paseo knows the session but does not run it: a reload joins it to this terminal and reads what it missed.
	if (agent && !linked()) await run(["agent", "reload", agent]);
	return { agent };
}

/** Points Paseo's pi at `command`. True when that changed the file. */
export function setCommand(command: string[], file = join(paseoHome(), "config.json")): boolean {
	const config: Json = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { version: 1 };
	const pi = (((config.agents ??= {}).providers ??= {}).pi ??= {});
	if (JSON.stringify(pi.command) === JSON.stringify(command)) return false;
	pi.command = command;
	writeFileSync(`${file}.tmp`, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
	renameSync(`${file}.tmp`, file);
	return true;
}
