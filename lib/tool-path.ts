// The file an `edit` or `write` call means, the way pi's own tools resolve it.

import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** undefined when the file cannot be named for sure, so the edit is not tracked. */
export function toolPath(raw: unknown, cwd: string, mustExist: boolean): string | undefined {
	if (typeof raw !== "string" || !raw) return;
	const path = raw.startsWith("file://") ? fileURLToPath(raw) : resolve(cwd, raw.replace(/^~(?=\/|$)/, homedir()));
	if (existsSync(path)) return realpathSync(path); // one file, one record path, through any link
	return mustExist ? undefined : realNew(path);
}

/** The real path of a file that is not there: its nearest folder that is, through any link. */
function realNew(path: string): string {
	const up = dirname(path);
	return up === path ? path : join(existsSync(up) ? realpathSync(up) : realNew(up), basename(path));
}
