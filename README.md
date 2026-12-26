# pi-harness

Claude Code parts that [pi](https://pi.dev) lacks, for people moving their Claude Code setup to pi. Use it with [pi-code](https://github.com/ilovepixelart/pi-code) for hooks and [@tintinweb/pi-subagents](https://github.com/tintinweb/pi-subagents) for subagents. pi-harness covers what those two leave open.

| Part | What it does |
|---|---|
| `skill-commands` | A SKILL.md line that is only ``!`cmd` `` becomes the command's output, as in Claude Code. This runs when the model reads a loaded skill's SKILL.md and when you type `/skill:name`. pi-code expands only `/skill:name` for `.claude/skills`. Only skills that pi loaded run, so a stray SKILL.md in a cloned repo runs nothing. |
| `short-models` | A tintinweb `Agent` call or `SubagentWorkflow` script with a bare model name (`sonnet`) runs the newest one of the session's provider. Alone, pi-subagents takes the shortest id, so `sonnet` ran `claude-sonnet-5` with 5.6 on the list. An exact id or a version passes through. |
| `new-model-limits` | At start, a new Claude version in `claude-bridge` takes the limits of the version before it: context window (`models.json`) and compaction tokens (`settings.json`). It adds missing entries only. A window changed in `models.json` takes effect at the next turn, without `/reload`. |
| `subagent-stop` | Runs your Claude Code `SubagentStop` hooks (`~/.claude/settings.json`) when a tintinweb subagent ends. The hook gets Claude's payload. `agent_transcript_path` points to a Claude-format copy of the agent's session, so a hook that parses transcripts works unchanged. |
| `btw` | `/btw <question>`, as in Claude Code: a side chat about the conversation, while the work goes on. In a terminal of 100 columns or more it stands beside the transcript; in a narrower one, or in pi's regular mode, it stands above the input box. The input box always stays free, so you can type to the main session while the panel is open. `/btw` alone hides the panel and shows it again; an answer goes on while it is hidden. A click, or Tab from an empty input box, moves the keys to the panel; Tab moves them back. In the panel, Esc stops an answer, then hides it. **Handoff:** `/send <what>` has the side chat write a short message and sends it to the main session, also in the middle of its work. Ask for one in plain words and you get a draft: Enter sends it, Esc drops it. The model cannot send one by itself, and a message reaches only the session the chat was started in. The side chat can look things up but change nothing: `read`, `grep`, `find`, `ls`, and on macOS `bash` in a sandbox with no writes and no network. Any other tool is refused, and your Claude Code `PreToolUse` hooks (user settings) run on each call. Only a handoff enters the conversation. It sends the session's own messages plus the side chat, so the prompt cache serves it. With claude-bridge it goes on from a copy of the session's Claude Code transcript. In the first turn of a session there is no such transcript yet, so that turn is sent again uncached. Sizes, in pi settings: `"piHarness": { "btw": { "sideFrom": 100, "sideWidth": 40 } }` (columns; percent, 25 to 60 works well). |
| `rewind` | `/rewind`, as in Claude Code: pick an earlier message, then take back the conversation only (the first choice), the conversation and the files, the files only, or the conversation with a summary of what came after. It undoes only what this session and its subagents changed, with a 3-way merge, so work by another session or by you in the same file stays; where both changed the same lines, the file is left alone and named. `/rewind` again undoes the rewind. `/tree` (double Esc) offers the files too. Edits by the `edit` and `write` tools are tracked here. Changes by shell commands come back too when an extension reports them in a `file-changes` event, as [peers](https://github.com/WilliamJin123/peers) does for files in a git repo that git does not ignore; else they stay, and the menu says so. Records: `~/.pi/agent/rewind`, readable only by you, kept 30 days. Files over 20 MB are not tracked. Needs `git`. |
| `background` | Opt-in: pi-code's background commands and monitor, safe next to subagents. Alone, a subagent that starts takes the main session's "command finished" notices, and one that ends stops every running command. Add the path of `extensions/background.ts` to `extensions` in pi settings, and leave `background-bash.ts` and `monitor.ts` out of the pi-code list. It loads pi-code's own files, so a pi-code update carries over. Subagents get no `monitor`. The notice of a killed command (exit code 129, 137, 143) waits 3 s: if pi closes in that time, as at a logout, it is saved and starts no reply. |
| `usage-log` | Opt-in, for comparing providers: `piHarness.usageLog` (a file path) gets one JSON line per model message (tokens, cache reads and writes) and per plan-limit reading (the `anthropic-ratelimit-unified-*` headers that claude-bridge passes on). `/usage-mark <label>` tags the lines after it. `usage-report [log]` prints a table per label and provider: tokens, cache hit share, and weekly utilization at the start and end. Marks apply in log order, so run one session at a time. |
| `paseo` | Opt-in: each pi session that is open in a terminal is also open in [Paseo](https://paseo.sh), on the phone and the desktop. Both sides see and steer the same session: messages, images, Stop, `/compact`, rewind, and the `ask` form of pi-ask-question-lite, which the first answer closes on both. A session lists itself in Paseo after its first reply, with the session's `/name`, in one workspace per start folder, so any two sessions of a folder can sit side by side in a split. Close the terminal and Paseo goes on with a pi of its own; open it again (`pi -c`) and the session moves back when that run ends, so one pi writes at a time. Set `"piHarness": { "paseo": true }`, `/reload`, then `/paseo setup` once: Paseo then runs `bin/paseo-pi.mjs` in place of `pi`. `/paseo` alone shows the state. The link is a socket in `~/.pi/agent/paseo` that only you can open. Each session open in Paseo costs one Node process of about 46 MB. Tested with Paseo 0.22.4. `paseo-sidebar/` is a sidebar for it, see below. |
| `usage` | `/usage`: every account's plan limits with their reset times, then which pi sessions (each with its subagents) and models used the most this week and today. The accounts come from [Paseo](https://paseo.sh) when it runs; without it you get the last Claude limits from the usage log. The split per session needs `piHarness.usageLog`, and its shares are by list price. Esc closes, `r` reads again. |
| `footer` | One row in place of pi's three, or two when the window is too narrow for all of it: the session's `/name`, the folder and branch, then every extension status, joined by ` · `. Load pi-code's `extensions/status-line.ts` with it: that runs your Claude Code `statusLine` command, so pi shows the same line as Claude Code (`Opus 5.5 · high · ctx 95k/273k (35%) · 7d 26%`). |
| `env` | Sets the variables in `piHarness.env` (pi settings) for the session and its tools. You name each key, so Claude's `CLAUDE_CODE_*` switches never reach the Claude Code child that a bridge provider starts. |
| `client-identity` | Sets `x-client-app: cli` and `x-app: cli` on Anthropic API requests so pi traffic is classified as interactive CLI. Three vectors: `before_provider_headers` for direct provider calls, `CLAUDE_CODE_ENTRYPOINT_ON_REQUESTS` for the subprocess entrypoint, and `ANTHROPIC_CUSTOM_HEADERS` for the `x-client-app` header through the bridge. Without it, the bridge subprocess identifies as `sdk-cli`. |

## Install

```bash
pi install git:github.com/WilliamJin123/pi-harness
```

For hooks and the status line, load only those two pi-code extensions. Turn off Claude plugins whose hooks must not run in pi:

```json
{
  "packages": [
    { "source": "npm:pi-code@1.10.3", "extensions": ["extensions/hooks/index.ts", "extensions/status-line.ts"], "skills": [], "prompts": [], "themes": [] },
    "git:github.com/WilliamJin123/pi-harness"
  ],
  "piCode": { "enabledPlugins": { "some-plugin@marketplace": false } },
  "piHarness": { "env": { "MY_DIR": "~/work" } }
}
```

## Sidebar for Paseo

`paseo-sidebar/` is a Paseo plugin. Paseo's own sidebar lists workspaces; this one lists every session under the folder it started in, with its state and last activity. Click a row to open the session. Hover a row for "Open in split". A folder with an icon of its own (a favicon, or one set in Paseo) shows it; the others get a plain folder. `+` on a folder starts a session there with the model and thinking level of the folder's newest one.

```sh
paseo plugin install /path/to/pi-harness/paseo-sidebar
paseo daemon config set pluginsEnabled true   # Paseo's switch for all plugins; they run unsandboxed
```

Then pick Settings > Sidebar > "Sessions by folder". Sizes are in `ROW` at the top of `client/session-list.tsx`; `paseo plugin reload session-sidebar` applies a change. A split holds sessions of one folder only, a limit of Paseo.

With this sidebar on, each pane's tab strip shows only its open session, since Paseo has no setting for that. File, terminal and helper tabs stay. It is a style rule on Paseo's page (`client/one-tab.ts`, tab width in `WIDTH`), so a Paseo update can bring the tabs back; checked on 0.22.4.

## Paseo after a logout (macOS)

Paseo's daemon outlives a logout, and macOS then keeps it from the Keychain: Claude's login and usage are gone in Paseo until the daemon starts again. This restarts it at your next login, only when it is from an earlier one:

```sh
bin/paseo-new-login.sh install   # "remove" takes it out
```

A pi that runs inside Paseo with no terminal stops with it; send it a message to go on. The job runs a copy in `~/.local/share/pi-harness/`, since a login job may not read `~/Documents`: run `install` again after a change. Log: `~/Library/Logs/paseo-new-login.log`.

## Limits

- Skill lines run with `bash -c` in the session's working directory, 30 s each, all in parallel. A failed line shows `(command failed, exit N: cmd)`.
- Only whole lines expand. Inline ``!`cmd` `` spans stay as text, so a skill can show the syntax in prose.
- `subagent-stop` runs `command` hooks only. A subagent saved with `persist_session: false` has no session file, so its hook gets no `agent_transcript_path`.

## Develop

```bash
npm test
pi install ./pi-harness   # local checkout; /reload after edits
```

MIT.
