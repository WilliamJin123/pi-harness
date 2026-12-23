// The file an `edit` or `write` call means, the way pi's own tools resolve it.

import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** undefined when the file cannot be named for sure, so the edit is not tracked. */
export function toolPath(raw: unknown, cwd: string, mustExist: boolean): string | undefined {
	if (typeof raw !== "string" || !raw) return;
	const path = raw.startsWith("file://") ? fileURLToPath(raw) : resolve(cwd, raw.replace(/^~(?=\/|$)/, homedir()));
	if (existsSync(path)) return realpathSync(path); // one file, one record path, through any link
	return mustExist ? undefined : path;
}
