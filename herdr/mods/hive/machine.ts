// Prints what a Mac is and how it stands, as JSON, for the Machines tab and the
// tile This Mac of the layout hive-v3 to draw: its model, chip and cores, and its use of processors, GPU, memory, swap and disk,
// the version of macOS it runs and the update that is ready for it. That is this
// Mac, or the machine that it is given the name of, which it asks over SSH.
//
// Each reading is taken by itself, so that one that can't be leaves the others.
// A reading is `{ value }`, or `{ problem }` with why it couldn't be taken, and
// the panel draws no figure for it. For this Mac, load.ts reads the processors
// and the memory, as it does for the sidebar. For another, read-machine.sh runs
// there and prints what all the tools say. readings.js has the rules for what
// each figure means.

import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { cpus, totalmem, uptime } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { onMachine } from "../../../src/runner/tests.ts";
import { cpu, memory, usedOf } from "./load.ts";
import type { Pressure } from "./reading.ts";

const run = promisify(execFile);

/** A reading, or why it couldn't be taken. */
export type Tried<T> = { value: T } | { problem: string };

/** The GPU's use in percent, and how many cores it has, when macOS says. */
export interface Gpu {
  use: number;
  cores: number | null;
}

/** In bytes. The total is what macOS has set aside for swap at the moment, which grows with the use. */
export interface Swap {
  used: number;
  total: number;
}

/** In bytes: the size of the volume that holds your files, and how much of it is free. */
export interface Disk {
  total: number;
  free: number;
}

/** What the Mac is, each null when it can't be told. */
export interface Facts {
  /** Without the Apple in front, such as M5 Max. */
  chip: string | null;
  cores: number | null;
  /** In bytes. */
  memory: number | null;
  /** How long the Mac has been up, in seconds. */
  up: number | null;
}

/** In bytes. macOS's word for the pressure on it is there only for this Mac. */
export interface Memory {
  used: number;
  total: number;
  pressure?: Pressure;
}

export interface Machine extends Facts {
  /** What the Mac is sold as, such as Mac mini, or null when that can't be told, as for another machine. */
  model: string | null;
  /** In bytes, as the disk itself is sold, or null when that can't be told. */
  diskSize: number | null;
  /** In percent. */
  cpu: Tried<number>;
  gpu: Tried<Gpu>;
  mem: Tried<Memory>;
  swap: Tried<Swap>;
  disk: Tried<Disk>;
  os: Tried<string>;
  /** What is ready to install, such as 27.2.1, or null when nothing is. */
  update: Tried<string | null>;
}

/** What it takes to read a Mac, most as the text that its tool prints. The tests give others. */
export interface Tools {
  facts: () => Promise<Facts>;
  model: () => Promise<string>;
  ioreg: () => Promise<string>;
  profiler: () => Promise<string>;
  swap: () => Promise<string>;
  df: () => Promise<string>;
  diskutil: () => Promise<string>;
  swVers: () => Promise<string>;
  defaults: () => Promise<string>;
  /** In percent. */
  cpu: () => Promise<number>;
  memory: () => Promise<Memory>;
}

const out = (file: string, ...args: string[]) => async () => (await run(file, args)).stdout;

/** A chip's name, without the Apple in front. */
const chipOf = (name: string) => name.replace(/^Apple /, "");

/** Those of this Mac. */
export const TOOLS: Tools = {
  facts: async () => ({ chip: chipOf(cpus()[0]?.model ?? ""), cores: cpus().length, memory: totalmem(), up: uptime() }),
  model: out("/usr/sbin/system_profiler", "SPHardwareDataType"),
  ioreg: out("/usr/sbin/ioreg", "-r", "-d", "1", "-w", "0", "-c", "IOAccelerator"),
  profiler: out("/usr/sbin/system_profiler", "SPDisplaysDataType"),
  swap: out("/usr/sbin/sysctl", "vm.swapusage"),
  df: out("/bin/df", "-k", "/System/Volumes/Data"),
  diskutil: out("/usr/sbin/diskutil", "info", "disk0"),
  swVers: out("/usr/bin/sw_vers", "-productVersion"),
  defaults: out("/usr/bin/defaults", "read", "/Library/Preferences/com.apple.SoftwareUpdate", "RecommendedUpdates"),
  cpu: async () => {
    const { user, sys } = await cpu();
    return user + sys;
  },
  memory: async () => {
    const { used, total, pressure } = await memory();
    return { used, total, pressure };
  },
};

function found(text: string, pattern: RegExp, what: string): string {
  const value = pattern.exec(text)?.[1];
  if (value === undefined) throw new Error(`macOS didn't say ${what}`);
  return value;
}

/** Reads what `ioreg -r -d 1 -w 0 -c IOAccelerator` prints. */
export function gpuOf(ioreg: string): Gpu {
  const cores = /"gpu-core-count"\s*=\s*(\d+)/.exec(ioreg)?.[1];
  return { use: Number(found(ioreg, /"Device Utilization %"\s*=\s*(\d+)/, "how busy the GPU is")), cores: cores === undefined ? null : Number(cores) };
}

const UNITS: Record<string, number> = { K: 1024, M: 1024 ** 2, G: 1024 ** 3 };

/** Reads what `sysctl vm.swapusage` prints. */
export function swapOf(sysctl: string): Swap {
  const bytes = (name: string) => {
    const [, amount, unit] = new RegExp(`${name} = ([\\d.]+)([KMG])`).exec(sysctl) ?? [];
    if (amount === undefined || unit === undefined) throw new Error("macOS didn't say how much swap there is");
    return Math.round(Number(amount) * UNITS[unit]!);
  };
  return { used: bytes("used"), total: bytes("total") };
}

/** Reads what `df -k` prints for the volume: its size, and how much is free of it. */
export function diskOf(df: string): Disk {
  const [, blocks, , available] = (df.trim().split("\n")[1] ?? "").trim().split(/\s+/);
  if (!/^\d+$/.test(blocks ?? "") || !/^\d+$/.test(available ?? "")) throw new Error("macOS didn't say how big the disk is");
  return { total: 1024 * Number(blocks), free: 1024 * Number(available) };
}

/** Reads what `diskutil info disk0` prints for the disk as it is sold, which the volume of your files is a part of. */
export function diskSizeOf(diskutil: string): number | null {
  const bytes = /^\s*(?:Disk|Total) Size:.*\((\d+) Bytes\)/m.exec(diskutil)?.[1];
  return bytes === undefined ? null : Number(bytes);
}

/** Reads what `defaults read` prints for the recommended updates: which one is ready, or null. One that is the version that runs is none. */
export function updateOf(defaults: string, os: string): string | null {
  const field = (block: string, name: string) => new RegExp(`"?Display ${name}"?\\s*=\\s*"?([^";]+)"?;`).exec(block)?.[1]?.trim();
  for (const block of defaults.match(/\{[^{}]*\}/g) ?? []) {
    const [name, version] = [field(block, "Name"), field(block, "Version")];
    if (name === undefined && version === undefined) continue;
    // The version that runs is no update, but another program may have the same number.
    if (version === os && (name === undefined || /^macOS/.test(name))) continue;
    if (name === undefined) return version!;
    if (version === undefined || name.endsWith(version)) return /^macOS/.test(name) ? (version ?? name) : name;
    return /^macOS/.test(name) ? version : `${name} ${version}`;
  }
  return null;
}

/** The update that is ready. A Mac that has never looked for any has no list, which is none ready. */
export async function readUpdate(defaults: () => Promise<string>, os: string): Promise<string | null> {
  let text: string;
  try {
    text = await defaults();
  } catch (error) {
    if (/does not exist/.test(String((error as { stderr?: unknown }).stderr))) return null;
    throw error;
  }
  return updateOf(text, os);
}

/** Why a tool failed, in a line. */
function why(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).split("\n")[0]!;
}

async function tried<T>(read: () => Promise<T>): Promise<Tried<T>> {
  try {
    return { value: await read() };
  } catch (error) {
    return { problem: why(error) };
  }
}

/** The GPU's cores are in the same ioreg text on a Mac that tells them there, and else in system_profiler's, which is slow. */
async function gpuIn(tools: Tools): Promise<Gpu> {
  const gpu = gpuOf(await tools.ioreg());
  if (gpu.cores !== null) return gpu;
  try {
    return { ...gpu, cores: Number(found(await tools.profiler(), /Total Number of Cores:\s*(\d+)/, "how many cores the GPU has")) };
  } catch {
    return gpu;
  }
}

/** Reads a Mac. The processors take a second, which is kept free of the rest of the reading. */
export async function look(tools: Tools = TOOLS): Promise<Machine> {
  const os = tools.swVers().then((text) => text.trim());
  const [facts, model, gpu, mem, swap, disk, size, osRead, update] = await Promise.all([
    tried(tools.facts),
    tried(async () => found(await tools.model(), /^\s*Model Name:\s*(.*\S)/m, "which model it is")),
    tried(() => gpuIn(tools)),
    tried(tools.memory),
    tried(async () => swapOf(await tools.swap())),
    tried(async () => diskOf(await tools.df())),
    tried(async () => diskSizeOf(await tools.diskutil())),
    tried(() => os),
    tried(async () => readUpdate(tools.defaults, await os)),
  ]);
  const sold = "value" in size ? size.value : null;
  return {
    ...("value" in facts ? facts.value : { chip: null, cores: null, memory: null, up: null }),
    model: "value" in model ? model.value : null,
    diskSize: sold ?? ("value" in disk ? disk.value.total : null),
    cpu: await tried(async () => Math.min(100, await tools.cpu())), // The two shares that it adds up can come to more on a Mac that is all busy, as those that top prints.
    gpu,
    mem,
    swap,
    disk,
    os: osRead,
    update,
  };
}

/** How long a machine has to give all its readings, in milliseconds, with the 5 seconds that ssh has to connect. The panel asks again after 15 seconds. */
const LIMIT = 12_000;

/** Reads the machine of this name, which is a worker's, or says why it can't be reached. It throws when the machine was reached, but nothing could be read. */
export async function readMachine(name: string, limit = LIMIT): Promise<Machine | { unreachable: string }> {
  const script = readFileSync(path.join(import.meta.dirname, "read-machine.sh"), "utf8");
  try {
    const { stdout, stderr } = await run("ssh", ["-oConnectTimeout=5", ...onMachine(name, script)], { timeout: limit });
    return await look(toolsOf(stdout, stderr));
  } catch (error) {
    const { killed, code, stderr } = error as { killed?: boolean; code?: unknown; stderr?: string };
    if (killed) return { unreachable: `it gave no answer in ${limit / 1000} seconds` };
    const said = lastSaid(stderr ?? "");
    if (code === 255) return { unreachable: said ?? "ssh lost the connection" }; // It is ssh's own, as the script never ends with it.
    throw new Error(said ?? why(error));
  }
}

/** The last thing said, which comes after any banner, or null when nothing was. A line of the script's own, with a tool's name, is no word of anyone's. */
function lastSaid(stderr: string): string | null {
  return stderr.split("\n").map((line) => line.trim()).findLast((line) => line !== "" && !line.startsWith("\x1e")) ?? null;
}

/** The tools of a machine, from what read-machine.sh printed there. */
function toolsOf(stdout: string, stderr: string): Tools {
  const ended = new Map([...stdout.matchAll(/\x1e(\w+)\n([^\x1e]*)\x1e(\d+)\n/g)].map(([, tool, text, code]) => [tool, { text: text!, code: Number(code) }]));
  const complaints = new Map([...stderr.matchAll(/\x1e(\w+)\n([^\x1e]*)/g)].map(([, tool, text]) => [tool, text!]));
  const said = (tool: string) => async () => {
    const { text, code } = ended.get(tool) ?? { text: "", code: null };
    if (code === 0) return text;
    const complaint = complaints.get(tool) ?? "";
    throw Object.assign(new Error(lastSaid(complaint) ?? `it ended with ${code ?? "nothing"}`), { stderr: complaint });
  };
  const facts = async () => factsOf(await said("facts")(), Number(await said("now")()));
  return {
    facts,
    model: async () => "", // Only the tile of this Mac shows it.
    ioreg: said("ioreg"),
    profiler: said("profiler"),
    swap: said("swap"),
    df: said("df"),
    diskutil: said("diskutil"),
    swVers: said("swVers"),
    defaults: said("defaults"),
    cpu: async () => cpuOf(await said("top")()),
    memory: async () => {
      const used = usedOf(await said("vmStat")());
      const total = (await facts()).memory;
      if (total === null) throw new Error("macOS didn't say how much memory there is");
      return { used, total };
    },
  };
}

/** Reads what `sysctl machdep.cpu.brand_string hw.ncpu hw.memsize kern.boottime` prints at `now`, in seconds since 1970. */
function factsOf(sysctl: string, now: number): Facts {
  const number = (pattern: RegExp) => {
    const value = pattern.exec(sysctl)?.[1];
    return value === undefined ? null : Number(value);
  };
  const started = number(/^kern\.boottime: \{ sec = (\d+)/m);
  const chip = /^machdep\.cpu\.brand_string: (.+)$/m.exec(sysctl)?.[1];
  return { chip: chip === undefined ? null : chipOf(chip), cores: number(/^hw\.ncpu: (\d+)$/m), memory: number(/^hw\.memsize: (\d+)$/m), up: started === null ? null : now - started };
}

/** Reads how busy the processors are, in percent, from the last sample that top prints. */
function cpuOf(top: string): number {
  const [, user, sys] = [...top.matchAll(/^CPU usage: ([\d.]+)% user, ([\d.]+)% sys/gm)].at(-1) ?? [];
  if (user === undefined || sys === undefined) throw new Error("macOS didn't say how busy the processors are");
  return Number(user) + Number(sys);
}

if (import.meta.main) {
  const name = process.argv[2];
  console.log(JSON.stringify(name === undefined ? await look() : await readMachine(name)));
}
