import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { COMMAND, IFCONFIG, ROUTE_COMMAND, TEST_COMMAND, ethernetOf, routeOf, speedOf, wifiOf } from "../../herdr/mods/hive/wifi.ts";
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

// Each row is what `route -n get default` prints, and the interface it names.
const ROUTES: [what: string, stdout: string, name: string | null][] = [
  ["an interface", "   route to: default\ndestination: default\n       mask: default\n    gateway: 192.168.1.1\n  interface: en12\n      flags: <UP,GATEWAY,DONE,STATIC,PRCLONING,GLOBAL>\n", "en12"],
  ["no interface line", "   route to: default\ndestination: default\n", null],
];
for (const [what, stdout, name] of ROUTES) {
  test(`the default route's interface as route says it, with ${what}`, () => {
    assert.equal(routeOf(stdout), name);
  });
}

/** What `ifconfig` prints for an interface with this media and status. */
const ifconfig = (media: string | null, status: string) => [
  "en12: flags=8863<UP,BROADCAST,SMART,RUNNING,SIMPLEX,MULTICAST> mtu 1500",
  "\tether 00:11:22:33:44:55",
  "\tinet 192.168.1.20 netmask 0xffffff00 broadcast 192.168.1.255",
  ...(media === null ? [] : [`\tmedia: ${media}`]),
  `\tstatus: ${status}`,
  "",
].join("\n");
// Each row is what ifconfig prints, and the rate of the wired link in Mbps, or null when there is no active one.
const LINKS: [what: string, stdout: string, mbps: number | null][] = [
  ["2500Base-T", ifconfig("autoselect (2500Base-T <full-duplex>)", "active"), 2500],
  ["1000baseT", ifconfig("autoselect (1000baseT <full-duplex,flow-control>)", "active"), 1000],
  ["100baseTX", ifconfig("autoselect (100baseTX <full-duplex>)", "active"), 100],
  ["10GBase-T", ifconfig("autoselect (10GBase-T <full-duplex>)", "active"), 10000],
  ["Wi-Fi's media, with no rate", ifconfig("autoselect", "active"), null],
  ["an inactive 2500Base-T", ifconfig("autoselect (2500Base-T <full-duplex>)", "inactive"), null],
  ["a utun, with no media line", "utun4: flags=8051<UP,POINTOPOINT,RUNNING,MULTICAST> mtu 1380\n\tinet 10.0.0.2 --> 10.0.0.2 netmask 0xffffffff\n", null],
];
for (const [what, stdout, mbps] of LINKS) {
  test(`a wired link as ifconfig says it, ${what}`, () => {
    assert.equal(ethernetOf(stdout), mbps);
  });
}

// Each row is what `networkQuality -c` prints, and what the test gave.
const TESTS: [what: string, json: string, speed: Speed][] = [
  ["a good result", JSON.stringify({ dl_throughput: 212_400_000, ul_throughput: 48_100_000, responsiveness: 1200 }), { down: 212.4, up: 48.1, loaded: 50 }],
  // What macOS 27.2.1 printed, cut to the fields that matter, with its own spacing.
  [
    "as macOS prints it, with the idle latency and the responsiveness in RPM",
    '{\n  "base_rtt" : 33.171375274658203,\n  "cli_options" : [\n    "-c"\n  ],\n  "dl_throughput" : 975656256,\n  "interface_name" : "en12",\n  "responsiveness" : 579.489501953125,\n  "test_endpoint" : "uschi5-edge-fx-018.aaplimg.com",\n  "ul_throughput" : 31362428\n}\n',
    { down: 975.656256, up: 31.362428, idle: 33.171375274658203, loaded: 60000 / 579.489501953125 },
  ],
  ["with no idle latency", JSON.stringify({ dl_throughput: 212_400_000, ul_throughput: 48_100_000, responsiveness: 600 }), { down: 212.4, up: 48.1, loaded: 100 }],
  ["with a responsiveness of nothing", JSON.stringify({ base_rtt: 18.4, dl_throughput: 212_400_000, ul_throughput: 48_100_000, responsiveness: 0 }), { down: 212.4, up: 48.1, idle: 18.4 }],
  ["with latencies that aren't numbers", JSON.stringify({ base_rtt: "18", dl_throughput: 212_400_000, ul_throughput: 48_100_000, responsiveness: null }), { down: 212.4, up: 48.1 }],
  ["with no figures", JSON.stringify({ responsiveness: 1200 }), { problem: "networkQuality gave no figures" }],
  ["with figures of nothing", JSON.stringify({ dl_throughput: 0, ul_throughput: 48_100_000 }), { problem: "networkQuality gave no figures" }],
  ["garbled", "{ not json", { problem: "networkQuality didn't say how the test went" }],
];
for (const [what, json, speed] of TESTS) {
  test(`a measured test as networkQuality says it, ${what}`, () => {
    assert.deepEqual(speedOf(json), speed);
  });
}

test("the read runs only route, ifconfig and system_profiler, which send nothing over the network; networkQuality runs only with --test, which wifi-reads.js asks for in one place, for Work's cell and the bar alike", () => {
  assert.deepEqual(ROUTE_COMMAND, ["/sbin/route", ["-n", "get", "default"]]);
  assert.equal(IFCONFIG, "/sbin/ifconfig");
  assert.deepEqual(COMMAND, ["/usr/sbin/system_profiler", ["SPAirPortDataType", "-json"]]);
  const wifi = readFileSync(path.join(import.meta.dirname, "../../herdr/mods/hive/wifi.ts"), "utf8");
  assert.deepEqual([...wifi.matchAll(/await run\((\w+)/g)].map(([, file]) => file), ["route", "IFCONFIG", "file", "file"], "the read's three, and the test's one");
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
  assert.ok(["rate,signal", "ethernet", "off", "none", "problem"].includes(keys), said);
  if ("ethernet" in read) assert.ok(read.ethernet > 0, said);
  if ("rate" in read) assert.ok(read.rate > 0 && read.signal < 0 && read.signal > -120, said);
  if ("off" in read) assert.equal(read.off, true);
  if ("none" in read) assert.equal(read.none, true);
  if ("problem" in read) assert.equal(typeof read.problem, "string");
});
