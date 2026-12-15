// Prints what this Mac is and how it stands, as JSON, for the Machines tab to
// draw: its chip and cores, and its use of processors, GPU, memory, swap and disk,
// the version of macOS it runs and the update that is ready for it.
//
// Each reading is taken by itself, so that one that can't be leaves the others.
// A reading is `{ value }`, or `{ problem }` with why it couldn't be taken, and
// the panel draws no figure for it. load.ts reads the processors and the memory,
// as it does for the sidebar. readings.js has the rules for what each figure means.

import { execFile } from "node:child_process";
import { cpus, totalmem, uptime } from "node:os";
import { promisify } from "node:util";
import { cpu, memory } from "./load.ts";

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

export interface Machine {
  /** Without the Apple in front, such as M5 Max. */
  chip: string;
  cores: number;
  /** In bytes. */
  memory: number;
  /** How long the Mac has been up, in seconds. */
  up: number;
  /** In bytes, as the disk itself is sold, or null when that can't be told. */
  diskSize: number | null;
  /** In percent. */
  cpu: Tried<number>;
  gpu: Tried<Gpu>;
  mem: Tried<{ used: number; total: number }>;
  swap: Tried<Swap>;
  disk: Tried<Disk>;
  os: Tried<string>;
  /** What is ready to install, such as 27.2.1, or null when nothing is. */
  update: Tried<string | null>;
}

/** What it takes to read the Mac, each as the text that its tool prints. The tests give others. */
export interface Tools {
  ioreg: () => Promise<string>;
  profiler: () => Promise<string>;
  swap: () => Promise<string>;
  df: () => Promise<string>;
  diskutil: () => Promise<string>;
  swVers: () => Promise<string>;
  defaults: () => Promise<string>;
  /** In percent. */
  cpu: () => Promise<number>;
  memory: () => Promise<{ used: number; total: number }>;
}

const out = (file: string, ...args: string[]) => async () => (await run(file, args)).stdout;

export const TOOLS: Tools = {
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
    const { used, total } = await memory();
    return { used, total };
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

/** Reads the Mac. The processors take a second, which is kept free of the rest of the reading. */
export async function look(tools: Tools = TOOLS): Promise<Machine> {
  const os = tools.swVers().then((text) => text.trim());
  const [gpu, mem, swap, disk, size, osRead, update] = await Promise.all([
    tried(() => gpuIn(tools)),
    tried(tools.memory),
    tried(async () => swapOf(await tools.swap())),
    tried(async () => diskOf(await tools.df())),
    tried(async () => diskSizeOf(await tools.diskutil())),
    tried(() => os),
    tried(async () => readUpdate(tools.defaults, await os)),
  ]);
  const chip = cpus()[0]?.model ?? "";
  const sold = "value" in size ? size.value : null;
  return {
    chip: chip.replace(/^Apple /, ""),
    cores: cpus().length,
    memory: totalmem(),
    up: uptime(),
    diskSize: sold ?? ("value" in disk ? disk.value.total : null),
    cpu: await tried(tools.cpu),
    gpu,
    mem,
    swap,
    disk,
    os: osRead,
    update,
  };
}

if (import.meta.main) console.log(JSON.stringify(await look()));
