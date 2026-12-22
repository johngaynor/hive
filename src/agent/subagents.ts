// Names the subagents that a session's agent starts, by the description that
// the agent gave each. It also notes, in a file inside git's own folder, which of
// them a card's session has open, for the watch and the Herdr panel to show. The
// note goes when none is open, or the session ends.

import { rmSync } from "node:fs";
import { read, save } from "../files.ts";
import { fileOf } from "../git/git.ts";
import { isGoing, thisProcess } from "../lock.ts";
import { plain } from "../plain.ts";

/** The most characters of a name. */
const MOST = 40;

const SUBAGENTS = "hive-subagents.txt";

/** What a subagent is called where hive shows it: the first line of its description, cut to MOST characters and safe to print, or `unnamed` when it has none. */
export function subagentName(description: string | undefined): string {
  const characters = [...plain((description ?? "").trim()).split("\n")[0]!.trim()]; // Whole ones, so that the cut splits none.
  if (characters.length === 0) return "unnamed";
  return characters.length <= MOST ? characters.join("") : `${characters.slice(0, MOST - 1).join("")}…`;
}

/** A subagent that is open: its description, as subagentName has it, and when it started, in milliseconds since 1970. */
export interface Subagent {
  description: string;
  started: number;
}

/** The subagents that a session has open, in the order they started, and how many were started since none was last open. */
export interface OpenSubagents {
  count: number;
  open: Subagent[];
}

/** Notes that this process's session in `checkout` has these subagents open. */
export function noteSubagents(checkout: string, { count, open }: OpenSubagents): void {
  save(fileOf(checkout, SUBAGENTS), [thisProcess(), count, ...open.map((subagent) => JSON.stringify(subagent))].join("\n"));
}

/** Takes away the note of noteSubagents, once none is open. */
export function clearSubagents(checkout: string): void {
  rmSync(fileOf(checkout, SUBAGENTS), { force: true });
}

/** The subagents that the session in `checkout` has open, or null when no hive that is still going has any there, or that can't be told, or the note can't be read. */
export function readSubagents(checkout: string): OpenSubagents | null {
  const file = fileOf(checkout, SUBAGENTS);
  let text: string | null;
  try {
    text = read(file);
  } catch {
    return null; // Such as a folder in its place. The rest of the card's line is still to be shown.
  }
  if (text === null) return null;
  const [by = "", started = "", ...lines] = text.split("\n");
  const count = Number(started);
  const open = lines.flatMap((line) => subagentIn(line) ?? []);
  if (open.length === 0 || open.length < lines.length || !Number.isInteger(count) || count < open.length) return null;
  try {
    return isGoing(by) ? { count, open } : null;
  } catch {
    return null; // Such as an id that ps refuses, since an agent can write in git's folder.
  }
}

/** The subagent in a line of the note, or null when it holds none. Its description is made safe to print again, since an agent can write in git's folder. */
function subagentIn(line: string): Subagent | null {
  try {
    const { description, started } = JSON.parse(line) as Partial<Record<keyof Subagent, unknown>>;
    return typeof description === "string" && typeof started === "number" ? { description: subagentName(description), started } : null;
  } catch {
    return null;
  }
}

/** How many are open, such as `2 subagents`. */
export function subagentsCount({ open }: OpenSubagents): string {
  return `${open.length} ${open.length === 1 ? "subagent" : "subagents"}`;
}

/** How many are open and which, such as `2 subagents: Read for defects, Read for tests`, or `1 of 2 subagents left: Read for tests` once some have ended. */
export function subagentsText(subagents: OpenSubagents): string {
  return textOf(subagents, " left");
}

/** As subagentsText, for after `running`: `2 subagents: Read for defects, Read for tests`, or `1 of 2 subagents: Read for tests` once some have ended. */
export function subagentsRunning(subagents: OpenSubagents): string {
  return textOf(subagents, "");
}

/** How many are open and which. `left` is what follows how many once some have ended. */
function textOf(subagents: OpenSubagents, left: string): string {
  const { count, open } = subagents;
  const many = open.length === count ? subagentsCount(subagents) : `${open.length} of ${count} subagents${left}`;
  return `${many}: ${open.map(({ description }) => description).join(", ")}`;
}
