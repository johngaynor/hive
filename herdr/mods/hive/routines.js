// What the Dashboard says of each routine that runs on the repo you are in. It
// imports nothing of Herdr's, so that the tests can run it.
import { whenOf } from "./watching.js";

/** A row for each routine that runs: a key, since two can have one name, its name and its words. `at` is what the panel last read, which has no routines when an older cards.ts did. */
export function routineRows(at, now) {
  return (at.routines?.running ?? []).map(({ name, pid, since, ended, waiting }) => {
    const words = [`since ${whenOf(since, now)}`, `${ended} ${ended === 1 ? "run" : "runs"} ended`];
    if (waiting !== null) words.push(`${waiting} ${waiting === 1 ? "waits" : "wait"}`);
    return { key: String(pid), name, words: words.join(" · ") };
  });
}
