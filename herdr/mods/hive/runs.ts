// Prints what the tests used since the first run that was counted, in all and on
// each machine, the last runs, and the runs of the last 5 days, as JSON, for the
// Tests view to draw. It is all in a file on this computer, so the panel can run
// this often. used.js has the words for it, and chart.js works out the charts.

import { usage } from "../../../src/runner/compute.ts";

console.log(JSON.stringify(usage()));
