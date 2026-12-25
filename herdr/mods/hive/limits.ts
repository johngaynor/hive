// Prints how much of the usage limits of each Claude account on this computer is
// used, and how hive's agents are billed, as JSON, for the panel to draw.
// src/agent/limits.ts reads it, and says how.

import { usageReading } from "../../../src/agent/limits.ts";

console.log(JSON.stringify(await usageReading()));
