// Prints every figure of the rent levels that can be set, as { figures, problem } in
// JSON: each as it holds now, with hive's default and whether the user set it, and why
// the one that it was given wasn't saved, or that it was but the older rent-idle can't
// be removed, or null. The figures are those that hive rent set alone lists, in the same
// order, but with the two times as minutes with no `m`, such as "3".
//
// Given a level, a figure and what was typed for it, it saves that first, as hive rent
// set does. For the two times, a number alone, such as 3, is taken as 3m. The settings
// run this for their table of the levels.

import { plain } from "../../../src/plain.ts";
import { listFigures, saveFigure } from "../../../src/runner/figures.ts";

const TIMES = ["wait", "idle"];
const [level, figure = "", typed = ""] = process.argv.slice(2);

/** Saves the figure that was given, if any, and gives back what went wrong, in the words of hive rent set, or null. */
function save(): string | null {
  if (level === undefined) return null;
  try {
    saveFigure(level, figure, TIMES.includes(figure) && /^[0-9]+$/.test(typed) ? `${typed}m` : typed);
    return null;
  } catch (error) {
    return plain((error as Error).message);
  }
}

try {
  const problem = save();
  const figures = listFigures().map((one) => {
    if (!TIMES.includes(one.figure)) return one;
    const [value, byDefault] = [one.value, one.byDefault].map((time) => time.replace(/m$/, ""));
    return { ...one, value, byDefault };
  });
  console.log(JSON.stringify({ figures, problem }));
} catch (error) {
  console.error(plain((error as Error).message)); // It may quote rent-figures.json.
  process.exit(1);
}
