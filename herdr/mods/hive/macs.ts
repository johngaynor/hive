// Prints how each machine that runs hive's tests stands, as JSON, for the panel
// to draw. It asks them over SSH, as hive watch does.

import { execFileSync } from "node:child_process";
import { askMachines } from "../../../src/tests.ts";

export interface Mac {
  name: string;
  state: "running" | "idle" | "unreachable";
  text: string;
}

/** How each machine that HIVE_TESTS_ON names stands. */
export async function macs(): Promise<Mac[]> {
  return (await askMachines()).map((asked): Mac => {
    const name = asked.machine;
    if (asked.why !== null) return { name, state: "unreachable", text: `can't run the tests: ${asked.why}` };
    return asked.busy ? { name, state: "running", text: "running tests" } : { name, state: "idle", text: "idle" };
  });
}

/** HIVE_TESTS_ON as a new terminal has it, since an app opened from the Dock has none of what a shell's own files set. */
function setInShell(): string {
  const said = execFileSync(process.env.SHELL ?? "/bin/zsh", ["-ic", 'printf "\\n%s" "$HIVE_TESTS_ON"'], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 10_000 });
  return said.split("\n").at(-1)!;
}

if (import.meta.main) {
  process.env.HIVE_TESTS_ON = setInShell();
  console.log(JSON.stringify(await macs()));
}
