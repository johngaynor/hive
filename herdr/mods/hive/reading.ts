// How busy a machine is, as the grid of Machines in the sidebar has it: the share
// of its processors and of its memory in use, in percent, and what macOS says of
// the pressure on its memory. Run as a script, it prints that for this Mac, as JSON.
// For another machine it reads what take-tests.sh prints over SSH, which is a
// Mac's or one that has /proc. load.ts has the tools for this Mac's own readings.

import { cpu, cpuBetween, memory, memoryOf } from "./load.ts";
import type { Ticks } from "./load.ts";

export type Pressure = "normal" | "warning" | "critical";

/** What one look at a machine finds: the share of its processors in use, and of its memory, in percent. A machine that gives no pressure has null. */
export interface Reading {
  cpu: number;
  memory: number;
  pressure: Pressure | null;
}

const clamp = (percent: number) => Math.min(100, Math.max(0, percent));

/** The share of the processors in use between two readings, in percent. */
export function usedBetween(before: Ticks, after: Ticks): number {
  const { user, sys } = cpuBetween(before, after);
  return clamp(user + sys);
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
export function memoryOfMeminfo(text: string): number {
  const kb = (name: string) => Number(new RegExp(`^${name}:\\s+(\\d+)`, "m").exec(text)?.[1]);
  const [total, available] = [kb("MemTotal"), kb("MemAvailable")];
  if (!(total > 0) || !(available >= 0)) throw new Error("/proc/meminfo didn't say how much memory there is");
  return clamp((100 * (total - available)) / total);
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
      const size = Number(/^hw\.memsize: (\d+)$/m.exec(sysctl)?.[1]);
      const { total, used, pressure } = memoryOf(size, parts.get("vm_stat")![0]!, sysctl, "0");
      reading = { cpu: cpuOfIostat(parts.get("iostat")![0]!), memory: clamp((100 * used) / total), pressure };
    } else if (parts.has("linux")) {
      const [first, second] = parts.get("stat")!;
      reading = { cpu: usedBetween(ticksOfStat(first!), ticksOfStat(second!)), memory: memoryOfMeminfo(parts.get("meminfo")![0]!), pressure: null };
    }
    return reading !== null && Number.isFinite(reading.cpu) && Number.isFinite(reading.memory) ? reading : null;
  } catch {
    return null; // A part that is missing or can't be read: there is no reading.
  }
}

if (import.meta.main) {
  // One after the other, so that the CPU's second has none of what reading the memory takes.
  const { total, used, pressure } = await memory();
  const { user, sys } = await cpu();
  const reading: Reading = { cpu: clamp(user + sys), memory: clamp((100 * used) / total), pressure };
  console.log(JSON.stringify(reading));
}
