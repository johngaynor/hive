// Starts hive: rent level, test
// The level at which the dispatcher rents machines at AWS by itself: what hive
// rent level says of it, how many machines the dispatcher rents while runs wait,
// and when it gives them back. The dispatcher runs in this process, by a clock
// that the test moves, and the workers and hive tests are requests to it.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import path from "node:path";
import type { TestContext } from "node:test";
import { lock } from "../../src/lock.ts";
import { switchMachine } from "../../src/runner/off.ts";
import { HOST, PROTOCOL, asText, ask, dispatcherFile, tokenHere } from "../../src/runner/reach.ts";
import type { Line } from "../../src/runner/reach.ts";
import { decide } from "../../src/runner/scaler.ts";
import type { Decision, Machine, RunFact, WorkerFact } from "../../src/runner/scaler.ts";
import { standsHere } from "../../src/runner/stands.ts";
import { CLI, LIMIT, dispatchHere, ownHome, repoWithFile, startTest, test, until } from "../dispatching.ts";
import type { Here } from "../dispatching.ts";
import { cloudAws, fakeAws } from "../fake-aws.ts";
import type { AwsAnswer, Cloud } from "../fake-aws.ts";
import { fakeDispatcher } from "../fake-dispatcher.ts";
import { MINUTE, switchOff } from "./dispatcher-shared.ts";

const SECOND = 1000;
const LOOK = 15 * SECOND;
const DAY = 24 * 60 * MINUTE;

const cantReach = (why: string) => `hive can't reach AWS with this computer's sign-in: ${why}. Sign in, such as with aws sso login or aws configure, and run this again.\n`;

/** A worker as the dispatcher sees one, which has each run for as long as the test wants. */
interface Working {
  /** Which run it has, by its checkout, or null. */
  has: () => string | null;
  /** Has the run that it has, and each one that it gets from now on, pass. */
  passAll: () => void;
  /** Ends the run that it has with that. */
  ends: (how: Line) => void;
  /** Stops it, as a machine does that shuts down. */
  leave: () => Promise<void>;
}

/** A run that was handed in. Its shards are runs of their own. */
interface HandedIn {
  /** Whether the dispatcher has said that it ended. */
  hasEnded: () => boolean;
}

/** The dispatcher with an AWS and a clock. */
interface Scene {
  cloud: Cloud;
  here: Here;
  /** Moves the clock on by 15 seconds or more, and waits until the dispatcher has looked whether to rent, with all that it rents then. Gives back the names of the machines that it is giving back by then. */
  look: (ms?: number) => Promise<string[]>;
  /** Moves the clock on alone. */
  pass: (ms: number) => void;
  /** Has a worker of that name ask for runs. */
  works: (name: string) => Promise<Working>;
  handsIn: (name: string, shard?: string) => Promise<HandedIn>;
  /** Starts the dispatcher again. */
  again: () => Promise<void>;
}

/** Starts the dispatcher at the level, or with none set for null. Its own worker is switched off, so that each run waits for one that the test has. */
async function sceneOf(t: TestContext, level: string | null): Promise<Scene> {
  const home = ownHome(t, "exit 0");
  mkdirSync(path.join(home, ".hive/dispatcher"), { recursive: true });
  switchOff(home);
  if (level !== null) writeFileSync(dispatcherFile("rent-level"), `${level}\n`);
  let now = Date.now();
  const cloud = cloudAws(t, now);
  t.mock.timers.enable({ apis: ["Date"], now }); // The dispatcher is in this process, and all else goes by the real time.
  const looks: string[][] = [];
  const start = () => dispatchHere(t, { hold: DAY, lease: DAY }, 0, (leaving) => looks.push(leaving));
  let here = await start();
  const stop = new AbortController();
  t.after(() => stop.abort());
  const pass = (ms: number) => {
    now += ms;
    cloud.setTime(now);
    t.mock.timers.setTime(now);
  };
  const answered = async (method: "GET" | "POST", token: "token" | "own-token", route: string, query: Record<string, string>, body = ""): Promise<IncomingMessage> => {
    const request = ask({ host: HOST, port: here.port, token: tokenHere(token) }, method, route, query, stop.signal);
    request.end(body);
    const [answer] = (await once(request, "response")) as [IncomingMessage];
    answer.on("error", () => {}); // The dispatcher stops, or the test has ended.
    return answer;
  };
  const works = async (name: string): Promise<Working> => {
    const self = { worker: name, id: randomUUID(), version: String(PROTOCOL) };
    let [has, passes, hasLeft] = [null as string | null, false, false];
    let ends: (how: Line) => void = () => {};
    const goOn = async () => {
      while (!hasLeft) {
        const answer = await answered("GET", "token", "/work", { ...self, ready: "yes" });
        answer.resume();
        const { "x-take": take, "x-checkout": checkout } = answer.headers as Record<string, string | undefined>;
        if (take === undefined) return;
        const ended = passes ? { code: 0 } : new Promise<Line>((resolve) => (ends = resolve));
        has = decodeURIComponent(checkout!);
        (await answered("POST", "token", `/takes/${take}/output`, { from: "0", over: "" }, asText(await ended))).resume();
        has = null;
      }
    };
    goOn().catch(() => {}); // It was stopped.
    await until(`${name} is connected`, async () => (await standsHere())!.machines.some((one) => one.name === name && one.isConnected === true));
    return {
      has: () => has,
      passAll: () => {
        passes = true;
        ends({ code: 0 });
      },
      ends: (how) => ends(how),
      leave: async () => {
        hasLeft = true;
        (await answered("POST", "token", "/leave", self)).resume();
      },
    };
  };
  const handsIn = async (name: string, shard?: string): Promise<HandedIn> => {
    const answer = await answered("POST", "own-token", "/runs", { queue: name, checkout: `/${name}`, ...(shard === undefined ? {} : { shard }) });
    let hasEnded = false;
    answer.resume().on("end", () => (hasEnded = true));
    return { hasEnded: () => hasEnded };
  };
  return {
    cloud,
    get here() {
      return here;
    },
    look: async (ms = LOOK) => {
      const before = looks.length;
      pass(ms);
      await until("the dispatcher has looked", () => looks.length > before);
      return looks.at(-1)!;
    },
    pass,
    works,
    handsIn,
    again: async () => {
      await here.stop();
      here = await start();
    },
  };
}

/** Has mini, the human's own machine with no price, take a run and keep it, so that the next ones wait. */
async function busyMini({ works, handsIn }: Scene): Promise<Working> {
  const mini = await works("mini");
  await handsIn("first");
  await until("mini has a run", () => mini.has() !== null);
  return mini;
}

const names = (count: number) => Array.from({ length: count }, (_, i) => `rent-${i + 1}`);
const sorted = (all: string[]) => [...all].sort();
const allEnded = (runs: HandedIn[]) => until("every run has ended", () => runs.every(({ hasEnded }) => hasEnded()));
const isFree = (name: string) => async () => (await standsHere())!.machines.some((one) => one.name === name && one.state === "idle");

/** Each row is a level, or null when none was set, how many runs wait, how many machines are rented for them, and how long each has no run before it is given back. */
const AT_LEVELS: [level: string | null, waiting: number, rents: number, idle: number][] = [
  ["low", 7, 5, 3 * MINUTE],
  ["moderate", 10, 8, 10 * MINUTE],
  ["aggressive", 10, 10, 10 * MINUTE], // The cap counts the spare too.
  ["off", 7, 0, 0],
  [null, 7, 0, 0],
];

for (const [level, waiting, rents, idle] of AT_LEVELS) {
  test(`${level === null ? "with no level set" : `at ${level}`}, the dispatcher rents ${rents} machines for ${waiting} runs that wait${rents === 0 ? ", and calls no aws" : `, and gives each back once it has had no run for ${idle / MINUTE} minutes`}`, async (t) => {
    const scene = await sceneOf(t, level);
    const { cloud, here, look, works, handsIn } = scene;
    const mini = await busyMini(scene);
    const runs: HandedIn[] = [];
    for (let i = 0; i < waiting; i++) runs.push(await handsIn(`run-${i}`));
    if (rents === 0) {
      await look();
      assert.equal(cloud.calls(), 0);
      return;
    }
    await look();
    assert.deepEqual(cloud.launched(), names(rents));
    await look();
    await look();
    assert.deepEqual(cloud.launched(), names(rents));
    assert.deepEqual((await standsHere())!.renting, { rented: rents, why: null });

    const machines: Working[] = [];
    for (const name of names(rents)) machines.push(await works(`ubuntu@${name}`));
    await until("each machine has a run", () => machines.every(({ has }) => has() !== null));
    for (const one of [mini, ...machines]) one.passAll();
    await allEnded(runs);
    for (const name of names(rents)) await until(`${name} has no run`, isFree(`ubuntu@${name}`));
    assert.deepEqual(await look(idle - LOOK), []);
    assert.deepEqual(sorted(await look()), sorted(names(rents)));
    await until("each machine is terminated", () => cloud.terminated().length >= rents);
    assert.deepEqual(sorted(cloud.terminated()), sorted(names(rents)));
    for (const one of machines) await one.leave();
    await until("each machine is given back", () => names(rents).every((name) => here.said().includes(`Gave ${name} back.\n`)));
    assert.deepEqual((await standsHere())!.renting, { rented: 0, why: null });
    assert.equal(cloud.launched().length, rents);
  });
}

/** Each row is how things stand, the level, or null when none was set, and what happens then. */
const SCENES: [what: string, level: string | null, play: (scene: Scene, t: TestContext) => Promise<void>][] = [
  [
    "a spare is rented beside the machine for the one run that waits, stays while that one has the run, and is given back 10 minutes after the run ended, with the other one",
    "aggressive",
    async (scene) => {
      const { cloud, look, works, handsIn } = scene;
      await busyMini(scene);
      const run = await handsIn("a");
      for (let i = 0; i < 3; i++) await look(); // Neither is connected yet, and no more are rented for that.
      assert.deepEqual(cloud.launched(), ["rent-1", "rent-2"]);
      const first = await works("ubuntu@rent-1");
      await until("rent-1 has the run", () => first.has() !== null);
      await works("ubuntu@rent-2");
      for (const ms of [LOOK, 10 * MINUTE, 30 * MINUTE, LOOK]) assert.deepEqual(await look(ms), []);
      assert.deepEqual(cloud.launched(), ["rent-1", "rent-2"]);
      first.passAll();
      await allEnded([run]);
      await until("rent-1 has no run", isFree("ubuntu@rent-1"));
      assert.deepEqual(await look(10 * MINUTE - LOOK), []);
      assert.deepEqual(sorted(await look()), ["rent-1", "rent-2"]);
      await until("both are terminated", () => cloud.terminated().length >= 2);
      assert.deepEqual(sorted(cloud.terminated()), ["rent-1", "rent-2"]);
      assert.deepEqual(cloud.launched(), ["rent-1", "rent-2"]);
    },
  ],
  ...([
    ["one of 2 idle machines is the spare goes as one", [], "The tests run as one, since fewer than 2 machines are free."],
    ["one of 3 idle machines is the spare goes as 2 shards", ["studio"], "The tests run as 2 shards, one for each machine that is free, and what they print shows once all have ended."],
    ["one of 4 idle machines is the spare goes as the 3 shards that hive.yaml says", ["studio", "imac"], "The tests run as 3 shards, as the repo's hive.yaml says, and what they print shows once all have ended."],
  ] as [string, string[], string][]).map(([what, others, says]): (typeof SCENES)[number] => [
    `a run of all the tests with test-shards: 3 while ${what}`,
    "aggressive",
    async (scene, t) => {
      const { cloud, look, works, handsIn } = scene;
      const mini = await busyMini(scene);
      await handsIn("a");
      await look();
      assert.deepEqual(cloud.launched(), ["rent-1", "rent-2"]);
      const first = await works("ubuntu@rent-1");
      await until("rent-1 has the run", () => first.has() !== null);
      mini.passAll();
      await until("mini has no run", isFree("mini"));
      for (const name of ["ubuntu@rent-2", ...others]) (await works(name)).passAll();
      const { machines, renting } = (await standsHere())!;
      assert.deepEqual([machines.filter(({ state }) => state === "idle").length, renting], [2 + others.length, { rented: 2, why: null, spare: 1 }]);
      const split = startTest(t, repoWithFile(t, 3).checkout);
      assert.equal(await split.ended, 0, split.said());
      assert.deepEqual(split.said().match(/^The tests run as .*$/gm), [says]);
      first.passAll();
      await until("rent-1 has no run", isFree("ubuntu@rent-1"));
      assert.deepEqual((await standsHere())!.renting, { rented: 2, why: null }, "no machine is spare once none is in use");
    },
  ]),
  ...([
    ["since the dispatcher started", () => writeFileSync(dispatcherFile("prices"), "0.16 ubuntu@rent-1\n0.16 ubuntu@rent-2\n"), false],
    ["since the dispatcher started, and the file of the prices can't be read", () => mkdirSync(dispatcherFile("prices")), false],
    ["after it had listed the machines", () => {}, true], // They have no price, so only that list tells of them.
  ] as [string, () => void, boolean][]).map(([what, setPrices, isListed]): (typeof SCENES)[number] => [
    `while AWS can't be reached ${what}, the dispatcher says which machine is spare, and gives it back 10 minutes after the last run ended`,
    "aggressive",
    async ({ cloud, look, works, handsIn }) => {
      setPrices();
      for (const name of names(2)) cloud.add(name);
      const first = await works("ubuntu@rent-1");
      const run = await handsIn("a");
      await until("rent-1 has the run", () => first.has() !== null);
      await works("ubuntu@rent-2");
      if (isListed) assert.deepEqual(await look(), []);
      else assert.deepEqual((await standsHere())!.renting, { rented: null, why: null, spare: 1 }, "also before the first look");
      cloud.fails("Unable to locate credentials");
      for (const ms of [LOOK, 11 * MINUTE]) assert.deepEqual(await look(ms), []);
      assert.deepEqual((await standsHere())!.renting, { rented: null, why: cantReach("Unable to locate credentials").trimEnd(), spare: 1 });
      first.passAll();
      await allEnded([run]);
      await until("rent-1 has no run", isFree("ubuntu@rent-1"));
      cloud.fails(null);
      assert.deepEqual(await look(5 * MINUTE), []);
      assert.deepEqual((await standsHere())!.renting, { rented: 2, why: null }, "AWS lists the machines again");
      assert.deepEqual(await look(5 * MINUTE - LOOK), []);
      assert.deepEqual(sorted(await look()), names(2));
    },
  ]),
  [
    "a machine that is being given back is no spare",
    "aggressive",
    async ({ cloud, look, works, handsIn }) => {
      const machines: Working[] = [];
      for (const name of names(2)) {
        cloud.add(name);
        machines.push(await works(`ubuntu@${name}`));
      }
      const goesOn = cloud.holdsLists();
      assert.deepEqual(sorted(await look(10 * MINUTE)), names(2));
      await handsIn("a"); // Neither is switched off yet, since that waits for AWS.
      await until("one has the run", () => machines.some(({ has }) => has() !== null));
      const stands = (await standsHere())!;
      assert.deepEqual([stands.machines.filter(({ state }) => state === "idle").length, stands.renting], [1, { rented: 2, why: null }]);
      goesOn();
    },
  ],
  [
    "no machine is rented for a run that a free machine of the human's own takes",
    "low",
    async ({ cloud, look, works, handsIn }) => {
      const mini = await works("mini");
      await handsIn("a");
      await until("mini has it", () => mini.has() !== null);
      await look();
      await look();
      await look();
      assert.deepEqual(cloud.launched(), []);
    },
  ],
  [
    "one machine is rented for a run in 3 shards, and none once a machine has one of them",
    "low",
    async (scene) => {
      const { cloud, look, works, handsIn } = scene;
      await busyMini(scene);
      for (const shard of ["1/3", "2/3", "3/3"]) await handsIn("split", shard);
      await look();
      assert.deepEqual(cloud.launched(), ["rent-1"]);
      const rented = await works("ubuntu@rent-1");
      await until("it has a shard", () => rented.has() !== null);
      await look();
      await look();
      await look();
      assert.deepEqual(cloud.launched(), ["rent-1"]);
    },
  ],
  [
    "a machine that isn't connected yet takes one waiting run, and another one is rented only for a second run",
    "low",
    async (scene) => {
      const { cloud, look, handsIn } = scene;
      await busyMini(scene);
      await handsIn("a");
      for (let i = 0; i < 3; i++) await look();
      assert.deepEqual(cloud.launched(), ["rent-1"]);
      await handsIn("b");
      for (let i = 0; i < 3; i++) await look();
      assert.deepEqual(cloud.launched(), ["rent-1", "rent-2"]);
    },
  ],
  [
    "a machine that AWS doesn't list yet after its launch takes one waiting run and keeps its name",
    "low",
    async (scene) => {
      const { cloud, look, pass, handsIn } = scene;
      await busyMini(scene);
      await handsIn("a");
      cloud.hides(true);
      for (const [i, run] of [null, "b"].entries()) {
        if (run !== null) await handsIn(run);
        pass(LOOK);
        await until("a machine is launched, and the dispatcher asks whether AWS lists it", () => cloud.answeredLaunches() > i);
        pass(MINUTE); // For so long, the dispatcher waits until AWS lists it, from when it first asks.
        for (let looks = 0; looks < 3; looks++) await look();
        assert.deepEqual(cloud.launched(), names(i + 1));
      }
    },
  ],
  ...([["fails there before any test starts", { code: 7 }], ["can't be started there", { unstarted: "just isn't installed" }]] as [string, Line][]).map(([what, how]): (typeof SCENES)[number] => [
    `another machine is rented for a run that ${what}, though the first is free, and gets it`,
    "low",
    async (scene) => {
      const { cloud, look, works, handsIn } = scene;
      await busyMini(scene);
      await handsIn("a");
      await look();
      const first = await works("ubuntu@rent-1");
      await until("rent-1 has the run", () => first.has() !== null);
      first.ends(how);
      await until("rent-1 is free", async () => first.has() === null && (await isFree("ubuntu@rent-1")()));
      for (let i = 0; i < 3; i++) await look();
      assert.deepEqual(cloud.launched(), ["rent-1", "rent-2"]);
      const second = await works("ubuntu@rent-2");
      await until("rent-2 has the run", () => second.has() === "/a");
    },
  ]),
  [
    "a machine for a run that couldn't be started on rent-1 gets another name, also once rent-1 is given back",
    "low",
    async (scene) => {
      const { cloud, here, look, works, handsIn } = scene;
      await busyMini(scene);
      cloud.add("rent-1");
      const first = await works("ubuntu@rent-1");
      await handsIn("a");
      await until("rent-1 has the run", () => first.has() !== null);
      first.ends({ unstarted: "just isn't installed" });
      await until("rent-1 is free", async () => first.has() === null && (await isFree("ubuntu@rent-1")()));
      cloud.fails("You are not authorized", "run-instances");
      assert.deepEqual(await look(3 * MINUTE), ["rent-1"]);
      await until("it is terminated", () => cloud.terminated().length > 0);
      await first.leave();
      await until("it is given back", () => here.said().includes("Gave rent-1 back.\n"));
      cloud.fails(null, "run-instances");
      await look(5 * MINUTE);
      await look();
      assert.deepEqual(cloud.launched(), ["rent-2"]);
    },
  ],
  [
    "a machine is rented for a run that the free machine of the human's own couldn't start",
    "low",
    async (scene) => {
      const { cloud, look, works, handsIn } = scene;
      await busyMini(scene);
      const studio = await works("studio");
      await handsIn("a");
      await until("studio has the run", () => studio.has() !== null);
      studio.ends({ unstarted: "just isn't installed" });
      await until("studio is free", async () => studio.has() === null && (await isFree("studio")()));
      await look();
      assert.deepEqual(cloud.launched(), ["rent-1"]);
    },
  ],
  [
    "while another hive rents, the dispatcher rents nothing and says nothing, and it rents once that one is done",
    "low",
    async (scene) => {
      const { cloud, here, look, handsIn } = scene;
      await busyMini(scene);
      await handsIn("a");
      const free = lock(dispatcherFile("renting"), "another hive is renting machines")!;
      const said = () => here.said().replace("this Mac: takes runs.\n", ""); // Which can come at any moment.
      const before = said();
      await look();
      await look();
      assert.deepEqual([cloud.launched(), said(), (await standsHere())!.renting], [[], before, { rented: 0, why: null }]);
      free();
      await look();
      assert.deepEqual(cloud.launched(), ["rent-1"]);
    },
  ],
  [
    "a machine that never connects is terminated 10 minutes after its launch, and the dispatcher says so",
    "low",
    async ({ cloud, here, look }) => {
      cloud.add("rent-1");
      assert.deepEqual(await look(10 * MINUTE - LOOK), []);
      assert.deepEqual(await look(), ["rent-1"]);
      await until("the dispatcher says so", () => here.said().includes("No worker on rent-1 was connected for 10 minutes, so its machine was terminated.\n"));
      assert.deepEqual(cloud.terminated(), ["rent-1"]);
    },
  ],
  [
    "a machine whose worker left while AWS couldn't be reached is terminated 10 minutes after that, and not at the first look that works",
    "low",
    async ({ cloud, look, works }) => {
      cloud.add("rent-1");
      const machine = await works("ubuntu@rent-1");
      cloud.fails("Unable to locate credentials");
      await look();
      await look(60 * MINUTE);
      await machine.leave();
      cloud.fails(null);
      assert.deepEqual(await look(5 * MINUTE), []);
      assert.deepEqual(await look(5 * MINUTE), ["rent-1"]);
    },
  ],
  [
    "a machine with no worker gets 10 minutes from when the dispatcher's computer wakes up",
    "low",
    async ({ cloud, look }) => {
      cloud.add("rent-1");
      assert.deepEqual(await look(DAY / 2), []); // More than a third of the lease, which counts as sleep.
      assert.deepEqual(await look(10 * MINUTE), ["rent-1"]);
    },
  ],
  [
    "a machine with a second worker whose name starts with # is given back",
    "low",
    async ({ cloud, look, works }) => {
      cloud.add("rent-1");
      for (const name of ["#x@rent-1", "ubuntu@rent-1"]) await works(name);
      assert.deepEqual(await look(3 * MINUTE), ["rent-1"]);
      await until("it is terminated", () => cloud.terminated().length > 0);
    },
  ],
  [
    "a machine that the human switches on while the dispatcher waits for its run stays, and is given back once it is idle again",
    "low",
    async ({ cloud, here, look, works, handsIn }) => {
      cloud.add("rent-1");
      const machine = await works("ubuntu@rent-1");
      const goesOn = cloud.holdsLists();
      assert.deepEqual(await look(3 * MINUTE), ["rent-1"]);
      const run = await handsIn("a"); // It isn't switched off yet, since that waits for AWS.
      await until("it has a run", () => machine.has() !== null);
      goesOn();
      await until("the dispatcher waits", () => here.said().includes("Waiting for the run on rent-1 to end.\n"));
      await switchMachine("rent-1", false);
      await until("it says that the machine stays", () => here.said().includes("rent-1 was switched on for test runs while it was being given back, so it stays.\n"));
      assert.deepEqual(await look(), []);
      machine.passAll();
      await allEnded([run]);
      await until("it has no run", isFree("ubuntu@rent-1"));
      assert.deepEqual([await look(3 * MINUTE), cloud.terminated()], [["rent-1"], []]);
      await until("it is terminated", () => cloud.terminated().length > 0);
    },
  ],
  [
    "at off, a machine is given back also when the file of the prices can't be read",
    null,
    async ({ cloud, look, works }) => {
      cloud.add("rent-1");
      mkdirSync(dispatcherFile("prices"));
      await works("ubuntu@rent-1");
      assert.deepEqual(await look(MINUTE), ["rent-1"]);
      await until("it is terminated", () => cloud.terminated().length > 0);
    },
  ],
  [
    "with no level set, a machine that was rented by hand is given back as soon as it has no run, and one without the tag stays",
    null,
    async ({ cloud, look, works, handsIn }) => {
      for (const [name, isTagged] of [["rent-1", true], ["rent-2", false]] as const) cloud.add(name, isTagged);
      writeFileSync(dispatcherFile("prices"), "0.16 ubuntu@rent-1\n0.16 ubuntu@rent-2\n");
      const machine = await works("ubuntu@rent-1");
      const run = await handsIn("a");
      await until("it has a run", () => machine.has() !== null);
      await works("ubuntu@rent-2");
      await look();
      await look();
      await look();
      assert.deepEqual(cloud.terminated(), []);
      machine.passAll();
      await allEnded([run]);
      await until("it has no run", isFree("ubuntu@rent-1"));
      await until("it is terminated", async () => {
        await look(); // The first can come before the worker has asked for another run.
        return cloud.terminated().length > 0;
      });
      await machine.leave();
      await look();
      await look();
      assert.deepEqual(cloud.terminated(), ["rent-1"]);
      assert.deepEqual(cloud.launched(), []);
    },
  ],
  [
    "a file with no level that hive knows leaves the dispatcher at the level that it had, which is off at first, and it says why once",
    "fast",
    async (scene) => {
      const { cloud, here, look, handsIn } = scene;
      await busyMini(scene);
      await handsIn("a");
      const file = dispatcherFile("rent-level");
      const said = () => here.said().split(`${file} has no level that hive knows. The levels are low, moderate, aggressive and off. Set one with hive rent level <level>.\n`).length - 1;
      await look();
      await look();
      assert.deepEqual([said(), cloud.calls()], [1, 0]);
      writeFileSync(file, "low\n");
      await look();
      assert.deepEqual(cloud.launched(), ["rent-1"]);
      writeFileSync(file, "fast\n");
      await handsIn("b");
      await look();
      assert.deepEqual([cloud.launched(), said()], [["rent-1", "rent-2"], 2], "the level is still low");
    },
  ],
  [
    "a dispatcher that starts again goes on at the level with the machines that AWS lists",
    "low",
    async (scene) => {
      const { cloud, look, works, handsIn } = scene;
      cloud.add("rent-1");
      await look();
      await scene.again();
      const machine = await works("ubuntu@rent-1");
      await handsIn("a");
      await until("rent-1 has a run", () => machine.has() !== null);
      await handsIn("b");
      await look();
      assert.deepEqual(cloud.launched(), ["rent-2"]);
    },
  ],
  [
    "when AWS can't be reached, the dispatcher says why once, asks again after 5 minutes, and gives out runs meanwhile",
    "low",
    async (scene) => {
      const { cloud, here, look, handsIn } = scene;
      const mini = await busyMini(scene);
      const run = await handsIn("a");
      cloud.fails("Unable to locate credentials");
      const why = cantReach("Unable to locate credentials");
      const said = () => here.said().split(why).length - 1;
      await look();
      assert.deepEqual([said(), (await standsHere())!.renting], [1, { rented: null, why: why.trimEnd() }]);
      await look(5 * MINUTE - SECOND);
      assert.equal(cloud.calls(), 1);
      mini.passAll();
      await allEnded([run]);
      await look();
      assert.deepEqual([cloud.calls(), said(), cloud.launched()], [2, 1, []]);
      cloud.fails(null);
      await look(5 * MINUTE);
      assert.deepEqual((await standsHere())!.renting, { rented: 0, why: null });
    },
  ],
  [
    "a launch that AWS refuses is said once and tried again after 5 minutes, while a machine that never connected is still given back",
    "low",
    async (scene) => {
      const { cloud, here, look, handsIn } = scene;
      await busyMini(scene);
      cloud.add("rent-1");
      await handsIn("a");
      await handsIn("b");
      const why = "An error occurred (UnauthorizedOperation) when calling the RunInstances operation: You are not authorized";
      const all = `No machine was rented as rent-2. AWS said:\n  hive-rent-arm64: ${why}`;
      const said = () => here.said().split(why).length - 1;
      cloud.fails(why, "run-instances");
      await look(6 * MINUTE);
      assert.ok(here.said().includes(`${all}\n`), here.said());
      assert.deepEqual((await standsHere())!.renting, { rented: 1, why: all });
      assert.deepEqual(await look(4 * MINUTE), ["rent-1"]);
      await until("rent-1 is given back", () => here.said().includes("Gave rent-1 back.\n"));
      assert.deepEqual([cloud.calls("run-instances"), said()], [1, 1]);
      cloud.fails(null, "run-instances");
      await look(MINUTE);
      assert.equal(cloud.launched().length, 2, "both runs have a machine on its way");
    },
  ],
  [
    "a machine that AWS doesn't terminate gets runs again, which is said once, and is given back 5 minutes later",
    "low",
    async ({ cloud, here, look, works }) => {
      cloud.add("rent-1");
      const machine = await works("ubuntu@rent-1");
      cloud.fails("You are not authorized", "terminate-instances");
      const why = `${cantReach("You are not authorized")}rent-1 wasn't given back. It gets test runs again.\n`;
      const said = () => here.said().split(why).length - 1;
      await look(3 * MINUTE);
      await until("it says why", () => said() > 0);
      assert.deepEqual([await look(4 * MINUTE), await look()], [[], []]);
      assert.deepEqual([cloud.calls("terminate-instances"), said()], [1, 1]);
      cloud.fails(null, "terminate-instances");
      assert.deepEqual(await look(MINUTE), ["rent-1"]);
      await until("it is terminated", () => cloud.terminated().length > 0);
      await machine.leave();
      await until("it is given back", () => here.said().includes("Gave rent-1 back.\n"));
    },
  ],
  [
    "a dispatcher that is stopped while AWS gives no answer to a launch ends at once, frees the lock and keeps the machine's price",
    "low",
    async (scene) => {
      const { cloud, here, pass, works, handsIn } = scene;
      await busyMini(scene);
      cloud.add("rent-1");
      const machine = await works("ubuntu@rent-1");
      cloud.hangsLaunches();
      await handsIn("a");
      await until("rent-1 has it", () => machine.has() !== null);
      await handsIn("b");
      pass(LOOK);
      await until("a machine is launched", () => cloud.launched().length > 0);
      const began = performance.now();
      await here.stop();
      assert.ok(performance.now() - began < 20_000, "it doesn't wait for aws");
      assert.ok(!existsSync(dispatcherFile("renting")), "the lock is free for the next one");
      assert.match(readFileSync(dispatcherFile("prices"), "utf8"), /^0\.16 ubuntu@rent-2$/m, "the machine may be there");
    },
  ],
];

for (const [what, level, play] of SCENES) test(what, async (t) => play(await sceneOf(t, level), t));

const NOW = 1_000 * MINUTE;
const run = (more: Partial<RunFact> = {}): RunFact => ({ of: "a", isTaken: false, isWanted: true, hasFree: false, isRuledOut: () => false, ...more });
/** That the run may not go to rent-1. */
const NOT_THERE = { isRuledOut: (name: string) => name === "ubuntu@rent-1" };
const worker = (stands: WorkerFact["stands"], minutes: number): WorkerFact => ({ name: "ubuntu@rent-1", stands, since: NOW - minutes * MINUTE });
const machine = (minutes: number, isLeaving = false): Machine => ({ name: "rent-1", since: NOW - minutes * MINUTE, isLeaving });

/** Each row is a run that waits, the one machine that is rented, how its worker stands, or null when none is connected, whether it gets no runs once it is, and what to do at low, or at the level that the row ends with. */
const DECIDES: [what: string, run: RunFact, machine: Machine | null, worker: WorkerFact | null, getsNone: boolean, does: Partial<Decision>, level?: "off" | "aggressive"][] = [
  ["rents for a run whose hive test is connected", run(), null, null, false, { rent: 1 }],
  ["rents none for a run whose hive test isn't connected", run({ isWanted: false }), null, null, false, {}],
  ["rents none for a run that a free machine with no price can take", run({ hasFree: true }), null, null, false, {}],
  ["rents beside a machine that is switched off, held or can't run tests", run(), machine(60), worker("unable", 1), false, { rent: 1 }],
  ["rents beside a machine that isn't connected yet and is switched off or held", run(), machine(1), null, true, { rent: 1 }],
  ["rents none beside a machine that is free", run(), machine(60), worker("free", 1), false, {}],
  ["rents none beside a machine that is still to ask for a run", run(), machine(60), worker("starting", 0), false, {}],
  ["rents beside a free machine that the run may not go to", run(NOT_THERE), machine(60), worker("free", 1), false, { rent: 1 }],
  ["rents beside a machine that is on its way and that the run may not go to", run(NOT_THERE), machine(1), null, false, { rent: 1 }],
  ["rents beside a machine that is being given back", run(), machine(60, true), worker("free", 9), false, { rent: 1 }],
  ["gives back a machine that is switched off, held or can't run tests once it is idle, and rents another", run(), machine(60), worker("unable", 3), false, { rent: 1, idle: ["rent-1"] }],
  ["gives back no machine that is still to ask for a run at off", run(), machine(60), worker("starting", 0), false, {}, "off"],
  ["gives back a machine that never asked for a run at off after a minute", run(), machine(60), worker("starting", 1), false, { idle: ["rent-1"] }, "off"],
  ["gives back no machine that isn't connected yet at off", run(), machine(9), null, false, {}, "off"],
  ["rents for a run that waits, and a spare", run(), null, null, false, { rent: 2 }, "aggressive"],
  ["rents a spare beside a free machine that the run may go to", run(), machine(60), worker("free", 1), false, { rent: 1 }, "aggressive"],
  ["rents one machine beside a free one that the run may not go to, which is the spare then", run(NOT_THERE), machine(60), worker("free", 60), false, { rent: 1 }, "aggressive"],
  ["keeps a machine that is still to ask for a run as the spare too", run(NOT_THERE), machine(60), worker("starting", 60), false, { rent: 1 }, "aggressive"],
  ["rents a spare beside a machine that has the one run", run({ isTaken: true }), machine(60), worker("busy", 1), false, { rent: 1 }, "aggressive"],
  ["rents a run's machine and a spare beside a machine that is switched off, held or can't run tests, and gives that one back once it is idle", run(), machine(60), worker("unable", 10), false, { rent: 2, idle: ["rent-1"] }, "aggressive"],
  ["rents no spare while no run waits and no machine has one", run({ isWanted: false }), null, null, false, {}, "aggressive"],
  ["gives back the machine that was the spare once it is idle and nothing is in use", run({ isWanted: false }), machine(60), worker("free", 10), false, { idle: ["rent-1"] }, "aggressive"],
];

for (const [what, one, its, stands, getsNone, does, level = "low"] of DECIDES) {
  test(`the level ${level} ${what}`, async () => {
    const facts = { runs: [one], workers: stands === null ? [] : [stands], getsNone: () => getsNone };
    assert.deepEqual(decide(level, facts, its === null ? [] : [its], NOW), { rent: 0, idle: [], silent: [], ...does });
  });
}

/** Each row is whether rent-2, which is idle longer than rent-1, is being given back, and which machines are given back then, while rent-3 has a run. */
const SPARES: [what: string, isLeaving: boolean, idle: string[]][] = [
  ["the machine that is idle longest as the spare, and gives back the other idle one", false, ["rent-1"]],
  ["an idle machine as the spare when the one that is idle longer is being given back", true, []],
];

for (const [what, isLeaving, idle] of SPARES) {
  test(`the level aggressive keeps ${what}, while a third has a run`, async () => {
    const workers = (["free", "free", "busy"] as const).map((stands, i): WorkerFact => ({ name: `ubuntu@rent-${i + 1}`, stands, since: NOW - [10, 30, 1][i]! * MINUTE }));
    const machines = names(3).map((name): Machine => ({ name, since: NOW - 60 * MINUTE, isLeaving: isLeaving && name === "rent-2" }));
    assert.deepEqual(decide("aggressive", { runs: [], workers, getsNone: () => false }, machines, NOW), { rent: 0, idle, silent: [] });
  });
}

for (const isFirst of [true, false]) {
  test(`a run that may not go to rent-1 gets rent-2, and one that may go to both gets rent-1, when the first waits ${isFirst ? "longer" : "less long"}`, async () => {
    const runs = [run({ of: "a", ...NOT_THERE }), run({ of: "b" })];
    const workers = names(2).map((name): WorkerFact => ({ name: `ubuntu@${name}`, stands: "free", since: NOW }));
    const machines = names(2).map((name): Machine => ({ name, since: NOW, isLeaving: false }));
    assert.equal(decide("low", { runs: isFirst ? runs : runs.toReversed(), workers, getsNone: () => false }, machines, NOW).rent, 0);
  });
}

const LOW = "The level is low: the dispatcher rents a machine for each run that waits, 5 at most, and gives each back after 3 minutes with no run.\n";
const MODERATE = "The level is moderate: the dispatcher rents a machine for each run that waits, 8 at most, and gives each back after 10 minutes with no run.\n";
const AGGRESSIVE = "The level is aggressive: the dispatcher rents a machine for each run that waits and 1 spare, 10 at most, and gives each back after 10 minutes with no run. The spare stays while a run waits or a rented machine has one.\n";
const OFF = "The level is off: the dispatcher rents no machines, and gives each one that is rented back as soon as it has no run.\n";
const NO_DISPATCHER = "No dispatcher is running, so this counts once one runs.\n";
const OLDER = "The dispatcher is of an older hive, so it doesn't go by the level. Stop it, then start it again.\n";
const ANSWERED_500 = "The dispatcher didn't say how its machines stand. It answered with 500.\n";
const UNKNOWN ="How many machines are rented can't be told.\n";
const NO_SIGN_IN = "Unable to locate credentials";

/** An answer of aws with two machines. */
const TWO: AwsAnswer = { prints: { Reservations: [{ Instances: names(2).map((name) => ({ InstanceId: `i-${name}`, InstanceType: "c8g.2xlarge", LaunchTime: "2026-12-22T14:02:00+00:00", State: { Name: "running" }, Tags: [{ Key: "hive-rent", Value: "yes" }, { Key: "Name", Value: name }] })) }] } };

/** What stands in for the rest: the file with the level, or null for none, or "a folder" in its place, what the dispatcher says of how it rents, or 500 for an error, or nothing when none runs, whether a machine has a price, or "a folder" in place of the file with the prices, and what aws answers. */
interface Around {
  file?: string | null;
  dispatcher?: object | 500;
  hasPrice?: boolean | "a folder";
  aws?: AwsAnswer;
}

/** Each row is what is there, the level that the command is given, or none, how it ends, the file with the level then, and how often it calls aws. The test's home folder is ~ in what it says. */
const SAYS: [what: string, around: Around, level: string | null, ends: { status: number; stdout: string; stderr: string }, file: string | null, calls: number][] = [
  ["sets low", { dispatcher: { renting: { rented: 0, why: null } } }, "low", { status: 0, stdout: LOW, stderr: "" }, "low\n", 0],
  ["sets moderate", { file: "low\n", dispatcher: { renting: { rented: 0, why: null } } }, "moderate", { status: 0, stdout: MODERATE, stderr: "" }, "moderate\n", 0],
  ["sets aggressive", { file: "low\n", dispatcher: { renting: { rented: 0, why: null } } }, "aggressive", { status: 0, stdout: AGGRESSIVE, stderr: "" }, "aggressive\n", 0],
  ["sets off, also with no dispatcher", { file: "low\n" }, "off", { status: 0, stdout: OFF + NO_DISPATCHER, stderr: "" }, "off\n", 0],
  ["sets a level in place of a word that is none", { file: "fast\n" }, "low", { status: 0, stdout: LOW + NO_DISPATCHER, stderr: "" }, "low\n", 0],
  ...["fast", "max", "constructor"].map((word): (typeof SAYS)[number] => [`refuses ${word}`, { file: "low\n" }, word, { status: 1, stdout: "", stderr: `There is no level called ${word}. The levels are low, moderate, aggressive and off.\n` }, "low\n", 0]),
  ["sets a level with a dispatcher of an older hive, and says so", { dispatcher: {} }, "low", { status: 0, stdout: LOW + OLDER, stderr: "" }, "low\n", 0],
  ["asks aws itself with a dispatcher of an older hive, and says so", { file: "low\n", dispatcher: {}, aws: TWO }, null, { status: 0, stdout: `${LOW}2 machines are rented.\n${OLDER}`, stderr: "" }, "low\n", 1],
  ["sets a level with a dispatcher that can't answer, and says so", { dispatcher: 500 }, "low", { status: 0, stdout: LOW + ANSWERED_500, stderr: "" }, "low\n", 0],
  ["asks aws itself with a dispatcher that can't answer, and says so", { file: "low\n", dispatcher: 500, aws: TWO }, null, { status: 0, stdout: `${LOW}2 machines are rented.\n${ANSWERED_500}`, stderr: "" }, "low\n", 1],
  ["says off when none was set, and calls no aws when hive never rented", {}, null, { status: 0, stdout: `${OFF}No machine is rented.\n${NO_DISPATCHER}`, stderr: "" }, null, 0],
  ["asks aws at off when hive has rented", { hasPrice: true, aws: TWO }, null, { status: 0, stdout: `${OFF}2 machines are rented.\n${NO_DISPATCHER}`, stderr: "" }, null, 1],
  ["asks aws at off when the file of the prices can't be read, since hive may have rented", { hasPrice: "a folder", aws: TWO }, null, { status: 0, stdout: `${OFF}2 machines are rented.\n${NO_DISPATCHER}`, stderr: "" }, null, 1],
  ["says how many machines the dispatcher has, and why it can't rent more", { file: "low\n", dispatcher: { renting: { rented: 1, why: "No machine was rented as rent-2. AWS said:\n  hive-rent-arm64: no" } } }, null, { status: 0, stdout: `${LOW}1 machine is rented.\nNo machine was rented as rent-2. AWS said:\n  hive-rent-arm64: no\n`, stderr: "" }, "low\n", 0],
  ["says how many machines the dispatcher has, and calls no aws", { file: "low\n", dispatcher: { renting: { rented: 1, why: null } } }, null, { status: 0, stdout: `${LOW}1 machine is rented.\n`, stderr: "" }, "low\n", 0],
  ["says why the dispatcher can't reach AWS", { file: "low\n", dispatcher: { renting: { rented: null, why: cantReach(NO_SIGN_IN).trimEnd() } } }, null, { status: 0, stdout: LOW + UNKNOWN + cantReach(NO_SIGN_IN), stderr: "" }, "low\n", 0],
  ["asks aws itself when the dispatcher hasn't looked yet", { file: "low\n", dispatcher: { renting: { rented: null, why: null } }, aws: TWO }, null, { status: 0, stdout: `${LOW}2 machines are rented.\n`, stderr: "" }, "low\n", 1],
  ["says why it can't reach AWS itself", { file: "low\n", aws: { says: NO_SIGN_IN } }, null, { status: 0, stdout: LOW + UNKNOWN + cantReach(NO_SIGN_IN) + NO_DISPATCHER, stderr: "" }, "low\n", 1],
  ["says so when the file has no level", { file: "fast\n" }, null, { status: 1, stdout: "", stderr: "~/.hive/dispatcher/rent-level has no level that hive knows. The levels are low, moderate, aggressive and off. Set one with hive rent level <level>.\n" }, "fast\n", 0],
  ["says so when the file can't be read", { file: "a folder" }, null, { status: 1, stdout: "", stderr: "The level at which the dispatcher rents can't be read from ~/.hive/dispatcher/rent-level: EISDIR: illegal operation on a directory, read\n" }, "a folder", 0],
  ["says so when the level can't be saved", { file: "a folder" }, "low", { status: 1, stdout: "", stderr: "The level can't be saved to ~/.hive/dispatcher/rent-level: EISDIR: illegal operation on a directory, rename '~/.hive/dispatcher/rent-level.new' -> '~/.hive/dispatcher/rent-level'\n" }, "a folder", 0],
];

for (const [what, { file = null, dispatcher, hasPrice = false, aws = "never" }, level, ends, after, calls] of SAYS) {
  test(`hive rent level ${what}`, async (t) => {
    if (dispatcher === undefined) ownHome(t, "exit 0");
    else await fakeDispatcher(t, (to) => to.writeHead(dispatcher === 500 ? 500 : 200).end(JSON.stringify({ workers: [], waiting: [], ...(dispatcher === 500 ? {} : dispatcher) })));
    const at = dispatcherFile("rent-level");
    mkdirSync(path.dirname(at), { recursive: true });
    if (file === "a folder") mkdirSync(at);
    else if (file !== null) writeFileSync(at, file);
    if (hasPrice === "a folder") mkdirSync(dispatcherFile("prices"));
    else if (hasPrice) writeFileSync(dispatcherFile("prices"), "0.16 ubuntu@rent-2\n");
    const called = fakeAws(t, aws);
    const ended = await new Promise((resolve) => {
      execFile(process.execPath, [CLI, "rent", "level", ...(level === null ? [] : [level])], { timeout: LIMIT, killSignal: "SIGKILL" }, (error, stdout, stderr) => {
        const [out, err] = [stdout, stderr].map((text) => text.replaceAll(process.env.HOME!, "~"));
        resolve({ status: error === null ? 0 : error.code, stdout: out, stderr: err });
      });
    });
    assert.deepEqual(ended, ends);
    if (after !== "a folder") assert.equal(existsSync(at) ? readFileSync(at, "utf8") : null, after);
    assert.equal(called().length, calls);
  });
}
