// Reads how busy this Mac is, for reading.ts and machine.ts: its processors
// over the last second, and its memory as Activity Monitor counts it.

import { execFile } from "node:child_process";
import { cpus, totalmem } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

const run = promisify(execFile);

/** Time that the processors have spent since the Mac started, in ms. */
export interface Ticks {
  user: number;
  sys: number;
  idle: number;
}

/** The share of the processors in use, in percent. */
interface Cpu {
  user: number;
  sys: number;
}

/** In bytes, but for the pressure. */
interface Memory {
  total: number;
  used: number;
  pressure: "normal" | "warning" | "critical";
}

const PRESSURE: Record<string, Memory["pressure"]> = { 1: "normal", 2: "warning", 4: "critical" };

function ticks(): Ticks {
  const sum: Ticks = { user: 0, sys: 0, idle: 0 };
  for (const { times } of cpus()) {
    sum.user += times.user + times.nice;
    sum.sys += times.sys;
    sum.idle += times.idle;
  }
  return sum;
}

export function cpuBetween(before: Ticks, after: Ticks): Cpu {
  const [user, sys, idle] = [after.user - before.user, after.sys - before.sys, after.idle - before.idle];
  const all = user + sys + idle;
  return all === 0 ? { user: 0, sys: 0 } : { user: (100 * user) / all, sys: (100 * sys) / all };
}

function found(text: string, pattern: RegExp, what: string): string {
  const value = pattern.exec(text)?.[1];
  if (value === undefined) throw new Error(`macOS didn't say ${what}`);
  return value;
}

/** The memory in use as Activity Monitor counts it, in bytes, from what vm_stat prints. */
export function usedOf(vmStat: string): number {
  const page = Number(found(vmStat, /page size of (\d+) bytes/, "how big a page is"));
  const pages = (name: string) => Number(found(vmStat, new RegExp(`^${name}: +(\\d+)\\.$`, "m"), `how many ${name.toLowerCase()} there are`));
  return page * (pages("Anonymous pages") - pages("Pages purgeable") + pages("Pages wired down") + pages("Pages occupied by compressor"));
}

/** Reads what vm_stat and `sysctl kern.memorystatus_vm_pressure_level` print. */
export function memoryOf(total: number, vmStat: string, sysctl: string): Memory {
  const used = usedOf(vmStat);
  const level = found(sysctl, /pressure_level: ([124])$/m, "its memory pressure");
  return { total, used, pressure: PRESSURE[level]! };
}

export async function memory(): Promise<Memory> {
  const [vmStat, sysctl] = await Promise.all([
    run("/usr/bin/vm_stat"),
    run("/usr/sbin/sysctl", ["kern.memorystatus_vm_pressure_level"]),
  ]);
  return memoryOf(totalmem(), vmStat.stdout, sysctl.stdout);
}

export async function cpu(): Promise<Cpu> {
  const before = ticks();
  await sleep(1000);
  return cpuBetween(before, ticks());
}
