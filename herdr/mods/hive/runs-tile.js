// The tile Test runs of the layout hive-v3: how many machines run tests, how many
// runs wait and how many machines are idle, then a row for each machine that runs
// tests, with how far its run is, and under those how many wait, and for which
// machine when hive.yaml pins them to one. A machine that
// can't be reached, or that is switched off and has no run, is in none of it.
//
// A row whose run the dispatcher gives a number ends in an X, which cancels that run
// through cancel-run.ts, as hive dispatcher cancel does. When it can't be cancelled,
// the row has why in place of its text until the next read.
//
// Just before the X is an icon that starts a chat about the run, as space-chat.js
// starts one, in the folder of the hive space you are in, or of the Herdr space when
// that is in none. Its first message says which run it is and how far, from the row,
// and chat.md says what the chat then does. When no chat can start, the row has why in
// the same way.
//
// It draws what tests.ts prints. The tile is always there, whether or not the bar
// along the bottom shows, so it alone reads tests.ts, every two seconds. The bar, the
// head row and the tile Fleet go by what that read shares, so as the tile starts, it
// clears what Herdr kept of it from its last run.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, window } from "herdr";
import { have } from "./balance.js";
import { ELSEWHERE, NO_SPACE } from "./chat.js";
import { short } from "./readings.js";
import { ChatStarter } from "./space-chat.js";
import { chatFolder } from "./space-read.js";
import { bar, forgetMachines, readTests } from "./tests.js";
import { frame } from "./tile.js";

const READ_MS = 2000;
const MONO = "JetBrains Mono";
/** The size of the figures in its head row. */
const FIGURE = 18;
/** From this width of the tile on, a run's row is one line, which then has some room for its bar. */
const ONE_LINE = 624;
/** How wide the chat icon and the X of a row each are, and on one line the room for each. */
const MARK = 16;
/** The size of the drawing of the chat icon, which is that of the row's text. */
const ICON = 12;

export class RunsTile {
  /** What tests.ts last said, or null before that, and what of it was last drawn. */
  at = null;
  drawn = "";
  busy = false;
  /** Each run whose X was clicked, by its number, since the rows move: with null while it is being cancelled, or with why it couldn't be. */
  cancels = new Map();
  /** The run on whose X or chat icon the mouse was last pressed, by its number. */
  pressed = null;
  chats = new ChatStarter();
  /** The last click that started a chat, with its `run`, or null once a read has had the row forget why that chat couldn't start. */
  asked = null;

  constructor(cx) {
    if (checking()) return;
    forgetMachines();
    cx.timer.every(READ_MS, (cx) => this.read(cx));
    this.read(cx);
  }

  read(cx) {
    const hidden = this.drawn !== "" && window()?.visible === false; // The first look is never put off.
    if (this.busy || hidden) return;
    this.busy = true;
    const failed = [...this.cancels].flatMap(([run, why]) => (why === null ? [] : [run]));
    const unstarted = this.unstarted() === null ? null : this.asked;
    cx.spawn(async (cx) => {
      const at = await readTests();
      this.busy = false;
      this.at = at;
      const dropsChat = unstarted !== null && unstarted === this.asked; // Or another chat was asked for meanwhile.
      if (dropsChat) this.asked = null;
      const hasForgotten = this.forget(at, failed) || dropsChat;
      const now = JSON.stringify([at, busyOf(at.rows ?? []).map(({ since }) => ranFor(since, Date.now()))]); // Only a busy machine's time shows.
      if (now === this.drawn && !hasForgotten) return;
      this.drawn = now;
      cx.notify();
    });
  }

  /** Forgets each run of `cancels` that the rows no longer have, and those that had `failed` when the read of them began. While the dispatcher can't say there are no rows, so no one knows which runs have gone. Gives back whether it forgot any. */
  forget({ rows }, failed) {
    const gone = [...this.cancels.keys()].filter((run) => failed.includes(run) || (rows !== undefined && !rows.some((row) => row.run === run)));
    for (const run of gone) this.cancels.delete(run);
    return gone.length > 0;
  }

  /** Has the dispatcher cancel the run of that number, once, when the mouse was pressed on its X too. Herdr goes by an X's id, which goes by its row, so a press on one run's X would else cancel the run that a read has put in that row by the time it is let go. It looks here too whether that was asked, since a click can come before the X is drawn as dimmed. When it worked, the X stays dimmed until a read no longer has the run. */
  cancel(run, cx) {
    if (this.pressed !== run || this.cancels.has(run)) return;
    this.cancels.set(run, null);
    cx.notify();
    cx.spawn(async (cx) => {
      const why = await have("cancel-run.ts", String(run));
      if (why === null || !this.cancels.has(run)) return; // Or a read has said meanwhile that it has gone.
      this.cancels.set(run, why);
      cx.notify();
    });
  }

  /** Starts a chat with that first message about the run of that number, when the mouse was pressed on its icon too, as `cancel` goes by, and no other chat is starting. `chat` is what ChatStarter's `here` gave as the icon was drawn. */
  ask(run, first, chat, cx) {
    if (this.pressed !== run || this.chats.starting) return;
    this.asked = { run };
    chat.change(() => chatFolder(chat.folder), cx, first);
  }

  /** The run that the last chat was to be about, and why it couldn't start, or null when it could, hasn't yet, or a read has come since. */
  unstarted() {
    const { starting, problem } = this.chats;
    return this.asked === null || starting || problem === null ? null : { run: this.asked.run, why: problem };
  }

  draw(t, _narrow, width) {
    const chat = this.chats.here();
    return tile(t, this.at, width, Date.now(), { cancels: this.cancels, unstarted: this.unstarted(), chat }, {
      press: (run) => (this.pressed = run),
      cancel: (run, cx) => this.cancel(run, cx),
      ask: (run, first, cx) => this.ask(run, first, chat, cx),
    });
  }
}

/** The machines that run tests, which are those with a row. */
const busyOf = (rows) => rows.filter(({ state }) => state === "busy");

/** How long a run has run, such as 0m 35s, 5m 08s or 1h 05m, and nothing when no one knows since when. The pane of the tile Fleet has it too. */
export function ranFor(since, now) {
  if (since === null || since === undefined) return "";
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  const two = (figure) => String(figure).padStart(2, "0");
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes}m ${two(seconds % 60)}s` : `${Math.floor(minutes / 60)}h ${two(minutes % 60)}m`;
}

/** The first message of the chat about the run of a row, as the row has it. `time` is how long it has run, as the row shows it. */
function firstOf({ run, text, name, tests, areas = [], shard = "" }, time) {
  const which = `${areas.length === 0 ? "all the tests" : `the areas ${areas.join(" ")}`}${shard === "" ? "" : ` shard ${shard}`}`;
  const far = tests === null ? [] : [`at ${tests.ended}${tests.all === null ? "" : ` of ${tests.all}`} with ${tests.failed} failed`];
  return `Look into run ${run} of the tests: ${[text, `on ${name}`, which, ...far, `running for ${time}`].join(", ")}.`.replaceAll("\n", " ");
}

/** `marks` is what the icon and the X of the rows go by: `cancels`, as RunsTile has the runs whose X was clicked, `unstarted`, the `run` whose chat couldn't start, with `why`, or null, and `chat`, the `folder` that a chat would be shown in, or null, and whether that is `away`, as ChatStarter's `here` gives them. `on` is what they call with their run's number: `press` when the mouse is pressed on either, `cancel` for a click on the X, with the click's cx, and `ask` for one on the icon, with the chat's first message and the click's cx. */
function tile(t, at, width, now, marks, on) {
  const box = frame(t).gap(8);
  const title = div().flex_none().text_size(13).font_semibold().text_color(t.foreground).child("Test runs");
  if (at === null) return box.child(title).child("Looking…");
  if (at.problem !== undefined) return box.child(title).child(div().id("runs-problem").flex_none().truncate().text_color(t.ansi1).tooltip(at.problem).child(at.problem));
  const runs = busyOf(at.rows);
  const idle = at.rows.filter(({ state }) => state === "idle").length;
  // The names share a column that the longest one fits in, up to a limit.
  const nameWidth = Math.min(84, Math.max(54, ...runs.map(({ name }) => 7 * short(name).length)));
  const row = width < ONE_LINE ? twoLines : oneLine;
  const hasMarks = runs.some(({ run }) => run !== undefined);
  return box
    .child(h_flex().id("runs-head").flex_none().flex_wrap().gap_x(14).gap_y(4).items_baseline()
      .child(title)
      .child(figure(t, FIGURE, "running / machines", [runs.length, t.accent], [`/${runs.length + idle}`, t.dim]))
      .child(figure(t, FIGURE, "in the queue", [at.waiting, t.blocked]))
      .child(figure(t, FIGURE, "idle", [idle, t.foreground])))
    .child(runs.length === 0
      ? div().flex_1().min_h(0).child("No tests are running.")
      : v_flex().id("runs-list").flex_1().min_h(0).pr(8).overflow_y_scrollbar().children(runs.map((run, i) => row(t, partsOf(t, run, i, nameWidth, now, marks, on), i, hasMarks))))
    .when(at.waiting > 0, (el) => el.child(h_flex().id("runs-waiting").flex_none().flex_wrap().gap_x(8).gap_y(2).pt(6).items_center().border_t(1).border_color(t.border).text_size(11).text_color(t.blocked)
      .child(div().flex_none().size(7).rounded(4).border_1().border_color(t.blocked))
      .children(waitingParts(at).flatMap((part, i) => (i === 0 ? [part] : [div().flex_none().child("·"), part])))));
}

/** The parts of the line under the rows: how many of the runs that wait may go to any machine, and how many wait for each machine that they are pinned to, with why in a tooltip. A dispatcher of an older hive doesn't say that of any, so then all are in the first part. */
function waitingParts({ waiting, waitingFor = [] }) {
  const anywhere = waiting - waitingFor.reduce((sum, { runs }) => sum + runs, 0);
  const why = (name, runs) => (runs === 1 ? `test-on in hive.yaml pins this run to ${name}, so no other machine takes it.` : `test-on in hive.yaml pins these runs to ${name}, so no other machine takes them.`);
  return [
    ...(anywhere > 0 ? [div().font_semibold().child(`${anywhere} waiting`)] : []),
    ...waitingFor.map(({ name, runs }, i) => div().id(`runs-waiting-${i}`).font_semibold().tooltip(why(name, runs)).child(`${runs} waiting for ${short(name)}`)),
  ];
}

/** Large figures of the head row, in that size and each with its colour, and the words after them. The tile Fleet draws its own with it too. */
export function figure(t, size, words, ...figures) {
  return h_flex().flex_none().gap(5).items_baseline()
    .children(figures.map(([text, color]) => div().flex_none().font_family(MONO).text_size(size).line_height(1).font_semibold().text_color(color).child(String(text))))
    .child(div().flex_none().text_size(11).text_color(t.muted).child(words));
}

/** What a run's row has, each part by itself, for either form of the row to place. The shard, what failed, the chat icon and the X are null when there is none. Why the run couldn't be cancelled is in place of its text, or else why no chat about it could start. */
function partsOf(t, row, i, nameWidth, now, { cancels, unstarted, chat }, on) {
  const { name, text, since, tests, shard = "", run } = row;
  const failed = tests?.failed ?? 0;
  const count = tests === null ? "" : tests.all === null ? String(tests.ended) : `${tests.ended}/${tests.all}`;
  const time = ranFor(since, now);
  const why = cancels.get(run) ?? (unstarted !== null && unstarted.run === run ? unstarted.why : null);
  const says = why ?? text;
  return {
    text: div().id(`run-${i}-text`).truncate().font_semibold().text_color(why === null ? t.foreground : t.ansi1).tooltip(says).child(says.replaceAll("\n", " ")),
    shard: shard === "" ? null : div().id(`run-${i}-shard`).flex_none().px(6).rounded(4).border_1().border_color(t.border).text_size(10).text_color(t.muted).tooltip(`Shard ${shard.replace("/", " of ")}`).child(shard),
    name: div().id(`run-${i}-name`).flex_none().w(nameWidth).truncate().text_size(11).text_color(t.muted).tooltip(name).child(short(name)),
    bar: h_flex().id(`run-${i}-bar`).flex_1().min_w(24).child(bar(t, tests)),
    failed: failed === 0 ? null : div().flex_none().font_semibold().text_color(t.ansi1).child(`${failed} failed`),
    count: h_flex().flex_none().min_w(50).justify_end().font_family(MONO).text_size(11).text_color(t.muted).child(count),
    time: h_flex().flex_none().min_w(48).justify_end().font_family(MONO).text_size(11).text_color(t.foreground).child(time),
    icon: run === undefined ? null : iconOf(t, `run-${i}-chat`, chat, () => on.press(run), (cx) => on.ask(run, firstOf(row, time), cx)),
    cross: run === undefined ? null : markOf(t, `run-${i}-cancel`, "×", "Cancel this run", () => on.press(run), cancels.has(run) ? null : (cx) => on.cancel(run, cx)), // Dimmed from a click until the run has gone.
  };
}

/** The icon of a row that starts a chat about its run. With no Herdr space here to show the chat in, it is dimmed and says why when pointed at. */
function iconOf(t, id, { folder, away }, press, click) {
  const icon = svg("mods/hive/run-chat.svg").flex_none().size(ICON); // It has the colour of the mark that it is in.
  if (folder === null) return markOf(t, id, icon, away ? ELSEWHERE : NO_SPACE, press, null);
  return markOf(t, id, icon, "Look into this run in a chat", press, click);
}

/** A mark at the end of a row, such as its X, which has `drawn` in it, says `tip` when pointed at, and calls `press` when the mouse is pressed on it and `click` with a click's cx. With null in place of `click` it is dimmed, and a click does nothing. A press on it is kept from what is around it. */
function markOf(t, id, drawn, tip, press, click) {
  const mark = h_flex().id(id).flex_none().w(MARK).justify_center().tooltip(tip)
    .on_mouse_down("left", (_event, cx) => {
      cx.stop_propagation();
      press();
    }).child(drawn);
  if (click === null) return mark.text_color(t.dim);
  return mark.text_color(t.muted).cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click((_event, cx) => click(cx));
}

const present = (...parts) => parts.filter((part) => part !== null);

/** A run on one line, as the design has it. A run of no shard keeps the room for one, and so does one with no icon and no X while another row `hasMarks`, so that the columns are in line. */
function oneLine(t, { text, shard, name, bar, failed, count, time, icon, cross }, i, hasMarks) {
  return h_flex().id(`run-${i}`).flex_none().w_full().h(26).gap(8).items_center().border_t(1).border_color(t.border)
    .child(text.flex_none().w(190))
    .child(h_flex().flex_none().min_w(32).children(present(shard)))
    .children(present(name, bar, failed, count, time))
    .when(hasMarks, (el) => el.children([icon, cross].map((mark) => mark ?? div().flex_none().w(MARK))));
}

/** A run on two lines, in a tile that is too narrow for one. Each wraps where even that doesn't fit. */
function twoLines(t, { text, shard, name, bar, failed, count, time, icon, cross }, i) {
  const line = () => h_flex().w_full().flex_wrap().gap_x(8).items_center();
  return v_flex().id(`run-${i}`).flex_none().w_full().py(4).gap(2).border_t(1).border_color(t.border)
    .child(line().child(text.flex_1().min_w(80)).children(present(shard, failed, time, icon, cross)))
    .child(line().children(present(bar, name, count)));
}

/** What `herdr-app check` draws, so that a mistake in any of the states fails it: nothing read, a problem, no run, every kind of run, wide and narrow, with a chat icon, a dimmed one, one whose chat couldn't start and none, with an X, a dimmed one, one that couldn't be cancelled and none, and runs that wait for a machine that they are pinned to, beside runs with no number. */
const NOW = 1_000_000_000;
const busy = (name, text, more = {}) => ({ name, state: "busy", text, since: NOW - 35_000, tests: { ended: 11, failed: 0, all: 93 }, ...more });
const RUNS = {
  waiting: 9,
  rows: [
    busy("you@rent-8", "rate-limit-the-export · build", { run: 12, shard: "1/2", tests: { ended: 11, failed: 3, all: 93 } }),
    busy("john-ms-m5m", "merge-two-orders-that-one-customer-made · review", { run: 13, since: NOW - 359_000 }),
    busy("mini-1", "fix-the-order-totals · build", { run: 14, shard: "", tests: { ended: 87, failed: 0, all: null } }),
    busy("mini-2", "running tests", { since: null, tests: null }),
    { name: "mini-3", state: "idle", text: "idle", since: null, tests: null },
    { name: "mini-4", state: "unreachable", text: "unreachable", since: null, tests: null },
    { name: "mini-5", state: "off", text: "off", since: null, tests: null },
  ],
};
const MARKS = { cancels: new Map(), unstarted: null, chat: { folder: "/code", away: false } };
const CANCELS = new Map([[13, null], [14, "The dispatcher has no run 14. It may have ended already."]]);
const UNSTARTED = { run: 12, why: "Couldn't start a chat: herdr gave no answer in 10 seconds." };
const SAMPLES = [
  [null, 640],
  [{ problem: "The dispatcher gave no answer in 5 seconds." }, 640],
  [{ waiting: 0, rows: RUNS.rows.slice(4) }, 640],
  [RUNS, 640, { cancels: CANCELS, unstarted: UNSTARTED }],
  [RUNS, 200, { cancels: CANCELS, chat: { folder: null, away: false } }],
  [{ waiting: 4, waitingFor: [{ name: "this Mac", runs: 1 }, { name: "you@mini-1", runs: 2 }], rows: RUNS.rows.slice(3) }, 640],
];

export function samples(t) {
  return SAMPLES.map(([at, width, marks], i) => div().id(`runs-tile-sample-${i}`).w(width).h(232).flex_none().child(tile(t, at, width, NOW, { ...MARKS, ...marks }, { press() {}, cancel() {}, ask() {} })));
}
