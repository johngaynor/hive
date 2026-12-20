// The bar along the bottom of the whole window, under the sidebar and the body,
// in both layouts, hive and hive-v2. It is off until the settings' Bottom bar
// section switches it on, and its size and its widgets are chosen there too,
// each widget with a switch of its own. All are one choice for this computer,
// whatever space you are in, and Herdr keeps them when it restarts. The word's
// view applies the bar once as Herdr starts, as it does the layout of layout.js,
// and a click in the settings applies it at once.
//
// The layout has it as the hidden block hive-bar, 30 pixels high, which is shown,
// hidden and resized here. A widget that is switched off only goes from the bar,
// which shows also with none, empty.
//
// It is Thin, 30 pixels high with one line of text, until Regular is chosen,
// which is 52 pixels high. The widgets are Services and Machines, in that order,
// with a thin line between two that show.
//
// Services is from what the sidebar's Services section reads, which main.js
// shares through seen.js. At Thin it is a light and a name for the watch, the
// dispatcher and the notifier, green for each that runs and grey else. At
// Regular it has two lines: the watch with when it last looked, and the
// dispatcher and the notifier, with "· off" for one that is off. Beside them is
// the Start or Stop button that the sidebar's Services section has, which
// services.js's ServicesSwitch works.
//
// Machines has each machine, this computer first, with its CPU / memory, each
// figure coloured by its level as the grid of Machines colours it. At Thin each
// has a square in the colour of its CPU and a short name. At Regular each has
// its name, a chart of its last readings and how far its test run has got, and
// after them how many runs wait. It is from what tests.js shares, which the
// Tests section or the Work block reads, and from this computer's readings,
// which the grid or the Work block shares while the bar shows Machines. Where
// none reads them, the bar reads them itself while it shows Machines: this
// computer, where the layout isn't Work and has no grid, as in hive-v2, and the
// other machines in Work, where nothing else asks them.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, layout, run, setShared, shared, window } from "herdr";
import { HERE, KEPT, cellsOf, short } from "./cells.js";
import { find } from "./chat.js";
import { fill, ink } from "./grid.js";
import { isWork } from "./layout.js";
import { seen } from "./seen.js";
import { ServicesSwitch } from "./services.js";
import { askMacs, here, hereName, hereReadings, machines, readings, tellHereReadings, waiting } from "./tests.js";
import { lookedAgo } from "./watching.js";

/** How often the bar reads this computer, and asks the others, when no section does: as the grid and the Tests section do. */
const READ_MS = 2000;
const ASK_MS = 5000;

const KEY = "hive-bar";
/** The names of the widgets that are switched off. */
const OFF = "hive-bar-off";
/** The size chosen, thin or regular. */
const SIZE = "hive-bar-size";
/** The bar's block in the layouts. */
const BLOCK = "hive-bar";

/** The widgets, in the order of the bar, by their names, with what the settings call each and say of it. */
export const WIDGETS = {
  services: { name: "Services", says: "The watch, the dispatcher and the notifier. Regular adds when each last looked, and the Start or Stop button." },
  machines: { name: "Machines", says: "Each machine's CPU / memory. Regular adds the chart of its last readings and how far its test run has got, and how many runs wait." },
};

/** The sizes of the bar, by their names, with what the settings call each and how high it is. The layout has it at Thin. */
export const SIZES = {
  thin: { name: "Thin", px: 30 },
  regular: { name: "Regular", px: 52 },
};

/** Whether the bar is on. With nothing chosen, it is off. */
export function barOn() {
  return shared(KEY) === true;
}

/** The names of the widgets switched off. With nothing chosen, every widget shows. */
export function widgetsOff() {
  const off = shared(OFF);
  return Array.isArray(off) ? off : [];
}

/** Whether the bar shows the Machines widget: while it is on, with Machines not switched off. */
export function showsMachines() {
  return barOn() && !widgetsOff().includes("machines");
}

/** The size of the bar, thin or regular. With nothing chosen, it is thin. */
export function barSize() {
  return shared(SIZE) === "regular" ? "regular" : "thin";
}

/** Keeps whether the bar is on for this computer, and applies it at once. */
export function setBar(on) {
  if (shared(KEY) !== on) setShared(KEY, on); // It has every part of Herdr drawn again.
  applyBar();
}

/** Keeps whether the widget called `name` shows, which only counts while the bar is on. The bar draws it, or no longer does, at once. */
export function setWidget(name, on) {
  if (!barOn() || !(name in WIDGETS)) return;
  const off = widgetsOff().filter((each) => each !== name);
  const now = on ? off : [...off, name];
  if (JSON.stringify(now) !== JSON.stringify(widgetsOff())) setShared(OFF, now);
}

/** Keeps the size of the bar for this computer, which only counts while the bar is on, and has Herdr resize it at once. */
export function setBarSize(size) {
  if (!barOn() || !(size in SIZES) || size === barSize()) return;
  setShared(SIZE, size);
  run("layout.resize", { id: BLOCK, px: SIZES[size].px });
}

/** Has Herdr show the bar while it is on, at its size, and hide it else. The layout has it at Thin. */
export function applyBar() {
  const on = barOn();
  run(on ? "layout.show" : "layout.hide", { id: BLOCK });
  if (on && barSize() !== "thin") run("layout.resize", { id: BLOCK, px: SIZES[barSize()].px });
}

export class BarSection {
  switch = new ServicesSwitch(); // The Services widget's button at Regular, which has its own clicks, as the sidebar's does.
  /** This computer's readings, while the bar reads them itself. */
  history = [];
  now = null;
  busy = false;
  asking = false;

  constructor(cx) {
    if (cx === undefined || checking()) return;
    cx.timer.every(READ_MS, (cx) => this.read(cx));
    cx.timer.every(ASK_MS, (cx) => this.ask(cx));
    this.read(cx);
    this.ask(cx);
  }

  /** Whether the bar reads for Machines now: while it shows them, and the window can be seen. */
  reads() {
    return showsMachines() && window()?.visible !== false;
  }

  /** This computer, where no grid or Work block reads it: a layout that isn't Work and has no grid, as hive-v2 has. */
  read(cx) {
    if (!this.reads() || isWork() || find(layout(), "hive-load") !== null) {
      this.now = null; // What it read before the pause would pass for the one now when reads start again.
      return;
    }
    if (this.busy) return;
    this.busy = true;
    cx.spawn(async () => {
      let problem = null;
      try {
        const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/reading.ts`]);
        if (code !== 0) throw new Error(stderr.split("\n").find((line) => line.includes("Error: "))?.split("Error: ")[1] ?? `node ended with ${code}`);
        this.now = JSON.parse(stdout);
        this.history = [...this.history, this.now].slice(-KEPT);
      } catch (error) {
        this.now = null; // An old figure would pass for the one now.
        problem = error.message;
      }
      this.busy = false;
      tellHereReadings({ history: this.history, now: this.now, problem }); // It has every part of Herdr drawn again.
    });
  }

  /** The other machines, in Work, where the Tests section doesn't ask them. */
  ask(cx) {
    if (!this.reads() || !isWork() || this.asking) return;
    this.asking = true;
    cx.spawn(async () => {
      try {
        await askMacs();
      } finally {
        this.asking = false;
      }
    });
  }

  draw(t) {
    const size = barSize();
    const now = Date.now();
    const off = widgetsOff();
    const read = { seen: seen(), button: size === "regular" ? this.switch.button() : null, now, machines: off.includes("machines") ? null : machinesNow(now) };
    return bar(t, read, off, size);
  }
}

/** The machines as the grid of Machines has them now, with this computer's readings as they were last shared, and how many runs wait. */
function machinesNow(now) {
  const name = hereName() ?? HERE;
  // As the grid has it: this computer as it last stood while the dispatcher can't say.
  const rows = machines().length > 0 ? machines() : [here()].filter(Boolean).map((row) => ({ ...row, name }));
  const mine = hereReadings();
  return machinesOf(rows, { ...readings(), [rows[0]?.name ?? name]: { history: mine?.history ?? [], now: mine?.now ?? null } }, hereName(), waiting(), now);
}

/**
 * Each machine as the widget draws it, this computer first, from `rows` as the
 * Tests section has them and the `gauges` of each by name, as the grid has
 * them: its cell, as cellsOf gives it, its short name at Thin, and how far its
 * run is at Regular. `own` is the name that the user gave this computer, or null.
 */
export function machinesOf(rows, gauges, own, waits, now) {
  const named = rows.length === 0 ? [{ name: own ?? HERE, state: "idle", text: "idle", since: null, tests: null }] : rows;
  const cells = cellsOf(named, gauges, 0, null, now, own ?? HERE);
  return {
    waits,
    all: named.map((row, i) => ({ cell: cells[i], thin: i === 0 ? (own ?? "Mac") : shortName(row.name, own), run: runOf(row, now) })),
  };
}

/** A machine's name at Thin: without its account, and without the first word of this computer's own name, as john- of john-ms-m5m, when it starts with that. */
export function shortName(name, own) {
  const plain = short(name);
  const prefix = own?.includes("-") ? `${own.split("-")[0]}-` : null;
  return prefix !== null && plain.startsWith(prefix) && plain.length > prefix.length ? plain.slice(prefix.length) : plain;
}

/** How far a machine's run is, as Regular shows it: its words, whether they are a count, the share done in percent, and how long it has run. */
export function runOf({ state, since, tests = null }, now) {
  const time = state === "busy" ? ranFor(since, now) : "";
  if (state === "unreachable") return { words: "unreachable", count: false, problem: true, done: 0, time: "" };
  if (tests !== null && tests.all !== null && tests.all !== undefined) return { words: `${tests.ended}/${tests.all}`, count: true, problem: false, done: tests.all === 0 ? 0 : (100 * tests.ended) / tests.all, time };
  if (tests !== null) return { words: `${tests.ended} so far`, count: false, problem: false, done: 0, time };
  return { words: state === "busy" ? "running tests" : "No tests", count: false, problem: false, done: 0, time };
}

/** How long it has run, such as 46s, 1m 46s or 1h 5m, and nothing when no one knows since when. */
export function ranFor(since, now) {
  if (since === null || since === undefined) return "";
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
}

/** What each widget draws, by its name, at each size, from what is read for the bar. */
const DRAWS = { services: { thin: services, regular: servicesRegular }, machines: { thin: machinesThin, regular: machinesRegular } };

/** The bar at `size`, as the design has it, with the widgets that aren't switched off, and a thin line between two. `read` has what seen.js has, as `seen`, the Services widget's button at Regular, as ServicesSwitch gives it, the machines as machinesOf gives them, and the time that it is drawn at, as `now`. */
function bar(t, read, off, size) {
  const box = h_flex().id("bar").size_full().overflow_hidden().px(14).items_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(12);
  const shown = Object.keys(WIDGETS).filter((name) => !off.includes(name)).map((name) => DRAWS[name][size](t, read));
  return (size === "regular" ? box.py(8).gap(12) : box.py(4).gap(14))
    .children(shown.flatMap((widget, i) => (i === 0 ? [widget] : [div().id(`bar-sep-${i}`).flex_none().w(1).h_full().bg(t.border), widget])));
}

/** A service's light: green while it runs, and grey else. */
function light(t, name, service) {
  return div().id(`bar-${name}`).flex_none().w(7).h(7).rounded(4).bg(service?.running ? t.ansi2 : t.dim);
}

/** The Services widget at Thin: the watch, the dispatcher and the notifier, each with its light. */
function services(t, { seen: { watch, dispatcher, notifier } }) {
  const all = [["Watch", watch], ["Dispatcher", dispatcher], ["Notifier", notifier]];
  return h_flex().id("bar-services").flex_none().gap(12).items_center().text_color(t.muted)
    .children(all.map(([name, service]) => h_flex().flex_none().gap(5).items_center()
      .child(light(t, name.toLowerCase(), service))
      .child(name)));
}

/** The Services widget at Regular: a line for the watch, with when it last looked, and one for the dispatcher and the notifier, each with its light, and "· off" for one that was read and doesn't run. Beside them is the button. */
function servicesRegular(t, { seen: { watch, dispatcher, notifier }, button, now }) {
  const off = (service) => (service && !service.problem && !service.running ? " · off" : "");
  const named = (name, service, words) => h_flex().flex_none().gap(6).items_center().child(light(t, name, service)).child(words);
  return h_flex().id("bar-services").flex_none().gap(12).items_center()
    .child(v_flex().flex_none().gap(2).text_color(t.muted)
      .child(named("watch", watch, `Watch${watch?.looked == null ? "" : ` · ${lookedAgo(watch.looked, now)}`}`))
      // The design has 6 between the dispatcher's words and the notifier's light, and 6 more before that light.
      .child(h_flex().flex_none().gap(12).items_center()
        .child(named("dispatcher", dispatcher, `Dispatcher${off(dispatcher)}`))
        .child(named("notifier", notifier, `Notifier${off(notifier)}`))))
    .child(servicesButton(t, button));
}

/** The Start or Stop button, as the design has it. With nothing to do on a click, it is dimmed. */
function servicesButton(t, { label, can, tip, click }) {
  const box = h_flex().id(`bar-services-${label.toLowerCase()}`).flex_none().min_h(28).px(10).items_center().rounded(6).border_1().border_color(t.input).text_color(t.foreground).child(label);
  if (!can) return box.opacity(0.6);
  return box.tooltip(tip).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_event, cx) => click(cx));
}

/** The Machines widget at Thin: for each machine, a square in the colour of its CPU, its short name, and its CPU / memory, each coloured by its level. */
function machinesThin(t, { machines: { all } }) {
  return h_flex().id("bar-machines").flex_1().min_w(0).flex_wrap().gap_x(18).gap_y(2).items_center()
    .children(all.map(({ cell, thin }, i) => h_flex().id(`bar-machine-${i}`).flex_none().gap(5).items_center().tooltip(cell.tip)
      .child(div().id(`bar-machine-${i}-square`).flex_none().w(7).h(7).rounded(1).bg(fill(t, cell.cpuLevel)))
      .child(div().text_color(t.muted).child(thin))
      .child(figures(t, cell, false))));
}

/** A machine's CPU / memory, in bold, each in the colour of its level, larger at Regular. */
function figures(t, cell, regular) {
  const bold = (size, level, text) => (regular ? div().text_size(size) : div()).font_semibold().text_color(ink(t, level)).child(text);
  return h_flex().flex_none().items_end()
    .child(bold(15, cell.cpuLevel, cell.cpu))
    .child((regular ? div().text_size(11) : div()).text_color(t.dim).child(" / "))
    .child(bold(13, cell.memoryLevel, cell.memory));
}

/** The Machines widget at Regular: for each machine, its name over its CPU / memory, a chart of its last readings, and how far its run is, and after them how many runs wait. */
function machinesRegular(t, { machines: { all, waits } }) {
  return h_flex().id("bar-machines").flex_1().min_w(0).flex_wrap().gap_x(20).gap_y(6).items_center()
    .children(all.map(({ cell, run }, i) => h_flex().id(`bar-machine-${i}`).flex_none().gap(8).items_center().tooltip(cell.tip)
      .child(v_flex().flex_none().w(78)
        .child(div().truncate().text_color(t.muted).child(cell.name))
        .child(figures(t, cell, true)))
      .child(chart(t, cell, i))
      .child(progress(t, run, i))))
    .child(h_flex().id("bar-waits").flex_none().items_center()
      .child(div().font_semibold().text_color(t.blocked).child(String(waits)))
      .child(div().text_color(t.muted).child(waits === 1 ? " run waits" : " runs wait")));
}

/** The width of a bar in a machine's chart, and how many fit in it, with a gap of 1 between two. */
const BAR = 3;
const CHART_W = 48;
const FITS = Math.floor((CHART_W + 1) / (BAR + 1));

/** A machine's last readings, as the grid's chart has them, the newest at the right. */
function chart(t, cell, i) {
  return h_flex().id(`bar-machine-${i}-chart`).flex_none().w(CHART_W).h(30).overflow_hidden().items_end().justify_end().gap(1).rounded(3).bg(t.surface)
    .children(cell.bars.slice(-FITS).map(({ percent, level }) => div().flex_none().w(BAR).h(`${percent}%`).bg(fill(t, level)).opacity(level === "off" ? 0.5 : 1)));
}

/** How far a machine's run is: its count, or the words in place of one, and how long it has run, over a bar of the share done. */
function progress(t, { words, count, problem, done, time }, i) {
  return v_flex().id(`bar-machine-${i}-run`).flex_none().w(104).gap(4).text_size(11)
    .child(h_flex().flex_none().justify_between().gap(6)
      .child((count ? div().font_family("JetBrains Mono") : div()).truncate().text_color(problem ? t.ansi1 : count ? t.foreground : t.dim).child(words))
      .child(div().flex_none().text_color(t.dim).child(time)))
    .child(div().flex_none().h(5).rounded(3).overflow_hidden().bg(t.surface)
      .child(div().id(`bar-machine-${i}-done`).h_full().w(`${done}%`).bg(t.accent)));
}

/** What `herdr-app check` draws: nothing read, all running, some running, and no widget, at Thin, and at Regular with a Stop and a Start that can't be pressed, each with Machines off. Then both widgets, with machines in each state, at both sizes. */
const RUNNING = { running: { pid: 7, since: 0 } };
const NOW = 1_000_000;
const reading = (cpu, memory = 40, pressure = null) => ({ cpu, memory, pressure });
const CALM = [12, 18, 9, 30, 44, 38, 21, 15, 27, 33].map((cpu) => reading(cpu));
const HIGH = [20, 55, 74, 75, 80, 89, 90, 96, 100, 60].map((cpu) => reading(cpu, 92));
const ROWS = [
  { name: HERE, state: "idle", text: "idle", since: null, tests: null },
  { name: "john-mini-1", state: "busy", text: "export-orders · build", since: NOW - 106_000, tests: { ended: 143, failed: 0, all: 185 } },
  { name: "you@mini-2", state: "busy", text: "running tests", since: NOW - 52_000, tests: { ended: 61, failed: 0, all: null } },
  { name: "mini-3", state: "unreachable", text: "unreachable", more: "can't run the tests: Operation timed out", since: null, tests: null },
];
const GAUGES = { [HERE]: { history: CALM, now: CALM.at(-1) }, "john-mini-1": { history: HIGH, now: HIGH.at(-1) }, "you@mini-2": { history: [], now: null }, "mini-3": { history: CALM.slice(-3), now: null } };
const MACHINES = machinesOf(ROWS, GAUGES, "john-ms-m5m", 2, NOW);
const SAMPLES = [
  [{}, ["machines"], "thin"],
  [{ watch: RUNNING, dispatcher: RUNNING, notifier: RUNNING }, ["machines"], "thin"],
  [{ watch: { running: null }, dispatcher: RUNNING, notifier: { running: null } }, ["machines"], "thin"],
  [{ watch: RUNNING, dispatcher: RUNNING, notifier: RUNNING }, ["services", "machines"], "thin"],
  [{ watch: { ...RUNNING, looked: NOW - 20_000 }, dispatcher: RUNNING, notifier: { running: null } }, ["machines"], "regular", { label: "Stop", can: true, tip: "Interrupt hive watch and hive dispatcher, as Ctrl-C does", click() {} }],
  [{}, ["machines"], "regular", { label: "Start", can: false, tip: "", click() {} }],
  [{ watch: RUNNING, dispatcher: RUNNING, notifier: RUNNING }, [], "thin"],
  [{ watch: RUNNING, dispatcher: RUNNING, notifier: RUNNING }, [], "regular", { label: "Stop", can: true, tip: "", click() {} }],
];

export function samples(t) {
  return SAMPLES.map(([seen, off, size, button = null], i) => div().id(`bar-sample-${i}`).h(SIZES[size].px).flex_none().child(bar(t, { seen, button, now: NOW, machines: MACHINES }, off, size)));
}
