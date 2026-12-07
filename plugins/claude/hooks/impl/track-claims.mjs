// PostToolUse: record successful claims as a projection of the server claim
// (plan/task/run/claim ids, agent, expiry, workspace, repo/worktree), the
// claims this session ended (release / complete / set_status off
// in_progress), and the tasks this session wrote to (materialize /
// set_status / comment), never tasks merely mentioned or read.
// Same script on every surface; Cursor feeds it afterMCPExecution.
import { readStdin } from "../../lib/hook-input.mjs";
import {
  appendRecords, claimProjection, claimScope, clearedTasks, sessionIdOf, trackedTasks,
} from "../../lib/session-gate.mjs";

export { claimProjection, clearedTasks, trackedTasks };

export function claimedTask(payload) {
  const projection = claimProjection(payload);
  return projection && { task_id: projection.task_id, claim_id: projection.claim_id, agent_id: projection.agent_id };
}

export async function main() {
  let payload;
  try {
    payload = JSON.parse(await readStdin());
  } catch {
    return;
  }
  const sessionId = sessionIdOf(payload);
  if (!sessionId) return;
  // The scope costs a git call: only for a result that is a claim at all.
  const claimed = claimedTask(payload)
    ? claimProjection(payload, await claimScope(payload.cwd ?? payload.workspace_roots?.[0] ?? process.cwd()))
    : null;
  await appendRecords(sessionId, "claims", claimed ? [claimed] : []);
  await appendRecords(sessionId, "cleared", clearedTasks(payload));
  await appendRecords(sessionId, "tracked", trackedTasks(payload));
}
