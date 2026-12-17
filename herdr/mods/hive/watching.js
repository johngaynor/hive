// How high the Watch and Dispatcher sections are, as the layout has them, what
// each says when hovered, and what the Watch tab says of the watch. It imports
// nothing of Herdr's, so that the tests can run it.
//
// Each section is one row in every state, so that it never changes height. What
// would have been a line under the status is the tooltip of the status.

/** One row, with room above and below it for the buttons. */
export const ROW = 36;

/** `at` is what switch.js draws: null before the first look, else what runs, why that couldn't be read, and the repo when it is the watch. */
export function heightOf(_at, _narrow) {
  return ROW;
}

/** How long Start reads as starting at most, in those sections and the Watch tab. The panel sees what was started within five seconds. */
export const STARTS_MS = 10_000;
/** How long the Watch tab gives a watch to end, and the Dashboard a routine, before Stop can be pressed again. A watch waits for its sessions, and a second Ctrl-C has it quit without that. */
export const STOPS_MS = 20_000;

/** Tells a watch, a dispatcher or a routine from any other, as its pid and when it started, since a pid comes again. */
export function keyOf({ pid, since }) {
  return `${pid} ${since}`;
}

/** How long ago `since` was, in minutes, hours or days. */
export function age(since, now = Date.now()) {
  const minutes = Math.max(0, Math.floor((now - since) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h ${minutes % 60}m` : `${Math.floor(hours / 24)}d`;
}

/**
 * The Watch tab's status: its dot's colour in the theme, its words, its button
 * and whether that can be pressed, and what is said below it, with whether that
 * is a fault. `at` is what the panel last read, and `presses` what was pressed,
 * as seen.js has them. There is no button when there is nothing to start or
 * stop: before the first look, with no repo, and when the watch can't be read.
 */
export function watchLine(at, presses, now) {
  const { repo, watch, problem } = at;
  const none = { button: null, can: false, fault: false };
  if (problem) return { ...none, color: "ansi1", words: "unknown", below: `Couldn't read the watch: ${problem}`, fault: true }; // It comes first, since a first look that fails has no repo.
  if (repo === null) return { ...none, color: "dim", words: "no repo", below: tipOf(at) };
  if (!watch) return { ...none, color: "dim", words: "Looking…", below: null };
  // A watch that an older panel read says nothing of when it looked.
  const looked = watch.looked == null ? null : `looked ${now - watch.looked < 60_000 ? `${Math.max(0, Math.floor((now - watch.looked) / 1000))}s` : age(watch.looked, now)} ago`;
  if (watch.running) {
    const stop = presses.stops[keyOf(watch.running)];
    if (stop && !stop.why && now - stop.at < STOPS_MS) return { color: "ansi2", words: "stopping…", button: "Stop", can: false, below: null, fault: false };
    const doing = `running since ${new Date(watch.running.since).toTimeString().slice(0, 5)}`;
    const below = stop ? stop.why ?? "It hasn't stopped yet. Stop again ends it at once, without waiting for its sessions." : null;
    return { color: "ansi2", words: `${doing} · ${looked ?? "hasn't looked yet"}`, button: "Stop", can: true, below, fault: Boolean(stop?.why) };
  }
  if (now - (presses.starts[repo] ?? -Infinity) < STARTS_MS) return { color: "ansi3", words: "starting…", button: "Start", can: false, below: null, fault: false };
  return { color: "dim", words: ["off, so pull requests aren't looked at", ...(looked === null ? [] : [looked])].join(" · "), button: "Start", can: true, below: null, fault: false };
}

/** When a watch did something, such as 14:31, with the day in front of it when that isn't today, such as Dec 14 14:31. */
export function whenOf(time, now) {
  const at = new Date(time);
  const clock = at.toTimeString().slice(0, 5);
  if (at.toDateString() === new Date(now).toDateString()) return clock;
  const [, month, day] = at.toDateString().split(" "); // It is such as Sun Dec 14 2025.
  return `${month} ${Number(day)} ${clock}`;
}

/** What hovering the Watch section's status says: why there is nothing to watch, or since when it runs, or what waits for it. Empty before the first look. */
export function tipOf(at) {
  if (at === null) return "";
  if (at.problem) return at.problem;
  if (at.repo === null) return "Open a terminal in a repo to watch it.";
  const name = at.repo.split("/").at(-1);
  if (at.running) return `${name}, since ${startOf(at)}`;
  return `The pull requests of ${name} wait until it runs.`;
}

/** What hovering the Dispatcher section's status says: since when it runs, or what `hive test` does while it doesn't, or why that isn't known. `name` is the one that this computer was given, if any. Empty before the first look. */
export function dispatcherTip(at, name) {
  if (at === null) return "";
  if (at.problem) return at.problem;
  return at.running ? `Since ${startOf(at)}` : `hive test runs the tests at once on ${name ?? "this Mac"} until it runs.`;
}

/** When what runs was started, such as 14:02, and whether that was outside Herdr. */
function startOf({ running, tab }) {
  return `${new Date(running.since).toTimeString().slice(0, 5)}${tab === null ? ", outside Herdr" : ""}`;
}
