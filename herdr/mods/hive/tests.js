// The Tests section: each machine that runs tests, with a bar for how far its
// run is, and how many runs wait for one. The bar is striped while no one knows
// how many tests there are, and dulled when the machine can't be reached. A
// machine that is switched off for test runs and has no run is left out.
//
// While a dispatcher runs on this computer, tests.ts has its machines and its
// queue. Without one, it has this computer alone, and the section says how to
// have others run tests. It asks no other machine, so a bar keeps moving while
// one gives no answer. This only draws what it prints.
// The layout hive-v3 doesn't have the section, so there its tile Test runs, of runs-tile.js, reads it.
//
// This also keeps and shares what other parts of the panel show of the machines:
// how each stands, from tests.ts, and how busy each is, which the section
// neither reads nor shows. The bar along the bottom has askMacs here run macs.ts,
// which reads the others over SSH and can take a while, only while it shows its
// Machines widget. The tile Fleet of hive-v3 has it run too, by askOthers, and keeps
// what it gives itself, in fleet-reads.js. This computer's readings are the bar's own.
import { PathBuilder, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, setShared, shared, window } from "herdr";
import { keepReadings } from "./cells.js";
import { isV3 } from "./layout.js";
import { age, short } from "./readings.js";

const STANDS = "hive-machines";
const READINGS = "hive-readings";
const HERE = "hive-here";
const NAME = "hive-name";
const WAITING = "hive-waiting";
const STANDING = "hive-standing";
const HERE_READINGS = "hive-here-readings";
const READ_MS = 2000;
const DIAMOND = PathBuilder.fill().move_to("50%", "0%").line_to("100%", "50%").line_to("50%", "100%").line_to("0%", "50%").close().build();
const STRIPES = PathBuilder.stroke(4).move_to("0%", "50%").line_to("100%", "50%").dash_array([6, 6]).build();
/** How to have other machines run tests, for when no dispatcher runs. The tile Fleet says it too. */
export const ALONE = "Run hive dispatcher here and hive worker on other machines, and they show here.";

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
const row = (name, state, text, more = {}) => ({ name, state, text, more: null, since: 0, tests: null, ...more });
const SAMPLES = [
  null,
  { problem: "The dispatcher gave no answer in 5 seconds." },
  { dispatcher: false, waiting: 0, rows: [row("this Mac", "idle", "idle")] },
  { dispatcher: false, waiting: 0, rows: [row("this Mac", "busy", "add-a-json-flag · build", { tests: { ended: 212, failed: 1, all: 580 } })] },
  {
    dispatcher: true, waiting: 3,
    rows: [
      row("john-ms-m5m", "busy", "add-a-json-flag · build", { tests: { ended: 212, failed: 1, all: 580 } }),
      row("you@mini-1", "busy", "export-orders · build", { tests: { ended: 87, failed: 0, all: null }, areas: [], shard: "2/4" }),
      row("mini-6", "busy", "fix-the-watch · build", { tests: { ended: 40, failed: 2, all: 120 }, areas: ["tests", "herdr", "watch"], shard: "" }),
      row("mini-2", "busy", "running tests"),
      row("mini-3", "idle", "idle", { since: null }),
      row("mini-4", "unreachable", "unreachable", { more: "can't run the tests: Operation timed out" }),
      row("mini-5", "off", "off", { more: "switched off for test runs" }),
    ],
  },
];

/** Keeps how busy macs.ts says that each of the other machines is. It is shared so that it outlives Herdr's window. */
function keep(said) {
  const now = keepReadings(readings(), said);
  if (JSON.stringify(now) !== JSON.stringify(shared(READINGS))) setShared(READINGS, now); // It has every part of Herdr drawn again.
}

/** The machines and how each stands, this computer first, for the pixel hive, the bar's Machines widget, the Machines tab, and the head row and the tiles Fleet and Needs you of hive-v3. None until that is known, or when the dispatcher can't say. */
export function machines() {
  return shared(STANDS) ?? [];
}

/** What the other machines gave of how busy they are, by name: the last readings, and the one of the last time they were asked, or null. */
export function readings() {
  return shared(READINGS) ?? {};
}

/** The run of macs.ts that goes on, or null. */
let asking = null;

/** What macs.ts says of how busy each of the other machines is, or null when it fails. Who asks while it runs gets what that run gives, so that the bar and the tile Fleet don't each start SSH. */
export function askOthers() {
  asking ??= runMacs().finally(() => {
    asking = null;
  });
  return asking;
}

async function runMacs() {
  try {
    const { code, stdout } = await exec("node", [`${appHome()}/mods/hive/macs.ts`]);
    return code === 0 ? JSON.parse(stdout) : null;
  } catch {
    return null;
  }
}

/** Asks how busy the other machines are, and shares what they gave, or that none has a reading now when that fails. Only the bar does, while it shows its Machines widget. The tile Fleet keeps its own. */
export async function askMacs() {
  const said = await askOthers();
  if (said === null) dropReadings();
  else keep(said);
}

/** Has none of the other machines have a reading now, as once nothing asks them: an old figure would pass for the one now. Their charts stay. */
export function dropReadings() {
  keep(Object.keys(readings()).map((name) => ({ name })));
}

/**
 * This computer's readings, as the bar last read them for its Machines widget: the history, the reading now,
 * or null when it couldn't be read, and why, as `problem`. Null before that.
 * It shares them only while the bar shows Machines, since each change has every
 * part of Herdr drawn again.
 */
export function hereReadings() {
  return shared(HERE_READINGS) ?? null;
}

export function tellHereReadings(now) {
  if (JSON.stringify(now) !== JSON.stringify(hereReadings())) setShared(HERE_READINGS, now);
}

/** Has this computer have no reading now, as dropReadings does for the others. */
export function dropHereReading() {
  if (hereReadings() !== null) tellHereReadings({ ...hereReadings(), now: null });
}

/** The other machines, which are the dispatcher's. None without one, or while it can't say. */
export function otherNames() {
  return machines().slice(1).map(({ name }) => name);
}

/** How a machine stands, as the pixel hive, the bar and the tab have it, with how far its run is for the bar's Machines widget. One that is switched off and has no run is `off`, which each shows as idle with the word off. While a dispatcher runs, each has `isOff`, also while it has a run, for the Machines tab's switch, and `tier`, for its tag. For the tile Fleet, a run of a shard has `shard`, and a rented machine `rented`, as tests.ts has them. For the tile Needs you, each has `isRented`, but not when the dispatcher doesn't say it. */
const stands = ({ name, state, text, more, since, id = null, tests = null, isOff, tier, shard, rented, isRented }) => ({
  name, state, text, more, since, id, tests,
  ...(typeof isOff === "boolean" ? { isOff } : {}), ...(typeof tier === "number" ? { tier } : {}), ...(shard ? { shard } : {}), ...(rented ? { rented } : {}),
  ...(typeof isRented === "boolean" ? { isRented } : {}),
});

function tell(rows = []) {
  const now = rows.map(stands);
  if (JSON.stringify(now) !== JSON.stringify(machines())) setShared(STANDS, now);
}

/**
 * How this computer stood when that was last known, or null before that. Unlike
 * `machines()`, it stays while the dispatcher can't say how its machines stand.
 * The bar has its cell from this then.
 */
export function here() {
  return shared(HERE) ?? null;
}

function tellHere(row) {
  const now = stands(row);
  if (JSON.stringify(now) !== JSON.stringify(here())) setShared(HERE, now);
}

/** The name that the user gave this computer, or null when it has none. Each place that shows it has its own words for none. */
export function hereName() {
  return shared(NAME) ?? null;
}

function tellName(name = null) {
  if (name !== hereName()) setShared(NAME, name);
}

/** How many test runs wait in the dispatcher's queue, for the line under the word, the bar and the head row of hive-v3. None until that is known, or when the dispatcher can't say. */
export function waiting() {
  return shared(WAITING) ?? 0;
}

function tellWaiting(count = 0) {
  if (count !== waiting()) setShared(WAITING, count);
}

/** Whether a dispatcher runs, as `{ dispatcher }`, or why it can't say how its machines stand or why the read failed, as `{ problem }`, for the tile Fleet. Null before the first read. */
export function standing() {
  return shared(STANDING) ?? null;
}

function tellStanding(at = null) {
  const now = at === null ? null : at.problem === undefined ? { dispatcher: at.dispatcher } : { problem: at.problem };
  if (JSON.stringify(now) !== JSON.stringify(standing())) setShared(STANDING, now);
}

/** Has no machine, no waiting run and nothing of the dispatcher known, as before the first read. Herdr keeps them from its last run, when they would pass for the ones now. The tile Test runs does this as it starts in hive-v3. How this computer last stood stays, as `here` says. */
export function forgetMachines() {
  tell();
  tellWaiting();
  tellStanding();
}

export class TestsSection {
  at = null;
  drawn = "";
  busy = false;

  constructor(cx) {
    if (checking()) return;
    cx.timer.every(READ_MS, (cx) => this.read(cx));
    this.read(cx);
  }

  read(cx) {
    const hidden = this.drawn !== "" && window()?.visible === false; // The first look is never put off.
    if (this.busy || hidden || isV3()) return; // The tile Test runs reads tests.ts in V3.
    this.busy = true;
    cx.spawn(async (cx) => {
      this.at = await readTests();
      this.busy = false;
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

/** Folded, only the last one is drawn, which has every state: the check stops a drawing that takes too long. */
export function samples(t) {
  const sample = (at, narrow, name) => div().id(`tests-sample-${name}`).h(190).flex_none().child(section(t, narrow, at));
  return [...SAMPLES.map((at, i) => sample(at, false, i)), sample(SAMPLES.at(-1), true, "narrow")];
}

/**
 * Reads tests.ts, and shares how the machines stand, this computer and its
 * name, for the pixel hive, the bar and the Machines tab, and
 * how many runs wait, for the line under the word, and
 * whether a dispatcher runs or why it can't say, for the tile Fleet. It gives
 * what tests.ts said, with `problem` when the dispatcher couldn't say or the read failed. The Tests section reads it, and
 * in hive-v3 the tile Test runs.
 */
export async function readTests() {
  let at;
  try {
    at = await look(); // With `problem` when the dispatcher couldn't say.
    tellName(at.name);
    if (at.rows !== undefined) tellHere(at.rows[0]);
  } catch (error) {
    at = { problem: error.message };
  }
  tell(at?.rows);
  tellWaiting(at?.waiting);
  tellStanding(at);
  return at;
}

/** What tests.ts says, which is what the section shows. */
async function look() {
  const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/tests.ts`]);
  if (code !== 0) throw new Error(stderr.split("\n").find((line) => line.includes("Error: ")) ?? `node ended with ${code}`);
  return JSON.parse(stdout);
}

function section(t, narrow, at) {
  const box = v_flex().id("tests").size_full().overflow_y_scrollbar().bg(t.chrome).border_t(1).border_color(t.border).text_size(11).line_height(1.25).text_color(t.muted);
  const rows = (at?.rows ?? []).filter(({ state }) => state !== "off"); // The Machines tab shows those, and switches them back on.
  if (narrow) return box.items_center().py(10).gap(8).children(rows.map((row) => div().id(`light-${row.name}`).p(3).child(light(t, row)).tooltip(`${row.name}: ${row.more ?? row.text}`)));
  const busy = rows.filter(({ state }) => state === "busy").length;
  const says = at === null ? "Looking…" : rows.length === 0 ? "" : `${busy} of ${rows.length} busy, ${at.waiting} in queue`;
  return box.px(16).py(8).gap(2)
    .child(h_flex().flex_none().gap(8).pb(2).child(div().flex_1().child("Tests")).child(div().flex_none().text_color(t.dim).child(says)))
    .when(at?.problem !== undefined, (el) => el.child(div().id("tests-problem").truncate().text_color(t.ansi1).tooltip(at.problem).child(at.problem)))
    // The names share a column that the longest one fits in, up to what the sidebar has room for.
    .children(rows.map((row) => machine(t, row, Math.min(84, 6 * Math.max(...rows.map(({ name }) => short(name).length))))))
    .when(at?.dispatcher === false, (el) => el.child(div().flex_none().child(ALONE)));
}

/** One machine: what it does, and below that how far its run is. Every bar is as long, whether or not there is a count beside it. */
function machine(t, { name, state, text, more, since, tests, areas, shard }, width) {
  const failed = tests?.failed ?? 0;
  const of = tag(areas, shard);
  const color = { busy: t.muted, idle: t.dim, unreachable: t.ansi1 }[state];
  return v_flex().id(`machine-${name}`).flex_none().w_full().pt(2).pb(6).gap(2).tooltip(`${name}: ${more ?? text}`)
    .child(h_flex().gap(6).items_center()
      .child(light(t, { state }))
      .child(div().flex_none().w(width).truncate().text_color(t.foreground).child(short(name)))
      .child(div().flex_1().min_w(0).truncate().text_color(color).child(text))
      .when(of !== "", (el) => el.child(div().flex_none().text_color(t.dim).child(of)))
      .when(failed > 0, (el) => el.child(div().flex_none().text_color(t.ansi1).child(`${failed} failed`)))
      .child(div().flex_none().text_color(t.dim).child(age(since))))
    .child(h_flex().h(14).pl(12).gap(8).items_center()
      .child(bar(t, state, tests))
      .child(h_flex().flex_none().w(60).justify_end().text_color(t.dim).child(count(tests))));
}

/** The most characters of a run's areas that its tag has. Past that, it has one fewer and an ellipsis. */
const TAG_MOST = 12;

/** Which of the tests a run is of: its shard, such as 2/4, or the names of its areas, or "" for all the tests as one run, and when nothing is known of it. The tooltip has them in full. */
function tag(areas = [], shard = "") {
  if (shard !== "") return shard;
  const names = areas.join(" ");
  return names.length > TAG_MOST ? `${names.slice(0, TAG_MOST - 1)}…` : names;
}

/** A shape for each state, so that it can be told without its colour. The Machines and Rented tabs draw it too. */
export function light(t, { state }) {
  if (state === "unreachable") return div().flex_none().size(8).mx(-1).child(diamond(t));
  return state === "busy" ? div().flex_none().size(6).bg(t.accent) : div().flex_none().size(6).border_1().border_color(t.dim);
}

/** The red diamond of a light that is unknown or out of reach, as big as what it is in. The bar's Watch light draws it too. */
export function diamond(t) {
  return paint(DIAMOND, t.ansi1);
}

/** How far a run is, as a bar, striped while no one knows how many tests there are. The tile Test runs draws it too. */
export function bar(t, state, tests) {
  const track = h_flex().flex_1().h(4).rounded(2).overflow_hidden();
  if (state === "unreachable") return track.bg(t.dim).opacity(0.17);
  if (state === "idle") return track.bg(t.surface);
  if (tests === null || tests.all === null) return track.bg(t.surface).child(div().size_full().opacity(0.5).child(paint(STRIPES, t.accent)));
  return track.bg(t.surface).child(div().h_full().w(`${tests.all === 0 ? 0 : (100 * tests.ended) / tests.all}%`).rounded(2).bg(t.accent));
}

/** Herdr's own window takes the name here, so the kit's goes by this one. */
const paint = (path, color) => globalThis.window.paint_path(path, color).size_full();

function count(tests) {
  if (tests === null || tests.ended === 0) return "";
  return tests.all === null ? `${tests.ended} so far` : `${tests.ended} of ${tests.all}`;
}
