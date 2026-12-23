// Drops the old lines of a file of the dispatcher that gets a line for each thing
// that it keeps, such as load.jsonl and scaler.jsonl.

import { save } from "../files.ts";
import { dispatcherFile } from "./reach.ts";

const DAY = 24 * 60 * 60_000;

/** Drops the lines that are older than so many days, and the damaged ones with them, which `readAll` leaves out. With no old one, it leaves the file alone. It throws when the file can't be read or written, which is then as it was. */
function dropOld(file: string, days: number, readAll: () => { time: string }[], now: number): void {
  const lines = readAll();
  const left = lines.filter(({ time }) => Date.parse(time) >= now - days * DAY);
  if (left.length < lines.length) save(file, left.map((line) => `${JSON.stringify(line)}\n`).join(""));
}

/**
 * Drops the lines of the file that are older than so many days, and gives what the
 * dispatcher calls with the time as often as it likes, which drops them again once
 * the clock is on another day, in UTC. `readAll` reads the lines, and throws when
 * the file can't be read. `says` is told why they can't be dropped once, until they
 * could be or the reason is another.
 */
export function openDrop(name: Parameters<typeof dispatcherFile>[0], days: number, readAll: () => { time: string }[], says: (text: string) => void): (now: number) => void {
  /** The day of the last try to drop the old lines, also of one that failed. */
  let tried: number | null = null;
  let undropped: string | null = null;
  const dropDaily = (now: number) => {
    const day = Math.floor(now / DAY);
    if (day === tried) return;
    tried = day;
    const file = dispatcherFile(name);
    try {
      dropOld(file, days, readAll, now);
      undropped = null;
    } catch (error) {
      const why = (error as Error).message;
      if (why !== undropped) says(`The lines of ${file} that are older than ${days} days can't be dropped: ${why}. The dispatcher tries again once a day, and the file grows until it can.`);
      undropped = why;
    }
  };
  dropDaily(Date.now());
  return dropDaily;
}
