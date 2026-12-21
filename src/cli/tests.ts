// The hive test and hive compute commands: hive test runs the areas that it is
// given, or with --changed those of what has changed, and hive compute says
// what this machine can run.

import { changedAreas } from "../tests/changed.ts";
import { runTests } from "../tests/tests.ts";
import { complain } from "./out.ts";

export { compute } from "../tests/compute.ts";
export { runTests } from "../tests/tests.ts";

/** Runs the test areas of what has changed in `folder`, or all the tests, having said which and why. */
export async function testChanged(folder: string): Promise<number> {
  const { areas, says } = changedAreas(folder);
  complain(says);
  return runTests(folder, areas);
}
