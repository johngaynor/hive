// Prints every figure of the rent levels that can be set, as it holds now, with hive's
// default and whether the user set it, as JSON. That is what hive rent set alone lists,
// in the same order, but with the two times as minutes with no `m`, such as "3". The
// settings run this for their table of the levels.

import { plain } from "../../../src/plain.ts";
import { listFigures } from "../../../src/runner/figures.ts";

const TIMES = ["wait", "idle"];

try {
  console.log(JSON.stringify(listFigures().map((one) => {
    if (!TIMES.includes(one.figure)) return one;
    const [value, byDefault] = [one.value, one.byDefault].map((time) => time.replace(/m$/, ""));
    return { ...one, value, byDefault };
  })));
} catch (error) {
  console.error(plain((error as Error).message)); // It may quote rent-figures.json.
  process.exit(1);
}
