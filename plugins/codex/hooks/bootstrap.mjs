// Entry wrapper of every hooks/<name>.mjs: the hook itself lives in
// hooks/impl/<name>.mjs and is loaded by a dynamic import, so a failure to
// load it (ERR_MODULE_NOT_FOUND, a SyntaxError on an old Node) is caught here
// like a runtime throw — static imports fail before any code of ours runs.
//
// A failing hook never exits 1 and never fails silently: Codex shows only
// "hook exited with code N" and drops stderr, but parses stdout on exit 0.
// So the reason goes to stdout as one JSON document (shape per event and
// surface: hookFailureOutput in lib/hook-output.mjs), and to stderr with the
// stack for logs and `mcpbox-claude doctor`, then exit 0. A hook that already
// wrote its document gets no second one: stderr only; output main() still
// writes after the failure goes to stderr too. The text is capped at 1 KB of
// UTF-8.
//
// Plain syntax on purpose — no `??`, `?.`, `node:` specifiers or top-level
// await — so that Node 12–18 parse this file and can say which node runs it.

import { realpathSync, writeSync } from "fs";
import { pathToFileURL } from "url";

export const MIN_NODE_MAJOR = 20;
// Whole failure text, counted in UTF-8 bytes: it becomes additionalContext.
export const CONTEXT_MAX_BYTES = 1024;
const PATH_MAX_BYTES = 256;
const CODE_MAX_BYTES = 64;
const ELLIPSIS = "…";

// Message for a node older than `engines`, null when it is new enough.
export function nodeVersionProblem(version, execPath) {
  const major = Number(String(version).split(".")[0]);
  if (major >= MIN_NODE_MAJOR) return null;
  return "Node " + version + " at " + execPath + " is not supported (need >= " + MIN_NODE_MAJOR + ")";
}

function utf8Bytes(text) {
  return Buffer.byteLength(text, "utf8");
}

// `text` cut to at most maxBytes of UTF-8 between code points, "…" marking
// the cut; a string that fits comes back as is.
export function clipUtf8(text, maxBytes) {
  text = String(text);
  if (utf8Bytes(text) <= maxBytes) return text;
  const room = maxBytes - utf8Bytes(ELLIPSIS);
  if (room < 0) return "";
  let used = 0;
  let out = "";
  for (const ch of text) {
    const n = utf8Bytes(ch);
    if (used + n > room) break;
    used += n;
    out += ch;
  }
  return out + ELLIPSIS;
}

// head + middle + tail within CONTEXT_MAX_BYTES; the middle (the error
// message) is what gets cut.
function fit(head, middle, tail) {
  const room = CONTEXT_MAX_BYTES - utf8Bytes(head) - utf8Bytes(tail);
  return clipUtf8(head + clipUtf8(middle, Math.max(room, 0)) + tail, CONTEXT_MAX_BYTES);
}

// One line for the agent and the user; doctor recognises the prefix.
export function failureText(name, err, node) {
  const runtime = node || { version: process.versions.node, execPath: process.execPath };
  const head = "[mcpbox] hook " + name + " failed: ";
  if (err && err.mcpboxNodeProblem) return fit(head, err.message, "; run: mcpbox-claude doctor");
  let message = err && err.message ? String(err.message) : String(err);
  // "Unexpected end of input" alone does not say it is the code that broke.
  if (err && err.name && err.name !== "Error") message = err.name + ": " + message;
  const code = err && err.code ? " (" + clipUtf8(err.code, CODE_MAX_BYTES) + ")" : "";
  const tail = code + " — node " + runtime.version + " " + clipUtf8(runtime.execPath, PATH_MAX_BYTES)
    + "; run: mcpbox-claude doctor";
  return fit(head, message, tail);
}

function hookName(entryUrl) {
  const file = String(entryUrl).split("/").pop();
  return file.replace(/\.mjs$/, "");
}

function isEntry(entryUrl) {
  if (!process.argv[1]) return false;
  try { return pathToFileURL(realpathSync(process.argv[1])).href === entryUrl; }
  catch { return false; }
}

function flushThenExit(code) {
  process.stdout.write("", function () { process.exit(code); });
}

// Run hooks/impl/<name>.mjs's main() when entryUrl is the script node was
// started with; importing a hook file (tests) runs nothing. `event` is the
// host event (SessionStart, Stop, …); null for a git hook — stderr only.
export function runHook(entryUrl, event, load) {
  if (!isEntry(entryUrl)) return;
  const name = hookName(entryUrl);
  // Single writer of stdout: once a failure is reported, whatever main() still
  // writes (a deferred write, a timer) goes to stderr, so the host never gets
  // a second document after the failure one — nor one before it.
  const out = { wrote: false, failed: false, write: process.stdout.write };
  process.stdout.write = function (chunk) {
    if (!out.failed) {
      if (chunk && chunk.length) out.wrote = true;
      return out.write.apply(process.stdout, arguments);
    }
    if (chunk && chunk.length) {
      try { writeSync(2, typeof chunk === "string" ? chunk : Buffer.from(chunk)); } catch (e) { /* no stderr */ }
    }
    const done = arguments[arguments.length - 1];
    if (typeof done === "function") process.nextTick(done);
    return true;
  };
  let reported = false;
  const report = function (err) {
    if (reported) return;
    reported = true;
    out.failed = true;
    reportHookFailure(event, name, err, out);
  };
  process.on("uncaughtException", report);
  process.on("unhandledRejection", report);

  const problem = nodeVersionProblem(process.versions.node, process.execPath);
  if (problem) {
    const err = new Error(problem);
    err.mcpboxNodeProblem = true;
    report(err);
    return;
  }
  let exitAfterMain = false;
  Promise.resolve()
    .then(load)
    .then(function (mod) {
      exitAfterMain = mod.exitAfterMain === true;
      return mod.main();
    })
    // Otherwise the process ends on its own: work main() left running on
    // purpose finishes, and an exit code main() set (acceptance-guard's 2) holds.
    .then(function () { if (exitAfterMain && !reported) flushThenExit(0); }, report);
}

// `out` is runHook's stdout state: `wrote` — main() already wrote, so no
// document of ours; `write` — the real stdout write, which only this function
// still uses once the failure is reported.
export function reportHookFailure(event, name, err, out) {
  const text = failureText(name, err);
  const stack = err && err.stack && !err.mcpboxNodeProblem ? "\n" + err.stack : "";
  try { writeSync(2, text + stack + "\n"); } catch (e) { /* no stderr to write to */ }
  const write = function (chunk, done) { out.write.call(process.stdout, chunk, done); };
  const exit = function () { write("", function () { process.exit(0); }); };
  if (out.wrote || !event) {
    exit();
    return;
  }
  import("../lib/hook-output.mjs")
    .then(function (lib) { return lib.hookFailureOutput(event, text); })
    // The lib itself does not load (old node, broken copy): systemMessage is
    // accepted on every event by Codex and Claude Code.
    .catch(function () { return { systemMessage: text }; })
    .then(function (payload) {
      if (!payload) {
        exit();
        return;
      }
      write(JSON.stringify(payload) + "\n", function () { process.exit(0); });
    });
}
