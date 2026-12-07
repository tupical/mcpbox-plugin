// PreToolUse (Claude Code): claim-before-edit gate over the claim projection
// in hook state — see lib/edit-gate.mjs for coverage and modes. No tracker
// call. A broken payload or a state read failure lets the call through in
// advisory mode; strict treats an unreadable state as no claim.
import {
  adviceGiven, adviceKey, editGateDecision, gateModeOf, preToolUseOutput, recordAdvice, writeSurface,
} from "../../lib/edit-gate.mjs";
import { readStdin } from "../../lib/hook-input.mjs";
import { sessionClaimState, sessionIdOf } from "../../lib/session-gate.mjs";

export async function main() {
  const mode = gateModeOf();
  if (mode === "off") return;
  let payload;
  try {
    payload = JSON.parse((await readStdin()) || "{}");
  } catch {
    return;
  }
  const surface = writeSurface(payload.tool_name, payload.tool_input);
  if (!surface) return;
  const sessionId = sessionIdOf(payload);
  const state = await sessionClaimState(sessionId, payload.cwd ?? process.cwd()).catch(() => ({ ready: [], stale: [] }));
  const decision = editGateDecision({ surface, mode, state });
  if (!decision) return;
  if (decision.context && sessionId) {
    const key = adviceKey(surface, state);
    if ((await adviceGiven(sessionId)).has(key)) return;
    await recordAdvice(sessionId, key);
  }
  process.stdout.write(`${JSON.stringify(preToolUseOutput(decision))}\n`);
}
