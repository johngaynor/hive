import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { COMMAND, TEST_COMMAND, speedOf, wifiOf } from "../../herdr/mods/hive/wifi.ts";
import type { Speed, Wifi } from "../../herdr/mods/hive/wifi.ts";

/** What system_profiler prints for these interfaces. */
const profiler = (...interfaces: object[]) => JSON.stringify({ SPAirPortDataType: [{ spairport_airport_interfaces: interfaces }] });
const AWDL = { _name: "awdl0" };
const connected = (network: object) => ({ _name: "en0", spairport_status_information: "spairport_status_connected", spairport_current_network_information: network });

// Each row is what system_profiler prints, and what that is, or the error it is.
const FORMS: [what: string, json: string, wifi: Wifi | RegExp][] = [
  ["connected", profiler(connected({ spairport_network_rate: 866, spairport_signal_noise: "-52 dBm / -94 dBm" }), AWDL), { rate: 866, signal: -52 }],
  ["connected, after another interface with no status", profiler(AWDL, connected({ spairport_network_rate: "144", spairport_signal_noise: "-71 dBm / -90 dBm" })), { rate: 144, signal: -71 }],
  ["off", profiler({ _name: "en0", spairport_status_information: "spairport_status_off" }), { off: true }],
  ["with no interfaces", profiler(), { none: true }],
  ["with only interfaces that aren't Wi-Fi", profiler(AWDL), { none: true }],
  ["with no list of interfaces", JSON.stringify({ SPAirPortDataType: [{}] }), { none: true }],
  ["on, but joined to no network", profiler({ _name: "en0", spairport_status_information: "spairport_status_disconnected" }), { problem: "Wi-Fi is on, but joined to no network" }],
  ["on, but disassociated from any network", profiler({ _name: "en0", spairport_status_information: "spairport_status_disassociated" }), { problem: "Wi-Fi is on, but joined to no network" }],
  ["connected with no rate", profiler(connected({ spairport_signal_noise: "-52 dBm / -94 dBm" })), /^macOS didn't say the Wi-Fi link's rate$/],
  ["connected with no signal", profiler(connected({ spairport_network_rate: 866 })), /^macOS didn't say the Wi-Fi signal$/],
  ["garbled", "{ not json", /^macOS didn't say how its Wi-Fi stands$/],
];
for (const [what, json, wifi] of FORMS) {
  test(`Wi-Fi as system_profiler says it, ${what}`, () => {
    if (wifi instanceof RegExp) assert.throws(() => wifiOf(json), { message: wifi });
    else assert.deepEqual(wifiOf(json), wifi);
  });
}

// Each row is what `networkQuality -c` prints, and what the test gave.
const TESTS: [what: string, json: string, speed: Speed][] = [
  ["a good result", JSON.stringify({ dl_throughput: 212_400_000, ul_throughput: 48_100_000, responsiveness: 1200 }), { down: 212.4, up: 48.1 }],
  ["with no figures", JSON.stringify({ responsiveness: 1200 }), { problem: "networkQuality gave no figures" }],
  ["with figures of nothing", JSON.stringify({ dl_throughput: 0, ul_throughput: 48_100_000 }), { problem: "networkQuality gave no figures" }],
  ["garbled", "{ not json", { problem: "networkQuality didn't say how the test went" }],
];
for (const [what, json, speed] of TESTS) {
  test(`a measured test as networkQuality says it, ${what}`, () => {
    assert.deepEqual(speedOf(json), speed);
  });
}

test("the read runs only system_profiler, which sends nothing over the network; networkQuality runs only with --test, which wifi-reads.js asks for in one place, for Work's cell and the bar alike", () => {
  assert.deepEqual(COMMAND, ["/usr/sbin/system_profiler", ["SPAirPortDataType", "-json"]]);
  assert.deepEqual(TEST_COMMAND, ["/usr/bin/networkQuality", ["-c"]]);
  const source = (name: string) => readFileSync(path.join(import.meta.dirname, `../../herdr/mods/hive/${name}`), "utf8");
  assert.equal(source("wifi-reads.js").match(/--test/g)?.length, 1);
  for (const name of ["wifi-reads.js", "work.js", "bar.js"]) assert.doesNotMatch(source(name), /\/usr\/bin\/networkQuality|"networkQuality"/, `${name} runs it only through wifi.ts`);
  for (const name of ["work.js", "bar.js"]) assert.doesNotMatch(source(name), /--test/, `${name} asks for a test only through wifi-reads.js`);
});

test("this Mac tells how its Wi-Fi stands, as JSON, on a Mac", { skip: process.platform !== "darwin" && "it reads macOS's own tools" }, () => {
  const script = path.join(import.meta.dirname, "../../herdr/mods/hive/wifi.ts");
  const said = execFileSync(process.execPath, [script], { encoding: "utf8" });
  const read = JSON.parse(said);
  const keys = Object.keys(read).sort().join(",");
  assert.ok(["rate,signal", "off", "none", "problem"].includes(keys), said);
  if ("rate" in read) assert.ok(read.rate > 0 && read.signal < 0 && read.signal > -120, said);
  if ("off" in read) assert.equal(read.off, true);
  if ("none" in read) assert.equal(read.none, true);
  if ("problem" in read) assert.equal(typeof read.problem, "string");
});
