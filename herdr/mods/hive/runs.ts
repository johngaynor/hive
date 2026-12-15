// Prints what the tests used since the first run that was counted, in all and on
// each machine, and the last runs, as JSON, for the Tests tab to draw. It is all
// in a file on this computer, so the panel can run this often. used.js has the
// words for it.

import { usage } from "../../../src/compute.ts";

console.log(JSON.stringify(usage()));
