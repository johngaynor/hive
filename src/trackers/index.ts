// Every tracker that a card can come from. A new one is a file here and its
// name in this list, and nothing else in hive knows them apart.

import { github } from "./github.ts";
import { linear } from "./linear.ts";
import type { Tracker } from "./tracker.ts";

export const TRACKERS: Tracker[] = [github, linear];
