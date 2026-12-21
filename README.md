# pi-harness

Claude Code parts that [pi](https://pi.dev) lacks, for people moving their Claude Code setup to pi. Use it with [pi-code](https://github.com/ilovepixelart/pi-code) for hooks and [@tintinweb/pi-subagents](https://github.com/tintinweb/pi-subagents) for subagents. pi-harness covers what those two leave open.

| Part | What it does |
|---|---|
| `skill-commands` | A SKILL.md line that is only ``!`cmd` `` becomes the command's output, as in Claude Code. This runs when the model reads a loaded skill's SKILL.md and when you type `/skill:name`. pi-code expands only `/skill:name` for `.claude/skills`. Only skills that pi loaded run, so a stray SKILL.md in a cloned repo runs nothing. |
| `subagent-stop` | Runs your Claude Code `SubagentStop` hooks (`~/.claude/settings.json`) when a tintinweb subagent ends. The hook gets Claude's payload. `agent_transcript_path` points to a Claude-format copy of the agent's session, so a hook that parses transcripts works unchanged. |
| `usage-log` | Opt-in, for comparing providers: `piHarness.usageLog` (a file path) gets one JSON line per model message (tokens, cache reads and writes) and per plan-limit reading (the `anthropic-ratelimit-unified-*` headers that claude-bridge passes on). `/usage-mark <label>` tags the lines after it. `usage-report [log]` prints a table per label and provider: tokens, cache hit share, and weekly utilization at the start and end. Marks apply in log order, so run one session at a time. |
| `plan-limits` | The plan's limits in the footer, as Claude Code's status line shows them: `week 26% · resets Fri 01:00`, with `5h N%` first when the plan reports that window, and the status when it is not `allowed`. Read from each claude-bridge response's `anthropic-ratelimit-unified-*` headers. At start, the last reading in the `usage-log` file, if that is on. |
| `env` | Sets the variables in `piHarness.env` (pi settings) for the session and its tools. You name each key, so Claude's `CLAUDE_CODE_*` switches never reach the Claude Code child that a bridge provider starts. |

## Install

```bash
pi install git:github.com/WilliamJin123/pi-harness
```

For hooks, load only pi-code's hooks extension. Turn off Claude plugins whose hooks must not run in pi:

```json
{
  "packages": [
    { "source": "npm:pi-code@1.10.3", "extensions": ["extensions/hooks/index.ts"], "skills": [], "prompts": [], "themes": [] },
    "git:github.com/WilliamJin123/pi-harness"
  ],
  "piCode": { "enabledPlugins": { "some-plugin@marketplace": false } },
  "piHarness": { "env": { "MY_DIR": "~/work" } }
}
```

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
