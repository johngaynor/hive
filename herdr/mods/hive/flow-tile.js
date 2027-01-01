// The tile Flow of the layout hive-v3, at the bottom right of its view Cards: how the
// cards of the repos that the panel shows have gone over the last 7, 14 or 30 days.
// Which of these it is you choose at the right of its title. The choice lasts while
// Herdr runs, also over a visit to another view or layout.
//
// Under the title is how many cards merged, how long one took from its start, and how
// many of them were sent back or needed you. Then a row for each step, with how long a
// card is in it: a bar up to the median, and a thin line on to what 9 in 10 stay under.
// The last row is how long cards waited after a step asked you something. A stop at a
// gate is in none of these, since the log has no line for it.
//
// flow-log.ts reads that from the log of each repo and flow-figures.ts works it out, for
// all the ranges at once, so that a click on one only draws. The repos and their cards
// under way are those that main.js last read. The tile reads as Cards can be seen again,
// as the repos change, and once a minute while Cards shows and the window can be seen.
// While main.js can't read the cards, it says why and reads nothing, and the figures from
// before stay. While ALL is chosen in the space selector, the repos are those of every space
// on this computer, each with the name of its space, and the figures are over them all
// together. The flowchart of the tile Factory is another thing, which flow.js works out.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, window } from "herdr";
import { listed } from "./all-spaces.js";
import { unreadNote } from "./card-list.js";
import { take } from "./balance.js";
import { DAYS } from "./flow-ranges.js";
import { cardsOfRepo, isUnderWay } from "./pipeline.js";
import { plain } from "./plain.js";
import { DASH } from "./scaling-chart.js";
import { choices, figure, heading } from "./scaling-tile.js";
import { frame } from "./tile.js";
import { v3View } from "./v3-view.js";

const MINUTE = 60_000;
const MONO = "JetBrains Mono";
/** The room between the rows of the tile, between the figures, and between the columns of the table, as in the design. */
const GAP = 8;
const FIGURES_GAP = 18;
const COLUMNS_GAP = 10;
/** The widths of the columns beside the bar, which has the rest. That of Median is wider than in the design, so that 23h 59m fits. */
const NAME = 84;
const TIME = 52;
/** The heights of a row of the table and of what is in a bar, and how far down each is, as in the design. */
const ROW = 27;
const BAR = 12;
const FILLED = { top: 1, high: 10 };
const LINE = { top: 5, high: 2 };
const TICK = { top: 2, high: 8 };
/** How faint the line and the tick are beside the filled part, as in the design. */
const FAINT = 0.53;

/** The range that is picked, by its key in DAYS. */
const kept = { range: "14d" };

export class FlowTile {
  /** What flow-log.ts last said of the repos, or `{ problem }` when it couldn't be run, and undefined before the first read of these. */
  data = undefined;
  /** The repos to read, as placeOf has them. */
  place = null;
  busy = false;
  /** Whether Cards showed, in a window that can be seen, when last looked. */
  on = false;

  constructor(cx) {
    if (checking()) return;
    cx.timer.every(MINUTE, (cx) => this.look(cx, true));
    this.look(cx, false);
  }

  /** Reads while Cards can be seen: on the timer, or else at once when it has just come on, or when `move` says so. */
  look(cx, timed) {
    const wasOn = this.on;
    this.on = v3View() === "cards" && window()?.visible !== false;
    const isMoved = this.move();
    if (this.on && (timed || !wasOn || isMoved)) this.read(cx);
  }

  /** Goes by what the panel last read, and says whether to read at once: when the repos are others than before, whose figures are dropped then, or when their cards can be read again. */
  move() {
    const before = this.place;
    this.place = placeOf(listed(), before);
    const isSame = before !== null && keyOf(before) === keyOf(this.place);
    if (!isSame) this.data = undefined;
    return !isSame || (before.problem !== null && this.place.problem === null);
  }

  /** Has flow-log.ts read the logs, but not while the cards can't be read, since which are under way isn't known then, and one of those would pass for one that merged. */
  read(cx) {
    if (this.busy || this.place.problem !== null || this.place.repos.length === 0) return;
    this.busy = true;
    const key = keyOf(this.place);
    cx.spawn(async (cx) => {
      const data = await take("flow-log.ts", JSON.stringify(this.place.repos));
      this.busy = false;
      if (keyOf(this.place) !== key) { // They are the figures of other repos.
        this.on = false; // So that it reads at once.
        return this.look(cx, false);
      }
      const isNew = JSON.stringify(data) !== JSON.stringify(this.data);
      this.data = data;
      if (isNew) cx.notify(); // A redraw draws the whole window again.
    });
  }

  draw(t, _narrow, _width, _height, cx) {
    this.look(cx, false);
    return tile(t, "flow", this.place, this.data, kept.range, (range, cx) => {
      kept.range = range;
      cx.notify();
    });
  }
}

/**
 * What the tile goes by of `at`, what the panel last read, as `listed` of all-spaces.js
 * gives it: the Herdr space, or ALL, the `repos`
 * to read, each with its name, its folder and the names of its cards under way, those
 * whose cards couldn't be read, as `unread`, each with why, and as `note` what to say
 * when there is no repo at all. A repo in `unread` isn't read, since a card under way
 * there would pass for one that merged.
 *
 * When the panel couldn't read any cards, `problem` says why, and is null otherwise.
 * What it then has is from before, without the repos that couldn't be read. So the rest
 * is that of `before`, what the tile went by, when that is of the same space, or nothing.
 */
function placeOf(at, before) {
  const { space = null, repo = null, across = null, cards = [], unread = [] } = at;
  if (at.problem) return { ...(before?.space === space ? before : { space, repos: [], unread: [] }), note: null, problem: at.problem };
  const underWay = (of) => cardsOfRepo(cards, of).filter(isUnderWay).map((card) => card.name);
  if (at.all) {
    const repos = at.repos.filter(({ isRead }) => isRead).map((one) => ({ name: one.name, folder: one.folder, underWay: underWay(one) }));
    return { space, repos, unread, note: at.repos.length > 0 || unread.length > 0 ? null : unreadNote({ repo: at.read ? null : undefined }), problem: null };
  }
  const all = across?.repos ?? (repo === null ? [] : [{ name: repo.split("/").at(-1), folder: repo }]);
  const repos = all.filter(({ name }) => !unread.some((one) => one.name === name)).map(({ name, folder }) => ({
    name,
    folder,
    underWay: underWay(across === null ? null : name),
  }));
  return { space, repos, unread, note: all.length > 0 || unread.length > 0 ? null : unreadNote(at), problem: null };
}

/** Tells those repos from others, whatever their cards. */
const keyOf = ({ repos }) => JSON.stringify(repos.map(({ name, folder }) => [name, folder]));

/** `place` is what placeOf gives, and `data` what `take` does, or undefined before the first read. `range` is the one that is picked, and `pick` what a click on another does with that. */
function tile(t, id, place, data, range, pick) {
  const flow = data?.flows?.[range];
  const percent = (share) => (share === undefined || share === null ? DASH : `${share}%`);
  return frame(t, id).gap(GAP)
    .child(h_flex().flex_none().w_full().gap(GAP).items_center()
      .child(div().flex_none().text_size(13).font_semibold().text_color(t.foreground).child("Flow"))
      .child(div().flex_1())
      .child(choices(t, id, Object.keys(DAYS), range, pick)))
    .children(problems(t, id, place, data))
    .child(h_flex().id(`${id}-figures`).flex_none().gap(FIGURES_GAP).items_end()
      .child(figure(t, flow?.merged ?? DASH, t.accent, "merged"))
      .child(figure(t, flow?.took ?? DASH, t.foreground, "start to merge"))
      .child(figure(t, percent(flow?.sentBack), t.ansi1, "sent back"))
      .child(figure(t, percent(flow?.neededYou), t.blocked, "needed you")))
    .children(flow === undefined ? waiting(t, id, place, data) : table(t, id, flow));
}

/** Why some of the cards or logs can't be read, on one line, with all of it in its tooltip, or nothing when all can. */
function problems(t, id, { unread, problem }, data) {
  const why = plain([
    ...(problem === null ? [] : [`Couldn't read the cards: ${problem}`]),
    ...unread.map(({ name, why }) => `Couldn't read the cards of ${name}: ${why}`),
    ...(data?.unread ?? []).map(({ name, why }) => `Couldn't read the log of ${name}: ${why}`),
    ...(data?.problem === undefined ? [] : [`Couldn't read the logs: ${data.problem}`]),
  ].join(" · "));
  if (why === "") return [];
  return [div().id(`${id}-unread`).flex_none().w_full().truncate().text_size(11).text_color(t.ansi1).tooltip(why).child(why.replace(/\s+/g, " "))];
}

/** What is in the table's place while there are no figures. The line over it says why when a read failed. */
function waiting(t, id, { repos, note, problem }, data) {
  if (note !== null) return [div().id(`${id}-note`).flex_none().w_full().child(note)];
  return data === undefined && problem === null && repos.length > 0 ? [div().child("Looking…")] : [];
}

/** How long a card is in each step, a row for each, which scroll when they don't all fit. */
function table(t, id, { steps, waits }) {
  const line = () => h_flex().flex_none().w_full().gap(COLUMNS_GAP).items_center();
  const time = () => h_flex().flex_none().w(TIME).justify_end();
  const row = (key, name, times, ink, color) => line().id(key).h(ROW).border_t(1).border_color(t.border)
    .child(div().flex_none().w(NAME).truncate().text_size(12).font_semibold().text_color(ink).tooltip(name).child(name))
    .child(bar(t, `${key}-bar`, times, color))
    .child(time().font_family(MONO).text_size(11).text_color(times.median === null ? t.dim : t.foreground).child(times.median ?? DASH))
    .child(time().font_family(MONO).text_size(11).text_color(t.dim).child(times.most ?? DASH));
  return [
    heading(t, "How long a card is in each step"),
    line().id(`${id}-columns`).h(16).text_size(10).text_color(t.dim)
      .child(div().flex_none().w(NAME).child("Step"))
      .child(div().flex_1().min_w(0))
      .child(time().child("Median"))
      .child(time().child("9 in 10")),
    v_flex().id(`${id}-steps`).flex_1().min_h(0).w_full().overflow_y_scrollbar()
      .children(steps.map(({ name, ...times }, i) => row(`${id}-step-${i}`, name, times, t.foreground, t.accent)))
      .child(row(`${id}-waits`, "waits for you", waits, t.blocked, t.blocked)),
  ];
}

/** The bar of a row: filled up to the median, then a thin line on to where 9 in 10 are, with a tick at its end. With no time to count, only its track is there. */
function bar(t, id, { medianAt, mostAt }, color) {
  const part = ({ top, high }) => div().absolute().top(top).h(high);
  const box = div().id(id).relative().flex_1().min_w(0).h(BAR).child(part(LINE).left(0).w_full().bg(t.border));
  if (medianAt === null) return box;
  return box
    .child(part(LINE).left(`${medianAt}%`).w(`${mostAt - medianAt}%`).bg(color).opacity(FAINT))
    .child(part(TICK).left(`${mostAt}%`).w(2).bg(color).opacity(FAINT))
    .child(part(FILLED).left(0).w(`${medianAt}%`).rounded(2).bg(color));
}

/** What placeOf gives for the samples: one repo, or none, or those of two spaces with ALL chosen, or one whose cards can't be read, or no cards that can be. */
const HERE = { space: "s1", repos: [{ name: "api", folder: "/code/api", underWay: [] }], unread: [], note: null, problem: null };
const NOWHERE = { ...HERE, repos: [], note: "Open a terminal in a repo to see its cards." };
const FAILED = { ...HERE, problem: "node ended with 1" };
const PARTLY = { ...HERE, unread: [{ name: "docs", why: "fatal: detected dubious ownership in repository at '/code/docs'" }] };
const EVERY = { ...HERE, space: "hive-all", repos: ["api in shop", "docs in acme"].map((name) => ({ name, folder: `/code/${name.split(" ")[0]}`, underWay: [] })) };
const NO_TIMES ={ median: null, most: null, medianAt: null, mostAt: null };
/** What flow-log.ts gives with runs, with those of the design, and with none. */
const RUNS = {
  merged: 39,
  took: "1h 52m",
  sentBack: 38,
  neededYou: 41,
  steps: [
    { name: "plan", median: "9m", most: "24m", medianAt: 4.7, mostAt: 12.6 },
    { name: "build", median: "31m", most: "1h 28m", medianAt: 16.3, mostAt: 46.3 },
    { name: "a-step-with-a-long-name", ...NO_TIMES },
  ],
  waits: { median: "18m", most: "3h 10m", medianAt: 9.5, mostAt: 100 },
};
const NO_RUNS = { merged: 0, took: null, sentBack: null, neededYou: null, steps: [], waits: NO_TIMES };
const SAMPLES = [
  [HERE, undefined],
  [HERE, { flows: { "14d": RUNS }, unread: [] }],
  [HERE, { flows: { "14d": NO_RUNS }, unread: [] }],
  [PARTLY, { flows: { "14d": RUNS }, unread: [{ name: "web", why: "EISDIR: illegal operation on a directory, read" }] }],
  [EVERY, { flows: { "14d": RUNS }, unread: [{ name: "docs in acme", why: "EISDIR: illegal operation on a directory, read" }] }],
  [HERE, { problem: "node ended with 1" }],
  [NOWHERE, undefined],
  [FAILED, undefined],
];

/** What `herdr-app check` draws, so that a mistake in any of the states fails it: before the first read, with runs, with none, with a repo and a log that can't be read, with the log of a repo of ALL that can't be, a script that fails, no repo, and cards that can't be read. */
export function samples(t) {
  return SAMPLES.map(([place, data], i) => div().id(`flow-tile-sample-${i}`).w(400).h(400).flex_none().child(tile(t, `flow-sample-${i}`, place, data, "14d", () => {})));
}
