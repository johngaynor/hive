// Stands in for the random numbers with which hive names the machines that it
// rents, so that a test knows the names, and for those by which it draws whether
// a scorer scores a step. It gives the numbers that the test names, in turn. After
// those, a machine gets 10001, 10002 and so on, and each draw is 9999, which only
// a samplingRate of 100 scores. Any other random number stays random.
//
// A hive that a test starts loads this file by --import, with the numbers in its
// URL. So it imports no other helper, since those change what they are loaded in.

import crypto from "node:crypto";
import { syncBuiltinESMExports } from "node:module";
import type { TestContext } from "node:test";

const real = crypto.randomInt;

function put(randomInt: typeof crypto.randomInt): void {
  crypto.randomInt = randomInt;
  syncBuiltinESMExports(); // So that a module that is loaded already and imports it by name has it too.
}

function standIn(numbers: number[]): void {
  const given = [...numbers];
  let last = 10_000;
  const next = (...args: [number, number?]): number => {
    if (args[0] === 10_000 && args[1] === undefined) return given.shift() ?? 9_999;
    if (args[0] === 10_000 && args[1] === 100_000) return given.shift() ?? ++last;
    return real(...(args as [number, number]));
  };
  put(next as typeof crypto.randomInt);
}

/** Has this process draw those numbers for the names of machines and for scorers, and then go on as said above, until the test ends or calls it again. */
export function fakeRandom(t: TestContext, ...numbers: number[]): void {
  standIn(numbers);
  t.after(() => put(real));
}

/** What NODE_OPTIONS is to be so that each hive that the test starts draws as fakeRandom says, each from the first of those numbers on. */
export const drawing = (...numbers: number[]): string => `--import=${new URL(`?numbers=${numbers.join(",")}`, import.meta.url)}`;

const asked = new URL(import.meta.url).searchParams.get("numbers");
if (asked !== null) standIn(asked.split(",").filter(Boolean).map(Number));
