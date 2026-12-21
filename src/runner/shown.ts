// Which machines have shown that they can run tests, as
// ~/.hive/dispatcher/shown says, with one line for each: its name, a tab, and
// what it ran the tests with then, such as `Darwin 25.2.0, v24.3.0, just 1.43.0,
// git version 2.50.1`. A machine whose line differs now has shown nothing. Only
// the dispatcher writes the file. This computer is written as OWN. A name counts
// only as it is, unlike in off.ts, since no one types it here, and two users on
// one computer are two workers.

import { hiveFolder, read, save } from "../files.ts";
import { plain } from "../plain.ts";
import { dispatcherFile } from "./reach.ts";

/** The most of what a worker says that it runs the tests with that counts, in characters. */
const MOST = 300;

/** What a machine ran the tests with when it showed that it can, by the dispatcher's name for it. */
export type Shown = Map<string, string>;

/** What a worker says that it runs the tests with, as one plain line of limited length, since it can send anything. */
export function toolsIn(text: string): string {
  return [...plain(text.replace(/\s+/g, " ")).trim()].slice(0, MOST).join("").trim();
}

/** The machines in the text of the file. A line that can't be read is passed over. */
export function shownIn(text: string): Shown {
  return new Map(text.split("\n").flatMap((line) => {
    const [, name, tools] = /^([^\t]+)\t([^\t]+)$/.exec(line) ?? [];
    return name === undefined || tools === undefined ? [] : [[name, tools] as const];
  }));
}

/** The machines in the file, or none when there is no file or it can't be read. */
export function readShown(): Shown {
  try {
    return shownIn(read(dispatcherFile("shown")) ?? "");
  } catch {
    return new Map();
  }
}

/** Notes that the machine has shown it with those tools, in `shown` and in the file. When the file can't be written, it counts until the dispatcher ends. A machine that didn't say its tools is not noted, as no one could tell when they change. */
export function noteShown(shown: Shown, worker: string, tools: string): void {
  if (tools === "" || hasShown(shown, worker, tools)) return;
  shown.set(worker, tools);
  try {
    hiveFolder("dispatcher");
    save(dispatcherFile("shown"), [...shown].map(([name, line]) => `${name}\t${line}\n`).join(""));
  } catch {
    // Such as with a full disk. The next one that is noted writes it all.
  }
}

/** Whether the machine has shown that it can run tests with the tools that it has now. */
export function hasShown(shown: Shown, worker: string, tools: string): boolean {
  return tools !== "" && shown.get(worker) === tools;
}
