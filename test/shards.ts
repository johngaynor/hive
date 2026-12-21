// Deals the test files out to the shards by how long each takes, so that the
// shards end at about the same time. run.ts and count.ts both take the files of
// their shard from here, so that the tests that are counted are those that run.
//
// test/times.txt lists the times, in the folder that the tests run in. Each line
// has the seconds, a space and the path of a test file, as in
// 165.4 test/space/space-commands.test.ts, in the order of the paths.

import { readFileSync } from "node:fs";

/** Those of `files` that are in the shard that TEST_SHARD names, or all of them without it, with the longest first. */
export function ownShard(files: string[]): string[] {
  return dealt(files, readTimes("test/times.txt"), process.env.TEST_SHARD);
}

/**
 * The seconds of each test file that `file` lists, by its path. There are none
 * when there is no such file. One that can't be read, or has a line that isn't as
 * above, throws an Error that says why, since a file whose line was passed over
 * would count as the median with no word of it. An empty line is passed over.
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

/**
 * Those of `files` that are in `shard`, such as 1/4, or all of them without one,
 * with the longest first, and those with the same time in the order of their
 * paths. In that order, each file goes to the shard whose files so far take the
 * least time, the first of them when several do. A file that `times` doesn't
 * have counts as the median of those that it has.
 */
export function dealt(files: string[], times: Map<string, number>, shard: string | undefined): string[] {
  const [index, total] = (shard || "1/1").split("/").map(Number);
  if (!Number.isInteger(total) || !Number.isInteger(index) || index! < 1 || index! > total!) throw new Error(`TEST_SHARD has to be a shard such as 1/4, not ${shard}`);
  // In whole hundredths of a second, since sums of decimals can differ when the times are the same.
  const hundredths = new Map([...times].map(([file, seconds]) => [file, Math.round(seconds * 100)]));
  const unlisted = medianOf([...hundredths.values()]);
  const timeOf = (file: string) => hundredths.get(file) ?? unlisted;
  const longestFirst = files.toSorted().sort((one, other) => timeOf(other) - timeOf(one));
  const sums = Array.from({ length: total! }, () => 0);
  return longestFirst.filter((file) => {
    const to = sums.indexOf(Math.min(...sums));
    sums[to]! += timeOf(file);
    return to === index! - 1;
  });
}

/** The median of the numbers, or 1 when there are none, since files that all took no time would all go to the first shard. */
function medianOf(numbers: number[]): number {
  if (numbers.length === 0) return 1;
  const sorted = numbers.toSorted((one, other) => one - other);
  const half = sorted.length / 2;
  return (sorted[Math.ceil(half) - 1]! + sorted[Math.floor(half)]!) / 2;
}
