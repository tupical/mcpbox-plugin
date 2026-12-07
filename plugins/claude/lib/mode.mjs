// Shared prompt-hint preference; old Claude installations may still use the legacy file.

import { promises as fs, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const MODES = ["off", "lite", "full"];
export const DEFAULT_MODE = "lite";
export const MODE_DOC = "`off` hides pipeline hints, `lite` matches explicit intents, `full` also reminds you to skip tracking operational work";

// ponytail: one shared file for every agent. Key it on cwd only if per-repo
// strictness is ever needed.
export const modeFile = (home = homedir()) => join(home, ".agents", "mcpbox", "mode");
const legacyModeFile = (home = homedir()) => join(home, ".claude", "mcpbox-mode");

export function readMode(home = homedir()) {
  for (const file of [modeFile(home), legacyModeFile(home)]) {
    try {
      const v = readFileSync(file, "utf8").trim();
      if (MODES.includes(v)) return v;
    } catch {
      // missing / unreadable → try the legacy file, then default
    }
  }
  return DEFAULT_MODE;
}

export async function writeMode(mode, home = homedir()) {
  if (!MODES.includes(mode)) {
    throw new Error(`invalid mode "${mode}" — want one of: ${MODES.join(" | ")}`);
  }
  const file = modeFile(home);
  await fs.mkdir(dirname(file), { recursive: true });
  await fs.writeFile(file, mode + "\n");
  return mode;
}
