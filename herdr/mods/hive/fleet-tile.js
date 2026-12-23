// The tile Fleet of the layout hive-v3, at the top left of its view Compute: how
// many machines there are and how they stand, what the rented ones cost for an hour,
// and a row for each machine, the user's own first and then the rented ones.
//
// It reads nothing itself. The tile Test runs reads tests.ts every two seconds, also
// while Compute shows, and tests.js shares what it says. That has all of Herdr drawn
// again when it changes, but not as time goes by, so the tile looks by itself whether
// a time that it shows has changed. fleet.js works out what the rows say.
//
// The row of a rented machine that is idle has the button Give back, which returns it
// to AWS. giving.js does that, and knows which are on their way, whatever state the
// dispatcher has them in, and why one couldn't be given back, which is under its row.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, window } from "herdr";
import { BLINK_MS } from "./dropdown.js";
import { fleetOf } from "./fleet.js";
import { forgetGone, giveBack, givingNow, givingOf } from "./giving.js";
import { figure } from "./runs-tile.js";
import { small, smallAtWork } from "./switch.js";
import { ALONE, hereName, light, machines, standing } from "./tests.js";
import { frame } from "./tile.js";
import { v3View } from "./v3-view.js";

/** How often it looks whether a time has changed. */
const LOOK_MS = 2000;
const MONO = "JetBrains Mono";
/** The sizes of the figures in its head row, as the design has them: the counts, and what the rented ones cost. */
const COUNT = 20;
const SUM = 16;
/** The widths of the columns, as the design has them, but for that of the button, which has 66 there: Giving back… with its square needs more. What a machine runs takes the rest. */
const ICON = 15;
const NAME = 66;
const STATE = 74;
const BUTTON = 104;
const UP = 52;
const PRICE = 58;
const GAP = 10;
/** The room at the right of the list for its scrollbar, which the column heads keep free too. */
const BAR = 8;

export class FleetTile {
  /** The times that were last drawn, and which machines were on their way back or couldn't be given back. */
  drawn = "";
  /** Whether the square of each Giving back… is faint now. */
  faint = false;

  constructor(cx) {
    if (checking()) return;
    cx.timer.every(LOOK_MS, (cx) => this.look(cx));
    cx.timer.every(BLINK_MS, (cx) => this.blink(cx));
  }

  look(cx) {
    if (!isSeen()) return;
    if (changing(fleetOf(machines(), hereName(), Date.now())) !== this.drawn) cx.notify(); // A redraw draws the whole window again.
  }

  /** Turns the squares faint or back, only while a machine that is listed is on its way back and the tile can be seen, since that draws the whole window again too. */
  blink(cx) {
    if (!isSeen() || !machines().some(({ name }) => givingOf(name).busy)) return;
    this.faint = !this.faint;
    cx.notify();
  }

  draw(t) {
    forgetGone();
    const fleet = fleetOf(machines(), hereName(), Date.now());
    this.drawn = changing(fleet);
    return tile(t, standing(), fleet, { givingOf, giveBack, faint: this.faint });
  }
}

const isSeen = () => v3View() === "compute" && window()?.visible !== false;

/** All in the rows that changes with no change of the machines: as time goes by, and as one is given back, which a tile made anew meanwhile isn't told of. */
const changing = ({ sections }) => JSON.stringify([sections.map(({ rows }) => rows.map(({ runs, up }) => [runs, up])), givingNow()]);

/** The tile, for how the dispatcher stands, as `standing` of tests.js has it, and what fleetOf gives. `giving` has how it stands with giving a machine back, as `givingOf` of giving.js, what a click on Give back does, as `giveBack`, and whether the squares are `faint`. */
function tile(t, stands, { counts, sections }, giving) {
  const box = frame(t).gap(8);
  const title = div().flex_none().text_size(13).font_semibold().text_color(t.foreground).child("Fleet");
  if (stands === null) return box.child(title).child("Looking…");
  if (stands.problem !== undefined) return box.child(title).child(div().id("fleet-problem").flex_none().truncate().text_color(t.ansi1).tooltip(stands.problem).child(stands.problem));
  return box
    .child(h_flex().id("fleet-head").flex_none().flex_wrap().gap_x(14).gap_y(4).items_baseline()
      .child(title)
      .child(figure(t, COUNT, "machines", [counts.machines, t.foreground]))
      .child(figure(t, COUNT, "running", [counts.running, t.accent]))
      .child(figure(t, COUNT, "idle", [counts.idle, t.foreground]))
      .child(figure(t, COUNT, "in trouble", [counts.trouble, counts.trouble > 0 ? t.ansi1 : t.foreground]))
      .child(div().flex_1())
      .child(figure(t, SUM, `an hour for ${counts.rented} rented`, [counts.hour, t.accent])))
    .child(line().id("fleet-columns").h(18).pr(BAR).text_size(10).text_color(t.dim)
      .child(div().flex_none().w(ICON))
      .child(div().flex_none().w(NAME).child("Machine"))
      .child(div().flex_none().w(STATE).child("State"))
      .child(div().flex_1().min_w(0).child("Running"))
      .child(atRight(BUTTON))
      .child(atRight(UP).child("Up"))
      .child(atRight(PRICE).child("Per hour")))
    .child(v_flex().id("fleet-list").flex_1().min_h(0).pr(BAR).overflow_y_scrollbar()
      .children(sections.flatMap(({ key, title, note, rows }) => [head(t, key, title, note), ...rows.flatMap((row, i) => machine(t, `fleet-${key}-${i}`, key === "rented", row, giving))])))
    .when(!stands.dispatcher, (el) => el.child(div().id("fleet-alone").flex_none().child(`No dispatcher is running. ${ALONE}`)));
}

const line = () => h_flex().flex_none().w_full().gap(GAP).items_center();
const atRight = (width) => h_flex().flex_none().w(width).justify_end();

/** The line over a section's rows, with what its machines cost at the right, when there is something to say of that. */
function head(t, key, title, note) {
  return h_flex().id(`fleet-${key}`).flex_none().w_full().h(22).gap(8).items_center().text_size(10).text_color(t.dim)
    .child(div().flex_none().child(title))
    .child(div().flex_1().h(1).bg(t.border))
    .when(note !== "", (el) => el.child(div().flex_none().child(note)));
}

/** A machine's row, as fleetOf gives it, and under it why it couldn't be given back, if it couldn't. All of one that is off is greyed, but for the price of a rented one, which it still costs. */
function machine(t, id, isRented, { name, full, state, word, runs, shard, tip, up, price, canGiveBack }, { givingOf, giveBack, faint }) {
  const { busy, why } = givingOf(full);
  const isOff = state === "off";
  const color = { busy: t.accent, idle: t.foreground, unreachable: t.ansi1, off: t.dim }[state];
  const its = div().id(`${id}-runs`).min_w(0).truncate().tooltip(tip).text_color({ busy: t.foreground, idle: t.muted, unreachable: t.ansi1, off: t.dim }[state]);
  const figure = (width, text, color) => atRight(width).font_family(MONO).text_size(11).text_color(text === "–" ? t.dim : color).child(text);
  const button = () => (busy ? smallAtWork(t, `${id}-back`, "Giving back…", faint) : small(t, `${id}-back`, "Give back", "Give it back to AWS, as hive rent down does", (_event, cx) => giveBack(full, cx)));
  const row = line().id(id).h(28).border_t(1).border_color(t.border)
    .child(svg(isRented ? "mods/hive/cloud.svg" : "mods/hive/mini.svg").flex_none().size(ICON).text_color(isOff ? t.dim : isRented ? t.accent : t.foreground))
    .child(div().id(`${id}-name`).flex_none().w(NAME).truncate().font_semibold().text_color(isOff ? t.dim : t.foreground).tooltip(full).child(name))
    .child(h_flex().id(`${id}-state`).flex_none().w(STATE).gap(6).items_center().text_size(11).font_semibold().text_color(color)
      .child(light(t, { state }))
      .child(word))
    .child(h_flex().flex_1().min_w(0).gap(8).items_center()
      .child(state === "busy" ? its.font_semibold().child(runs) : its.text_size(11).child(runs))
      .when(shard !== "", (el) => el.child(div().id(`${id}-shard`).flex_none().px(6).rounded(4).border_1().border_color(t.border).text_size(10).text_color(t.muted).tooltip(`Shard ${shard.replace("/", " of ")}`).child(shard))))
    // The box keeps a click from the row, also one on the button at work, such as the second of a double click.
    .child(atRight(BUTTON).when(busy || canGiveBack, (el) => el.child(div().id(`${id}-back-box`).text_size(11).font_medium().on_click((_event, cx) => cx.stop_propagation()).child(button()))))
    .child(figure(UP, up, isOff ? t.dim : t.muted))
    .child(figure(PRICE, price, t.accent));
  if (why === null) return [row];
  return [row, div().id(`${id}-failed`).flex_none().w_full().pl(ICON + GAP).pb(6).truncate().text_size(11).text_color(t.ansi1).tooltip(why).child(why.replaceAll("\n", " "))];
}

/** What `herdr-app check` draws, so that a mistake in any of the states fails it: nothing read, a problem, no dispatcher, and a machine in each state, yours and rented, the idle one of which has Give back. Then, with its height and what `whys` of giving.js has: one that couldn't be given back and one on its way, and one on its way with its square faint. */
const NOW = 1_000_000_000;
const row = (name, state, more = {}) => ({ name, state, text: state, more: null, since: NOW - 360_000, ...more });
const EACH = [
  row("busy", "busy", { text: "rate-limit-the-export-of-all-the-orders-that-one-customer-made · build", shard: "1/3" }),
  row("idle", "idle"),
  row("lost", "unreachable", { more: "can't run the tests: it has gone" }),
  row("off", "off", { more: "switched off for test runs" }),
];
const rented = EACH.map((row, i) => ({ ...row, name: `you@rent-${i + 8}`, rented: { price: 0.17, since: row.state === "unreachable" ? null : NOW - 4_320_000, cost: null } }));
const SAMPLES = [
  [null, []],
  [{ problem: "The dispatcher gave no answer in 5 seconds." }, []],
  [{ dispatcher: false }, [row("this Mac", "idle")]],
  [{ dispatcher: true }, [row("this Mac", "busy", { text: "add-a-json-flag · build" }), ...EACH, ...rented], 400],
  [{ dispatcher: true }, [row("this Mac", "idle"), ...rented], 260, { "you@rent-9": "hive can't reach AWS with this computer's sign-in: Unable to locate credentials. Sign in, such as with aws sso login or aws configure, and run this again.\nrent-9 wasn't given back. It gets test runs again.", "you@rent-11": null }],
  [{ dispatcher: true }, [row("this Mac", "idle"), rented[1]], 160, { "you@rent-9": null }, true],
];

export function samples(t) {
  return SAMPLES.map(([stands, rows, height = 160, whys = {}, faint = false], i) => {
    const giving = { givingOf: (name) => ({ busy: whys[name] === null, why: whys[name] ?? null }), giveBack: () => {}, faint };
    return div().id(`fleet-tile-sample-${i}`).h(height).flex_none().child(tile(t, stands, fleetOf(rows, null, NOW), giving));
  });
}
