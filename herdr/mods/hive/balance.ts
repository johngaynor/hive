// Prints the chart of the machines that were up in the last 8 hours, and the runs
// beyond them, as JSON, for the Test balance tile of the layout hive-v3 to draw: as
// balance-chart.js has it, or null when no line is kept of those hours, or
// `{ problem }` with why the lines can't be read. They are the dispatcher's, which it
// keeps also while none runs. balance.js draws it.

import { plain } from "../../../src/plain.ts";
import { readLoads } from "../../../src/runner/load.ts";
import { balanceChart } from "./balance-chart.js";

function balanceNow(): ReturnType<typeof balanceChart> | { problem: string } {
  try {
    return balanceChart(readLoads(), Date.now());
  } catch (error) {
    return { problem: plain((error as Error).message) };
  }
}

console.log(JSON.stringify(balanceNow()));
