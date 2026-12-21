// Which machines are switched off for test runs, as ~/.hive/dispatcher/off
// says, with one name on each line. The dispatcher gives such a machine no new
// runs, and its worker stays up. Only the user of this computer can write that
// folder, so no worker can switch a machine. This computer is written as OWN,
// so that naming it later changes nothing, and the others by the name that the
// dispatcher lists, which are compared with bare().

import { HiveError } from "../error.ts";
import { hiveFolder, read, save } from "../files.ts";
import { OWN, bare, dispatcherFile, isOwnName, ownNameOrOwn, shownName } from "./reach.ts";
import { standsHere } from "./stands.ts";

/** The file as it is now, or empty when there is none. */
export function offText(): string {
  return read(dispatcherFile("off")) ?? "";
}

/** The names in that text, with blank lines and those that start with # passed over. */
export function namesIn(text: string): string[] {
  return text.split("\n").map((line) => line.trim()).filter((line) => line !== "" && !line.startsWith("#"));
}

/** Whether the worker of that name is switched off, by those names. */
export function isOffIn(names: string[], worker: string): boolean {
  if (worker === OWN) return names.includes(OWN);
  return names.some((name) => name !== OWN && bare(name) === bare(worker));
}

/** How a machine is named in a command, in quotes when it has a space, as this Mac does. */
export function asArgument(name: string): string {
  return name.includes(" ") ? `"${name}"` : name;
}

/** Switches the machine that the user named off or on for test runs, and says what it did. It throws a HiveError when no machine has that name. */
export async function switchMachine(given: string, off: boolean): Promise<string> {
  const stands = await standsHere();
  const names = namesIn(offText());
  const name = nameOf(given, names, stands === null ? null : stands.machines.slice(1).map(({ name }) => name));
  const shown = shownName(name);
  const was = isOffIn(names, name);
  if (was !== off) {
    const now = off ? [...names, name] : names.filter((one) => !isOffIn([one], name));
    hiveFolder("dispatcher");
    save(dispatcherFile("off"), now.map((one) => `${one}\n`).join(""));
  }
  const said = was === off ? `${shown} was switched ${off ? "off" : "on"} for test runs already.` : off ? `${shown} is switched off for test runs. The dispatcher gives it no new runs, and a run that it has goes on to its end.` : `${shown} is switched on for test runs.`;
  return stands === null ? `${said}\nNo dispatcher is running, so this counts once one runs.` : said;
}

/** The name under which the machine is kept: OWN for this computer, and the dispatcher's own name for another. `others` are the names that the dispatcher lists beside this computer, or null when none runs. */
function nameOf(given: string, names: string[], others: string[] | null): string {
  if (given === OWN || isOwnName(given)) return OWN;
  const found = [...(others ?? []), ...names.filter((name) => name !== OWN)].find((name) => bare(name) === bare(given));
  if (found !== undefined) return found;
  const own = ownNameOrOwn();
  if (others === null) throw new HiveError(`No dispatcher is running, so only this computer can be named: ${own}.`);
  throw new HiveError(`The dispatcher has no machine called ${given}. It has: ${[own, ...others].join(", ")}.`);
}
