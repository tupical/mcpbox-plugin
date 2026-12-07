#!/usr/bin/env node
// SessionStart: policy refresh and update notices.
// Entry only: hooks/bootstrap.mjs loads hooks/impl/session-start.mjs and reports any
// failure to the host instead of exiting 1.
import { runHook } from "./bootstrap.mjs";

runHook(import.meta.url, "SessionStart", function () { return import("./impl/session-start.mjs"); });
