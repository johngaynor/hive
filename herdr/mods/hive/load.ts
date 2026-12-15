// Prints how busy this Mac is, as JSON, for the panel to draw: its processors
// over the last second, and its memory as Activity Monitor counts it. It also
// reads what another machine says of itself, over SSH, in the same figures.

import { execFile } from "node:child_process";
import { cpus, totalmem } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

const run = promisify(execFile);

/** Time that the processors have spent since the machine started, in ms. */
export interface Ticks {
  user: number;
  sys: number;
  idle: number;
}

/** How much memory is in use, in percent, and what macOS says of the pressure on it. A machine that gives no pressure has null. */
export interface Memory {
  percent: number;
  pressure: Pressure | null;
}

export type Pressure = "normal" | "warning" | "critical";

/** What one look at a machine finds: the share of its processors in use, and of its memory, in percent. */
export interface Reading {
  cpu: number;
  memory: number;
  pressure: Pressure | null;
}

const PRESSURE: Record<string, Pressure> = { 1: "normal", 2: "warning", 4: "critical" };

function ticks(): Ticks {
  const sum: Ticks = { user: 0, sys: 0, idle: 0 };
  for (const { times } of cpus()) {
    sum.user += times.user + times.nice;
    sum.sys += times.sys;
    sum.idle += times.idle;
  }
  return sum;
}

/** The share of the processors in use between two readings, in percent. */
export function cpuBetween(before: Ticks, after: Ticks): number {
  const [user, sys, idle] = [after.user - before.user, after.sys - before.sys, after.idle - before.idle];
  const all = user + sys + idle;
  return all <= 0 ? 0 : clamp((100 * (user + sys)) / all);
}

const clamp = (percent: number) => Math.min(100, Math.max(0, percent));

function found(text: string, pattern: RegExp, what: string): string {
  const value = pattern.exec(text)?.[1];
  if (value === undefined) throw new Error(`macOS didn't say ${what}`);
  return value;
}

/** Reads what vm_stat and `sysctl kern.memorystatus_vm_pressure_level` print. */
export function memoryOf(total: number, vmStat: string, sysctl: string): Memory {
  const page = Number(found(vmStat, /page size of (\d+) bytes/, "how big a page is"));
  const pages = (name: string) => Number(found(vmStat, new RegExp(`^${name}: +(\\d+)\\.$`, "m"), `how many ${name.toLowerCase()} there are`));
  const level = found(sysctl, /pressure_level: ([124])$/m, "its memory pressure");
  const used = page * (pages("Anonymous pages") - pages("Pages purgeable") + pages("Pages wired down") + pages("Pages occupied by compressor"));
  return { percent: clamp((100 * used) / total), pressure: PRESSURE[level]! };
}

async function memory(): Promise<Memory> {
  const [vmStat, sysctl] = await Promise.all([run("/usr/bin/vm_stat"), run("/usr/sbin/sysctl", ["kern.memorystatus_vm_pressure_level"])]);
  return memoryOf(totalmem(), vmStat.stdout, sysctl.stdout);
}

async function cpu(): Promise<number> {
  const before = ticks();
  await sleep(1000);
  return cpuBetween(before, ticks());
}

/**
 * The share of a Mac's processors in use in the last second, from what
 * `iostat -w 1 -c 2` prints. Its first row is since the Mac started, so the
 * last one counts. Its columns are found by the header, since disks may come
 * before the processors.
 */
export function cpuOfIostat(text: string): number {
  const lines = text.split("\n").map((line) => line.trim().split(/\s+/));
  const header = lines.findIndex((tokens) => ["us", "sy", "id"].every((name) => tokens.includes(name)));
  if (header < 0) throw new Error("iostat didn't say how busy the processors are");
  const idle = lines[header]!.indexOf("id");
  const rows = lines.slice(header + 1).filter((tokens) => tokens.length > idle && tokens.every((token) => /^[\d.]+$/.test(token)));
  if (rows.length < 2) throw new Error("iostat gave no reading for the last second");
  return clamp(100 - Number(rows.at(-1)![idle]));
}

/** The ticks in the first line of /proc/stat. */
function ticksOfStat(line: string): Ticks {
  const [user = 0, nice = 0, system = 0, idle = 0, iowait = 0, irq = 0, softirq = 0, steal = 0] = line.trim().split(/\s+/).slice(1).map(Number);
  return { user: user + nice, sys: system + irq + softirq + steal, idle: idle + iowait };
}

/** What a machine with /proc says of its memory, in percent in use: all that isn't available. */
export function memoryOfMeminfo(text: string): Memory {
  const kb = (name: string) => Number(new RegExp(`^${name}:\\s+(\\d+)`, "m").exec(text)?.[1]);
  const [total, available] = [kb("MemTotal"), kb("MemAvailable")];
  if (!(total > 0) || !(available >= 0)) throw new Error("/proc/meminfo didn't say how much memory there is");
  return { percent: clamp((100 * (total - available)) / total), pressure: null };
}

/**
 * Reads what `take-tests.sh check readings` prints after its first line on
 * another machine, a Mac or one with /proc: parts that each start with a line
 * `@@ name`. Gives null when it holds no reading, such as when a tool of the
 * machine failed.
 */
export function readingOf(said: string): Reading | null {
  const parts = new Map<string, string[]>();
  for (const part of said.split(/^@@ /m).slice(1)) {
    const [name = "", ...rest] = part.split("\n");
    parts.set(name.trim(), [...(parts.get(name.trim()) ?? []), rest.join("\n")]);
  }
  try {
    let reading: Reading | null = null;
    if (parts.has("darwin")) {
      const sysctl = parts.get("sysctl")![0]!;
      const total = Number(found(sysctl, /^hw\.memsize: (\d+)$/m, "how much memory there is"));
      const { percent, pressure } = memoryOf(total, parts.get("vm_stat")![0]!, sysctl);
      reading = { cpu: cpuOfIostat(parts.get("iostat")![0]!), memory: percent, pressure };
    } else if (parts.has("linux")) {
      const [first, second] = parts.get("stat")!;
      reading = { cpu: cpuBetween(ticksOfStat(first!), ticksOfStat(second!)), memory: memoryOfMeminfo(parts.get("meminfo")![0]!).percent, pressure: null };
    }
    return reading !== null && Number.isFinite(reading.cpu) && Number.isFinite(reading.memory) ? reading : null;
  } catch {
    return null; // A part that is missing or can't be read: there is no reading.
  }
}

if (import.meta.main) {
  // One after the other, so that the CPU's second has none of what reading the memory takes.
  const read = await memory();
  const reading: Reading = { cpu: await cpu(), memory: read.percent, pressure: read.pressure };
  console.log(JSON.stringify(reading));
}
