// git prepare-commit-msg: add "Daruma-Task: <id>" for the work/<id> branch or
// the tasks this agent session claimed. Installed by `mcpbox-claude git-hook
// install`; any failure leaves the message untouched and the commit proceeds.
import { prepareCommitMsg } from "../../lib/git-trailer.mjs";

export async function main() {
  await prepareCommitMsg({ messageFile: process.argv[2] });
}
