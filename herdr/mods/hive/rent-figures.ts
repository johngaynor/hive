// Prints the figures of the rent levels that can be set, as { figures, problem } in
// JSON: each as it holds now, with hive's default and whether the user set it, and why
// the one that it was given wasn't saved or put back, or that it was but the older
// rent-idle or rent-shards can't be removed, or null. The figures are those that hive
// rent set alone lists, in the same order, but without the shards, for which the table
// has no column, and with the two times as minutes with no `m`, such as "3".
//
// Given a level, a figure and what was typed for it, it saves that first, as hive rent
// set does. For the two times, a number alone, such as 3, is taken as 3m. Given --reset,
// a level and a figure, it first puts hive's default back for that figure, as hive rent
// reset does. The settings run this for their table of the levels, and
// autoscaler-tile.js for a pick from the menu of a figure, which can be the shards too,
// and of which it takes only what went wrong.

import { plain } from "../../../src/plain.ts";
import { listFigures, resetFigures, saveFigure } from "../../../src/runner/figures.ts";

const TIMES = ["wait", "idle"];
const given = process.argv.slice(2);

/** Saves or puts back the figure that was given, if any, and gives back what went wrong, in the words of hive rent set or hive rent reset, or null. */
function change(): string | null {
  if (given.length === 0) return null;
  const isReset = given[0] === "--reset";
  const [level = "", figure = "", typed = ""] = isReset ? given.slice(1) : given;
  try {
    if (isReset) resetFigures(level, figure);
    else saveFigure(level, figure, TIMES.includes(figure) && /^[0-9]+$/.test(typed) ? `${typed}m` : typed);
    return null;
  } catch (error) {
    return plain((error as Error).message);
  }
}

try {
  const problem = change();
  const figures = listFigures().filter(({ figure }) => figure !== "shards").map((one) => {
    if (!TIMES.includes(one.figure)) return one;
    const [value, byDefault] = [one.value, one.byDefault].map((time) => time.replace(/m$/, ""));
    return { ...one, value, byDefault };
  });
  console.log(JSON.stringify({ figures, problem }));
} catch (error) {
  console.error(plain((error as Error).message)); // It may quote rent-figures.json.
  process.exit(1);
}
