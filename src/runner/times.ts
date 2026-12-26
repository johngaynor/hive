// Reads test/times.txt, which lists how long each test file takes, and says which
// test files are in an area. hive test goes by it for the most shards that a
// run of some areas goes as, and to estimate how long one takes that it has counted no
// passed run of, hive test --changed to tell whether what it picks is more than half
// of the suite, and hive's own test/shards.ts deals the files out by it.
// What runs hive's own tests imports this file, so it imports only from node.
//
// Each line of the list has the seconds, a space and the path of a test file, as in
// 165.4 test/space/space-commands.test.ts, in the order of the paths.

import { readFileSync } from "node:fs";

/** The list of how long each test file takes, by its path from the repo's root. */
export const TIMES = "test/times.txt";

/** Whether the test file `file` is in `area`, which is as test/run.sh has it: the file of that name, and every file in the folder of that name. */
export const inArea = (file: string, area: string) => file === `test/${area}.test.ts` || file.startsWith(`test/${area}/`);

/** Those of `files` that are in none of the areas in `without`, which has a space between them, as TEST_WITHOUT does. */
export function leftIn(files: string[], without: string | undefined): string[] {
  const areas = (without ?? "").split(" ").filter((area) => area !== "");
  return files.filter((file) => !areas.some((area) => inArea(file, area)));
}

/**
 * The seconds of each test file that `file` lists, by its path. There are none
 * when there is no such file. One that can't be read, or has a line that isn't as
 * above, throws an Error that says why, since a file whose line was passed over
 * would count as unlisted with no word of it. An empty line is passed over.
 */
export function readTimes(file: string): Map<string, number> {
  const times = new Map<string, number>();
  for (const [at, line] of textOf(file).split("\n").entries()) {
    if (line === "") continue;
    const [, seconds, name] = /^(\d+(?:\.\d+)?) (\S.*\.test\.ts)$/.exec(line) ?? [];
    if (name === undefined) throw new Error(`${file} can't be used: line ${at + 1} has to be the seconds, a space and the path of a test file, as in 165.4 test/space/space-commands.test.ts, not ${JSON.stringify(line)}`);
    if (times.has(name)) throw new Error(`${file} can't be used: line ${at + 1} lists ${JSON.stringify(name)} again`);
    times.set(name, Number(seconds));
  }
  return times;
}

/** What `file` holds, or nothing when there is no such file. */
function textOf(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    const { code, message } = error as NodeJS.ErrnoException;
    if (code === "ENOENT") return "";
    throw new Error(`${file} can't be read: ${message}`);
  }
}
