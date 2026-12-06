#!/usr/bin/env node
// Stop: gate against tasks this session left open.
// Entry only: hooks/bootstrap.mjs loads hooks/impl/stop.mjs and reports any
// failure to the host instead of exiting 1.
import { runHook } from "./bootstrap.mjs";

runHook(import.meta.url, "Stop", function () { return import("./impl/stop.mjs"); });
