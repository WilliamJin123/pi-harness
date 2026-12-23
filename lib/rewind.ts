// Puts files back for /rewind. Each edit or write is one record: the file before and after it.
// Going back undoes the records in reverse with a 3-way merge, so work that another session (or
// you) did in the same file stays. Where the two overlap, the file is left alone and reported.
// Records are keyed by tool call id, so forks and resumed sessions find them.

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";

/** null: there is no such file. */
export type Content = Buffer | null;
/** from: when `before` was read, for a command that ran a while; `at`: when it ended. exec: a file that comes back is made executable. missed: something changed it, but the two sides are not known. */
export type Edit = { path: string; from?: number; at: number; before: Content; after: Content; exec?: boolean; missed?: boolean };
export type Change = { path: string; from: Content; to: Content; exec?: boolean };
export type Plan = { changes: Change[]; conflicts: string[] };
type Step = { path: string; from: Content; to: Content };

const same = (a: Content, b: Content) => (a && b ? a.equals(b) : a === b);

export async function readContent(path: string): Promise<Content> {
	try {
		return await readFile(path);
	} catch (error: any) {
		if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
		throw error;
	}
}

/** `now` with the change `from` -> `to` applied; undefined when that change overlaps other work. */
export async function carry(now: Content, from: Content, to: Content): Promise<Content | undefined> {
	if (same(now, to) || same(from, to)) return now;
	if (same(now, from)) return to;
	if (!now || !from || !to) return undefined;
	const dir = await mkdtemp(join(tmpdir(), "pi-rewind-"));
	try {
		const files = ["now", "from", "to"].map((n) => join(dir, n));
		await Promise.all([now, from, to].map((c, i) => writeFile(files[i]!, c)));
		return await new Promise((done) =>
			execFile("git", ["merge-file", "-p", "-q", ...files], { encoding: "buffer", maxBuffer: 1 << 28 }, (error, out) =>
				done(error ? undefined : out),
			),
		);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

/**
 * Edits of one file that ran at the same time (a long command and a subagent's edits, say) become one, from the
 * first text to the last: each holds the other's work, so taken back one by one they would clash.
 */
export function together(edits: Edit[]): Edit[] {
	const out: Edit[] = [];
	const from = (e: Edit) => e.from ?? e.at;
	for (const e of edits.filter((e) => !e.missed).sort((a, b) => from(a) - from(b) || b.at - a.at)) {
		const i = out.findLastIndex((o) => o.path === e.path);
		const last = out[i];
		if (!last || last.from === undefined || from(e) > last.at) out.push(e);
		else if (e.at > last.at) out[i] = { ...last, at: e.at, after: e.after, exec: last.exec || e.exec };
	}
	return out;
}

/** What undoing `undo` (newest first), then doing `redo` (oldest first), changes on disk. Writes nothing. */
export async function plan(undo: Edit[], redo: Edit[] = []): Promise<Plan> {
	[undo, redo] = [together(undo), together(redo)];
	const steps: Step[] = [
		...[...undo].sort((a, b) => b.at - a.at).map((e) => ({ path: e.path, from: e.after, to: e.before })),
		...[...redo].sort((a, b) => a.at - b.at).map((e) => ({ path: e.path, from: e.before, to: e.after })),
	];
	const result: Plan = { changes: [], conflicts: [] };
	for (const path of new Set(steps.map((s) => s.path))) {
		const start = await readContent(path);
		let now: Content | undefined = start;
		for (const step of steps) if (step.path === path && now !== undefined) now = await carry(now, step.from, step.to);
		if (now === undefined) {
			if (start || existsSync(dirname(path))) result.conflicts.push(path); // a folder that is gone (a subagent's worktree) is no clash
		} else if (!same(now, start)) {
			const exec = !start && [...undo, ...redo].some((e) => e.path === path && e.exec);
			result.changes.push({ path, from: start, to: now, ...(exec && { exec }) });
		}
	}
	return result;
}

export async function writeChange({ path, to, exec }: Change): Promise<void> {
	if (to === null) return unlink(path);
	await mkdir(dirname(path), { recursive: true });
	await writeFile(path, to);
	if (exec) await chmod(path, 0o755);
}

const pack = (c: Content) => c?.toString("base64") ?? null;
const unpack = (c: string | null): Content => (c === null ? null : Buffer.from(c, "base64"));
const safe = (id: string) => id.replace(/[^\w-]/g, "_");

/** Private gzip files, `<call id>.<part>.gz`, each one edit or a list. A tool that calls other tools has several. */
export class EditStore {
	readonly dir: string;
	constructor(dir: string) {
		this.dir = dir;
	}

	async save(callId: string, part: string, edit: Edit | Edit[]): Promise<void> {
		await mkdir(this.dir, { recursive: true, mode: 0o700 });
		await chmod(this.dir, 0o700);
		const flat = (e: Edit) => ({ ...e, before: pack(e.before), after: pack(e.after) });
		const text = JSON.stringify(Array.isArray(edit) ? edit.map(flat) : flat(edit));
		await writeFile(join(this.dir, `${safe(callId)}.${safe(part)}.gz`), gzipSync(text), { mode: 0o600 });
	}

	async load(callIds: string[]): Promise<Map<string, Edit[]>> {
		const wanted = new Map(callIds.map((id) => [safe(id), id]));
		const found = new Map<string, Edit[]>();
		for (const name of await readdir(this.dir).catch(() => [] as string[])) {
			const id = wanted.get(name.slice(0, name.indexOf(".")));
			if (!id) continue;
			try {
				const raw = JSON.parse(gunzipSync(await readFile(join(this.dir, name))).toString());
				const edits = [raw].flat().map((e) => ({ ...e, before: unpack(e.before), after: unpack(e.after) }));
				found.set(id, [...(found.get(id) ?? []), ...edits]);
			} catch {} // a half-written record: the edit counts as not tracked
		}
		return found;
	}

	async prune(days: number): Promise<void> {
		const oldest = Date.now() - days * 86_400_000;
		for (const name of await readdir(this.dir).catch(() => [] as string[])) {
			const file = join(this.dir, name);
			if ((await stat(file).catch(() => undefined))?.mtimeMs! < oldest) await unlink(file).catch(() => {});
		}
	}
}
