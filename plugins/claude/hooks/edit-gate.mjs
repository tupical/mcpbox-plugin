#!/usr/bin/env node
// PreToolUse: claim-before-edit gate.
// Entry only: hooks/bootstrap.mjs loads hooks/impl/edit-gate.mjs and reports any
// failure to the host instead of exiting 1.
import { runHook } from "./bootstrap.mjs";

runHook(import.meta.url, "PreToolUse", function () { return import("./impl/edit-gate.mjs"); });
