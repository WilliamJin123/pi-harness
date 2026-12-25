// Shows pi-ask-question-lite's `ask` as Paseo's own question card. Paseo draws that card for a tool
// named `ask_user_question` with this shape; anything else becomes one plain dialog per question.

const RESERVED = new Set(["Other", "Next", "Type something."]);

/** The card's arguments, or undefined when Paseo's card cannot hold these questions. */
export function cardArgs(args) {
	const questions = args?.questions;
	if (!Array.isArray(questions) || questions.length < 1 || questions.length > 4) return undefined;
	const distinct = (list) => new Set(list).size === list.length;
	const cards = questions.map((q, i) => ({
		question: q.question,
		header: q.tabLabel || `Question ${i + 1}`,
		multiSelect: q.multiSelect === true,
		options: (q.options ?? []).map((o) => ({ label: o.label, description: o.reason ?? "", ...(o.preview ? { preview: o.preview } : {}) })),
	}));
	const fits = cards.every((c) => {
		const labels = c.options.map((o) => o.label);
		return labels.length >= 2 && labels.length <= 4 && distinct(labels) && !labels.some((l) => RESERVED.has(l));
	});
	return fits && distinct(cards.map((c) => c.question)) && distinct(cards.map((c) => c.header)) ? { questions: cards } : undefined;
}

/** Renames `ask` tool events in one direction: pi to Paseo. `open` holds the calls shown as a card. */
export function asCard(event, open) {
	if (event.toolName !== "ask") return event;
	if (event.type === "tool_execution_start") {
		const args = cardArgs(event.args);
		if (!args) return event;
		open.add(event.toolCallId);
		return { ...event, toolName: "ask_user_question", args };
	}
	if (!open.has(event.toolCallId)) return event;
	if (event.type === "tool_execution_end") open.delete(event.toolCallId);
	return { ...event, toolName: "ask_user_question", ...(event.args ? { args: cardArgs(event.args) } : {}) };
}
