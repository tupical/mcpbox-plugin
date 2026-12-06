#!/usr/bin/env node
// git prepare-commit-msg: Daruma-Task trailers; a failure only goes to stderr.
// Entry only: hooks/bootstrap.mjs loads hooks/impl/prepare-commit-msg.mjs and reports any
// failure to the host instead of exiting 1.
import { runHook } from "./bootstrap.mjs";

runHook(import.meta.url, null, function () { return import("./impl/prepare-commit-msg.mjs"); });
