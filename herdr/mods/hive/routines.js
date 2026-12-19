// What the Routines tab says of each routine that runs on the repo you are in, and
// when its Stop can be pressed. It imports nothing of Herdr's, so that the tests
// can run it.
import { STOPS_MS, keyOf, whenOf } from "./watching.js";

/**
 * A row for each routine that runs: a key, since two can have one name, its name
 * and its words, whether its Stop can be pressed, and what is said below it, with
 * whether that is a fault. `running` is the routine itself, for Stop. `at` is what
 * the panel last read, which has no routines when an older cards.ts did, and
 * `presses` what was pressed, as seen.js has them.
 */
export function routineRows(at, presses, now) {
  return (at.routines?.running ?? []).map((running) => {
    const { name, since, ended, waiting } = running;
    const key = keyOf(running);
    const stop = presses.stops[key];
    if (stop && !stop.why && now - stop.at < STOPS_MS) return { key, name, running, words: "stopping…", can: false, below: null, fault: false };
    const words = [`since ${whenOf(since, now)}`, `${ended} ${ended === 1 ? "run" : "runs"} ended`];
    if (waiting !== null) words.push(`${waiting} ${waiting === 1 ? "waits" : "wait"}`);
    const below = stop ? stop.why ?? "It hasn't stopped yet. Stop interrupts it again." : null;
    return { key, name, running, words: words.join(" · "), can: true, below, fault: Boolean(stop?.why) };
  });
}
