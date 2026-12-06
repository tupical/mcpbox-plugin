#!/usr/bin/env node
// PreToolUse / PostToolUse: acceptance lock integrity (exit 2 on a breach).
// Entry only: hooks/bootstrap.mjs loads hooks/impl/acceptance-guard.mjs and reports any
// failure to the host instead of exiting 1.
import { runHook } from "./bootstrap.mjs";

runHook(import.meta.url, "PreToolUse", function () { return import("./impl/acceptance-guard.mjs"); });
