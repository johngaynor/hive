// Which events the notifier sends to the paired chat, as `~/.hive/notify` says,
// which the human can edit by hand. The notifier reads it on each pass, so a
// change applies from the next event. The switches decide only what is sent:
// the buttons and replies of a message already sent act whatever they say.

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { HiveError } from "../error.ts";
import type { EventName } from "../card/events.ts";
import { hiveFolder, save } from "../files.ts";

/** Whether each event is sent when the file isn't there, or can't be told. A Record, so that the compiler checks that every event is here. */
const DEFAULTS: Record<EventName, boolean> = {
  "started": false,
  "needs-human": true,
  "failed": true,
  "pr-opened": false,
  "waiting-on-you": true,
  "limit-wait": true,
  "cant-rent": true,
  "cant-start": true,
  "merged": false,
  "routine-ended": false,
};

/** Every event, in the order the file is written in. */
export const EVENT_NAMES = Object.keys(DEFAULTS) as EventName[];

/** The file in which the user can say which events are sent, by hand. */
function notifyFile(): string {
  return path.join(homedir(), ".hive", "notify");
}

/** The events that are on, and why the file couldn't be followed, or null when it could. */
interface Switches {
  on: Set<EventName>;
  problem: string | null;
}

const defaults = (): Set<EventName> => new Set(EVENT_NAMES.filter((name) => DEFAULTS[name]));

const isEventName = (name: string): name is EventName => Object.hasOwn(DEFAULTS, name);

/** The events that the file switches on: one name on each line, with blank lines and lines that start with # passed over. With no file, the defaults. When the file can't be read or names no event on a line, the defaults, with why. */
export function readSwitches(): Switches {
  const file = notifyFile();
  const fallBack = (wrong: string): Switches => ({
    on: defaults(),
    problem: `${file} ${wrong}, so the notifier sends the defaults: ${EVENT_NAMES.filter((name) => DEFAULTS[name]).join(", ")}. Put there the events to send, one on each line, from: ${EVENT_NAMES.join(", ")}.`,
  });
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { on: defaults(), problem: null };
    return fallBack(`can't be read: ${(error as Error).message}`);
  }
  const on = new Set<EventName>();
  for (const line of text.split("\n").map((line) => line.trim())) {
    if (line === "" || line.startsWith("#")) continue;
    if (!isEventName(line)) return fallBack(`has a line that names no event: ${JSON.stringify(line)}`);
    on.add(line);
  }
  return { on, problem: null };
}

/** Has the file switch on the events in `on`, and no others, from the notifier's next pass. It throws a HiveError when it can't be saved. */
export function saveSwitches(on: Set<EventName>): void {
  const file = notifyFile();
  try {
    hiveFolder();
    save(file, EVENT_NAMES.filter((name) => on.has(name)).map((name) => `${name}\n`).join(""));
  } catch (error) {
    throw new HiveError(`Which events the notifier sends can't be saved in ${file}: ${(error as Error).message}`);
  }
}
