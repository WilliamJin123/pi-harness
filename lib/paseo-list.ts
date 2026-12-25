// Puts terminal sessions in Paseo's list, through Paseo's own command line.

import { execFile } from "node:child_process";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

type Json = Record<string, any>;
const LABEL = "pi-session";
const APP_CLI = "/Applications/Paseo.app/Contents/Resources/bin/paseo";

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

const run = (args: string[]) =>
	new Promise<{ ok: boolean; out: string; err: string }>((resolve) => {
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

async function agentOf(sessionId: string): Promise<string | undefined> {
	const list = parse((await run(["ls", "--label", `${LABEL}=${sessionId}`])).out);
	return Array.isArray(list) ? list[0]?.id : undefined;
}

export const rename = (agent: string, name: string) => run(["agent", "update", agent, "--name", name]);

/** Lists the session, or links the entry it has. `linked` tells whether Paseo joined meanwhile. */
export async function listSession(id: string, cwd: string, linked: () => boolean): Promise<{ agent?: string; error?: string }> {
	const made = await run(["import", id, "--provider", "pi", "--cwd", cwd, "--label", `${LABEL}=${id}`]);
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
