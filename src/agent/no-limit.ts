// A hook that Claude Code runs before an agent's command. It gives the command
// back with the longest time limit there is, and in the foreground, where the
// agent waits for it. Given `background`, it leaves one there that the agent
// starts there, so that a routine's agent can start several at once.

import { readFileSync } from "node:fs";

const { run_in_background, ...input } = JSON.parse(readFileSync(0, "utf8")).tool_input;
const where = process.argv[2] === "background" ? { run_in_background } : {};
const updatedInput = { ...input, ...where, timeout: Number(process.env.BASH_MAX_TIMEOUT_MS) };
console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", updatedInput } }));
