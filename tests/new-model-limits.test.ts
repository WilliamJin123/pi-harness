import assert from "node:assert/strict";
import { test } from "node:test";
import { inherit, parseModels, savable } from "../lib/new-model-limits.ts";

const M = 1_000_000;
const model = (id: string, contextWindow: number) => ({ provider: "claude-bridge", id, contextWindow });
const tokens = () => ({ compaction: { modelOverrides: { "claude-bridge/claude-opus-5-6": { reserveTokens: 750_000 } } as Record<string, unknown> } });
const none = () => undefined;

test("a new version takes the window and the compaction tokens of the one before it", () => {
	const json: any = {};
	const settings = tokens();
	const models = [model("claude-opus-4-6", 200_000), model("claude-opus-5-6", M), model("claude-opus-5-10", 200_000)];
	assert.deepEqual(inherit("claude-bridge", models, json, settings, none), ["claude-opus-5-10"]);
	assert.deepEqual(json.providers["claude-bridge"].modelOverrides, { "claude-opus-5-10": { contextWindow: M } });
	assert.deepEqual(settings.compaction.modelOverrides["claude-bridge/claude-opus-5-10"], { reserveTokens: 750_000 });
	const after = models.map((m) => (m.id === "claude-opus-5-10" ? { ...m, contextWindow: M } : m));
	assert.deepEqual(inherit("claude-bridge", after, json, settings, none), []);
});

test("a smaller window from the catalog wins, and then the compaction tokens stay out", () => {
	const settings = tokens();
	const models = [model("claude-opus-5-6", M), model("claude-opus-6", 200_000)];
	assert.deepEqual(inherit("claude-bridge", models, {}, settings, () => 200_000), []);
	assert.equal(settings.compaction.modelOverrides["claude-bridge/claude-opus-6"], undefined);
});

test("an entry already set stays", () => {
	const json: any = { providers: { "claude-bridge": { modelOverrides: { "claude-opus-5-7": { contextWindow: 300_000 } } } } };
	inherit("claude-bridge", [model("claude-opus-5-6", M), model("claude-opus-5-7", 300_000)], json, tokens(), none);
	assert.equal(json.providers["claude-bridge"].modelOverrides["claude-opus-5-7"].contextWindow, 300_000);
});

test("a window set by hand goes on to a version with a larger one; a catalog window never shrinks it", () => {
	const json: any = { providers: { "claude-bridge": { modelOverrides: { "claude-opus-5-6": { contextWindow: 458_000 } } } } };
	const models = [model("claude-opus-5-6", 458_000), model("claude-opus-5-7", M), model("claude-haiku-4-5", 200_000), model("claude-haiku-5-5", M)];
	assert.deepEqual(inherit("claude-bridge", models, json, {}, none), ["claude-opus-5-7"]);
	assert.equal(json.providers["claude-bridge"].modelOverrides["claude-opus-5-7"].contextWindow, 458_000);
});

test("a set window smaller than the old one never takes the old reserve", () => {
	const json: any = { providers: { "claude-bridge": { modelOverrides: { "claude-opus-5-7": { contextWindow: 458_000 } } } } };
	const settings = tokens();
	assert.deepEqual(inherit("claude-bridge", [model("claude-opus-5-6", M), model("claude-opus-5-7", 458_000)], json, settings, none), []);
	assert.equal(settings.compaction.modelOverrides["claude-bridge/claude-opus-5-7"], undefined);
});

// pi lets models.json hold comments and trailing commas; a rewrite would lose them.
test("models.json reads as pi reads it, and a commented one is not rewritten", () => {
	const text = '\uFEFF{\n  // by hand\n  "providers": { "p": { "baseUrl": "http://x//y", "list": [1, 2,], }, },\n}\n';
	const { value, plain } = parseModels(text);
	assert.deepEqual(value, { providers: { p: { baseUrl: "http://x//y", list: [1, 2] } } });
	assert.equal(savable(plain, value, value), false);
	assert.throws(() => savable(plain, value, {}), /comments/);
	assert.equal(savable(true, value, {}), true);
});
