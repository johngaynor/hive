// What the view Routines says of each routine that can be started on the repo you
// are in, or on those of every space with ALL chosen, and when its Start can be
// pressed, and of each routine that runs there, and when its Stop can be pressed. It imports nothing of Herdr's, so that the
// tests can run it.
import { pressKey, startsIn } from "./starting.js";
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
 * What a routine's Start says of the card it can make, where the repo's
 * hive.yaml says in `issues` that a routine's card goes, such as `github` or the
 * key of a team, and `card` says whether the routine gives one. Null when
 * either isn't so.
 */
export function cardLine(issues, card) {
  if (!issues || !card) return null;
  return `Can make a card ${whereIn(issues)} and start it, or add to its open issue.`;
}

/**
 * What the row of a routine says while an import of it isn't fetched yet, so that
 * whether it gives a card isn't known. `issues` is as for cardLine, and with none,
 * it says nothing of a card.
 */
function unfetchedLine(issues) {
  const line = "Its import isn't fetched yet, and Start fetches it.";
  return issues ? `${line} If the routine gives a card, it is made ${whereIn(issues)} and started, or added to its open issue.` : line;
}

/** Where a card goes, by the `issues` of a hive.yaml that names a place. */
const whereIn = (issues) => (issues === "github" ? "on GitHub" : `in ${issues}`);

/**
 * A row for each routine that can be started on the repo that was read as `at`,
 * in the order hive do lists them, or on each repo of a space with several, by
 * repo: its name, what it does, what it says of the card it can make, as cardLine
 * says, or with `fetched` false, that its import isn't fetched yet, as
 * unfetchedLine says, and how its Start stands, as startState says. `repo` is its
 * repo's name in the folder of a space with several, or else null, and `id` tells
 * the row from all others, also from the same routine's of another repo. `starts`
 * has the presses of Start by pressKey, of the folder that startsIn gives and the
 * row's `id`. With `cant`, why no routine can be started now, none has a Start that
 * can be pressed. An older cards.ts gives no `issues`, `card` or `fetched`, and so
 * no line. `from` is where the routine comes from, as RoutineFrom in
 * src/routine/source.ts has it, or null when an older cards.ts gives none.
 *
 * With ALL chosen, as routinesSeen in all-spaces.js gives `at`, there is a row for
 * each repo of every space. Its `id` has the Herdr space too, since two can have a
 * repo of the same name, and only there does it also have as `space` the space's
 * name, the `folder` that hive do runs in, which the press goes by in place of that
 * of startsIn, and as `several` whether hive do goes by `--repo` there.
 */
export function startRows(at, starts, cant) {
  return (at.routines?.can ?? []).map(({ name, description, card, fetched, from = null, repo = null, issues = at.routines.issues, herdrSpace, spaceName, folder, several }) => {
    const ofRepo = repo === null ? name : `${repo} ${name}`;
    const id = at.all ? `${herdrSpace} ${ofRepo}` : ofRepo;
    const state = startState(starts.get(pressKey(at.all ? folder : startsIn(at), id)));
    const line = fetched === false ? unfetchedLine(issues) : cardLine(issues, card);
    return { id, name, repo, description, line, from, ...state, can: state.can && cant === null, ...(at.all ? { space: spaceName, folder, several } : {}) };
  });
}

/**
 * The `rows` of startRows in groups by where their routines come from, each with
 * its `heading` and its rows, in the order they have in `rows`: one for each repo
 * that a factory imports routines from, by its name, then one for those of hive's
 * own, and last one for those that a factory adds itself. Rows that don't say
 * where they are from come first, with null for a heading. A group with no rows
 * isn't there.
 */
export function startGroups(rows) {
  const imports = [...new Set(rows.flatMap(({ from }) => (from?.what === "import" ? [from.repo] : [])))].sort();
  return [
    { heading: null, rows: rows.filter(({ from }) => from === null) },
    ...imports.map((repo) => ({ heading: `Inherited from ${repo}`, rows: rows.filter(({ from }) => from?.what === "import" && from.repo === repo) })),
    { heading: "Inherited from hive", rows: rows.filter(({ from }) => from?.what === "hive") },
    { heading: "Added by this factory", rows: rows.filter(({ from }) => from?.what === "factory") },
  ].filter((group) => group.rows.length > 0);
}

/**
 * A row for each routine that runs: a key, since two can have one name, its name
 * and its words, whether its Stop can be pressed, and what is said below it, with
 * whether that is a fault. `running` is the routine itself, for Stop. `repo` is
 * its repo's name in the folder of a space with several, or else null, and with
 * ALL chosen, `space` is its space's. `at` is
 * what the panel last read, which has no routines when an older cards.ts did, and
 * `presses` what was pressed, as seen.js has them.
 */
export function routineRows(at, presses, now) {
  return (at.routines?.running ?? []).map((running) => {
    const { name, since, ended, waiting, repo = null } = running;
    const key = keyOf(running);
    const of = { key, name, repo, running, ...(at.all ? { space: running.spaceName } : {}) };
    const stop = presses.stops[key];
    if (stop && !stop.why && now - stop.at < STOPS_MS) return { ...of, words: "stopping…", can: false, below: null, fault: false };
    const words = [`since ${whenOf(since, now)}`, `${ended} ${ended === 1 ? "run" : "runs"} ended`];
    if (waiting !== null) words.push(`${waiting} ${waiting === 1 ? "waits" : "wait"}`);
    const below = stop ? stop.why ?? "It hasn't stopped yet. Stop interrupts it again." : null;
    return { ...of, words: words.join(" · "), can: true, below, fault: Boolean(stop?.why) };
  });
}
