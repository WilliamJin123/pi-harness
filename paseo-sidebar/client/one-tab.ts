// The tab strip shows only the open session of each pane: the sidebar already lists the others.
// Paseo has no setting for this, so it is a style rule on Paseo's own page (Mac and web app).
// Tabs the sidebar does not list (files, terminals, helpers) stay.
import { useEffect } from "react";

const WIDTH = 320; // px, the most room the open session's name may take

const STRIP = '[data-testid="workspace-tabs-scroll"]';

/** The rule for these sessions. Paseo makes tabs narrow when there are many, so the one left gets its own width. */
export function oneTabRule(agentIds: string[]): string {
	if (agentIds.length === 0) return "";
	const tab = `:is(${agentIds.map((id) => `[data-testid="workspace-tab-agent_${id}"]`).join(",")})`;
	const open = '[aria-selected="true"]';
	// The box of a closed tab. ":not" keeps a box that also holds an open tab, in case Paseo nests them differently one day.
	return `${STRIP}>*>:has(${tab}[aria-selected="false"]):not(:has(${open})){display:none!important}
${STRIP} ${tab}${open}{width:auto!important;min-width:0!important;max-width:${WIDTH}px!important}`;
}

export function useOneTab(agentIds: string[]) {
	const rule = typeof document === "undefined" ? "" : oneTabRule(agentIds); // the phone app has no page and no strip
	useEffect(() => {
		if (!rule) return;
		const style = document.createElement("style");
		style.textContent = rule;
		document.head.append(style);
		return () => style.remove();
	}, [rule]);
}
