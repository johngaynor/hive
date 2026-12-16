import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { cardsOf } from "../herdr/mods/hive/cards.ts";
import { macs } from "../herdr/mods/hive/macs.ts";
import { lineOf } from "../herdr/mods/hive/tests.ts";
import { takeMachine } from "../src/line.ts";
import { lockRun, lockWatch, saveRun } from "../src/store.ts";
import { askMachines } from "../src/tests.ts";
import { newWatch, pass } from "../src/watch.ts";
import { makeWorktree } from "../src/worktree.ts";
import { CLI, repoWithFile, startTest, uses } from "./dispatching.ts";
import type { Started } from "./dispatching.ts";
import { commands, didOf, fakeGh, newRun, setEnv, until } from "./fake-claude.ts";
import { otherMachines } from "./fake-machines.ts";
import "./leftovers.ts";

test("the watch says where the tests run, or that they wait", async (t) => {
  const homes = otherMachines(t, ["mini", "studio"], 'until [ -e "$HOME/go" ]; do sleep 0.05; done');
  const { checkout } = repoWithFile(t);
  const card = makeWorktree(checkout, "A card");
  saveRun(newRun("A card", card.folder));
  t.after(lockRun(card.folder)!);
  const watch = newWatch(checkout);
  const stands = async () => (await pass(watch))[0]!.text;
  fakeGh(t);

  const free = ["mini", "studio"].map((name) => takeMachine(name, "/code/api")!);
  const tests = spawn(process.execPath, [CLI, "test"], { cwd: card.folder, stdio: "ignore" });
  const ended = once(tests, "close");
  const note = path.join(checkout, ".git/worktrees/a-card/hive-tests.txt");
  await until("the tests wait", () => existsSync(note));
  assert.match(await stands(), /^plan is waiting to run the tests, next in line, since \d\d:\d\d$/);
  free[1]!();
  await until("they run", () => readFileSync(note, "utf8").startsWith("running"));
  assert.match(await stands(), /^plan is running the tests on studio, since \d\d:\d\d$/);
  writeFileSync(path.join(homes.studio!, "go"), "");
  assert.equal((await ended)[0], 0);
  assert.match(await stands(), /^plan is running, since \d\d:\d\d$/);
});

test("the watch says which machines can't run the tests, and why, until they can", async (t) => {
  const broken = 'case "$machine" in off) [ -e "$HOME/back" ] || { echo "a warning"; echo "Operation timed out" >&2; exit 255; };; bare) printf "#!/bin/sh\\nexit 1\\n" > "$SHELL";; esac';
  const homes = otherMachines(t, ["off", "mini"], "exit 0", broken);
  fakeGh(t);
  const { checkout } = repoWithFile(t);
  let watch = newWatch(checkout);
  const says = async () => (await pass(watch)).map(({ card, text, needsYou }) => [card, text, needsYou]);
  const down = [["off", "can't run the tests: Operation timed out", true]];
  let did = ["off: Can't run the tests"];

  t.after(lockWatch(checkout)!);
  assert.deepEqual(await says(), down);
  assert.deepEqual(cardsOf([checkout]).watch!.needs, [{ kind: "machine", name: "off", text: "Operation timed out" }], "the panel has it too");
  assert.ok(!existsSync(path.join(homes.mini!, "hive-tests")), "asking takes no place in the queue");
  assert.deepEqual(await says(), down);
  watch = newWatch(checkout);
  assert.deepEqual(await says(), down);
  assert.deepEqual(didOf(checkout), did, "the Dashboard is told once, also when the watch starts again");
  writeFileSync(path.join(homes.off!, "back"), "");
  assert.deepEqual([await says(), await says()], [[], []]);
  assert.deepEqual(didOf(checkout), did = [...did, "off: Can run the tests again"]);
  rmSync(path.join(homes.off!, "back"));
  assert.deepEqual(await says(), down);
  setEnv(t, "HIVE_TESTS_ON", "mini");
  assert.deepEqual(await says(), []);
  assert.deepEqual(didOf(checkout), [...did, "off: Can't run the tests"], "no one knows whether a machine that isn't asked can again");
  commands(t, { git: 'case "$machine" in mini) echo "xcrun: error: invalid active developer path" >&2; echo "More." >&2; exit 1;; esac; PATH="${PATH#*:}" exec git "$@"' });
  assert.deepEqual(await says(), [["mini", "can't run the tests: git doesn't work: xcrun: error: invalid active developer path", true]]);
  setEnv(t, "HIVE_TESTS_ON", "bare");
  assert.deepEqual(await says(), [["bare", "can't run the tests: just isn't installed, or isn't on the PATH of a login shell", true]]);
});

test("the panel says which machines are running tests, idle, or can't be reached", async (t) => {
  const homes = otherMachines(t, ["mini", "studio", "off"], 'until [ -e "$HOME/go" ]; do sleep 0.05; done', '[ "$machine" != off ] || { echo "Operation timed out" >&2; exit 255; }');
  const says = async () => (await macs()).map(({ name, state, text }) => `${name} is ${state}: ${text}`);
  const off = "off is unreachable: can't run the tests: Operation timed out";
  writeFileSync(path.join(homes.studio!, "load"), "9.00");
  const dead = path.join(homes.studio!, "hive-tests/1-1"); // As a power cut leaves a run.
  mkdirSync(dead, { recursive: true });
  writeFileSync(path.join(dead, "holder"), "1 some time ago\n");
  assert.deepEqual(await says(), ["mini is idle: idle", "studio is idle: idle", off]);

  const ended = once(spawn(process.execPath, [CLI, "test"], { cwd: repoWithFile(t).checkout, stdio: "ignore" }), "close");
  await until("only mini has the run", async () => (await says()).join() === ["mini is running: running tests", "studio is idle: idle", off].join());
  writeFileSync(path.join(homes.mini!, "go"), "");
  assert.equal((await ended)[0], 0);
  assert.deepEqual(await says(), ["mini is idle: idle", "studio is idle: idle", off]);
});

test("with no other machine named, the panel says that this computer is in use while tests run here, and the runs still go at once", async (t) => {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-home-")));
  t.after(() => rmSync(home, { recursive: true }));
  setEnv(t, "HOME", home);
  setEnv(t, "HIVE_TESTS_ON", undefined);
  commands(t, { just: "touch began; until [ -e go ]; do sleep 0.05; done" });
  const began = ({ checkout }: Started) => existsSync(path.join(checkout, "began"));
  const goOn = ({ checkout }: Started) => writeFileSync(path.join(checkout, "go"), "");
  const here = () => lineOf([]).rows[0]!;
  assert.deepEqual([here().state, here().since], ["idle", null]);

  const first = startTest(t);
  await until("this computer is in use", () => here().state === "busy");
  assert.deepEqual([here().text, here().more], [path.basename(first.checkout), `${path.basename(first.checkout)}, in ${first.checkout}`]);
  assert.ok(here().since! > Date.now() - 60_000);
  await until("the first runs", () => began(first));
  const second = startTest(t);
  await until("the second runs, and doesn't wait", () => began(second));
  const bothRan = Date.now();
  goOn(first);
  assert.equal(await first.ended, 0);
  await until("this computer is in use by the second", () => here().more === `${path.basename(second.checkout)}, in ${second.checkout}`);
  assert.ok(here().state === "busy" && here().since! <= bothRan, "since it began, and not since the first ended");
  goOn(second);
  assert.equal(await second.ended, 0);
  assert.equal(here().state, "idle");
  assert.deepEqual(uses().map(({ waited }) => waited), [0, 0]);
});

test("the panel gets how busy each machine's processors and memory are, and one whose tools say nothing still stands as idle, while the watch asks for none", async (t) => {
  otherMachines(t, ["mini", "bare", "off"], "exit 0", '[ "$machine" != off ] || { echo "Operation timed out" >&2; exit 255; }');
  // As a machine of a kind that hive has no tools for.
  commands(t, { uname: '[ "$machine" != bare ] || { echo Plan9; exit; }; exec /usr/bin/uname "$@"' });
  const [mini, bare, off] = await macs(true);
  const { cpu, memory, pressure } = mini!.reading!;
  assert.deepEqual([mini!.state, bare!.state, off!.state], ["idle", "idle", "unreachable"]);
  assert.ok(cpu >= 0 && cpu <= 100 && memory > 0 && memory <= 100, `${cpu}% and ${memory}% are no shares`);
  assert.ok(process.platform === "darwin" ? ["normal", "warning", "critical"].includes(pressure!) : pressure === null);
  assert.deepEqual([bare!.reading, off!.reading], [null, null]);
  assert.deepEqual((await macs()).map(({ reading }) => reading), [undefined, undefined, undefined], "none unless asked");
  assert.ok((await askMachines()).every((asked) => !("readings" in asked)), "the watch asks for none");
});
