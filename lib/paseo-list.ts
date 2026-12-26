// Puts terminal sessions in Paseo's list, through Paseo's own command line.

import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

type Json = Record<string, any>;
const LABEL = "pi-session";
const APP_CLI = "/Applications/Paseo.app/Contents/Resources/bin/paseo";

export const paseoHome = () => process.env.PASEO_HOME ?? join(homedir(), ".paseo");
export const pidFile = () => join(paseoHome(), "paseo.pid");

/** The daemon's pid while it runs. */
export function daemonPid(): number | undefined {
	try {
		const { pid } = JSON.parse(readFileSync(pidFile(), "utf8"));
		process.kill(pid, 0);
		return pid;
	} catch {
		return undefined;
	}
}
export const daemonUp = () => daemonPid() !== undefined;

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

const list = async (args: string[]): Promise<Json[]> => {
	const all = parse((await run(args)).out);
	return Array.isArray(all) ? all : [];
};

async function agentOf(sessionId: string): Promise<string | undefined> {
	return (await list(["ls", "--label", `${LABEL}=${sessionId}`]))[0]?.id;
}

/** Names the agent. Its workspace keeps the folder's name. */
export async function rename(agent: string, name: string): Promise<void> {
	await run(["agent", "update", agent, "--name", name]);
}

/** Paseo names a new workspace after its first session. This one holds every session of the folder, so drop that name. */
async function nameByFolder(agent: string): Promise<void> {
	const [agents, rows] = await Promise.all([list(["ls", "-a"]), list(["workspace", "ls"])]);
	const me = agents.find((a) => a.id === agent);
	const row = rows.find((r) => r.workspaceId === me?.workspaceId);
	if (row && row.name === me?.name) await run(["workspace", "rename", row.workspaceId, "--reset"]);
}

/** One terminal at a time: two that import at once would each make a workspace for the same folder. */
export async function alone<T>(work: () => Promise<T>, lock = join(paseoHome(), "pi-import.lock")): Promise<T> {
	const until = Date.now() + 60_000;
	for (;;) {
		try {
			mkdirSync(lock);
			break;
		} catch (e) {
			if ((e as Json).code !== "EEXIST" || Date.now() > until) return work(); // a workspace too many is better than a session not listed
			const age = Date.now() - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now());
			if (age > 60_000) rmSync(lock, { recursive: true, force: true }); // left by a crash
			await new Promise((r) => setTimeout(r, 100 + Math.random() * 200));
		}
	}
	try {
		return await work();
	} finally {
		rmSync(lock, { recursive: true, force: true });
	}
}

/** Lists the session, or links the entry it has. `linked` tells whether Paseo joined meanwhile. */
export async function listSession(id: string, cwd: string, linked: () => boolean): Promise<{ agent?: string; error?: string }> {
	// Paseo puts it in the workspace of `cwd`, beside the folder's other sessions, and makes that workspace if there is none.
	const [made, own] = await alone(async () => {
		const made = await run(["import", id, "--provider", "pi", "--cwd", cwd, "--label", `${LABEL}=${id}`]);
		const own = made.ok ? (parse(made.out)?.agentId ?? (await agentOf(id))) : undefined;
		if (own) await nameByFolder(own);
		return [made, own as string | undefined] as const;
	});
	if (made.ok) return { agent: own };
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
