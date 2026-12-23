// Prints the folder of the Claude account that a chat which starts now runs on,
// as JSON, or null when it stays on the sign-in that claude itself has. When
// hive can't tell, it says why and fails, and no chat may start then. The Chat
// section runs this before each chat, so that hive's own code reads the files.

import { chatFolder } from "../../../src/agent/billing.ts";

try {
  console.log(JSON.stringify(chatFolder()));
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
