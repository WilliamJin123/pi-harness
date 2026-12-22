import assert from "node:assert/strict";
import { test } from "node:test";
import { subagentApart } from "../lib/subagent-apart.ts";

// The way pi-code shares state: one mailbox and one list of commands per process.
const slots = globalThis as unknown as Record<symbol, any>;
const MAIL = Symbol.for("pi-code.session-mailbox.test");
const RUNNING = Symbol.for("pi-code.background-shells");
function backgroundExtension(pi: any) {
	pi.on("session_start", () => (slots[MAIL] = { current: pi.name }));
	pi.on("session_shutdown", (e: any) => e.reason === "quit" && slots[RUNNING]?.clear());
	pi.registerTool({ name: "monitor", execute: async () => "watching" });
}
function session(name: string, hasUI: boolean) {
	const handlers: Record<string, any> = {};
	const tools: Record<string, any> = {};
	backgroundExtension(subagentApart({ name, on: (e: string, h: any) => (handlers[e] = h), registerTool: (t: any) => (tools[t.name] = t) } as any));
	return { fire: (e: string, event = {}) => handlers[e](event, { hasUI }), tool: (n: string) => tools[n].execute("id", {}, undefined, undefined, { hasUI }) };
}

test("a subagent neither takes the main session's notices nor stops its commands", async () => {
	const main = session("main", true);
	main.fire("session_start");
	slots[RUNNING] = new Map([["b1", "npm run dev"]]);
	const agent = session("agent", false);
	agent.fire("session_start");
	assert.equal(slots[MAIL].current, "main");
	agent.fire("session_shutdown", { reason: "quit" });
	assert.equal(slots[RUNNING].size, 1);
	assert.throws(() => agent.tool("monitor"), /not available in a subagent/);
	assert.equal(await main.tool("monitor"), "watching");
	main.fire("session_shutdown", { reason: "quit" });
	assert.equal(slots[RUNNING].size, 0);
});

test("a subagent that starts first leaves nothing behind", () => {
	delete slots[MAIL];
	session("agent", false).fire("session_start");
	assert.equal(slots[MAIL], undefined);
});
