#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
import {
  codexHomeDir, installCodex, installCodexPolicy, installCodexSkill,
  removeCodex, retireCodexSkill,
} from "../lib/codex.mjs";
import { codexEntries, harnessStatus, installCodexHooks, removeCodexHooks } from "../lib/harness-hooks.mjs";
import { codexPluginHookFiles, pluginFileWarnings } from "../lib/hook-doctor.mjs";
import { MCP_URL, competingPolicyPaths, policyHierarchy, stalePolicyPaths } from "../lib/policy.mjs";
import { checkForUpdate, policyBlocks } from "../lib/update-check.mjs";
import { VERSION } from "../lib/version.mjs";

const usage = "mcpbox-codex init|uninit|policy [--dir DIR]\n" +
  "mcpbox-codex skill|skill-retire\nmcpbox-codex doctor [--dir DIR] [--json]";
const configPath = join(codexHomeDir(), "hooks.json");

async function readJson(path) {
  try { return JSON.parse(await readFile(path, "utf8")); }
  catch (error) {
    if (error.code === "ENOENT" || error instanceof SyntaxError) return null;
    throw error;
  }
}

function printAction({ action, path, reason }) {
  console.log(`${action}  ${path}${reason ? ` (${reason})` : ""}`);
}

async function doctor(projectDir, block) {
  const hierarchy = await policyHierarchy({ projectDir, file: "AGENTS.md" });
  const stale = await stalePolicyPaths(hierarchy.paths, block);
  const server = spawnSync("codex", ["mcp", "get", "mcpbox", "--json"], {
    cwd: projectDir, encoding: "utf8", timeout: 5000,
  });
  let entry;
  if (server.status === 0) {
    try { entry = JSON.parse(server.stdout); } catch { /* Codex did not return a server declaration */ }
  }
  let mcp = entry?.enabled === true && entry.transport?.url?.split("?")[0] === MCP_URL;
  const assets = await harnessStatus();
  const config = await readFile(configPath, "utf8").catch(error => {
    if (error.code !== "ENOENT") throw error;
    return "{}";
  });
  const hooks = JSON.parse(config).hooks ?? {};
  const expected = codexEntries(assets.root);
  const missing = new Set(Object.keys(expected));
  if (!assets.missing.length && !assets.stale.length) {
    for (const [event, group] of Object.entries(expected)) {
      if (hooks[event]?.some(item => item.matcher === group.matcher &&
        item.hooks?.some(hook => isDeepStrictEqual(hook, group.hooks[0])))) missing.delete(event);
    }
  }
  for (const plugin of await codexPluginHookFiles()) {
    const manifest = await readJson(join(plugin.root, ".codex-plugin/plugin.json"));
    if (typeof manifest?.mcpServers === "string") {
      const config = await readJson(join(plugin.root, manifest.mcpServers));
      mcp ||= config?.mcpServers?.mcpbox?.url === MCP_URL;
    }
    const doc = await readJson(plugin.path);
    if (!doc || pluginFileWarnings(doc).length) continue;
    for (const [event, group] of Object.entries(codexEntries("${PLUGIN_ROOT}"))) {
      const command = group.hooks[0].command.replaceAll("\\", "/");
      if (doc.hooks?.[event]?.some(item =>
        (item.matcher === group.matcher || (group.matcher && item.matcher === ".*" + group.matcher)) &&
        item.hooks?.some(hook => hook.type === "command" && hook.command === command))) missing.delete(event);
    }
  }
  const update = await checkForUpdate({ current: VERSION, packageName: "@mcpbox/mcpbox-codex" });
  return {
    ready: hierarchy.present && !hierarchy.duplicate && mcp && !missing.size,
    policy: hierarchy.present, policy_duplicate: hierarchy.duplicate,
    policy_stale: stale.length > 0, policy_stale_paths: stale,
    policy_competing_paths: await competingPolicyPaths({ projectDir, files: ["AGENTS.md"] }),
    mcp, hooks_missing: [...missing], harness: assets, update,
  };
}

async function main([command, ...args]) {
  if (!command || ["-h", "--help"].includes(command)) return console.log(usage);
  if (["-v", "--version"].includes(command)) return console.log(VERSION);
  const options = {};
  if (["init", "uninit", "policy", "doctor"].includes(command)) options.dir = { type: "string" };
  if (["init", "uninit"].includes(command)) options["project-config"] = { type: "boolean" };
  if (command === "init") options.plugin = { type: "boolean" };
  if (command === "uninit") options["keep-shared"] = { type: "boolean" };
  if (command === "doctor") options.json = { type: "boolean" };
  const { values } = parseArgs({ args, options });
  const projectDir = values.dir;
  const mcpConfig = values["project-config"] ? join(projectDir ?? ".", ".codex", "config.toml") : undefined;
  const { plain: block } = await policyBlocks({ fetch: false });
  switch (command) {
    case "init":
      Object.values(await installCodex({ projectDir, block, configPath: mcpConfig, plugin: values.plugin })).forEach(printAction);
      printAction(values.plugin ? await removeCodexHooks({ configPath }) : await installCodexHooks({ configPath }));
      break;
    case "uninit":
      Object.values(await removeCodex({ projectDir, configPath: mcpConfig, keepShared: values["keep-shared"] })).forEach(printAction);
      if (!values["keep-shared"]) printAction(await removeCodexHooks({ configPath }));
      break;
    case "policy":
      printAction(await installCodexPolicy({ projectDir, block }));
      break;
    case "skill":
      printAction(await installCodexSkill({ block }));
      break;
    case "skill-retire": {
      const { removed, backups, kept } = await retireCodexSkill({ block });
      for (const path of removed) printAction({ action: "removed", path });
      for (const path of backups) printAction({ action: "backed up", path });
      for (const path of kept) printAction({ action: "kept", path });
      if (!removed.length && !kept.length) console.log("No skill copies to retire.");
      break;
    }
    case "doctor": {
      const result = await doctor(projectDir, block);
      if (values.json) console.log(JSON.stringify(result));
      else {
        console.log(`MCPBox for Codex: ${result.ready ? "ready" : "needs attention"}`);
        console.log(`AGENTS.md: ${!result.policy ? "missing" : result.policy_duplicate ? "duplicate" : "installed"}`);
        for (const path of result.policy_stale_paths) console.log(`Stale policy: ${path}`);
        for (const path of result.policy_competing_paths) console.log(`Competing policy: ${path}`);
        console.log(`MCP: ${result.mcp ? "configured" : "missing"}`);
        console.log(`Hooks: ${result.hooks_missing.length ? "missing " + result.hooks_missing.join(", ") : "configured"}`);
        if (result.update?.outdated) console.log(`Update available: ${result.update.latest}`);
      }
      if (!result.ready) process.exitCode = 1;
      break;
    }
    default: throw new Error(`Unknown command: ${command}\n${usage}`);
  }
}
main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
