// The environment variables that hold hive's keys, for all that hive starts that
// isn't to have them.

import { NOTIFIERS } from "../notify/index.ts";
import { TRACKERS } from "../trackers/index.ts";

/** The variable in which Claude Code takes the key that an agent is billed to. */
export const ANTHROPIC_KEY = "ANTHROPIC_API_KEY";

/** Those of the trackers, of the services that hive tells the human through, and Anthropic's. */
export const KEYS = [...TRACKERS.flatMap(({ keys }) => keys), ...NOTIFIERS.flatMap(({ keys }) => keys), ANTHROPIC_KEY];

/** This process's environment without them. */
export function keylessEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const name of KEYS) delete env[name];
  return env;
}
