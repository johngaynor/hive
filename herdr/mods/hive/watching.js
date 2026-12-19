// How high the sidebar's Services section is, as the layout has it, what its
// icons say when hovered, and what the Services tab and the Web view say of what
// runs. It imports nothing of Herdr's, so that the tests can run it.

/** One row, with room above and below it for the button. Folded, three icons of 16, one above the other, with 8 between them and 10 above and below. It is the same in every state. */
export function heightOf(narrow) {
  return narrow ? 84 : 36;
}

/** What cards.ts says of the folder of a space with several repos, for the samples that `herdr-app check` draws. */
export const NO_REPO = "The space /Users/you/.hive/spaces/acme has more than one repo, so hive can't tell which one this is for:\n  api → /code/api\n  web → /code/web\nhive works from a space's folder only when the space has one repo. Run this from the main folder of the repo that you mean.";

/** How long Start reads as starting at most, in that section, the Services tab and the Web view. The panel sees what was started within five seconds. */
export const STARTS_MS = 10_000;
/** How long the Services tab and the Web view give a watch, a dispatcher or a hive web to end, and the Routines tab a routine, before Stop can be pressed again. A watch waits for its sessions and a dispatcher for its tests, and a second Ctrl-C has either quit without that. */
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
 * The watch's status, as the Services tab has it: its dot's colour in the theme, its words, its button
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
    const doing = `running since ${new Date(watch.running.since).toTimeString().slice(0, 5)}`;
    return runsLine(watch.running, presses, now, `${doing} · ${looked ?? "hasn't looked yet"}`, "its sessions");
  }
  if (isStarting(repo, presses, now)) return STARTING;
  return { color: "dim", words: ["off, so pull requests aren't looked at", ...(looked === null ? [] : [looked])].join(" · "), button: "Start", can: true, below: null, fault: false };
}

/**
 * The dispatcher's status, as the Services tab has it, in the form that watchLine gives. `dispatcher` is
 * what the panel last read of it, and undefined before the first look. `cant` is
 * why it can't be started from here, if so, and `name` the one that this computer
 * was given, if any.
 */
export function dispatcherLine(dispatcher, presses, now, { cant, name } = {}) {
  const none = { button: null, can: false, fault: false };
  if (dispatcher === undefined) return { ...none, color: "dim", words: "Looking…", below: null };
  const { running, problem } = dispatcher;
  if (problem) return { ...none, color: "ansi1", words: "unknown", below: `Couldn't read the dispatcher: ${problem}`, fault: true };
  if (running) return runsLine(running, presses, now, `running since ${whenOf(running.since, now)}`, "its tests to stop"); // It can run for days.
  if (isStarting("dispatcher", presses, now)) return STARTING;
  return { color: "dim", words: `off, so hive test runs the tests at once on ${name ?? "this Mac"}`, button: "Start", can: cant === undefined, below: cant ?? null, fault: false };
}

/**
 * The Web view's status, in the form that watchLine gives. `data` is what web.ts
 * last said, or null before it has. `cant` is why hive web can't be started from
 * here, if so. One that runs counts as running whether it answers or not, since
 * Stop is for it either way.
 */
export function webLine(data, presses, now, { cant } = {}) {
  const none = { button: null, can: false, fault: false };
  if (data === null) return { ...none, color: "dim", words: "Looking…", below: null };
  if (data.problem !== undefined) return { ...none, color: "ansi1", words: "unknown", below: `Couldn't tell whether hive web runs: ${data.problem}`, fault: true };
  if (data.state !== "off") return runsLine(data, presses, now, `running on port ${data.port} since ${whenOf(data.since, now)}`, "its answers"); // One from launchd runs for days.
  if (isStarting("web", presses, now)) return STARTING;
  return { color: "dim", words: "off, so the page for your phone isn't up", button: "Start", can: cant === undefined, below: cant ?? null, fault: false };
}

/** The status of a watch, a dispatcher or a hive web that runs, with `words` unless it is being stopped. `waits` is what it waits for before it ends. */
function runsLine(running, presses, now, words, waits) {
  const stop = presses.stops[keyOf(running)];
  if (stop && !stop.why && now - stop.at < STOPS_MS) return { color: "ansi2", words: "stopping…", button: "Stop", can: false, below: null, fault: false };
  const below = stop ? stop.why ?? `It hasn't stopped yet. Stop again ends it at once, without waiting for ${waits}.` : null;
  return { color: "ansi2", words, button: "Stop", can: true, below, fault: Boolean(stop?.why) };
}

const STARTING = { color: "ansi3", words: "starting…", button: "Start", can: false, below: null, fault: false };

function isStarting(of, presses, now) {
  return now - (presses.starts[of] ?? -Infinity) < STARTS_MS;
}

/** When a watch or a dispatcher did something, such as 14:31, with the day in front of it when that isn't today, such as Dec 14 14:31. */
export function whenOf(time, now) {
  const at = new Date(time);
  const clock = at.toTimeString().slice(0, 5);
  if (at.toDateString() === new Date(now).toDateString()) return clock;
  const [, month, day] = at.toDateString().split(" "); // It is such as Sun Dec 14 2025.
  return `${month} ${Number(day)} ${clock}`;
}

/** What hovering the watch's icon says after how it stands: why there is nothing to watch, or since when it runs, or what waits for it. `at` is as services.js has it. Empty before the first look. */
export function tipOf(at) {
  if (at === null) return "";
  if (at.problem) return at.problem;
  if (at.repo === null) return at.noRepo ?? "Open a terminal in a repo to watch it."; // That is why the space can't be used, when its folder is that of a space with several repos or none.
  const name = at.repo.split("/").at(-1);
  if (at.running) return `${name}, since ${startOf(at)}`;
  return `The pull requests of ${name} wait until it runs.`;
}

/** What hovering the dispatcher's icon says after how it stands: since when it runs, or what `hive test` does while it doesn't, with why it can't be started from here if so, or why that isn't known. `name` is the one that this computer was given, if any. Empty before the first look. */
export function dispatcherTip(at, name) {
  if (at === null) return "";
  if (at.problem) return at.problem;
  if (at.running) return `Since ${startOf(at)}`;
  return `hive test runs the tests at once on ${name ?? "this Mac"} until it runs.${at.cant ? ` ${at.cant}` : ""}`;
}

/** What hovering the icon of hive web says after how it stands: its port and since when it runs, or that the page for a phone isn't up, or why that isn't known. Empty before the first look. */
export function webTip(at) {
  if (at === null) return "";
  if (at.problem) return at.problem;
  if (at.running) return `Port ${at.running.port}, since ${startOf(at)}`;
  return "The page for your phone isn't up until it runs.";
}

/** When what runs was started, such as 14:02, and whether that was outside Herdr. */
function startOf({ running, tab }) {
  return `${new Date(running.since).toTimeString().slice(0, 5)}${tab === null ? ", outside Herdr" : ""}`;
}
