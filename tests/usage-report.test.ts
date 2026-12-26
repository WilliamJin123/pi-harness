import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const BIN = fileURLToPath(new URL("../bin/usage-report.mjs", import.meta.url));
const report = (file: string) => spawnSync(process.execPath, [BIN, file], { encoding: "utf8" });

test("a half-written line is skipped and counted; a missing log says what to set", () => {
	const dir = mkdtempSync(join(tmpdir(), "usage-report-"));
	try {
		const log = join(dir, "log.jsonl");
		writeFileSync(log, '{"kind":"message","provider":"prov","usage":{"input":7}}\n{"kind":"mess');
		const half = report(log);
		assert.equal(half.status, 0, half.stderr);
		assert.match(half.stdout, /prov/);
		assert.match(half.stderr, /skipped 1 /);

		const none = report(join(dir, "none.jsonl"));
		assert.equal(none.status, 1);
		assert.match(none.stderr, /piHarness\.usageLog/);
		assert.doesNotMatch(none.stderr, /\bat /);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
