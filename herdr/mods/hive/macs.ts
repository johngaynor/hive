// Prints how busy each of the other machines that run hive's tests is, as JSON,
// for the panel to draw, which it reads over SSH. While a dispatcher runs, they are
// its workers', and tests.ts has how they stand. Without one, they are those that
// HIVE_TESTS_ON names, and it also asks them how they stand, as hive watch does.

import { execFile, execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { standsHere } from "../../../src/stands.ts";
import { CHECK_LIMIT, askMachines, onMachine } from "../../../src/tests.ts";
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
  const asked = await askMachines();
  return Promise.all(asked.map(async (one): Promise<Mac> => {
    const name = one.machine;
    const reading = readings ? { reading: one.why === null ? await readLoad(name) : null } : {};
    if (one.why !== null) return { name, state: "unreachable", text: `can't run the tests: ${one.why}`, ...reading };
    return one.busy ? { name, state: "running", text: "running tests", ...reading } : { name, state: "idle", text: "idle", ...reading };
  }));
}

/** How busy the machine of each worker is that the dispatcher of this computer has, other than this computer, or null when no dispatcher runs. One that can't be reached isn't asked, since the others' readings would wait for that. */
export async function workerReadings(): Promise<{ name: string; reading: Reading | null }[] | null> {
  const stands = await standsHere();
  if (stands === null) return null;
  return Promise.all(stands.machines.slice(1).map(async ({ name, state }) => ({ name, reading: state === "unreachable" ? null : await readLoad(name) })));
}

/** How busy the machine is, or null when it can't be reached or doesn't say. */
async function readLoad(name: string): Promise<Reading | null> {
  const script = readFileSync(path.join(import.meta.dirname, "read-load.sh"), "utf8");
  try {
    const { stdout } = await promisify(execFile)("ssh", ["-oConnectTimeout=5", ...onMachine(name, script)], { timeout: CHECK_LIMIT });
    return readingOf(stdout);
  } catch {
    return null;
  }
}

/** HIVE_TESTS_ON as a new terminal has it, since an app opened from the Dock has none of what a shell's own files set. */
function setInShell(): string {
  const said = execFileSync(process.env.SHELL ?? "/bin/zsh", ["-ic", 'printf "\\n%s" "$HIVE_TESTS_ON"'], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 10_000 });
  return said.split("\n").at(-1)!;
}

if (import.meta.main) {
  const workers = await workerReadings();
  if (workers === null) process.env.HIVE_TESTS_ON = setInShell();
  console.log(JSON.stringify(workers === null ? await macs(true) : { workers }));
}
