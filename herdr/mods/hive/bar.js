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
// which is 52 pixels high. The one widget is Services, from what the sidebar's
// Services section reads, which main.js shares through seen.js. At Thin it is a
// light and a name for the watch, the dispatcher and the notifier, green for each
// that runs and grey else. At Regular it has two lines: the watch with when it
// last looked, and the dispatcher and the notifier, with "· off" for one that is
// off. Beside them is the Start or Stop button that the sidebar's Services section
// has, which services.js's ServicesSwitch works.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { run, setShared, shared } from "herdr";
import { seen } from "./seen.js";
import { ServicesSwitch } from "./services.js";
import { lookedAgo } from "./watching.js";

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

  draw(t) {
    const size = barSize();
    return bar(t, seen(), widgetsOff(), size, size === "regular" ? this.switch.button() : null, Date.now());
  }
}

/** What each widget draws, by its name, at each size, from what seen.js has. */
const DRAWS = { services: { thin: services, regular: servicesRegular } };

/** The bar at `size`, as the design has it, with the widgets that aren't switched off. `button` is the Services widget's at Regular, as ServicesSwitch gives it, and `now` the time that it is drawn at. */
function bar(t, read, off, size, button, now) {
  const box = h_flex().id("bar").size_full().overflow_hidden().px(14).items_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(12);
  return (size === "regular" ? box.py(8).gap(12) : box.py(4).gap(14))
    .children(Object.keys(WIDGETS).filter((name) => !off.includes(name)).map((name) => DRAWS[name][size](t, read, button, now)));
}

/** A service's light: green while it runs, and grey else. */
function light(t, name, service) {
  return div().id(`bar-${name}`).flex_none().w(7).h(7).rounded(4).bg(service?.running ? t.ansi2 : t.dim);
}

/** The Services widget at Thin: the watch, the dispatcher and the notifier, each with its light. */
function services(t, { watch, dispatcher, notifier }) {
  const all = [["Watch", watch], ["Dispatcher", dispatcher], ["Notifier", notifier]];
  return h_flex().id("bar-services").flex_none().gap(12).items_center().text_color(t.muted)
    .children(all.map(([name, service]) => h_flex().flex_none().gap(5).items_center()
      .child(light(t, name.toLowerCase(), service))
      .child(name)));
}

/** The Services widget at Regular: a line for the watch, with when it last looked, and one for the dispatcher and the notifier, each with its light, and "· off" for one that was read and doesn't run. Beside them is the button. */
function servicesRegular(t, { watch, dispatcher, notifier }, button, now) {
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

/** What `herdr-app check` draws: nothing read, all running, some running, and no widget, at Thin, and at Regular with a Stop and a Start that can't be pressed. */
const RUNNING = { running: { pid: 7, since: 0 } };
const NOW = 1_000_000;
const SAMPLES = [
  [{}, [], "thin"],
  [{ watch: RUNNING, dispatcher: RUNNING, notifier: RUNNING }, [], "thin"],
  [{ watch: { running: null }, dispatcher: RUNNING, notifier: { running: null } }, [], "thin"],
  [{ watch: RUNNING, dispatcher: RUNNING, notifier: RUNNING }, ["services"], "thin"],
  [{ watch: { ...RUNNING, looked: NOW - 20_000 }, dispatcher: RUNNING, notifier: { running: null } }, [], "regular", { label: "Stop", can: true, tip: "Interrupt hive watch and hive dispatcher, as Ctrl-C does", click() {} }],
  [{}, [], "regular", { label: "Start", can: false, tip: "", click() {} }],
];

export function samples(t) {
  return SAMPLES.map(([read, off, size, button = null], i) => div().id(`bar-sample-${i}`).h(SIZES[size].px).flex_none().child(bar(t, read, off, size, button, NOW)));
}
