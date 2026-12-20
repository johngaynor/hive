// Prints which Anthropic API key hive's agents are billed to in API mode, as
// JSON: its name, which is default for the one in the keychain item
// hive-anthropic, and whether the keychain has no item for it. Given
// `--name <name>`, it picks that key first. The settings dialog runs this, so
// that hive's own code reads and writes ~/.hive/api-key. It never reads a key.

import { readApiKeyPick, saveApiKey } from "../../../src/agent/billing.ts";

const [flag, name, ...rest] = process.argv.slice(2);
try {
  if (flag === "--name" && name !== undefined && rest.length === 0) saveApiKey(name);
  else if (flag !== undefined) throw new Error("The API key can only be picked with --name <name>."); // What it was given isn't passed on, since it may be a key.
  console.log(JSON.stringify(await readApiKeyPick()));
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
