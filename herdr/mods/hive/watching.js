// What the icons of the tile Services and the bar's lights at Thin say when hovered, how the watches stand for
// the button of the bar's Services widget and, with ALL chosen, for each space's row in
// that tile and for all of them together, and what the settings say of the notifier.
// It imports nothing of Herdr's, so that the tests can run it.

/** What cards.ts says of the folder of a space with several repos, for the samples that `herdr-app check` draws. */
export const NO_REPO = "The space /Users/you/.hive/spaces/acme has more than one repo, so hive can't tell which one this is for:\n  api → /code/api\n  web → /code/web\nhive works from a space's folder only when the space has one repo. Run this from the main folder of the repo that you mean.";

/** How the watches of such a space's repos can stand, as cards.ts gives them, for those samples too: only some run, and one can't be read. */
export const SOME_WATCHED = [{ name: "api", running: true, process: { pid: 7, since: new Date(2026, 0, 5, 14, 2).getTime() }, why: null }, { name: "web", running: false, process: null, why: null }];
export const ONE_UNREAD = [...SOME_WATCHED, { name: "docs", running: null, process: null, why: "EISDIR: illegal operation on a directory, read" }];

/** How long a Start counts as starting at most, which dims the button of the bar's Services widget and that of a space's row in the tile Services, in which the service's icon in that tile and its light in the bar at Thin take no click, and which the settings say of the notifier. The panel sees what was started within five seconds. */
export const STARTS_MS = 10_000;
/** How long a Stop counts as pressed. After that, Stop on a routine in the view Routines and in a space's row in the tile Services can be pressed again, the settings say that a notifier hasn't stopped yet, and for the watches, it no longer dims the button of a bar that Herdr has made anew since. The bar's button that was pressed stays dimmed until what it stopped has ended, and an icon of the tile Services and a light of the bar at Thin take no click until then, wherever Stop was pressed. */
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

/** How long ago a watch looked, at `looked`, such as 20s ago under a minute, and else as `age` has it, such as 3m ago or 3h 5m ago. The bar's Services widget says it. */
export function lookedAgo(looked, now) {
  return `${now - looked < 60_000 ? `${Math.max(0, Math.floor((now - looked) / 1000))}s` : age(looked, now)} ago`;
}

/**
 * The watch's status, whose button services.js goes by in the folder of a space with several repos, and for a press under way also for one repo: its dot's colour in the theme, its words, its button
 * and whether that can be pressed, and what is said below it, with whether that
 * is a fault. `at` is what the panel last read, and `presses` what was pressed,
 * as seen.js has them. There is no button when there is nothing to start or
 * stop: before the first look, with no repo, and when the watch can't be read.
 * In the folder of a space with several repos, it is for the watches of all of them.
 */
export function watchLine(at, presses, now) {
  const { repo, watch, watches, across, problem } = at;
  const none = { button: null, can: false, fault: false };
  if (problem) return { ...none, color: "ansi1", words: "unknown", below: `Couldn't read the watch: ${problem}`, fault: true }; // It comes first, since a first look that fails has no repo.
  if (watches) return spaceLine(watches, across, presses, now);
  if (repo === null) return { ...none, color: "dim", words: "no repo", below: tipOf(at) };
  if (!watch) return { ...none, color: "dim", words: "Looking…", below: null };
  // A watch that an older panel read says nothing of when it looked.
  const looked = watch.looked == null ? null : `looked ${lookedAgo(watch.looked, now)}`;
  if (watch.running) {
    const doing = `running since ${new Date(watch.running.since).toTimeString().slice(0, 5)}`;
    return runsLine(watch.running, presses, now, `${doing} · ${looked ?? "hasn't looked yet"}`, "It hasn't stopped yet. Stop again ends it at once, without waiting for its sessions.");
  }
  if (isStarting(repo, presses, now)) return STARTING;
  return { color: "dim", words: ["off, so pull requests aren't looked at", ...(looked === null ? [] : [looked])].join(" · "), button: "Start", can: true, below: null, fault: false };
}

/**
 * The status of the `watches` of a space with several repos, in the form that watchLine gives. `across`
 * has the space's folder, which a Start there is noted by, and the command that it runs. The button is
 * Stop when each repo has a watch, and also while one that was told to stop still runs, though others
 * have ended. There is none while a watch can't be read, or what an older panel read lacks what a press needs.
 */
function spaceLine(watches, across, presses, now) {
  const { words, color, below: unread } = spaceWatch(watches);
  const line = { color, words, button: null, can: false, below: unread, fault: unread !== null };
  if (unread !== null) return line;
  const on = watches.filter(({ running }) => running);
  if (on.some(({ process }) => !process)) return line;
  const told = on.map(({ name, process }) => ({ name, stop: presses.stops[keyOf(process)] })).filter(({ stop }) => stop);
  if (told.length > 0) {
    const refused = told.filter(({ stop }) => stop.why);
    const waiting = told.filter(({ stop }) => !stop.why && now - stop.at < STOPS_MS);
    const late = told.filter((one) => !refused.includes(one) && !waiting.includes(one)).map(({ name }) => name);
    const says = [...refused.map(({ name, stop }) => `${name}: ${stop.why}`), ...(late.length > 0 ? [lateText(late)] : [])];
    const stopping = waiting.length > 0;
    return { ...line, ...(stopping ? { color: "ansi3", words: "stopping…" } : {}), button: "Stop", can: !stopping, below: says.length > 0 ? says.join("\n") : null, fault: refused.length > 0 };
  }
  if (on.length === watches.length) return { ...line, button: "Stop", can: true };
  if (!across?.watch) return line;
  if (isStarting(across.folder, presses, now)) return STARTING;
  return { ...line, button: "Start", can: true };
}

/** That the watches of the repos with these names haven't ended yet, and what Stop does to them now. */
function lateText(names) {
  if (names.length === 1) return `The watch of ${names[0]} hasn't stopped yet. Stop again ends it at once, without waiting for its sessions.`;
  return `The watches of ${listed(names)} haven't stopped yet. Stop again ends them at once, without waiting for their sessions.`;
}

/**
 * Whether every repo of a space with several has a watch, from its `watches`, as
 * cards.ts gives them: the words, which name each repo that has none, their colour
 * in the theme, and why for each repo whose watch can't be read, or null when all can.
 */
export function spaceWatch(watches) {
  const off = watches.filter(({ running }) => running === false);
  const unread = watches.filter(({ running }) => running === null);
  const named = (repos) => listed(repos.map(({ name }) => name));
  if (unread.length > 0) {
    const words = [...(off.length > 0 ? [`no watch for ${named(off)}`] : []), `unknown for ${named(unread)}`].join(", ");
    return { words, color: "ansi1", below: unread.map(({ name, why }) => `Couldn't read the watch of ${name}: ${why}`).join("\n") };
  }
  if (off.length === 0) return { words: "watch on", color: "ansi2", below: null };
  if (off.length === watches.length) return { words: "watch off", color: "dim", below: null };
  return { words: `no watch for ${named(off)}`, color: "blocked", below: null };
}

/**
 * How the watches of a space stand while ALL is chosen, in the form that watchLine gives, for its row in the tile Services.
 * The row is one of `rows` of watchesSeen in all-spaces.js, and `problem` why the whole read failed, or undefined. That is said
 * once for all rows, and so not here.
 */
export function rowLine({ watches, watch, why }, problem, presses, now) {
  const unknown = { color: "ansi1", words: "unknown", button: null, can: false, below: null, fault: true };
  if (problem !== undefined) return unknown;
  if (why !== null) return { ...unknown, below: why };
  return spaceLine(watches, watch && { folder: watch.folder, watch: watch.start }, presses, now);
}

/**
 * How the watches of every space stand together, from what watchesSeen in all-spaces.js gives: the colour in the theme,
 * whether that is `unknown`, as when one can't be read, and the tip, which has a line for each space, or with none, the one
 * on the spaces on other computers, if any. What was pressed doesn't count.
 */
export function everyWatch({ read, rows, elsewhere, problem }) {
  const tipOf = (wordsOf) => rows.map((row) => `${row.name}: ${wordsOf(row)}`);
  if (problem !== undefined) return { color: "ansi1", unknown: true, tip: [unreadWatches(problem), ...tipOf(() => "unknown")].join("\n") };
  if (!read) return { color: "dim", unknown: false, tip: "Looking…" };
  if (rows.length === 0) return { color: "dim", unknown: false, tip: elsewhere ?? "No repo" };
  const all = rows.flatMap(({ watches }) => watches);
  const unknown = rows.some(({ why }) => why !== null) || all.some(({ running }) => running === null);
  const tip = tipOf(({ why, watches }) => (why === null ? spaceWatch(watches).words : "unknown")).join("\n");
  return { color: unknown ? "ansi1" : spaceWatch(all).color, unknown, tip };
}

/** That the read of the watches of every space failed as one, and why. */
export const unreadWatches = (problem) => `Couldn't read the watches: ${problem}`;

/** The words of a list, such as `api, docs and web`. */
export function listed(all) {
  return all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)}` : all.join("");
}

/**
 * The notifier's status, as the settings have it, in the form that watchLine gives. `notifier` is
 * what the panel last read of it, and undefined before the first look. `cant` is
 * why it can't be started from here, if so.
 */
export function notifierLine(notifier, presses, now, { cant } = {}) {
  const none = { button: null, can: false, fault: false };
  if (notifier === undefined) return { ...none, color: "dim", words: "Looking…", below: null };
  const { running, problem } = notifier;
  if (problem) return { ...none, color: "ansi1", words: "unknown", below: `Couldn't read the notifier: ${problem}`, fault: true };
  if (running) return runsLine(running, presses, now, `running since ${whenOf(running.since, now)}`, "It hasn't stopped yet."); // It can run for days. The button that was pressed stays dimmed until it has ended, so this says nothing of another Stop.
  if (isStarting("notifier", presses, now)) return STARTING;
  return { color: "dim", words: "off, so nothing reads what is sent to the bot", button: "Start", can: cant === undefined, below: cant ?? null, fault: false };
}

/** The status of a watch or a notifier that runs, with `words` unless it is being stopped. `late` is said below them when it still runs a while after a Stop. */
function runsLine(running, presses, now, words, late) {
  const stop = presses.stops[keyOf(running)];
  if (stop && !stop.why && now - stop.at < STOPS_MS) return { color: "ansi2", words: "stopping…", button: "Stop", can: false, below: null, fault: false };
  const below = stop ? stop.why ?? late : null;
  return { color: "ansi2", words, button: "Stop", can: true, below, fault: Boolean(stop?.why) };
}

const STARTING = { color: "ansi3", words: "starting…", button: "Start", can: false, below: null, fault: false };

/** Whether `of`, as switch.js's noteStart has that, was told to start less than STARTS_MS ago. */
export function isStarting(of, presses, now) {
  return now - (presses.starts[of] ?? -Infinity) < STARTS_MS;
}

/** When a notifier or a routine was started or a routine ended, such as 14:31, with the day in front of it when that isn't today, such as Dec 14 14:31. */
export function whenOf(time, now) {
  const at = new Date(time);
  const clock = at.toTimeString().slice(0, 5);
  if (at.toDateString() === new Date(now).toDateString()) return clock;
  const [, month, day] = at.toDateString().split(" "); // It is such as Sun Dec 14 2025.
  return `${month} ${Number(day)} ${clock}`;
}

/** What hovering the watch's icon says after how it stands: why there is nothing to watch, or since when it runs, or what waits for it. `at` is as services.js has it. Empty before the first look, and in the folder of a space with several repos, whose watches spaceWatch has the words for, unless one can't be read. */
export function tipOf(at) {
  if (at === null) return "";
  if (at.problem) return at.problem;
  if (at.watches) return spaceWatch(at.watches).below ?? "";
  if (at.repo === null) return at.noRepo ?? "Open a terminal in a repo to watch it."; // That is why the space can't be used, when its folder is that of a space that hive can't use, such as one with no repo.
  const name = at.repo.split("/").at(-1);
  if (at.running) return `${name}, since ${startOf(at)}`;
  return `The pull requests of ${name} wait until it runs.`;
}

/** What hovering the dispatcher's icon says after how it stands: since when it runs, or where alone `hive test` can run the tests while it doesn't, with why it can't be started from here if so, or why that isn't known. `name` is the one that this computer was given, if any. Empty before the first look. */
export function dispatcherTip(at, name) {
  if (at === null) return "";
  if (at.problem) return at.problem;
  if (at.running) return `Since ${startOf(at)}`;
  return `hive test can run the tests only on ${name ?? "this Mac"} until it runs.${at.cant ? ` ${at.cant}` : ""}`;
}

/** What hovering the notifier's icon says after how it stands, as dispatcherTip does. */
export function notifierTip(at) {
  if (at === null) return "";
  if (at.problem) return at.problem;
  if (at.running) return `Since ${startOf(at)}`;
  return `The bot's chats are read by nothing until it runs.${at.cant ? ` ${at.cant}` : ""}`;
}

/** What hovering the icon of hive remote says after how it stands, as notifierTip does, but never why it can't be started from here, since the panel starts none. */
export function remoteTip(at) {
  if (at === null) return "";
  if (at.problem) return at.problem;
  if (at.running) return `Since ${startOf(at)}`;
  return "AI apps can't reach your cards until it runs.";
}

/** When what runs was started, such as 14:02, and whether that was outside Herdr. */
function startOf({ running, tab }) {
  return `${new Date(running.since).toTimeString().slice(0, 5)}${tab === null ? ", outside Herdr" : ""}`;
}
