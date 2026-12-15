// Prints how each machine that runs hive's tests stands, as JSON, for the panel
// to draw. It asks them over SSH, as hive watch does.

import { execFileSync } from "node:child_process";
import { askMachines } from "../../../src/tests.ts";
import { readingOf } from "./reading.ts";
import type { Reading } from "./reading.ts";

export interface Mac {
  name: string;
  state: "running" | "idle" | "unreachable";
  text: string;
  /** How busy its processors and memory are, when it was asked for that and could say. */
  reading?: Reading | null;
}

/** How each machine that HIVE_TESTS_ON names stands. With `readings`, it also has how busy each is, as far as it could say. */
export async function macs(readings = false): Promise<Mac[]> {
  return (await askMachines(readings)).map((asked): Mac => {
    const name = asked.machine;
    if (asked.why !== null) return { name, state: "unreachable", text: `can't run the tests: ${asked.why}`, ...(readings ? { reading: null } : {}) };
    const reading = readings ? { reading: asked.readings === undefined ? null : readingOf(asked.readings) } : {};
    return asked.busy ? { name, state: "running", text: "running tests", ...reading } : { name, state: "idle", text: "idle", ...reading };
  });
}

/** HIVE_TESTS_ON as a new terminal has it, since an app opened from the Dock has none of what a shell's own files set. */
function setInShell(): string {
  const said = execFileSync(process.env.SHELL ?? "/bin/zsh", ["-ic", 'printf "\\n%s" "$HIVE_TESTS_ON"'], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 10_000 });
  return said.split("\n").at(-1)!;
}

if (import.meta.main) {
  process.env.HIVE_TESTS_ON = setInShell();
  console.log(JSON.stringify(await macs(true)));
}
