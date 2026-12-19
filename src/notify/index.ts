// Every service that hive can tell the human through. A new one is a file here
// and its name in this list.

import type { Notifier } from "./notifier.ts";
import { telegram } from "./telegram.ts";

export const NOTIFIERS: Notifier[] = [telegram];
