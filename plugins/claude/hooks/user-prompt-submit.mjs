#!/usr/bin/env node
// UserPromptSubmit: routing hint, policy and knowledge on the first prompt.
// Entry only: hooks/bootstrap.mjs loads hooks/impl/user-prompt-submit.mjs and reports any
// failure to the host instead of exiting 1.
import { runHook } from "./bootstrap.mjs";

runHook(import.meta.url, "UserPromptSubmit", function () { return import("./impl/user-prompt-submit.mjs"); });
