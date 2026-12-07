// Stop hook: do not let the agent end a session that leaves daruma tasks it
// took in this session (claim, set_status in_progress) open (todo /
// in_progress) without settling them. Agents claimed tasks and simply stopped,
// so the tasks stayed claimed with nobody working on them and nobody knowing
// where they stood. Creating tasks or commenting on them takes nothing.
//
// Only what PostToolUse recorded for this session (successful claims, clears
// and writes) establishes ownership; unknown sessions stay silent. The .stop
// file caps the gate at MAX_STOP_CYCLES reminders per pending set (see
// stopDecision and pendingTasks).

import { readFile, writeFile } from "node:fs/promises";

import { callCloudTool, readCredentials } from "../../lib/cloud-knowledge.mjs";
import { readStdin, sessionMarker } from "../../lib/hook-input.mjs";
import {
  appendRecords, gateCandidates, readRecords, reconcileClaims, sessionIdOf, stopDecision, stopOutput, surfaceOf,
  validClaims,
} from "../../lib/session-gate.mjs";

export { stopDecision };

// Aborted fetch connections can outlive main: hooks/bootstrap.mjs exits once
// the decision is flushed.
export const exitAfterMain = true;

export async function main() {
  let payload = null;
  try {
    payload = JSON.parse(await readStdin());
  } catch {
    return;
  }
  const sessionId = sessionIdOf(payload);
  if (!sessionId) return;
  const claimed = validClaims(await readRecords(sessionId, "claims"));
  const tracked = await readRecords(sessionId, "tracked");
  const ids = gateCandidates({ claimed, tracked });
  if (!ids.length) return;
  const cleared = await readRecords(sessionId, "cleared");
  const creds = await readCredentials();
  if (!creds) return;
  const tasks = await Promise.all(ids.map((id) => callCloudTool(
    "daruma_get", { id }, { creds, timeoutMs: 3000 },
  ).catch(() => null)));
  // Keep the claim projection honest: what the server no longer shows as this
  // claim stops counting for the next prompt and session start.
  await appendRecords(sessionId, "cleared", reconcileClaims(tasks, claimed)).catch(() => {});
  const stateFile = `${sessionMarker(sessionId)}.stop`;
  const cycles = await readFile(stateFile, "utf8").then(JSON.parse).catch(() => ({ count: 0, ids: [] }));
  // Claude/Codex/Kimi say stop_hook_active; Cursor counts loop_count instead.
  const continuing = payload.stop_hook_active === true || Number(payload.loop_count) > 0;
  const decision = stopDecision(tasks, { claimed, tracked, cleared }, cycles, continuing);
  if (decision.block) {
    try {
      await writeFile(stateFile, `${JSON.stringify(decision.state)}\n`, { mode: 0o600 });
    } catch {
      // No record means the next stop could block again forever: do not block.
      return;
    }
  }
  const out = stopOutput(surfaceOf(), decision);
  if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
}
