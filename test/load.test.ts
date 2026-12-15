import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { test } from "node:test";
import { cpuBetween, cpuOfIostat, memoryOf, readingOf } from "../herdr/mods/hive/load.ts";
import type { Reading } from "../herdr/mods/hive/load.ts";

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

test("memory in use is what Activity Monitor counts, with neither purgeable pages nor files, as a share of all there is", () => {
  assert.deepEqual(memoryOf(36 * GB, VM_STAT, sysctl(1)), { percent: (100 * 20 * GB) / (36 * GB), pressure: "normal" });
});

test("the memory pressure is the one that macOS gives", () => {
  assert.deepEqual([1, 2, 4].map((level) => memoryOf(GB, VM_STAT, sysctl(level)).pressure), ["normal", "warning", "critical"]);
});

test("a reading that macOS doesn't give is an error that says which", () => {
  assert.throws(() => memoryOf(GB, VM_STAT.replace(/^Anonymous.*\n/m, ""), sysctl(1)), /macOS didn't say how many anonymous pages there are/);
  assert.throws(() => memoryOf(GB, "", sysctl(1)), /macOS didn't say how big a page is/);
  assert.throws(() => memoryOf(GB, VM_STAT, ""), /macOS didn't say its memory pressure/);
});

test("the processors' use is the share of the time between two readings, with no split into user and sys", () => {
  assert.equal(cpuBetween({ user: 1000, sys: 500, idle: 9000 }, { user: 1300, sys: 600, idle: 9600 }), 40);
  assert.equal(cpuBetween({ user: 1, sys: 1, idle: 1 }, { user: 1, sys: 1, idle: 1 }), 0);
});

const IOSTAT_DISK = `              disk0       cpu    load average
    KB/t  tps  MB/s  us sy id   1m   5m   15m
   21.15  100  2.07  14  8 78  2.47 2.58 2.62
   16.00   20  0.31   9  4 87  2.47 2.58 2.62
`;
const IOSTAT_NONE = `        cpu    load average
    us sy id   1m   5m   15m
    14  8 78  2.47 2.58 2.62
    40 30 30  2.47 2.58 2.62
`;

/** Each row is what iostat printed, and the share of the processors in use in its last second, whose columns are found by their header. */
const IOSTAT: [what: string, said: string, cpu: number][] = [
  ["with a disk", IOSTAT_DISK, 13],
  ["with no disk", IOSTAT_NONE, 70],
];

for (const [what, said, cpu] of IOSTAT) {
  test(`the processors' use in the last second is what iostat prints last, ${what}`, () => assert.equal(cpuOfIostat(said), cpu));
}

test("an iostat with no header, or with only the row since the Mac started, is an error that says so", () => {
  assert.throws(() => cpuOfIostat(""), /iostat didn't say how busy the processors are/);
  assert.throws(() => cpuOfIostat(IOSTAT_NONE.split("\n").slice(0, 3).join("\n")), /iostat gave no reading for the last second/);
});

const DARWIN = ["@@ darwin", "@@ iostat", IOSTAT_DISK, "@@ vm_stat", VM_STAT, "@@ sysctl", `hw.memsize: ${36 * GB}\n${sysctl(2)}`].join("\n");
const MEMINFO = "MemTotal:       16000000 kB\nMemFree:          100000 kB\nMemAvailable:    4000000 kB\nBuffers: 5 kB\n";
const linux = (second = "cpu  1300 0 600 8600 500 0 0 0 0 0", meminfo = MEMINFO) =>
  ["@@ linux", "@@ stat", "cpu  1000 0 500 8000 500 0 0 0 0 0", "@@ stat", second, "@@ meminfo", meminfo].join("\n");

/** Each row is what another machine printed after how it stands, and the reading that comes of it, or null for none. */
const SAID: [what: string, said: string, reading: Reading | null][] = [
  ["a Mac", DARWIN, { cpu: 13, memory: (100 * 20 * GB) / (36 * GB), pressure: "warning" }],
  ["a Mac with no vm_stat", DARWIN.replace(/@@ vm_stat[^@]*/, ""), null],
  ["a Mac that gave no iostat", DARWIN.replace("@@ iostat", "@@ nothing"), null],
  ["a machine with /proc, which has no pressure", linux(), { cpu: 40, memory: 75, pressure: null }],
  ["a machine with /proc that gave only one reading of the processors", linux().replace(/@@ stat\ncpu {2}1300.*\n/, ""), null],
  ["a machine with /proc whose memory has no total", linux(undefined, "MemAvailable: 5 kB\n"), null],
  ["a machine with /proc whose processors give no figures", linux("cpu  a b c"), null],
  ["a machine of neither kind", "@@ other\nsomething\n", null],
  ["a machine that said nothing", "", null],
];

for (const [what, said, reading] of SAID) {
  test(`what another machine said of itself is a reading for ${what}`, () => assert.deepEqual(readingOf(said), reading));
}

test("the panel gets how busy this Mac is, as JSON", { skip: process.platform !== "darwin" && "it reads macOS's own tools" }, () => {
  const reading = JSON.parse(execFileSync(process.execPath, [path.join(import.meta.dirname, "../herdr/mods/hive/load.ts")], { encoding: "utf8" })) as Reading;
  assert.deepEqual(Object.keys(reading).sort(), ["cpu", "memory", "pressure"]);
  assert.ok(reading.memory > 0 && reading.memory < 100);
  assert.ok(reading.cpu >= 0 && reading.cpu <= 100);
  assert.ok(["normal", "warning", "critical"].includes(reading.pressure!));
});
