// SessionStart refreshes policy and update notices; task selection is explicit.

import { isCodexSurface, writeHookOutput } from "../../lib/hook-output.mjs";
import { syncPolicyBlocks } from "../../lib/policy.mjs";
import { checkForUpdate, policyBlocks, updateNotice } from "../../lib/update-check.mjs";
import { VERSION } from "../../lib/version.mjs";

// Block text to write: the server's copy, else the baked text (see policyBlocks).
export { policyBlocks };

// Bring the policy blocks already installed around cwd up to the server's
// text (see syncPolicyBlocks). Failures stay silent: a read-only tree must
// never block the session. MCPBOX_NO_POLICY_SYNC=1 opts out. Only the plugin
// surfaces sync: Kimi runs a copy frozen at kimi-init (no CLAUDE_PLUGIN_ROOT,
// no PLUGIN_DATA), whose policy would be stale by construction.
export async function syncPolicy(cwd = process.cwd(), env = process.env) {
  if (env.MCPBOX_NO_POLICY_SYNC) return { paths: [], origin: null };
  if (!env.CLAUDE_PLUGIN_ROOT && !isCodexSurface(env)) return { paths: [], origin: null };
  const blocks = await policyBlocks();
  const paths = [];
  if (env.CLAUDE_PLUGIN_ROOT && !isCodexSurface(env)) {
    paths.push(...await syncPolicyBlocks({ cwd, block: blocks.claude }).catch(() => []));
  }
  if (isCodexSurface(env)) {
    paths.push(...await syncPolicyBlocks({ cwd, file: "AGENTS.md", block: blocks.plain }).catch(() => []));
    try {
      const { retireCodexSkill } = await import("../../lib/codex.mjs");
      const { removed, backups } = await retireCodexSkill({ block: blocks.plain });
      paths.push(...removed.map((dir) => `${dir} (duplicate removed: the plugin ships this skill)`));
      paths.push(...backups.map((file) => `${file} (the differing copy, kept)`));
    } catch { /* skill dir unwritable — AGENTS.md sync still counts */ }
  }
  return { paths, origin: blocks.origin };
}

// Published workspace skills (consolidated kind=skill) as skill files of this
// client. Here and not per prompt: the client lists skills at session start.
export async function syncSkills(cwd = process.cwd(), env = process.env) {
  try {
    const { syncKnowledgeSkills } = await import("../../lib/knowledge-skills.mjs");
    return await syncKnowledgeSkills({ cwd, env });
  } catch {
    return { written: [], removed: [] };
  }
}

export async function main() {
  const kimi = process.argv.includes("--surface=kimi");
  const surface = kimi ? "kimi" : isCodexSurface() ? "codex" : "claude";
  const [update, { paths: synced, origin }, skills] = await Promise.all([
    checkForUpdate({ current: VERSION, packageName: `@mcpbox/mcpbox-${surface}` }),
    syncPolicy(),
    syncSkills(),
  ]);
  const syncNote = synced.length
    ? `[mcpbox] Policy block refreshed to ${origin}: ${synced.join(", ")}\n`
    : "";
  // The user sees what we wrote into their files, not just the model.
  const notices = [
    update?.outdated
      ? updateNotice(update.current, update.latest, kimi ? "kimi-package" : surface)
      : null,
    synced.length ? `mcpbox: policy block refreshed to ${origin} in ${synced.join(", ")}` : null,
    skills.written.length || skills.removed.length
      ? `mcpbox: workspace skills ${[
        skills.written.length ? `written ${skills.written.join(", ")}` : "",
        skills.removed.length ? `removed ${skills.removed.join(", ")}` : "",
      ].filter(Boolean).join("; ")}`
      : null,
  ].filter(Boolean);
  const systemMessage = notices.length ? notices.join("\n") : undefined;

  writeHookOutput("SessionStart", syncNote, { systemMessage });
  process.exit(0);
}
