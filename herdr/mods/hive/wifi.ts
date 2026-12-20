// How this Mac's link stands, for the Wi-Fi cell of the Work sidebar and the
// bottom bar's widget. When the default route goes over an interface with an
// active wired link, that is Ethernet, with the rate of its link in Mbps.
// Otherwise it is the Wi-Fi: the rate of its link with the router, in Mbps, and
// the signal and the noise, in dBm. With either, it gives the byte counters in and out of the
// interface that the default route goes over, as netstat prints them, from which
// wifi-reads.js works out the traffic in use. It reads only what route,
// ifconfig, netstat and system_profiler say of the interfaces, which sends
// nothing over the network, so a read costs no data, also on a tethered
// connection. Run as a script, it prints that as JSON.
// An error ends it with one line that says why.
//
// Run with --latency, it pings the router, the gateway that route names, and
// 1.1.1.1 three times each, at once, and prints for each the average round-trip
// in ms and the share of packets lost, or that no ping came back, with the
// router null when there is no gateway. That sends a few hundred bytes over
// the network each time, and is the one read that sends anything:
// wifi-reads.js asks for it every 5 seconds while the widget or the cell shows.
//
// Run with --test, and only then, it runs one measured test of download and
// upload with macOS's networkQuality, which does use data, and prints what it
// measured. Only a click on the Wi-Fi cell asks for that.

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/** The bytes that have gone in and out of an interface since it came up. */
export type Counters = { in: number; out: number };
/** The Wi-Fi's link and signal, with the noise when macOS gives it, or the rate of the Ethernet in use, or Wi-Fi that is off, or no Wi-Fi interface, or why it can't be read. */
export type Link = { rate: number; signal: number; noise?: number } | { ethernet: number } | { off: true } | { none: true } | { problem: string };
/** The link, with the counters of the interface that the default route goes over, when there is one and netstat read it. */
export type Wifi = Link & { bytes?: Counters & { interface: string } };

/** The command that names the interface of the default route, which the read runs first. */
export const ROUTE_COMMAND: [file: string, args: string[]] = ["/sbin/route", ["-n", "get", "default"]];
/** What the read runs next, with that interface's name, to see whether it has an active wired link. */
export const IFCONFIG = "/sbin/ifconfig";
/** What the read runs with `-I <interface> -b` to read that interface's byte counters. */
export const NETSTAT = "/usr/sbin/netstat";
/** The command that reads the Wi-Fi, which the read runs when there is no Ethernet in use. */
export const COMMAND: [file: string, args: string[]] = ["/usr/sbin/system_profiler", ["SPAirPortDataType", "-json"]];

/** The interface that `route -n get default` names, or null when it names none. */
export function routeOf(stdout: string): string | null {
  return /^\s*interface:\s*(\S+)\s*$/m.exec(stdout)?.[1] ?? null;
}

/** The router, the `gateway:` that `route -n get default` names, or null when it names none. */
export function gatewayOf(stdout: string): string | null {
  return /^\s*gateway:\s*(\S+)\s*$/m.exec(stdout)?.[1] ?? null;
}

/** The rate in Mbps of the wired link that `ifconfig <interface>` describes, such as 2500 for `media: autoselect (2500Base-T <full-duplex>)`, or null when it isn't active or has no wired rate, as Wi-Fi's `media: autoselect` and a VPN's utun have none. */
export function ethernetOf(stdout: string): number | null {
  if (!/^\s*status:\s*active\s*$/m.test(stdout)) return null;
  const media = /^\s*media:.*\((\d+)(G?)base/im.exec(stdout);
  if (media === null) return null;
  return Number(media[1]) * (media[2] === "" ? 1 : 1000);
}

/**
 * The byte counters that `netstat -I <interface> -b` prints in the interface's
 * `<Link#…>` row, or null when it has none. Its other rows are its addresses.
 * The fields are counted from the row's end, since a utun has no address and an
 * address can run into the next column: Obytes is the second from last, and
 * Ibytes the fifth.
 */
export function netstatOf(stdout: string): Counters | null {
  const row = stdout.split("\n").map((line) => line.trim().split(/\s+/)).find((fields) => fields[2]?.startsWith("<Link#"));
  if (row === undefined) return null;
  const [ins, outs] = [row.at(-5), row.at(-2)];
  if (!/^\d+$/.test(ins ?? "") || !/^\d+$/.test(outs ?? "")) return null;
  return { in: Number(ins), out: Number(outs) };
}

interface Interface {
  spairport_status_information?: string;
  spairport_current_network_information?: { spairport_network_rate?: unknown; spairport_signal_noise?: unknown };
}

/** Reads what `system_profiler SPAirPortDataType -json` prints. It throws when that can't be read. */
export function wifiOf(json: string): Link {
  let said: { SPAirPortDataType?: { spairport_airport_interfaces?: Interface[] }[] };
  try {
    said = JSON.parse(json);
  } catch {
    throw new Error("macOS didn't say how its Wi-Fi stands");
  }
  // Other interfaces, such as awdl0, are listed too, with no status.
  const wifi = (said?.SPAirPortDataType?.[0]?.spairport_airport_interfaces ?? []).find((each) => typeof each?.spairport_status_information === "string");
  if (wifi === undefined) return { none: true };
  const status = wifi.spairport_status_information!;
  if (status === "spairport_status_off") return { off: true };
  if (status === "spairport_status_disconnected" || status === "spairport_status_disassociated") return { problem: "Wi-Fi is on, but joined to no network" };
  if (status !== "spairport_status_connected") return { problem: `macOS said that Wi-Fi is ${status.replace(/^spairport_status_/, "").replaceAll("_", " ")}` };
  const network = wifi.spairport_current_network_information ?? {};
  const rate = Number(network.spairport_network_rate);
  if (network.spairport_network_rate === undefined || !Number.isFinite(rate)) throw new Error("macOS didn't say the Wi-Fi link's rate");
  // Such as "-52 dBm / -94 dBm": the signal, and then the noise.
  const [signal, noise] = [...String(network.spairport_signal_noise ?? "").matchAll(/(-?\d+)\s*dBm/g)].map(([, dbm]) => Number(dbm));
  if (signal === undefined) throw new Error("macOS didn't say the Wi-Fi signal");
  return { rate, signal, ...(noise === undefined ? {} : { noise }) };
}

/** The interface that the default route goes over, or null when there is none, with the rate of its wired link, or null when it has no active one. */
async function readRoute(): Promise<{ name: string | null; ethernet: number | null }> {
  let name: string | null = null;
  try {
    const [route, routeArgs] = ROUTE_COMMAND;
    name = routeOf((await run(route, routeArgs)).stdout);
    if (name === null) return { name, ethernet: null };
    return { name, ethernet: ethernetOf((await run(IFCONFIG, [name])).stdout) };
  } catch {
    return { name, ethernet: null }; // No default route, or an interface that can't be read: the Wi-Fi is what there is to show.
  }
}

/** The byte counters of the interface `name`, or null when netstat can't say them, which never fails the read. */
async function readCounters(name: string): Promise<Counters | null> {
  try {
    return netstatOf((await run(NETSTAT, ["-I", name, "-b"])).stdout);
  } catch {
    return null;
  }
}

/** The average round-trip to a host in ms, with the share of packets lost in %, or that no ping came back, with all of them lost. */
export type Latency = { ms: number; lost: number } | { ms: null; lost: 100 };
/** The latency to the router, or null when the default route names no gateway, and to the internet. */
export type Latencies = { router: Latency | null; internet: Latency };

/** The command that pings `host`, which sends a few hundred bytes: 3 pings, and no more than 4 seconds. */
export const routerPing = (host: string): [file: string, args: string[]] => ["/sbin/ping", ["-c", "3", "-t", "4", host]];
/** The command that the latency's read runs for the internet. */
export const PING_COMMAND: [file: string, args: string[]] = routerPing("1.1.1.1");
/** How long the latency's read may take, beyond the 4 seconds that ping gives itself. */
const PING_MS = 10_000;

/** Reads what ping prints, on stdout and stderr together. With no `round-trip` line, as with no reply or no route, no ping came back. */
export function pingOf(output: string): Latency {
  const average = /^round-trip [^=]*=\s*[\d.]+\/([\d.]+)\//m.exec(output)?.[1];
  if (average === undefined) return { ms: null, lost: 100 };
  const lost = /([\d.]+)% packet loss/.exec(output)?.[1];
  return { ms: Number(average), lost: lost === undefined ? 0 : Number(lost) };
}

/** The router that the default route goes through, or null when there is none or route can't say. */
async function readGateway(): Promise<string | null> {
  try {
    const [route, routeArgs] = ROUTE_COMMAND;
    return gatewayOf((await run(route, routeArgs)).stdout);
  } catch {
    return null;
  }
}

/** Pings the router and the internet at once, which sends a few hundred bytes to each. With no gateway, the router is null. It throws an Error only when a ping can't run or takes too long. */
export async function readLatency(): Promise<Latencies> {
  const gateway = await readGateway();
  const [router, internet] = await Promise.all([gateway === null ? null : ping(routerPing(gateway)), ping(PING_COMMAND)]);
  return { router, internet };
}

/** Runs one ping command. ping's own ends, with no reply or no route, are no answer. It throws an Error only when ping can't run or takes too long. */
async function ping([file, args]: [file: string, args: string[]]): Promise<Latency> {
  try {
    const { stdout, stderr } = await run(file, args, { timeout: PING_MS });
    return pingOf(`${stdout}\n${stderr}`);
  } catch (error: any) {
    if (error?.killed) throw new Error(`ping gave no answer in ${PING_MS / 1000} seconds`);
    if (typeof error?.code === "number") return pingOf(`${error.stdout ?? ""}\n${error.stderr ?? ""}`); // ping ran, and ended with 2 or another code of its own.
    throw error;
  }
}

/** Reads the link in use: the Ethernet, when the default route goes over one, or else this Mac's Wi-Fi, with the byte counters of the route's interface. */
export async function readWifi(): Promise<Wifi> {
  const { name, ethernet } = await readRoute();
  const counters = name === null ? null : await readCounters(name);
  const bytes = counters === null ? {} : { bytes: { interface: name!, ...counters } };
  if (ethernet !== null) return { ethernet, ...bytes };
  const [file, args] = COMMAND;
  return { ...wifiOf((await run(file, args)).stdout), ...bytes };
}

/** What a measured test gave, download and upload in Mbps, with the idle latency and the latency under load in ms when it gave them, or why it gave nothing. */
export type Speed = { down: number; up: number; idle?: number; loaded?: number } | { problem: string };

/** The one command that a measured test runs, which uses data. */
export const TEST_COMMAND: [file: string, args: string[]] = ["/usr/bin/networkQuality", ["-c"]];
/** How long a measured test may take. */
const TEST_MS = 90_000;

/** A figure that is a number above nothing, or else null. */
const figure = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null);

/**
 * Reads what `networkQuality -c` prints, where `dl_throughput` and `ul_throughput` are in bits per second, `base_rtt` is the idle
 * latency in ms, and `responsiveness` is the latency under load in round trips per minute. A test without either latency still
 * gives its download and upload.
 */
export function speedOf(json: string): Speed {
  let said: { dl_throughput?: unknown; ul_throughput?: unknown; base_rtt?: unknown; responsiveness?: unknown };
  try {
    said = JSON.parse(json);
  } catch {
    return { problem: "networkQuality didn't say how the test went" };
  }
  const [down, up] = [said?.dl_throughput, said?.ul_throughput].map((bits) => {
    const per = figure(bits);
    return per === null ? null : per / 1e6;
  });
  if (down == null || up == null) return { problem: "networkQuality gave no figures" };
  const idle = figure(said.base_rtt);
  const rpm = figure(said.responsiveness);
  return { down, up, ...(idle === null ? {} : { idle }), ...(rpm === null ? {} : { loaded: 60_000 / rpm }) };
}

/** Runs one measured test, which uses data. It throws an Error that says why when networkQuality can't run, fails or takes too long. */
export async function testSpeed(): Promise<Speed> {
  const [file, args] = TEST_COMMAND;
  try {
    return speedOf((await run(file, args, { timeout: TEST_MS })).stdout);
  } catch (error: any) {
    if (error?.killed) throw new Error(`networkQuality gave no answer in ${TEST_MS / 1000} seconds`);
    throw error;
  }
}

if (import.meta.main) {
  try {
    const read = process.argv.includes("--test") ? testSpeed : process.argv.includes("--latency") ? readLatency : readWifi;
    console.log(JSON.stringify(await read()));
  } catch (error) {
    // One line, which work.js shows as why.
    console.error(`Error: ${(error instanceof Error ? error.message : String(error)).split("\n")[0]}`);
    process.exitCode = 1;
  }
}
