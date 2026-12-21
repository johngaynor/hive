// Notes, in a file inside git's own folder, that a card waits for a slot to bring
// up its services and where it stands in line, for the watch and the Herdr panel
// to show. It goes when the card's worktree does.

import { rmSync, statSync } from "node:fs";
import { read, save } from "../files.ts";
import { fileOf } from "../git/git.ts";
import { isGoing, thisProcess } from "../lock.ts";

const SERVICES_WAIT = "hive-services-wait.txt";

/** Notes that this process waits to bring up the services of the card in `checkout`, and where it stands, such as `waiting for services, 2nd in line`. */
export function noteServicesWait(checkout: string, doing: string): void {
  save(fileOf(checkout, SERVICES_WAIT), `${thisProcess()}\n${doing}`);
}

/** Takes away the note of noteServicesWait, once the card waits no more. */
export function clearServicesWait(checkout: string): void {
  rmSync(fileOf(checkout, SERVICES_WAIT), { force: true });
}

/** Where the card in `checkout` stands as it waits to bring up its services, and since when, or null when no hive that is still going waits for them. */
export function readServicesWait(checkout: string): { doing: string; since: Date } | null {
  const file = fileOf(checkout, SERVICES_WAIT);
  const text = read(file);
  if (text === null) return null;
  const [by = "", doing = ""] = text.split("\n");
  const since = statSync(file, { throwIfNoEntry: false })?.mtime;
  if (since === undefined || doing === "" || !isGoing(by)) return null;
  return { doing, since };
}
