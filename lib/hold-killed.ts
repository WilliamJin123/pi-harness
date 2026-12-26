// A logout or a shutdown kills the background commands a moment before pi gets its own signal.
// pi-code then reported the killed command, which woke the model for a reply pi could not finish.
// So the notice of a killed command waits. If pi ends in that time, it is saved without a reply.

const WAIT_MS = 3000; // seen: pi ended 0.2 to 0.3 s after its commands
const KILLED = /exit code (?:129|137|143)\b/; // SIGHUP, SIGKILL, SIGTERM

type Send = (message: any, options?: { triggerTurn?: boolean }) => void;
interface Api {
	on: (event: any, handler: any) => any;
	sendMessage: Send;
}

/** `pi` for one pi-code extension. */
export function holdKilled<T extends Api>(pi: T, waitMs = WAIT_MS): T {
	const held = new Map<ReturnType<typeof setTimeout>, any>();
	pi.on("session_shutdown", () => {
		for (const [timer, message] of held) {
			clearTimeout(timer);
			pi.sendMessage(message, { triggerTurn: false });
		}
		held.clear();
	});
	const sendMessage: Send = (message, options) => {
		if (!options?.triggerTurn || typeof message.content !== "string" || !KILLED.test(message.content)) return pi.sendMessage(message, options);
		const timer = setTimeout(() => {
			held.delete(timer);
			pi.sendMessage(message, options);
		}, waitMs);
		held.set(timer, message);
	};
	return new Proxy(pi, { get: (target, key) => (key === "sendMessage" ? sendMessage : Reflect.get(target, key)) });
}
