// The environment variables that hold hive's keys and the secrets for agents, for
// all that hive starts that isn't to have them.

import { NOTIFIERS } from "../notify/index.ts";
import { TRACKERS } from "../trackers/index.ts";

/** The variable in which Claude Code takes the key that an agent is billed to. */
export const ANTHROPIC_KEY = "ANTHROPIC_API_KEY";

/** Those of the trackers, of the services that hive tells the human through, and Anthropic's. */
export const KEYS = [...TRACKERS.flatMap(({ keys }) => keys), ...NOTIFIERS.flatMap(({ keys }) => keys), ANTHROPIC_KEY];

/** What the name of each variable with a secret for agents starts with. The secret's own name comes after it, which can be any, so KEYS can't list them. */
export const SECRET_PREFIX = "HIVE_SECRET_";

/** This process's environment without either. */
export function keylessEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const name of [...KEYS, ...Object.keys(env).filter((name) => name.startsWith(SECRET_PREFIX))]) delete env[name];
  return env;
}
