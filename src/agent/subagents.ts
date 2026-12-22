// Names the subagents that a session's agent starts, by the description that
// the agent gave each.

import { plain } from "../plain.ts";

/** The most characters of a name. */
const MOST = 40;

/** What a subagent is called where hive shows it: the first line of its description, cut to MOST characters and safe to print, or `unnamed` when it has none. */
export function subagentName(description: string | undefined): string {
  const characters = [...plain((description ?? "").trim()).split("\n")[0]!.trim()]; // Whole ones, so that the cut splits none.
  if (characters.length === 0) return "unnamed";
  return characters.length <= MOST ? characters.join("") : `${characters.slice(0, MOST - 1).join("")}…`;
}
