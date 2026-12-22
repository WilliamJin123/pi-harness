// A shell command that can read but change nothing: macOS's sandbox denies all it does not list,
// so no writes outside a scratch folder (and bash's own heredoc files), no network or local sockets, no signals to other processes.

const PROFILE = `(version 1)
(deny default)
(allow process-exec process-fork)
(allow process-exec (literal "/bin/ps") (with no-sandbox))
(allow process-info* sysctl-read file-read* file-test-existence ipc-posix-sem)
(allow signal (target same-sandbox))
(allow mach-lookup (global-name "com.apple.system.opendirectoryd.libinfo"))
(allow file-write* (subpath (param "TMP")) (literal "/private/var/tmp") (regex #"^/private/var/tmp/sh-thd"))
(allow file-write-data file-ioctl (literal "/dev/null") (literal "/dev/zero") (literal "/dev/dtracehelper"))`;

const quote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

/** `tmp` is the one folder it may write, as a real path (macOS links /var to /private/var). */
export function readOnly(command: string, tmp: string): string {
	return `exec /usr/bin/sandbox-exec -D ${quote(`TMP=${tmp}`)} -p ${quote(PROFILE)} /bin/bash -c ${quote(command)}`;
}

export const canReadOnly = process.platform === "darwin";
