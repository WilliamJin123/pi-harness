// pi-code's background commands and monitor, safe to use with subagents (lib/subagent-apart.ts)
// and quiet when a logout kills them (lib/hold-killed.ts).
// Loads the installed pi-code files, so a pi-code update needs nothing here.

import { join } from "node:path";
import { type ExtensionAPI, getAgentDir } from "@earendil-works/pi-coding-agent";
import { holdKilled } from "../lib/hold-killed.ts";
import { subagentApart } from "../lib/subagent-apart.ts";

export default async function (pi: ExtensionAPI) {
	const dir = join(getAgentDir(), "npm/node_modules/pi-code/extensions");
	for (const file of ["background-bash.ts", "monitor.ts"]) (await import(join(dir, file))).default(subagentApart(holdKilled(pi)));
}
