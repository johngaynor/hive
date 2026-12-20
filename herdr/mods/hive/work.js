// The Work block, at the bottom of the sidebar while the layout is Work, in
// place of the Tests, Services, Usage and Machines sections. It has one cell,
// for this Mac, at the bottom left: the same that the grid of Machines draws
// for it, and beside it a Wi-Fi cell of the same size, with the rate of this
// Mac's link with its router and the signal. The block is as high as a cell,
// and Herdr is asked to resize it when the sidebar's width changes that. While
// the sidebar is narrow, it has only this Mac's row.
//
// reading.ts reads this computer every two seconds, as the grid does, and
// wifi.ts its Wi-Fi every five, which sends nothing over the network. While
// Work is on, this also reads tests.ts, as the Tests section does in Vibe, so
// that the cell's light, the pixel hive and the Machines tab keep how the
// machines stand. In Vibe it reads nothing. While the bar along the bottom
// shows Machines, what it reads of this computer is shared for that.
//
// A click on the Wi-Fi cell, and nothing else, runs one measured test of
// download and upload, which uses data. The cell then shows what it measured
// and how long ago, or why it measured nothing. No timer or draw asks for one.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, run, window } from "herdr";
import { GAP, HERE, KEPT, NARROW_ROW, PAD, SIDE, age, cellSide, cellsOf } from "./cells.js";
import { ink, square } from "./grid.js";
import { isWork } from "./layout.js";
import { workingCount } from "./pieces.js";
import { seen, sent } from "./seen.js";
import { here, hereName, light, machines, readTests, tellHereReadings } from "./tests.js";
import { showsMachines } from "./bar.js";

const READ_MS = 2000;
const WIFI_MS = 5000;
/** How long Herdr leaves a measured test, which is longer than the 90 seconds that wifi.ts gives networkQuality. */
const TEST_MS = 100_000;

/** Why a script failed, in its own words: the line of its error, or how it ended. */
const whyFailed = (code, stderr) => stderr.split("\n").find((line) => line.includes("Error: "))?.split("Error: ")[1] ?? `node ended with ${code}`;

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
  connected: { rate: 866, signal: -52 },
  off: { off: true },
  none: { none: true },
  failed: { problem: "macOS didn't say the Wi-Fi signal" },
};
/** Each state of the measured test, which `herdr-app check` draws in a connected Wi-Fi cell. `ago` is how long before the draw it ended. */
const TEST_SAMPLES = {
  testing: { speed: null, busy: true },
  tested: { speed: { down: 212.4, up: 48.1, ago: 120_000 }, busy: false },
  failed: { speed: { problem: "networkQuality gave no answer in 90 seconds" }, busy: false },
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
  /** This Mac's Wi-Fi as wifi.ts last said it, or `{ problem }` when that failed, or null before the first read ends. */
  wifi = null;
  wifiBusy = false;
  /** What the last measured test gave, in Mbps, with when it ended, or `{ problem }` when it gave nothing, or null before the first. */
  speed = null;
  speedBusy = false;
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

  /** This Mac's Wi-Fi, with system_profiler alone, which costs no data. */
  readWifi(cx) {
    if (!this.reads()) {
      this.wifi = null; // Reading, as before the first, so that no old figure passes for the one now when reads start again.
      return;
    }
    if (this.wifiBusy) return;
    this.wifiBusy = true;
    cx.spawn(async (cx) => {
      try {
        const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/wifi.ts`]);
        if (code !== 0) throw new Error(whyFailed(code, stderr));
        this.wifi = JSON.parse(stdout);
      } catch (error) {
        this.wifi = { problem: error.message }; // An old figure would pass for the one now.
      }
      this.wifiBusy = false;
      cx.notify();
    });
  }

  /** One measured test of download and upload, which uses data, so only a click asks for it. */
  test(cx) {
    if (this.speedBusy || checking()) return; // A second click while one runs starts no second.
    this.speedBusy = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        // Herdr's own limit would end it at 30 seconds: wifi.ts gives the test 90, and says why when it takes longer.
        const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/wifi.ts`, "--test"], { timeout: TEST_MS });
        if (code !== 0) throw new Error(whyFailed(code, stderr));
        const said = JSON.parse(stdout);
        this.speed = "problem" in said ? said : { ...said, at: Date.now() };
      } catch (error) {
        this.speed = { problem: error.message }; // The earlier figures aren't what it gives now.
      }
      this.speedBusy = false;
      cx.notify();
    });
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
    // As the grid has it: this computer as it last stood while the dispatcher can't say.
    const row = machines()[0] ?? (here() === null ? null : { ...here(), name });
    const cell = cellOf(row, { history: this.history, now: this.now }, agents, this.problem, name);
    this.fit(workHeight(width, narrow));
    const speed = { line: speedText(this.speed, this.speedBusy), test: (cx) => this.test(cx) };
    return block(t, narrow, cell, width, this.wifi, speed);
  }

  fit(height) {
    if (height === null || height === this.height) return;
    this.height = height;
    if (!checking()) run("layout.resize", { id: "hive-work", px: height });
  }
}

/** The cell that the grid draws first, which is this computer's. */
function cellOf(row, gauge, agents, problem, name) {
  const rows = row === null ? [] : [row];
  return cellsOf(rows, { [row?.name ?? name]: gauge }, agents, problem, Date.now(), name)[0];
}

export function samples(t) {
  const sample = ({ row, history, now, problem = null }, narrow, id, wifi = WIFI_SAMPLES.connected, { speed, busy } = { speed: null, busy: false }) => {
    const at = row === null ? null : { ...row, since: row.since === null ? null : Date.now() + row.since * 60_000 };
    const width = narrow ? 44 : 320;
    const cell = cellOf(at, { history, now }, at?.state === "busy" ? 1 : 0, problem, row?.name ?? HERE);
    const ended = speed !== null && "ago" in speed ? { down: speed.down, up: speed.up, at: Date.now() - speed.ago } : speed;
    const tested = { line: speedText(ended, busy), test() {} };
    return div().id(`work-sample-${id}`).w(width).h(workHeight(width, narrow)).flex_none().child(block(t, narrow, cell, width, wifi, tested));
  };
  return [
    ...SAMPLES.map((each, i) => sample(each, false, i)),
    sample(SAMPLES.at(-1), true, "narrow"),
    ...Object.entries(WIFI_SAMPLES).map(([state, wifi]) => sample(SAMPLES[1], false, `wifi-${state}`, wifi)),
    ...Object.entries(TEST_SAMPLES).map(([state, test]) => sample(SAMPLES[1], false, `wifi-${state === "failed" ? "test-failed" : state}`, WIFI_SAMPLES.connected, test)),
  ];
}

/** The measured test's line in the Wi-Fi cell: what it gave and how long ago, or that it runs, or why it gave nothing, or that a click runs one. */
export function speedText(speed, busy, now = Date.now()) {
  if (busy) return { text: "Testing…", problem: false };
  if (speed === null) return { text: "Click to test speed", problem: false };
  if ("problem" in speed) return { text: speed.problem, problem: true };
  const seconds = (now - speed.at) / 1000;
  return { text: `↓${Math.round(speed.down)} ↑${Math.round(speed.up)} Mbps · ${seconds < 60 ? "just now" : `${age(speed.at, now)} ago`}`, problem: false };
}

/** What the Wi-Fi cell says: the rate and signal, each a dash when there is none now, and what stands in place of them. */
export function wifiText(wifi) {
  if (wifi !== null && "rate" in wifi) return { rate: `${Math.round(wifi.rate)} Mbps`, signal: `${Math.round(wifi.signal)} dBm`, note: "Link with the router", problem: false };
  const note = wifi === null ? "Reading" : "off" in wifi ? "Wi-Fi is off" : "none" in wifi ? "No Wi-Fi interface" : wifi.problem;
  return { rate: "–", signal: "–", note, problem: wifi !== null && "problem" in wifi };
}

/** This Mac's Wi-Fi, as high as it is wide, framed as a machine's cell is. */
function wifiCell(t, wifi, side, { line, test }) {
  const { rate, signal, note, problem } = wifiText(wifi);
  return v_flex().id("wifi").flex_none().w(side).h(side).p(PAD).gap(6).overflow_hidden().rounded(6).border_1().border_color(t.border).tooltip(note)
    .cursor_pointer().on_click((_event, cx) => test(cx))
    .child(h_flex().flex_none().items_center().child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child("Wi-Fi")))
    .child(v_flex().flex_1().min_h(0).justify_center().gap(4)
      .child(div().flex_none().font_family("JetBrains Mono").text_size(16).line_height(1.1).font_semibold().text_color(t.foreground).child(rate))
      .child(div().flex_none().font_family("JetBrains Mono").child(signal)))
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
