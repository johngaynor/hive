// The tile Fleet of the layout hive-v3, at the top right of its view Compute, beside
// Autoscaler and over Scaling trends: how many machines there are and how they stand,
// what the rented ones cost for an hour, and a row for each machine, the user's own
// first and then the rented ones. A click on a row picks its machine, and the pane
// under the list has more on it.
//
// It doesn't read how they stand. The tile Test runs reads tests.ts every two seconds,
// also while Compute shows, and tests.js shares what it says. That has all of Herdr drawn
// again when it changes, but not as time goes by, so the tile looks by itself whether
// a time that it shows has changed. How busy the machines are it reads itself, every 5
// seconds while Compute shows, with fleet-reads.js. fleet.js works out what the rows and
// the pane say.
//
// The pane has the CPU and memory of the picked machine too, each with a chart of the
// last 30 minutes, from the readings that fleet-reads.js keeps. The charts are drawn as
// those of the tile This Mac, by its own code.
//
// The pane also lists the last runs of the picked machine, which fleet-runs.js reads
// as it is picked, and again as the tile looks once a run on it has ended.
//
// A row of filters over the list picks which machines it has. That pick and the
// picked machine are kept only here, so they last while Herdr runs, also over a
// switch to another view and back. All is picked when it starts, and no
// machine.
//
// The row of a rented machine that is idle has the button Give back, which returns it
// to AWS. The pane has it too, and Give back when done for a rented machine that has a
// run, which ends first. giving.js does both, and knows which are on their way, whatever
// state the dispatcher has them in, and why one couldn't be given back. The row and the
// pane both go by that. The pane's button is at the right end of its first line. Why it
// failed is under the row, and under the machine's lines in the middle of the pane, which
// scroll with it.
//
// The row of a machine that is lost has a chat icon in the place of that button, but
// not while the machine is on its way back. A click on it starts a chat in the Herdr
// space you are in, through space-chat.js, whose first message has the machine and the
// whole reason, so that it can look into it. When the chat can't start, a line over the
// list says why, until one does.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, window } from "herdr";
import { pill } from "./boxes.js";
import { BLINK_MS } from "./dropdown.js";
import { FleetReads, READ_MS, fleetHistory } from "./fleet-reads.js";
import { lookAtRuns, readRuns, runsOf } from "./fleet-runs.js";
import { BARS, FILTERS, fleetOf, pickedOf, ranOf } from "./fleet.js";
import { forgetGone, giveBack, givingNow, givingOf } from "./giving.js";
import { chart, under } from "./mac-tile.js";
import { figure, ranFor } from "./runs-tile.js";
import { ChatStarter, chatIcon } from "./space-chat.js";
import { small, smallAtWork } from "./switch.js";
import { ALONE, hereName, light, machines, standing } from "./tests.js";
import { frame } from "./tile.js";
import { v3View } from "./v3-view.js";

/** How often it looks whether a time has changed, or Compute has come on. */
const LOOK_MS = 2000;
const MONO = "JetBrains Mono";
/** The sizes of the figures in its head row, as the design has them: the counts, and what the rented ones cost. */
const COUNT = 20;
const SUM = 16;
/** The widths of the columns, as the design has them, but for that of the button, which has 66 there: Giving back… with its square needs more. What a machine runs takes the rest. */
const ICON = 15;
const NAME = 66;
const STATE = 74;
const LOAD = 80;
/** The bar in the columns CPU and Memory, beside the figure. */
const TRACK = 46;
/** From this wide the tile has all its columns at those widths, as in a window about 2020 wide. Below it, a row has no Up and no Per hour, which the pane has for the picked machine in its line Up, cut short where it doesn't fit, with all of it in the tooltip, and shorter bars, to leave more room for what a machine runs. From about 453 down, as in a window less than about 1520 wide, even that doesn't fit, and the end of the rows is cut off. */
const ALL_COLUMNS = 754;
const SHORT_LOAD = 50;
const SHORT_TRACK = 16;
const BUTTON = 104;
const UP = 52;
const PRICE = 58;
const GAP = 10;
/** The room at the right of the list for its scrollbar, which the column heads keep free too. */
const BAR = 8;
/** What the frame of the tile takes of its width: its padding and its border, on both sides. */
const FRAME = 26;
/** How high the row of three columns in the pane of the picked machine is, the room between them, which the last two also have after the line at their left, and the width of the labels, as the design has them. */
const PANE_ROW = 112;
const PANE_GAP = 16;
const LABEL = 66;
/** How much of the columns' width the first one has, with the cells of CPU and Memory: they are 1.25, 1 and 1 wide. */
const CELLS_SHARE = 1.25 / 3.25;
/** The size of the figure in the pane's cells of CPU and Memory, and how high their charts are, as the design has them. */
const NOW_SIZE = 15;
const CHART = 24;
/** The height of a run's row in the pane, and the least width of how long it took, as the design has them. A time such as 10m 05s takes more. */
const RUN = 21;
const TOOK = 44;
/** The filters at the left of their row, and those at its right. */
const LEFT = ["all", "running", "idle", "trouble"];
const RIGHT = ["yours", "rented"];

/** The filter that is picked, a key of FILTERS. */
let picked = "all";

/** The full name of the picked machine, or null before a pick. It stays when the machine goes, or while the dispatcher can't say, so the machine is picked again once it is back. */
let pickedMachine = null;

function pickMachine(name, cx) {
  pickedMachine = name;
  const row = pickedRow();
  if (row !== undefined) readRuns(row, cx); // It can have gone since the row was drawn. Then a look reads them once it is back.
  cx.notify();
}

/** How the picked machine stands, as tests.js shares it, or undefined with none, or once it is gone. */
const pickedRow = () => machines().find(({ name }) => name === pickedMachine);

export class FleetTile {
  /** What `changing` gave when it was last drawn. */
  drawn = "";
  /** How busy the machines are. */
  reads = new FleetReads((cx) => this.redraw(cx));
  /** Whether the square of each Giving back… is faint now. */
  faint = false;
  /** Starts the chat of a click on the chat icon of a lost machine. */
  chats = new ChatStarter();

  constructor(cx) {
    if (checking()) return;
    cx.timer.every(LOOK_MS, (cx) => this.look(cx));
    cx.timer.every(READ_MS, (cx) => this.reads.look(cx, true));
    cx.timer.every(BLINK_MS, (cx) => this.blink(cx));
    this.reads.look(cx, false);
  }

  /** What the tile shows now, with the filter that is picked. */
  fleet() {
    return fleetOf(machines(), hereName(), Date.now(), picked, this.reads.now);
  }

  /** What the pane shows now, or null with no picked machine. The filter doesn't change it. */
  pane() {
    return pickedOf(machines(), pickedMachine, hereName(), Date.now(), this.reads.now, fleetHistory());
  }

  /** Sees whether Compute has come on, whether it is time to read the picked machine's runs again, and whether the tile would say something else. */
  look(cx) {
    this.reads.look(cx, false);
    if (this.reads.on) lookAtRuns(pickedRow(), cx);
    this.redraw(cx);
  }

  /** Has Herdr draw the tile again when it shows and would say something else. */
  redraw(cx) {
    if (this.reads.on && changing(this.fleet(), this.pane()) !== this.drawn) cx.notify(); // A redraw draws the whole window again.
  }

  /** Turns the squares faint or back, only while a machine in the list or the pane is on its way back and the tile can be seen, since that draws the whole window again too. */
  blink(cx) {
    if (!isSeen()) return;
    const shown = [...this.fleet().sections.flatMap(({ rows }) => rows), this.pane()];
    if (!shown.some((one) => one !== null && givingOf(one.full).busy)) return;
    this.faint = !this.faint;
    cx.notify();
  }

  draw(t, _narrow, width, _height, cx) {
    this.reads.look(cx, false); // It is also drawn while it doesn't show.
    forgetGone();
    const fleet = this.fleet();
    const its = this.pane();
    this.drawn = changing(fleet, its);
    const pick = (filter, cx) => {
      picked = filter;
      cx.notify();
    };
    return tile(t, standing(), fleet, picked, pick, { givingOf, giveBack, faint: this.faint }, its, runsOf(its?.full), width, this.chats.here());
  }
}

const isSeen = () => v3View() === "compute" && window()?.visible !== false;

/** All in the rows and the pane that changes without tests.js having Herdr draw again: as time goes by, with the figures that the tile reads and the bars of them, which move on, and as one is given back and as the runs of the picked one are read, which a tile made anew meanwhile isn't told of. The pane's machine can be one that the filter leaves out of the rows. */
const changing = ({ sections }, its) => JSON.stringify([sections.map(({ rows }) => rows.map(({ runs, up, cpu, memory }) => [runs, up, cpu.text, memory.text])), givingNow(), its?.lines, its?.cpu.text, its?.memory.text, its?.bars, runsOf(its?.full)]);

/** The tile, for how the dispatcher stands, as `standing` of tests.js has it, what fleetOf gives for the filter `shows`, what pickedOf gives, and the `runs` of that machine, as runsOf of fleet-runs.js has them. A click on a filter gives it to `pick`. `giving` has how it stands with giving a machine back, as `givingOf` of giving.js, what a click on Give back does, as `giveBack`, and whether the squares are `faint`. `width` is how wide the tile is, and `chat` what ChatStarter's `here` gives. Why the last chat couldn't start is there only while a row has a chat icon, which can start the next one. */
function tile(t, stands, { counts, filters, sections }, shows, pick, giving, its, runs, width, chat) {
  const hasIcon = sections.some(({ rows }) => rows.some((row) => canLook(row, giving)));
  const hasAll = width >= ALL_COLUMNS;
  const loadWidth = hasAll ? LOAD : SHORT_LOAD;
  // In trouble has the light of a machine that is lost, while there is one.
  const lightOf = (key) => (key === "trouble" && filters.trouble > 0 ? light(t, { state: "unreachable" }) : null);
  const pills = (keys) => keys.map((key) => pill(t, FILTERS[key].word, key === shows, filters[key], (cx) => pick(key, cx), { zero: true, light: lightOf(key) }));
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
    .child(h_flex().id("fleet-filters").flex_none().flex_wrap().gap(2).items_center()
      .children(pills(LEFT))
      .child(div().flex_1())
      .children(pills(RIGHT)))
    .child(line().id("fleet-columns").h(18).pr(BAR).text_size(10).text_color(t.dim)
      .child(div().flex_none().w(ICON))
      .child(div().flex_none().w(NAME).child("Machine"))
      .child(div().flex_none().w(STATE).child("State"))
      .child(div().flex_none().w(loadWidth).child("CPU"))
      .child(div().flex_none().w(loadWidth).child("Memory"))
      .child(div().flex_1().min_w(0).child("Running"))
      .child(atRight(BUTTON))
      .when(hasAll, (el) => el.child(atRight(UP).child("Up")).child(atRight(PRICE).child("Per hour"))))
    .when(hasIcon && chat.problem !== null, (el) => el.child(div().id("fleet-chat-why").flex_none().w_full().text_color(t.ansi1).child(chat.problem)))
    .child(v_flex().id("fleet-list").flex_1().min_h(0).w_full().pr(BAR).overflow_y_scrollbar()
      .children(sections.flatMap(({ key, title, note, rows }) => [head(t, key, title, note), ...rows.flatMap((row, i) => machine(t, `fleet-${key}-${i}`, key === "rented", row, giving, row.full === its?.full, hasAll, chat))])))
    .child(pane(t, its, giving, runs, width))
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

/** The colour of a CPU or memory past a limit, or undefined for one that isn't. Herdr has no name of its own for a warning. The colour of what needs you is the same orange. */
const pastOf = (t, level) => ({ warning: t.blocked, critical: t.ansi1 })[level];

/** The colour of the figure of a CPU or memory, in a row and in the pane. */
const inkOf = (t, level, isOff) => pastOf(t, level) ?? (isOff || level === "none" ? t.dim : t.muted);

/** How much of a machine's CPU or memory is in use, as a bar and the figure, in the design system's colours of a meter. With no reading the bar is empty, beside a dash. The bar is shorter where the tile doesn't have all its columns. */
function load(t, id, { text, share, level }, isOff, hasAll) {
  return h_flex().id(id).flex_none().w(hasAll ? LOAD : SHORT_LOAD).gap(6).items_center()
    .child(div().flex_none().w(hasAll ? TRACK : SHORT_TRACK).h(4).rounded(2).overflow_hidden().bg(t.surface)
      .when(level !== "none", (el) => el.child(div().h_full().w(`${share}%`).rounded(2).bg(pastOf(t, level) ?? (isOff ? t.dim : t.accent)))))
    .child(div().flex_none().font_family(MONO).text_size(11).text_color(inkOf(t, level, isOff)).child(text));
}

/** A cell of the pane: how much of the picked machine's CPU or memory is in use now, in the colour that it has in the row, over a chart of the last 30 minutes, with `shares` for its bars, each null where there is none. */
function cell(t, id, name, { text, level }, isOff, shares) {
  return v_flex().id(id).flex_1().min_w(0).gap(3).px(9).py(7).rounded(7).border_1().border_color(t.border)
    .child(h_flex().flex_none().justify_between().items_baseline()
      .child(div().flex_none().text_size(11).text_color(t.muted).child(name))
      .child(div().flex_none().font_family(MONO).text_size(NOW_SIZE).line_height(1).font_semibold().text_color(inkOf(t, level, isOff)).child(text)))
    .child(chart(t, `${id}-chart`, shares, BARS, CHART))
    .child(under(t, "30 min ago", "now"));
}

/** The colour of the word for a machine's state. */
const colorOf = (t, state) => ({ busy: t.accent, idle: t.foreground, unreachable: t.ansi1, off: t.dim })[state];

/** The icon of one of the user's machines or of a rented one, greyed for one that is off. */
const iconOf = (t, isRented, state) => svg(isRented ? "mods/hive/cloud.svg" : "mods/hive/mini.svg").flex_none().size(ICON).text_color(state === "off" ? t.dim : isRented ? t.accent : t.foreground);

/** The button `label` that gives the machine `full` back, or Giving back… once that is on its way, which takes no click. */
function backButton(t, id, full, label, tip, { givingOf, giveBack, faint }) {
  if (givingOf(full).busy) return smallAtWork(t, id, "Giving back…", faint);
  return small(t, id, label, tip, (_event, cx) => giveBack(full, cx));
}

/** What the button that gives a machine back says when it is pointed at: for one that is idle, and for one that has a run. */
const BACK_TIP = "Give it back to AWS, as hive rent down does";
const DONE_TIP = "Give it back to AWS once its run has ended. Herdr has to stay open until then";

/** The picked machine, as pickedOf gives it, or what to do when there is none. Its first line has what is high, and at the right end the button that gives it back. Under that, side by side, are its CPU and memory, its lines, with why it couldn't be given back under them, if it couldn't, and its last `runs`. `width` is how wide the tile is. */
function pane(t, its, giving, runs, width) {
  const box = v_flex().id("fleet-picked").flex_none().w_full().overflow_hidden().gap(8).pt(10).border_t(1).border_color(t.border).text_color(t.muted);
  if (its === null) return box.child("Pick a machine.");
  const { name, full, state, word, isRented, cpu, memory, high, bars, lines, back } = its;
  const { busy, why } = giving.givingOf(full);
  const isOff = state === "off";
  const cellOf = (key, name, load) => cell(t, `fleet-picked-${key}`, name, load, isOff, bars.map((bar) => bar?.[key] ?? null));
  // It is as wide as the others until Herdr has said how wide the tile is, after the first drawing.
  const first = Number.isFinite(width) ? v_flex().flex_none().w(Math.max(0, Math.round((width - FRAME - 2 * PANE_GAP) * CELLS_SHARE))) : v_flex().flex_1();
  const column = () => v_flex().flex_1().min_w(0).min_h(0).pl(PANE_GAP).border_l(1).border_color(t.border);
  const facts = v_flex().flex_none().w_full()
    .children(lines.map(([label, text], i) => h_flex().flex_none().w_full().h(19).gap(8).items_center().text_size(11)
      .child(div().flex_none().w(LABEL).text_color(t.muted).child(label))
      .child(div().id(`fleet-picked-line-${i}`).flex_1().min_w(0).truncate().text_color(t.foreground).tooltip(text).child(text))));
  return box
    .child(h_flex().id("fleet-picked-head").flex_none().w_full().gap(8).items_center()
      .child(iconOf(t, isRented, state))
      .child(div().id("fleet-picked-name").min_w(0).truncate().text_size(14).font_semibold().text_color(isOff ? t.dim : t.foreground).tooltip(full).child(name))
      .child(div().flex_none().text_size(11).font_semibold().text_color(colorOf(t, state)).child(word))
      .children(high.map(({ text, level }) => div().flex_none().text_size(11).text_color(pastOf(t, level)).child(text)))
      .child(div().flex_1())
      .when(busy || back !== null, (el) => el.child(div().flex_none().text_size(11).font_medium()
        .child(backButton(t, "fleet-picked-back", full, back, state === "busy" ? DONE_TIP : BACK_TIP, giving)))))
    .child(h_flex().id("fleet-picked-body").flex_none().w_full().h(PANE_ROW).gap(PANE_GAP).items_stretch()
      .child(first.min_w(0).justify_center()
        .child(h_flex().id("fleet-picked-cells").flex_none().w_full().gap(6)
          .child(cellOf("cpu", "CPU", cpu))
          .child(cellOf("memory", "Memory", memory))))
      // The lines alone always fit. What aws says can be long, so with it they scroll, from the top, since the start of what is centred can't be scrolled to when it doesn't fit.
      .child(why === null
        ? column().justify_center().child(facts)
        : column().child(v_flex().id("fleet-picked-lines").flex_1().min_h(0).w_full().gap(4).pr(BAR).overflow_y_scrollbar()
          .child(facts)
          .child(div().id("fleet-picked-failed").flex_none().w_full().text_size(11).text_color(t.ansi1).child(why.replaceAll("\n", " ")))))
      .child(column().gap(5)
        .child(div().flex_none().text_size(10).text_color(t.dim).child("Its runs"))
        .child(v_flex().id("fleet-picked-runs").flex_1().min_h(0).w_full().pr(BAR).text_size(11).text_color(t.muted).overflow_y_scrollbar().children(runRows(t, runs)))));
}

/** A row for each run, or the one that says why there is none. */
function runRows(t, runs) {
  if (runs === null) return ["Looking…"];
  if (runs.problem !== undefined) {
    const why = `Couldn't read its runs: ${runs.problem}`;
    return [div().id("fleet-picked-problem").flex_none().w_full().truncate().text_color(t.ansi1).tooltip(why).child(why.replaceAll("\n", " "))];
  }
  return runs.runs.length === 0 ? ["No runs yet."] : runs.runs.map((run, i) => ran(t, `fleet-picked-run-${i}`, run));
}

/** The row of a run that ended, as machine-runs.ts prints it. The light and the word have the colour of how it went. */
function ran(t, id, run) {
  const { text, tip, word } = ranOf(run);
  const color = run.passed === undefined ? t.dim : run.passed ? t.ansi2 : t.ansi1;
  const lamp = div().flex_none().size(6);
  return h_flex().id(id).flex_none().w_full().h(RUN).gap(8).items_center().border_t(1).border_color(t.border).tooltip(tip)
    .child(run.passed === undefined ? lamp.border_1().border_color(color) : lamp.bg(color))
    .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(text))
    .child(div().flex_none().text_color(color).child(word))
    .child(h_flex().flex_none().min_w(TOOK).justify_end().font_family(MONO).text_color(t.dim).child(ranFor(0, run.seconds * 1000)));
}

/** What the chat icon of a lost machine says that a click does. */
const LOOK = "Look into this machine in a chat";

/** Whether a machine's row has the chat icon: it is lost, and not on its way back, since Giving back… has the place then. */
const canLook = ({ full, state }, { givingOf }) => state === "unreachable" && !givingOf(full).busy;

/** The first message of the chat about a lost machine, on one line, with its full name and `runs`, which is the whole reason that its row has. */
function lookInto(full, isRented, runs) {
  const reason = runs.trimEnd().replace(/\r?\n/g, " ");
  return `Look into the machine ${full}, which is ${isRented ? "rented" : "yours"} and lost: ${reason}${reason.endsWith(".") ? "" : "."}`;
}

/** A machine's row, as fleetOf gives it, marked when it is the picked one, and under it why it couldn't be given back, if it couldn't. One that is lost has the chat icon, with `chat` as `tile` has it. All of one that is off is greyed, but for a CPU or memory past a limit and the price of a rented one, which it still costs. Up and Per hour are there only when `hasAll` says that the tile has room for all the columns. */
function machine(t, id, isRented, { name, full, state, word, cpu, memory, runs, shard, tip, up, price, canGiveBack }, giving, isPicked, hasAll, chat) {
  const { busy, why } = giving.givingOf(full);
  const isOff = state === "off";
  const its = div().id(`${id}-runs`).min_w(0).truncate().tooltip(tip).text_color({ busy: t.foreground, idle: t.muted, unreachable: t.ansi1, off: t.dim }[state]);
  const figure = (width, text, color) => atRight(width).font_family(MONO).text_size(11).text_color(text === "–" ? t.dim : color).child(text);
  const row = line().id(id).h(28).border_t(1).border_color(t.border).cursor_pointer().on_click((_event, cx) => pickMachine(full, cx))
    .when(isPicked, (el) => el.bg(t.selected)).when(!isPicked, (el) => el.hover((s) => s.bg(t.hover)))
    .child(iconOf(t, isRented, state))
    .child(div().id(`${id}-name`).flex_none().w(NAME).truncate().font_semibold().text_color(isOff ? t.dim : t.foreground).tooltip(full).child(name))
    .child(h_flex().id(`${id}-state`).flex_none().w(STATE).gap(6).items_center().text_size(11).font_semibold().text_color(colorOf(t, state))
      .child(light(t, { state }))
      .child(word))
    .child(load(t, `${id}-cpu`, cpu, isOff, hasAll))
    .child(load(t, `${id}-memory`, memory, isOff, hasAll))
    .child(h_flex().flex_1().min_w(0).gap(8).items_center()
      .child(state === "busy" ? its.font_semibold().child(runs) : its.text_size(11).child(runs))
      .when(shard !== "", (el) => el.child(div().id(`${id}-shard`).flex_none().px(6).rounded(4).border_1().border_color(t.border).text_size(10).text_color(t.muted).tooltip(`Shard ${shard.replace("/", " of ")}`).child(shard))))
    // Each box keeps a click from the row, also one on the button at work, such as the second of a double click, and one on a dimmed chat icon.
    .child(atRight(BUTTON)
      .when(busy || canGiveBack, (el) => el.child(div().id(`${id}-back-box`).text_size(11).font_medium().on_click((_event, cx) => cx.stop_propagation()).child(backButton(t, `${id}-back`, full, "Give back", BACK_TIP, giving))))
      .when(canLook({ full, state }, giving), (el) => el.child(div().id(`${id}-chat-box`).on_click((_event, cx) => cx.stop_propagation()).child(chatIcon(t, `${id}-chat`, t.ansi1, chat, lookInto(full, isRented, runs), LOOK)))))
    .when(hasAll, (el) => el.child(figure(UP, up, isOff ? t.dim : t.muted)).child(figure(PRICE, price, t.accent)));
  if (why === null) return [row];
  return [row, div().id(`${id}-failed`).flex_none().w_full().pl(ICON + GAP).pb(6).truncate().text_size(11).text_color(t.ansi1).tooltip(why).child(why.replaceAll("\n", " "))];
}

/** What `herdr-app check` draws, so that a mistake in any of the states fails it: nothing read, a problem, no dispatcher, a machine in each state, yours and rented, with a CPU and a memory at each level and with no reading, the idle rented one of which has Give back and the lost ones the chat icon, and those with a filter picked. Then one that couldn't be given back and one on its way, and one on its way with its square faint, all with no machine picked. Then, each picked: one that runs, with full charts and a run of each kind in its list, a rented one that runs, with gaps in its charts, a CPU that is high and Give back when done, with no runs yet, a rented one that is lost, with empty charts, whose runs couldn't be read, a rented one that is idle, which has Give back, whose runs aren't read yet, and that one when it couldn't be given back, also with a reason too long for the pane, and when it is on its way, each with its runs. Then a tile too narrow for all the columns, with the first of those picked. Last, the lost machines alone, with their chat icons dimmed, and with a chat that couldn't start. */
const NOW = 1_000_000_000;
const row = (name, state, more = {}) => ({ name, state, text: state, more: null, since: NOW - 360_000, ...more });
const EACH = [
  row("busy", "busy", { text: "rate-limit-the-export-of-all-the-orders-that-one-customer-made · build", shard: "1/3" }),
  row("idle", "idle"),
  row("lost", "unreachable", { more: "can't run the tests: it has gone" }),
  row("off", "off", { more: "switched off for test runs" }),
];
const rented = EACH.map((row, i) => ({ ...row, name: `you@rent-${i + 8}`, rented: { price: 0.17, since: row.state === "unreachable" ? null : NOW - 4_320_000, cost: row.state === "unreachable" ? null : 0.2 } }));
/** The other machines that aren't here have no reading. */
const READINGS = {
  here: { cpu: 34, memory: 44 },
  others: { busy: { cpu: 88, memory: 61 }, idle: { cpu: 3, memory: 75 }, off: { cpu: 12, memory: 90 }, "you@rent-8": { cpu: 100, memory: 74 } },
};
/** The readings of the last 30 minutes, one for each bar: this computer's charts are full, those of the rented one that runs have gaps, and the others' are empty. */
const FULL = Array.from({ length: BARS }, (_, i) => ({ time: NOW - (BARS - 1 - i) * 120_000, cpu: 20 + 5 * i, memory: 44 + (i % 5) }));
const HISTORY = { here: FULL, others: { "you@rent-8": FULL.filter((_, i) => i % 4 !== 1) } };
const mine = row("this Mac", "busy", { text: "add-a-json-flag · build", tests: { ended: 41, failed: 0, all: 96 } });
const ALL = [mine, ...EACH, ...rented];
/** A run of each kind, as machine-runs.ts prints them: one that passed and one that failed, each for a card, one that passed with no card and no count, and one from before hive kept how it went. */
const RUNS = [
  { card: { id: "LAB-7", title: "Rate-limit the export of all the orders that one customer made" }, repo: "api", passed: true, tests: 185, seconds: 362 },
  { card: { id: null, title: "Export as JSON" }, repo: "api", passed: false, tests: 92, seconds: 3900 },
  { repo: "api", passed: true, seconds: 8 },
  { repo: "web", seconds: 60 },
];
const REFUSED = "hive can't reach AWS with this computer's sign-in: Unable to locate credentials. Sign in, such as with aws sso login or aws configure, and run this again.\nrent-9 wasn't given back. It gets test runs again.";
/** What ChatStarter's `here` gives in the samples. */
const CHAT = { folder: "/code/api", away: false, problem: null, change: () => {} };
/** Each is how the dispatcher stands, the machines, the filter that is picked and how high the tile is. Then, where there is more to it, the name of the picked machine as `name`, its `runs` as machine-runs.ts gives them, or null before that, what `whys` of giving.js has where some are given back, whether the squares are `faint`, how wide the tile is as `width`, where that isn't all of the room, and `chat`, where that isn't CHAT. */
const SAMPLES = [
  [null, [], "all", 160],
  [{ problem: "The dispatcher gave no answer in 5 seconds." }, [], "all", 160],
  [{ dispatcher: false }, [row("this Mac", "idle")], "all", 180],
  [{ dispatcher: true }, ALL, "all", 430],
  [{ dispatcher: true }, ALL, "trouble", 220],
  [{ dispatcher: true }, [row("this Mac", "idle"), ...rented], "all", 290, { whys: { "you@rent-9": REFUSED, "you@rent-11": null } }],
  [{ dispatcher: true }, [row("this Mac", "idle"), rented[1]], "all", 190, { whys: { "you@rent-9": null }, faint: true }],
  ...[[mine, { runs: RUNS }], [rented[0], { runs: [] }], [rented[2], { problem: "EACCES: permission denied, open '/Users/you/.hive/compute.jsonl'" }], [rented[1], null]].map(([one, runs]) => [{ dispatcher: true }, one === mine ? [mine] : [mine, one], "all", 375, { name: one.name, runs }]),
  ...[REFUSED, REFUSED.repeat(5), null].map((why) => [{ dispatcher: true }, [mine, rented[1]], "all", 395, { name: "you@rent-9", runs: { runs: RUNS }, whys: { "you@rent-9": why } }]),
  [{ dispatcher: true }, [mine, rented[1]], "all", 375, { name: mine.name, runs: { runs: RUNS }, width: 740 }], // Too narrow for Up and Per hour.
  ...[{ folder: null }, { problem: "Couldn't start a chat: no room" }].map((more) => [{ dispatcher: true }, ALL, "trouble", 245, { chat: { ...CHAT, ...more } }]),
];

export function samples(t) {
  return SAMPLES.map(([stands, rows, shows, height, { name = null, runs = null, whys = {}, faint = false, width = Infinity, chat = CHAT } = {}], i) => {
    const giving = { givingOf: (name) => ({ busy: whys[name] === null, why: whys[name] ?? null }), giveBack: () => {}, faint };
    return div().id(`fleet-tile-sample-${i}`).h(height).flex_none().when(width !== Infinity, (el) => el.w(width))
      .child(tile(t, stands, fleetOf(rows, null, NOW, shows, READINGS), shows, () => {}, giving, pickedOf(rows, name, null, NOW, READINGS, HISTORY), runs, width, chat));
  });
}
