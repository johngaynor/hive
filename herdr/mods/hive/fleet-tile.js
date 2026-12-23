// The tile Fleet of the layout hive-v3, at the top left of its view Compute: how
// many machines there are and how they stand, what the rented ones cost for an hour,
// and a row for each machine, the user's own first and then the rented ones. A click
// on a row picks its machine, and the pane at the right of the list has more on it.
// The pick is kept only here, so it lasts while Herdr runs.
//
// It reads nothing itself. The tile Test runs reads tests.ts every two seconds, also
// while Compute shows, and tests.js shares what it says. That has all of Herdr drawn
// again when it changes, but not as time goes by, so the tile looks by itself whether
// a time that it shows has changed. fleet.js works out what the rows and the pane say.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, window } from "herdr";
import { fleetOf, pickedOf } from "./fleet.js";
import { figure } from "./runs-tile.js";
import { ALONE, hereName, light, machines, standing } from "./tests.js";
import { frame } from "./tile.js";
import { v3View } from "./v3-view.js";

/** How often it looks whether a time has changed. */
const LOOK_MS = 2000;
const MONO = "JetBrains Mono";
/** The sizes of the figures in its head row, as the design has them: the counts, and what the rented ones cost. */
const COUNT = 20;
const SUM = 16;
/** The widths of the columns, as the design has them. What a machine runs takes the rest. */
const ICON = 15;
const NAME = 66;
const STATE = 74;
const UP = 52;
const PRICE = 58;
const GAP = 10;
/** The room at the right of the list for its scrollbar, which the column heads keep free too. */
const BAR = 8;
/** How wide the pane of the picked machine is, the room at its left, and the width of its labels, as the design has them. */
const PANE = 330;
const PANE_GAP = 16;
const LABEL = 66;

/** The full name of the picked machine, or null before a pick. It stays when the machine goes, or while the dispatcher can't say, so the machine is picked again once it is back. */
let picked = null;

function pick(name, cx) {
  picked = name;
  cx.notify();
}

export class FleetTile {
  /** The times that were last drawn. */
  drawn = "";

  constructor(cx) {
    if (checking()) return;
    cx.timer.every(LOOK_MS, (cx) => this.look(cx));
  }

  look(cx) {
    if (v3View() !== "compute" || window()?.visible === false) return;
    if (timesOf(fleetOf(machines(), hereName(), Date.now())) !== this.drawn) cx.notify(); // A redraw draws the whole window again.
  }

  draw(t) {
    const now = Date.now();
    const fleet = fleetOf(machines(), hereName(), now);
    this.drawn = timesOf(fleet);
    return tile(t, standing(), fleet, pickedOf(machines(), picked, hereName(), now));
  }
}

/** All in the rows that changes as time goes by. The pane has no other time than its machine's row. */
const timesOf = ({ sections }) => JSON.stringify(sections.map(({ rows }) => rows.map(({ runs, up }) => [runs, up])));

/** The tile, for how the dispatcher stands, as `standing` of tests.js has it, what fleetOf gives, and what pickedOf gives. */
function tile(t, stands, { counts, sections }, its) {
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
    .child(h_flex().flex_1().min_h(0).w_full().gap(PANE_GAP).items_stretch()
      .child(v_flex().flex_1().min_w(0).min_h(0).gap(8)
        .child(line().id("fleet-columns").h(18).pr(BAR).text_size(10).text_color(t.dim)
          .child(div().flex_none().w(ICON))
          .child(div().flex_none().w(NAME).child("Machine"))
          .child(div().flex_none().w(STATE).child("State"))
          .child(div().flex_1().min_w(0).child("Running"))
          .child(atRight(UP).child("Up"))
          .child(atRight(PRICE).child("Per hour")))
        .child(v_flex().id("fleet-list").flex_1().min_h(0).pr(BAR).overflow_y_scrollbar()
          .children(sections.flatMap(({ key, title, note, rows }) => [head(t, key, title, note), ...rows.map((row, i) => machine(t, `fleet-${key}-${i}`, key === "rented", row, row.full === its?.full))]))))
      .child(pane(t, its)))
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

/** The colour of the word for a machine's state. */
const colorOf = (t, state) => ({ busy: t.accent, idle: t.foreground, unreachable: t.ansi1, off: t.dim })[state];

/** The icon of one of the user's machines or of a rented one, greyed for one that is off. */
const iconOf = (t, isRented, state) => svg(isRented ? "mods/hive/cloud.svg" : "mods/hive/mini.svg").flex_none().size(ICON).text_color(state === "off" ? t.dim : isRented ? t.accent : t.foreground);

/** The picked machine, as pickedOf gives it, or what to do when there is none. */
function pane(t, its) {
  const box = v_flex().id("fleet-picked").flex_none().w(PANE).min_h(0).overflow_hidden().gap(7).pl(PANE_GAP).border_l(1).border_color(t.border).text_color(t.muted);
  if (its === null) return box.child("Pick a machine.");
  const { name, full, state, word, isRented, lines } = its;
  return box
    .child(h_flex().id("fleet-picked-head").flex_none().w_full().gap(8).items_center()
      .child(iconOf(t, isRented, state))
      .child(div().id("fleet-picked-name").min_w(0).truncate().text_size(14).font_semibold().text_color(state === "off" ? t.dim : t.foreground).tooltip(full).child(name))
      .child(div().flex_none().text_size(11).font_semibold().text_color(colorOf(t, state)).child(word)))
    .child(v_flex().flex_none().w_full()
      .children(lines.map(([label, text], i) => h_flex().flex_none().w_full().h(19).gap(8).items_center().text_size(11)
        .child(div().flex_none().w(LABEL).text_color(t.muted).child(label))
        .child(div().id(`fleet-picked-line-${i}`).flex_1().min_w(0).truncate().text_color(t.foreground).tooltip(text).child(text)))));
}

/** A machine's row, as fleetOf gives it, marked when it is the picked one. All of one that is off is greyed, but for the price of a rented one, which it still costs. */
function machine(t, id, isRented, { name, full, state, word, runs, shard, tip, up, price }, isPicked) {
  const isOff = state === "off";
  const its = div().id(`${id}-runs`).min_w(0).truncate().tooltip(tip).text_color({ busy: t.foreground, idle: t.muted, unreachable: t.ansi1, off: t.dim }[state]);
  const figure = (width, text, color) => atRight(width).font_family(MONO).text_size(11).text_color(text === "–" ? t.dim : color).child(text);
  return line().id(id).h(28).border_t(1).border_color(t.border).cursor_pointer().on_click((_event, cx) => pick(full, cx))
    .when(isPicked, (el) => el.bg(t.selected)).when(!isPicked, (el) => el.hover((s) => s.bg(t.hover)))
    .child(iconOf(t, isRented, state))
    .child(div().id(`${id}-name`).flex_none().w(NAME).truncate().font_semibold().text_color(isOff ? t.dim : t.foreground).tooltip(full).child(name))
    .child(h_flex().id(`${id}-state`).flex_none().w(STATE).gap(6).items_center().text_size(11).font_semibold().text_color(colorOf(t, state))
      .child(light(t, { state }))
      .child(word))
    .child(h_flex().flex_1().min_w(0).gap(8).items_center()
      .child(state === "busy" ? its.font_semibold().child(runs) : its.text_size(11).child(runs))
      .when(shard !== "", (el) => el.child(div().id(`${id}-shard`).flex_none().px(6).rounded(4).border_1().border_color(t.border).text_size(10).text_color(t.muted).tooltip(`Shard ${shard.replace("/", " of ")}`).child(shard))))
    .child(figure(UP, up, isOff ? t.dim : t.muted))
    .child(figure(PRICE, price, t.accent));
}

/** What `herdr-app check` draws, so that a mistake in any of the states fails it: nothing read, a problem, no dispatcher, a machine in each state, yours and rented, with none picked, and then one that runs, a rented one that runs and a rented one that is lost, each picked. */
const NOW = 1_000_000_000;
const row = (name, state, more = {}) => ({ name, state, text: state, more: null, since: NOW - 360_000, ...more });
const EACH = [
  row("busy", "busy", { text: "rate-limit-the-export-of-all-the-orders-that-one-customer-made · build", shard: "1/3" }),
  row("idle", "idle"),
  row("lost", "unreachable", { more: "can't run the tests: it has gone" }),
  row("off", "off", { more: "switched off for test runs" }),
];
const rented = EACH.map((row, i) => ({ ...row, name: `you@rent-${i + 8}`, rented: { price: 0.17, since: row.state === "unreachable" ? null : NOW - 4_320_000, cost: row.state === "unreachable" ? null : 0.2 } }));
const mine = row("this Mac", "busy", { text: "add-a-json-flag · build", tests: { ended: 41, failed: 0, all: 96 } });
const SAMPLES = [
  [null, []],
  [{ problem: "The dispatcher gave no answer in 5 seconds." }, []],
  [{ dispatcher: false }, [row("this Mac", "idle")]],
  [{ dispatcher: true }, [mine, ...EACH, ...rented]],
  [{ dispatcher: true }, [mine], mine.name],
  ...[rented[0], rented[2]].map((one) => [{ dispatcher: true }, [one], one.name]),
];

export function samples(t) {
  return SAMPLES.map(([stands, rows, name = null], i) => div().id(`fleet-tile-sample-${i}`).h(rows.length > 1 ? 400 : 160).flex_none().child(tile(t, stands, fleetOf(rows, null, NOW), pickedOf(rows, name, null, NOW))));
}
