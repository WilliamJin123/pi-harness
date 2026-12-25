// Imports a pi session into Paseo in a workspace of its own. Paseo's command line has no flag for
// that, so all sessions of one folder would share a row. Runs inside Paseo's own Node, which can
// read the app's archive. Arguments: client library, daemon socket, session id, cwd, label key.

const [, , library, socket, sessionId, cwd, label] = process.argv;
const { createLeanHostClient } = await import(library);
const client = createLeanHostClient(socket, { clientId: "cid_pi_harness", clientType: "cli", connectTimeoutMs: 15_000, reconnect: { enabled: false } });
try {
	await client.connect();
	const agent = await client.importAgent({ provider: "pi", sessionId, cwd, newWorkspace: true, labels: { [label]: sessionId } });
	console.log(JSON.stringify({ agentId: agent.id }));
	process.exit(0);
} catch (e) {
	console.error(e instanceof Error ? e.message : String(e));
	process.exit(1);
}
