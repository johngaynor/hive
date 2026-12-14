// A hook that Claude Code runs before an agent's command. It gives the command
// back with the longest time limit there is, and in the foreground, where the
// agent waits for it.

import { readFileSync } from "node:fs";

const { run_in_background, ...input } = JSON.parse(readFileSync(0, "utf8")).tool_input;
const updatedInput = { ...input, timeout: Number(process.env.BASH_MAX_TIMEOUT_MS) };
console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", updatedInput } }));
