// The tile Card timeline of the layout hive-v3, at the bottom left of its view Cards: what
// the card that is picked in the tile Pipeline has done so far. Its name, title, status and
// steps are over five figures that sum up its newest run, those over a chart of that run up
// to now, and that is over a table with a row for each time that a step of the run started,
// the newest first, and one for each time that it waited for you. The chart has a lane for
// each step, with a bar for each time that it worked and a dashed one for each time that it
// waited for you, and under a step's bar a thin one for each run of its tests, by whose
// colour and tooltip you see how that went. card-timeline.js works out the figures, the
// rows and where each thing in the chart goes, in pixels, so there is no chart until Herdr
// has said how wide the tile is.
//
// At the right of the head row are Issue, which opens the card's issue in the browser, and
// Stop, which runs `hive stop` in the card's folder, as Stop in Agents does. What that says
// when it fails is under the head row. Each is there only for a card that has it, and Stop
// only while the card is from the panel's last read, and that read didn't fail.
//
// The card is as main.js last read it. The lines of its log this tile reads itself, with
// card-timeline-log.ts, which also says whether a hive runs the card, so that the two are of
// the same time. It reads at once when a card is picked, when Cards can be seen again, and
// when main.js finds that a hive has taken the card up or let go of it, or that its run has
// logged something. It also reads every 15 seconds. All of that is only while a card is
// picked, Cards shows and the window can be seen. What it read of one card never shows for
// another. A picked card that isn't among those that main.js read, as in another space,
// stays as it was, but a tile that Herdr makes anew then has none until main.js has read
// the card again. While ALL is chosen in the space selector, the card can be of any space,
// whose name is then a Tag after the card's.
//
// The names and the text of the log are as others wrote them, and are drawn with signs for
// their control characters.
import { PathBuilder, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, window } from "herdr";
import { allChosen, seenFor } from "./all-spaces.js";
import { shownAs, stopOf } from "./answers.js";
import { take as run } from "./balance.js";
import { stopCard } from "./card-list.js";
import { COLORS } from "./card-look.js";
import { pickedCard } from "./card-pick.js";
import { chartOf, figuresOf, rowsOf, testsOf } from "./card-timeline.js";
import { timeOf } from "./chart.js";
import { isWebPage } from "./dialog.js";
import { plain } from "./plain.js";
import { Reads } from "./reads.js";
import { DASH } from "./scaling-chart.js";
import { figure, heading } from "./scaling-tile.js";
import { sent } from "./seen.js";
import { repoTag, small } from "./switch.js";
import { frame } from "./tile.js";
import { v3View } from "./v3-view.js";

const READ_MS = 15_000;
const MONO = "JetBrains Mono";
/** The room between the parts of the tile, and between the columns of the table, as in the design. */
const GAP = 9;
const COLUMNS_GAP = 10;
/** The size of the figures over the table, and the room between them, as in the design. */
const SUM = 18;
const SUMS_GAP = 18;
/** The widths of the columns before Then, which has the rest. Those of Step, Took and Cost are wider than in the design, so that longer names and 23h 59m fit. */
const AT = 40;
const STEP = 84;
const FIGURE = 52;
const ENDED = 92;
/** The height of a row, and of the head row's chips of the status and of the steps, as in the design. */
const ROW = 25;
const STATUS = 20;
const CHIP = 18;
/** The least height of the table's rows, which is room for 3. */
const LEAST = 3 * ROW;
/** How strong the fill of a step behind the card is, as in the design. */
const FILL = 0.2;
/** How strong the accent is behind the row of a step that runs, as in the design. */
const TINT = 0.06;
/** What is beside the lanes of the chart, from the tile's left edge to its right: the frame's border and padding, the steps' names, the gap after them, the room at the right, and the frame's again. */
const FRAME = 13;
const NAMES = 60;
const NAMES_GAP = 10;
const RIGHT = 8;
/** The height of the times below the lanes, and the width of one, in which it has its middle. */
const TIMES = 14;
const TIME = 40;
/** The room free above and below a bar in its lane, and after its end, so that two bars don't touch. */
const APART = 1;
/** How round a bar is, and the room beside the words of a step's and of a wait's, as in the design, where those of a wait start 5 from its edge. Here 1 of that is its border. */
const ROUND = 4;
const BESIDE = 7;
const BESIDE_WAIT = 4;
/** The size of the words in the chart, and of the times, and the line height at which no letter of a name or of the words is cut off. */
const WORDS = 10;
const SMALL = 9;
const LINE = 1.25;
/** How strong the accent is in the bar of a step that worked: the design system's opacity of a second series. */
const WORKED = 0.5;
/** How thick the lines between bars are, the dashes of one where the card was sent back, and how thick the line at now is, as in the design. */
const THICK = 1.5;
const DASHES = [3, 3];
/** How wide the mark is where a step began that was stopped. */
const STOPPED = 3;
/** How high the bar of a run of the tests is, how round, and how far below the bar of its step, as in the design. So it is in the room of the next lane, and `UNDER` is what the last lane needs below it. */
const THIN = { high: 4, round: 2, below: 3 };
const UNDER = THIN.below - APART + THIN.high;
/** The colour of a run of the tests, by how it went. The human wanted green here, though the design system has no green bar, so the tooltip says it too. */
const WENT = { passed: "ansi2", failed: "ansi1", running: "foreground", stopped: "muted" };
/** How big a colour of the legend is, as in the design. */
const KEY = { width: 12, height: 8 };
/** The room between the lines of the legend, and over it, where it wraps. */
const KEYS_GAP = 4;
/** The colour of each word under Ended. */
const ENDS = { running: "accent", done: "foreground", "sent back": "ansi1", "asked you": "blocked", "waited for you": "blocked", failed: "ansi1", crashed: "ansi1", killed: "ansi1", stopped: "muted" };

export class CardTimelineTile extends Reads {
  /** The picked card, as pickOf gives it, or null. */
  picked = null;
  /** What card-timeline-log.ts last said of it, or `{ problem }` when it couldn't be run, and undefined before the first read of this card. */
  data = undefined;
  /** What was last drawn under the head row, to tell whether a read changes it. */
  drawn = undefined;
  /** The presses of Stop, as stopOf in answers.js has them, also those on cards picked before. */
  presses = new Map();

  constructor(cx) {
    super();
    if (checking()) return;
    cx.timer.every(READ_MS, (cx) => this.lookAtPick(cx, true));
    this.lookAtPick(cx, false);
  }

  /** Goes by the pick and by what the panel last read, drops what it read of another card, and reads when it is time to. */
  lookAtPick(cx, timed) {
    const [key, state] = [keyOf(this.picked), stateOf(this.picked)];
    this.picked = pickOf(pickedCard(), seenFor(pickedCard()), sent(), this.picked);
    const isOther = keyOf(this.picked) !== key;
    if (isOther) this.data = undefined;
    this.look(cx, keyOf(this.picked) !== null && v3View() === "cards" && window()?.visible !== false, timed || isOther || stateOf(this.picked) !== state);
  }

  /** Has card-timeline-log.ts read the log, and asks for a redraw when the tile then says something else, as when a minute has passed for a step that runs. */
  async take(cx) {
    const [key, state] = [keyOf(this.picked), stateOf(this.picked)];
    const data = await run("card-timeline-log.ts", this.picked.main, this.picked.card.name, this.picked.card.folder);
    const isSame = keyOf(this.picked) === key; // Otherwise what it read is of another card.
    if (isSame) {
      this.data = data;
      if (JSON.stringify(this.shown()) !== this.drawn) cx.notify(); // A redraw draws the whole window again.
    }
    if (this.reading && (!isSame || stateOf(this.picked) !== state)) await this.take(cx); // Reads has left out the read that was due meanwhile.
  }

  /** What is under the head row: the `figures`, or null with no line in the log, and the `rows` of the table, with the time of now that the chart says, as `at`, and how each run of the `tests` went, when there are any, or `problem`, why there are neither, or null before the first read. The places in the chart are left out, since those change with every second. */
  shown(now = Date.now()) {
    if (this.picked === null || this.data === undefined) return null;
    const { problem, lines } = this.data;
    if (problem !== undefined) return { problem };
    const figures = figuresOf(this.picked.card, lines, now);
    const rows = rowsOf(this.data, lines, now);
    return rows.length === 0 ? { figures, rows } : { figures, rows, at: timeOf(now), tests: testsOf(this.data, lines).map(({ went }) => went) };
  }

  draw(t, _narrow, width, _height, cx) {
    this.lookAtPick(cx, false);
    const now = Date.now();
    const shown = this.shown(now);
    this.drawn = JSON.stringify(shown);
    const chart = shown?.rows === undefined ? null : chartIn(width, this.picked.card, this.data, now);
    return tile(t, this.picked, shown, this.presses, chart, allChosen());
  }
}

/** The card in `folder`, which is picked, as the lists show it by what was `answered`, with the main folder of its repo as `main`, from `at`, what the panel last read, as seenFor gives it. When that hasn't the card, it is as `before` when that is of the same card, or null, as with no card picked. `isFresh` is whether the last read has the card and didn't fail. */
function pickOf(folder, at, answered, before) {
  if (folder === null) return null;
  const card = at.cards?.find((one) => one.folder === folder);
  if (card === undefined) return before?.card.folder === folder ? { ...before, isFresh: false } : null;
  const main = at.repo ?? (at.repos ?? at.across?.repos)?.find(({ name }) => name === card.repo)?.folder ?? null; // After a read that failed there are no `repos`.
  return { main, card: shownAs(card, new Map(Object.entries(answered))), isFresh: !at.problem }; // After a read that failed the cards are those of the one before.
}

/** Tells the log and the card of a pick from others, or null with no pick or no repo to read. */
const keyOf = (picked) => (picked === null || picked.main === null ? null : JSON.stringify([picked.main, picked.card.folder]));

/** Tells when a hive has taken the card of a pick up or let go of it, or its run has logged something, by what main.js read of it. */
const stateOf = (picked) => (picked === null ? null : JSON.stringify([picked.card.pid, picked.card.since]));

/** The chart of `card` in a tile that is `width` wide, from what card-timeline-log.ts `read`, as chartOf gives it. */
const chartIn = (width, card, read, now) => chartOf(read, card.steps, read.lines, now, width - 2 * FRAME - NAMES - NAMES_GAP - RIGHT);

/** `picked` is the picked card, as pickOf gives it, or null, `shown` what is under its head row, as `shown` of CardTimelineTile gives it, `presses` those of Stop, and `chart` what chartOf gives. With `withSpace`, as with ALL chosen, the head row names the card's space. Why a stop failed shows also while Stop doesn't. */
function tile(t, picked, shown, presses, chart = null, withSpace = false) {
  if (picked === null) {
    return frame(t).gap(GAP)
      .child(div().flex_none().text_size(13).font_semibold().text_color(t.foreground).child("Card timeline"))
      .child(div().flex_none().w_full().child("Pick a card in Pipeline."));
  }
  const { card } = picked;
  const { can, why } = stopOf(card, presses);
  return frame(t).gap(GAP)
    .child(h_flex().id("card-timeline-head").flex_none().w_full().gap(10).items_center()
      .child(about(t, card, withSpace ? card.spaceName : undefined))
      .child(buttons(t, picked, can, presses)))
    // It is outside what scrolls below, so that it is in view after a press of Stop.
    .when(why !== null, (el) => el.child(v_flex().id("card-timeline-stop-why").flex_none().w_full().max_h(90).overflow_y_scrollbar()
      .child(div().w_full().text_color(t.ansi1).child(plain(why)))))
    // Where these don't fit, as in a narrow tile, whose legend and figures take more lines, this scrolls, since the table keeps its least height.
    .child(v_flex().id("card-timeline-body").flex_1().min_h(0).w_full().gap(GAP).overflow_y_scrollbar()
      .children(under(t, shown, chart)));
}

/** Issue, for a card whose issue has a web page, and Stop, for one that can be stopped, dimmed unless it `can` be pressed now. A card that isn't fresh has no Stop: it may have ended its steps since, and `hive stop` would then hold it back from merging. */
function buttons(t, { card, isFresh }, can, presses) {
  const { issue, stop } = card;
  return h_flex().flex_none().gap(6).items_center().text_size(11).font_medium()
    .when(isWebPage(issue), (el) => el.child(small(t, "card-timeline-issue", "Issue", "Open its issue in the browser", (_event, cx) => cx.open_url(issue))))
    .when(Boolean(stop) && isFresh, (el) => el.child(small(t, "card-timeline-stop", "Stop", ...(can ? ["Stop it, as hive stop does", (_event, cx) => stopCard(card, presses, cx)] : []))));
}

/** The card's name, the name of its `space` as a Tag, if that is given, its title, its status and its steps, in the room that the buttons leave. Where that is too little, the title gives up its own first, and then the steps are cut off from the right. */
function about(t, { id, name, status, steps, at, ...its }, space) {
  const title = plain(its.title);
  const color = t[COLORS[status]];
  return h_flex().flex_1().min_w(0).overflow_hidden().gap(10).items_center()
    .child(div().flex_none().font_family(MONO).text_size(11).text_color(t.muted).child(plain(id ?? name)))
    .when(space !== undefined, (el) => el.child(repoTag(t, "card-timeline-space", plain(space))))
    .child(div().id("card-timeline-title").min_w(0).truncate().text_size(14).font_semibold().text_color(t.foreground).tooltip(title).child(title))
    .child(h_flex().id("card-timeline-status").flex_none().h(STATUS).px(8).items_center().rounded(5).border_1().border_color(color).text_size(11).font_semibold().text_color(color).child(status))
    .child(h_flex().id("card-timeline-steps").flex_none().gap(3).items_center().children(steps.map((step, i) => chip(t, plain(step), i - at))));
}

/** The chip of a step: filled when it is behind the card, in the accent when the card is on it, and else hollow. `from` is how many steps it is after the one that the card is on. */
function chip(t, step, from) {
  const box = h_flex().relative().flex_none().h(CHIP).px(7).items_center().rounded(4).text_size(10).font_semibold();
  if (from === 0) return box.bg(t.accent).text_color(t.background).child(step);
  if (from > 0) return box.border_1().border_color(t.border).text_color(t.dim).child(step);
  // The fill is apart from the name, since only it is thinned.
  return box.text_color(t.foreground).child(div().absolute().top(0).left(0).size_full().rounded(4).bg(t.foreground).opacity(FILL)).child(step);
}

/** The title of the chart with its legend, and the chart: the steps' names at the left of their lanes, what each did in its lane, and the times below. */
function overTime(t, { width, height, lanes, bars, waits, stops, tests, joins, marks, now }) {
  const at = (left, top, wide, high) => div().absolute().left(left).top(top).w(wide).h(high);
  /** A box for the bar in its lane, with nothing in it. */
  const box = (kind, { lane, left, width }, i) => at(left, lanes[lane].top + APART, Math.max(APART, width - APART), lanes[lane].high - 2 * APART).id(`card-timeline-${kind}-${i}`).rounded(ROUND).overflow_hidden();
  const words = (text, color, beside) => h_flex().relative().size_full().pl(beside).pr(beside).items_center().text_size(WORDS).line_height(LINE).text_color(color).child(div().min_w(0).truncate().child(text));
  return [
    heading(t, "Its steps over time").id("card-timeline-title-of-chart").flex_wrap().gap_y(KEYS_GAP).child(legend(t)),
    h_flex().id("card-timeline-chart").flex_none().w_full().gap(NAMES_GAP).items_start()
      .child(div().relative().flex_none().w(NAMES).h(height).children(lanes.map(({ top, high, isReached, ...its }, i) => {
        const step = plain(its.step);
        return h_flex().id(`card-timeline-lane-${i}`).absolute().left(0).top(top).w(NAMES).h(high).justify_end().items_center().text_size(Math.min(11, high - 2)).line_height(LINE).font_semibold().text_color(isReached ? t.foreground : t.dim).tooltip(step)
          .child(div().min_w(0).truncate().child(step));
      })))
      .child(div().relative().flex_none().w(width).h(height + UNDER + TIMES)
        .children(lanes.map(({ top, high }) => at(0, top + 3 * APART, width, high - 6 * APART).rounded(ROUND).bg(t.surface)))
        .children(marks.map(({ left }) => at(left, lanes[0].top, 1, height - lanes[0].top).bg(t.border)))
        .children(joins.map(({ points, isBack }, i) => line(points, { width, height }, isBack ? t.ansi1 : t.dim, isBack).id(`card-timeline-join-${i}`)))
        .children(bars.map((bar, i) => box("bar", bar, i)
          .child(div().absolute().top(0).left(0).size_full().rounded(ROUND).bg(t.accent).opacity(bar.runs ? 1 : WORKED)) // Apart from the words, since only it is thinned.
          .when(bar.words !== "", (el) => el.child(words(bar.words, bar.runs ? t.background : t.foreground, BESIDE).font_bold()))))
        .children(waits.map((wait, i) => box("wait", wait, i).border_1().border_dashed().border_color(t.blocked)
          .when(wait.words !== "", (el) => el.child(words(wait.words, t.blocked, BESIDE_WAIT).font_semibold()))))
        .children(stops.map(({ lane, left }, i) => at(left, lanes[lane].top + APART, STOPPED, lanes[lane].high - 2 * APART).id(`card-timeline-stop-${i}`).bg(t.muted)))
        .children(tests.map(({ lane, left, width, went, took }, i) => { // After the bars and waits, since they are in the room of the next lane.
          const wide = width === null ? STOPPED : Math.max(APART, width - APART);
          return at(left, lanes[lane].top + lanes[lane].high - APART + THIN.below, wide, THIN.high).id(`card-timeline-tests-${i}`).bg(t[WENT[went]])
            .tooltip(took === "" ? `tests ${went}` : `tests ${went} · ${took}`)
            .when(width !== null, (el) => el.rounded(THIN.round));
        }))
        .child(at(width, 0, THICK, height).id("card-timeline-now-line").bg(t.accent))
        .child(h_flex().id("card-timeline-now").absolute().left(0).top(0).w(width - 4).h(lanes[0].top).justify_end().items_center().font_family(MONO).text_size(SMALL).line_height(1).font_bold().text_color(t.accent).child(`now ${now}`))
        .children(marks.map((mark, i) => {
          const time = h_flex().id(`card-timeline-mark-${i}`).absolute().top(height + UNDER).h(TIMES).items_center().font_family(MONO).text_size(SMALL).text_color(t.dim).child(mark.words);
          return i === marks.length - 1 ? time.right(0) : time.left(mark.left - TIME / 2).w(TIME).justify_center();
        }))),
  ];
}

/** What the colours of the bars are, and that red is also where the card was sent back. In a narrow tile it goes under the title, and onto more lines, so that no key is cut off. */
function legend(t) {
  const { width, height } = KEY;
  const color = () => div().flex_none().w(width).h(height).rounded(2);
  const keys = [
    ["a step worked", color().bg(t.accent).opacity(WORKED)],
    ["working now", color().bg(t.accent)],
    ["waited for you", color().border_1().border_dashed().border_color(t.blocked)],
    ["tests passed", color().bg(t[WENT.passed])],
    ["tests failed, or sent back", color().bg(t[WENT.failed])],
  ];
  return h_flex().id("card-timeline-legend").min_w(0).flex_wrap().gap_x(12).gap_y(KEYS_GAP).children(keys.map(([words, key]) => h_flex().flex_none().gap(5).items_center().child(key).child(words)));
}

/** A thin line through `points`, over the whole of the element that it goes in, which is `width` by `height`. */
function line([first, ...rest], { width, height }, color, isDashed) {
  const place = ([x, y]) => [`${(100 * x) / width}%`, `${(100 * y) / height}%`];
  const path = rest.reduce((path, point) => path.line_to(...place(point)), PathBuilder.stroke(THICK).move_to(...place(first)));
  // Herdr's own window takes the name here, so the kit's goes by this one.
  return div().absolute().left(0).top(0).w(width).h(height).child(globalThis.window.paint_path((isDashed ? path.dash_array(DASHES) : path).build(), color).size_full());
}

/** The figures of the run, each over its words. In a narrow tile those that don't fit go to a second line, so that none is cut to look like another number. */
function sums(t, { inAll, waited, sentBack, cost, onNow }) {
  return h_flex().id("card-timeline-figures").flex_none().w_full().flex_wrap().gap(SUMS_GAP).items_end()
    .child(figure(t, inAll, t.foreground, "in all", SUM))
    .child(figure(t, waited, t.blocked, "waited for you", SUM))
    .child(figure(t, sentBack, t.ansi1, "sent back", SUM))
    .child(figure(t, cost, t.foreground, "cost", SUM))
    .child(figure(t, plain(onNow), t.accent, "on now", SUM));
}

/** What is under the head row: the figures, the `chart` when there is one and the table, or why there are none. */
function under(t, shown, chart) {
  const words = (text) => div().flex_none().w_full().child(text);
  if (shown === null) return [words("Looking…")];
  if (shown.problem !== undefined) return [words(plain(`Couldn't read the log: ${shown.problem}`)).text_color(t.ansi1)];
  if (shown.figures === null) return [words("Nothing is logged for this card yet.")];
  return [sums(t, shown.figures), ...(chart === null ? [] : overTime(t, chart)), ...table(t, shown.rows)];
}

/** The table, whose rows scroll when they don't all fit. */
function table(t, rows) {
  const line = () => h_flex().flex_none().w_full().gap(COLUMNS_GAP).items_center();
  const cell = (width) => div().flex_none().w(width).truncate();
  const figure = () => h_flex().flex_none().w(FIGURE).justify_end();
  const rest = () => div().flex_1().min_w(0).truncate();
  return [
    heading(t, "Each step, newest first"),
    line().id("card-timeline-columns").h(16).pr(8).text_size(10).text_color(t.dim)
      .child(cell(AT).child("At"))
      .child(cell(STEP).child("Step"))
      .child(figure().child("Took"))
      .child(figure().child("Cost"))
      .child(cell(ENDED).child("Ended"))
      .child(rest().child("Then")),
    v_flex().id("card-timeline-rows").flex_1().min_h(LEAST).w_full().pr(8).overflow_y_scrollbar()
      .children(rows.map(({ at, took, cost, ended, ...its }, i) => {
        const [step, then] = [its.step, its.then].map(plain);
        return line().id(`card-timeline-row-${i}`).relative().h(ROW).border_t(1).border_color(t.border).text_size(11)
          .when(ended === "running", (el) => el.child(div().absolute().top(0).left(0).size_full().bg(t.accent).opacity(TINT))) // Apart from the text, since only it is thinned.
          .child(cell(AT).font_family(MONO).text_color(t.dim).child(at))
          .child(cell(STEP).id(`card-timeline-step-${i}`).text_size(12).font_semibold().text_color(t.foreground).tooltip(step).child(step))
          .child(figure().font_family(MONO).text_color(t.foreground).child(took))
          .child(figure().font_family(MONO).text_color(t.foreground).child(cost))
          .child(cell(ENDED).font_semibold().text_color(t[ENDS[ended]]).child(ended))
          .child(rest().id(`card-timeline-then-${i}`).text_color(t.muted).when(then !== "", (el) => el.tooltip(then).child(then.replace(/\s+/g, " "))));
      })),
  ];
}

/** What `herdr-app check` draws, so that a mistake in any of the states fails it: no card picked, a card before the first read, with all the figures, a chart and a row of each kind, with a chart in a narrow tile, past its last step with no cost, with no line in the log and with a log that can't be read, one with Issue and Stop, which can be pressed, is being stopped and couldn't be, and one with the name of its space, as with ALL chosen. */
const CARD = { id: "LAB-140", title: "Rate-limit the export", name: "rate-limit-the-export", status: "Working", steps: ["plan", "build", "review", "qa", "pr"], at: 3, pid: null, since: 0 };
const stoppable = (key) => ({ ...CARD, issue: "https://linear.app/acme/issue/LAB-140", stop: { key, command: ["node", "cli.ts", "stop"] } });
const PRESSES = new Map([["s2", { pid: null }], ["s3", { pid: null, ended: 1, why: "Its agent is still at work. Wait until it ends, or stop it with:\n  kill 41" }]]);
const row = (at, step, took, cost, ended, then = "") => ({ at, step, took, cost, ended, then });
const ROWS = [
  row("14:00", "qa", "22m", DASH, "running"),
  row("13:54", "review", "6m", "$0.41", "done", "to qa"),
  row("13:40", "build", "14m", "$0.98", "done", "to review"),
  row("13:32", "review", "8m", "$0.64", "sent back", "to build"),
  row("13:20", "build", "12m", "$2.31", "failed"),
  row("13:15", "build", "5m", DASH, "crashed", "Claude Code ended with 1:\nthe API gave no answer"),
  row("13:10", "build", "5m", DASH, "killed"),
  row("13:04", "build", DASH, DASH, "stopped"),
  row("13:01", "plan", "3m", "$0.11", "done", "to build"),
  row("12:49", DASH, "12m", DASH, "waited for you"),
  row("12:40", "plan", "9m", "$0.42", "asked you"),
];
/** The moment at which the samples are drawn, and a line of the log from so many minutes before it. */
const SAMPLED = 1_798_000_000_000;
const logged = (ago, step, event, more = {}) => ({ time: new Date(SAMPLED - ago * 60_000).toISOString(), step, event, ...more });
/** What card-timeline-log.ts gives of a run with each kind of bar and of line between two, a step that was stopped, one that isn't among the card's, and runs of the tests that were stopped, failed, passed and still go on. */
const READ = {
  pid: 7,
  lines: [
    logged(102, "plan", "started"), logged(93, "plan", "needs-human", { seconds: 540 }), logged(81, "plan", "started"), logged(78, "plan", "done", { seconds: 180 }),
    logged(78, "build", "started"), logged(75, "build/tests", "started"), logged(72, "build", "started"),
    logged(64, "build/tests", "started"), logged(60, "build/tests", "failed", { seconds: 240 }), logged(55, "build/tests", "started"), logged(51, "build/tests", "passed", { seconds: 240 }), logged(50, "build", "done", { seconds: 1320 }), logged(50, "review", "started"), logged(42, "review", "done", { seconds: 480, sentBack: true }),
    logged(42, "build", "started"), logged(30, "build", "crashed", { seconds: 720 }), logged(28, "lint", "started"), logged(22, "lint", "done", { seconds: 360 }), logged(22, "qa", "started"), logged(10, "qa/tests", "started"),
  ],
};
/** One that waits for the human now, of a card with more steps than get the full height. */
const WAITS = { pid: null, lines: [logged(9, "step-1", "started"), logged(6, "step-1", "needs-human", { seconds: 180 })] };
const MANY = Array.from({ length: 9 }, (_, i) => `step-${i + 1}`);
/** Each is the card, what is under its head row, and for a chart what is read and how wide the tile is, if not as wide as the others. */
const SAMPLES = [
  [null, null],
  [CARD, null],
  [CARD, { figures: { inAll: "1h 42m", waited: "12m", sentBack: "1", cost: "$5.58", onNow: "sonnet · qa" }, rows: ROWS }, READ],
  [{ ...CARD, status: "Asking", steps: MANY, at: 0 }, { figures: { inAll: "9m", waited: "6m", sentBack: "0", cost: DASH, onNow: "step-1" }, rows: ROWS.slice(-2) }, WAITS, 480],
  [{ ...CARD, status: "On PR", at: 5 }, { figures: { inAll: "2d 3h", waited: "0m", sentBack: "0", cost: DASH, onNow: DASH }, rows: ROWS.slice(-3) }],
  [{ ...CARD, id: null, status: "Stuck", steps: [], at: 0 }, { figures: null, rows: [] }],
  [{ ...CARD, status: "See PR", at: 5 }, { problem: "EISDIR: illegal operation on a directory, read" }],
  ...["s1", "s2", "s3"].map((key) => [stoppable(key), { figures: null, rows: [] }]),
  [{ ...stoppable("s4"), spaceName: "a-space-with-a-long-name-of-its-own" }, { figures: null, rows: [] }],
];

export function samples(t) {
  return SAMPLES.map(([card, shown, read, width = 1200], i) => div().id(`card-timeline-tile-sample-${i}`).w(width).h(400).flex_none()
    .child(tile(t, card && { card, isFresh: true }, shown, PRESSES, read === undefined ? null : chartIn(width, card, read, SAMPLED), true)));
}
