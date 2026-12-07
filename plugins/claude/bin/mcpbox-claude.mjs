#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { promises as fs } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { installPolicy, removePolicy, policyHierarchy, stalePolicyPaths, competingPolicyPaths, versionedBlock, BLOCK_BODY } from "../lib/policy.mjs";
import { policyBlocks, readPolicyCache } from "../lib/update-check.mjs";
import { VERSION } from "../lib/version.mjs";
import { credentialsPath, login, logout, readCredentials } from "../lib/cloud-knowledge.mjs";
import { formatHookReport, hookReport } from "../lib/hook-doctor.mjs";
import { readMode, writeMode, MODES } from "../lib/mode.mjs";
import { installGitHook, prepareCommitMsg, removeGitHook } from "../lib/git-trailer.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf8"));

const HELP = `mcpbox-claude v${pkg.version} — MCPBox for Claude Code

Usage:
  mcpbox-claude init [--dir DIR]       Install the managed CLAUDE.md policy.
  mcpbox-claude uninit [--dir DIR]     Remove the managed CLAUDE.md policy.
  mcpbox-claude doctor [--dir DIR] [--json]
  mcpbox-claude export-marketplace [--dir DIR]
  mcpbox-claude mode [off|lite|full|--show]
  mcpbox-claude --version | --help
`;

function parseDirFlag(rest) {
  let projectDir;
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === "--dir") {
      const v = rest[++i];
      if (!v || v.startsWith("--")) throw new Error("--dir requires a directory");
      projectDir = v;
    } else {
      throw new Error(`Unknown flag: ${rest[i]}`);
    }
  }
  return { projectDir };
}

const VERB = {
  installed: "Created",
  inherited: "Using ancestor policy:",
  updated: "Refreshed mcpbox block in",
  appended: "Appended mcpbox block to",
  unchanged: "Already current:",
  "removed-block": "Removed mcpbox block from",
  "removed-file": "Removed",
  missing: "No mcpbox block found at",
  malformed: "Left alone (broken or repeated mcpbox markers — fix by hand):",
  linked: "Left alone (symlink/hardlink — edit the real file by hand):",
};

async function cmdInit(rest) {
  const { projectDir } = parseDirFlag(rest);
  const r = await installPolicy({ projectDir, block: (await installBlocks()).claude });
  process.stdout.write(`✓ ${VERB[r.action] ?? r.action} ${r.path}\n`);
  process.stdout.write("Open Claude Code in this directory to pick it up.\n");
}

async function cmdUninit(rest) {
  const { projectDir } = parseDirFlag(rest);
  const r = await removePolicy({ projectDir });
  process.stdout.write(`✓ ${VERB[r.action] ?? r.action} ${r.path}\n`);
}

// What an install writes: the server's text this machine last fetched, else
// the baked one — the text the next session start would sync to anyway.
const installBlocks = () => policyBlocks({ fetch: false });

function mcpServerPresent() {
  // `claude mcp list` prints one server per line as "name: url ...".
  const r = spawnSync("claude", ["mcp", "list"], { encoding: "utf8" });
  if (r.error || r.status !== 0) return null; // claude CLI missing / errored
  return /(^|\n)\s*mcpbox\b/.test(r.stdout);
}

async function cmdDoctor(rest) {
  const json = rest.includes("--json");
  const flags = rest.filter((a) => a !== "--json");
  const { projectDir } = parseDirFlag(flags);

  const hierarchy = await policyHierarchy({ projectDir });
  const policy = hierarchy.present;
  const mcp = mcpServerPresent();
  const ready = policy && !hierarchy.duplicate && mcp === true;
  // Which server text this machine holds and when it last asked; blocks are
  // compared with that copy, the baked text only when none was ever fetched.
  const cache = await readPolicyCache("claude");
  const claudeBlock = typeof cache.body === "string" ? versionedBlock(cache.body) : BLOCK_BODY;
  const iso = (t) => Number.isFinite(t) ? new Date(t).toISOString() : null;
  const policyServer = { claude: cache.etag ? {
    etag: cache.etag, fetched_at: iso(cache.fetchedAt), checked_at: iso(cache.checkedAt), failed_at: iso(cache.failedAt),
  } : null };
  // Stale is a warning, not NOT READY: the next SessionStart refreshes it.
  const stale = await stalePolicyPaths(hierarchy.paths, claudeBlock);
  // Also a warning: two policies in one file, one of them from the daruma CLI.
  const competing = await competingPolicyPaths({ projectDir, files: ["CLAUDE.md"] });
  // Not required: without it hooks hint at the knowledge instead of loading it.
  const paired = (await readCredentials()) !== null;
  // Diagnosis only, not part of READY: a broken hook does not unwire the
  // server or the policy, and the section names its own fix.
  const hooks = await hookReport({ claudeOnly: true, cwd: resolve(projectDir ?? process.cwd()) });

  if (json) {
    process.stdout.write(JSON.stringify({
      ready, policy, mcp,
      policy_paths: hierarchy.paths,
      policy_duplicate: hierarchy.duplicate,
      policy_stale: stale.length > 0,
      policy_stale_paths: stale,
      policy_competing_paths: competing,
      knowledge_paired: paired,
      policy_server: policyServer,
      hooks,
    }) + "\n");
  } else {
    const mark = (v) => (v === true ? "✓" : v === false ? "✗" : "?");
    process.stdout.write(
      `mcpbox MCP server: ${mark(mcp)}${mcp === null ? " (claude CLI not found)" : ""}\n` +
        `CLAUDE.md policy:  ${mark(policy)}${hierarchy.duplicate ? " (duplicate managed blocks)" : ""}\n` +
        hierarchy.paths.map((p) => `  ${p}${stale.includes(p) ? " (stale — the next session start of this plugin version refreshes it)" : ""}\n`).join("") +
        Object.entries(policyServer).map(([surface, meta]) => meta
          ? `  server text (${surface}): ETag ${meta.etag}, fetched ${meta.fetched_at ?? "?"}, checked ${meta.checked_at ?? "?"}${meta.failed_at ? `, last failure ${meta.failed_at}` : ""}\n`
          : `  server text (${surface}): not fetched yet — blocks carry plugin ${VERSION} text\n`).join("") +
        competing.map((p) => `  ! ${p} also holds a daruma CLI policy block — keep one\n`).join("") +
        `Project knowledge: ${paired ? "✓ paired" : "hint only — run: npx -y @mcpbox/mcpbox-claude login"}\n` +
        formatHookReport(hooks) +
        `${ready ? "READY" : "NOT READY — run: npx @mcpbox/mcpbox setup"}\n`
    );
  }
  // A pipe is asynchronous on macOS: exiting right after the write cuts the
  // report at the first 8 KiB. Same flush as hooks/bootstrap.mjs.
  process.stdout.write("", () => process.exit(ready ? 0 : 1));
}

// The marketplace repo is private, so `claude plugin marketplace add
// tupical/mcpbox.ru` only resolves for users with access to it. This package is
// public and carries .claude-plugin/marketplace.json, so it can be the
// marketplace itself — but Claude Code reads a directory marketplace in place
// rather than copying it, and npx unpacks us into a disposable cache. Mirror
// the package to a stable path first.
async function cmdExportMarketplace(rest) {
  const { projectDir } = parseDirFlag(rest);
  const source = resolve(__dirname, "..");
  const target = resolve(projectDir ?? join(homedir(), ".agents", "mcpbox", "marketplace"));
  if (existsSync(target) && !existsSync(join(target, ".claude-plugin", "marketplace.json"))) {
    throw new Error(`${target} exists and is not an mcpbox marketplace — refusing to overwrite it`);
  }
  await fs.rm(target, { recursive: true, force: true });
  await fs.mkdir(dirname(target), { recursive: true });
  await fs.cp(source, target, { recursive: true });
  process.stdout.write(`${target}\n`);
}

async function cmdMode(rest) {
  const [arg] = rest;
  if (!arg || arg === "--show") {
    process.stdout.write(`mcpbox prompt-hint mode: ${readMode()} (${MODES.join(" | ")})\n`);
    return;
  }
  const m = await writeMode(arg); // throws on invalid → caught by main().catch
  process.stdout.write(`✓ mcpbox prompt-hint mode: ${m}\n`);
}

async function cmdLogin(rest) {
  const i = rest.indexOf("--base-url");
  const baseUrl = i !== -1 ? rest[i + 1] : undefined;
  if (i !== -1 && (!baseUrl || baseUrl.startsWith("--"))) throw new Error("--base-url needs a value");
  const creds = await login(baseUrl ? { baseUrl } : {});
  process.stdout.write(`✓ Paired with workspace ${creds.workspace_id}; token in ${credentialsPath()}\n`);
}

async function cmdLogout() {
  await logout();
  process.stdout.write(
    `✓ Removed ${credentialsPath()}\n` +
      "The token itself stays valid until revoked in the workspace settings (Tokens).\n",
  );
}

async function cmdGitHook(rest) {
  const [action = "install", ...flags] = rest;
  const dir = parseDirFlag(flags).projectDir ?? process.cwd();
  if (action === "install") {
    const r = await installGitHook(dir);
    process.stdout.write(r.installed ? `installed ${r.path}\n` : `skipped ${r.path}: ${r.reason}\n`);
    if (!r.installed) process.exitCode = 1;
  } else if (action === "uninstall") {
    const r = await removeGitHook(dir);
    process.stdout.write(r.removed ? `removed ${r.path}\n` : `nothing to remove at ${r.path}\n`);
  } else {
    throw new Error(`git-hook: unknown action ${action} (install|uninstall)`);
  }
}

function warnDeprecated(cmd, replacement) {
  process.stderr.write(`mcpbox-claude ${cmd} is deprecated; use ${replacement}.\n`);
}

// npx.cmd expands its arguments a second time when it starts Node.
function quoteBatchArg(arg) {
  if (/[\r\n]/.test(arg)) throw new Error("npx.cmd cannot forward multiline arguments");
  const quoted = '"' + arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1') + '"';
  return quoted.replace(/[ !%^&()<>|"]/g, "^$&").replace(/[ !%^&()<>|"]/g, "^$&");
}

function delegateAgent(cmd, args) {
  const split = cmd.indexOf("-");
  const bin = `mcpbox-${cmd.slice(0, split)}`;
  const action = cmd.slice(split + 1);
  warnDeprecated(cmd, `@mcpbox/${bin} ${action}`);
  const argv = ["--yes", `--package=@mcpbox/${bin}@latest`, "--", bin, action, ...args];
  const options = { stdio: "inherit" };
  let child;
  if (process.platform === "win32") {
    const npxCliJs = join(dirname(process.execPath), "node_modules", "npm", "bin", "npx-cli.js");
    if (existsSync(npxCliJs)) {
      child = spawnSync(process.execPath, [npxCliJs, ...argv], options);
    } else {
      child = spawnSync(process.env.ComSpec || "cmd.exe", ["/d", "/v:off", "/s", "/c",
        `npx.cmd ${argv.map(quoteBatchArg).join(" ")}`], { ...options, windowsVerbatimArguments: true });
    }
  } else {
    child = spawnSync("npx", argv, options);
  }
  if (child.error) throw child.error;
  process.exitCode = child.status ?? 1;
}

async function main(argv) {
  const [, , cmd, ...rest] = argv;
  switch (cmd) {
    case undefined:
    case "--help":
    case "-h":
    case "help":
      process.stdout.write(HELP);
      return;
    case "--version":
    case "-v":
      process.stdout.write(pkg.version + "\n");
      return;
    case "init":
      return cmdInit(rest);
    case "uninit":
      return cmdUninit(rest);
    case "codex-init":
    case "codex-uninit":
    case "cursor-init":
    case "cursor-uninit":
    case "kimi-init":
    case "kimi-uninit":
    case "opencode-init":
    case "opencode-uninit":
    case "codex-policy":
    case "codex-skill":
    case "codex-skill-retire":
    case "cursor-policy":
      return delegateAgent(cmd, rest);
    case "mode":
      return cmdMode(rest);
    case "login":
      warnDeprecated(cmd, "@mcpbox/mcpbox login");
      return cmdLogin(rest);
    case "logout":
      warnDeprecated(cmd, "@mcpbox/mcpbox logout");
      return cmdLogout();
    case "git-hook":
      warnDeprecated(cmd, "@mcpbox/mcpbox git-hook");
      return cmdGitHook(rest);
    case "doctor":
      return cmdDoctor(rest);
    case "prepare-commit-msg":
      // The git hook shim's fallback when the plugin path moved; never fails a commit.
      await prepareCommitMsg({ messageFile: rest[0] }).catch(() => {});
      return;
    case "export-marketplace":
      return cmdExportMarketplace(rest);
    default:
      process.stderr.write(`Unknown command: ${cmd}\n\n${HELP}`);
      process.exit(2);
  }
}

main(process.argv).catch((err) => {
  process.stderr.write(`mcpbox-claude: ${err.stack ?? err.message ?? err}\n`);
  process.exit(1);
});
