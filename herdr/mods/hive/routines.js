// What the Routines tab says of each routine that can be started on the repo you
// are in, and when its Start can be pressed, and of each routine that runs there,
// and when its Stop can be pressed. It imports nothing of Herdr's, so that the
// tests can run it.
import { pressKey } from "./starting.js";
import { STOPS_MS, keyOf, whenOf } from "./watching.js";

/**
 * Whether a routine's Start can be pressed, whether it is starting, and why its
 * last start failed, or null. `press` is the last press of its Start, if there
 * was one: once hive do has ended, it has when that `ended`, and `why` if it
 * failed. Start can be pressed again as soon as hive do has ended, since two of a
 * routine can run at once.
 */
export function startState(press) {
  if (press === undefined) return { can: true, starting: false, why: null };
  if (press.ended === undefined) return { can: false, starting: true, why: null };
  return { can: true, starting: false, why: press.why ?? null };
}

/**
 * A row for each routine that can be started on the repo that was read as `at`,
 * in the order hive do lists them: its name, what it does, and how its Start
 * stands, as startState says. `starts` has the presses of Start by pressKey, of
 * the repo and the routine's name. With `cant`, why no routine can be started
 * now, none has a Start that can be pressed.
 */
export function startRows(at, starts, cant) {
  return (at.routines?.can ?? []).map(({ name, description }) => {
    const state = startState(starts.get(pressKey(at.repo, name)));
    return { name, description, ...state, can: state.can && cant === null };
  });
}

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
