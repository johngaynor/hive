// This Mac's Wi-Fi as wifi.ts reads it, and the measured test that only a click
// runs, for each part that shows them: Work's Wi-Fi cell and the bottom bar's
// Wi-Fi widget. Each holds a WifiReads of its own, and says when to read, so that
// each reads only while it shows. A read runs wifi.ts, which asks route, ifconfig
// and system_profiler, and sends nothing over the network. When the default
// route goes over Ethernet, wifi.ts says so, and that link is shown in place of
// the Wi-Fi. A measured test runs wifi.ts with networkQuality, which uses data.
import { appHome, checking, exec } from "herdr";
import { age } from "./cells.js";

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

  /** Forgets the last read while there are none, so that no old figure passes for the one now when reads start again. */
  clear() {
    this.wifi = null;
  }

  /** This Mac's Wi-Fi, with system_profiler alone, which costs no data. */
  read(cx) {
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

/** Whether wifi.ts said of a link in use, with its rate: the Wi-Fi's or the Ethernet's. */
export const linkedOf = (wifi) => wifi !== null && ("rate" in wifi || "ethernet" in wifi);

/** What is said of the link in use: its name, the rate and signal, each a dash when there is none now, and what stands in place of them. Ethernet has no signal. */
export function wifiText(wifi) {
  if (wifi !== null && "ethernet" in wifi) return { name: "Ethernet", rate: `${Math.round(wifi.ethernet)} Mbps`, signal: "", note: "Wired link with the router", problem: false };
  if (wifi !== null && "rate" in wifi) return { name: "Wi-Fi", rate: `${Math.round(wifi.rate)} Mbps`, signal: `${Math.round(wifi.signal)} dBm`, note: "Link with the router", problem: false };
  const note = wifi === null ? "Reading" : "off" in wifi ? "Wi-Fi is off" : "none" in wifi ? "No Wi-Fi interface" : wifi.problem;
  return { name: "Wi-Fi", rate: "–", signal: "–", note, problem: wifi !== null && "problem" in wifi };
}
