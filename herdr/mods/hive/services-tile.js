// The Services tile of the layout hive-v3, at the bottom right: an icon each for
// the watch, the dispatcher, the notifier and hive remote, over one list of what the watch and the dispatcher did, the newest
// first. In the folder of a space with several repos, that is what the watches of
// all of them did. cards.ts reads no list of what the notifier or hive remote did. A click on an
// icon starts that one service or stops it, as services.js has it, but for hive remote's.
//
// With ALL chosen in the space selector, the icon of the watch is for the watches of every
// space and takes no click, the list has what all of them did, and over the pills is a row for
// each space, with how its watches stand and a Start or Stop for them, which goes by the
// presses in seen.js.
//
// Four pills pick which lines the list has: All, Watch, Dispatcher, or Tests, which
// has only the dispatcher's lines on test runs. Pause keeps the list as it is,
// whatever is read after, and Resume shows it as it stands now.
// The icons go on meanwhile. Both last while Herdr runs, also when the tile is made
// anew.
//
// main.js reads all of this, in the block at the left of the head row, and shares
// it, which has this drawn again. This reads nothing itself.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { watchesSeen } from "./all-spaces.js";
import { pill } from "./boxes.js";
import { MONO } from "./issues.js";
import { presses, seen } from "./seen.js";
import { DISPATCHER, NOTIFIER, REMOTE, ServicesSwitch, WATCH, remoteService } from "./services.js";
import { small, statusIcon } from "./switch.js";
import { frame } from "./tile.js";
import { startWatch, stopWatches } from "./watch.js";
import { NO_REPO, ONE_UNREAD, SOME_WATCHED, STARTS_MS, STOPS_MS, everyWatch, rowLine, unreadWatches } from "./watching.js";

/** The pills, each with the icon of the service whose lines, and reasons why they can't be read, it keeps, or null for all. Of the lines, TESTS keeps only those that the dispatcher marked as on a test run. */
const TESTS = "Tests";
const PILLS = { All: null, Watch: WATCH.icon, Dispatcher: DISPATCHER.icon, [TESTS]: DISPATCHER.icon };
/** How many lines the list has at most. */
const MOST = 200;

/** How high the row of a space is, how far apart two are, and how many show at most before they scroll. */
const SPACE_HIGH = 21;
const SPACE_GAP = 2;
const SPACES = 4;

/** The pill that is pressed, and the list that Pause keeps, as listOf or listOfAll gives it, or null while it isn't paused. */
const kept = { shows: "All", paused: null };

export class ServicesTile {
  switch = new ServicesSwitch(); // How the services stand, and what a click on the icon of each does.

  draw(t) {
    const all = watchesSeen();
    const looking = kept.paused === null && (all === null ? isUnread(seen()) : !all.read);
    return tile(t, [...this.switch.icons(), remoteService()], kept.paused ?? listNow(), kept.shows, kept.paused !== null, looking, {
      pick: (shows, cx) => {
        kept.shows = shows;
        cx.notify();
      },
      pause: (cx) => {
        kept.paused = kept.paused === null ? listNow() : null;
        cx.notify();
      },
      press: pressOn,
    }, all === null ? [] : standing(all, presses(), Date.now()));
  }
}

/** Each of the spaces' rows in `all`, which is what watchesSeen gives, with how its watches stand as its `line`. */
const standing = ({ rows, problem }, pressed, now) => rows.map((row) => ({ ...row, line: rowLine(row, problem, pressed, now) }));

/** A click on `button` in the row of the Herdr space with the id `space`. It goes by how its watches stand now, since a click can come before the button is drawn as dimmed or as the other one. */
function pressOn(space, button, cx) {
  const row = standing(watchesSeen() ?? { rows: [] }, presses(), Date.now()).find((row) => row.space === space);
  if (!row?.line.can || row.line.button !== button) return;
  if (button === "Start") startWatch(row.watch.folder, row.watch, space);
  else {
    cx.spawn(async (cx) => {
      await stopWatches(row.watch.folder, row.watches.flatMap(({ process }) => process ?? [])); // Why it couldn't is among the presses.
      cx.notify();
    });
  }
  cx.notify();
  cx.timer.after(button === "Start" ? STARTS_MS : STOPS_MS, (cx) => cx.notify());
}

/** What there is to list now: of every space with ALL chosen, and else of the active one. */
function listNow() {
  const all = watchesSeen();
  return all === null ? listOf(seen()) : listOfAll(all, seen().dispatcher);
}

/** Whether the panel has read nothing yet, as `at` has it, so that no one knows what was done. A look that failed has a repo, or null for none. */
const isUnread = ({ repo }) => repo === undefined;

/** What there is to list of what the panel last read: the lines, as didOf gives them, and why for each service of which they can't be read. */
function listOf(at) {
  return { did: didOf(at), unread: unreadOf(at) };
}

/** The same of every space, from what watchesSeen gives, with what the dispatcher did. The line on the spaces on other computers is among the reasons, as `calm`. */
function listOfAll({ did, didUnread, elsewhere, problem }, dispatcher) {
  return {
    did: newestFirst([...did.map((line) => ({ ...line, icon: WATCH.icon })), ...didOf({ dispatcher })]),
    unread: [
      ...(problem === undefined ? [] : [{ icon: WATCH.icon, text: unreadWatches(problem) }]),
      ...(elsewhere === null ? [] : [{ icon: WATCH.icon, text: elsewhere, calm: true }]),
      ...unreadOf({ didUnread, dispatcher }),
    ],
  };
}

/** The lines by their time, the newest first. The sort keeps the order of lines from the same time, and ISO times sort as words do. */
const newestFirst = (lines) => lines.sort((a, b) => (a.time < b.time ? 1 : a.time > b.time ? -1 : 0));

/** What the watches and the dispatcher did, the newest first, each line with the icon of its service and whether that runs. Either has none before the first look, when it can't be read, and from an older cards.ts. In the folder of a space with several repos, `space` has the lines of all their watches, each with its `repo`, whose own watch counts, and one that can't be read counts as none. */
function didOf({ watch, watches, did: space, dispatcher }) {
  const of = (service, icon) => (service?.did ?? []).map((line) => ({ ...line, icon, runs: service.running !== null }));
  const watched = (watches ?? []).filter(({ running }) => running === true).map(({ name }) => name);
  const eye = space ? space.map((line) => ({ ...line, icon: "eye", runs: watched.includes(line.repo) })) : of(watch, "eye");
  return newestFirst([...eye, ...of(dispatcher, "queue")]);
}

/** Why what a service did can't be read, for each of which it can't, with the service's icon. It is `calm`, as the watch's icon is then, when the space is on another computer, and when there is no repo whose watch to read, for which `noRepo` says why. A space with several repos has that too, but its watches are read. An older cards.ts gives no `didProblem`. */
function unreadOf({ repo, noRepo, watches, problem, away, watch, didUnread, dispatcher }) {
  const [eye, queue] = [WATCH.icon, DISPATCHER.icon];
  return [
    ...(problem ? [{ icon: eye, text: `Couldn't read the watch: ${problem}`, calm: Boolean(away) }] : []),
    ...(!problem && repo === null && noRepo && !watches ? [{ icon: eye, text: `Couldn't read what the watch did: ${noRepo}`, calm: true }] : []),
    ...(watch?.didProblem ? [{ icon: eye, text: `Couldn't read what the watch did: ${watch.didProblem}` }] : []),
    ...(didUnread ?? []).map(({ name, why }) => ({ icon: eye, text: `Couldn't read what the watch of ${name} did: ${why}` })),
    ...(dispatcher?.problem ? [{ icon: queue, text: `Couldn't read the dispatcher: ${dispatcher.problem}` }] : []),
    ...(dispatcher?.didProblem ? [{ icon: queue, text: `Couldn't read what the dispatcher did: ${dispatcher.didProblem}` }] : []),
  ];
}

/** The tile, with the `services` as ServicesSwitch's `icons` and remoteService give them, and what the pill `shows` keeps of the list. While `looking`, nothing has been read yet, so there is nothing to pause either. `spaces` are the rows of the spaces with ALL chosen, as `standing` gives them. */
function tile(t, services, { did, unread }, shows, paused, looking, clicks = {}, spaces = []) {
  const keeps = ({ icon }) => PILLS[shows] === null || PILLS[shows] === icon;
  const lines = did.filter((line) => keeps(line) && (shows !== TESTS || line.tests === true)).slice(0, MOST);
  const whys = unread.filter(keeps);
  const none = shows === TESTS ? "No lines on test runs." : "Nothing yet."; // Runs from before the marks, or whose lines are kept no more, have no line there.
  return frame(t, "services-tile").gap(7)
    .child(h_flex().flex_none().gap(10).items_center()
      .child(div().flex_none().text_size(13).font_semibold().text_color(t.foreground).child("Services"))
      .child(state(t, paused))
      .child(div().flex_1())
      .children(services.map((service) => statusIcon(t, service))))
    .when(spaces.length > 0, (el) => el.child(v_flex().id("services-tile-spaces").flex_none().w_full().gap(SPACE_GAP).max_h(SPACES * SPACE_HIGH + (SPACES - 1) * SPACE_GAP).overflow_y_scrollbar()
      .children(spaces.map((one) => spaceRow(t, one, clicks.press)))))
    .child(h_flex().flex_none().gap(2).items_center()
      .children(Object.keys(PILLS).map((name) => pill(t, name, name === shows, 0, (cx) => clicks.pick?.(name, cx))))
      .child(div().flex_1())
      .child(small(t, "services-tile-pause", paused ? "Resume" : "Pause", paused ? "Show the list as it stands now" : "Keep the list as it is", looking ? undefined : (_event, cx) => clicks.pause?.(cx)).text_size(11)))
    // The reasons scroll with the list, so that many of them leave it room.
    .when(whys.length + lines.length > 0, (el) => el.child(v_flex().id("services-tile-scroll").flex_1().min_h(0).overflow_y_scrollbar()
      .when(whys.length > 0, (el) => el.child(v_flex().id("services-tile-unread").flex_none().w_full().gap(2).pb(4).children(whys.map((why, i) => reason(t, why, i)))))
      .children(lines.map((line, i) => row(t, line, i)))))
    .when(lines.length === 0 && whys.length === 0, (el) => el.child(div().id("services-tile-none").flex_none().text_color(t.dim).child(looking ? "Looking…" : none))); // With a reason, there may be something.
}

/** The row of a space on one line: its name, how its watches stand, why in the rest of the line, which gives way first, and the button, if there is something to start or stop. */
function spaceRow(t, { space, name, line: { color, words, button, can, below, fault } }, press) {
  const id = `services-tile-space-${space}`;
  const cut = (part, text, tip = text) => div().id(`${id}-${part}`).truncate().tooltip(tip).child(text);
  const tip = button === "Stop" ? "Interrupt hive watch, as Ctrl-C does" : "Run hive watch in a tab of its own";
  return h_flex().id(id).flex_none().w_full().h(SPACE_HIGH).gap(8).items_center().text_size(11)
    .child(cut("name", name).flex_none().max_w(120).font_semibold().text_color(t.foreground))
    .child(cut("words", words).flex_none().max_w(160).text_color(t[color]))
    .child(below === null ? div().flex_1() : cut("why", below.split("\n").join(" · "), below).flex_1().min_w(0).text_color(fault ? t.ansi1 : t.dim))
    .when(button !== null, (el) => el.child(div().flex_none().child(small(t, `services-tile-watch-${space}`, button, can ? tip : undefined, can ? (_event, cx) => press?.(space, button, cx) : undefined))));
}

/** The light, as the design system's StatusLight: a filled square while the list follows what is read, and a hollow one while it is paused. */
function state(t, paused) {
  const light = div().id("services-tile-light").flex_none().size(6);
  return h_flex().id("services-tile-state").flex_none().gap(6).items_center().text_size(11).font_semibold().text_color(paused ? t.muted : t.foreground)
    .child(paused ? light.border_1().border_color(t.muted) : light.bg(t.ansi2))
    .child(paused ? "Paused" : "Live");
}

/** Why what a service did can't be read, in the two lines that it has room for, since git can say many. */
function reason(t, { text, calm }, i) {
  return div().id(`services-tile-why-${i}`).flex_none().w_full().max_h(30).overflow_hidden().text_size(11).line_height(1.35).text_color(calm ? t.dim : t.ansi1).tooltip(text).child(text);
}

/** One thing that was done. The newest, which is the first, has a line at its left and a tint, which take no room, so that its columns are those of the others. One with no name keeps that column empty. */
function row(t, { time, name, text, icon }, i) {
  const newest = i === 0;
  const mark = () => div().absolute().left(0).top(0).bg(t.accent);
  // The time is in an element that doesn't shrink, or it would break in two beside the line, where it is a little wider than its room.
  const clock = h_flex().flex_none().w(58).font_family(MONO).text_size(11).text_color(t.dim).child(div().flex_none().child(new Date(time).toTimeString().slice(0, 8)));
  const named = div().flex_none().w(56);
  return h_flex().id(`services-tile-row-${i}`).relative().flex_none().w_full().h(21).gap(8).items_center()
    .when(!newest, (el) => el.border_t(1).border_color(t.border))
    .when(newest, (el) => el.child(mark().size_full().opacity(0.08)).child(mark().w(2).h_full()))
    .child(newest ? clock.pl(6) : clock)
    .child(div().flex_none().child(svg(`mods/hive/${icon}.svg`).size(14)))
    .child(name === "" ? named : named.id(`services-tile-name-${i}`).truncate().text_size(11).font_semibold().text_color(t.foreground).tooltip(name).child(name))
    .child(div().id(`services-tile-text-${i}`).flex_1().min_w(0).truncate().tooltip(text).child(text));
}

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
const NOW = new Date(2026, 0, 5, 14, 21, 8).getTime();
const RUNS = { pid: 7, since: new Date(2026, 0, 5, 14, 2).getTime() };
const WHY = "EISDIR: illegal operation on a directory, read";
/** This many things that a service did, the newest first. */
const done = (count, name, text) => Array.from({ length: count }, (_, i) => ({ time: new Date(NOW - i * 17_000).toISOString(), name, text }));
const DISPATCHED = done(3, "rent-14", "Started LAB-137, shard 3 of 3");
const SAMPLES = [
  [{}, "All", false],
  [{ watch: { running: RUNS, did: done(MOST, "LAB-135", `Not started after LAB-125 merged, ${"since it waits for LAB-130, ".repeat(4)}`) }, dispatcher: { running: RUNS, did: DISPATCHED } }, "All", false],
  [{ watch: { running: null, did: done(2, "", "The watch started") }, dispatcher: { running: RUNS, did: DISPATCHED } }, "Watch", true],
  [{ watch: { running: RUNS, did: [], didProblem: WHY }, dispatcher: { running: RUNS, did: [], didProblem: WHY } }, "All", false],
  [{ watch: null, problem: "this space is on another computer", away: true, dispatcher: { problem: "node ended with 1" } }, "All", false],
  [{ repo: null, watch: null, noRepo: NO_REPO, dispatcher: { running: null, did: DISPATCHED } }, "All", false],
  [{ repo: null, watch: null, watches: [], did: [], didUnread: [{ name: "web", why: WHY }], dispatcher: { running: null, did: DISPATCHED } }, "Dispatcher", false],
  [{ watch: { running: RUNS, did: done(2, "", "The watch started") }, dispatcher: { running: RUNS, did: [...done(2, "LAB-137", "Passed on rent-14").map((line) => ({ ...line, tests: true })), ...done(1, "rent-14", "Takes runs")] } }, "Tests", false],
];

export function samples(t) {
  const on = { repo: "/code/api", running: RUNS, tab: null };
  const services = [{ words: WATCH, at: on, does: "Stop", click: () => {} }, { words: DISPATCHER, at: { problem: "node ended with 1" } }, { words: NOTIFIER, at: null }, { words: REMOTE, at: { running: RUNS, tab: null } }];
  return SAMPLES.map(([at, shows, paused], i) => div().id(`services-tile-sample-${i}`).w(420).h(300).flex_none().child(tile(t, services, listOf(at), shows, paused, isUnread(at) && !paused)));
}

/** What watchesSeen gives with ALL chosen, for those samples: five spaces, which run, are off, are starting, have one that can't be read and couldn't be stopped, and one of which nothing could be read, then after a read that failed, and before the first. */
const watchOf = (folder) => ({ folder, start: ["node", "cli.ts", "watch"] });
const OFF = [{ name: "web", running: false, process: null, why: null }];
const ROWS = [
  { space: "s1", name: "a-space-with-a-long-name", watches: SOME_WATCHED, watch: watchOf("/s/1"), why: null },
  { space: "s2", name: "shop", watches: OFF, watch: watchOf("/s/2"), why: null },
  { space: "s3", name: "docs", watches: ONE_UNREAD, watch: watchOf("/s/3"), why: null },
  { space: "s4", name: "jobs", watches: [{ name: "jobs", running: true, process: { pid: 8, since: RUNS.since }, why: null }], watch: watchOf("/s/4"), why: null },
  { space: "s5", name: "lab", watches: [], watch: null, why: WHY },
];
const ALL_READ = { read: true, rows: ROWS, did: done(3, "LAB-135", "pr is done"), didUnread: [{ name: "docs in acme", why: WHY }], elsewhere: "studio is on another computer, so its watch isn't here.", problem: undefined };
const ALL_SAMPLES = [ALL_READ, { ...ALL_READ, problem: "node ended with 1" }, { read: false, rows: [], did: [], didUnread: [], elsewhere: null, problem: undefined }];
const PRESSED = { starts: { "/s/2": NOW }, stops: { [`8 ${RUNS.since}`]: { at: NOW, why: "Couldn't stop it: no" } } };

export function allSamples(t) {
  return ALL_SAMPLES.map((all, i) => div().id(`services-tile-all-sample-${i}`).w(420).h(300).flex_none()
    .child(tile(t, [{ words: WATCH, at: { every: everyWatch(all) } }], listOfAll(all, { running: RUNS, did: DISPATCHED }), "All", false, !all.read, {}, standing(all, PRESSED, NOW))));
}
