// `mcpbox-claude doctor` hooks section: why a hook "exited with code 1".
//
// Codex shows only "hook exited with code N" and drops the hook's stderr, so
// the reason has to be reproduced outside it. For every mcpbox entry in the
// user-level hooks files this runs the command the way the host does —
// Windows `%COMSPEC% /C "<command>"`, Unix `$SHELL -lc <command>`, the event
// JSON on stdin — and prints the exit code with the head of stderr/stdout.
// It also finds `${VAR}`s nobody expands there (plugin variables exist only
// for hooks a plugin ships), which node the hooks' shell resolves, and
// whether the harness copy is complete. Diagnosis only: nothing is rewritten.
// The hooks run in a sandbox — a throwaway home, Codex/Claude config dirs,
// plugin data and cwd, with policy/skill sync and update checks switched off —
// so a SessionStart under the doctor cannot refresh the user's AGENTS.md or
// skills; the policy and skill files are compared before and after anyway.
// The sandbox starts inside the hook's node (a --require preload): the shell
// keeps the real environment and cwd, so `${HOME}`/`%USERPROFILE%` or a
// relative path in a command still resolve to the files the host would run.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, promises as fs } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";



const PLUGIN_VARS = new Set(["PLUGIN_ROOT", "CLAUDE_PLUGIN_ROOT", "PLUGIN_DATA", "CLAUDE_PLUGIN_DATA"]);
const OUR_SCRIPT = /hooks[\\/](session-start|session-gate|stop|track-claims|user-prompt-submit|edit-gate|acceptance-guard)\.mjs\b/;
const MIN_NODE = 20; // package.json engines
const ODD_NODE = /openserver|ospanel|[\\/]\.?nvm[\\/]|volta/i;
const MAX_TIMEOUT_SEC = 60;
const STDERR_LINES = 20;
const STDOUT_LINES = 5;
// After the shell exits, how long its leftovers may hold our pipes.
const PIPE_GRACE_MS = 300;
export const DOCTOR_SESSION = "mcpbox-doctor";

const FIX = {
  codex: "remove the ✗ entries above and run: npx -y @mcpbox/mcpbox-claude codex-init",
  cursor: "remove the ✗ entries above and run: npx -y @mcpbox/mcpbox-claude cursor-init",
  claude: "remove the ✗ entries above — the mcpbox plugin runs its hooks itself",
  "codex-plugin": "the Codex plugin ships these hooks; update it: codex plugin marketplace upgrade mcpbox, then restart Codex",
};

export function hookFiles({ homeDir, env = process.env } = {}) {
  const home = resolve(homeDir ?? homedir());
  return [
    { surface: "codex", path: join(env.CODEX_HOME ? resolve(env.CODEX_HOME) : join(home, ".codex"), "hooks.json") },
    { surface: "cursor", path: join(home, ".cursor", "hooks.json") },
    { surface: "claude", path: join(home, ".claude", "settings.json") },
  ];
}

const codexHome = (home, env) => (env.CODEX_HOME ? resolve(env.CODEX_HOME) : join(home, ".codex"));

// `[plugins."<name>@<marketplace>"]` tables with `enabled = true` in Codex's
// config.toml — just enough TOML for the install `codex plugin add` writes.
export function enabledCodexPlugins(toml) {
  const out = [];
  let current = null;
  for (const line of String(toml ?? "").split(/\r?\n/)) {
    const table = line.match(/^\s*\[\s*plugins\.(?:"([^"]+)"|([\w.-]+@[\w.-]+))\s*\]\s*$/);
    if (table) {
      current = table[1] ?? table[2];
      continue;
    }
    if (/^\s*\[/.test(line)) {
      current = null;
      continue;
    }
    if (current && /^\s*enabled\s*=\s*true\b/.test(line) && current.includes("@")) out.push(current);
  }
  return [...new Set(out)];
}

const versionKey = (v) => v.split(/[.-]/).map((p) => (/^\d+$/.test(p) ? p.padStart(8, "0") : p)).join(".");

// Codex runs the hooks/hooks.json of every enabled plugin (no `hooks` key in
// .codex-plugin/plugin.json needed — seen in `codex app-server` hooks/list,
// 0.165.0) from its cache copy $CODEX_HOME/plugins/cache/<mkt>/<name>/<ver>,
// with ${PLUGIN_ROOT}/${CLAUDE_PLUGIN_ROOT} replaced by that root and
// PLUGIN_DATA = $CODEX_HOME/plugins/data/<name>-<mkt>.
export async function codexPluginHookFiles({ homeDir, env = process.env } = {}) {
  const base = codexHome(resolve(homeDir ?? homedir()), env);
  let toml;
  try {
    toml = await fs.readFile(join(base, "config.toml"), "utf8");
  } catch {
    return [];
  }
  const out = [];
  for (const id of enabledCodexPlugins(toml)) {
    const [name, marketplace] = id.split("@");
    const dir = join(base, "plugins", "cache", marketplace, name);
    const versions = await fs.readdir(dir).catch(() => []);
    const version = versions.sort((a, b) => versionKey(a).localeCompare(versionKey(b))).pop();
    // Another plugin's hooks are not ours to run, whatever its scripts are called.
    if (!version || !(await isMcpboxPlugin(join(dir, version)))) continue;
    out.push({
      surface: "codex-plugin",
      plugin: id,
      root: join(dir, version),
      data: join(base, "plugins", "data", `${name}-${marketplace}`),
      path: join(dir, version, "hooks", "hooks.json"),
    });
  }
  return out;
}

// The mcpbox plugin by its own manifest — not by the id, the marketplace or a
// script name another plugin may share.
export async function isMcpboxPlugin(root) {
  try {
    return JSON.parse(await fs.readFile(join(root, ".codex-plugin", "plugin.json"), "utf8"))?.name === "mcpbox";
  } catch {
    return false;
  }
}

// Codex 0.141.0 parses a plugin hooks.json strictly: any top-level key but
// `hooks` ("unknown field `description`") drops the whole file with only a
// warning, so none of these hooks runs there; 0.165.0 accepts it.
export function pluginFileWarnings(doc) {
  const extra = Object.keys(doc ?? {}).filter((k) => k !== "hooks");
  return extra.length
    ? [`top-level ${extra.map((k) => `"${k}"`).join(", ")} besides "hooks": Codex 0.141 rejects this file (unknown field) and runs none of these hooks — 0.165 runs them; update Codex`]
    : [];
}

export const expandPluginVars = (command, { root, data }) => command
  .replace(/\$\{(?:CLAUDE_)?PLUGIN_ROOT\}/g, root)
  .replace(/\$\{(?:CLAUDE_)?PLUGIN_DATA\}/g, data);

// Claude/Codex groups {matcher?, hooks: [{type, command, timeout}]}; Cursor
// flat entries {command, timeout?} per camelCase event.
export function hookCommands(doc) {
  const hooks = doc?.hooks;
  if (!hooks || typeof hooks !== "object" || Array.isArray(hooks)) return [];
  const out = [];
  for (const [event, list] of Object.entries(hooks)) {
    if (!Array.isArray(list)) continue;
    for (const group of list) {
      for (const h of Array.isArray(group?.hooks) ? group.hooks : [group]) {
        if (typeof h?.command !== "string") continue;
        out.push({ event, command: h.command, timeout: Number.isFinite(h.timeout) ? h.timeout : null });
      }
    }
  }
  return out;
}

// Ours: the harness copy, or one of our script names under a plugin root or
// an mcpbox path. A bare `hooks/session-start.mjs` is a common name (other
// Claude add-ons ship one too) and is not enough.
const OUR_ROOT = /mcpbox|\$\{(?:CLAUDE_)?PLUGIN_ROOT\}/i;
export const isMcpboxCommand = (command, root) => command.includes(root) || (OUR_SCRIPT.test(command) && OUR_ROOT.test(command));

// `${VAR}`s the host leaves as they are or turns into an empty string.
export function unexpandedVars(command, { surface, platform = process.platform, env = process.env } = {}) {
  const names = [...new Set([...command.matchAll(/\$\{(\w+)\}/g)].map((m) => m[1]))];
  return names.flatMap((name) => {
    if (PLUGIN_VARS.has(name)) {
      return [{ name, reason: `\${${name}} is set only for hooks a plugin ships; nothing expands it in this file, so node gets a broken path and exits 1` }];
    }
    if (surface === "claude") return [];
    if (platform === "win32") return [{ name, reason: `cmd.exe does not expand \${${name}} (only %${name}%)` }];
    if (env[name] === undefined) return [{ name, reason: `\${${name}} is not set — the shell expands it to an empty string` }];
    return [];
  });
}

export function hostSpawnArgs(command, { surface, platform = process.platform, env = process.env } = {}) {
  // Claude Code runs hooks through bash (Git Bash on Windows), not cmd.exe.
  if (surface === "claude") return { file: platform === "win32" ? "bash" : env.SHELL || "/bin/sh", args: ["-c", command], options: {} };
  if (platform === "win32") {
    // Codex: `%COMSPEC% /C "<command>"` as one raw argument; cmd strips the outer quotes.
    return { file: env.COMSPEC ?? "cmd.exe", args: ["/C", `"${command}"`], options: { windowsVerbatimArguments: true } };
  }
  return { file: env.SHELL || "/bin/sh", args: ["-lc", command], options: {} };
}

const head = (text, n) => text.split(/\r?\n/).filter((l) => l.trim()).slice(0, n);

// Kill the shell and everything it started: a node grandchild keeps our
// pipes open after the shell dies, and `close` would wait for it.
function killTree(child, platform, env) {
  if (!child.pid) return;
  if (platform === "win32") {
    const taskkill = join(env.SystemRoot ?? env.SYSTEMROOT ?? "C:\\Windows", "System32", "taskkill.exe");
    try {
      spawn(taskkill, ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).on("error", () => {});
    } catch { /* gone already */ }
    return;
  }
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    try { child.kill("SIGKILL"); } catch { /* gone already */ }
  }
}

export function runLikeHost(command, {
  event, surface, cwd = process.cwd(), timeoutSec, env = process.env, platform = process.platform, input,
} = {}) {
  const { file, args, options } = hostSpawnArgs(command, { surface, platform, env });
  const limit = Math.min(timeoutSec ?? MAX_TIMEOUT_SEC, MAX_TIMEOUT_SEC);
  return new Promise((done) => {
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;
    let grace = null;
    let child = null;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(grace);
      if (child) {
        // Whatever is left of the tree (a grandchild holding the pipes) goes
        // too: the whole group on Unix, the live process tree on Windows.
        const running = child.exitCode === null && child.signalCode === null;
        if (running || platform !== "win32") killTree(child, platform, env);
        child.stdout?.destroy();
        child.stderr?.destroy();
      }
      done({ command, event, stdout, stderr, timed_out: timedOut, ...result });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child, platform, env);
      // Bounded: report even if a leftover still holds the pipes.
      grace = setTimeout(() => finish({ code: child.exitCode, signal: child.signalCode ?? "SIGKILL" }), PIPE_GRACE_MS);
    }, limit * 1000);
    try {
      // Own process group on Unix, so the timeout can kill the whole tree.
      child = spawn(file, args, { ...options, cwd, env, stdio: ["pipe", "pipe", "pipe"], detached: platform !== "win32", windowsHide: true });
    } catch (err) {
      finish({ code: null, signal: null, error: err.message });
      return;
    }
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", (err) => finish({ code: null, signal: null, error: err.message }));
    child.on("exit", (code, signal) => {
      if (timedOut) return;
      grace = setTimeout(() => finish({ code, signal }), PIPE_GRACE_MS);
    });
    child.on("close", (code, signal) => finish({ code, signal }));
    child.stdin.on("error", () => {});
    child.stdin.end(input ?? JSON.stringify({ hook_event_name: event, session_id: DOCTOR_SESSION, cwd }));
  });
}

// The node the hooks get: resolved by the hooks' own shell, not this terminal.
export async function hostNode({ platform = process.platform, env = process.env, cwd } = {}) {
  const r = await runLikeHost(
    'node -e "console.log(process.versions.node);console.log(process.execPath)"',
    { event: "doctor", cwd, timeoutSec: 15, env, platform, input: "" },
  );
  const lines = head(r.stdout, Infinity);
  if (r.code !== 0 || lines.length < 2) {
    return { found: false, error: r.error ?? (head(r.stderr, 3).join(" | ") || `exit ${r.code}`), warnings: [] };
  }
  const [version, execPath] = lines.slice(-2).map((l) => l.trim());
  const warnings = [];
  if (Number(version.split(".")[0]) < MIN_NODE) {
    warnings.push(`Node ${version} is older than ${MIN_NODE} (package engines) — the hooks fail to load`);
  }
  if (ODD_NODE.test(execPath)) {
    warnings.push(`node comes from ${execPath} — a panel or version manager on the hooks' PATH may swap it`);
  }
  return { found: true, version, exec_path: execPath, warnings };
}

async function readJson(path) {
  try {
    return { doc: JSON.parse(await fs.readFile(path, "utf8")) };
  } catch (err) {
    if (err.code === "ENOENT") return null;
    return { error: err.message };
  }
}

// Everything a hook may write goes to a throwaway dir: home, Codex/Claude
// config dirs, plugin data and cwd; the opt-outs switch off policy/skill sync
// and the update check on top. Credentials live under the home, so the hooks
// reach no tracker either. Home, config dirs and cwd are swapped by a
// preload in the hook's node, after the shell has expanded the command and
// node has resolved its script with the real ones (a login shell reads the
// real profile too, so PATH and node stay the host's).
const SANDBOX_OFF = {
  MCPBOX_NO_POLICY_SYNC: "1", MCPBOX_NO_KNOWLEDGE_SKILLS: "1", MCPBOX_NO_UPDATE_CHECK: "1", MCPBOX_NO_POLICY_FETCH: "1",
};
const PRELOAD = "sandbox-home.cjs";

// NODE_OPTIONS takes a double-quoted path; forward slashes work on Windows too.
export const preloadOption = (file, existing) => [`--require "${file.replace(/\\/g, "/").replace(/"/g, '\\"')}"`, existing?.trim()]
  .filter(Boolean).join(" ");

const POLICY_CARRIERS = ["CLAUDE.md", "AGENTS.md", join(".cursor", "rules", "mcpbox-policy.mdc")];
const ancestors = (dir) => {
  const out = [];
  for (let d = resolve(dir); ; d = dirname(d)) {
    out.push(d);
    if (dirname(d) === d) return out;
  }
};
const carriersUp = (dir) => ancestors(dir).flatMap((d) => POLICY_CARRIERS.map((f) => join(d, f)));

// A temp root with no policy file above it: TMPDIR may sit inside the home
// (next to ~/CLAUDE.md), where a policy walk from the sandbox would land.
export function sandboxBase({ platform = process.platform } = {}) {
  const candidates = [tmpdir(), ...(platform === "win32" ? [] : ["/tmp", "/var/tmp", "/dev/shm"])];
  return candidates.find((d) => existsSync(d) && !carriersUp(d).some((f) => existsSync(f))) ?? tmpdir();
}

export async function hookSandbox({ env = process.env, platform = process.platform } = {}) {
  const dir = await fs.mkdtemp(join(sandboxBase({ platform }), "mcpbox-doctor-"));
  const home = join(dir, "home");
  const cwd = join(dir, "cwd");
  await Promise.all([fs.mkdir(home, { recursive: true }), fs.mkdir(cwd, { recursive: true })]);
  // os.homedir() reads HOME (USERPROFILE on Windows) on every call, so the
  // swap holds for the hook script and whatever it spawns.
  const swap = { HOME: home, USERPROFILE: home, CODEX_HOME: join(home, ".codex"), CLAUDE_CONFIG_DIR: join(home, ".claude") };
  const preload = join(dir, PRELOAD);
  await fs.writeFile(preload, `Object.assign(process.env, ${JSON.stringify(swap)});\nprocess.chdir(${JSON.stringify(cwd)});\n`);
  const base = { ...env, ...SANDBOX_OFF, NODE_OPTIONS: preloadOption(preload, env.NODE_OPTIONS) };
  for (const key of ["PLUGIN_ROOT", "PLUGIN_DATA", "CLAUDE_PLUGIN_ROOT", "CLAUDE_PLUGIN_DATA"]) delete base[key];
  return {
    dir, cwd, home,
    // Plugin hooks get the variables Codex sets for them; data stays here too.
    env: (plugin) => (plugin
      ? { ...base, PLUGIN_ROOT: plugin.root, CLAUDE_PLUGIN_ROOT: plugin.root, PLUGIN_DATA: join(dir, "plugin-data"), CLAUDE_PLUGIN_DATA: join(dir, "plugin-data") }
      : base),
    data: join(dir, "plugin-data"),
    dispose: () => fs.rm(dir, { recursive: true, force: true }).catch(() => {}),
  };
}

// The files a SessionStart refreshes: policy carriers from the project up to
// the root and the user-level skill dirs. Hash per file, to prove the doctor
// left them as they were.
export async function guardedFiles({ projectDir, homeDir, env = process.env, also = [] } = {}) {
  const home = resolve(homeDir ?? homedir());
  const files = [...new Set([projectDir ?? process.cwd(), ...also].flatMap(carriersUp))];
  const dirs = [
    join(env.CLAUDE_CONFIG_DIR?.trim() || join(home, ".claude"), "skills"),
    join(codexHome(home, env), "skills"),
    join(home, ".agents", "skills"),
  ];
  return { files, dirs };
}

async function hashFile(path) {
  try {
    return createHash("sha256").update(await fs.readFile(path)).digest("hex");
  } catch {
    return null;
  }
}

async function listTree(dir, depth = 3) {
  const out = [];
  const walk = async (d, level) => {
    let entries;
    try {
      entries = await fs.readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = join(d, e.name);
      if (e.isDirectory()) {
        out.push(p + "/");
        if (level < depth) await walk(p, level + 1);
      } else {
        out.push(p);
      }
    }
  };
  await walk(dir, 1);
  return out;
}

export async function snapshotFiles({ files, dirs }) {
  const snap = new Map();
  for (const f of files) snap.set(f, await hashFile(f));
  for (const d of dirs) {
    for (const p of await listTree(d)) snap.set(p, p.endsWith("/") ? "dir" : await hashFile(p));
  }
  return snap;
}

export function changedFiles(before, after) {
  const keys = new Set([...before.keys(), ...after.keys()]);
  return [...keys].filter((k) => (before.get(k) ?? null) !== (after.get(k) ?? null)).sort();
}

export async function hookReport({
  claudeOnly = false, homeDir, env = process.env, platform = process.platform, cwd = process.cwd(),
} = {}) {
  const harnessTools = claudeOnly ? null : await import("./harness-hooks.mjs");
  const root = join(resolve(homeDir ?? homedir()), ".agents", "mcpbox", "harness");
  const sandbox = await hookSandbox({ env, platform });
  const files = [];
  let guard;
  let before;
  try {
    guard = await guardedFiles({ projectDir: cwd, homeDir, env, also: [dirname(sandbox.dir)] });
    before = await snapshotFiles(guard);
    const sources = [
      ...hookFiles({ homeDir, env }).filter(f => !claudeOnly || f.surface === "claude").map((f) => ({ ...f, plugin: null })),
      ...(claudeOnly ? [] : await codexPluginHookFiles({ homeDir, env })),
    ];
    for (const source of sources) {
      const { surface, path } = source;
      const read = await readJson(path);
      if (!read) continue;
      if (read.error) {
        files.push({ surface, path, error: read.error, entries: [] });
        continue;
      }
      const pluginVars = source.plugin ? { root: source.root, data: sandbox.data } : null;
      const entries = [];
      for (const h of hookCommands(read.doc)) {
        const command = pluginVars ? expandPluginVars(h.command, pluginVars) : h.command;
        // The mcpbox plugin's file is ours whole (codexPluginHookFiles checked
        // its manifest); user files mix in other tools' hooks.
        if (!source.plugin && !isMcpboxCommand(command, root)) continue;
        const vars = unexpandedVars(command, { surface: surface === "codex-plugin" ? "codex" : surface, platform, env });
        const run = await runLikeHost(command, {
          event: h.event,
          surface: surface === "codex-plugin" ? "codex" : surface,
          cwd,
          // The event names the sandbox as the session's cwd, like the preload.
          input: JSON.stringify({ hook_event_name: h.event, session_id: DOCTOR_SESSION, cwd: sandbox.cwd }),
          timeoutSec: h.timeout,
          env: sandbox.env(pluginVars && source),
          platform,
        });
        entries.push({
          event: h.event,
          command,
          unexpanded: vars,
          exit_code: run.code,
          signal: run.signal ?? null,
          timed_out: run.timed_out,
          spawn_error: run.error ?? null,
          reported_failure: reportedFailure(run.stderr),
          stderr_head: head(run.stderr, STDERR_LINES),
          stdout_head: head(run.stdout, STDOUT_LINES),
        });
      }
      if (entries.length) {
        files.push({
          surface, path, ...(source.plugin ? { plugin: source.plugin, warnings: pluginFileWarnings(read.doc) } : {}), fix: FIX[surface], entries,
        });
      }
    }
  } finally {
    await sandbox.dispose();
  }
  const touched = changedFiles(before, await snapshotFiles(guard));
  const usesHarness = files.some((f) => f.entries.some((e) => e.command.includes(root)));
  const harness = usesHarness && harnessTools ? await harnessTools.harnessStatus({ homeDir }) : null;
  const importGaps = harnessTools ? await harnessTools.harnessImportGaps() : [];
  const node = await hostNode({ platform, env, cwd });
  const failing = files.reduce((n, f) => n + (f.error ? 1 : 0) + f.entries.filter(entryFails).length, 0);
  const ok = failing === 0 && importGaps.length === 0 && !(harness && harness.missing.length) && touched.length === 0;
  return { ok, failing, files, harness, import_gaps: importGaps, node, touched };
}

// hooks/bootstrap.mjs turns a hook failure into exit 0 plus this line on
// stderr (the host shows its JSON copy); exit 0 alone is not "ran clean".
const FAILURE_LINE = /^\[mcpbox\] hook \S+ failed: /;
export const reportedFailure = (stderr) => String(stderr ?? "").split(/\r?\n/).find((l) => FAILURE_LINE.test(l)) ?? null;

const entryFails = (e) => e.exit_code !== 0 || e.unexpanded.length > 0 || Boolean(e.reported_failure);

export function formatHookReport(report) {
  const lines = [];
  const total = report.files.reduce((n, f) => n + f.entries.length, 0);
  const bad = report.files.reduce((n, f) => n + f.entries.filter(entryFails).length, 0);
  lines.push(`Hooks:             ${report.ok ? "✓" : "✗"} ${total ? `${total - bad} of ${total} mcpbox hooks ran clean` : "no configured mcpbox hooks found"}`);
  for (const f of report.files) {
    if (f.error) {
      lines.push(`  ✗ ${f.path}: ${f.error}`);
      continue;
    }
    lines.push(`  ${f.path} (${f.plugin ? `codex plugin ${f.plugin}` : f.surface}):`);
    for (const w of f.warnings ?? []) lines.push(`    ! ${w}`);
    for (const e of f.entries) {
      const status = e.spawn_error ? `could not start: ${e.spawn_error}`
        : e.timed_out ? "timed out" : e.signal ? `killed by ${e.signal}`
          : e.reported_failure ? `exit ${e.exit_code}, the hook reported a failure` : `exit ${e.exit_code}`;
      lines.push(`    ${entryFails(e) ? "✗" : "✓"} ${e.event}: ${status}`);
      lines.push(`      $ ${e.command}`);
      for (const v of e.unexpanded) lines.push(`      ! ${v.reason}`);
      for (const l of e.stderr_head) lines.push(`      stderr: ${l}`);
      if (entryFails(e)) for (const l of e.stdout_head) lines.push(`      stdout: ${l}`);
    }
    if (f.entries.some(entryFails)) lines.push(`    fix: ${f.fix}`);
  }
  if (report.harness) {
    for (const p of report.harness.missing) lines.push(`  ✗ harness file missing: ${p} — run: npx -y @mcpbox/mcpbox-claude codex-init`);
    for (const p of report.harness.stale) lines.push(`  ! harness file differs from this package: ${p} — run: npx -y @mcpbox/mcpbox-claude codex-init`);
  }
  for (const g of report.import_gaps) lines.push(`  ✗ harness incomplete: ${g.file} imports ${g.imports}`);
  const n = report.node;
  lines.push(n.found
    ? `  node for hooks: ${n.version} at ${n.exec_path} (resolved by the hooks' shell; Codex uses the PATH it was started with)`
    : `  ✗ node for hooks: not found by the hooks' shell (${n.error})`);
  for (const w of n.warnings) lines.push(`  ! ${w}`);
  // Should never happen: the hooks ran in a sandbox. Say so if it did.
  for (const p of report.touched ?? []) lines.push(`  ✗ changed while the doctor ran: ${p} — not by design, please report it`);
  return `${lines.join("\n")}\n`;
}
