// Footer: the session's `/name`, folder and branch, then the statuses, on one row, or two when they do not fit. pi's built-in footer takes three rows (cwd, token
// stats and model, statuses). Pair it with pi-code's status-line extension: it runs Claude Code's
// `statusLine` command into the `pi-code-status` status, so pi shows the same line as Claude Code.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { footerParts, footerRows, place } from "../lib/footer.ts";

export default function (pi: ExtensionAPI) {
	pi.on("session_start", (_e, ctx) => {
		if (!ctx.hasUI) return;
		ctx.ui.setFooter((_tui, theme, data) => {
			const dim = (t: string) => theme.fg("dim", t);
			const bright = (t: string) => theme.fg("text", t);
			return {
				render: (width: number) => {
					const parts = footerParts(pi.getSessionName(), place(ctx.cwd, process.env.HOME, data.getGitBranch()), data.getExtensionStatuses(), dim, bright);
					return footerRows(parts, width, visibleWidth, dim(" · ")).map((row) => truncateToWidth(row, width, dim("…")));
				},
				invalidate() {},
			};
		});
	});
}
