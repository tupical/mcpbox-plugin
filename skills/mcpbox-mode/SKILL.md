---
name: mcpbox-mode
description: Set MCPBox prompt hints (off | lite | full).
---

The user invoked `/mcpbox:mode` with `$ARGUMENTS` = `off` | `lite` | `full` (empty → show current).

## What each level does

Mode sets how eagerly to suggest `mcpbox_pipeline_run`: `off` hides pipeline hints, `lite` matches explicit intents, `full` also reminds you to skip tracking operational work.

- **off** — no pipeline nudging; don't raise the pipeline on your own.
- **lite** (default) — nudge toward the pipeline only when the input explicitly mentions it
  (pipeline / maturity / handoff / конвейер …).
- **full** — add the operational reminder to matched intents. Unmatched prompts stay silent. Pipeline and advisor calls are optional in every mode.

The level persists across sessions (stored in `~/.agents/mcpbox/mode`) and is read by the
UserPromptSubmit hook, which injects the matching reminder on each prompt.

Hosts with a configured MCP URL record its `?mode=` in metrics. Re-run the host’s `*-init` command to refresh that URL.

## Steps

1. Run:
   - Claude plugin: `node "${CLAUDE_PLUGIN_ROOT}/bin/mcpbox-claude.mjs" mode $ARGUMENTS`
   - Other agents: `npx -y @mcpbox/mcpbox-claude@latest mode $ARGUMENTS`
   - empty `$ARGUMENTS` → prints the current mode.
   - invalid value → the CLI errors with the allowed set (`off | lite | full`); relay it verbatim.
2. Report the resulting mode in one line.
