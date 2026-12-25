// Answers an `ask` call through plain dialogs, as Paseo can show them. The result has the shape
// pi-ask-question-lite expects from its own form.

export interface AskQuestion {
	question: string;
	tabLabel?: string;
	multiSelect?: boolean;
	options: { label: string; reason?: string; preview?: string }[];
}
export interface AskAnswer {
	index: number;
	question: string;
	selected: number[];
	custom?: string;
	preview?: string;
}
export type AskOutcome = { kind: "submit"; answers: AskAnswer[]; skipped: number[] } | { kind: "abort" };
export interface Dialogs {
	select(title: string, options: string[]): Promise<string | undefined>;
	input(title: string, placeholder?: string): Promise<string | undefined>;
}

const line = (o: AskQuestion["options"][number], i: number) => `${i + 1}. ${o.label}${o.reason ? ` — ${o.reason}` : ""}`;

/** "1,3" as option indexes, or undefined when the text is the person's own words. */
function picks(text: string, count: number): number[] | undefined {
	if (!/^\s*\d+(\s*,\s*\d+)*\s*$/.test(text)) return undefined;
	const at = [...new Set(text.split(",").map((n) => Number(n) - 1))].sort((a, b) => a - b);
	return at.every((i) => i >= 0 && i < count) ? at : undefined;
}

export async function askThrough(questions: AskQuestion[], ui: Dialogs): Promise<AskOutcome> {
	const answers: AskAnswer[] = [];
	for (const [index, q] of questions.entries()) {
		const lines = q.options.map(line);
		const answer = (selected: number[], custom?: string) => {
			const preview = selected.length ? q.options[selected[0]].preview : undefined;
			answers.push({ index, question: q.question, selected, ...(custom ? { custom } : {}), ...(preview ? { preview } : {}) });
		};
		if (q.multiSelect) {
			const text = await ui.input(`${q.question}\n\n${lines.join("\n")}`, "Numbers, as in 1,3, or your own words");
			if (text === undefined) return { kind: "abort" };
			const chosen = picks(text, lines.length);
			answer(chosen ?? [], chosen ? undefined : text.trim());
			continue;
		}
		const own = `${lines.length + 1}. Type something.`;
		const value = await ui.select(q.question, [...lines, own]);
		if (value === undefined) return { kind: "abort" };
		const at = lines.indexOf(value);
		if (at >= 0) answer([at]);
		else {
			const text = value === own ? await ui.input(q.question) : value;
			if (text === undefined) return { kind: "abort" };
			answer([], text.trim());
		}
	}
	const empty = (a: AskAnswer) => a.selected.length === 0 && !a.custom;
	return { kind: "submit", answers: answers.filter((a) => !empty(a)), skipped: answers.filter(empty).map((a) => a.index) };
}

/** What the model reads, worded as the form words it. */
export function askSummary(outcome: AskOutcome, questions: AskQuestion[]): string {
	if (outcome.kind === "abort") return "User aborted the questions without answering. Do not repeat them unless the user asks.";
	const rows = outcome.answers.map((a) => {
		const parts = [a.selected.map((i) => questions[a.index].options[i].label).join(", "), a.custom ? `custom: ${a.custom}` : ""];
		return `${a.index + 1}. ${a.question} => ${parts.filter(Boolean).join(" | ")}`;
	});
	const skipped = outcome.skipped.length ? ` Skipped questions: ${outcome.skipped.map((i) => i + 1).join(", ")}.` : "";
	return `Answered ${outcome.answers.length} of ${questions.length} questions.\n${rows.join("\n")}${skipped}`;
}
