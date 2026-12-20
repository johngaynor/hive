// Prints how hive's agents are billed on this computer, as api or subscription.
// Given one of the two, it sets that first. The settings dialog runs this, so
// that hive's own code reads and writes the file.

import { isBilling, readBilling, saveBilling } from "../../../src/agent/billing.ts";

const mode = process.argv[2];
try {
  if (mode !== undefined) {
    // What it was given isn't passed on, since it may be a key.
    if (!isBilling(mode)) throw new Error("The billing can only be set to api or subscription.");
    saveBilling(mode);
  }
  console.log(readBilling());
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
