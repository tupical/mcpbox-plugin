# @mcpbox/mcpbox-claude

MCPBox agent harness for **Claude Code**, **Codex**, **Cursor**, **Kimi Code**, and **OpenCode**.
Wires the single canonical MCP server (`https://mcpbox.ru/v1/mcp` — the Daruma
tracker and project memory)
and drops a managed policy into each agent's native config file.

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

Claude Code and Codex install from the public git marketplace, which is the only
source either of them will auto-update from — Claude ignores `autoUpdate` on a
directory source, and Codex refuses outright (`marketplace … is not configured as
a Git marketplace`). Neither accepts an npm registry as a marketplace source, so
the repo below is generated from the published package on every release.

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

```bash
# Codex
codex plugin marketplace add https://github.com/tupical/mcpbox-plugin.git
codex plugin add mcpbox --marketplace mcpbox
codex plugin marketplace upgrade mcpbox   # later, to update
```

Codex exposes the plugin's command workflows as skills, and the plugin ships
the routing policy itself as the `mcpbox` skill. `codex-init` is for Codex
without the plugin: it installs the managed policy, MCP server, and a
user-level copy of that skill (`$CODEX_HOME/skills/mcpbox`); it does not write
the unused `~/.codex/prompts` surface. With the plugin, that copy is a
duplicate: a Codex plugin session (and `mcpbox setup`, via
`codex-skill-retire`) removes it when it is a copy mcpbox wrote, after saving
a copy that differs from the current text to `$CODEX_HOME/mcpbox-skill-backup-*`.
A skill without the mcpbox header, with extra files, from a newer release,
inside Git, or beneath a linked directory is left alone. Cleanup also skips
paths when Git ownership cannot be checked. `codex-uninit` still removes legacy `mcpbox-*.md`
prompt files left by older installs.

Cursor and Kimi have no plugin manager; they are file installs, so re-run their
init to update:

```bash
npx -y @mcpbox/mcpbox-claude@latest cursor-init
npx -y @mcpbox/mcpbox-claude@latest kimi-init
npx -y @mcpbox/mcpbox-claude@latest opencode-init
```

On Claude and Codex a plugin update also reaches the policy you already
installed: at session start the hook rewrites every existing `mcpbox:policy`
block from the working directory up (`CLAUDE.md` on Claude, `AGENTS.md` on
Codex; Claude also refreshes a user-level Codex `mcpbox` skill) to the running version, and says so in the
session context. It never adds a block and never touches text outside the
markers; `doctor --json` reports `policy_stale` until it has run. Set
`MCPBOX_NO_POLICY_SYNC=1` to keep installed blocks as they are.

The block text comes from the server, not only from the package: the hook asks
`GET /v1/policy/claude` and `/v1/policy/plain` (the paired server from
`login`, else `https://mcpbox.ru`) with `If-None-Match`, so a rule changed on
the server reaches installed blocks at the next session start; `304` downloads
nothing. The copy and its ETag live in `~/.agents/mcpbox/policy-<surface>.json`.
Offline the last copy stays (failures back off for an hour); the text baked into
the package is written only when no server copy was ever fetched. `doctor`
shows the ETag and when the copy was fetched and last checked
(`policy_server` in `--json`). `MCPBOX_NO_POLICY_FETCH=1` keeps the baked text.
The served bodies are `policy/{claude,plain}.md`, generated from
`lib/policy.mjs` by `node scripts/generate-policy-snapshot.mjs` — rerun it
after editing the block text (a test fails on drift).

Three carriers, one text, the server wins: every place this package writes the
policy gets the same server copy. `plain` goes into `AGENTS.md`, the Codex
user skill `$CODEX_HOME/skills/mcpbox/SKILL.md` and the Cursor rule
`.cursor/rules/mcpbox-policy.mdc`; the session start refreshes all of them
(rules and blocks in the working directory and every ancestor up to `/`,
including `~`; the skill when one is installed), and `doctor` reports a
stale one (`codex_skill_stale_paths`, `cursor_rule_stale_paths`). The
`*-init` / `*-policy` / `codex-skill` commands write the copy already on disk
and never ask the server themselves. The Cursor `sessionStart` hook in
`~/.cursor/hooks.json` reads `~/.agents/mcpbox/policy-plain.json` each time it
runs, so it follows the server without a reinstall. Two copies stay baked
until the next release: the skill shipped inside the Codex plugin package
(a session of that plugin keeps `AGENTS.md` on the server text) and the
Kimi hooks frozen at `kimi-init`.

### Windows / Codex: "hook exited with code 1"

Codex shows only `hook exited with code N` and drops the hook's stderr, so the
reason is not visible in the session. `npx -y @mcpbox/mcpbox-claude doctor`
reproduces it: for every mcpbox entry in `~/.codex/hooks.json` (or
`$CODEX_HOME/hooks.json`), `~/.cursor/hooks.json` and `~/.claude/settings.json`
it runs the command the way the host does — Windows `%COMSPEC% /C "<command>"`,
Unix `$SHELL -lc <command>`, Claude Code `bash -c` (Git Bash on Windows), the
event JSON on stdin — and prints the exit
code, the first 20 lines of stderr and, for a failing hook, of stdout
(`hooks` in `--json`). It does not change READY or the exit code and fixes
nothing itself.

It also runs the hooks Codex takes from the mcpbox plugin: the
`hooks/hooks.json` of an `[plugins."<name>@<marketplace>"]` with
`enabled = true` in `config.toml`, from the cache copy
`$CODEX_HOME/plugins/cache/<marketplace>/<name>/<version>` (the newest), when
its `.codex-plugin/plugin.json` says `"name": "mcpbox"` — other plugins' hooks
are never run, whatever their scripts are called. Its commands run with
`${PLUGIN_ROOT}` / `${CLAUDE_PLUGIN_ROOT}` replaced by that root and
`PLUGIN_ROOT`, `CLAUDE_PLUGIN_ROOT`, `PLUGIN_DATA` set the way Codex sets them.
Codex runs this file without a `hooks` key in `.codex-plugin/plugin.json`
(`hooks/list` of `codex app-server` 0.165.0 lists all nine with
`source: plugin`). Codex 0.141.0 (seen in the Windows desktop app) parses that
file strictly, rejects it for the top-level `description` key
(`unknown field`) and runs none of the plugin hooks; `doctor` says so next to
the file — update Codex.

The hooks run in a sandbox: a throwaway home, `CODEX_HOME`,
`CLAUDE_CONFIG_DIR`, plugin data dir and working directory, with
`MCPBOX_NO_POLICY_SYNC`, `MCPBOX_NO_KNOWLEDGE_SKILLS`, `MCPBOX_NO_UPDATE_CHECK`
and `MCPBOX_NO_POLICY_FETCH` set. A SessionStart under `doctor` therefore does
not refresh `AGENTS.md`, `CLAUDE.md` or skills and reaches no tracker (the
credentials live in the real home). The shell itself keeps the real
environment and working directory: `${HOME}`, `%USERPROFILE%` or a relative
path in a command resolve to the script Codex would run, and the login
profile gives the same PATH and `node`. The sandbox starts inside the hook's
node — a `--require` preload added to `NODE_OPTIONS` swaps `HOME`,
`USERPROFILE`, `CODEX_HOME`, `CLAUDE_CONFIG_DIR` and the working directory
before the script loads. The policy files around the project and the user skill
dirs are hashed before and after; a difference is reported as an error
(`hooks.touched`). A hook that hits its timeout is killed with everything it
started (its process group on Unix, `taskkill /T` on Windows), so `doctor`
does not wait for a leftover child.

- **`${CLAUDE_PLUGIN_ROOT}` in a user hooks file.** Codex expands
  `${PLUGIN_ROOT}` / `${CLAUDE_PLUGIN_ROOT}` only for hooks a plugin ships.
  Copied into `~/.codex/hooks.json` (for example from this package's
  `hooks/hooks.json`) it stays literal: node looks for
  `…\${CLAUDE_PLUGIN_ROOT}\hooks\session-start.mjs` and exits 1 on every event.
  `doctor` marks such entries; delete them and run `codex-init`, which writes
  absolute paths into the harness copy (`~/.agents/mcpbox/harness`). Under
  `cmd.exe` no `${VAR}` is expanded at all.
- **Which node.** The hooks run `node` from the PATH Codex was started with
  (the desktop app or the shell that launched it), not from the terminal where
  you type. `doctor` asks the hooks' own shell and prints the version and
  `execPath`. Node 20 or newer is required (`engines`); OpenServer, OSPanel and
  similar panels, as well as version managers, can put another `node` first on
  that PATH.
- **Harness copy.** `doctor` reports harness files that are missing or differ
  from the installed package (`codex-init` / `cursor-init` rewrite them) and any
  relative import of a harness script that the copy does not include.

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

| Surface | SessionStart / UserPromptSubmit | Stop, SessionEnd, Pre/PostToolUse |
|---|---|---|
| Claude Code, Kimi | `systemMessage` (user) + `hookSpecificOutput.additionalContext` (model) | `systemMessage` |
| Codex (`PLUGIN_DATA` or `--surface=codex`) | `systemMessage` (user) + `hookSpecificOutput.additionalContext` (model) | `systemMessage` |
| Cursor (`--surface=cursor`) | `additional_context` | stderr only |
| git `prepare-commit-msg` | — | stderr only; the commit proceeds |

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
npx -y @mcpbox/mcpbox-claude login    # confirm the code in the browser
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
`~/.claude/skills` for Claude Code (`$CLAUDE_CONFIG_DIR/skills` when set),
`$CODEX_HOME/skills` for Codex. One flat directory per row,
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

Claude and Codex check for updates at session start. Kimi can deliver the notice on the first prompt.
Cursor's hooks are the session gate (every `cursor-init`) plus, for global
installs, the user-level `sessionStart` that carries the policy; none of them
checks for updates, so nothing announces anything there — check manually, or let
`cursor-init` in a routine update pass do it. Set
`MCPBOX_NO_UPDATE_CHECK=1` to disable the registry lookup entirely (air-gapped
installs, CI).

## What it manages

| Agent  | Policy surface                         | MCP server                          | Hooks |
|--------|----------------------------------------|-------------------------------------|-------|
| Claude | `CLAUDE.md` block + plugin (hooks, `/mcpbox:*`) | `claude mcp add` (`.mcp.json` / `~/.claude.json`) | plugin `hooks.json` |
| Codex  | `AGENTS.md` block + model-invoked plugin skills | `[mcp_servers.mcpbox]` in `~/.codex/config.toml` | session gate in `~/.codex/hooks.json` |
| Cursor | `.cursor/rules/mcpbox-policy.mdc` + `/mcpbox-mode` (repo); in `$HOME` a `sessionStart` hook in `~/.cursor/hooks.json` instead — Cursor reads no `~/.cursor/rules` | `mcpbox` entry in `.cursor/mcp.json` | `~/.cursor/hooks.json`: `sessionStart` policy (global only) + session gate (`failClosed`) |
| Kimi   | `AGENTS.md` block (`mcpbox:policy`)     | `mcpbox` entry in `~/.kimi-code/mcp.json` | `[[hooks]]` block in `~/.kimi-code/config.toml` |
| OpenCode | `AGENTS.md` block (`mcpbox:policy`)   | `mcpbox` remote entry under `mcp` in `~/.config/opencode/opencode.json` | — |

Codex skills are generated at package time from the same `commands/*.md` files
that provide Claude's `/mcpbox:*` commands, plus `skills/mcpbox` from the shared
plain policy (`BLOCK_BODY_PLAIN`). Codex selects these skills by their
descriptions; they are not user-entered slash commands.

All five agents accept `mcpbox mode [off|lite|full]` through the managed
policy. Claude also exposes `/mcpbox:mode`, Cursor exposes `/mcpbox-mode`, and
the shared value lives in `~/.agents/mcpbox/mode`.

Kimi specifics:

- MCP and hooks are **user-level** (Kimi reads hooks only from
  `~/.kimi-code/config.toml`; `$KIMI_CODE_HOME` is honored). One
  `/mcp-config login mcpbox` OAuth then covers every project.
- The hook scripts (`SessionStart` notices, `UserPromptSubmit` routing
  hints, `PostToolUse` claim/write tracking, `Stop` guard) are the same ones the Claude plugin ships;
  `kimi-init` copies them into `~/.kimi-code/mcpbox/` so the config never
  references an ephemeral npx cache path. `kimi-uninit` removes that directory.

Session gate (Claude, Codex, Cursor, Kimi) — one set of scripts, different
configs; `--surface=codex|cursor` selects the host's stdin/stdout wire. Kimi
uses `track-claims.mjs` and `stop.mjs` for claim tracking and the Stop gate:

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

Codex and Cursor run copies in `~/.agents/mcpbox/harness/` (written by
`codex-init` / `cursor-init`), never the ephemeral npx cache.

## CLI

```
mcpbox-claude init [--dir DIR]          Managed CLAUDE.md policy block. Idempotent.
mcpbox-claude uninit [--dir DIR]        Remove the CLAUDE.md policy block.
mcpbox-claude codex-init [--dir DIR]    AGENTS.md policy + config.toml server + routing skill.
mcpbox-claude codex-uninit [--dir DIR]
mcpbox-claude codex-skill               User-level routing skill only (Codex without the plugin).
mcpbox-claude codex-skill-retire        Remove that user-level copy once the plugin ships it.
mcpbox-claude cursor-init [--dir DIR]   .cursor/rules policy + .cursor/mcp.json server
                                        + session gate in ~/.cursor/hooks.json
                                        (in $HOME: a sessionStart policy hook, not a rule).
mcpbox-claude cursor-uninit [--dir DIR]
mcpbox-claude kimi-init [--dir DIR]     AGENTS.md policy + ~/.kimi-code/mcp.json server
                                        + ~/.kimi-code/config.toml [[hooks]].
mcpbox-claude kimi-uninit [--dir DIR]
mcpbox-claude opencode-init [--dir DIR] AGENTS.md policy + `mcpbox` entry under
                                        "mcp" in ~/.config/opencode/opencode.json.
mcpbox-claude opencode-uninit [--dir DIR]
mcpbox-claude doctor [--json]           Check the mcpbox MCP server + policy are wired;
                                        run the mcpbox hooks as their host does
                                        (exit code + stderr, see Windows / Codex).
mcpbox-claude mode [off|lite|full]       Show or set the shared prompt-hint mode.
mcpbox-claude git-hook [install|uninstall] [--dir DIR]
                                        git prepare-commit-msg hook: adds
                                        "Daruma-Task: <id>" for the work/<id> branch,
                                        else for tasks this session claimed.
```

CI on `main` posts an outcome for each `Daruma-Task` (task → `in_review`) and a
gated deploy completes it; see `docs/CI.md` in mcpbox.ru. The hook never
overwrites a foreign `prepare-commit-msg` and never blocks a commit.

All writes are idempotent and preserve surrounding hand-written content.
Set `MCPBOX_NO_UPDATE_CHECK=1` to disable hook update checks.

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
  `npx -y @mcpbox/mcpbox-claude@latest login`).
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
