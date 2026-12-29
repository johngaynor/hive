// The hive test and hive compute commands: hive test runs the areas that it is
// given, or with --changed those of what has changed, and hive compute says
// what this machine can run.

import { changedAreas } from "../runner/changed.ts";
import { refuseIfNotHere, runTests } from "../runner/tests.ts";
import { routineIn } from "../routine/routine-note.ts";
import { complain } from "./out.ts";

export { compute } from "../runner/compute.ts";
export { runTests } from "../runner/tests.ts";

/** Runs the test areas of what has changed in `folder`, or all the tests, having said which and why, in short for an agent. When they can't run, it says only why not, but for a routine's, which runTests notes that of. */
export async function testChanged(folder: string): Promise<number> {
  if (routineIn(folder) === null) refuseIfNotHere(folder);
  const { areas, says } = changedAreas(folder, process.env.HIVE_FOR_AGENT === "yes");
  complain(says);
  return runTests(folder, areas);
}
