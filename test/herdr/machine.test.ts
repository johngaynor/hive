// Starts hive: none
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir, totalmem } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { TOOLS as HERE, diskOf, diskSizeOf, gpuOf, look, readMachine, readUpdate, swapOf, updateOf } from "../../herdr/mods/hive/machine.ts";
import type { Machine, Tools } from "../../herdr/mods/hive/machine.ts";
import { commands } from "../fake-claude.ts";

const GB = 1024 ** 3;
const IOREG = `+-o AGXAcceleratorG17X  <class AGXAcceleratorG17X, id 0x100000a3c, registered, matched, active, busy 0 (1 ms), retain 40>
  {
    "IOClass" = "AGXAcceleratorG17X"
    "gpu-core-count" = 32
    "PerformanceStatistics" = {"Device Utilization %"=9,"Renderer Utilization %"=4,"Tiler Utilization %"=3}
  }
`;
const DF = `Filesystem   1024-blocks      Used Available Capacity iused      ifree %iused  Mounted on
/dev/disk3s5   482746452  89608856 367601464    20% 2557894 3676014640    0%   /System/Volumes/Data
`;
const DISKUTIL = `   Device Identifier:         disk0
   Device Node:               /dev/disk0
   Disk Size:                 500.3 GB (500277792768 Bytes) (exactly 977105064 512-Byte-Units)
   Device Block Size:         4096 Bytes
`;
const SWAP = "vm.swapusage: total = 2048.00M  used = 1536.00M  free = 512.00M  (encrypted)\n";
const UPDATE = `(
        {
        "Display Name" = "macOS Tahoe 27.2.1";
        "Display Version" = "27.2.1";
        Identifier = "MSU_UPDATE_25C56_patch_27.2.1";
        "Product Key" = "MSU_UPDATE_25C56_patch_27.2.1";
    }
)
`;
const SAFARI = `(
        {
        "Display Name" = Safari;
        "Display Version" = "27.2";
        Identifier = "Safari";
    }
)
`;

test("the GPU's use and cores are what ioreg says, and the cores are null when it doesn't say", () => {
  assert.deepEqual(gpuOf(IOREG), { use: 9, cores: 32 });
  assert.deepEqual(gpuOf(IOREG.replace(/.*gpu-core-count.*\n/, "")), { use: 9, cores: null });
  assert.throws(() => gpuOf(""), /macOS didn't say how busy the GPU is/);
});

test("swap is what vm.swapusage says, and the disk is df's size and what is free of it, in bytes", () => {
  assert.deepEqual(swapOf(SWAP), { used: 1536 * 1024 ** 2, total: 2048 * 1024 ** 2 });
  assert.deepEqual(diskOf(DF), { total: 482746452 * 1024, free: 367601464 * 1024 });
  assert.throws(() => swapOf(""), /macOS didn't say how much swap there is/);
  assert.throws(() => diskOf("Filesystem\n"), /macOS didn't say how big the disk is/);
});

test("the disk's size is the physical one that diskutil says, or null when it doesn't", () => {
  assert.equal(diskSizeOf(DISKUTIL), 500277792768);
  assert.equal(diskSizeOf(DISKUTIL.replace("Disk Size:  ", "Total Size: ")), 500277792768);
  assert.equal(diskSizeOf(""), null);
});

// Each row is what defaults prints, and the version of macOS that runs, and the update that is ready.
const UPDATES: [what: string, text: string, os: string, update: string | null][] = [
  ["an update of macOS is named by its version", UPDATE, "27.1", "27.2.1"],
  ["an update of another program is named by its name and version", SAFARI, "27.1", "Safari 27.2"],
  ["none is ready when the list is empty", "(\n)\n", "27.1", null],
  ["none is ready when the key has nothing", "", "27.1", null],
  ["none is ready when it is the version that runs", UPDATE, "27.2.1", null],
  ["an update of another program is ready when its version is that of macOS", SAFARI, "27.2", "Safari 27.2"],
];
for (const [what, text, os, update] of UPDATES) {
  test(`${what}`, () => assert.equal(updateOf(text, os), update));
}

test("a Mac that has no list of updates has none ready, and any other failure of defaults is an error", async () => {
  const fails = (stderr: string) => () => Promise.reject(Object.assign(new Error("Command failed: defaults"), { stderr }));
  assert.equal(await readUpdate(fails("The domain/default pair of (/Library/Preferences/com.apple.SoftwareUpdate, RecommendedUpdates) does not exist\n"), "27.1"), null);
  assert.equal(await readUpdate(() => Promise.resolve(UPDATE), "27.1"), "27.2.1");
  await assert.rejects(readUpdate(fails("permission denied"), "27.1"), /Command failed/);
});

const HARDWARE = `Hardware:

    Hardware Overview:

      Model Name: Mac mini
      Model Identifier: Mac16,11
      Chip: Apple M4 Pro
`;

const TOOLS: Tools = {
  facts: HERE.facts,
  model: async () => HARDWARE,
  ioreg: async () => IOREG,
  profiler: async () => "",
  swap: async () => SWAP,
  df: async () => DF,
  diskutil: async () => DISKUTIL,
  swVers: async () => "27.1\n",
  defaults: async () => UPDATE,
  cpu: async () => 79,
  memory: async () => ({ used: 25.8 * GB, total: 36 * GB }),
};

test("each reading of the Mac is taken by itself, so that one that fails leaves the others", async () => {
  const whole = await look(TOOLS);
  assert.deepEqual([whole.cpu, whole.gpu, whole.mem, whole.os, whole.update], [
    { value: 79 }, { value: { use: 9, cores: 32 } }, { value: { used: 25.8 * GB, total: 36 * GB } }, { value: "27.1" }, { value: "27.2.1" },
  ]);
  assert.deepEqual([whole.swap, whole.disk], [{ value: { used: 1536 * 1024 ** 2, total: 2048 * 1024 ** 2 } }, { value: { total: 482746452 * 1024, free: 367601464 * 1024 } }]);
  assert.equal(whole.diskSize, 500277792768);
  assert.deepEqual([whole.model, whole.memory], ["Mac mini", totalmem()]);
  assert.equal((await look({ ...TOOLS, model: async () => "Hardware:\n" })).model, null, "one that doesn't say its model");

  const broken = await look({ ...TOOLS, model: () => Promise.reject(new Error("no")), ioreg: () => Promise.reject(new Error("ioreg isn't there")), df: async () => "", diskutil: () => Promise.reject(new Error("no")) });
  assert.deepEqual(broken.gpu, { problem: "ioreg isn't there" });
  assert.deepEqual(broken.disk, { problem: "macOS didn't say how big the disk is" });
  assert.deepEqual([broken.model, broken.diskSize], [null, null]);
  assert.deepEqual([broken.cpu, broken.mem, broken.swap, broken.os, broken.update].map((reading) => "value" in reading), [true, true, true, true, true]);
});

test("the GPU's cores come from system_profiler when ioreg doesn't have them", async () => {
  const read = await look({ ...TOOLS, ioreg: async () => IOREG.replace(/.*gpu-core-count.*\n/, ""), profiler: async () => "Graphics/Displays:\n    Apple M5 Max:\n      Total Number of Cores: 40\n" });
  assert.deepEqual(read.gpu, { value: { use: 9, cores: 40 } });
});

test("this Mac tells what it is and how it stands, as JSON, on a Mac", { skip: process.platform !== "darwin" && "it reads macOS's own tools" }, () => {
  const read = JSON.parse(execFileSync(process.execPath, [path.join(import.meta.dirname, "../../herdr/mods/hive/machine.ts")], { encoding: "utf8" })) as Machine;
  const said = JSON.stringify(read);
  assert.equal(read.memory, totalmem());
  assert.ok(read.cores! > 0 && read.up! > 0 && read.chip && !read.chip.startsWith("Apple "), said);
  assert.match(read.model ?? "", /Mac/, said);
  assert.ok("value" in read.mem && ["normal", "warning", "critical"].includes(read.mem.value.pressure!), said);
  assertSane(read);
});

/** The readings of a real Mac, whichever it is. */
function assertSane(read: Machine): void {
  const said = JSON.stringify(read);
  assert.ok("value" in read.cpu && read.cpu.value >= 0 && read.cpu.value <= 100, said);
  assert.ok("value" in read.gpu && read.gpu.value.use >= 0 && read.gpu.value.use <= 100 && (read.gpu.value.cores ?? 1) > 0, said);
  assert.ok("value" in read.mem && read.mem.value.used > 0 && read.mem.value.used < read.mem.value.total, said);
  assert.ok("value" in read.swap && read.swap.value.used >= 0, said);
  assert.ok("value" in read.disk && read.disk.value.free > 0 && read.disk.value.free < read.disk.value.total, said);
  assert.ok(read.diskSize !== null && read.diskSize > 1e10, said);
  assert.ok("value" in read.os && /^\d+(\.\d+)+$/.test(read.os.value), said);
  assert.ok("value" in read.update, said);
}

const VM_STAT = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages wired down:                             200000.
Pages purgeable:                               50000.
Anonymous pages:                             1000000.
Pages occupied by compressor:                 160720.
`;
const TOP = `Processes: 500 total
CPU usage: 50.0% user, 25.0% sys, 25.0% idle
Processes: 501 total
CPU usage: 12.50% user, 6.25% sys, 81.25% idle
`;
const FACTS = "machdep.cpu.brand_string: Apple M4\nhw.ncpu: 10\nhw.memsize: 25769803776\nkern.boottime: { sec = 1767600000, usec = 17 } Mon Jan  5 03:00:00 2026\n";
const prints = (text: string) => `cat <<'END'\n${text}END\n`;
const FAILS = 'echo "no luck" >&2; exit 1';

/** An ssh that runs what it is given here, as on a machine called mini, with an empty home folder of its own. Gives back that, and how often it was called. */
function fakeMini(t: TestContext, first = ""): { home: string; calls: () => number } {
  const home = mkdtempSync(path.join(tmpdir(), "hive-mini-"));
  t.after(() => rmSync(home, { recursive: true }));
  const folder = commands(t, { ssh: `echo call >> "$(dirname "$0")/calls"; while [ "$1" != -- ]; do shift; done; [ "$2" = mini ] || exit 9; export HOME="${home}"; ${first}\nexec sh -c "$3"` });
  return { home, calls: () => readFileSync(path.join(folder, "calls"), "utf8").trim().split("\n").length };
}

/** The tools of macOS as the machine has them, each a shell script. */
const MAC_TOOLS = {
  sysctl: `if [ "$1" = vm.swapusage ]; then\n${prints(SWAP)}else\n${prints(FACTS)}fi`,
  date: "echo 1767603600",
  sw_vers: "echo 27.1",
  vm_stat: prints(VM_STAT),
  df: prints(DF),
  diskutil: prints(DISKUTIL),
  defaults: prints(UPDATE),
  ioreg: prints(IOREG),
  top: prints(TOP),
  system_profiler: 'echo "      Total Number of Cores: 40"',
};

const MINI = {
  model: null, // Only this Mac says it.
  chip: "M4", cores: 10, memory: 24 * GB, up: 3600, diskSize: 500277792768,
  cpu: { value: 18.75 }, gpu: { value: { use: 9, cores: 32 } }, mem: { value: { used: 20 * GB, total: 24 * GB } },
  swap: { value: { used: 1536 * 1024 ** 2, total: 2048 * 1024 ** 2 } }, disk: { value: { total: 482746452 * 1024, free: 367601464 * 1024 } },
  os: { value: "27.1" }, update: { value: "27.2.1" },
};
const NO_LUCK = { problem: "no luck" };

/** Each row is how the tools do on the machine, and what that changes of what is read. */
const THERE: [what: string, tools: Record<string, string>, change: object][] = [
  ["every tool works", {}, {}],
  ["ioreg has no count of the GPU's cores", { ioreg: prints(IOREG.replace(/.*gpu-core-count.*\n/, "")) }, { gpu: { value: { use: 9, cores: 40 } } }],
  ["it has never looked for updates", { defaults: 'echo "The domain/default pair of (x, RecommendedUpdates) does not exist" >&2; exit 1' }, { update: { value: null } }],
  ["top fails", { top: FAILS }, { cpu: NO_LUCK }],
  ["top's shares of the processors come to more than all of them", { top: prints("CPU usage: 60.24% user, 40.25% sys, 0.0% idle\n") }, { cpu: { value: 100 } }],
  ["top says nothing of the processors", { top: "echo Processes" }, { cpu: { problem: "macOS didn't say how busy the processors are" } }],
  ["ioreg fails", { ioreg: FAILS }, { gpu: NO_LUCK }],
  ["vm_stat fails", { vm_stat: FAILS }, { mem: NO_LUCK }],
  ["sysctl fails", { sysctl: FAILS }, { chip: null, cores: null, memory: null, up: null, mem: NO_LUCK, swap: NO_LUCK }],
  ["df fails", { df: FAILS }, { disk: NO_LUCK }],
  ["diskutil fails", { diskutil: FAILS }, { diskSize: 482746452 * 1024 }],
  ["defaults fails", { defaults: FAILS }, { update: NO_LUCK }],
  ["sw_vers fails without a word", { sw_vers: "exit 3" }, { os: { problem: "it ended with 3" }, update: { problem: "it ended with 3" } }],
];
for (const [what, tools, change] of THERE) {
  test(`another machine is read whole with one ssh, and each reading by itself, when ${what}`, async (t) => {
    const { calls } = fakeMini(t);
    commands(t, { ...MAC_TOOLS, ...tools });
    assert.deepEqual(await readMachine("mini"), { ...MINI, ...change });
    assert.equal(calls(), 1);
  });
}

/**
 * Each row is why a machine can't be reached, the ssh that makes it so, and what is said of it. Only a row that expects
 * no answer has a limit, in ms, so that it ends soon. In any other row, a short one would fail the case when ssh is slow to start.
 */
const OUT_OF_REACH: [what: string, ssh: string, why: string, limit?: number][] = [
  ["ssh can't connect", 'echo "A banner" >&2; echo "ssh: connect to host mini port 22: Connection refused" >&2; exit 255', "ssh: connect to host mini port 22: Connection refused"],
  ["ssh loses the connection without a word", "exit 255", "ssh lost the connection"],
  ["it never answers", "exec sleep 20", "it gave no answer in 0.5 seconds", 500],
];
for (const [what, ssh, why, limit] of OUT_OF_REACH) {
  test(`a machine is unreachable, with why, when ${what}`, async (t) => {
    fakeMini(t, ssh);
    assert.deepEqual(await readMachine("mini", limit), { unreachable: why });
  });
}

test("a machine that is reached but can't run the script is not unreachable, and says why", async (t) => {
  fakeMini(t, 'echo "bash: not found" >&2; exit 127');
  await assert.rejects(readMachine("mini"), /^Error: bash: not found$/);
});

test("the script reads a Mac with the tools that macOS ships, and leaves nothing there", { skip: process.platform !== "darwin" && "it reads macOS's own tools" }, async (t) => {
  const { home, calls } = fakeMini(t, "PATH=/usr/bin:/bin");
  const read = await readMachine("mini");
  assert.ok(!("unreachable" in read), JSON.stringify(read));
  assertSane(read);
  const here = await look();
  assert.deepEqual([read.chip, read.cores, read.memory, read.diskSize, read.os, read.update], [here.chip, here.cores, here.memory, here.diskSize, here.os, here.update]);
  assert.ok(Math.abs(read.up! - here.up!) < 60, `${read.up} and ${here.up}`);
  assert.equal(calls(), 1);
  assert.deepEqual(readdirSync(home), []);
});
