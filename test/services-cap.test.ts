import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { cardsOf } from "../herdr/mods/hive/cards.ts";
import { readFactory } from "../src/factory.ts";
import type { StepServices } from "../src/factory.ts";
import { memoryHere, serviceSlots } from "../src/services.ts";
import { runStep } from "../src/step.ts";
import { lockRun, readServicesWait, saveRun } from "../src/store.ts";
import { newWatch, pass } from "../src/watch.ts";
import { makeWorktree } from "../src/worktree.ts";
import { SERVICES_YAML, answered, clonedRepo, fakeClaude, fakeDocker, fakeGh, newRun, until } from "./fake-claude.ts";

const factory = readFactory(path.join(import.meta.dirname, "../factories/default"));

const GB = 1024 ** 3;

const SLOTS = path.join(homedir(), ".hive", "service-slots");

/** Has ~/.hive/service-slots hold `text` for one test, or be gone when it is null. */
function setSlots(t: TestContext, text: string | null): void {
  mkdirSync(path.dirname(SLOTS), { recursive: true });
  if (text === null) rmSync(SLOTS, { force: true });
  else writeFileSync(SLOTS, text);
  t.after(() => rmSync(SLOTS, { force: true }));
}

/** Each row is what ~/.hive/service-slots holds, or null with no file, the Mac's memory in GB, its slots, and the file's value that is named as wrong, if it is. */
const SLOTS_ROWS: [file: string | null, gb: number, slots: number, wrong: string | null][] = [
  [null, 16, 2, null],
  [null, 32, 6, null],
  [null, 64, 14, null],
  [null, 8, 1, null],
  [null, 4, 1, null],
  ["3\n", 16, 3, null],
  ["0", 16, 2, '"0"'],
  ["abc", 32, 6, '"abc"'],
  ["2.5", 16, 2, '"2.5"'],
  ["-1", 16, 2, '"-1"'],
  ["", 8, 1, '""'],
];

for (const [file, gb, slots, wrong] of SLOTS_ROWS) {
  test(`with ${file === null ? "no service-slots file" : `service-slots holding ${JSON.stringify(file)}`} on ${gb} GB, a Mac has ${slots} service slot${slots === 1 ? "" : "s"}${wrong === null ? "" : ", and the file is named as wrong"}`, (t) => {
    setSlots(t, file);
    const got = serviceSlots(gb * GB);
    assert.equal(got.slots, slots);
    if (wrong === null) assert.equal(got.wrong, undefined);
    else assert.equal(got.wrong, `~/.hive/service-slots holds ${wrong}, which isn't a whole number above 0, so hive takes ${slots} service slot${slots === 1 ? "" : "s"}, one for each 4 GB of this Mac's ${gb} GB above 8 GB, and never fewer than 1.`);
  });
}

test("hive reads the Mac's memory and its pressure from sysctl", (t) => {
  const docker = fakeDocker(t);
  docker.memory({ size: 32 * GB, pressure: 2 });
  assert.deepEqual(memoryHere(), { size: 32 * GB, pressure: "warning" });
  docker.memory({ pressure: 4 });
  assert.equal(memoryHere().pressure, "critical");
  setSlots(t, null);
  assert.equal(serviceSlots().slots, 6, "the default goes by what sysctl says");
});

/** A repo with services on origin, and a step of the default factory's that wants `wanted`, ready to run in it. */
function cardWithServices(t: TestContext, wanted: StepServices = "data") {
  const { checkout, commitToOrigin } = clonedRepo(t);
  commitToOrigin("hive.yaml", SERVICES_YAML);
  const step = { ...factory.steps.plan!, services: wanted };
  return { checkout, run: (folder = checkout, at = step) => runStep(factory, at, newRun("A card", folder)) };
}

const isUp = (calls: string[]) => calls.some((call) => call.includes(" up --wait "));

/** Each row is why a card with no stack up waits, how the test sets that, where it stands meanwhile, and how the test ends it. */
const WAITS: [why: string, set: (t: TestContext, docker: ReturnType<typeof fakeDocker>) => void, doing: string, end: (docker: ReturnType<typeof fakeDocker>) => void][] = [
  ["every slot is taken by another card's stack", (t, docker) => (setSlots(t, "1"), docker.stacks(["/elsewhere/other-card"])), "waiting for services, next in line", (docker) => docker.stacks([])],
  ["memory pressure is at warning", (t, docker) => (setSlots(t, null), docker.memory({ pressure: 2 })), "waiting for services, memory pressure is high", (docker) => docker.memory({ pressure: 1 })],
  ["memory pressure is critical", (t, docker) => (setSlots(t, null), docker.memory({ pressure: 4 })), "waiting for services, memory pressure is high", (docker) => docker.memory({ pressure: 1 })],
];

for (const [why, set, doing, end] of WAITS) {
  test(`a step that needs services waits before its stack comes up while ${why}, and starts once that is over`, async (t) => {
    const docker = fakeDocker(t);
    set(t, docker);
    const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Planned." })]);
    const { checkout, run } = cardWithServices(t);
    const ran = run();
    await until("it notes that it waits", () => readServicesWait(checkout)?.doing === doing);
    assert.equal(isUp(docker.calls()), false, "nothing comes up");
    assert.equal(claude.calls().length, 0, "no agent starts");
    end(docker);
    await ran;
    assert.ok(isUp(docker.calls()));
    assert.equal(claude.calls().length, 1);
    assert.equal(readServicesWait(checkout), null);
  });
}

/** Each row is how a card's stack is up already, by a test that has every slot taken by another card. */
const ALREADY_UP: [how: string, before: (docker: ReturnType<typeof fakeDocker>, checkout: string, step: () => Promise<unknown>) => Promise<void>][] = [
  ["a hive that was killed left it up", async (docker, checkout) => docker.stacks([checkout, "/elsewhere/other-card"])],
  [
    "the step before brought it up",
    async (docker, _, step) => {
      await step();
      docker.stacks([...docker.up(), "/elsewhere/other-card"]);
    },
  ],
];

for (const [how, before] of ALREADY_UP) {
  test(`a card whose stack is up, as when ${how}, doesn't wait for a slot`, async (t) => {
    const docker = fakeDocker(t);
    setSlots(t, "1");
    fakeClaude(t, [answered("s1", { status: "done", handoff: "Done." })]);
    const { checkout, run } = cardWithServices(t);
    await before(docker, checkout, () => run());
    await run(checkout, { ...factory.steps.review!, services: "all" });
    assert.ok(docker.calls().some((call) => call.endsWith(" up --wait db cache web")));
    assert.equal(readServicesWait(checkout), null);
  });
}

test("cards that wait get a slot in the order that they began to wait, and one whose hive has ended keeps no place", async (t) => {
  const docker = fakeDocker(t);
  setSlots(t, "1");
  docker.stacks(["/elsewhere/other-card"]);
  // A card whose hive has ended, which began to wait before the others.
  const line = path.join(homedir(), ".hive", "services-line");
  mkdirSync(line, { recursive: true });
  writeFileSync(path.join(line, "000000000000001-1-1"), JSON.stringify({ by: "0 gone", checkout: "/elsewhere/ended-card", state: "waiting" }));
  const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Planned." })]);
  const a = cardWithServices(t);
  const b = cardWithServices(t);
  const aRan = a.run();
  await until("a is next in line", () => readServicesWait(a.checkout)?.doing === "waiting for services, next in line");
  const bRan = b.run();
  await until("b is 2nd in line", () => readServicesWait(b.checkout)?.doing === "waiting for services, 2nd in line");
  docker.stacks([]);
  await aRan;
  assert.equal(claude.calls().length, 1, "only a has started");
  assert.deepEqual(docker.up(), [a.checkout]);
  await until("b is next in line, behind a's stack", () => readServicesWait(b.checkout)?.doing === "waiting for services, next in line");
  assert.equal(claude.calls().length, 1);
  docker.stacks([]);
  await bRan;
  assert.equal(claude.calls().length, 2);
});

test("while a card waits for services, the Herdr panel and the watch show where it stands, and once its stack is up they don't", async (t) => {
  fakeGh(t);
  const docker = fakeDocker(t);
  setSlots(t, "1");
  docker.stacks(["/elsewhere/other-card"]);
  fakeClaude(t, [answered("s1", { status: "done", handoff: "Planned." })]);
  const { checkout, run } = cardWithServices(t);
  const { folder } = makeWorktree(checkout, "A card");
  saveRun(newRun("A card", folder));
  t.after(lockRun(folder)!);
  const panel = () => cardsOf([folder]).cards.map(({ text }) => text);
  const watch = newWatch(checkout);
  const ran = run(folder);
  await until("it notes that it waits", () => readServicesWait(folder) !== null);
  assert.deepEqual(panel(), ["plan, waiting for services, next in line"]);
  assert.match((await pass(watch))[0]!.text, /^plan is waiting for services, next in line, since \d\d:\d\d$/);
  docker.stacks([]);
  await ran;
  assert.deepEqual(panel(), ["plan"]);
  assert.match((await pass(watch))[0]!.text, /^plan is running, since \d\d:\d\d$/);
});
