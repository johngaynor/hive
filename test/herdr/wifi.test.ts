import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { COMMAND, IFCONFIG, NETSTAT, PING_COMMAND, ROUTE_COMMAND, TEST_COMMAND, ethernetOf, gatewayOf, netstatOf, pingOf, routeOf, routerPing, speedOf, wifiOf } from "../../herdr/mods/hive/wifi.ts";
import type { Latency, Speed, Wifi } from "../../herdr/mods/hive/wifi.ts";

/** What system_profiler prints for these interfaces. */
const profiler = (...interfaces: object[]) => JSON.stringify({ SPAirPortDataType: [{ spairport_airport_interfaces: interfaces }] });
const AWDL = { _name: "awdl0" };
const connected = (network: object) => ({ _name: "en0", spairport_status_information: "spairport_status_connected", spairport_current_network_information: network });

// Each row is what system_profiler prints, and what that is, or the error it is.
const FORMS: [what: string, json: string, wifi: Wifi | RegExp][] = [
  ["connected", profiler(connected({ spairport_network_rate: 866, spairport_signal_noise: "-52 dBm / -94 dBm" }), AWDL), { rate: 866, signal: -52, noise: -94 }],
  ["connected, after another interface with no status", profiler(AWDL, connected({ spairport_network_rate: "144", spairport_signal_noise: "-71 dBm / -90 dBm" })), { rate: 144, signal: -71, noise: -90 }],
  ["connected with the signal alone", profiler(connected({ spairport_network_rate: 866, spairport_signal_noise: "-52 dBm" })), { rate: 866, signal: -52 }],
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

// Each row is what `route -n get default` prints, and the interface and the gateway it names.
const ROUTES: [what: string, stdout: string, name: string | null, gateway: string | null][] = [
  ["an interface", "   route to: default\ndestination: default\n       mask: default\n    gateway: 192.168.1.1\n  interface: en12\n      flags: <UP,GATEWAY,DONE,STATIC,PRCLONING,GLOBAL>\n", "en12", "192.168.1.1"],
  ["an interface and no gateway line", "   route to: default\ndestination: default\n       mask: default\n  interface: utun4\n      flags: <UP,DONE,STATIC,PRCLONING,GLOBAL>\n", "utun4", null],
  ["no interface line", "   route to: default\ndestination: default\n", null, null],
];
for (const [what, stdout, name, gateway] of ROUTES) {
  test(`the default route's interface and gateway as route says them, with ${what}`, () => {
    assert.deepEqual([routeOf(stdout), gatewayOf(stdout)], [name, gateway]);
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

const NETSTAT_HEAD = "Name       Mtu   Network       Address            Ipkts Ierrs     Ibytes    Opkts Oerrs     Obytes  Coll";
// Each row is what `netstat -I <interface> -b` prints, and the interface's byte counters, or null when it has none.
const COUNTERS: [what: string, stdout: string, bytes: { in: number; out: number } | null][] = [
  ["a row for each address, the link's first", [
    NETSTAT_HEAD,
    "en12       1500  <Link#13>   aa:bb:cc:dd:ee:ff 43750126     0 26453328415 27108801     0 9803489460     0",
    "en12       1500  192.168.1     examplehost.    43750126     - 26453328415 27108801     - 9803489460     -",
    "en12       1500  examplehost fe80:d::18c4:38e0 43750126     - 26453328415 27108801     - 9803489460     -",
    "en12       1500  2001-db8-1   2001:db8:14f0:b6 43750126     - 26453328415 27108801     - 9803489460     -",
    "",
  ].join("\n"), { in: 26453328415, out: 9803489460 }],
  ["a utun's link, with no address", [
    NETSTAT_HEAD,
    "utun4      1380  <Link#20>                       1234     0     567890     910     0     111213     0",
    "utun4      1380  10.0.0.2      10.0.0.2          1234     -     567890     910     -     111213     -",
    "",
  ].join("\n"), { in: 567890, out: 111213 }],
  ["the header alone", `${NETSTAT_HEAD}\n`, null],
  ["nothing", "", null],
];
for (const [what, stdout, bytes] of COUNTERS) {
  test(`an interface's byte counters as netstat says them, with ${what}`, () => {
    assert.deepEqual(netstatOf(stdout), bytes);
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

/** What `ping -c 3 1.1.1.1` prints, with these replies, after this many were sent, and its summary, or none. */
const ping = (replies: number[], summary: string | null, sent = 3) => [
  "PING 1.1.1.1 (1.1.1.1): 56 data bytes",
  ...replies.map((ms, i) => `64 bytes from 1.1.1.1: icmp_seq=${i} ttl=51 time=${ms} ms`),
  "",
  "--- 1.1.1.1 ping statistics ---",
  `${sent} packets transmitted, ${replies.length} packets received, ${(((sent - replies.length) / sent) * 100).toFixed(1)}% packet loss`,
  ...(summary === null ? [] : [summary]),
  "",
].join("\n");
// Each row is what ping prints, on stdout and stderr together, and the latency that is.
const PINGS: [what: string, output: string, latency: Latency][] = [
  ["every reply", ping([21.022, 17.229, 17.591], "round-trip min/avg/max/stddev = 17.229/18.614/21.022/1.709 ms"), { ms: 18.614, lost: 0 }],
  ["1 reply of 3", ping([42.5], "round-trip min/avg/max/stddev = 42.500/42.500/42.500/0.000 ms"), { ms: 42.5, lost: 66.7 }],
  ["no reply, which ends with 2", ping([], null), { ms: null, lost: 100 }],
  ["no route", `PING 1.1.1.1 (1.1.1.1): 56 data bytes\n\nping: sendto: No route to host\nRequest timeout for icmp_seq 0\n`, { ms: null, lost: 100 }],
  ["nothing", "", { ms: null, lost: 100 }],
  // What the router answered on the Ethernet Mac, as ping printed it.
  [
    "the router's every reply",
    "PING 192.168.1.1 (192.168.1.1): 56 data bytes\n64 bytes from 192.168.1.1: icmp_seq=0 ttl=64 time=2.837 ms\n64 bytes from 192.168.1.1: icmp_seq=1 ttl=64 time=2.815 ms\n64 bytes from 192.168.1.1: icmp_seq=2 ttl=64 time=2.644 ms\n\n--- 192.168.1.1 ping statistics ---\n3 packets transmitted, 3 packets received, 0.0% packet loss\nround-trip min/avg/max/stddev = 2.644/2.765/2.837/0.086 ms\n",
    { ms: 2.765, lost: 0 },
  ],
];
for (const [what, output, latency] of PINGS) {
  test(`the latency to the internet or the router as ping says it, with ${what}`, () => {
    assert.deepEqual(pingOf(output), latency);
  });
}

test("the read runs only route, ifconfig, netstat and system_profiler, which send nothing over the network; ping runs only with --latency and networkQuality only with --test, which wifi-reads.js asks for each in one place, for Work's cell and the bar alike", () => {
  assert.deepEqual(ROUTE_COMMAND, ["/sbin/route", ["-n", "get", "default"]]);
  assert.equal(IFCONFIG, "/sbin/ifconfig");
  assert.equal(NETSTAT, "/usr/sbin/netstat");
  assert.deepEqual(COMMAND, ["/usr/sbin/system_profiler", ["SPAirPortDataType", "-json"]]);
  const wifi = readFileSync(path.join(import.meta.dirname, "../../herdr/mods/hive/wifi.ts"), "utf8");
  assert.deepEqual([...wifi.matchAll(/await run\((\w+)/g)].map(([, file]) => file), ["route", "IFCONFIG", "NETSTAT", "route", "file", "file", "file"], "the read's four, the latency's route and its pings, and the test's one");
  assert.deepEqual(PING_COMMAND, ["/sbin/ping", ["-c", "3", "-t", "4", "1.1.1.1"]]);
  assert.deepEqual(routerPing("192.168.1.1"), ["/sbin/ping", ["-c", "3", "-t", "4", "192.168.1.1"]]);
  assert.deepEqual(TEST_COMMAND, ["/usr/bin/networkQuality", ["-c"]]);
  const source = (name: string) => readFileSync(path.join(import.meta.dirname, `../../herdr/mods/hive/${name}`), "utf8");
  for (const flag of ["--test", "--latency"]) assert.equal(source("wifi-reads.js").match(new RegExp(flag, "g"))?.length, 1, flag);
  for (const name of ["wifi-reads.js", "work.js", "bar.js"]) {
    assert.doesNotMatch(source(name), /\/usr\/bin\/networkQuality|"networkQuality"/, `${name} runs it only through wifi.ts`);
    assert.doesNotMatch(source(name), /\/sbin\/ping|"ping"|1\.1\.1\.1/, `${name} pings only through wifi.ts`);
  }
  for (const name of ["work.js", "bar.js"]) assert.doesNotMatch(source(name), /--test|--latency/, `${name} asks for a test or a ping only through wifi-reads.js`);
});

test("this Mac tells how its Wi-Fi stands, as JSON, on a Mac", { skip: process.platform !== "darwin" && "it reads macOS's own tools" }, () => {
  const script = path.join(import.meta.dirname, "../../herdr/mods/hive/wifi.ts");
  const said = execFileSync(process.execPath, [script], { encoding: "utf8" });
  const { bytes, ...read } = JSON.parse(said);
  if (bytes !== undefined) {
    assert.equal(typeof bytes.interface, "string", said);
    for (const count of [bytes.in, bytes.out]) assert.ok(Number.isInteger(count) && count >= 0, said);
  }
  const keys = Object.keys(read).sort().join(",");
  assert.ok(["rate,signal", "noise,rate,signal", "ethernet", "off", "none", "problem"].includes(keys), said);
  if ("ethernet" in read) assert.ok(read.ethernet > 0, said);
  if ("rate" in read) assert.ok(read.rate > 0 && read.signal < 0 && read.signal > -120, said);
  if ("noise" in read) assert.ok(read.noise < 0 && read.noise > -120, said);
  if ("off" in read) assert.equal(read.off, true);
  if ("none" in read) assert.equal(read.none, true);
  if ("problem" in read) assert.equal(typeof read.problem, "string");
});
