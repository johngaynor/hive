// Prints, as JSON, for the panel to draw, the open issues of the Linear teams given
// by their keys: `issues.ts LAB` prints `{ issues }`, and `issues.ts LAB WEB` those of
// both in one list. With `--team` it asks whether Linear has a team of that key
// instead, and prints `{ team }`, with null for none.
// When it fails, its one line of stderr starts with `Error: `, and exits with 1.

import { openIssues, teamOf } from "../../../src/trackers/linear.ts";
import type { OpenIssue } from "../../../src/trackers/linear.ts";

/** What this prints for `args`. It throws what Linear or the keychain made of it. */
export async function answer(args: string[]): Promise<object> {
  const [first, second] = args;
  if (first === "--team") return { team: await teamOf(second ?? "") };
  if (first === undefined || args.some((arg) => arg.startsWith("--"))) throw new Error("It is given a team's key, such as LAB.");
  return { issues: args.length === 1 ? await openIssues(first) : await issuesOfAll(args) };
}

/** The open issues of all the `teams`, the newest first. It fails, naming the team, when those of any can't be read: without them, an issue that one of them blocks would pass for one that can start. */
async function issuesOfAll(teams: string[]): Promise<OpenIssue[]> {
  const lists = await Promise.all(teams.map((team) => openIssues(team).catch((error: unknown) => {
    throw new Error(`${team}: ${reasonOf(error)}`);
  })));
  // By id, since an issue that is moved to another team between the two reads is in both.
  const issues = new Map(lists.flat().map((issue) => [issue.id, issue]));
  return [...issues.values()].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

/** A reason is one line, so that the panel can take it from stderr. */
export function reasonOf(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).split("\n").map((line) => line.trim()).filter(Boolean).join(" ");
}

if (import.meta.main) {
  try {
    console.log(JSON.stringify(await answer(process.argv.slice(2))));
  } catch (error) {
    console.error(`Error: ${reasonOf(error)}`);
    process.exit(1);
  }
}
