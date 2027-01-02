// What the parts of the panel share of the machines that run tests: how each stands,
// with how far its run is, how many runs wait for one, the checkouts whose tests run or
// wait, and how busy each is. Also what
// several of them draw of a machine: its light, and for a row of its run the shard's
// tag, its name, and the bar, with what failed and the count, which the list Agents
// has of a card's tests too.
//
// How they stand is from tests.ts, which the tile Test runs, of runs-tile.js, has
// readTests here run. While a dispatcher runs on this computer, tests.ts has its
// machines and its queue. Without one, it has this computer alone. It asks no other
// machine, so a run's bar keeps moving while one gives no answer.
//
// How busy they are, the bar along the bottom has askMacs here read with macs.ts,
// which reads the others over SSH and can take a while, only while it shows its
// Machines widget. The tile Fleet has it run too, by askOthers, and keeps what it
// gives itself, in fleet-reads.js. This computer's readings are the bar's own.
import { PathBuilder, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { appHome, exec, setShared, shared } from "herdr";
import { keepReadings } from "./cells.js";
import { short } from "./readings.js";

const STANDS = "hive-machines";
const READINGS = "hive-readings";
const HERE = "hive-here";
const NAME = "hive-name";
const WAITING = "hive-waiting";
const TESTING = "hive-testing";
const STANDING = "hive-standing";
const HERE_READINGS = "hive-here-readings";
const MONO = "JetBrains Mono";
const DIAMOND = PathBuilder.fill().move_to("50%", "0%").line_to("100%", "50%").line_to("50%", "100%").line_to("0%", "50%").close().build();
const STRIPES = PathBuilder.stroke(4).move_to("0%", "50%").line_to("100%", "50%").dash_array([6, 6]).build();
/** How to have other machines run tests, which the tile Fleet says when no dispatcher runs. */
export const ALONE = "Run hive dispatcher here and hive worker on other machines, and they show here.";

/** Keeps how busy macs.ts says that each of the other machines is. It is shared so that it outlives Herdr's window. */
function keep(said) {
  const now = keepReadings(readings(), said);
  if (JSON.stringify(now) !== JSON.stringify(shared(READINGS))) setShared(READINGS, now); // It has every part of Herdr drawn again.
}

/** The machines and how each stands, this computer first, for the bar's Machines widget, the head row, the tiles Fleet and Needs you and the list Agents. None until that is known, or when the dispatcher can't say. */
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

/** How a machine stands, as the bar and the tile Fleet have it, with how far its run is for the bar's Machines widget. One that is switched off and has no run is `off`. While a dispatcher runs, each has `isOff`, also while it has a run, and `tier`. For the tile Fleet, a run of a shard has `shard`, and a rented machine `rented`, as tests.ts has them. For the tile Needs you, each has `isRented`, but not when the dispatcher doesn't say it. For the list Agents, a run has `checkout`, and `about` when the total of its tests is an estimate. */
const stands = ({ name, state, text, more, since, id = null, tests = null, about, checkout, isOff, tier, shard, rented, isRented }) => ({
  name, state, text, more, since, id, tests, ...(about ? { about } : {}), ...(checkout ? { checkout } : {}),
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

/** How many test runs wait in the dispatcher's queue, for the bar and the head row. None until that is known, or when the dispatcher can't say. */
export function waiting() {
  return shared(WAITING) ?? 0;
}

function tellWaiting(count = 0) {
  if (count !== waiting()) setShared(WAITING, count);
}

/** The checkout of each test run that goes on or waits, as `testing` of tests.ts has them, for the comb of the tile Needs you. None until that is known, or when the dispatcher can't say. */
export function testing() {
  return shared(TESTING) ?? [];
}

function tellTesting(checkouts = []) {
  if (JSON.stringify(checkouts) !== JSON.stringify(testing())) setShared(TESTING, checkouts);
}

/** Whether a dispatcher runs, as `{ dispatcher }`, or why it can't say how its machines stand or why the read failed, as `{ problem }`, for the tile Fleet. Null before the first read. */
export function standing() {
  return shared(STANDING) ?? null;
}

function tellStanding(at = null) {
  const now = at === null ? null : at.problem === undefined ? { dispatcher: at.dispatcher } : { problem: at.problem };
  if (JSON.stringify(now) !== JSON.stringify(standing())) setShared(STANDING, now);
}

/** Has no machine, no waiting run, no checkout of a run and nothing of the dispatcher known, as before the first read. Herdr keeps them from its last run, when they would pass for the ones now. The tile Test runs does this as it starts. How this computer last stood stays, as `here` says. */
export function forgetMachines() {
  tell();
  tellWaiting();
  tellTesting();
  tellStanding();
}

/**
 * Reads tests.ts, and shares how the machines stand, this computer and its
 * name, for the bar and the tile Fleet, how many runs wait, for the bar and the
 * head row, the checkouts of the runs, for the tile Needs you, and whether a
 * dispatcher runs or why it can't say, for the tile Fleet.
 * It gives what tests.ts said, with `problem` when the dispatcher couldn't say or
 * the read failed. The tile Test runs reads it.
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
  tellTesting(at?.testing);
  tellStanding(at);
  return at;
}

/** What tests.ts says. */
async function look() {
  const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/tests.ts`]);
  if (code !== 0) throw new Error(stderr.split("\n").find((line) => line.includes("Error: ")) ?? `node ended with ${code}`);
  return JSON.parse(stdout);
}

/** A shape for each state, so that it can be told without its colour. */
export function light(t, { state }) {
  if (state === "unreachable") return div().flex_none().size(8).mx(-1).child(diamond(t));
  return state === "busy" ? div().flex_none().size(6).bg(t.accent) : div().flex_none().size(6).border_1().border_color(t.dim);
}

/** The red diamond of a light that is unknown or out of reach, as big as what it is in. The bar's Watch light draws it too. */
export function diamond(t) {
  return paint(DIAMOND, t.ansi1);
}

/** How far a run is, as a bar, striped while no one knows how many tests there are. */
export function bar(t, tests) {
  const track = h_flex().flex_1().h(4).rounded(2).overflow_hidden().bg(t.surface);
  if (tests === null || tests.all === null) return track.child(div().size_full().opacity(0.5).child(paint(STRIPES, t.accent)));
  return track.child(div().h_full().w(`${tests.all === 0 ? 0 : (100 * tests.ended) / tests.all}%`).rounded(2).bg(t.accent));
}

/** The tag of the `shard` that a run is, such as 1/3, or null when it is none, which is "". The tile Test runs and a card's row in the list Agents place it, and the two below. */
export function shardTag(t, id, shard) {
  if (shard === "") return null;
  return div().id(id).flex_none().px(6).rounded(4).border_1().border_color(t.border).text_size(10).text_color(t.muted).tooltip(`Shard ${shard.replace("/", " of ")}`).child(shard);
}

/** The name of a run's machine, cut to `width`, with the whole of it in its tooltip. */
export function machineName(t, id, name, width) {
  return div().id(id).flex_none().w(width).truncate().text_size(11).text_color(t.muted).tooltip(name).child(short(name));
}

/** How wide the column is that the names of these machines share: the longest one fits in it, up to a limit. */
export function namesWidth(names) {
  return Math.min(84, Math.max(54, ...names.map((name) => 7 * short(name).length)));
}

/** What a row has of how far a run is, each part by itself, for the tile Test runs and a card's row in the list Agents to place: the bar in a box called `id`, what failed, or null when nothing did, and the count, which is the text `count`. */
export function progressParts(t, id, tests, count) {
  const failed = tests?.failed ?? 0;
  return {
    bar: h_flex().id(id).flex_1().min_w(24).child(bar(t, tests)),
    failed: failed === 0 ? null : div().flex_none().font_semibold().text_color(t.ansi1).child(`${failed} failed`),
    count: h_flex().flex_none().min_w(50).justify_end().font_family(MONO).text_size(11).text_color(t.muted).child(count),
  };
}

/** Herdr's own window takes the name here, so the kit's goes by this one. */
const paint = (path, color) => globalThis.window.paint_path(path, color).size_full();
