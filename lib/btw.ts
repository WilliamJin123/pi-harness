// The requests behind /btw: the session's own messages plus the side chat, so the prompt cache
// of the main conversation serves them.

interface Msg {
	role: string;
	content?: unknown;
	toolCallId?: string;
}

interface Call {
	type: string;
	id?: string;
	name?: string;
	arguments?: unknown;
}

/** Whether there is something to ask about. A fold can keep no user message, only its summary. */
export const hasConversation = (messages: Msg[]) => messages.some((m) => ["user", "compactionSummary", "branchSummary"].includes(m.role));

/** The messages up to the last point with no tool call still open, and the open calls. */
export function settled<T extends Msg>(messages: T[]): { messages: T[]; running: Call[] } {
	const at = messages.findLastIndex((m) => m.role === "assistant");
	if (at < 0) return { messages, running: [] };
	const done = new Set(messages.slice(at).map((m) => m.toolCallId));
	const running = (messages[at].content as Call[]).filter((c) => c.type === "toolCall" && !done.has(c.id));
	return { messages: running.length ? messages.slice(0, at) : messages, running };
}

/** The first question, with the rules of a side chat. A follow-up goes out as typed. */
export function sideQuestion(question: string, running: Call[], tools: string[]): string {
	const now = running.map((c) => `${c.name} ${JSON.stringify(c.arguments)}`.slice(0, 300)).join("\n");
	return `${question}\n\n(A side question from the user, while the work goes on. Answer in a few sentences, from the conversation or, when that is not enough, from what you look up. Here you can only look. Of your tools, these work: ${tools.join(", ")}.${tools.includes("bash") ? " bash runs in a sandbox: no writes, no network." : ""} Any other call is refused. The same holds for follow-up questions. Do not go on with the task.${now ? ` These tool calls of yours are running right now:\n${now}` : ""})`;
}

interface BridgeSessions {
	states: Map<string, Record<string, unknown>>;
	loaded: Set<string>;
}
const bridge = () => (globalThis as Record<symbol, unknown>)[Symbol.for("claude-bridge:sessionRegistry")] as BridgeSessions | undefined;

/**
 * claude-bridge ties each pi session to a Claude Code transcript. The side session starts from a
 * copy of that tie, as a pi fork does, so it goes on from the real transcript. Without it the
 * bridge writes the history anew, and that text misses the cache. Returns the clean-up.
 */
export function shareTranscript(main: string, side: string): () => void {
	const sessions = bridge();
	const state = sessions?.states?.get(main);
	if (!sessions || !state) return () => {};
	sessions.states.set(side, { ...structuredClone(state), dirtyTail: true });
	sessions.loaded?.add(side);
	return () => {
		sessions.states.delete(side);
		sessions.loaded?.delete(side);
	};
}
