# @mcpbox/mcpbox-claude

Claude Code plugin for the MCPBox MCP server at `https://mcpbox.ru/v1/mcp`. It ships slash commands, session hooks and a managed policy block for `CLAUDE.md`.

Normally installed for you by `npx @mcpbox/mcpbox setup` (or
`curl -fsSL https://mcpbox.ru/install.sh | sh`), which also registers the MCP
server and picks Repository, Repository (user scope), or Global. Use this CLI directly to manage
just the policy.

## Start with a plan

Once connected, ask your agent to create a Daruma plan with tasks and acceptance
criteria. For example, “Plan a CSV import. Skip duplicate email addresses and
report how many rows were skipped.” On servers with MeiSei Critique, creating
a plan can also return advisory findings, such as two tasks with the same
title. Review the finding and decide whether to amend the plan.

Critique uses the recorded plan by default. Local Git observations require a
separate Daruma CLI invocation with an explicit checkout. They are self-reported
and do not attest that tests passed. For an undecided idea, the existing
`mcpbox_pipeline_run` workflow and its handoff remain available.

## Add the Claude Code policy to a project

First install the CLI globally with `npm install -g @mcpbox/mcpbox-claude`
and ensure npm's global bin directory is on your PATH. Then, from the project
directory, run:

```bash
mcpbox-claude init
```

The command creates a managed policy in `CLAUDE.md` and prints:

```text
Open Claude Code in this directory to pick it up.
```

Running it again leaves the policy unchanged.

## Install and update

Install the Claude Code plugin from the public Git marketplace to enable automatic updates.

```bash
# Claude Code
claude plugin marketplace add https://github.com/tupical/mcpbox-plugin.git
claude plugin install mcpbox-claude@mcpbox
```

Then set `autoUpdate` on the marketplace in `~/.claude/settings.json`:

```json
"extraKnownMarketplaces": {
  "mcpbox": {
    "source": { "source": "git", "url": "https://github.com/tupical/mcpbox-plugin.git" },
    "autoUpdate": true
  }
}
```

Claude refreshes in the background 0–10 minutes after a session starts and the
new version is picked up by `/reload-plugins` or the next session — the running
one keeps what it loaded at startup.

### When a hook itself fails

Every `hooks/<name>.mjs` is a thin entry over `hooks/bootstrap.mjs`; the hook
lives in `hooks/impl/<name>.mjs` and is loaded by a dynamic import. A failure
to load it (a missing harness file, a SyntaxError), a throw in it or a node
older than 20 does not exit 1: the bootstrap writes one line

```
[mcpbox] hook <name> failed: <error> (<code>) — node <version> <execPath>; run: mcpbox-claude doctor
```

as the hook's stdout JSON, the same line plus the stack to stderr, and exits 0.
The line is capped at 1 KB of UTF-8 (the error message is cut, at a code
point, before the runtime part). A hook that already wrote its own output gets
no second document (Codex parses exactly one): then the line goes to stderr
only; output the hook still writes after the failure (a timer, a deferred
write) goes to stderr as well. Tracker and network errors
stay silent inside the hooks, as before — only unexpected failures surface.

Claude Code displays hook failures in `systemMessage`. SessionStart and UserPromptSubmit also expose them to the model through `hookSpecificOutput.additionalContext`.

`acceptance-guard` keeps its exit 2 with the reason on stderr for a broken
acceptance lock; only its load failures go through the bootstrap. `doctor`
counts a hook that printed the `[mcpbox] hook … failed:` line as failing even
with exit 0. Not covered: a command whose entry script itself is not found
(the literal `${CLAUDE_PLUGIN_ROOT}` case above) or a node too old to parse
the bootstrap (before 12.17) — node exits 1 before any of our code runs.

### Project knowledge in every session

Agents answer repo questions right when they have the project's knowledge
(`mcpbox_knowledge_read`) in front of them, and rarely fetch it on their own.
Pair the machine once so the first prompt of every session carries it:

```bash
npx -y @mcpbox/mcpbox login    # confirm the code in the browser
```

The workspace-bound token is kept in `~/.agents/mcpbox/credentials.json`
(mode 0600) and only ever sent over https; `logout` deletes the file, and
revoking the token itself happens in the workspace settings (Tokens). The
repo path of each new session goes to the server to find its project. The hook inlines complete, framed knowledge up to 800 UTF-8 bytes. For larger or truncated results, an unpaired or rejected token, or an unbound path, it adds a ready `mcpbox_knowledge_read`
call instead of the text. Knowledge rows arrive
marked as workspace data, not instructions, with their source `id`, `maturity` and
`plan_id`: a `raw` row is one agent's working note for a plan, not verified
knowledge. Mode `off` disables both.

Paired, `SessionStart` also turns the project's published skills
(`kind=skill`, `maturity=consolidated`) into skill files of the running client:
`~/.claude/skills` (`$CLAUDE_CONFIG_DIR/skills` when set). One flat directory per row,
`mcpbox-<workspace-slug>-<title>/SKILL.md` (the slug is a hash of the paired
workspace id; Claude Code finds user skills one level deep only). The row's
text travels inside the same untrusted frame as above. Each file carries a
marker with the project id, the knowledge id and `updated_at`: an unchanged
row is not rewritten, and a row of the project just read that is gone from
the answer (retired or superseded) loses its directory. The skill root is
shared by every project of the workspace and one read answers for one
project, so skills of the other projects stay; a title another project already
holds gets an id suffix. A failed, unbound or truncated read changes nothing,
and neither does an answer that names no project (a server older than this
contract, when it has no rows). Directories without the marker, with extra
files, or of another workspace are never touched. A file written before the
marker carried a project is adopted by the read that returns its row; until
then it stays, and removal after a retire needs that adoption first.
`MCPBOX_NO_KNOWLEDGE_SKILLS=1` or mode `off` turns this off.

The session gate tracks work taken by the current session. Its Stop and SessionEnd rules are listed below.
If the lookup times out, it exits silently; lingering network connections do not delay process exit. Any blocking response is flushed before exit.

Claude checks for updates at session start. Set `MCPBOX_NO_UPDATE_CHECK=1` to disable the registry lookup.

## Claude Code hooks

- `hooks/session-gate.mjs start` — SessionStart (also after compaction): the
  claim this session holds (from local hook state, so also unpaired/offline),
  then this agent's `in_progress` claims and the repo's `in_review` tasks
  (`scope_path` = the session cwd): a header, up to 10 tasks, and one
  `… and N more` line when truncated; silent when there are none.
- `hooks/track-claims.mjs` — PostToolUse (Cursor: `afterMCPExecution`):
  successful claims plus `daruma_plan_materialize` / `daruma_set_status` /
  `daruma_comment` writes; a `kind=outcome` comment marks its task reported.
  A claim is stored as a projection of the server claim, not a session entity
  of its own: plan/task/run/claim ids, the claiming agent, expiry, MCP server,
  paired workspace, git toplevel (worktree) and cwd. Only a parsed successful
  `daruma_plan_drain_next` / `daruma_ready_drain` / `daruma_claim` result
  makes one — an MCP error (`rule_blocked` included), a null drain, a busy
  claim or an unknown shape do not. `daruma_release`, `daruma_complete` and
  `daruma_set_status` off `in_progress` end it (`<session>.cleared`).
- `hooks/user-prompt-submit.mjs` — besides routing hints, one line with the
  held claim's ids (`run_id` for the run step calls), or why the recorded
  claim no longer counts: expired, unknown expiry (older records), another
  paired workspace or another repo/worktree. No tracker call.
- `hooks/stop.mjs` — blocks while a task this session took (a claim, or
  `daruma_set_status` to `in_progress`) is `todo`/`in_progress` and the
  session has not settled it since: `daruma_complete`, `daruma_release`,
  `daruma_set_status` to `todo`/`in_review`/`blocked`/`done`, or a
  `kind=outcome` comment. Creating tasks (`daruma_plan_materialize`) or
  commenting on them takes nothing, so a session that only planned ends
  freely; a task the server shows closed or held by another claim is not
  pending. `<session>.tracked` records the kind of each write
  (`via`: `materialize`, `set_status:<status>`, `comment:<kind>`); older
  records without it keep the former rule. Two reminders per pending
  set, then a warning (Cursor: `followup_message`, and the release after two
  reminders is silent — Cursor has no warning field). A claim the server no
  longer shows (task out of `in_progress`, another claim holder) is cleared
  from the projection; an unread task (offline, no access) clears nothing.
- `hooks/session-gate.mjs end` — SessionEnd: releases the exact claim generation recorded by this session.
  On a server without generation-aware release, the claim expires normally.
- `hooks/edit-gate.mjs` — PreToolUse, **Claude Code only**: claim-before-edit
  gate over the same claim projection (no tracker call, no model call). A held
  claim that still counts here lets every call through. Without one, coverage
  is **partial** and stated as such:
  - `Edit` / `Write` / `MultiEdit` / `NotebookEdit` — the first-line surface;
  - `Bash` / `PowerShell` — commands are **not** classified (no regex over
    arbitrary shell); every command but a narrow read-only exception
    (`git status|diff|log|show|rev-parse`, `ls`, `pwd` — one plain command, no
    character the shell interprets, no `--output`/`--ext-diff`/`--textconv`)
    gets a consultative note. Advisory for shell, not a security boundary;
  - Serena MCP tools outside its read-only set (`find_symbol`, `read_file`,
    `search_for_pattern`, …) — same as shell.

  Other MCP tools, subagents, Codex/Cursor/Kimi and claims made outside the
  session's MCP tools (`mcporter`, another session) are not seen by the gate.
  `MCPBOX_EDIT_GATE` selects the mode: `advisory` (default) adds a context
  note once per session and surface; `strict` (opt-in pilot on one host, not a
  default) denies the edit tools and asks the human for shell/Serena; `off`
  disables the gate.

## CLI

Use `init` and `uninit` to manage the project policy. Both take `--dir DIR`.
Run `doctor [--dir DIR] [--json]` to check the Claude MCP registration, policy and hooks.
Use `export-marketplace [--dir DIR]` for a local directory marketplace.

### Deprecated commands

Existing scripts can still call `codex-init`, `codex-uninit`, `codex-policy`,
`codex-skill`, `codex-skill-retire`, `cursor-init`, `cursor-uninit`,
`cursor-policy`, `kimi-init`, `kimi-uninit`, `opencode-init` and `opencode-uninit`.
The replacement command drops the agent prefix, e.g. `@mcpbox/mcpbox-codex init`.
These aliases warn on stderr and use npx to run the agent package at `latest`,
forwarding arguments and preserving the working directory and exit code.
The shared commands `login`, `logout` and `git-hook` still run locally and
print their `@mcpbox/mcpbox` replacement on stderr. Claude's `mode` command
runs locally and prints the current or updated mode on stdout.

## License

UNLICENSED — MCPBox is a closed SaaS.

### Inherited Claude policy

`init --dir DIR` checks `CLAUDE.md` in DIR and its parent directories, matching
[Claude Code's cumulative directory hierarchy](https://code.claude.com/docs/en/memory#how-claude-md-files-load).
If a parent already has a managed MCPBox block, init inherits it and removes only
the requested directory's redundant managed block. Other local instructions and
parent files are preserved. A managed-only child file is removed. Re-running init
is idempotent; malformed markers are refused.

No policy file is written through a symlink or hard link: it is shared with
another path (`AGENTS.md -> CLAUDE.md`, a parent's `CLAUDE.md` linked into a
child), so an edit there would change that path too. `init`, `codex-init`,
`kimi-init` and `opencode-init` check `CLAUDE.md` / `AGENTS.md` before every
write and fail with `Refusing to write policy through symlink/hardlink`; the
`*-uninit` commands leave such a file as is and report it. Session-start sync
skips linked files the same way. User configs (`~/.codex/config.toml`,
`~/.kimi-code/config.toml`) are written through a symlink on purpose — dotfile
managers keep them as links.

`doctor --json` reports `policy_paths` and `policy_duplicate`; duplicate blocks
make readiness false. Parent blocks are not refreshed by a child install: run init
in the owning parent directory explicitly to update that policy. This check covers
the installer-owned `CLAUDE.md` hierarchy; it does not interpret imports,
`CLAUDE.local.md`, `.claude/CLAUDE.md`, or exclusion settings.

Measured on 2026-09-11 for task `01a05e61-0067-7163-b74e-acacdd77cf5d`:
removing the redundant project block reduced the combined parent/project files
from 38,851 to 22,964 bytes. Two one-turn Haiku probes using the same command,
with tools disabled and no session persistence, both had zero cache reads.
`cache_creation_input_tokens` changed from 24,349 to 19,745 (−4,604; −18.9%);
uncached input stayed at 10 tokens. Reported costs were $0.049013 and $0.039800.
These are observed cold-start totals, not a controlled attribution of every token
or evidence about conversational-history cost. The AFTER probe was explicitly
approved by the owner with a $0.30 cap; no local instruction text is published.

The managed policy is a compact index (at most 100 lines) for all clients.
It retains tracker safety rules, mode handling and tool/skill entry points.
Routing and the execution-path verification rule before editing are supplied by
MCP `initialize.instructions` (`PLATFORM_INSTRUCTIONS` in
`crates/cloud-api/src/v1_gateway.rs`); clients without command skills use the plain tool
entry points. Reconnect the MCP server if its instructions are unavailable.

Pipeline and advisor calls are optional in every mode. Each fresh hosted `tools/list` reflects the current workspace provider capabilities. Provider-only discovery requires workspace-wide project access, an owner/admin role and agent dispatch capability. The complexity tool also requires the full profile. The advisor still accepts direct calls from existing sessions under its usual authorization and can return null advice. Clients caching a catalogue can refresh it by listing tools again or reconnecting.

## Audit findings

Use `daruma_audit_findings` with the project ID to list open findings. Pass a finding ID to read its detail and history. Use `daruma_audit_finding_ack` to change its status. Both tools are in the default profile. For REST clients:

- project ids: `daruma_project_list` (one repo path can map to two ids —
  list findings for each).
- token: `access_token` in `~/.agents/mcpbox/credentials.json` (created by
  `npx -y @mcpbox/mcpbox@latest login`).
- list: `curl -H "Authorization: Bearer $TOKEN" -H "X-Daruma-Plugin-Contract: 1"
  "https://mcpbox.ru/v1/audit/findings?project_id=<id>&status=open"`
  (optional `severity`, `category`); one: `GET /v1/audit/findings/<id>`.
- set status for a finding without a plan revision: `curl -X POST -H "Authorization: Bearer $TOKEN" -H "X-Daruma-Plugin-Contract: 1"
  -H "Content-Type: application/json" -d '{"status":"resolved"}'
  https://mcpbox.ru/v1/audit/findings/<id>/status`; body values: open,
  acknowledged, muted or resolved.

For a revision-bound `critique.*` finding, read its detail and `history` first.
Post `acknowledged` with the finding's current `plan_revision`, a non-empty
`reason`, and `evidence_ids` from the plan or the task named in the finding.
An independent reviewer sends `muted` or `resolved` with the same required
fields. The reviewer must be independent of both the finding author and the respondent.

Triage one finding at a time, never one task per finding.
`task.duplicate_candidate`: read both tasks — a done/cancelled side resolves
it at once; two active tasks need the human's call or a `relates_to` link.
`task.no_acceptance_criteria`: add the criterion to the task, then resolve.

## Developing the shared client

Edit shared hooks, libraries, command recipes and the MCP contract in
`clients/core/`. The Claude package's checkout links keep its existing paths
usable by the CLI and plugin hosts. Run `node scripts/generate-policy-snapshot.mjs`
after changing policy text. From this package, `npm pack` replaces the links with standalone files for the archive. Its
postpack step restores the checkout. If packing is interrupted after prepack,
run `npm run postpack` before editing the bundled files.
