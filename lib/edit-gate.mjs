// Claim-before-edit gate for Claude Code's PreToolUse (hooks/edit-gate.mjs).
// It reads the claim projection track-claims keeps in hook state (see
// session-gate.mjs); no tracker call, no model call.
//
// Coverage is partial by design:
//   edit    Edit / Write / MultiEdit / NotebookEdit — the first-line surface.
//   shell   Bash / PowerShell — a command is NOT classified: any command but a
//           narrow read-only exception (readOnlyShell) gets a consultative
//           note, never a hard block. Advisory, not a security boundary.
//   serena  Serena MCP tools outside a read-only allowlist — same as shell.
// Other MCP tools and subagents are not covered.
//
// MCPBOX_EDIT_GATE selects the mode: advisory (default) adds context once per
// session and surface; strict (opt-in pilot) denies edit tools and asks the
// human for shell/serena; off disables the gate.

import { appendFile, mkdir, readFile } from "node:fs/promises";

import { SESSION_MARKERS, sessionMarker } from "./hook-input.mjs";

export const GATE_MODES = ["off", "advisory", "strict"];
const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const SHELL_TOOLS = new Set(["Bash", "PowerShell"]);
// Serena tools that only read the project or its memories.
const SERENA_READ_ONLY = new Set([
  "read_file", "list_dir", "find_file", "search_for_pattern", "get_symbols_overview", "find_symbol",
  "find_referencing_symbols", "list_memories", "read_memory", "get_current_config", "check_onboarding_performed",
  "initial_instructions", "think_about_collected_information", "think_about_task_adherence",
  "think_about_whether_you_are_done",
]);
// Anything the shell would expand, chain, redirect or substitute.
const SHELL_META = /[;&|<>`$(){}\\'"\n\r*?[\]~!#]/;
const READ_ONLY_GIT = new Set(["status", "diff", "log", "show", "rev-parse"]);
// git options that write a file or run a configured program.
const GIT_WRITING_OPTION = /^--(?:output|ext-diff|textconv)/;
export const READ_ONLY_SHELL_HINT = "git status/diff/log/show/rev-parse, ls, pwd";

export function gateModeOf(env = process.env) {
  const mode = String(env.MCPBOX_EDIT_GATE ?? "").trim().toLowerCase();
  return GATE_MODES.includes(mode) ? mode : "advisory";
}

// The one exception to the shell note: a single plain command from a short
// list, with no character the shell would interpret. Everything else counts
// as possibly writing; there is no attempt to recognise other read commands.
export function readOnlyShell(command) {
  const text = String(command ?? "").trim();
  if (!text || SHELL_META.test(text)) return false;
  const [cmd, sub, ...rest] = text.split(/\s+/);
  if (cmd === "pwd") return sub === undefined;
  if (cmd === "ls") return true;
  return cmd === "git" && READ_ONLY_GIT.has(sub) && !rest.some((arg) => GIT_WRITING_OPTION.test(arg));
}

function serenaTool(toolName) {
  const name = String(toolName ?? "");
  const cut = name.lastIndexOf("__");
  if (!name.startsWith("mcp__") || cut <= 5 || !/serena/i.test(name.slice(5, cut))) return null;
  return name.slice(cut + 2);
}

// Which gated surface a tool call is on, or null when it is not gated (a read,
// an exempt shell command, any other tool).
export function writeSurface(toolName, toolInput = {}) {
  if (EDIT_TOOLS.has(toolName)) return "edit";
  if (SHELL_TOOLS.has(toolName)) return readOnlyShell(toolInput?.command) ? null : "shell";
  const serena = serenaTool(toolName);
  return serena && !SERENA_READ_ONLY.has(serena) ? "serena" : null;
}

// Why the session has no claim that counts here, from claimState.
export function missingClaimReason({ stale = [] } = {}) {
  const c = stale[0];
  return c ? `claim on task ${c.task_id} no longer counts: ${c.reason}` : "no claim recorded in this session";
}

const CLAIM_FIRST = "Decided work with edits needs a Daruma task and a claim first: daruma_plan_materialize when there is no task yet, then daruma_plan_drain_next (or daruma_claim on an existing task) through this session's MCP tools. Reading, answering and research need none.";

// The gate's answer for one tool call: null (allowed silently), {context}
// (advisory note) or {decision: "deny"|"ask", reason} (strict).
export function editGateDecision({ surface, mode = "advisory", state = {} } = {}) {
  if (!surface || mode === "off" || state.ready?.length) return null;
  const why = missingClaimReason(state);
  if (mode === "strict") {
    if (surface === "edit") {
      return { decision: "deny", reason: `mcpbox strict edit gate: ${why}. ${CLAIM_FIRST} Claims made outside this session (mcporter, another session) are not visible to the gate.` };
    }
    return { decision: "ask", reason: `mcpbox strict gate (${surface}, partial coverage): this call may write files and ${why}. Approve only a read-only call; otherwise claim first.` };
  }
  const what = surface === "edit"
    ? "[mcpbox] Edit gate (advisory)"
    : `[mcpbox] ${surface === "shell" ? "Shell" : "Serena"} gate (advisory, partial coverage: the ${surface === "shell" ? "command" : "tool"} is not classified, this is a reminder, not a security boundary)`;
  const exempt = surface === "shell" ? ` Exempt read-only commands: ${READ_ONLY_SHELL_HINT}.` : "";
  return { context: `${what}: ${why}. ${CLAIM_FIRST}${exempt} Shown once per session.` };
}

// Host wire for Claude Code's PreToolUse.
export function preToolUseOutput(decision) {
  if (!decision) return null;
  if (decision.decision) {
    return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: decision.decision, permissionDecisionReason: decision.reason } };
  }
  return { hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: decision.context } };
}

// Advisory notes already given in this session (one per surface and missing
// claim), so a pre-claim exploration does not repeat the note on every call.
export function adviceKey(surface, state = {}) {
  return `${surface}:${state.stale?.[0]?.task_id ?? "none"}`;
}

export async function adviceGiven(sessionId) {
  const text = await readFile(`${sessionMarker(sessionId)}.advised`, "utf8").catch(() => "");
  return new Set(text.split("\n").filter(Boolean));
}

export async function recordAdvice(sessionId, key) {
  await mkdir(SESSION_MARKERS(), { recursive: true });
  await appendFile(`${sessionMarker(sessionId)}.advised`, `${key}\n`, { mode: 0o600 });
}
