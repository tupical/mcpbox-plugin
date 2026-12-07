#!/usr/bin/env node
// PostToolUse: record this session's claims, clears and writes.
// Entry only: hooks/bootstrap.mjs loads hooks/impl/track-claims.mjs and reports any
// failure to the host instead of exiting 1.
import { runHook } from "./bootstrap.mjs";

runHook(import.meta.url, "PostToolUse", function () { return import("./impl/track-claims.mjs"); });
