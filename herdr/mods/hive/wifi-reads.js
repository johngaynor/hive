// This Mac's Wi-Fi as wifi.ts reads it, and the measured test that only a click
// runs, for each part that shows them: Work's Wi-Fi cell and the bottom bar's
// Wi-Fi widget. Each holds a WifiReads of its own, and says when to read, so that
// each reads only while it shows. A read runs wifi.ts, which asks route,
// ifconfig, netstat and system_profiler, and sends nothing over the network.
// When the default route goes over Ethernet, wifi.ts says so, and that link is
// shown in place of the Wi-Fi. Two reads in a row with the byte counters of the
// same interface give the traffic in use, in Mbps, and anything else gives none,
// so that no old figure is shown. Beside each read, the latency's read has
// wifi.ts ping the router and the internet three times each, which sends a few
// hundred bytes per read. It is the only read that sends anything. Each of the
// two latencies is weighed against its own history. A measured test runs wifi.ts
// with networkQuality, which uses data, and only a click asks for one.
import { appHome, checking, exec } from "herdr";
import { age } from "./cells.js";

/** How many of the last latencies that got an answer the figure now is weighed against. */
const KEPT_MS = 12;
/** How many answered latencies there are before a figure can be high. */
const LEAST_MS = 3;

/** How long Herdr leaves a measured test, which is longer than the 90 seconds that wifi.ts gives networkQuality. */
export const TEST_MS = 100_000;

/** Why a script failed, in its own words: the line of its error, or how it ended. */
export const whyFailed = (code, stderr) => stderr.split("\n").find((line) => line.includes("Error: "))?.split("Error: ")[1] ?? `node ended with ${code}`;

export class WifiReads {
  /** This Mac's Wi-Fi as wifi.ts last said it, or `{ problem }` when that failed, or null before the first read ends. */
  wifi = null;
  wifiBusy = false;
  /** What the last measured test gave, in Mbps, with when it ended, or `{ problem }` when it gave nothing, or null before the first. */
  speed = null;
  speedBusy = false;
  /** The latencies to the router and the internet as wifi.ts last said them, `{ router, internet }`, each `{ ms, lost }` with `ms` null when no ping came back, and the router null with no gateway, or `{ problem }` when the read failed, or null before the first read ends. */
  latency = null;
  /** The last latencies to the internet in ms that got an answer, the one now among them, which say what is usual. */
  history = [];
  /** The same for the router, kept apart, since its usual is its own. */
  routerHistory = [];
  latencyBusy = false;
  /** The download and upload of the last test that gave figures, in Mbps, which a failed one doesn't replace, or null before one. */
  measured = null;
  /** The byte counters of the last read, with its interface and when it ended, or null when it had none. */
  counters = null;
  /** The download and upload in use, in Mbps, from the last two reads, or null when they don't give it. */
  traffic = null;

  /** Forgets the last reads while there are none, so that no old figure passes for the one now when reads start again. */
  clear() {
    this.wifi = null;
    this.latency = null;
    this.history = [];
    this.routerHistory = [];
    this.counters = null;
    this.traffic = null;
  }

  /** Takes the counters of a read that ended now, or null for one with none, and from them and the last read's, the traffic in use. */
  count(bytes) {
    const now = Date.now();
    const last = this.counters;
    const counted = bytes != null && Number.isFinite(bytes.in) && Number.isFinite(bytes.out);
    this.counters = counted ? { interface: bytes.interface, in: bytes.in, out: bytes.out, at: now } : null;
    const seconds = last === null ? 0 : (now - last.at) / 1000;
    const goesOn = counted && last !== null && last.interface === bytes.interface && bytes.in >= last.in && bytes.out >= last.out && seconds > 0;
    this.traffic = goesOn ? { down: ((bytes.in - last.in) * 8) / seconds / 1e6, up: ((bytes.out - last.out) * 8) / seconds / 1e6 } : null;
  }

  /** This Mac's Wi-Fi, with system_profiler alone, which costs no data. */
  read(cx) {
    if (this.wifiBusy) return;
    this.wifiBusy = true;
    cx.spawn(async (cx) => {
      try {
        const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/wifi.ts`]);
        if (code !== 0) throw new Error(whyFailed(code, stderr));
        const { bytes, ...wifi } = JSON.parse(stdout);
        this.wifi = wifi;
        this.count(bytes);
      } catch (error) {
        this.wifi = { problem: error.message }; // An old figure would pass for the one now.
        this.count(null);
      }
      this.wifiBusy = false;
      cx.notify();
    });
  }

  /** The latencies to the router and the internet, with three pings to each, which send a few hundred bytes. It has a busy flag of its own, so that a slow ping holds no read of the link. */
  readLatency(cx) {
    if (this.latencyBusy) return;
    this.latencyBusy = true;
    cx.spawn(async (cx) => {
      try {
        const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/wifi.ts`, "--latency"]);
        if (code !== 0) throw new Error(whyFailed(code, stderr));
        const said = JSON.parse(stdout);
        this.latency = said;
        if (Number.isFinite(said?.internet?.ms)) this.history = [...this.history, said.internet.ms].slice(-KEPT_MS);
        if (Number.isFinite(said?.router?.ms)) this.routerHistory = [...this.routerHistory, said.router.ms].slice(-KEPT_MS);
      } catch (error) {
        this.latency = { problem: error.message }; // An old figure would pass for the one now.
      }
      this.latencyBusy = false;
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
        if (!("problem" in said)) this.measured = { down: said.down, up: said.up };
      } catch (error) {
        this.speed = { problem: error.message }; // The earlier figures aren't what it gives now.
      }
      this.speedBusy = false;
      cx.notify();
    });
  }
}

/**
 * The measured test's line: what it gave, with the idle latency and the latency under load where it gave them, and how long ago,
 * or that it runs, or why it gave nothing, or, before any, `idle`, which says that a click runs one.
 */
export function speedText(speed, busy, now = Date.now(), idle = "Click to test speed") {
  if (busy) return { text: "Testing…", problem: false };
  if (speed === null) return { text: idle, problem: false };
  if ("problem" in speed) return { text: speed.problem, problem: true };
  const seconds = (now - speed.at) / 1000;
  const parts = [
    `↓${Math.round(speed.down)} ↑${Math.round(speed.up)} Mbps`,
    ...(speed.idle == null ? [] : [`${Math.round(speed.idle)} ms idle`]),
    ...(speed.loaded == null ? [] : [`${Math.round(speed.loaded)} ms loaded`]),
    seconds < 60 ? "just now" : `${age(speed.at, now)} ago`,
  ];
  return { text: parts.join(" · "), problem: false };
}

/** A rate in Mbps as the traffic in use is written: with one decimal under 10, and whole from 10 up. */
const mbps = (rate) => (rate < 10 ? rate.toFixed(1) : String(Math.round(rate)));

/** The share of the last measured upload at which the upload in use takes the warning colour. */
export const NEAR_UPLOAD = 0.8;

/** The traffic in use as it is drawn: the download and the upload, and whether the upload is near the last successful test's, or null when there is no traffic to show now. */
export function trafficText(traffic, measured) {
  if (traffic == null) return null;
  return { down: `↓${mbps(traffic.down)}`, up: `↑${mbps(traffic.up)}`, high: measured != null && traffic.up >= NEAR_UPLOAD * measured.up };
}

/** The middle of these figures, or the mean of the middle two of an even count. */
function median(figures) {
  const sorted = [...figures].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * The latency's figure and its level: `normal`, `warning` when it is far above its usual, which is the median
 * of `history`, the last answered latencies with the one now among them, or `critical` when packets were lost,
 * no ping came back or the read failed. It is high only once 3 answered reads are in, and when it is at least
 * twice the usual and 20 ms above it. Loss is written beside the figure, so that it isn't colour alone.
 */
export function latencyText(latency, history) {
  if (latency === null) return { text: "–", level: "normal" };
  if ("problem" in latency) return { text: latency.problem, level: "critical" };
  if (latency.ms === null) return { text: "no answer", level: "critical" };
  const ms = `${Math.round(latency.ms)} ms`;
  if (latency.lost > 0) return { text: `${ms} · ${Math.round(latency.lost)}% lost`, level: "critical" };
  const usual = history.length >= LEAST_MS ? median(history) : null;
  const high = usual !== null && latency.ms >= 2 * usual && latency.ms >= usual + 20;
  return { text: ms, level: high ? "warning" : "normal" };
}

/**
 * The latencies to the router and to the internet, each a figure and its level as `latencyText` gives it, on its own
 * history, and the two together as `text`, such as "Router 3 ms · Internet 18 ms". With no gateway, the router says
 * "no gateway", at `critical`. When the read failed, `router` is null, and `internet` and `text` say why.
 */
export function pingsText(latency, history, routerHistory) {
  if (latency !== null && "problem" in latency) {
    const internet = latencyText(latency, history);
    return { router: null, internet, text: internet.text };
  }
  const router = latency === null ? latencyText(null, []) : latency.router == null ? { text: "no gateway", level: "critical" } : latencyText(latency.router, routerHistory);
  const internet = latencyText(latency === null ? null : latency.internet, history);
  return { router, internet, text: `Router ${router.text} · Internet ${internet.text}` };
}

/** Whether wifi.ts said of a link in use, with its rate: the Wi-Fi's or the Ethernet's. */
export const linkedOf = (wifi) => wifi !== null && ("rate" in wifi || "ethernet" in wifi);

/** What is said of the link in use: its name, the rate, signal and noise, each a dash when there is none now, and what stands in place of them. Ethernet has no signal, and the noise is empty when macOS didn't give it. */
export function wifiText(wifi) {
  if (wifi !== null && "ethernet" in wifi) return { name: "Ethernet", rate: `${Math.round(wifi.ethernet)} Mbps`, signal: "", noise: "", note: "Wired link with the router", problem: false };
  if (wifi !== null && "rate" in wifi) {
    const noise = Number.isFinite(wifi.noise) ? `${Math.round(wifi.noise)} dBm` : "";
    return { name: "Wi-Fi", rate: `${Math.round(wifi.rate)} Mbps`, signal: `${Math.round(wifi.signal)} dBm`, noise, note: "Link with the router", problem: false };
  }
  const note = wifi === null ? "Reading" : "off" in wifi ? "Wi-Fi is off" : "none" in wifi ? "No Wi-Fi interface" : wifi.problem;
  return { name: "Wi-Fi", rate: "–", signal: "–", noise: "", note, problem: wifi !== null && "problem" in wifi };
}

/** The signal with the noise beside it, such as "-52 dBm · noise -94 dBm", or the signal alone when there is no noise. */
export const signalNoise = ({ signal, noise }) => (noise === "" ? signal : `${signal} · noise ${noise}`);

/**
 * The widget's tooltip, in sentences: the latencies to the router and the internet, then on Wi-Fi the signal and the
 * noise with true minus signs, and then, when `line` is given, the measured test's whole line. With no link, it is the note.
 */
export function wifiTip(wifi, pings, line = null) {
  const said = wifiText(wifi);
  if (!linkedOf(wifi)) return said.note;
  return [pings.text, ...(said.signal === "" ? [] : [signalNoise(said).replaceAll("-", "−")]), ...(line === null ? [] : [line.text])].join(". ");
}
