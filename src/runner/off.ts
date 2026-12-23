// Which machines are switched off for test runs, as ~/.hive/dispatcher/off
// says, with one name on each line. The dispatcher gives such a machine no new
// runs, and its worker stays up. Only the user of this computer can write that
// folder, so no worker can switch a machine. This computer is written as OWN,
// so that naming it later changes nothing, and the others by the name that the
// dispatcher lists, which are compared with bare().
//
// Beside it, ~/.hive/dispatcher/held names the machines that the dispatcher
// itself holds, since runs failed there before any test, in the same form. The
// dispatcher adds a name, and hive machine on takes it out. A hold is of one
// worker, by workerKey(), since two users on one computer are two workers, of
// which one may run tests well. The command finds it with bare() all the same.
//
// Giving a rented machine back takes its name out of both files, and so does
// renting one, since the new machine is another computer than the one that was
// switched off or held.

import { HiveError } from "../error.ts";
import { hiveFolder, read, save } from "../files.ts";
import { quoted } from "../plain.ts";
import { OWN, bare, dispatcherFile, isOwnName, ownNameOrOwn, shownName, workerKey } from "./reach.ts";
import { standsHere } from "./stands.ts";

/** The file as it is now, or empty when there is none. */
export function offText(): string {
  return read(dispatcherFile("off")) ?? "";
}

/** The file of the machines that the dispatcher holds as it is now, or empty when there is none. */
export function heldText(): string {
  return read(dispatcherFile("held")) ?? "";
}

/** The names of the machines that are switched off. It throws a HiveError when the file can't be read. */
export function offNames(): string[] {
  try {
    return namesIn(offText());
  } catch (error) {
    throw new HiveError(`Which machines are switched off can't be told, since ${dispatcherFile("off")} can't be read: ${(error as Error).message}`);
  }
}

/** The names of the machines that are held. It throws a HiveError when the file can't be read, which says that of the machine `which`. */
export function heldNames(which = "it"): string[] {
  try {
    return namesIn(heldText());
  } catch (error) {
    throw new HiveError(`Whether ${which} is held can't be told, since ${dispatcherFile("held")} can't be read: ${(error as Error).message}`);
  }
}

/** Takes the name of a machine that is about to be rented, or that was given back, out of the files of those that are switched off and held, and tells `says` of each file that had it. It throws a HiveError when a file can't be read, having changed nothing, or can't be saved. It waits for nothing in between, since several machines are rented at the same time. */
export function freeForNew(name: string, says: (line: string) => void): void {
  const [off, held] = [offNames(), heldNames(name)];
  const takeOut = (file: "off" | "held", names: string[], line: string) => {
    const left = names.filter((one) => !isOffIn([one], name));
    if (left.length === names.length) return;
    try {
      saveNames(file, left);
    } catch (error) {
      throw new HiveError(`${name} is still ${file === "off" ? "switched off" : "held"}, since ${dispatcherFile(file)} can't be saved: ${(error as Error).message}`);
    }
    says(line);
  };
  takeOut("off", off, `${name} was switched off for test runs, and is switched on for the new machine.`);
  takeOut("held", held, `${name} was held, since runs had failed on it before any test started, and is free for the new machine.`);
}

/** Adds the workers to the file of those that are held, as it is now, so that a name that was just taken out stays out. One that is there under another form of its name isn't added. Gives back the file's new text. */
export function keepHeld(workers: string[]): string {
  const names = namesIn(heldText());
  for (const worker of workers) if (!isHeldIn(names, worker)) names.push(worker);
  return saveNames("held", names);
}

/** Whether that worker is one of those names of the machines that are held. */
export function isHeldIn(names: string[], worker: string): boolean {
  return names.some((name) => workerKey(name) === workerKey(worker));
}

function saveNames(file: "off" | "held", names: string[]): string {
  const text = names.map((name) => `${name.replace(/^[#\\]/, "\\$&")}\n`).join("");
  hiveFolder("dispatcher");
  save(dispatcherFile(file), text);
  return text;
}

/** The names in that text, with blank lines and those that start with # passed over. A worker can choose a name that starts with #, so saveNames puts a \ before that one, and before one that starts with \. */
export function namesIn(text: string): string[] {
  return text.split("\n").map((line) => line.trim()).filter((line) => line !== "" && !line.startsWith("#")).map((line) => line.replace(/^\\/, ""));
}

/** Whether the worker of that name is one of those names, such as of the machines that are switched off, whichever user it has. */
export function isOffIn(names: string[], worker: string): boolean {
  if (worker === OWN) return names.includes(OWN);
  return names.some((name) => name !== OWN && bare(name) === bare(worker));
}

/** How a machine is named in a command that the human is told to run. A worker chooses its own name, so one with anything that a shell could take for more is quoted, for any shell. */
export function asArgument(name: string): string {
  if (name === OWN) return `"${name}"`;
  return /^[\w@%+:,./-]+$/.test(name) ? name : quoted(name);
}

/** Switches the machine that the user named off or on for test runs, where on also ends a hold, and says what it did. It throws a HiveError when no machine has that name. */
export async function switchMachine(given: string, off: boolean): Promise<string> {
  const stands = await standsHere();
  const names = namesIn(offText());
  let held: string[] = [];
  let unread = "";
  try {
    held = namesIn(heldText());
  } catch (error) { // The machine can be switched all the same.
    unread = `\nWhether it is held can't be told, since ${dispatcherFile("held")} can't be read: ${(error as Error).message}`;
  }
  const name = nameOf(given, [...names, ...held], stands === null ? null : stands.machines.slice(1).map(({ name }) => name), unread);
  const shown = shownName(name);
  const was = isOffIn(names, name);
  const without = (all: string[]) => all.filter((one) => !isOffIn([one], name));
  if (was !== off) saveNames("off", off ? [...names, name] : without(names));
  const freed = off ? [] : held.filter((one) => isOffIn([one], name));
  if (freed.length > 0) saveNames("held", without(held));
  const said = freed.length > 0 ? freed.map((one) => `${shownName(one)} gets test runs again. It was held, since 2 runs had failed on it before any test started.`).join("\n") : was === off ? `${shown} was switched ${off ? "off" : "on"} for test runs already.` : off ? `${shown} is switched off for test runs. The dispatcher gives it no new runs, and a run that it has goes on to its end.` : `${shown} is switched on for test runs.`;
  return `${said}${off ? "" : unread}${stands === null ? "\nNo dispatcher is running, so this counts once one runs." : ""}`;
}

/** The name under which the machine is kept: OWN for this computer, and the dispatcher's own name for another. `names` are those that are switched off or held, and `others` are the names that the dispatcher lists beside this computer, or null when none runs. `unread` says that those that are held couldn't be read, or is empty, since the machine may be one of them. */
function nameOf(given: string, names: string[], others: string[] | null, unread: string): string {
  if (given === OWN || isOwnName(given)) return OWN;
  const found = [...(others ?? []), ...names.filter((name) => name !== OWN)].find((name) => bare(name) === bare(given));
  if (found !== undefined) return found;
  const own = ownNameOrOwn();
  if (others === null) throw new HiveError(`No dispatcher is running, so only this computer can be named: ${own}.${unread}`);
  throw new HiveError(`The dispatcher has no machine called ${given}. It has: ${[own, ...others].join(", ")}.${unread}`);
}
