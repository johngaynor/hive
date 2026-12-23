import assert from "node:assert/strict";
import { test } from "node:test";
import { cpuBetween, memoryOf } from "../../herdr/mods/hive/load.ts";

const GB = 1024 ** 3;
const VM_STAT = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                                   110453.
Pages wired down:                             200000.
Pages purgeable:                               50000.
"Translation faults":                    12585681242.
File-backed pages:                            480131.
Anonymous pages:                             1000000.
Pages stored in compressor:                   900000.
Pages occupied by compressor:                 160720.
`;
const sysctl = (level: number) => `kern.memorystatus_vm_pressure_level: ${level}\n`;

test("memory in use is what Activity Monitor counts, with neither purgeable pages nor files", () => {
  assert.deepEqual(memoryOf(36 * GB, VM_STAT, sysctl(1)), { total: 36 * GB, used: 20 * GB, pressure: "normal" });
});

test("the memory pressure is the one that macOS gives", () => {
  assert.deepEqual([1, 2, 4].map((level) => memoryOf(GB, VM_STAT, sysctl(level)).pressure), ["normal", "warning", "critical"]);
});

test("a reading that macOS doesn't give is an error that says which", () => {
  assert.throws(() => memoryOf(GB, VM_STAT.replace(/^Anonymous.*\n/m, ""), sysctl(1)), /macOS didn't say how many anonymous pages there are/);
  assert.throws(() => memoryOf(GB, "", sysctl(1)), /macOS didn't say how big a page is/);
  assert.throws(() => memoryOf(GB, VM_STAT, ""), /macOS didn't say its memory pressure/);
});

test("the processors' use is the share of the time between two readings", () => {
  assert.deepEqual(cpuBetween({ user: 1000, sys: 500, idle: 9000 }, { user: 1300, sys: 600, idle: 9600 }), { user: 30, sys: 10 });
  assert.deepEqual(cpuBetween({ user: 1, sys: 1, idle: 1 }, { user: 1, sys: 1, idle: 1 }), { user: 0, sys: 0 });
});
