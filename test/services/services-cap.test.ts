// Starts hive: none
import assert from "node:assert/strict";
import { existsSync, mkdirSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { cardsOf } from "../../herdr/mods/hive/cards.ts";
import { readFactory } from "../../src/factory/factory.ts";
import type { StepServices } from "../../src/factory/factory.ts";
import { memoryHere, serviceSlots } from "../../src/services/services.ts";
import { runStep } from "../../src/card/step.ts";
import { readServicesWait } from "../../src/services/wait.ts";
import { lockRun, readRun, saveRun } from "../../src/card/run-file.ts";
import { newWatch, pass } from "../../src/watch/watch.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { fileOf } from "../../src/git/git.ts";
import { END } from "../../src/factory/factory.ts";
import type { Handoff } from "../../src/card/run-types.ts";
import { expanded } from "../../src/factory/expand.ts";
import { sharedDefault, strict } from "../factory/imports-shared.ts";
import { FACTORY, SERVICES_YAML, answered, clonedRepo, copyOfFactory, didOf, fakeClaude, fakeDocker, fakeGh, newRun, until } from "../fake-claude.ts";
import { handoff } from "../fake-watch.ts";

const factory = readFactory(FACTORY);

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

/** A repo with services on origin, and a step of the test factory's that wants `wanted`, ready to run in it. */
function cardWithServices(t: TestContext, wanted: StepServices = "data") {
  const { checkout, commitToOrigin } = clonedRepo(t);
  commitToOrigin("hive.yaml", SERVICES_YAML);
  const step = { ...factory.steps.plan!, services: wanted };
  return { checkout, run: (folder = checkout, at = step) => runStep(factory, at, newRun("A card", folder)) };
}

const isUp = (calls: string[]) => calls.some((call) => call.includes(" up --wait "));

/** A card of the repo in `checkout`, in a worktree of its own, whose run has got as far as `handoffs` and was last saved `minutesAgo`. By default it ended after pr, which keeps its stack up. */
function endedCard(checkout: string, title: string, { minutesAgo = 0, handoffs = [handoff("pr", END)] }: { minutesAgo?: number; handoffs?: Handoff[] } = {}): string {
  const { folder } = makeWorktree(checkout, title);
  saveRun({ ...newRun(title, folder), handoffs });
  const at = new Date(Date.now() - minutesAgo * 60_000);
  utimesSync(fileOf(folder), at, at);
  return folder;
}

/** Each row is why a card with no stack up waits, how the test sets that, where it stands meanwhile, and how the test ends it. Nothing is brought down while it waits. */
const WAITS: [why: string, set: (t: TestContext, docker: ReturnType<typeof fakeDocker>, checkout: string) => void, doing: string, end: (docker: ReturnType<typeof fakeDocker>) => void][] = [
  ["every slot is taken by another card's stack", (t, docker) => (setSlots(t, "1"), docker.stacks(["/elsewhere/other-card"])), "waiting for services, next in line", (docker) => docker.stacks([])],
  [
    "every slot is taken by the stack of a card that a hive runs, whose run ended after a step that keeps it",
    (t, docker, checkout) => {
      setSlots(t, "1");
      const running = endedCard(checkout, "Running card");
      t.after(lockRun(running)!);
      docker.stacks([running]);
    },
    "waiting for services, next in line",
    (docker) => docker.stacks([]),
  ],
  [
    "every slot is taken by the stack of a card whose run asked something after a step that keeps it",
    (t, docker, checkout) => (setSlots(t, "1"), docker.stacks([endedCard(checkout, "Asking card", { handoffs: [handoff("pr", null, { needsHuman: true })] })])),
    "waiting for services, next in line",
    (docker) => docker.stacks([]),
  ],
  ["memory pressure is at warning", (t, docker) => (setSlots(t, null), docker.memory({ pressure: 2 })), "waiting for services, memory pressure is high", (docker) => docker.memory({ pressure: 1 })],
  ["memory pressure is critical", (t, docker) => (setSlots(t, null), docker.memory({ pressure: 4 })), "waiting for services, memory pressure is high", (docker) => docker.memory({ pressure: 1 })],
  [
    "memory pressure is at warning, with a slot free and the other held by a kept stack",
    (t, docker, checkout) => (setSlots(t, "2"), docker.stacks([endedCard(checkout, "Kept card")]), docker.memory({ pressure: 2 })),
    "waiting for services, memory pressure is high",
    (docker) => docker.memory({ pressure: 1 }),
  ],
];

for (const [why, set, doing, end] of WAITS) {
  test(`a step that needs services waits before its stack comes up while ${why}, and starts once that is over`, async (t) => {
    const docker = fakeDocker(t);
    const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Planned." })]);
    const { checkout, run } = cardWithServices(t);
    set(t, docker, checkout);
    const ran = run();
    await until("it notes that it waits", () => readServicesWait(checkout)?.doing === doing);
    assert.equal(isUp(docker.calls()), false, "nothing comes up");
    assert.equal(docker.calls().some((call) => call.endsWith(" down -v")), false, "nothing is brought down");
    assert.equal(claude.calls().length, 0, "no agent starts");
    end(docker);
    await ran;
    assert.ok(isUp(docker.calls()));
    assert.equal(claude.calls().length, 1);
    assert.equal(readServicesWait(checkout), null);
  });
}

test("with every slot taken, kept stacks among them, a card that needs services doesn't wait: hive brings down the kept stack whose run ended longest ago, with its volumes, and the Services tile says for which card", async (t) => {
  const docker = fakeDocker(t);
  setSlots(t, "2");
  const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Planned." })]);
  const { checkout, run } = cardWithServices(t);
  const older = endedCard(checkout, "Older card", { minutesAgo: 60 });
  const newer = endedCard(checkout, "Newer card", { minutesAgo: 5 });
  writeFileSync(path.join(older, ".hive-services.env"), "DB_HOST=127.0.0.1\nDB_PORT=55001\n");
  docker.stacks([newer, older]);
  let done = false;
  let waited = false;
  let up: string[] = [];
  const ran = run().finally(() => (done = true));
  try {
    await until("it has run", () => {
      waited ||= readServicesWait(checkout) !== null;
      return done;
    });
    up = docker.up();
  } finally {
    docker.stacks([]); // So that a card that waits after all ends.
    await ran;
  }
  assert.equal(waited, false, "it never noted that it waits");
  const calls = docker.calls().filter((call) => call.endsWith(" down -v") || call.includes(" up --wait "));
  assert.deepEqual(
    calls.map((call) => (call.endsWith(" down -v") ? call : `up ${call.split(" up --wait ")[1]}`)),
    ["compose -p hive-older-card down -v", "up db cache"],
  );
  assert.deepEqual(up, [newer, checkout], "the newer kept stack stays up beside the card's own");
  assert.equal(existsSync(path.join(older, ".hive-services.env")), false, "the file goes with its stack");
  assert.equal(claude.calls().length, 1);
  assert.deepEqual(didOf(checkout), [`older-card: Brought down its services, hive-older-card, so that ${path.basename(checkout)} could have its slot`]);
});

test("a card that waits for a slot leaves a kept stack up while its card's factory isn't expanded, with nothing fetched, and gets its slot once the factory is", async (t) => {
  const docker = fakeDocker(t);
  setSlots(t, "1");
  fakeClaude(t, [answered("s1", { status: "done", handoff: "Planned." })]);
  const { repo, sha, kept: fetched } = sharedDefault(t, () => {}, { ownHome: false });
  const { checkout, run } = cardWithServices(t);
  const kept = endedCard(checkout, "Kept card");
  const extending = strict(copyOfFactory(t), sha);
  saveRun({ ...readRun(kept)!, factory: extending });
  docker.stacks([kept]);
  renameSync(repo, `${repo}.away`);
  const ran = run();
  const downs = () => docker.calls().filter((call) => call.endsWith(" down -v"));
  try {
    await until("it notes that it waits", () => readServicesWait(checkout)?.doing === "waiting for services, next in line");
    assert.deepEqual([downs(), fetched()], [[], []]);
    renameSync(`${repo}.away`, repo);
    expanded(extending); // As a pass of the watch does.
    await until("the kept stack is down", () => downs().length > 0);
  } finally {
    docker.stacks([]); // So that a card that waits after all ends.
    await ran;
  }
  assert.deepEqual(downs(), ["compose -p hive-kept-card down -v"]);
});

/** Each row is how a card's stack is up already, and takes the one slot that there is. */
const ALREADY_UP: [how: string, before: (docker: ReturnType<typeof fakeDocker>, checkout: string, step: () => Promise<unknown>) => Promise<void>][] = [
  [
    "a hive that was killed left it up",
    async (docker, checkout) => {
      docker.stacks([checkout]);
      writeFileSync(path.join(checkout, ".hive-services.env"), "DB_HOST=localhost\nDB_PORT=55001\n");
    },
  ],
  ["the step before brought it up", async (_, __, step) => void (await step())],
];

for (const [how, before] of ALREADY_UP) {
  test(`a card whose stack is up, as when ${how}, doesn't wait for a slot, and keeps its slot as it brings up other services, ahead of a card that waits`, async (t) => {
    const docker = fakeDocker(t);
    setSlots(t, "1");
    const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Done." })]);
    const { checkout, run } = cardWithServices(t);
    await before(docker, checkout, () => run());
    const other = cardWithServices(t);
    const otherRan = other.run();
    try {
      await until("the other card is next in line", () => readServicesWait(other.checkout)?.doing === "waiting for services, next in line");
      const calls = claude.calls().length;
      await run(checkout, { ...factory.steps.review!, services: "all" });
      assert.ok(docker.calls().some((call) => call.endsWith(" up --wait db cache web")));
      assert.equal(readServicesWait(checkout), null);
      assert.ok(docker.lineAtDown().some((one) => one.checkout === checkout && one.state === "starting"), "it is in the line as its stack is down, so that no card takes its slot meanwhile");
      assert.equal(claude.calls().length, calls + 1, "only this card's agent has started");
      assert.deepEqual(docker.up(), [checkout]);
      assert.equal(readServicesWait(other.checkout)?.doing, "waiting for services, next in line");
    } finally {
      docker.stacks([]); // So that the other card doesn't wait on in the tests after this one.
      await otherRan;
    }
    assert.deepEqual(docker.up(), [other.checkout]);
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
