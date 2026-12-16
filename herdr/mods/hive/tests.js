// The Tests section: each machine that runs tests, with a bar for how far its
// run is, and how many runs wait for one. The bar is striped while no one knows
// how many tests there are, and dulled when the machine can't be reached.
//
// While a dispatcher runs on this computer, tests.ts has its machines and its
// queue, and macs.ts only reads how busy the others are. Without one, macs.ts
// also asks the machines that HIVE_TESTS_ON names how they stand, which can take
// a while. tests.ts puts that together with the runs of this computer, which it
// can read at any moment, so a bar keeps moving while a machine gives no answer.
// This only draws what they print.
import { PathBuilder, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, setShared, shared, window } from "herdr";
import { keepReadings } from "./cells.js";
import { age, short } from "./readings.js";

const KEY = "hive-macs";
const STANDS = "hive-machines";
const READINGS = "hive-readings";
const HERE = "hive-here";
const READ_MS = 2000;
const ASK_MS = 5000;
const DIAMOND = PathBuilder.fill().move_to("50%", "0%").line_to("100%", "50%").line_to("50%", "100%").line_to("0%", "50%").close().build();
const STRIPES = PathBuilder.stroke(4).move_to("0%", "50%").line_to("100%", "50%").dash_array([6, 6]).build();
const NO_LINE = "Set HIVE_TESTS_ON to the machines that can run tests, and they show here.";

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
const row = (name, state, text, more = {}) => ({ name, state, text, more: null, since: 0, tests: null, ...more });
const SAMPLES = [
  null,
  { problem: "Couldn't ask the machines" },
  { waiting: 0, rows: [] },
  {
    waiting: 3,
    rows: [
      row("this Mac", "busy", "add-a-json-flag · build", { tests: { ended: 212, failed: 1, all: 580 } }),
      row("you@mini-1", "busy", "export-orders · build", { tests: { ended: 87, failed: 0, all: null } }),
      row("mini-2", "busy", "running tests"),
      row("mini-3", "idle", "idle", { since: null }),
      row("mini-4", "unreachable", "unreachable", { more: "can't run the tests: Operation timed out" }),
    ],
  },
];

/**
 * Keeps what macs.ts printed, or null when it failed: how the machines said they
 * stand, and since when each has stood so. While a dispatcher runs it is
 * `{ workers }`, with only how busy each is. It is shared so that it outlives
 * Herdr's window.
 */
function keep(said) {
  const macs = said?.workers === undefined ? said : [];
  const before = shared(KEY)?.macs ?? [];
  const since = (mac) => before.find(({ name, state }) => name === mac.name && state === mac.state)?.since ?? Date.now();
  // How busy each is goes to a key of its own, so that tests.ts is given only how they stand.
  const now = macs === null ? { macs: before, problem: "Couldn't ask the machines" } : { macs: macs.map(({ reading: _reading, ...mac }) => ({ ...mac, since: since(mac) })) };
  if (JSON.stringify(now) !== JSON.stringify(shared(KEY))) setShared(KEY, now); // It has every part of Herdr drawn again.
  if (macs === null) return;
  const readings = keepReadings(shared(READINGS) ?? {}, said.workers ?? macs);
  if (JSON.stringify(readings) !== JSON.stringify(shared(READINGS))) setShared(READINGS, readings);
}

/** The machines and how each stands, this computer first, for the pixel hive, the grid of Machines and the Machines tab. None until they have been asked, or when they couldn't be. */
export function machines() {
  return shared(STANDS) ?? [];
}

/** What the other machines gave of how busy they are, by name: the last readings, and the one of the last time they were asked, or null. */
export function readings() {
  return shared(READINGS) ?? {};
}

/** The other machines, each once: those of the dispatcher, or without one those that HIVE_TESTS_ON names, in its order. These stay when they can't be asked. None until they have been. */
export function otherNames() {
  const others = machines()[0]?.worker ? machines().slice(1) : (shared(KEY)?.macs ?? []);
  return [...new Set(others.map(({ name }) => name))];
}

/** How a machine stands, as the pixel hive, the grid and the tab have it. One that a dispatcher has is a `worker`. */
const stands = ({ name, state, text, more, since, id = null, worker }) => ({ name, state, text, more, since, id, worker });

function tell(rows = []) {
  const now = rows.map(stands);
  if (JSON.stringify(now) !== JSON.stringify(machines())) setShared(STANDS, now);
}

/**
 * How this computer stands, or null until that is known. Unlike `machines()`,
 * it is known whatever is named in HIVE_TESTS_ON, and while the machines
 * couldn't be asked, since it is read on this computer. The Machines section
 * has its cell from this when there are no machines to show.
 */
export function here() {
  return shared(HERE) ?? null;
}

function tellHere(row) {
  const now = stands(row);
  if (JSON.stringify(now) !== JSON.stringify(here())) setShared(HERE, now);
}

export class TestsSection {
  at = null;
  drawn = "";
  busy = false;
  asked = false;
  asking = false;

  constructor(cx) {
    if (checking()) return;
    cx.timer.every(READ_MS, (cx) => this.read(cx));
    cx.timer.every(ASK_MS, (cx) => this.ask(cx));
    this.read(cx);
    this.ask(cx);
  }

  ask(cx) {
    const hidden = this.asked && window()?.visible === false; // The first look is never put off.
    if (this.asking || hidden) return;
    this.asking = true;
    cx.spawn(async (cx) => {
      const { code, stdout } = await exec("node", [`${appHome()}/mods/hive/macs.ts`]).catch(() => ({ code: 1 }));
      this.asking = false;
      this.asked = true;
      keep(code === 0 ? JSON.parse(stdout) : null);
      this.read(cx);
    });
  }

  read(cx) {
    const hidden = this.drawn !== "" && window()?.visible === false;
    if (this.busy || hidden) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        const { at, row } = await look();
        this.at = at;
        if (row !== undefined) tellHere(row);
      } catch (error) {
        this.at = { problem: error.message };
      }
      this.busy = false;
      tell(this.at?.rows);
      const now = JSON.stringify([this.at, this.at?.rows?.map(({ since }) => age(since))]);
      if (now === this.drawn) return;
      this.drawn = now;
      cx.notify();
    });
  }

  draw(t, narrow) {
    return section(t, narrow, this.at);
  }
}

export function samples(t) {
  return [false, true].flatMap((narrow) => SAMPLES.map((sample, i) => div().id(`tests-sample-${narrow}-${i}`).h(190).flex_none().child(section(t, narrow, sample))));
}

/**
 * What the Tests section shows, and the row of this computer. tests.ts asks no
 * machine, so it is run also when none is named or they couldn't be asked, for
 * that row: this computer may run tests whatever HIVE_TESTS_ON says. The
 * section has no rows then, as before. While a dispatcher runs, the rows are its
 * own, whatever came of asking the machines.
 */
async function look() {
  const { macs, problem } = shared(KEY) ?? {};
  const named = problem === undefined && macs !== undefined ? macs : [];
  let line;
  try {
    line = await ask(named);
  } catch (error) {
    if (named.length > 0) throw error;
    line = { waiting: 0, rows: [] }; // Nothing to show of it, as before, and no row of this computer.
  }
  if (line.problem !== undefined) return { at: { problem: line.problem } }; // The dispatcher couldn't say.
  const row = line.rows[0];
  if (line.dispatcher) return { at: line, row };
  if (problem !== undefined) return { at: { problem }, row };
  if (macs === undefined) return { at: null, row }; // They haven't answered yet.
  if (macs.length === 0) return { at: { waiting: 0, rows: [] }, row };
  return { at: line, row };
}

async function ask(macs) {
  const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/tests.ts`, JSON.stringify(macs)]);
  if (code !== 0) throw new Error(stderr.split("\n").find((line) => line.includes("Error: ")) ?? `node ended with ${code}`);
  return JSON.parse(stdout);
}

function section(t, narrow, at) {
  const box = v_flex().id("tests").size_full().overflow_y_scrollbar().bg(t.chrome).border_t(1).border_color(t.border).text_size(11).line_height(1.25).text_color(t.muted);
  const rows = at?.rows ?? [];
  if (narrow) return box.items_center().py(10).gap(8).children(rows.map((row) => div().id(`light-${row.name}`).p(3).child(light(t, row)).tooltip(`${row.name}: ${row.more ?? row.text}`)));
  const busy = rows.filter(({ state }) => state === "busy").length;
  const says = at === null ? "Looking…" : rows.length === 0 ? "" : `${busy} of ${rows.length} busy, ${at.waiting} in queue`;
  return box.px(16).py(8).gap(2)
    .child(h_flex().flex_none().gap(8).pb(2).child(div().flex_1().child("Tests")).child(div().flex_none().text_color(t.dim).child(says)))
    .when(at?.problem !== undefined, (el) => el.child(div().id("tests-problem").truncate().text_color(t.ansi1).tooltip(at.problem).child(at.problem)))
    .when(at?.rows?.length === 0, (el) => el.child(div().child(NO_LINE)))
    // The names share a column that the longest one fits in, up to what the sidebar has room for.
    .children(rows.map((row) => machine(t, row, Math.min(84, 6 * Math.max(...rows.map(({ name }) => short(name).length))))));
}

/** One machine: what it does, and below that how far its run is. Every bar is as long, whether or not there is a count beside it. */
function machine(t, { name, state, text, more, since, tests }, width) {
  const failed = tests?.failed ?? 0;
  const color = { busy: t.muted, idle: t.dim, unreachable: t.ansi1 }[state];
  return v_flex().id(`machine-${name}`).flex_none().w_full().pt(2).pb(6).gap(2).tooltip(`${name}: ${more ?? text}`)
    .child(h_flex().gap(6).items_center()
      .child(light(t, { state }))
      .child(div().flex_none().w(width).truncate().text_color(t.foreground).child(short(name)))
      .child(div().flex_1().min_w(0).truncate().text_color(color).child(text))
      .when(failed > 0, (el) => el.child(div().flex_none().text_color(t.ansi1).child(`${failed} failed`)))
      .child(div().flex_none().text_color(t.dim).child(age(since))))
    .child(h_flex().h(14).pl(12).gap(8).items_center()
      .child(bar(t, state, tests))
      .child(h_flex().flex_none().w(60).justify_end().text_color(t.dim).child(count(tests))));
}

/** A shape for each state, so that it can be told without its colour. The Machines section and the Machines tab draw it too. */
export function light(t, { state }) {
  if (state === "unreachable") return div().flex_none().size(8).mx(-1).child(paint(DIAMOND, t.ansi1));
  return state === "busy" ? div().flex_none().size(6).bg(t.accent) : div().flex_none().size(6).border_1().border_color(t.dim);
}

function bar(t, state, tests) {
  const track = h_flex().flex_1().h(4).rounded(2).overflow_hidden();
  if (state === "unreachable") return track.bg(t.dim).opacity(0.17);
  if (state === "idle") return track.bg(t.surface);
  if (tests === null || tests.all === null) return track.bg(t.surface).child(div().size_full().opacity(0.5).child(paint(STRIPES, t.accent)));
  return track.bg(t.surface).child(div().h_full().w(`${(100 * tests.ended) / tests.all}%`).rounded(2).bg(t.accent));
}

/** Herdr's own window takes the name here, so the kit's goes by this one. */
const paint = (path, color) => globalThis.window.paint_path(path, color).size_full();

function count(tests) {
  if (tests === null || tests.ended === 0) return "";
  return tests.all === null ? `${tests.ended} so far` : `${tests.ended} of ${tests.all}`;
}
