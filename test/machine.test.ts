import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { totalmem } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { diskOf, diskSizeOf, gpuOf, look, readUpdate, swapOf, updateOf } from "../herdr/mods/hive/machine.ts";
import type { Machine, Tools } from "../herdr/mods/hive/machine.ts";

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

const TOOLS: Tools = {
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
  assert.equal(whole.memory, totalmem());

  const broken = await look({ ...TOOLS, ioreg: () => Promise.reject(new Error("ioreg isn't there")), df: async () => "", diskutil: () => Promise.reject(new Error("no")) });
  assert.deepEqual(broken.gpu, { problem: "ioreg isn't there" });
  assert.deepEqual(broken.disk, { problem: "macOS didn't say how big the disk is" });
  assert.equal(broken.diskSize, null);
  assert.deepEqual([broken.cpu, broken.mem, broken.swap, broken.os, broken.update].map((reading) => "value" in reading), [true, true, true, true, true]);
});

test("the GPU's cores come from system_profiler when ioreg doesn't have them", async () => {
  const read = await look({ ...TOOLS, ioreg: async () => IOREG.replace(/.*gpu-core-count.*\n/, ""), profiler: async () => "Graphics/Displays:\n    Apple M5 Max:\n      Total Number of Cores: 40\n" });
  assert.deepEqual(read.gpu, { value: { use: 9, cores: 40 } });
});

test("this Mac tells what it is and how it stands, as JSON, on a Mac", { skip: process.platform !== "darwin" && "it reads macOS's own tools" }, () => {
  const read = JSON.parse(execFileSync(process.execPath, [path.join(import.meta.dirname, "../herdr/mods/hive/machine.ts")], { encoding: "utf8" })) as Machine;
  const said = JSON.stringify(read);
  assert.equal(read.memory, totalmem());
  assert.ok(read.cores > 0 && read.up > 0 && read.chip !== "" && !read.chip.startsWith("Apple "), said);
  assert.ok("value" in read.cpu && read.cpu.value >= 0 && read.cpu.value <= 100, said);
  assert.ok("value" in read.gpu && read.gpu.value.use >= 0 && read.gpu.value.use <= 100 && (read.gpu.value.cores ?? 1) > 0, said);
  assert.ok("value" in read.mem && read.mem.value.used > 0 && read.mem.value.used < read.mem.value.total, said);
  assert.ok("value" in read.swap && read.swap.value.used >= 0, said);
  assert.ok("value" in read.disk && read.disk.value.free > 0 && read.disk.value.free < read.disk.value.total, said);
  assert.ok(read.diskSize !== null && read.diskSize > 1e10, said);
  assert.ok("value" in read.os && /^\d+(\.\d+)+$/.test(read.os.value), said);
  assert.ok("value" in read.update, said);
});
