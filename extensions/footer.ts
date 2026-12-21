// One-line footer, like Claude Code's status line. pi's built-in footer takes three rows (cwd, token
// stats and model, statuses). Pair it with pi-code's status-line extension: it runs Claude Code's
// `statusLine` command into the `pi-code-status` status, so pi shows the same line as Claude Code.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";
import { footerLine } from "../lib/footer.ts";

export default function (pi: ExtensionAPI) {
	pi.on("session_start", (_e, ctx) => {
		if (!ctx.hasUI) return;
		ctx.ui.setFooter((_tui, theme, data) => {
			const dim = (t: string) => theme.fg("dim", t);
			return {
				render: (width: number) => [truncateToWidth(footerLine(data.getExtensionStatuses(), dim), width, dim("…"))],
				invalidate() {},
			};
		});
	});
}
