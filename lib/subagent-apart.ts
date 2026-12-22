// Keeps a pi-code extension in a subagent away from the main session's background work.
// pi-code holds the running commands and the "finished" mailbox once per process, in
// `pi-code.*` symbols on globalThis. A subagent that started took over the mailbox, so the
// main session missed its notices; a subagent that ended stopped every running command.

type Handler = (event: unknown, ctx: { hasUI?: boolean }) => unknown;
type Tool = { name: string; execute: (...args: any[]) => unknown };
interface Api {
	on: (event: any, handler: any) => any;
	registerTool: (tool: any) => any;
}

const shared = () => Object.getOwnPropertySymbols(globalThis).filter((s) => s.description?.startsWith("pi-code."));
const store = globalThis as unknown as Record<symbol, unknown>;

/** Runs `fn` with none of pi-code's shared state in sight, then puts it back. */
function apart<T>(fn: () => T): T {
	const held = shared().map((key) => [key, store[key]] as const);
	for (const [key] of held) delete store[key];
	try {
		return fn();
	} finally {
		for (const key of shared()) delete store[key];
		for (const [key, value] of held) store[key] = value;
	}
}

/** `pi` for one pi-code extension. A session with no UI is a subagent, or `pi -p`: no background work there. */
export function subagentApart<T extends Api>(pi: T): T {
	const on = (event: string, handler: Handler) => pi.on(event, (e: unknown, ctx: { hasUI?: boolean }) => (ctx.hasUI ? handler(e, ctx) : apart(() => handler(e, ctx))));
	const registerTool = (tool: Tool) =>
		pi.registerTool(
			tool.name !== "monitor"
				? tool
				: {
						...tool,
						execute: (...args: any[]) => {
							// Its events would go to the main session.
							if (!args.at(-1)?.hasUI) throw new Error("Monitor is not available in a subagent. Run the command in the foreground, with a timeout.");
							return tool.execute(...args);
						},
					},
		);
	return new Proxy(pi, { get: (target, key) => (key === "on" ? on : key === "registerTool" ? registerTool : Reflect.get(target, key)) });
}
