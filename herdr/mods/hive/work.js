// The Work block, at the bottom of the sidebar while the layout is Work, in
// place of the Tests, Services and Usage sections. It has one cell for this Mac,
// at the bottom left, which grid.js draws, with its light, name, CPU figure and
// chart, and memory meter, and beside it a Wi-Fi cell of the same size, with the rate of this
// Mac's link with its router, the latencies to the router and to the internet
// under it, such as "Router 3 ms · Internet 18 ms", and the signal with the
// noise beside it, such as "-52 dBm · noise -94 dBm". Each line is cut short to
// fit, with the whole of it in its tooltip. Each latency is orange when it is
// far above its own usual, and red, with what was lost written beside it, when
// packets were lost, or "no answer" when none came back. The router's says
// "no gateway", in red, when the default route has none. When the Mac's
// traffic goes over Ethernet, the cell is titled
// Ethernet, with that link's rate and latency and no signal, in place of the
// Wi-Fi. Under them is the download and upload in use, such as
// "↓0.7 ↑0.4 Mbps in use", from the byte counters of two reads in a row, or
// "– in use" while there are no figures, with the upload orange from 80% of the
// upload of the last test that gave figures. The block is as high as a cell,
// and Herdr is asked to resize it when the sidebar's width changes that. While
// the sidebar is narrow, it has only this Mac's row.
//
// reading.ts reads this computer every two seconds, and
// wifi.ts its Wi-Fi and byte counters every five, which sends nothing over the
// network, and beside it the latencies, with pings to the router and the
// internet that send a few hundred bytes per read. Nothing else that the cell reads sends anything. While
// Work is on, this also reads tests.ts, as the Tests section does in Vibe, so
// that the cell's light, the pixel hive and the Machines tab keep how the
// machines stand. In Vibe it reads nothing. While the bar along the bottom
// shows Machines, what it reads of this computer is shared for that.
//
// A click on the Wi-Fi cell, and nothing else, runs one measured test of
// download and upload, which uses data. The cell then shows what it measured
// and how long ago, or why it measured nothing. No timer or draw asks for one.
// wifi-reads.js reads and tests the Wi-Fi, as it does for the bottom bar's.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, run, window } from "herdr";
import { GAP, HERE, KEPT, NARROW_ROW, PAD, SIDE, cellSide, cellsOf } from "./cells.js";
import { ink, square } from "./grid.js";
import { isWork } from "./layout.js";
import { workingCount } from "./pieces.js";
import { seen, sent } from "./seen.js";
import { here, hereName, light, machines, readTests, tellHereReadings } from "./tests.js";
import { showsMachines } from "./bar.js";
import { WifiReads, linkedOf, pingsText, signalNoise, speedText, trafficText, whyFailed, wifiText } from "./wifi-reads.js";

const READ_MS = 2000;
const WIFI_MS = 5000;

/** What `herdr-app check` draws: this Mac with no reading yet, one that is calm and idle, and one that runs high while it runs tests. */
const reading = (cpu, memory = 40, pressure = null) => ({ cpu, memory, pressure });
const CALM = [12, 18, 9, 30, 44, 38, 21, 15, 27, 33].map((cpu) => reading(cpu));
const HIGH = [20, 55, 74, 75, 80, 89, 90, 96, 100, 60].map((cpu) => reading(cpu, 92, "critical"));
const SAMPLES = [
  { row: null, history: [], now: null, problem: "macOS didn't say its memory pressure" },
  { row: { name: HERE, state: "idle", text: "idle", since: null }, history: CALM, now: CALM.at(-1) },
  { row: { name: "john-ms-m5m", state: "busy", text: "add-a-json-flag · build", since: -4, id: "LAB-718" }, history: HIGH, now: HIGH.at(-1) },
];
/** Each state of the Wi-Fi cell, which `herdr-app check` draws beside a calm Mac. */
const WIFI_SAMPLES = {
  reading: null,
  connected: { rate: 866, signal: -52, noise: -94 },
  "no-noise": { rate: 866, signal: -52 },
  ethernet: { ethernet: 2500 },
  off: { off: true },
  none: { none: true },
  failed: { problem: "macOS didn't say the Wi-Fi signal" },
};
/** The router's usual latency, and the answered latencies to it before. */
const ROUTER = { ms: 2.8, lost: 0 };
const ROUTER_HISTORY = [2.7, 2.9, 2.8];
const INTERNET = { ms: 18.4, lost: 0 };
const INTERNET_HISTORY = [17, 19, 18.4];
const ping = (internet, history, router = ROUTER, routerHistory = ROUTER_HISTORY) => ({ latency: { router, internet }, history, routerHistory });
/** Each state of the latencies to the router and the internet, with the answered latencies before each: usual, which every other sample has, and then those that `herdr-app check` draws in an Ethernet cell. */
const LATENCY_SAMPLES = {
  usual: ping(INTERNET, INTERNET_HISTORY),
  "latency-reading": { latency: null, history: [], routerHistory: [] },
  "latency-high": ping({ ms: 64, lost: 0 }, [18, 19, 17, 64]),
  "latency-lost": ping({ ms: 18.2, lost: 33.3 }, [18, 19, 18.2]),
  "latency-no-answer": ping({ ms: null, lost: 100 }, [18, 19]),
  "latency-failed": { latency: { problem: "ping gave no answer in 10 seconds" }, history: [18, 19], routerHistory: ROUTER_HISTORY },
  "router-high": ping(INTERNET, INTERNET_HISTORY, { ms: 48, lost: 0 }, [2.7, 2.9, 2.8, 48]),
  "router-no-answer": ping({ ms: null, lost: 100 }, [18, 19], { ms: null, lost: 100 }),
  "no-gateway": ping(INTERNET, INTERNET_HISTORY, null, []),
};
/** Each state of the measured test, which `herdr-app check` draws in a connected Wi-Fi cell. `ago` is how long before the draw it ended. */
const TEST_SAMPLES = {
  testing: { speed: null, busy: true },
  tested: { speed: { down: 975.66, up: 31.36, idle: 33.17, loaded: 103.5, ago: 120_000 }, busy: false },
  failed: { speed: { problem: "networkQuality gave no answer in 90 seconds" }, busy: false },
};
/** Each state of the traffic in use, in Mbps, which `herdr-app check` draws in a cell on Ethernet: some, with no test; none yet; and an upload near the last test's, which is orange. */
const TRAFFIC_SAMPLES = {
  some: { traffic: { down: 0.67, up: 0.43 }, measured: null },
  none: { traffic: null, measured: null },
  high: { traffic: { down: 850, up: 2.1 }, measured: { down: 212.4, up: 2.4 } },
};

/** How high the block is for this width: the line above it, its padding and one cell. Null while the width isn't known. */
export function workHeight(width, narrow) {
  if (!Number.isFinite(width)) return null;
  return narrow ? 2 * PAD + NARROW_ROW : 1 + 2 * PAD + cellSide(width);
}

export class WorkSection {
  /** This computer's readings, and the last one, or null when it couldn't be read. */
  history = [];
  now = null;
  problem = null;
  busy = false;
  testsBusy = false;
  /** This Mac's Wi-Fi and the last measured test. */
  wifi = new WifiReads();
  height = null; // What the layout was last asked for, so that the first draw always asks.

  constructor(cx) {
    if (checking()) return;
    cx.timer.every(READ_MS, (cx) => this.read(cx));
    cx.timer.every(WIFI_MS, (cx) => this.readWifi(cx));
    this.read(cx);
    this.readWifi(cx);
  }

  /** Whether to read now: only in Work, while the window can be seen. */
  reads() {
    return isWork() && window()?.visible !== false;
  }

  read(cx) {
    if (!this.reads()) {
      this.now = null; // What it read before the pause would pass for the one now when reads start again.
      return;
    }
    this.readTests(cx);
    if (this.busy) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/reading.ts`]);
        if (code !== 0) throw new Error(whyFailed(code, stderr));
        this.now = JSON.parse(stdout);
        this.history = [...this.history, this.now].slice(-KEPT);
        this.problem = null;
      } catch (error) {
        this.now = null; // An old figure would pass for the one now.
        this.problem = error.message;
      }
      if (showsMachines()) tellHereReadings({ history: this.history, now: this.now, problem: this.problem }); // For the bar's Machines widget.
      this.busy = false;
      cx.notify();
    });
  }

  /** This Mac's Wi-Fi, which costs no data, and the latency to the internet, which alone sends anything. */
  readWifi(cx) {
    if (this.reads()) {
      this.wifi.read(cx);
      this.wifi.readLatency(cx);
    } else this.wifi.clear(); // Reading, as before the first.
  }

  /** What the Tests section reads in Vibe. The cell shows what it shares. */
  readTests(cx) {
    if (this.testsBusy) return;
    this.testsBusy = true;
    cx.spawn(async (cx) => {
      await readTests();
      this.testsBusy = false;
      cx.notify();
    });
  }

  draw(t, narrow, width) {
    const agents = workingCount(seen().cards ?? [], new Set(Object.keys(sent())));
    const name = hereName() ?? HERE;
    // While the dispatcher can't say how its machines stand, this computer as it last stood. It may have got another name since.
    const row = machines()[0] ?? (here() === null ? null : { ...here(), name });
    const cell = cellOf(row, { history: this.history, now: this.now }, agents, this.problem, name);
    this.fit(workHeight(width, narrow));
    const speed = { line: speedText(this.wifi.speed, this.wifi.speedBusy), pings: pingsText(this.wifi.latency, this.wifi.history, this.wifi.routerHistory), traffic: trafficText(this.wifi.traffic, this.wifi.measured), test: (cx) => this.wifi.test(cx) };
    return block(t, narrow, cell, width, this.wifi.wifi, speed);
  }

  fit(height) {
    if (height === null || height === this.height) return;
    this.height = height;
    if (!checking()) run("layout.resize", { id: "hive-work", px: height });
  }
}

/** This computer's cell, from its row, or null when how it stands isn't known, and its readings. */
function cellOf(row, gauge, agents, problem, name) {
  const rows = row === null ? [] : [row];
  return cellsOf(rows, { [row?.name ?? name]: gauge }, agents, problem, Date.now(), name)[0];
}

export function samples(t) {
  const sample = ({ row, history, now, problem = null }, narrow, id, wifi = WIFI_SAMPLES.connected, { speed, busy } = { speed: null, busy: false }, { traffic, measured } = TRAFFIC_SAMPLES.some, pinged = LATENCY_SAMPLES.usual) => {
    const at = row === null ? null : { ...row, since: row.since === null ? null : Date.now() + row.since * 60_000 };
    const width = narrow ? 44 : 320;
    const cell = cellOf(at, { history, now }, at?.state === "busy" ? 1 : 0, problem, row?.name ?? HERE);
    const ended = speed !== null && "ago" in speed ? { down: speed.down, up: speed.up, idle: speed.idle, loaded: speed.loaded, at: Date.now() - speed.ago } : speed;
    const tested = { line: speedText(ended, busy), pings: pingsText(pinged.latency, pinged.history, pinged.routerHistory), traffic: trafficText(traffic, measured), test() {} };
    return div().id(`work-sample-${id}`).w(width).h(workHeight(width, narrow)).flex_none().child(block(t, narrow, cell, width, wifi, tested));
  };
  return [
    ...SAMPLES.map((each, i) => sample(each, false, i)),
    sample(SAMPLES.at(-1), true, "narrow"),
    ...Object.entries(WIFI_SAMPLES).map(([state, wifi]) => sample(SAMPLES[1], false, `wifi-${state}`, wifi)),
    ...Object.entries(TEST_SAMPLES).map(([state, test]) => sample(SAMPLES[1], false, `wifi-${state === "failed" ? "test-failed" : state}`, WIFI_SAMPLES.connected, test)),
    ...Object.entries(LATENCY_SAMPLES).slice(1).map(([state, pinged]) => sample(SAMPLES[1], false, `wifi-${state}`, WIFI_SAMPLES.ethernet, undefined, undefined, pinged)),
    ...Object.entries(TRAFFIC_SAMPLES).map(([state, traffic]) => sample(SAMPLES[1], false, `traffic-${state}`, WIFI_SAMPLES.ethernet, undefined, traffic)),
  ];
}

/** The traffic in use, as a line of the cell: "↓0.7 ↑0.4 Mbps in use", with the upload orange near the last test's, or "– in use" while there are no figures. */
function trafficLine(t, traffic) {
  const figures = traffic === null
    ? [div().child("–")]
    : [div().text_color(t.foreground).child(traffic.down), div().text_color(traffic.high ? t.blocked : t.foreground).child(traffic.up), div().child("Mbps in use")];
  return h_flex().id("wifi-traffic").flex_none().gap(4).items_center().overflow_hidden().text_color(t.muted)
    .children(traffic === null ? [...figures, div().child("in use")] : figures);
}

/** A latency's figure, in the colour of its level, or muted while it is usual. */
const figure = (t, id, { text, level }) => div().id(id).flex_none().text_color(level === "normal" ? t.muted : ink(t, level)).child(text);

/**
 * The latencies under the rate: "Router 3 ms · Internet 18 ms", each figure in its own colour, cut short to fit with the
 * whole line in its tooltip, or why the read failed, in red.
 */
function pingsLine(t, { router, internet, text }) {
  const box = h_flex().id("wifi-pings").flex_none().gap(4).items_center().overflow_hidden().font_family("JetBrains Mono").text_color(t.muted).tooltip(text);
  if (router === null) return box.child(figure(t, "wifi-latency", internet).truncate());
  return box.children([div().flex_none().child("Router"), figure(t, "wifi-router", router), div().flex_none().child("·"), div().flex_none().child("Internet"), figure(t, "wifi-latency", internet)]);
}

/** This Mac's link in use, Wi-Fi or Ethernet, as high as it is wide, framed as a machine's cell is, with the latencies under the rate while there is a link, and the signal with the noise beside it. Ethernet has no signal line. Under them is the traffic in use. */
function wifiCell(t, wifi, side, { line, pings, traffic, test }) {
  const said = wifiText(wifi);
  const { name, rate, signal, note, problem } = said;
  const latencyLine = linkedOf(wifi) ? [pingsLine(t, pings)] : [];
  const signalLine = signalNoise(said);
  return v_flex().id("wifi").flex_none().w(side).h(side).p(PAD).gap(6).overflow_hidden().rounded(6).border_1().border_color(t.border).tooltip(note)
    .cursor_pointer().on_click((_event, cx) => test(cx))
    .child(h_flex().flex_none().items_center().child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(name)))
    .child(v_flex().flex_1().min_h(0).justify_center().gap(4)
      .child(div().flex_none().font_family("JetBrains Mono").text_size(16).line_height(1.1).font_semibold().text_color(t.foreground).child(rate))
      .children(latencyLine)
      .children(signal === "" ? [] : [div().id("wifi-signal").flex_none().truncate().font_family("JetBrains Mono").tooltip(signalLine).child(signalLine)])
      .child(trafficLine(t, traffic)))
    .child(div().id("wifi-test").flex_none().truncate().text_color(line.problem ? t.ansi1 : t.muted).tooltip(line.text).child(line.text))
    .child(div().flex_none().truncate().text_color(problem ? t.ansi1 : t.muted).child(note));
}

function block(t, narrow, cell, width, wifi, speed) {
  const box = v_flex().id("work").size_full().overflow_hidden().bg(t.chrome).border_t(1).border_color(t.border).text_size(11).line_height(1.25).text_color(t.muted);
  if (narrow) {
    return box.items_center().py(PAD).child(h_flex().id("machine-0").flex_none().h(NARROW_ROW).gap(4).items_center().tooltip(`${cell.name}: ${cell.tip}`)
      .child(light(t, { state: cell.light }))
      .child(div().text_color(ink(t, cell.cpuLevel)).child(cell.cpu)));
  }
  const side = cellSide(width);
  return box.px(SIDE).py(PAD).child(h_flex().flex_none().gap(GAP).child(square(t, cell, 0, side)).child(wifiCell(t, wifi, side, speed)));
}
