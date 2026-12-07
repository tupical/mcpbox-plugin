#!/usr/bin/env node
// SessionStart (`start`) / SessionEnd (`end`): open tasks, claim release.
// Entry only: hooks/bootstrap.mjs loads hooks/impl/session-gate.mjs and reports any
// failure to the host instead of exiting 1.
import { runHook } from "./bootstrap.mjs";

runHook(import.meta.url, process.argv[2] === "end" ? "SessionEnd" : "SessionStart", function () { return import("./impl/session-gate.mjs"); });
