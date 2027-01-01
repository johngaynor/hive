// Starts hive: dispatcher, worker, test
// Runs of a test area that the repo's hive.yaml pins to one machine, by itself or
// as part of a wider run: they go only to that one, before the others that wait,
// and fail when it can't take them. Also the runs that aren't pinned, which that
// machine gets for 24 hours only when no other one could take them.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { git } from "../../src/git/git.ts";
import { asText, dispatcherFile } from "../../src/runner/reach.ts";
import type { Line } from "../../src/runner/reach.ts";
import { standsHere } from "../../src/runner/stands.ts";
import { AGAIN, LOST, NAMED, PINNED_AREA, SAYS_SHARD, SAYS_WITHOUT, WAITS, bothIdle, cardAt, countedBefore, dispatchHere, dispatcherIn, finish, hasBegun, hiveTest, isGoing, letEnd, otherComputer, ownHome, pinnedRepo, pinsTo, portOf, repoWithFile, runsOn, shardsIn, startNamed, startTest, startWorker, startedBy, statuses, test, tokenOf, until, uses, withoutIn } from "../dispatching.ts";
import type { Computer, Dispatching, Named, Started } from "../dispatching.ts";
import { remember } from "../leftovers.ts";
import { OLDER, SIGN, png, saidOf, screensOf, withOlder } from "../pictures-made.ts";
import { BACK, FAILS, MINUTE, REASON, base64, nameThisMac, out, put, ranOn, sent, standIn, startAll, stop, untilAsked } from "./dispatcher-shared.ts";
import { DAY, isFree, sceneOf, standOf } from "./rent-level-shared.ts";
import type { Scene, Working } from "./rent-level-shared.ts";

/** Starts a dispatcher whose files `off`, `held` and `tiers` have what `files` says from the start. */
async function dispatcherWith(t: TestContext, just: string, files: Record<string, string> = {}): Promise<Dispatching> {
  const home = ownHome(t, just);
  const folder = path.join(home, ".hive/dispatcher");
  mkdirSync(folder, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(folder, name), text);
  return dispatcherIn(home);
}

/** Has a worker of that name on another computer join the dispatcher, and waits until it takes runs. */
async function joins(t: TestContext, { home, said }: Pick<Dispatching, "home" | "said">, name: string): Promise<Computer> {
  const computer = otherComputer(t, tokenOf(home));
  startWorker(computer, portOf(home), name);
  await until(`${name} takes runs`, () => said().includes(`${name}: takes runs.\n`));
  return computer;
}

const startPinned = (t: TestContext, machine: string, name: string) => ({ name, ...startTest(t, pinnedRepo(t, machine, name).checkout, PINNED_AREA) });

test("a run of an area that is pinned to this Mac goes only there, though a machine of a lower tier is free, waits while this Mac has a run, and does so too once the dispatcher has started again", async (t) => {
  const first = await dispatcherWith(t, NAMED, { tiers: "2 this Mac\n" });
  const { home } = first;
  await until("this Mac takes runs", () => first.said().includes("this Mac: takes runs.\n"));
  const mini = await joins(t, first, "mini");
  const a = startPinned(t, "this Mac", "a");
  await until("a runs on this Mac", () => hasBegun(home, "a"));
  assert.ok(a.said().startsWith(pinsTo("this Mac")), a.said());
  const b = startPinned(t, "this Mac", "b");
  await until("b waits", () => b.said() === `${pinsTo("this Mac")}${WAITS}`);
  await untilAsked();
  assert.equal((await standsHere())!.machines.find(({ name }) => name === "mini")?.state, "idle");
  assert.deepEqual([hasBegun(home, "b"), statuses(home)], [false, ["running", "waiting"]]);

  const port = portOf(home);
  await stop(first);
  await until("both wait for the dispatcher", () => [a, b].every(({ said }) => said().endsWith(LOST)));
  rmSync(path.join(home, "a"));
  const again = await dispatcherIn(home, port);
  await until("both are back, and mini is free", async () => [a, b].every(({ said }) => said().includes(AGAIN)) && again.said().includes("mini: takes runs.\n"));
  await until("one of them runs on this Mac", () => ["a", "b"].some((name) => hasBegun(home, name)));
  await untilAsked();
  assert.deepEqual(statuses(home).sort(), ["running", "waiting"]);
  for (const { name } of [a, b]) letEnd(home, name);
  for (const { ended, said } of [a, b]) assert.equal(await ended, 0, said());
  assert.deepEqual(["a", "b"].map((name) => hasBegun(mini.home, name)), [false, false]);
});

test("a run of the folder that holds a pinned area goes as two, the pinned one only to its machine, and only the tests of the other get TEST_WITHOUT with that area", async (t) => {
  const dispatcher = await dispatcherWith(t, SAYS_WITHOUT);
  const { home, said } = dispatcher;
  await until("this Mac takes runs", () => said().includes("this Mac: takes runs.\n"));
  const mini = await joins(t, dispatcher, "mini");
  const { status, stdout, stderr } = hiveTest(pinnedRepo(t, "mini").checkout, "herdr");
  assert.equal(status, 0, stdout + stderr);
  assert.ok(stderr.startsWith(pinsTo("mini")), stderr);
  const pinned = `${PINNED_AREA}: none`;
  assert.ok(withoutIn(mini.home).includes(pinned), "the pinned one ran on mini");
  assert.deepEqual([home, mini.home].flatMap(withoutIn).sort(), [pinned, `herdr: ${PINNED_AREA}`]);
  assert.deepEqual(statuses(home), ["passed", "passed"]);
});

/** What hive test says when the rest goes as 2 shards, and when no earlier run of it counts. */
const IN_2 = "The tests run as 2 shards, by how long they took before, and what they print shows once all have ended.";
const NONE_COUNTED = "The other tests run as one, since hive has counted no run of these tests that passed, so it can't tell how long they take.";

/** What hive test says before IN_2 when it estimated the seconds. */
const estimates = (seconds: number) => `hive has counted no run of these tests that passed, so it estimates ${seconds} seconds, by test/times.txt.`;

/** A test/times.txt that gives the pinned area three times the seconds of all the other files, which are 100. */
const LIST = `5.0 test/card/b.test.ts\n5.0 test/herdr/d.test.ts\n300.0 test/${PINNED_AREA}.test.ts\n15.0 test/runner/a.test.ts\n75.0 test/watch/c.test.ts\n`;

/** Each row is the areas that hive test is given, and those of them that the rest has. Then the earlier run of the rest's areas that hive has counted, which passed as one: how many seconds it took, and the areas that it left out. Then the TEST_SHARD of each run that the rest goes as, and what hive test says of that. Then the text of test/times.txt in the checkout, and how many seconds a run of all the tests but the pinned area took that is in the history too, when there is either. */
const REST: [what: string, asked: string[], rest: string[], seconds: number, without: string[] | undefined, shards: string[], says: string[], times?: string, all?: number][] = [
  ["took 149 seconds without the pinned area", ["herdr", "runner", "card"], ["herdr", "runner", "card"], 149, [PINNED_AREA], ["none"], []],
  ["took 150 seconds without the pinned area", ["herdr", "runner", "card"], ["herdr", "runner", "card"], 150, [PINNED_AREA], ["1/2", "2/2"], [IN_2]],
  ["took 150 seconds with the pinned area", ["herdr", "runner", "card"], ["herdr", "runner", "card"], 150, undefined, ["none"], [NONE_COUNTED]],
  ["took 150 seconds beside the pinned area, which it left out", [PINNED_AREA, "runner", "card"], ["runner", "card"], 150, [PINNED_AREA], ["1/2", "2/2"], [IN_2]],
  ["took 150 seconds beside the pinned area, which it wasn't told to leave out", [PINNED_AREA, "runner", "card"], ["runner", "card"], 150, undefined, ["none"], [NONE_COUNTED]],
  ["took 600 seconds without the pinned area, with one listed file beside that one's", ["herdr", "runner"], ["herdr", "runner"], 600, [PINNED_AREA], ["none"], [], `1.0 test/${PINNED_AREA}.test.ts\n300.0 test/runner/a.test.ts\n`],
  ["took 600 seconds without the pinned area, with no listed file but that one's", ["herdr"], ["herdr"], 600, [PINNED_AREA], ["none"], [], `1.0 test/${PINNED_AREA}.test.ts\n`],
  ["took 100 seconds with the pinned area, and are estimated at 150.5 without it", ["herdr", "runner", "card"], ["herdr", "runner", "card"], 100, undefined, ["1/2", "2/2"], [estimates(151), IN_2], LIST, 602],
];

for (const [what, asked, rest, seconds, without, shards, says, times, all] of REST) {
  test(`with test-shards: 2 and 2 idle machines, a run of areas that hold a pinned one, and that ${what}, hands that in once, only to its machine, and the rest as ${shards.length === 1 ? "one" : "2 shards"}, which leaves it out`, async (t) => {
    const dispatcher = await dispatcherWith(t, `${SAYS_SHARD}\n${SAYS_WITHOUT}`);
    const { home } = dispatcher;
    const mini = await joins(t, dispatcher, "mini");
    countedBefore(seconds, rest, without);
    if (all !== undefined) countedBefore(all, [], [PINNED_AREA], undefined, { adds: true });
    const earlier = uses().length;
    const { checkout } = repoWithFile(t, 2, "mini");
    if (times !== undefined) {
      mkdirSync(path.join(checkout, "test"));
      writeFileSync(path.join(checkout, "test/times.txt"), times);
    }
    await until("both machines are idle", bothIdle);
    const { status, stdout, stderr } = hiveTest(checkout, ...asked);
    assert.equal(status, 0, stdout + stderr);
    assert.ok(stderr.startsWith(pinsTo("mini")), stderr);
    assert.deepEqual(stderr.match(/^(The (other )?tests run as|hive has counted) .*$/gm) ?? [], says);
    const pinned = `${PINNED_AREA}: none`;
    assert.ok(withoutIn(mini.home).includes(pinned), "the pinned one ran on mini");
    assert.deepEqual([home, mini.home].flatMap(withoutIn).sort(), [pinned, ...shards.map(() => `${rest.join(" ")}: ${PINNED_AREA}`)].sort());
    assert.deepEqual([home, mini.home].flatMap(shardsIn).sort(), ["none", ...shards].sort(), "the pinned one is no shard");
    assert.deepEqual(statuses(home), ["passed", ...shards.map(() => "passed")]);
    const counted = uses().slice(earlier).filter((use) => use.areas?.join() !== PINNED_AREA);
    assert.deepEqual(counted.map(({ areas, without, shard = "none" }) => [areas, without, shard]).sort((a, b) => String(a[2]).localeCompare(String(b[2]))), shards.map((shard) => [rest, [PINNED_AREA], shard]), "the history has the rest as the next run looks it up");
    const heading = `${PINNED_AREA} on mini:\n`;
    assert.ok(stdout.startsWith(heading) && stdout.split(heading).length === 2, `it is printed once, before the rest: ${stdout}`);
  });
}

/** Each row is the areas of a new run that holds no pinned area, in a repo that has one, the TEST_SHARD of each run that it goes as, and what hive test says of that. */
const NOT_HELD: [what: string, areas: string[], shards: string[], says: string[]][] = [
  ["areas beside the pinned one, which are estimated without it at 160 seconds,", ["runner", "card"], ["1/2", "2/2"], [estimates(160), IN_2]],
  ["an area inside the pinned one, whose files count for no estimate,", [`${PINNED_AREA}/deep`], ["none"], [NONE_COUNTED.replace("other ", "")]],
];

for (const [what, areas, shards, says] of NOT_HELD) {
  test(`with test-shards: 2 and 2 idle machines, a new run of ${what} goes as ${shards.length === 1 ? "one" : "2 shards"}, and leaves no area out`, async (t) => {
    const dispatcher = await dispatcherWith(t, `${SAYS_SHARD}\n${SAYS_WITHOUT}`);
    const { home } = dispatcher;
    const mini = await joins(t, dispatcher, "mini");
    countedBefore(800, [], [PINNED_AREA]);
    const { checkout } = repoWithFile(t, 2, "mini");
    mkdirSync(path.join(checkout, "test"));
    writeFileSync(path.join(checkout, "test/times.txt"), `${LIST}50.0 test/${PINNED_AREA}/deep.test.ts\n`);
    await until("both machines are idle", bothIdle);
    const { status, stdout, stderr } = hiveTest(checkout, ...areas);
    assert.equal(status, 0, stdout + stderr);
    assert.deepEqual(stderr.match(/^(The (other )?tests run as|hive has counted) .*$/gm) ?? [], says);
    assert.deepEqual([home, mini.home].flatMap(shardsIn).sort(), shards);
    assert.deepEqual([home, mini.home].flatMap(withoutIn), shards.map(() => `${areas.join(" ")}: none`));
  });
}

test("a run of all the tests has its pinned area start on its machine, which is free and in the lowest tier, and the rest on another that is free", async (t) => {
  const dispatcher = await dispatcherWith(t, `${SAYS_WITHOUT}\n${NAMED}`, { tiers: "2 mini\n" });
  const { home, said } = dispatcher;
  await until("this Mac takes runs", () => said().includes("this Mac: takes runs.\n"));
  const mini = await joins(t, dispatcher, "mini");
  const run = startTest(t, pinnedRepo(t, "this Mac").checkout);
  await until("both parts run", () => [home, mini.home].every((one) => hasBegun(one, "pinned")));
  assert.deepEqual([home, mini.home].map(withoutIn), [[`${PINNED_AREA}: none`], [`all: ${PINNED_AREA}`]]);
  for (const one of [home, mini.home]) letEnd(one, "pinned");
  assert.equal(await run.ended, 0, run.said());
});

test("a wider run fails and cancels the rest, which runs on another machine, once its pinned area can't run on its own", async (t) => {
  const dispatcher = await dispatcherWith(t, NAMED);
  const { home, said } = dispatcher;
  await until("this Mac takes runs", () => said().includes("this Mac: takes runs.\n"));
  const mini = await joins(t, dispatcher, "mini");
  const a = startPinned(t, "mini", "a");
  await until("a runs on mini", () => hasBegun(mini.home, "a"));
  const b = startTest(t, pinnedRepo(t, "mini", "b").checkout, "herdr");
  await until("the rest of b runs on this Mac, and its pinned area waits", () => hasBegun(home, "b") && statuses(home).includes("waiting"));
  await until("hive test has noted both", () => b.doing() === "running the tests in 2 runs, on this Mac, with 1 waiting");
  const rest = startedBy(home, "b");
  writeFileSync(path.join(home, ".hive/dispatcher/off"), "mini\n");
  assert.equal(await b.ended, 1);
  assert.ok(b.said().endsWith("The tests couldn't be run.\nmini: it is switched off. hive machine on mini switches it on.\n"), b.said());
  await until("the tests of the rest have stopped", () => !isGoing(rest));
  await until("the rest is cancelled", () => statuses(home).includes("cancelled"));
  assert.deepEqual(statuses(home).sort(), ["cancelled", "failed", "running"]);
  letEnd(mini.home, "a");
  assert.equal(await a.ended, 0, a.said());
});

/** Tests that make 3 pictures, of which the pinned area and the rest have one name in common, and another but for capitals. Those of the area end only once there is a file "go" in the home folder, when that has a file "waits". The rest fails. */
const MAKES = `shift
cd "\${HIVE_TESTS_PICTURES:?}" || exit 9
makes() { { ${SIGN}; printf %s "$1"; } > "$2"; }
if [ "$*" = ${PINNED_AREA} ]; then
  for name in logo same CASE; do makes "$name of the area" $name.png; done
  [ ! -e "$HOME/waits" ] || until [ -e "$HOME/go" ]; do sleep 0.05; done
else
  for name in page same case; do makes "$name of the rest" $name.png; done
  printf 'failed one\\n' >> "$HIVE_TESTS_REPORT"
  exit 3
fi`;

/** Each row is the machine that the area is pinned to, and the machines that run.json then names. Only mini has its tests end last. */
const BOTH_MAKE: [pin: "mini" | "this Mac", machines: string[]][] = [
  ["mini", ["mini", "this Mac"]],
  ["this Mac", ["this Mac"]],
];

for (const [pin, machines] of BOTH_MAKE) {
  test(`the pictures of an area that is pinned to ${pin} and those of the rest, which fails on this Mac, are all in .hive-screens/, and of two with the same name the area's is kept`, async (t) => {
    const dispatcher = await dispatcherWith(t, MAKES);
    const { home, said } = dispatcher;
    await until("this Mac takes runs", () => said().includes("this Mac: takes runs.\n"));
    const mini = pin === "mini" ? await joins(t, dispatcher, "mini") : null;
    if (mini !== null) put(mini.home, "waits");
    const { checkout } = repoWithFile(t, undefined, pin);
    if (mini !== null) writeFileSync(path.join(checkout, "new"), "");
    const run = startTest(t, checkout);
    if (mini !== null) {
      await until("the rest has ended", () => run.said().includes("The other tests failed on this Mac.\n"));
      put(mini.home, "go");
    }
    assert.equal(await run.ended, 3, run.said());
    assert.deepEqual(statuses(home).sort(), ["failed", "passed"]);
    const kept = { "CASE.png": "CASE of the area", "logo.png": "logo of the area", "page.png": "page of the rest", "same.png": "same of the area" };
    assert.deepEqual(readdirSync(screensOf(checkout)).sort(), [...Object.keys(kept), "run.json"].sort());
    for (const [name, text] of Object.entries(kept)) assert.ok(readFileSync(path.join(screensOf(checkout), name)).equals(png(text)), name);
    const { made, ...of } = JSON.parse(readFileSync(path.join(screensOf(checkout), "run.json"), "utf8")) as { made: string };
    assert.deepEqual(of, { commit: git(checkout, "rev-parse", "HEAD"), uncommitted: mini !== null, machines });
    const same = (name: string) => `Left out of the pictures of The other tests: ${name}, since another picture has the same name`;
    assert.deepEqual(saidOf(run.said()), ["The tests made 4 pictures, which are in .hive-screens/.", same("case.png"), same("same.png")]);
  });
}

const NEW = sent("new.png", png("new"));
const ONE = "The tests made 1 picture, which is in .hive-screens/.";
const cantSend = (why: string) => out(`\x1eno-pictures\n${base64(why)}\n\x1e`);
const UNSAVED = "The pictures of the tests couldn't be kept: ";

/** Each row is how the rest of a run goes once its pinned area has passed, the lines that tell it, or null when hive test is stopped in place of that, the code that hive test exits with, what is in .hive-screens/ after it, and what is said of pictures, but for why they couldn't be saved. Then what the pinned area sends, when that isn't a picture, and whether .hive-screens/ can't be written. */
const REST_ENDS: [what: string, rest: Line[] | null, code: number, there: string[], says: string[], area?: Line[], isShut?: boolean][] = [
  ["hive ended for taking too long", [{ code: 1, overdue: true }], 1, OLDER, []],
  ["couldn't be run", [{ failed: "It was cancelled." }], 1, OLDER, []],
  ["is stopped", null, 1, OLDER, []],
  ["passed, with pictures that couldn't be sent,", [cantSend("it is full"), { code: 0 }], 0, ["new.png", "run.json"], [ONE, "The pictures of The other tests couldn't be kept: it is full."]],
  ["passed, where neither could send its pictures,", [cantSend("it is full"), { code: 0 }], 0, OLDER, [`The pictures of ${PINNED_AREA} couldn't be kept: it is shut.`, "Nor could those of 1 more run."], [cantSend("it is shut")]],
  ["passed, where the pictures can't be saved,", [cantSend("it is full"), { code: 0 }], 0, OLDER, [UNSAVED], NEW, true],
];

for (const [what, rest, code, there, says, area = NEW, isShut = false] of REST_ENDS) {
  test(`a run whose pinned area has made pictures and whose rest ${what} leaves ${there.join(" and ")} in .hive-screens/`, async (t) => {
    let rests: ServerResponse | undefined;
    const answers = (answer: ServerResponse, { method, url }: IncomingMessage) => {
      if (method !== "POST") return void answer.end();
      const isPinned = new URLSearchParams(url!.split("?")[1]).has("pinned");
      answer.write(asText({ running: true, on: isPinned ? "mini" : "studio" }));
      if (isPinned) answer.end([...area, { code: 0 } as Line].map(asText).join(""));
      else rests = answer;
    };
    await standIn(t, asText({ waiting: true }), answers, () => ({ "x-run": "7", "x-areas": "yes", "x-pinned": "yes", "x-without": "yes", "x-pictures": "yes" }));
    const checkout = withOlder(repoWithFile(t, undefined, "mini").checkout);
    if (isShut) {
      assert.notEqual(process.getuid!(), 0, "root could write it all the same");
      chmodSync(screensOf(checkout), 0o555);
    }
    try {
      const run = startTest(t, checkout);
      await until("the pinned area has passed, and the rest is handed in", () => run.said().includes(`${PINNED_AREA} passed on mini.\n`) && rests !== undefined);
      if (rest === null) run.process.kill("SIGINT");
      else rests!.end(rest.map(asText).join(""));
      assert.equal(await run.ended, code, run.said());
      assert.deepEqual(readdirSync(screensOf(checkout)).sort(), there);
      if (there === OLDER) for (const name of OLDER) assert.equal(readFileSync(path.join(screensOf(checkout), name), "utf8"), "old");
      else assert.deepEqual((JSON.parse(readFileSync(path.join(screensOf(checkout), "run.json"), "utf8")) as { machines: string[] }).machines, ["mini", "studio"]);
      assert.deepEqual(saidOf(run.said()).map((line) => (line.startsWith(UNSAVED) ? UNSAVED : line)), says);
    } finally {
      chmodSync(screensOf(checkout), 0o755);
    }
  });
}

test("a pinned run stops none that is running on its machine, and is the next there, before one that waited already and one of the fast step", async (t) => {
  const { home } = await dispatcherWith(t, NAMED);
  const [a, b] = (await startAll(t, home, ["a", "b"])) as [Named, Named];
  const began = startedBy(home, "a");
  const urgent = { name: "urgent", ...startTest(t, cardAt(t, "urgent", undefined, undefined, "fast").folder) };
  await until("the fast step's run waits", () => urgent.said() === WAITS);
  const pinned = startPinned(t, "this Mac", "pinned");
  await until("the pinned run waits", () => pinned.said() === `${pinsTo("this Mac")}${WAITS}`);
  assert.deepEqual(statuses(home), ["running", "waiting", "waiting", "waiting"]);
  const { waiting, waitingFor } = (await standsHere())!;
  assert.deepEqual([waiting, waitingFor], [3, [{ name: "this Mac", runs: 1 }]], "only the pinned one waits for this Mac");
  assert.equal(startedBy(home, "a"), began);
  assert.ok(isGoing(began), "the tests that were running go on");

  const after = [["passed", "waiting", "waiting", "running"], ["passed", "waiting", "running", "passed"], ["passed", "running", "passed", "passed"]];
  let last: { name: string; said: () => string; ended: Promise<number | null> } = a;
  for (const [i, next] of [pinned, urgent, b].entries()) {
    letEnd(home, last.name);
    assert.equal(await last.ended, 0, last.said());
    await until("the next run has begun", () => [pinned, urgent, b].filter(({ name }) => hasBegun(home, name)).length > i);
    assert.deepEqual(statuses(home), after[i], `${next.name} is next`);
    last = next;
  }
  letEnd(home, b.name);
  assert.equal(await b.ended, 0, b.said());
  assert.equal(startedBy(home, "a"), began, "its tests began only once");
});

/** Each row is the machine that the area is pinned to, by another name than the dispatcher's own for it, what that one is, the machine in the higher tier, which is that one, and what hive test says once the run starts there. */
const BY_NAME: [pin: string, what: string, higher: string, says: string][] = [
  ["mini", "the worker you@mini.local, though the dispatcher's own computer", "you@mini.local", runsOn("you@mini.local")],
  ["Studio.local", "the dispatcher's own computer, which is called studio, though a worker", "this Mac", runsOn("studio")],
];

for (const [pin, what, higher, says] of BY_NAME) {
  test(`a run of an area that is pinned to ${pin} goes to ${what} is free and in a lower tier`, async (t) => {
    const dispatcher = await dispatcherWith(t, "true", { tiers: `2 ${higher}\n` });
    nameThisMac("studio");
    await until("this Mac takes runs", () => /^(this Mac|studio): takes runs\.$/m.test(dispatcher.said()));
    await joins(t, dispatcher, "you@mini.local");
    const { status, stderr } = hiveTest(pinnedRepo(t, pin).checkout, PINNED_AREA);
    assert.deepEqual([status, stderr.replace(WAITS, "")], [0, `${pinsTo(pin)}${says}`]);
  });
}

/** Each row is why mini can't take the run that is pinned to it, the dispatcher's files that make it so, what makes it so on mini, or null when its worker isn't there, what the dispatcher says of mini before the run comes, and what hive test says of it last, or before that when mini couldn't start the run. */
const CANT: [why: string, files: Record<string, string>, set: ((mini: Computer) => void) | null, before: string, says: RegExp][] = [
  ["is switched off", { off: "mini\n" }, () => {}, "mini: takes runs.\n", /^The tests couldn't be run\.\nmini: it is switched off\. hive machine on mini switches it on\.\n$/],
  ["is switched off, and isn't connected", { off: "mini\n" }, null, "", /^The tests couldn't be run\.\nmini: it is switched off\. hive machine on mini switches it on\.\n$/],
  ["is held", { held: "mini\n" }, () => {}, "mini: can't run the tests: ", new RegExp(`^The tests couldn't be run\\.\\nmini: ${REASON}\\. Once it is put right, run hive machine on mini\\.\\n$`)],
  ["is held by its whole name, and isn't connected", { held: "you@mini.local\n" }, null, "", new RegExp(`^The tests couldn't be run\\.\\nyou@mini\\.local: ${REASON}\\. Once it is put right, run hive machine on you@mini\\.local\\.\\n$`)],
  ["can't run tests", {}, ({ env, home, put }) => (put("no-just", "exit 1"), (env.SHELL = path.join(home, "bin/no-just"))), "mini: can't run the tests: just isn't installed", /^The tests couldn't be run\.\nmini: just isn't installed.*\n$/],
  ["couldn't start it", {}, ({ home }) => put(home, "hive-tests"), "mini: takes runs.\n", /^Running the tests on mini\.\nmkdir: .*\nmini: couldn't make a folder in .*\nThe tests couldn't be run\.\n$/], // A file where its folder goes.
];

for (const [why, files, set, before, says] of CANT) {
  test(`a run that is pinned to a machine that ${why} fails at once with why, though this Mac is free`, async (t) => {
    const { home, said } = await dispatcherWith(t, 'touch "$HOME/began"', files);
    await until("this Mac takes runs", () => said().includes("this Mac: takes runs.\n"));
    if (set !== null) {
      const mini = otherComputer(t, tokenOf(home));
      set(mini);
      startWorker(mini, portOf(home), "mini");
      await until("mini is there", () => said().includes(before));
    }
    const { checkout } = pinnedRepo(t, "mini");
    const handedIn = Date.now();
    const { status, stdout, stderr } = hiveTest(checkout, PINNED_AREA);
    assert.ok(Date.now() - handedIn < 20_000, "it doesn't wait for the lease of 30 seconds");
    assert.ok(stderr.startsWith(pinsTo("mini")), stderr);
    assert.match(stderr.slice(pinsTo("mini").length).replace(WAITS, ""), says);
    assert.deepEqual([status, stdout, existsSync(path.join(home, "began"))], [1, "", false]);
  });
}

test("a pinned run that fails before any test starts, on a machine that hasn't shown that it can run tests, doesn't go back for another", async (t) => {
  const { home, said } = await dispatcherWith(t, 'touch "$HOME/began"');
  await until("this Mac takes runs", () => said().includes("this Mac: takes runs.\n"));
  const mini = otherComputer(t, tokenOf(home));
  mini.put("just", FAILS);
  startWorker(mini, portOf(home), "mini");
  await until("mini takes runs", () => said().includes("mini: takes runs.\n"));
  const { status, stderr } = hiveTest(pinnedRepo(t, "mini").checkout, PINNED_AREA);
  assert.deepEqual([status, stderr.includes(BACK), ranOn(mini.home), existsSync(path.join(home, "began"))], [7, false, ["pinned"], false], stderr);
});

/** Each row is what a run is that isn't pinned, and how it is handed in, whose tests are called y. In the last row, the dispatcher starts again while y waits. */
const HELD_BACK: [what: string, start: (t: TestContext) => Started, startsAgain?: boolean][] = [
  ["of all the tests", (t) => startNamed(t, "y")],
  ["of one area", (t) => startNamed(t, "y", "runner")],
  ["of the fast step, which is first,", (t) => startTest(t, cardAt(t, "y", undefined, undefined, "fast").folder)],
  ["of all the tests, with a dispatcher that has started again since,", (t) => startNamed(t, "y"), true],
];

for (const [what, start, startsAgain = false] of HELD_BACK) {
  test(`a run ${what} waits for the busy machine of a higher tier while this Mac, which a run was pinned to, is free, and a pinned run that comes later starts there at once`, async (t) => {
    const dispatcher = await dispatcherWith(t, NAMED, { tiers: "2 mini\n" });
    const { home, said } = dispatcher;
    await until("this Mac takes runs", () => said().includes("this Mac: takes runs.\n"));
    const mini = await joins(t, dispatcher, "mini");
    const p = startPinned(t, "this Mac", "p");
    await until("p runs on this Mac", () => hasBegun(home, "p"));
    letEnd(home, "p");
    assert.equal(await p.ended, 0, p.said());
    await until("both machines are idle", bothIdle);

    const b = startNamed(t, "b");
    await until("b runs on mini", () => hasBegun(mini.home, "b"));
    const y = start(t);
    const waits = ["passed", "running", "waiting"];
    await until("y waits", () => statuses(home).join() === waits.join());
    if (startsAgain) {
      const port = portOf(home);
      await stop(dispatcher);
      await until("both wait for the dispatcher", () => [b, y].every(({ said }) => said().endsWith(LOST)));
      const again = await dispatcherIn(home, port);
      await until("both are back, and this Mac is free", () => [b, y].every(({ said }) => said().includes(AGAIN)) && again.said().includes("this Mac: takes runs.\n"));
    }
    await untilAsked();
    assert.deepEqual([hasBegun(home, "y"), statuses(home)], [false, waits]);
    assert.equal((await standsHere())!.machines.find(({ name }) => name === "this Mac")?.state, "idle");

    const q = startPinned(t, "this Mac", "q");
    await until("q runs on this Mac", () => hasBegun(home, "q"));
    assert.deepEqual(statuses(home), [...waits, "running"]);
    await finish(b, mini.home);
    letEnd(mini.home, "y");
    assert.equal(await y.ended, 0, y.said());
    assert.deepEqual([hasBegun(mini.home, "y"), hasBegun(home, "y")], [true, false]);
    letEnd(home, "q");
    assert.equal(await q.ended, 0, q.said());
  });
}

/** The worker on the machine mini, which is kept once a run was pinned to mini. */
const KEPT = "you@mini.local";

/** Hands in a run that is pinned to the machine `pin`, whose worker is `name`, and has that pass it. */
async function passesPinned({ handsIn }: Scene, machine: Working, run: string, pin = "mini", name = KEPT): Promise<void> {
  await handsIn(run, undefined, pin);
  await until(`${pin} has ${run}`, () => machine.has() === `/${run}`);
  machine.ends({ code: 0 });
  await until(`${pin} is free`, async () => machine.has() === null && (await isFree(name)()));
}

/** Has the dispatcher's file of the machines that are off, or that are held, name the machine other. */
const marks = (file: "off" | "held") => writeFileSync(dispatcherFile(file), file === "off" ? "this Mac\nother\n" : "other\n"); // The scene has this Mac switched off.

/** Has the machine other, which is free, be off or held, and waits until the dispatcher goes by that. */
async function isMarked({ works }: Scene, file: "off" | "held"): Promise<void> {
  await works("other");
  marks(file);
  await until(`other is ${file}`, async () => (await standOf("other"))?.state === (file === "off" ? "off" : "unreachable"));
}

/** Each row is why no machine but mini can take a run that isn't pinned, what makes it so before the run comes, and what the machine other, which gets the run first, ends it with, if it does. */
const TAKEN: [why: string, set: (scene: Scene) => Promise<Working | void>, ends?: Line][] = [
  ["no other machine is connected", async () => {}],
  ["the other one is switched off", (scene) => isMarked(scene, "off")],
  ["the other one is held", (scene) => isMarked(scene, "held")],
  ["the other one can't run tests", async ({ connects }) => void (await connects("other", "just isn't installed"))],
  ["the other one has vanished", async ({ works }) => (await works("other")).vanish()],
  ["the other one is kept too", async (scene) => passesPinned(scene, await scene.works("other"), "q", "other", "other")],
  ["the other one couldn't start it", ({ works }) => works("other"), { unstarted: "just isn't installed" }],
  ["it went back from the other one", ({ works }) => works("other"), { code: 7 }],
];

for (const [why, set, ends] of TAKEN) {
  test(`a machine that a run was pinned to takes one that isn't pinned when ${why}`, async (t) => {
    const scene = await sceneOf(t, null);
    const mini = await scene.works(KEPT);
    await passesPinned(scene, mini, "p");
    const other = await set(scene);
    await scene.handsIn("a");
    if (ends !== undefined) {
      await until("the other one has the run", () => other!.has() === "/a");
      other!.ends(ends);
    }
    await until("mini has the run", () => mini.has() === "/a");
  });
}

/** Each row is how the machine other stops taking runs while it has one and another waits, and the runs that mini then gets. */
const GOES: [how: string, goes: (other: Working) => Promise<void>, gets: string[]][] = [
  ["leaves", (other) => other.leave(), ["/first", "/a"]],
  ["is switched off", async () => marks("off"), ["/a"]],
  ["is held", async () => marks("held"), ["/a"]],
  ["can't run tests any more", (other) => other.rests("just isn't installed"), ["/a"]],
];

for (const [how, goes, gets] of GOES) {
  test(`a run that waits for a busy machine goes to the free one that a run was pinned to once the busy one ${how}`, async (t) => {
    const scene = await sceneOf(t, null);
    const mini = await scene.works(KEPT);
    await passesPinned(scene, mini, "p");
    const other = await scene.works("other");
    await scene.handsIn("first");
    await until("the other one has a run", () => other.has() === "/first");
    await scene.handsIn("a");
    await untilAsked();
    assert.equal(mini.has(), null);
    await goes(other);
    for (const run of gets) {
      await until(`mini has ${run}`, () => mini.has() === run);
      mini.ends({ code: 0 });
    }
  });
}

test("a shard waits for the busy machine while the one that a run was pinned to is free, and a pinned run that comes later starts there at once", async (t) => {
  const scene = await sceneOf(t, null);
  const mini = await scene.works(KEPT);
  await passesPinned(scene, mini, "p");
  const other = await scene.works("other");
  await scene.handsIn("first");
  await until("the other one has a run", () => other.has() === "/first");
  await scene.handsIn("a", "1/2");
  await untilAsked();
  assert.equal(mini.has(), null);
  await scene.handsIn("q", undefined, "mini");
  await until("mini has the pinned run", () => mini.has() === "/q");
  other.ends({ code: 0 });
  await until("the other one has the shard", () => other.has() === "/a");
});

for (const startsAgain of [false, true]) {
  test(`a machine takes other runs again once 24 hours have passed since the last run that was pinned to it came${startsAgain ? ", also when the dispatcher has started again since" : ""}`, async (t) => {
    const scene = await sceneOf(t, null);
    let mini = await scene.works(KEPT);
    await scene.handsIn("p", undefined, "mini");
    await until("mini has p", () => mini.has() === "/p");
    scene.pass(20 * MINUTE);
    await scene.handsIn("q", undefined, "mini"); // The 24 hours count from now, and not from when it starts or ends, which is 10 and 25 minutes later.
    scene.pass(10 * MINUTE);
    mini.ends({ code: 0 });
    await until("mini has q", () => mini.has() === "/q");
    scene.pass(15 * MINUTE);
    mini.ends({ code: 0 });
    await until("mini is free", async () => mini.has() === null && (await isFree(KEPT)()));
    if (startsAgain) {
      await scene.again();
      mini = await scene.works(KEPT);
    }
    scene.pass(DAY - 25 * MINUTE - 1);
    await scene.connects("other"); // It asks for no run, so that none meets the limit of 1 hour as the clock moves on.
    await scene.handsIn("a");
    await untilAsked();
    assert.equal(mini.has(), null, "mini is still kept");
    scene.pass(1);
    await until("mini has the run", () => mini.has() === "/a");
  });
}

/** How long a machine has to come back in these tests, in milliseconds. */
const LEASE = 8000;

/** Has a worker that starts on the dispatcher's own computer from now on never ask for work, since it looks for just in a shell that doesn't end before the test does. */
const neverAsks = (home: string) => writeFileSync(process.env.SHELL!, `#!/bin/sh\nwhile [ -d "${home}" ]; do sleep 0.05; done\nexit 1\n`);

/** Runs the dispatcher in this process with that lease, whose own worker never asks for work. */
async function withoutOwn(t: TestContext): Promise<{ home: string; said: () => string }> {
  const home = ownHome(t, NAMED);
  neverAsks(home);
  const { said } = await dispatchHere(t, { lease: LEASE });
  return { home, said };
}

for (const machine of ["mini-1", "this Mac"]) {
  test(`a run that is pinned to ${machine}, which isn't connected, waits until the lease has gone by since the dispatcher started, and then fails, and the next one fails at once`, async (t) => {
    const began = Date.now();
    await withoutOwn(t);
    const fails = `The tests couldn't be run.\n${machine}: no machine by that name is connected, and the repo's hive.yaml pins ${PINNED_AREA} to it.\n`;
    const [a, b] = ["a", "b"].map((name) => pinnedRepo(t, machine, name).checkout) as [string, string];
    const first = startTest(t, a, PINNED_AREA);
    assert.equal(await first.ended, 1);
    assert.equal(first.said().replace(WAITS, ""), `${pinsTo(machine)}${fails}`);
    assert.ok(Date.now() - began >= LEASE, "not before the lease is over");
    const second = startTest(t, b, PINNED_AREA);
    assert.equal(await second.ended, 1);
    assert.equal(second.said(), `${pinsTo(machine)}${fails}`);
  });
}

test("a run that is pinned to this Mac, whose worker dies long after the dispatcher started, starts again with the next worker, and fails when none asks for work within the lease", async (t) => {
  const home = ownHome(t, NAMED);
  const { said } = await dispatchHere(t, { lease: LEASE });
  const ready = Date.now();
  await until("this Mac takes runs", () => said().includes("this Mac: takes runs.\n"));
  const killWorker = () => {
    const worker = Number(spawnSync("pgrep", ["-P", String(process.pid), "-f", "own-worker"], { encoding: "utf8" }).stdout.trim());
    assert.ok(worker > 0, "the dispatcher's own worker is there");
    remember();
    process.kill(worker, "SIGKILL");
  };
  await setTimeout(Math.max(0, ready + LEASE - Date.now())); // So that only the worker's death can have the run wait.
  const a = startPinned(t, "this Mac", "a");
  await until("a runs on this Mac", () => hasBegun(home, "a"));
  const first = startedBy(home, "a");
  killWorker();
  await until("a runs again", () => startedBy(home, "a") !== first);
  const second = startedBy(home, "a");

  neverAsks(home);
  const died = Date.now();
  killWorker();
  assert.equal(await a.ended, 1);
  assert.ok(Date.now() - died >= LEASE, "not before the lease is over");
  assert.ok(a.said().endsWith(`The tests couldn't be run.\nthis Mac: no machine by that name is connected, and the repo's hive.yaml pins ${PINNED_AREA} to it.\n`), a.said());
  await until("its tests have stopped", () => ![first, second].some(isGoing));
});

test("a run that waits for the machine that it is pinned to fails once that is switched off, also while the dispatcher's own worker isn't there", async (t) => {
  const { home, said } = await withoutOwn(t);
  const mini = otherComputer(t, tokenOf(home));
  mini.put("login", 'exec sh -c "$2"');
  mini.env.SHELL = path.join(mini.home, "bin/login");
  startWorker(mini, portOf(home), "mini");
  await until("mini takes runs", () => said().includes("mini: takes runs.\n"));
  const a = startPinned(t, "mini", "a");
  await until("a runs on mini", () => hasBegun(mini.home, "a"));
  const b = startPinned(t, "mini", "b");
  await until("b waits", () => b.said().endsWith(WAITS));
  writeFileSync(path.join(home, ".hive/dispatcher/off"), "mini\n");
  assert.equal(await b.ended, 1);
  assert.equal(b.said(), `${pinsTo("mini")}${WAITS}The tests couldn't be run.\nmini: it is switched off. hive machine on mini switches it on.\n`);
  letEnd(mini.home, "a");
  assert.equal(await a.ended, 0, a.said());
});

test("a run of all the tests goes in shards on the free machines while a pinned run waits for its own, which still counts as one that waits", async (t) => {
  const dispatcher = await dispatcherWith(t, NAMED);
  const { home, said } = dispatcher;
  await until("this Mac takes runs", () => said().includes("this Mac: takes runs.\n"));
  const [mini, studio] = [await joins(t, dispatcher, "mini"), await joins(t, dispatcher, "studio")];
  const a = startPinned(t, "mini", "a");
  await until("a runs on mini", () => hasBegun(mini.home, "a"));
  const b = startPinned(t, "mini", "b");
  await until("b waits", () => b.said().endsWith(WAITS));
  const { waiting, waitingFor } = (await standsHere())!;
  assert.deepEqual([waiting, waitingFor], [1, [{ name: "mini", runs: 1 }]]);
  countedBefore(600);
  const c = startTest(t, cardAt(t, "c", 3).folder);
  await until("both of the free machines have a shard", () => [home, studio.home].every((one) => hasBegun(one, "c")));
  assert.match(c.said(), /^The tests run as 2 shards, one for each machine that could take them, /);
  for (const one of [home, studio.home]) letEnd(one, "c");
  assert.equal(await c.ended, 0, c.said());
  for (const { name } of [a, b]) letEnd(mini.home, name);
  for (const { ended, said } of [a, b]) assert.equal(await ended, 0, said());
});
