// The bar along the bottom of the whole window, under the sidebar and the body,
// in both layouts, hive and hive-v2. It is off until the settings' Bottom bar
// section switches it on, and its widgets show there too, each with a switch of
// its own. Both are one choice for this computer, whatever space you are in, and
// Herdr keeps them when it restarts. The word's view applies the bar once as
// Herdr starts, as it does the layout of layout.js, and a click in the settings
// applies it at once.
//
// The layout has it as the hidden block hive-bar, which is shown and hidden here.
// A widget that is switched off only goes from the bar, which shows also with
// none, empty.
//
// The one widget is Services, at the Thin size: a light and a name for the
// watch, the dispatcher and the notifier, green for each that runs and grey
// else, from what the sidebar's Services section reads, which main.js shares
// through seen.js.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { run, setShared, shared } from "herdr";
import { seen } from "./seen.js";

const KEY = "hive-bar";
/** The names of the widgets that are switched off. */
const OFF = "hive-bar-off";
/** The bar's block in the layouts. */
const BLOCK = "hive-bar";

/** The widgets, in the order of the bar, by their names, with what the settings call each and say of it. */
export const WIDGETS = {
  services: { name: "Services", says: "The watch, the dispatcher and the notifier. Regular adds when each last looked, and the Start or Stop button." },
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

/** Has Herdr show the bar while it is on, and hide it else. */
export function applyBar() {
  run(barOn() ? "layout.show" : "layout.hide", { id: BLOCK });
}

export class BarSection {
  draw(t) {
    return bar(t, seen(), widgetsOff());
  }
}

/** What each widget draws, by its name, from what seen.js has. */
const DRAWS = { services };

/** The bar, as the Thin one of the design, with the widgets that aren't switched off. */
function bar(t, read, off) {
  return h_flex().id("bar").size_full().overflow_hidden().px(14).py(4).gap(14).items_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(12)
    .children(Object.keys(WIDGETS).filter((name) => !off.includes(name)).map((name) => DRAWS[name](t, read)));
}

/** The Services widget: the watch, the dispatcher and the notifier, each with its light. */
function services(t, { watch, dispatcher, notifier }) {
  const all = [["Watch", watch], ["Dispatcher", dispatcher], ["Notifier", notifier]];
  return h_flex().id("bar-services").flex_none().gap(12).items_center().text_color(t.muted)
    .children(all.map(([name, service]) => h_flex().flex_none().gap(5).items_center()
      .child(div().id(`bar-${name.toLowerCase()}`).flex_none().w(7).h(7).rounded(4).bg(service?.running ? t.ansi2 : t.dim))
      .child(name)));
}

/** What `herdr-app check` draws: nothing read, all running, some running, and no widget. */
const RUNNING = { running: { pid: 7, since: 0 } };
const SAMPLES = [
  [{}, []],
  [{ watch: RUNNING, dispatcher: RUNNING, notifier: RUNNING }, []],
  [{ watch: { running: null }, dispatcher: RUNNING, notifier: { running: null } }, []],
  [{ watch: RUNNING, dispatcher: RUNNING, notifier: RUNNING }, ["services"]],
];

export function samples(t) {
  return SAMPLES.map(([read, off], i) => div().id(`bar-sample-${i}`).h(30).flex_none().child(bar(t, read, off)));
}
