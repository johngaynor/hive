// The bar along the bottom of the whole window, under the tiles. It is off until
// the settings' Bottom bar section switches it on, and its size and its widgets are chosen there too,
// each widget with a switch of its own. All are one choice for this computer,
// whatever space you are in, and Herdr keeps them when it restarts. main.js
// applies the bar once as Herdr starts, and a click in the settings applies it at
// once.
//
// The layout has it as the hidden block hive-bar, 30 pixels high, which is shown,
// hidden and resized here. A widget that is switched off only goes from the bar,
// which shows also with none, empty.
//
// It is Thin, 30 pixels high with room for one line, until Regular is chosen,
// which is 52 pixels high, with room for two and for charts. The widgets are
// Services, Machines, Wi-Fi and Usage, in that order, with a thin line between
// two widgets, but not before Usage.
//
// Services is from what main.js reads and shares through seen.js, as the tile
// Services is. At Thin it is a light and a name for the watch, the
// dispatcher and the notifier, green for each that runs and grey else. In the
// folder of a space with several repos, the watch's light is for the watches of
// all of them, as watching.js's spaceWatch sums them up: also orange when only
// some run, and a red diamond when one can't be read. At Thin a click on a light starts
// or stops that one service, and its tooltip says how the service stands and what a
// click does, both as on its icon in the tile Services. At
// Regular it has two lines: the watch with when it last looked, and the
// dispatcher and the notifier, with "· off" for one that is off. Beside them is
// one Start or Stop button for all three. The lights take no click there, and only the watch's
// has a tooltip: that of a space's watches, unless all run. services.js's ServicesSwitch works
// the button and the lights.
// With ALL chosen in the space selector, the watch's light is for the watches of every
// space, takes no click and has a line for each space in its tooltip, and the button is only
// for the other two.
//
// Machines has each machine, this computer first, with its CPU / memory, each
// figure coloured by its level, as cells.js works it out. At Thin each
// has a square in the colour of its CPU and a short name. At Regular each has
// its name, a chart of its last readings and how far its test run has got, and
// after them how many runs wait. How the machines stand is from what tests.js
// shares, which the tile Test runs reads. How busy they are the
// bar reads itself, only while it shows Machines and the window can be seen: this
// computer with reading.ts every two seconds, and the other machines over SSH, with
// macs.ts, every five seconds. The tile Fleet reads them
// too, for itself, and the two share a run of macs.ts that goes on.
//
// Wi-Fi is this Mac's, which wifi-reads.js reads with wifi.ts every five seconds,
// only while the bar shows the widget and the window can be seen. Each time it
// also reads the latencies to the router and the internet with pings, which send
// a few hundred bytes per read: nothing else that the widget reads sends anything.
// The bar draws only the internet's. Its tooltip has both, such as
// "Router 3 ms · Internet 18 ms", and on Wi-Fi the signal and the noise, such as
// "−52 dBm · noise −94 dBm", and at Regular the measured test's whole line. At Thin it
// is the Wi-Fi icon, "Wi-Fi" and the latency, such as "Wi-Fi · 18 ms". At
// Regular the icon is bigger, beside the rate and the latency, such as
// "866 Mbps · 18 ms", with the signal under it, and what a click does: one
// measured test of download and upload, which uses data, so that no timer or draw
// asks for one. The line then says what the test measured and how long ago, or
// why it measured nothing. The latency is orange when it is far above its usual,
// and red, with what was lost written beside it, when packets were lost, or
// "no answer" when none came back. With no rate, it says why in place of the
// link and its latency. When the Mac's traffic goes over
// Ethernet, the widget shows that link in place of the Wi-Fi, with the Ethernet
// icon: "Ethernet" and the latency at Thin, and at Regular "Ethernet" under the
// rate and the latency, in the signal's place. At Regular, on Wi-Fi and Ethernet
// alike, a last column has the download and upload in use, such as
// "↓0.7 ↑0.4 Mbps" over "in use", from the byte counters of two reads in a row,
// or "–" while there are no figures. The upload is orange from 80% of the upload
// of the last test that gave figures.
//
// At the right end, after a gap, is Usage: how much of the Claude weekly limit
// is used. At both sizes it has every account that usage.js shares, in that order
// and whichever is picked in the settings. At Thin each has its name, a meter, its
// figure and when the week starts again, as in "56% · Mon 6am", on one line. At
// Regular each is a column, with its name over its figure, the meter and when the
// week starts again. The name is its email, or without
// one the name of its folder in ~/.hive/accounts, or "claude's account" for the
// one that claude itself uses. After the first 3 is how many more there are, such
// as "+2", with a line for each in its tooltip. An account with no figures has an
// empty meter and "–", with why in its tooltip, but one that is alone says why in
// the widget. The block at the left of the head row reads the limits, whether or not
// the bar shows, since the settings need them too.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, run, setShared, shared, window } from "herdr";
import { HERE, KEPT, cellsOf, shortName } from "./cells.js";
import { fill, ink } from "./grid.js";
import { seen } from "./seen.js";
import { DISPATCHER, NOTIFIER, ServicesSwitch, WATCH, everySpace } from "./services.js";
import { withStatus } from "./switch.js";
import { askMacs, diamond, dropHereReading, dropReadings, here, hereName, hereReadings, machines, readings, tellHereReadings, waiting } from "./tests.js";
import { noteOf, row, usage } from "./usage.js";
import { ONE_UNREAD, SOME_WATCHED, lookedAgo, spaceWatch } from "./watching.js";
import { WifiReads, linkedOf, pingsText, speedText, trafficText, wifiText, wifiTip } from "./wifi-reads.js";

/** How often the bar reads this computer, and asks the others. */
const HERE_MS = 2000;
const ASK_MS = 5000;

const KEY = "hive-bar";
/** The names of the widgets that are switched off. */
const OFF = "hive-bar-off";
/** The size chosen, thin or regular. */
const SIZE = "hive-bar-size";
/** The bar's block in the layout. */
const BLOCK = "hive-bar";
/** How often the Wi-Fi is read while the widget shows. */
const WIFI_MS = 5000;
/** What the Wi-Fi widget says at Regular before any test. */
const IDLE = "click to test";

/** The widgets, in the order of the bar, by their names, with what the settings call each and say of it. */
export const WIDGETS = {
  services: { name: "Services", says: "The watch, the dispatcher and the notifier. Regular adds when each last looked, and the Start or Stop button." },
  machines: { name: "Machines", says: "Each machine's CPU / memory. Regular adds the chart of its last readings and how far its test run has got, and how many runs wait." },
  wifi: { name: "Wi-Fi", says: "Wi-Fi, or \"Ethernet\" while the Mac is on Ethernet, and the latency to the internet, from pings to the internet and the router that send a few hundred bytes every 5 seconds. Nothing else it reads sends any. Its tooltip has both latencies, and the Wi-Fi's noise beside its signal. Regular adds the link's rate and the signal, the download and upload in use, and a click runs a measured test." },
  usage: { name: "Usage", says: "Each Claude account's email and weekly limit, with a meter and when the week starts again. Regular puts each on two lines." },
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
function showsMachines() {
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
  switch = new ServicesSwitch(); // What the Services widget's lights do at Thin, and its button at Regular.
  /** This Mac's Wi-Fi and the last measured test, for the Wi-Fi widget. */
  wifi = new WifiReads();
  /** This computer's readings, while the bar reads them itself for Machines, and whether a read is running, or the other machines are being asked. */
  history = [];
  now = null;
  hereBusy = false;
  asking = false;

  constructor(cx) {
    if (cx === undefined || checking()) return;
    // Herdr keeps a machine's figure from its last run, which would pass for the one now.
    dropHereReading();
    dropReadings();
    cx.timer.every(HERE_MS, (cx) => this.readHere(cx));
    cx.timer.every(ASK_MS, (cx) => this.ask(cx));
    this.readHere(cx);
    this.ask(cx);
    cx.timer.every(WIFI_MS, (cx) => this.readWifi(cx));
    this.readWifi(cx);
  }

  /** Whether the Wi-Fi widget shows, and so is read: while the bar is on, the widget isn't switched off, and the window can be seen. */
  showsWifi() {
    return barOn() && !widgetsOff().includes("wifi") && window()?.visible !== false;
  }

  /** The link in use, and the latency to the internet, which alone sends anything. */
  readWifi(cx) {
    if (this.showsWifi()) {
      this.wifi.read(cx);
      this.wifi.readLatency(cx);
    } else this.wifi.clear(); // Reading, as before the first, so that no old figure passes for the one now.
  }

  /** Whether the bar reads for Machines now: while it shows them, and the window can be seen. */
  readsMachines() {
    return showsMachines() && window()?.visible !== false;
  }

  /** This computer. While the bar doesn't read for Machines, what was shared goes too. */
  readHere(cx) {
    if (!this.readsMachines()) {
      dropHereReading();
      this.now = null; // What it read before the pause would pass for the one now when reads start again.
      return;
    }
    if (this.hereBusy) return;
    this.hereBusy = true;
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
      this.hereBusy = false;
      tellHereReadings({ history: this.history, now: this.now, problem }); // It has every part of Herdr drawn again.
    });
  }

  /** The other machines, since nothing else shares their readings. */
  ask(cx) {
    if (!this.readsMachines()) {
      dropReadings(); // As readHere does for this computer.
      return;
    }
    if (this.asking) return;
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
    const wifi = { wifi: this.wifi.wifi, pings: pingsText(this.wifi.latency, this.wifi.history, this.wifi.routerHistory), line: speedText(this.wifi.speed, this.wifi.speedBusy, now, IDLE), traffic: trafficText(this.wifi.traffic, this.wifi.measured), test: (cx) => this.wifi.test(cx) };
    const read = { seen: seen(), every: everySpace(), usage: usage(), control: size === "regular" ? this.switch.button() : this.switch.icons(), now, machines: off.includes("machines") ? null : machinesNow(now), wifi };
    return bar(t, read, off, size);
  }
}

/** The machines as tests.js shares them now, with this computer's readings as they were last shared, and how many runs wait. That is a dash while the machines aren't known, as before the first read, when the tile Test runs has cleared both. */
function machinesNow(now) {
  const name = hereName() ?? HERE;
  // While the dispatcher can't say how its machines stand, there is this computer as it last stood. It may have got another name since.
  const rows = machines().length > 0 ? machines() : [here()].filter(Boolean).map((each) => ({ ...each, name }));
  const mine = hereReadings();
  return machinesOf(rows, { ...readings(), [rows[0]?.name ?? name]: { history: mine?.history ?? [], now: mine?.now ?? null } }, hereName(), machines().length === 0 ? "–" : waiting(), now);
}

/**
 * Each machine as the widget draws it, this computer first, from `rows` as the
 * `machines` of tests.js has them and the `gauges` of each by name, as cellsOf takes
 * them: its cell, as cellsOf gives it, its short name at Thin, and how far its
 * run is at Regular. `own` is the name that the user gave this computer, or null.
 */
function machinesOf(rows, gauges, own, waits, now) {
  const named = rows.length === 0 ? [{ name: own ?? HERE, state: "idle", text: "idle", since: null, tests: null }] : rows;
  const cells = cellsOf(named, gauges, 0, null, now, own ?? HERE);
  return {
    waits,
    all: named.map((each, i) => ({ cell: cells[i], thin: i === 0 ? (own ?? "Mac") : shortName(each.name, own), run: runOf(each, now) })),
  };
}

/** How far a machine's run is, as Regular shows it: its words, whether they are a count, the share done in percent, and how long it has run. */
function runOf({ state, since, tests = null }, now) {
  const time = state === "busy" ? ranFor(since, now) : "";
  if (state === "unreachable") return { words: "unreachable", count: false, problem: true, done: 0, time: "" };
  if (tests !== null && tests.all !== null && tests.all !== undefined) return { words: `${tests.ended}/${tests.all}`, count: true, problem: false, done: tests.all === 0 ? 0 : (100 * tests.ended) / tests.all, time };
  if (tests !== null) return { words: `${tests.ended} so far`, count: false, problem: false, done: 0, time };
  return { words: state === "busy" ? "running tests" : state === "off" ? "off" : "No tests", count: false, problem: false, done: 0, time };
}

/** How long it has run, such as 46s, 1m 46s or 1h 5m, and nothing when no one knows since when. */
function ranFor(since, now) {
  if (since === null || since === undefined) return "";
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
}

/** What each widget draws, by its name, at each size, from what is read for the bar. */
const DRAWS = { services: { thin: services, regular: servicesRegular }, machines: { thin: machinesThin, regular: machinesRegular }, wifi: { thin: wifiThin, regular: wifiRegular }, usage: { thin: usageThin, regular: usageRegular } };

/**
 * The bar at `size`, as the design has it, with the widgets that aren't switched
 * off, a thin line between two of them, and a gap before Usage, which sits at its
 * right end, unless Machines, which fills the room, comes before it.
 * `read` has what seen.js has, as `seen`, how the watches of every space stand with ALL
 * chosen, as everySpace of services.js gives it, as `every`, the accounts that usage.js shares, or null
 * before the first read, as `usage`, what a click in the Services widget does, as
 * `control`, which is what ServicesSwitch gives as its `icons` at Thin and as its
 * `button` at Regular, the machines as machinesOf gives them,
 * the Wi-Fi as `wifi`, with what wifi.ts last said, the measured test's line and
 * what a click does, and the time that it is drawn at, as `now`.
 */
function bar(t, read, off, size) {
  const box = h_flex().id("bar").size_full().overflow_hidden().px(14).items_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(12);
  const names = Object.keys(WIDGETS).filter((name) => !off.includes(name));
  return (size === "regular" ? box.py(8).gap(12) : box.py(4).gap(14))
    .children(names.flatMap((name, i) => {
      const between = name === "usage" ? (names.slice(0, i).includes("machines") ? [] : [div().id("bar-gap").flex_1()]) : i === 0 ? [] : [div().id(`bar-sep-${i}`).flex_none().w(1).h_full().bg(t.border)];
      return [...between, DRAWS[name][size](t, read)];
    }));
}

/**
 * A service's light: green while it runs, and grey else. In the folder of a space with
 * several repos, the watch's is for the `watches` of all of them: in the colour that spaceWatch
 * gives. When one can't be read, it is a diamond in place of a dot, as the design has a light
 * that is unknown. With `every`, it is for the watches of every space. Each size adds the tooltip
 * that the light has there.
 */
function light(t, name, service, watches, every = null) {
  const box = div().id(`bar-${name}`).flex_none().w(7).h(7);
  const lit = (isUnknown, color) => (isUnknown ? box.child(diamond(t)) : box.rounded(4).bg(t[color]));
  if (every !== null) return lit(every.unknown, every.color);
  if (!watches) return lit(false, service?.running ? "ansi2" : "dim");
  return lit(watches.some(({ running }) => running === null), spaceWatch(watches).color);
}

/** The Services widget at Thin: the watch, the dispatcher and the notifier, each with its light, which has the tooltip and the click of the service's icon in the tile Services. `control` has the three in this order. */
function services(t, { seen: { watch, watches, dispatcher, notifier }, every, control }) {
  const all = [["Watch", watch, watches, every], ["Dispatcher", dispatcher], ["Notifier", notifier]];
  return h_flex().id("bar-services").flex_none().gap(12).items_center().text_color(t.muted)
    .children(all.map(([name, service, several, every], i) => h_flex().flex_none().gap(5).items_center()
      .child(withStatus(light(t, name.toLowerCase(), service, several, every), t, control[i]))
      .child(name)));
}

/** The Services widget at Regular: a line for the watch, with when it last looked, unless it is for those of every space, and one for the dispatcher and the notifier, each with its light, and "· off" for one that was read and doesn't run. The watch's light has a tooltip for a space's watches, unless all of them run, and for those of every space. Beside them is the button, as `control`. */
function servicesRegular(t, { seen: { watch, watches, dispatcher, notifier }, every = null, control, now }) {
  const off = (service) => (service && !service.problem && !service.running ? " · off" : "");
  const tipOfWatch = every !== null ? every.tip : watches && !watches.every(({ running }) => running) ? spaceWatch(watches).words : null;
  const named = (name, service, words, several, every, tip = null) => h_flex().flex_none().gap(6).items_center().child(light(t, name, service, several, every).when(tip !== null, (el) => el.tooltip(tip))).child(words);
  const looked = every !== null || watch?.looked == null ? "" : ` · ${lookedAgo(watch.looked, now)}`;
  return h_flex().id("bar-services").flex_none().gap(12).items_center()
    .child(v_flex().flex_none().gap(2).text_color(t.muted)
      .child(named("watch", watch, `Watch${looked}`, watches, every, tipOfWatch))
      // The design has 6 between the dispatcher's words and the notifier's light, and 6 more before that light.
      .child(h_flex().flex_none().gap(12).items_center()
        .child(named("dispatcher", dispatcher, `Dispatcher${off(dispatcher)}`))
        .child(named("notifier", notifier, `Notifier${off(notifier)}`))))
    .child(servicesButton(t, control));
}

/** The Start or Stop button, as the design has it. With nothing to do on a click, it is dimmed. */
function servicesButton(t, { label, can, tip, click }) {
  const box = h_flex().id(`bar-services-${label.toLowerCase()}`).flex_none().min_h(28).px(10).items_center().rounded(6).border_1().border_color(t.input).text_color(t.foreground).child(label);
  if (!can) return box.opacity(0.6);
  return box.tooltip(tip).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_event, cx) => click(cx));
}

/** The signal as the bar writes it, with a true minus sign. */
const signalOf = (signal) => signal.replace("-", "−");

/** Whether wifi.ts said that the link in use is Ethernet. */
const onEthernet = (wifi) => wifi !== null && "ethernet" in wifi;
/** The icon of the link in use: Ethernet's, or else Wi-Fi's. */
const iconOf = (wifi) => (onEthernet(wifi) ? "mods/hive/ethernet.svg" : "mods/hive/wifi.svg");

/** The latency's figure, in the colour of its level, or in `normal` while it is usual. */
const latencyOf = (t, { text, level }, normal) => div().id("bar-wifi-latency").max_w(240).truncate().text_color(level === "normal" ? normal : ink(t, level)).child(text);

/** The widget at Thin: the icon, "Wi-Fi" or "Ethernet", and the latency to the internet, or why there is no link. Its tooltip has the latencies to the router and the internet, and on Wi-Fi the signal and the noise. */
function wifiThin(t, { wifi: { wifi, pings } }) {
  const { name, note, problem } = wifiText(wifi);
  const box = h_flex().id("bar-wifi").flex_none().gap(6).items_center().text_color(t.muted).tooltip(wifiTip(wifi, pings))
    .child(svg(iconOf(wifi)).flex_none().size(14));
  if (!linkedOf(wifi)) return box.child(div().max_w(240).truncate().text_color(problem ? t.ansi1 : t.muted).child(note));
  return box.child(h_flex().flex_none().gap(4).items_center().child(div().flex_none().child(name)).child("·").child(latencyOf(t, pings.internet, t.muted)));
}

/** The traffic in use, as a column of the widget at Regular: "↓0.7 ↑0.4 Mbps" over "in use", with the upload orange near the last test's, or "–" over "in use" while there are no figures. */
function trafficColumn(t, traffic) {
  const figures = traffic === null
    ? [div().text_color(t.muted).child("–")]
    : [div().text_color(t.foreground).child(traffic.down), div().text_color(traffic.high ? t.blocked : t.foreground).child(traffic.up), div().text_color(t.muted).child("Mbps")];
  return v_flex().id("bar-wifi-traffic").flex_none().gap(2)
    .child(h_flex().flex_none().gap(4).items_center().children(figures))
    .child(div().text_color(t.muted).child("in use"));
}

/** The widget at Regular: a bigger icon beside the rate and the latency to the internet, or why there is no link, with the signal under it, or "Ethernet" on Ethernet, and the measured test's line, and after them the traffic in use. A click runs one test. Its tooltip has what Thin's has, and the test's whole line. */
function wifiRegular(t, { wifi: { wifi, pings, line, traffic, test } }) {
  const latency = pings.internet;
  const { name, rate, signal, note, problem } = wifiText(wifi);
  const linked = linkedOf(wifi);
  const testLine = div().id("bar-wifi-test").max_w(240).truncate().text_color(line.problem ? t.ansi1 : t.muted).child(line.text);
  const first = linked
    ? h_flex().flex_none().gap(4).items_center().child(div().flex_none().text_color(t.foreground).child(rate)).child(div().flex_none().text_color(t.muted).child("·")).child(latencyOf(t, latency, t.foreground))
    : div().max_w(240).truncate().text_color(problem ? t.ansi1 : t.muted).child(note);
  return h_flex().id("bar-wifi").flex_none().gap(8).items_center().cursor_pointer().tooltip(wifiTip(wifi, pings, line)).on_click((_event, cx) => test(cx))
    .child(svg(iconOf(wifi)).flex_none().size(20).text_color(t.muted))
    .child(v_flex().flex_none().gap(2)
      .child(first)
      .child(h_flex().flex_none().gap(4).items_center().text_color(t.muted)
        .children(linked ? [onEthernet(wifi) ? name : signalOf(signal), "·", testLine] : [testLine])))
    .child(trafficColumn(t, traffic));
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
    .children(all.map(({ cell, run: ran }, i) => h_flex().id(`bar-machine-${i}`).flex_none().gap(8).items_center().tooltip(cell.tip)
      .child(v_flex().flex_none().w(78)
        .child(div().truncate().text_color(t.muted).child(cell.name))
        .child(figures(t, cell, true)))
      .child(chart(t, cell, i))
      .child(progress(t, ran, i))))
    .child(h_flex().id("bar-waits").flex_none().items_center()
      .child(div().font_semibold().text_color(t.blocked).child(String(waits)))
      .child(div().text_color(t.muted).child(waits === 1 ? " run waits" : " runs wait")));
}

/** The width of a bar in a machine's chart, and how many fit in it, with a gap of 1 between two. */
const BAR = 3;
const CHART_W = 48;
const FITS = Math.floor((CHART_W + 1) / (BAR + 1));

/** A machine's last readings, the newest at the right. */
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

/** How many accounts the Usage widget draws at most. The rest are in the tooltip of the count after them. */
const MOST_ACCOUNTS = 3;

/** What the Usage widget draws of `account`, one of usage.js's `usage`, undefined before the first read: the weekly limit, as usage.js's `row` gives it, and what is said in place of the figures, as `noteOf` gives it, with the problem when that is one. With such a note the limit has no figure, and its dash is red for a problem. */
function limitsOf(t, account) {
  const { limits, problem = null } = account ?? {};
  const note = noteOf({ limits, problem });
  const weekly = row(t, "Weekly", note === null ? limits?.weekly : null);
  return { weekly: problem === null ? weekly : { ...weekly, ink: t.ansi1 }, note, problem };
}

/** An account's name as limits.ts gives it, its email or else its folder's name, or what claude's own account is called when it has no email. */
const accountName = ({ name }) => name ?? "claude's account";

/** The tooltip of an account's figure: whose limit it is, how much is used and when it starts again, or why there are no figures. */
function figureTip(t, account) {
  const { weekly: { figure, resets }, note } = limitsOf(t, account);
  if (note !== null) return note;
  const said = figure === "–" ? "no figure" : `${figure} used${resets === "" ? "" : `, starts again ${resets}`}`;
  return `Weekly limit of ${accountName(account)}: ${said}`;
}

/** The line for an account that is left out, as usageLine of src/notify/brief.ts writes it, but for claude's own account with no email, which has a longer name there. */
function accountLine(t, account) {
  const { weekly: { figure, resets }, note } = limitsOf(t, account);
  return `${accountName(account)}: ${note ?? `Weekly ${figure}${resets === "" ? "" : ` · ${resets}`}`}`;
}

/** How many accounts are left out, such as +2, with a line for each in its tooltip. */
function moreAccounts(t, left) {
  return div().id("bar-usage-more").flex_none().text_color(t.dim).tooltip(left.map((account) => accountLine(t, account)).join("\n")).child(`+${left.length}`);
}

/** What is said in place of the figures, in red for a problem. */
function usageNote(t, note, problem) {
  return div().id("bar-usage-note").min_w(0).max_w(320).truncate().text_color(problem === null ? t.dim : t.ansi1).tooltip(note).child(note);
}

/**
 * The Usage widget at Thin: each account's name, a meter, its figure and when the
 * week starts again, such as "you@example.com ▬▬▬ 56% · Mon 6am", with – when there
 * is no figure, and no time for it. Of more than MOST_ACCOUNTS it has the first and
 * how many more there are. An account alone with no figures says why in their
 * place, and before the first read it is "Weekly –".
 */
function usageThin(t, { usage: accounts }) {
  const all = accounts ?? [];
  const box = h_flex().id("bar-usage").flex_none().gap(14).items_center().text_color(t.muted);
  const { weekly, note, problem } = limitsOf(t, all[0]);
  if (all.length === 0) return box.child(h_flex().flex_none().gap(4).items_center().child(weekly.name).child(div().font_semibold().text_color(weekly.ink).child(weekly.figure)));
  if (all.length === 1 && note !== null) return box.child(usageNote(t, note, problem));
  const left = all.slice(MOST_ACCOUNTS);
  return box.children(all.slice(0, MOST_ACCOUNTS).map((account, i) => accountThin(t, account, i)))
    .when(left.length > 0, (el) => el.child(moreAccounts(t, left)));
}

/** One account of the Usage widget at Thin, the one at `i`. */
function accountThin(t, account, i) {
  const { figure, ink: color, used, color: meter, resets } = limitsOf(t, account).weekly;
  const name = accountName(account);
  return h_flex().id(`bar-usage-${i}`).flex_none().gap(8).items_center()
    .child(div().id(`bar-usage-${i}-name`).max_w(150).truncate().tooltip(name).child(name))
    .child(div().flex_none().w(48).h(4).rounded(2).overflow_hidden().bg(t.surface).child(div().id(`bar-usage-${i}-meter`).h_full().w(`${used}%`).rounded(2).bg(meter)))
    .child(h_flex().flex_none().gap(4).items_center()
      .child(div().id(`bar-usage-${i}-figure`).font_semibold().text_color(color).tooltip(figureTip(t, account)).child(figure))
      .when(resets !== "", (el) => el.child(`· ${resets}`)));
}

/**
 * The Usage widget at Regular: a column for each account, with its name over its
 * figure, a meter and when the week starts again, as the design has that line. It
 * has as many accounts as at Thin, and then how many more there are. An account
 * alone with no figures says why in the column's place, and before the first read
 * it is "Weekly –" with an empty meter.
 */
function usageRegular(t, { usage: accounts }) {
  const all = accounts ?? [];
  const { weekly, note, problem } = limitsOf(t, all[0]);
  const box = h_flex().id("bar-usage").flex_none().gap(14).items_center().text_color(t.muted);
  if (all.length === 0) return box.w(190).child(lineRegular(t, "bar-usage-weekly", weekly).flex_1().min_w(0));
  if (all.length === 1 && note !== null) return box.w(190).child(usageNote(t, note, problem));
  const left = all.slice(MOST_ACCOUNTS);
  return box.children(all.slice(0, MOST_ACCOUNTS).map((account, i) => accountRegular(t, account, i)))
    .when(left.length > 0, (el) => el.child(moreAccounts(t, left)));
}

/** One account of the Usage widget at Regular, the one at `i`. */
function accountRegular(t, account, i) {
  const name = accountName(account);
  return v_flex().id(`bar-usage-${i}`).flex_none().w(190).gap(2)
    .child(div().id(`bar-usage-${i}-name`).truncate().tooltip(name).child(name))
    .child(lineRegular(t, `bar-usage-${i}`, limitsOf(t, account).weekly, figureTip(t, account)));
}

/** A weekly limit on one line at Regular, as `row` of usage.js gives it: its figure, a meter filled to it in the room that is left, and when the week starts again. The figure has the tooltip `tip`. Without one there is no account yet, and the line starts with the limit's name. The ids start with `id`. */
function lineRegular(t, id, { name, figure, ink: color, used, color: meter, resets }, tip = null) {
  return h_flex().gap(8).items_center()
    .when(tip === null, (el) => el.child(div().flex_none().w(44).child(name)))
    .child(div().id(`${id}-figure`).flex_none().w(28).font_semibold().text_color(color).when(tip !== null, (el) => el.tooltip(tip)).child(figure))
    .child(div().flex_1().min_w(0).h(4).rounded(2).overflow_hidden().bg(t.surface).child(div().id(`${id}-meter`).h_full().w(`${used}%`).rounded(2).bg(meter)))
    .child(h_flex().flex_none().w(48).justify_end().text_color(t.dim)
      .when(resets !== "", (el) => el.child(div().id(`${id}-resets`).min_w(0).truncate().tooltip(resets).child(resets))));
}

/** What `herdr-app check` draws: Services at Thin with nothing read, all running, some running, with lights that take a click and that don't, and Usage with figures, with none, and with a problem, with two accounts, one of them signed out, and with five, at both sizes, with a Stop and a Start that can't be pressed at Regular, and Machines in each state, this computer first, with Services and Usage or without. Wi-Fi is connected in each of those, with a usual latency, and then each of its states, of the measured test, of the latency and of the traffic in use is drawn alone, and last Services alone with the watches of a space with several repos. They are few, since the check stops a drawing that takes too long. */
const RUNNING = { running: { pid: 7, since: 0 } };
const NOW = 1_000_000;
/** Each state of the Wi-Fi as wifi.ts says it, or null while it is first read. */
const WIFI_SAMPLES = [null, { rate: 866, signal: -52, noise: -94 }, { ethernet: 2500 }, { off: true }, { none: true }, { problem: "Wi-Fi is on, but joined to no network" }, { problem: "macOS didn't say the Wi-Fi signal" }];
/** The router's usual latency, and the answered latencies to it before, which every sample with a latency has. */
const ROUTER = { ms: 2.8, lost: 0 };
const ROUTER_HISTORY = [2.7, 2.9, 2.8];
/** Each state of the latencies to the router and the internet, with the answered latencies before each: usual, which every other sample has, not read yet, high, with loss, with no answer, and failed. The bar draws only the internet's, so the router's states, which are in its tooltip alone, draw nothing new. */
const ping = (internet, history) => ({ latency: { router: ROUTER, internet }, history, routerHistory: ROUTER_HISTORY });
const LATENCY_SAMPLES = [
  ping({ ms: 18.4, lost: 0 }, [17, 19, 18.4]),
  { latency: null, history: [], routerHistory: [] },
  ping({ ms: 64, lost: 0 }, [18, 19, 17, 64]),
  ping({ ms: 18.2, lost: 33.3 }, [18, 19, 18.2]),
  ping({ ms: null, lost: 100 }, [18, 19]),
  { latency: { problem: "ping gave no answer in 10 seconds" }, history: [18, 19], routerHistory: ROUTER_HISTORY },
];
/** Each state of the measured test: none yet, running, ended 2 minutes before the draw, and failed. */
const TEST_SAMPLES = [
  { speed: null, busy: false },
  { speed: null, busy: true },
  { speed: { down: 975.66, up: 31.36, idle: 33.17, loaded: 103.5, at: NOW - 120_000 }, busy: false },
  { speed: { problem: "networkQuality gave no answer in 90 seconds" }, busy: false },
];
/** Each state of the traffic in use, in Mbps: some, with no test; none yet; and an upload near the last test's, which is orange. */
const TRAFFIC_SAMPLES = [
  { traffic: { down: 0.67, up: 0.43 }, measured: null },
  { traffic: null, measured: null },
  { traffic: { down: 850, up: 2.1 }, measured: { down: 212.4, up: 2.4 } },
];
const limit = (used, resets) => ({ used, resets, resetsAt: Infinity });
/** The accounts of the Usage widget: one with figures, one with little left, one signed out, one with a problem, and several of them. */
const FIGURES = [{ name: "you@example.com", limits: { asOf: Infinity, weekly: limit(56, "Mon 6am") }, problem: null }];
const HIGH = [{ name: "a.much.longer.name@example.com", limits: { asOf: Infinity, weekly: limit(92, "Dec 21 12:30pm") }, problem: null }];
const SIGNED_OUT = [{ name: null, limits: null, problem: null }];
const BROKEN = [{ name: null, limits: null, problem: "claude isn't installed, or isn't on your PATH" }];
const TWO = [...FIGURES, ...SIGNED_OUT];
const FIVE = [...HIGH, ...BROKEN, ...FIGURES, ...FIGURES, ...SIGNED_OUT];
const reading = (cpu, memory = 40, pressure = null) => ({ cpu, memory, pressure });
const CALM = [12, 18, 9, 30, 44, 38, 21, 15, 27, 33].map((cpu) => reading(cpu));
const BUSY = [20, 55, 74, 75, 80, 89, 90, 96, 100, 60].map((cpu) => reading(cpu, 92));
const ROWS = [
  { name: HERE, state: "idle", text: "idle", since: null, tests: null },
  { name: "john-mini-1", state: "busy", text: "export-orders · build", since: NOW - 106_000, tests: { ended: 143, failed: 0, all: 185 } },
  { name: "you@mini-2", state: "busy", text: "running tests", since: NOW - 52_000, tests: { ended: 61, failed: 0, all: null } },
  { name: "mini-3", state: "unreachable", text: "unreachable", more: "can't run the tests: Operation timed out", since: null, tests: null },
  { name: "mini-4", state: "off", text: "off", more: "switched off for test runs", since: NOW - 300_000, tests: null, isOff: true },
];
const GAUGES = { [HERE]: { history: CALM, now: CALM.at(-1) }, "john-mini-1": { history: BUSY, now: BUSY.at(-1) }, "you@mini-2": { history: [], now: null }, "mini-3": { history: CALM.slice(-3), now: null }, "mini-4": { history: CALM, now: CALM.at(-1) } };
const MACHINES = machinesOf(ROWS, GAUGES, "john-ms-m5m", 2, NOW);
/** The services for the lights at Thin, as ServicesSwitch's `icons` gives them, each from its `at` and what a click on it does, if it takes one. */
const iconsOf = (...all) => [WATCH, DISPATCHER, NOTIFIER].map((words, i) => ({ words, at: all[i][0], ...(all[i][1] === undefined ? {} : { does: all[i][1], click() {} }) }));
const API = "/code/api";
const STOPS = [{ ...RUNNING, tab: null }, "Stop"];
const ALL_STOP = iconsOf([{ ...RUNNING, repo: API, tab: null }, "Stop"], STOPS, STOPS);
const SAMPLES = [
  [{}, ["machines"], "thin", iconsOf([null], [null], [null])],
  [{ watch: RUNNING, dispatcher: RUNNING, notifier: RUNNING, usage: FIGURES }, ["machines"], "thin", ALL_STOP],
  [{ watch: { running: null }, dispatcher: RUNNING, notifier: { running: null }, usage: SIGNED_OUT }, ["machines"], "thin", iconsOf([{ repo: API, running: null }, "Start"], STOPS, [{ running: null, starting: true }])],
  [{ watch: RUNNING, dispatcher: RUNNING, notifier: RUNNING, usage: HIGH }, ["services", "machines"], "thin"],
  [{ usage: TWO }, ["services", "machines"], "thin"],
  [{ usage: FIVE }, ["services", "machines"], "thin"],
  [{ watch: { ...RUNNING, looked: NOW - 20_000 }, dispatcher: RUNNING, notifier: { running: null }, usage: FIGURES }, ["machines"], "regular", { label: "Stop", can: true, tip: "Interrupt hive watch and hive dispatcher, as Ctrl-C does", click() {} }],
  [{ usage: HIGH }, ["services", "machines"], "regular"],
  [{ usage: TWO }, ["services", "machines"], "regular"],
  [{ usage: FIVE }, ["services", "machines"], "regular"],
  [{ usage: BROKEN }, ["machines"], "regular", { label: "Start", can: false, tip: "", click() {} }],
  [{ watch: RUNNING, dispatcher: RUNNING, notifier: RUNNING, usage: FIGURES }, [], "thin", ALL_STOP],
  [{ watch: RUNNING, dispatcher: RUNNING, notifier: RUNNING, usage: FIGURES }, [], "regular", { label: "Stop", can: true, tip: "", click() {} }],
  // Each state of the Wi-Fi at both sizes, and of the measured test at Regular, with the other widgets off.
  ...["thin", "regular"].flatMap((size) => WIFI_SAMPLES.map((wifi) => [{}, ["services", "machines", "usage"], size, null, wifi])),
  ...TEST_SAMPLES.map((test) => [{}, ["services", "machines", "usage"], "regular", null, WIFI_SAMPLES[1], test]),
  // Each state of the latency but the usual at both sizes, on Ethernet, with the other widgets off.
  ...["thin", "regular"].flatMap((size) => LATENCY_SAMPLES.slice(1).map((latency) => [{}, ["services", "machines", "usage"], size, null, WIFI_SAMPLES[2], TEST_SAMPLES[0], TRAFFIC_SAMPLES[0], latency])),
  // Each state of the traffic in use at Regular, alone.
  ...TRAFFIC_SAMPLES.map((traffic) => [{}, ["services", "machines", "usage"], "regular", null, WIFI_SAMPLES[2], TEST_SAMPLES[0], traffic]),
  // The watches of a space with several repos, only some of which run, and one of which can't be read, with Services alone.
  [{ watch: null, watches: SOME_WATCHED, dispatcher: RUNNING, notifier: RUNNING }, ["machines", "wifi", "usage"], "thin", iconsOf([{ repo: null, watches: SOME_WATCHED }, "Start"], STOPS, STOPS)],
  [{ watch: null, watches: ONE_UNREAD, dispatcher: RUNNING, notifier: RUNNING }, ["machines", "wifi", "usage"], "regular", { label: "Stop", can: true, tip: "", click() {} }],
];

/** The bar at each size with ALL chosen, with Services alone: some watches run, and one can't be read. */
const SOME_EVERY = { color: "blocked", unknown: false, tip: "acme: watch on\nshop: watch off" };
const ALL_SAMPLES = [
  [{ every: SOME_EVERY, dispatcher: RUNNING, notifier: RUNNING }, ["machines", "wifi", "usage"], "thin", iconsOf([{ every: SOME_EVERY }], STOPS, STOPS)],
  [{ every: { color: "ansi1", unknown: true, tip: "acme: unknown" }, dispatcher: RUNNING, notifier: RUNNING }, ["machines", "wifi", "usage"], "regular", { label: "Stop", can: true, tip: "", click() {} }],
];

export const samples = (t) => samplesOf(t, SAMPLES, "bar-sample");
export const allSamples = (t) => samplesOf(t, ALL_SAMPLES, "bar-all-sample");

function samplesOf(t, all, id) {
  return all.map(([{ usage: accounts = null, every, ...read }, off, size, control = null, wifi = WIFI_SAMPLES[1], { speed, busy } = TEST_SAMPLES[0], { traffic, measured } = TRAFFIC_SAMPLES[0], { latency, history, routerHistory } = LATENCY_SAMPLES[0]], i) => {
    const asked = { wifi, pings: pingsText(latency, history, routerHistory), line: speedText(speed, busy, NOW, IDLE), traffic: trafficText(traffic, measured), test() {} };
    return div().id(`${id}-${i}`).h(SIZES[size].px).flex_none().child(bar(t, { seen: read, every, usage: accounts, control, now: NOW, machines: MACHINES, wifi: asked }, off, size));
  });
}
