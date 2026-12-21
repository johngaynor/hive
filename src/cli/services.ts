// The hive services command: says which services the repo's hive.yaml names,
// and the Compose file that would run them.

import { worktreesOf } from "../git/worktree.ts";
import { readRepo } from "../spec/commands.ts";
import { RECIPES, composeFile, serviceAddresses, serviceLines } from "../services/services.ts";
import { checkout } from "./out.ts";

/** Lists the services that the hive.yaml of the repo this is in names, as comments, then the Compose file that would run them in this checkout, so that all of it can be saved as that file. */
export function services(): string {
  const here = checkout();
  const { repo } = worktreesOf(here);
  const { services: named } = readRepo(repo);
  if (Object.keys(named).length === 0) return `The hive.yaml of ${repo} names no service. Name each one under services, with its recipe: ${RECIPES.join(", ")}.`;
  const lines = serviceLines(named).map((line) => `#   ${line}`);
  const { hosts, why } = serviceAddresses();
  if (why !== undefined) console.error(why); // Not with the rest, which is the Compose file as it stands.
  const [loopback, ...others] = hosts;
  const also = others.length === 0 ? "" : `, a command service's also on ${others.join(" and ")}`;
  const note = `# The Compose file that hive would run for them, with each port published on ${loopback}${also}, and each host port left to Docker:`;
  return [`# The services that the hive.yaml of ${repo} names:`, ...lines, note, composeFile(named, here, hosts).trimEnd()].join("\n");
}
