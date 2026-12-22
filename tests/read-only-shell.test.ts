import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { canReadOnly, readOnly } from "../lib/read-only-shell.ts";

test("a read-only command reads and pipes, and cannot write, delete, connect or signal", { skip: !canReadOnly }, async () => {
	const dir = mkdtempSync(join(realpathSync(tmpdir()), "read-only-"));
	const scratch = join(dir, "scratch");
	mkdirSync(scratch);
	writeFileSync(join(dir, "kept"), "it's here\n");
	const run = (command: string) => {
		const { status, stdout } = spawnSync("/bin/bash", ["-c", readOnly(command, scratch)], { cwd: dir, encoding: "utf8", env: { ...process.env, TMPDIR: scratch } });
		return { ok: status === 0, out: stdout.trim() };
	};
	const server = createServer().listen(0, "127.0.0.1");
	await new Promise((ready) => server.once("listening", ready));
	const { port } = server.address() as { port: number };
	try {
		assert.equal(run(`grep -c "it's" kept | cat; echo '$HOME' "$((1 + 1))"`).out, "1\n$HOME 2");
		assert.equal(run("cat <<X\nheredoc\nX").out, "heredoc");
		assert.ok(run('echo a > "$TMPDIR/a" && cat "$TMPDIR/a"').ok);
		for (const command of ["echo x > new", "echo x >> kept", "rm kept", "mv kept scratch/", "ln kept scratch/link && echo x >> scratch/link", `kill -0 ${process.pid}`, `nc -z 127.0.0.1 ${port}`, "sandbox-exec -p '(version 1)(allow default)' touch new"])
			assert.equal(run(command).ok, false, command);
		assert.equal(readFileSync(join(dir, "kept"), "utf8"), "it's here\n");
		assert.equal(existsSync(join(dir, "new")), false);
	} finally {
		server.close();
		rmSync(dir, { recursive: true });
	}
});
