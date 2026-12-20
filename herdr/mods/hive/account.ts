// Prints which Claude account hive's agents work on in Subscription mode, as
// JSON: the name of its folder in ~/.hive/accounts, or null for the account that
// claude itself is signed in to, and the command that signs in to it when that
// folder is missing. Given `--folder <name>` or `--default`, it sets that first.
// The settings dialog runs this, so that hive's own code reads and writes the file.

import { readAccount, saveAccount } from "../../../src/agent/billing.ts";

const [flag, name, ...rest] = process.argv.slice(2);
try {
  if (flag === "--folder" && name !== undefined && rest.length === 0) saveAccount(name);
  else if (flag === "--default" && name === undefined) saveAccount(null);
  else if (flag !== undefined) throw new Error("The agents' account can only be set with --folder <name> or --default.");
  console.log(JSON.stringify(readAccount()));
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
