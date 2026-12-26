// What a row shows, from Paseo's own facts about a session.
import type { PluginAgentSnapshot, PluginTheme } from "@getpaseo/plugin";

type Facts = Pick<PluginAgentSnapshot, "status" | "requiresAttention" | "attentionReason" | "backgroundWork">;
export type State = { word: string; color: keyof PluginTheme["colors"] | null; busy?: boolean };

/** The dot, and the word a screen reader says. No color: nothing to look at. */
export function stateOf(a: Facts): State {
	if (a.requiresAttention && a.attentionReason === "permission") return { word: "needs an answer", color: "statusWarning" };
	if (a.status === "error" || a.attentionReason === "error") return { word: "failed", color: "statusDanger" };
	if (a.status === "running" || a.status === "initializing") return { word: "working", color: "accent", busy: true };
	if (a.requiresAttention) return { word: "finished", color: "statusSuccess" };
	if (a.backgroundWork.count) return { word: "waiting on background work", color: "accent" };
	return { word: a.status === "closed" ? "closed" : "idle", color: null };
}

/** "now", "5m", "3h", "2d". */
export function ago(iso: string, now: number): string {
	const min = Math.floor((now - Date.parse(iso)) / 60_000);
	if (!(min >= 1)) return "now";
	if (min < 60) return `${min}m`;
	return min < 1440 ? `${Math.floor(min / 60)}h` : `${Math.floor(min / 1440)}d`;
}

/** False when Paseo found no icon in the folder ("automatic:none:v1") and would draw its first letter. */
export const hasOwnIcon = (revision: string | null) => revision !== null && !/^\w+:none(:|$)/.test(revision);
