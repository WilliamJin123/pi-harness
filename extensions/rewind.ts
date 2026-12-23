// /rewind, as in Claude Code: pick an earlier message, then take back the conversation, the files or
// both. pi keeps each session as a tree, so the conversation part is pi's own navigateTree and nothing
// is deleted. This adds the files: only what this session and its subagents changed (lib/rewind.ts).
// edit and write calls are tracked here. A shell command can change anything, so an extension that knows
// what it changed says so in a "file-changes" event (peers does); without one, shell changes stay.
// A subagent runs in this process with its own copy of this extension, which hands its edits to the main one.
// /tree (double Esc) offers the files too.

import { basename, join } from "node:path";
import { getAgentDir, withFileMutationQueue, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { type Edit, EditStore, type Plan, plan, readContent, writeChange } from "../lib/rewind.ts";
import { AGENT_ENTRY, ago, between, type Calls, calls, ENTRY, lastRewind, prompts, type RewindData, SHELL_ENTRY } from "../lib/rewind-branch.ts";
import { toolPath } from "../lib/tool-path.ts";

const KEEP_DAYS = 30;
const MAX_BYTES = 20 * 1024 * 1024;
const MAX_MISSED = 50;

type Side = { path: string; before?: string | null; after?: string | null; exec?: boolean; missed?: boolean };
type FileChanges = { session: string; callId: string; part: string; since: number; files: Side[] };
type Main = { take: (agent: string, part: string, edits: Edit[]) => Promise<void> };
const g = globalThis as { __piRewindMain?: Main };
const bytes = (e: Edit) => (e.before?.length ?? 0) + (e.after?.length ?? 0);

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const names = (paths: string[]) => paths.slice(0, 3).map((p) => basename(p)).join(", ") + (paths.length > 3 ? `, +${paths.length - 3} more` : "");

export default function (pi: ExtensionAPI) {
	const store = new EditStore(join(getAgentDir(), "rewind"));
	const open = new Map<string, { path: string; before: Buffer | null }>();
	let clock = 0;
	const now = () => (clock = Math.max(Date.now(), clock + 1)); // two edits never share a time, so their order is sure
	let ours = false; // a move by /rewind itself: the /tree question stays away

	let here: ExtensionContext | undefined;
	let reports = false; // an extension reports what shell commands change
	const main: Main = {
		// One entry per subagent and prompt holds its edits: a rewind to before that prompt finds them.
		take: async (agent, part, edits) => {
			const branch = here!.sessionManager.getBranch() as any[];
			const turn = branch.slice(branch.findLastIndex((e) => e.type === "message" && e.message.role === "user") + 1);
			let callId = turn.find((e) => e.type === "custom" && e.customType === AGENT_ENTRY && e.data?.agent === agent)?.data.callId;
			if (!callId) pi.appendEntry(AGENT_ENTRY, { agent, callId: (callId = `agent_${crypto.randomUUID()}`) });
			await store.save(callId, part, edits);
		},
	};
	const keep = async (callId: string, part: string, edits: Edit[]) => {
		if (!edits.length || !here) return;
		if (here.hasUI) await store.save(callId, part, edits);
		else await g.__piRewindMain?.take(here.sessionManager.getSessionId(), part, edits);
	};

	pi.on("session_start", (_event, ctx) => {
		here = ctx;
		if (!ctx.hasUI) return;
		g.__piRewindMain = main;
		void store.prune(KEEP_DAYS).catch(() => {});
	});
	pi.on("session_shutdown", () => {
		if (g.__piRewindMain === main) g.__piRewindMain = undefined;
		here = undefined;
	});

	// What shell commands changed.
	pi.events.on("file-changes:on", () => void (reports = true));
	pi.on("before_agent_start", (_event, ctx) => {
		if (!reports || !ctx.hasUI) return;
		if (!(ctx.sessionManager.getBranch() as any[]).some((e) => e.type === "custom" && e.customType === SHELL_ENTRY)) pi.appendEntry(SHELL_ENTRY, {});
	});
	pi.events.on("file-changes", async (data) => {
		const { session, callId, part, since, files } = data as FileChanges;
		if (!here || session !== here.sessionManager.getSessionId()) return;
		const at = now();
		let sum = 0;
		const edits = files.map((f): Edit => {
			const path = toolPath(f.path, here!.cwd, false)!;
			const side = (s?: string | null) => (typeof s === "string" ? Buffer.from(s) : null);
			const edit: Edit = { path, from: since, at, before: side(f.before), after: side(f.after), ...(f.exec && { exec: true }) };
			return f.missed || (sum += bytes(edit)) > MAX_BYTES ? { path, at, before: null, after: null, missed: true } : edit;
		});
		await keep(callId, part, [...edits.filter((e) => !e.missed), ...edits.filter((e) => e.missed).slice(0, MAX_MISSED)]);
	});

	// Tracking must never stop an edit: a failure here only means that edit is not tracked.
	pi.on("tool_call", async (event, ctx) => {
		if ((!ctx.hasUI && !g.__piRewindMain) || (event.toolName !== "edit" && event.toolName !== "write")) return;
		try {
			const path = toolPath((event.input as any).path, ctx.cwd, event.toolName === "edit");
			if (path) open.set(event.toolCallId, { path, before: await withFileMutationQueue(path, () => readContent(path)) });
		} catch {}
	});
	pi.on("tool_result", async (event) => {
		const was = open.get(event.toolCallId);
		if (!was) return;
		open.delete(event.toolCallId);
		try {
			const after = await withFileMutationQueue(was.path, () => readContent(was.path));
			const edit: Edit = { ...was, at: now(), after };
			if (bytes(edit) <= MAX_BYTES) await keep(event.parentToolCallId ?? event.toolCallId, event.toolCallId, [edit]);
		} catch {}
	});

	const flat = (edits: Map<string, Edit[]>) => [...edits.values()].flat();
	const load = async (c: Calls) => flat(await store.load(c.edits));

	/** Writes a plan again from the files as they are now: they may have changed while the menu was open. */
	const restore = async (undo: Edit[], redo: Edit[], callId?: string): Promise<Plan> => {
		const done: Plan = { changes: [], conflicts: [] };
		for (const path of new Set([...undo, ...redo].map((e) => e.path)))
			await withFileMutationQueue(path, async () => {
				const mine = (e: Edit) => e.path === path;
				try {
					const p = await plan(undo.filter(mine), redo.filter(mine));
					for (const c of p.changes) {
						if (callId) await store.save(callId, String(done.changes.length), { path, at: now(), before: c.from, after: c.to, exec: c.exec });
						await writeChange(c);
						done.changes.push(c);
					}
					done.conflicts.push(...p.conflicts);
				} catch {
					done.conflicts.push(path);
				}
			});
		return done;
	};

	const report = (ctx: ExtensionContext, done: Plan) => {
		const lines = done.changes.length ? [`Put back ${count(done.changes.length, "file")}: ${names(done.changes.map((c) => c.path))}`] : [];
		if (done.conflicts.length) lines.push(`Left alone, changed since by something else on the same lines:\n${done.conflicts.map((p) => `  ${p}`).join("\n")}`);
		if (lines.length) ctx.ui.notify(lines.join("\n"), done.conflicts.length ? "warning" : "info");
	};

	/** What a rewind cannot take back. */
	const stays = (c: Calls, tracked: Map<string, Edit[]>) => {
		const lost = c.direct.filter((id) => !tracked.has(id)).length;
		const parts = [lost && count(lost, "untracked edit"), c.shell && count(c.shell, "shell command"), c.agents && count(c.agents, "subagent")].filter(Boolean);
		const missed = [...new Set(flat(tracked).filter((e) => e.missed).map((e) => e.path))];
		return (
			(parts.length ? `\nStays as it is: what ${parts.join(", ")} changed since.` : "") +
			(missed.length ? `\nStays as it is, not text or shared with other work: ${names(missed)}.` : "") +
			(c.seen ? "\nShell changes outside git, or in files git ignores, stay too." : "")
		);
	};

	pi.registerCommand("rewind", {
		description: "Go back to an earlier message: the conversation, the files, or both",
		handler: async (_args, ctx) => {
			if (!ctx.hasUI) return;
			if (!ctx.isIdle()) return ctx.ui.notify("Press Esc to stop the answer first, then /rewind.", "warning");
			const branch = ctx.sessionManager.getBranch() as any[];
			const all = prompts(branch);
			const last = lastRewind(branch);
			if (!all.length && !last) return ctx.ui.notify("Nothing to rewind yet.", "info");

			const width = Math.max(40, (process.stdout.columns ?? 100) - 8);
			const edits = await store.load(calls(branch).edits);
			const rows = all.map((p, i) => {
				const start = branch.findIndex((e) => e.id === p.id);
				const end = i ? branch.findIndex((e) => e.id === all[i - 1]!.id) : branch.length;
				const files = new Set(calls(branch.slice(start, end)).edits.flatMap((id) => edits.get(id) ?? []).filter((e) => !e.missed).map((e) => e.path)).size;
				const tail = ` · ${ago(Date.now() - p.at)}${files ? ` · ${count(files, "file")}` : ""}`;
				const head = `${all.length - i}. ${p.text}`;
				return (head.length + tail.length > width ? `${head.slice(0, width - tail.length - 1)}…` : head) + tail;
			});
			const UNDO = "Undo the last rewind";
			const picked = await ctx.ui.select("Rewind to before which message?", last ? [UNDO, ...rows] : rows);
			if (!picked) return;

			const move = async (id: string, summarize = false) => {
				ours = true;
				try {
					return !(await ctx.navigateTree(id, { summarize })).cancelled;
				} finally {
					ours = false;
				}
			};
			const note = (data: RewindData & { undone?: boolean }) => pi.appendEntry(ENTRY, data);
			const newId = () => `rewind_${crypto.randomUUID()}`;

			if (picked === UNDO && last) {
				if (!last.moved) {
					const callId = newId();
					const done = await restore(flat(await store.load([last.callId!])), [], callId);
					note({ from: null, moved: false, files: true, callId, undone: true });
					return report(ctx, done);
				}
				const { left, joined } = between(branch, ctx.sessionManager.getBranch(last.from!) as any[]);
				if (!(await move(last.from!))) return;
				if (last.files) report(ctx, await restore(await load(calls(left)), await load(calls(joined))));
				return;
			}

			const target = all[rows.indexOf(picked)]!;
			const start = branch.findIndex((e) => e.id === target.id);
			const since = calls(branch.slice(start), branch.slice(0, start));
			const tracked = new Map(since.edits.filter((id) => edits.has(id)).map((id) => [id, edits.get(id)!]));
			const undo = flat(tracked);
			const p = await plan(undo);
			const BOTH = "Conversation and files";
			const TALK = "Conversation only";
			const SUMMARY = "Conversation only, and keep a summary of what came after";
			const FILES = "Files only";
			const info = p.changes.length ? `\nPuts back ${count(p.changes.length, "file")}: ${names(p.changes.map((c) => c.path))}.` : "\nNo files to put back.";
			const clash = p.conflicts.length ? `\nLeaves alone, changed since on the same lines: ${names(p.conflicts)}.` : "";
			const how = await ctx.ui.select(`What to take back?${info}${clash}${stays(since, tracked)}`, p.changes.length ? [TALK, BOTH, FILES, SUMMARY] : [TALK, SUMMARY]);
			if (!how) return;

			const from = ctx.sessionManager.getLeafId();
			if (how === FILES) {
				const callId = newId();
				const done = await restore(undo, [], callId);
				note({ from, moved: false, files: true, callId });
				return report(ctx, done);
			}
			// The conversation first: when that fails, no file has changed.
			if (!(await move(target.id, how === SUMMARY))) return;
			note({ from, moved: true, files: how === BOTH });
			if (how === BOTH) report(ctx, await restore(undo, []));
		},
	});

	pi.on("session_tree", async (event, ctx) => {
		if (ours || !ctx.hasUI || !event.oldLeafId) return;
		const branchOf = (id: string | null) => (id ? (ctx.sessionManager.getBranch(id) as any[]) : []);
		const from = branchOf(event.oldLeafId);
		const { left, joined } = between(from, branchOf(event.newLeafId));
		const gone = calls(left, from.slice(0, from.length - left.length));
		const old = await store.load(gone.edits);
		const [undo, redo] = [flat(old), await load(calls(joined))];
		const p = await plan(undo, redo);
		if (!p.changes.length) return;
		const YES = `Set ${count(p.changes.length, "file")} to that point: ${names(p.changes.map((c) => c.path))}`;
		if ((await ctx.ui.select(`Files changed since then.${stays(gone, old)}`, ["Keep the files as they are", YES])) !== YES) return;
		report(ctx, await restore(undo, redo));
	});
}
