// Prints how busy the machine of each worker is that this computer's dispatcher
// has, as JSON, for the panel to draw, which it reads over SSH. tests.ts has how
// they stand. With no dispatcher there are none.

import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { standsHere } from "../../../src/runner/stands.ts";
import { onMachine } from "../../../src/runner/tests.ts";
import { readingOf } from "./reading.ts";
import type { Reading } from "./reading.ts";

/** How long a machine has to say how busy it is, in milliseconds. */
const LIMIT = 30_000;

/** How busy the machine of each worker is, other than this computer. One that can't be reached isn't asked, since the others' readings would wait for that. */
export async function workerReadings(): Promise<{ name: string; reading: Reading | null }[]> {
  const others = (await standsHere())?.machines.slice(1) ?? [];
  return Promise.all(others.map(async ({ name, state }) => ({ name, reading: state === "unreachable" ? null : await readLoad(name) })));
}

/** How busy the machine is, or null when it can't be reached or doesn't say. */
async function readLoad(name: string): Promise<Reading | null> {
  const script = readFileSync(path.join(import.meta.dirname, "read-load.sh"), "utf8");
  try {
    const { stdout } = await promisify(execFile)("ssh", ["-oConnectTimeout=5", ...onMachine(name, script)], { timeout: LIMIT });
    return readingOf(stdout);
  } catch {
    return null;
  }
}

if (import.meta.main) console.log(JSON.stringify(await workerReadings()));
