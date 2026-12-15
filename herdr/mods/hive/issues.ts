// Prints, as JSON, for the panel to draw, the open issues of a Linear team given
// by its key: `issues.ts LAB` prints `{ issues }`. With `--team` it asks whether
// Linear has a team of that key instead, and prints `{ team }`, with null for none.
// When it fails, its one line of stderr starts with `Error: `, and exits with 1.

import { openIssues, teamOf } from "../../../src/trackers/linear.ts";

/** What this prints for `args`. It throws what Linear or the keychain made of it. */
export async function answer(args: string[]): Promise<object> {
  const [first, second] = args;
  if (first === "--team") return { team: await teamOf(second ?? "") };
  if (first === undefined || first.startsWith("--")) throw new Error("It is given a team's key, such as LAB.");
  return { issues: await openIssues(first) };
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
