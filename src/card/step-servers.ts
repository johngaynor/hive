// The MCP servers that a step gives its session, by its x-mcp, and what has to be
// so on this computer before one starts: the user has approved the exact entry of
// each server, and the keychain has each secret of it. Also what hive show says of
// both. docs/step-keys.md says how a step names its servers, and docs/mcp-servers.md
// what each check is for.
//
// Whether a secret is there is asked without reading its value.

import type { SessionServer } from "../agent/claude.ts";
import { howToKeep, inKeychainOnly, isInEnvironment, isSecretName, needsOtherName, secretVariable } from "../agent/secrets.ts";
import { HiveError } from "../error.ts";
import { isExpanded } from "../factory/expand.ts";
import type { Agent, Step } from "../factory/factory.ts";
import { listed } from "../factory/imports.ts";
import { allowed, entryOf, hashOf } from "../factory/mcp-allowed.ts";
import { asWord, inAscii, inOneLine } from "../plain.ts";
import type { Run } from "./run-types.ts";

/** Why a server in a session wouldn't get a secret on this computer: it is nowhere, it is only in its variable, which no session has, there is no keychain, or the keychain can't tell. */
type Lack = "nowhere" | "in its variable" | "no keychain" | { problem: string };

/** Gives why a server in a session wouldn't get the secret called `name`, or null when it would. */
export type Lacks = (name: string) => Promise<Lack | null>;

/** A Lacks that asks the keychain for each secret only once, since that can take long to answer. */
export function lacksOnce(): Lacks {
  const asked = new Map<string, Promise<Lack | null>>();
  return (name) => {
    const lack = asked.get(name) ?? lackOf(name);
    asked.set(name, lack);
    return lack;
  };
}

async function lackOf(name: string): Promise<Lack | null> {
  const standing = await inKeychainOnly(name);
  if (standing === null) return "no keychain";
  if ("problem" in standing) return standing;
  if (standing.set) return null;
  return isSecretName(name) && isInEnvironment(name) ? "in its variable" : "nowhere"; // A look at the variable of a name that hive doesn't take could find another's.
}

/** A name from a factory in a line of hive's, as the hive mcp commands have it. */
const shown = (name: string) => inOneLine(inAscii(asWord(name)));

/** What goes after `is` for a secret that only its variable has. */
const onlyInVariable = (name: string) => `only in the variable ${shown(secretVariable(name))}, and a server in a session gets none from there.`;
const NO_KEYCHAIN = "and hive doesn't start a server with a secret yet on a computer with no macOS keychain";

/** The secrets that a server in a session wouldn't get here, of those called `secrets`, each with why. */
async function lackedOf(secrets: string[], lacks: Lacks): Promise<{ secret: string; lack: Lack }[]> {
  const lacked: { secret: string; lack: Lack }[] = [];
  for (const secret of secrets) {
    const lack = await lacks(secret); // One after the other, since macOS can ask the user about each.
    if (lack !== null) lacked.push({ secret, lack });
  }
  return lacked;
}

/** What goes last when a line asks for a change of the factory, and the card goes on through the folder that hive expanded it into, which no change of it reaches. */
const KEEPS = "The card keeps the factory as it is now, so once you have changed that, start the card again.";

/**
 * The MCP servers that the session of `step` gets, in the order that the step names
 * them. `agent` is the step's, and `factory` and `from` are those of the card's run.
 * It throws a HiveError with a line for each server that the worker doesn't have,
 * and then for each approval and each secret that one of the others lacks here,
 * server by server, with what the user can do about it. When there are lines of the
 * first kind and the card keeps its factory, it throws only those, with KEEPS last,
 * and says nothing of the others. A name or a `url` that no session takes is left
 * for runSession to refuse.
 */
export async function serversOf(step: Step, agent: Agent, { factory, from }: Pick<Run, "factory" | "from">): Promise<SessionServer[]> {
  const keeps = from !== undefined || isExpanded(factory);
  const isThere = (name: string) => Object.hasOwn(agent.mcpServers, name);
  const where = from === undefined && keeps ? "the factory that it was expanded from" : asWord(from ?? factory);
  // readFactory lets these be for a card under way, whose factory may have changed since it started.
  const wrong = step.mcp.filter((name) => !isThere(name)).map((name) => `The step ${step.name} names the MCP server ${shown(name)}, which its worker ${agent.name} doesn't have. Put that right in ${where}.`);
  // The rest would lead the user nowhere, since hive mcp allow takes no factory with such a step, and this card can't go on.
  if (wrong.length > 0 && keeps) throw new HiveError([...wrong, KEEPS].join("\n"));

  const lacks = lacksOnce();
  const servers: SessionServer[] = [];
  let isToChange = false;
  for (const name of step.mcp.filter(isThere)) {
    const entry = entryOf(name, agent.mcpServers[name]!);
    const hash = hashOf(entry);
    servers.push({ name, hash, url: entry.url });
    const lacked = await lackedOf(entry.secrets, lacks);
    if (lacked.some(({ lack }) => lack === "no keychain")) {
      // This is all that is told of the server, since no approval would have it start here.
      wrong.push(`The MCP server ${shown(name)} takes the ${entry.secrets.length === 1 ? "secret" : "secrets"} ${listed(entry.secrets.map(shown))}, ${NO_KEYCHAIN}.`);
      continue;
    }
    wrong.push(...ofApproval(name, hash, factory));
    for (const { secret, lack } of lacked) {
      if (typeof lack === "object") {
        wrong.push(`hive can't tell whether ${shown(secret)} is there: ${inOneLine(lack.problem)}`);
        continue;
      }
      wrong.push(`The MCP server ${shown(name)} needs the secret ${shown(secret)}, which ${lack === "nowhere" ? "isn't there." : `is ${onlyInVariable(secret)}`} ${await howToKeep(secret)}`);
      isToChange ||= needsOtherName(secret);
    }
  }
  if (isToChange && keeps) wrong.push(KEEPS);
  if (wrong.length > 0) throw new HiveError([...new Set(wrong)].join("\n")); // Two servers can need the same secret, and what keeps hive from looking for it names neither.
  return servers;
}

/** What is wrong with the user's approval of the entry with that hash, which is that of the server called `name` of the factory in `folder`: that there is none, or that it can't be read or was changed. */
function ofApproval(name: string, hash: string, folder: string): string[] {
  try {
    return allowed(hash) === null ? [`The MCP server ${shown(name)} isn't approved. Approve its entry with hive mcp allow ${asWord(folder)} ${shown(name)}, which prints it.`] : [];
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    return [error.message];
  }
}

/** What an agent is told of the MCP servers that its session has. Each has a name that Claude Code's rules can take, since no session starts otherwise. */
export function serversPrompt(servers: SessionServer[]): string {
  return `You may use the tools of ${theServers(servers.map(({ name }) => name))} in this step, with no one asked.`;
}

const theServers = (names: string[]) => `the MCP ${names.length === 1 ? "server" : "servers"} ${listed(names)}`;

/** What hive show says of the MCP servers of `step`, whose agent is `agent`: which it has, and then each secret of each that this computer lacks. A step with none has no line. */
export async function serversShown(step: Step, agent: Agent, lacks: Lacks): Promise<string[]> {
  if (step.mcp.length === 0) return [];
  const lines = [`has ${theServers(step.mcp.map(shown))}`];
  for (const name of step.mcp) {
    for (const { secret, lack } of await lackedOf(entryOf(name, agent.mcpServers[name]!).secrets, lacks)) {
      const its = `the secret ${shown(secret)}, which ${shown(name)} needs`;
      if (typeof lack === "object") lines.push(`can't tell whether ${its}, is there: ${inOneLine(lack.problem)}`);
      else if (lack === "no keychain") lines.push(`lacks ${its}, ${NO_KEYCHAIN}`);
      else lines.push(`lacks ${its}. ${lack === "nowhere" ? "" : `It is ${onlyInVariable(secret)} `}${await howToKeep(secret)}`);
    }
  }
  return lines;
}
