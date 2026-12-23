// Starts hive: rent level, test
// The level at which the dispatcher rents machines at AWS by itself: what hive
// rent level says of it, how many machines the dispatcher rents, when it gives
// them back, and when it lists one that was given back no more. The dispatcher
// runs in this process, by a clock that the test moves, and the workers and hive
// tests are requests to it.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import path from "node:path";
import type { TestContext } from "node:test";
import { USAGE } from "../../src/cli/usage.ts";
import { lock } from "../../src/lock.ts";
import { giveBack } from "../../src/runner/instances.ts";
import { levelNow, setLevel } from "../../src/runner/level.ts";
import { switchMachine } from "../../src/runner/off.ts";
import { momentOf, pricesNow } from "../../src/runner/prices.ts";
import { HOST, PROTOCOL, asText, ask, dispatcherFile, tokenHere } from "../../src/runner/reach.ts";
import type { Line } from "../../src/runner/reach.ts";
import { decide } from "../../src/runner/scaler.ts";
import type { Decision, Machine, RunFact, WorkerFact } from "../../src/runner/scaler.ts";
import { standsHere } from "../../src/runner/stands.ts";
import { CLI, LIMIT, dispatchHere, ownHome, repoWithFile, startTest, test, until } from "../dispatching.ts";
import type { Here } from "../dispatching.ts";
import { cloudAws, fakeAws } from "../fake-aws.ts";
import type { AwsAnswer, Cloud } from "../fake-aws.ts";
import { setEnv } from "../fake-claude.ts";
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
  /** Breaks its connection while it waits for a run, as when its machine is terminated, and waits until the dispatcher has it as gone. */
  vanish: () => Promise<void>;
}

/** A worker that is connected and hasn't asked for a run yet. */
interface Connected {
  /** Has it ask for runs from now on. */
  asks: () => Promise<Working>;
  /** Has it say once more what it said as it connected, as one that can't run the tests does every few seconds. */
  repeats: () => Promise<void>;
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
  /** Has a worker of that name connect without asking for a run, as one does first. With `unable`, it says that it can't run the tests, and why. */
  connects: (name: string, unable?: string) => Promise<Connected>;
  handsIn:(name: string, shard?: string) => Promise<HandedIn>;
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
  const answered = async (method: "GET" | "POST", token: "token" | "own-token", route: string, query: Record<string, string>, body = "", signal = stop.signal): Promise<IncomingMessage> => {
    const request = ask({ host: HOST, port: here.port, token: tokenHere(token) }, method, route, query, signal);
    request.end(body);
    const [answer] = (await once(request, "response")) as [IncomingMessage];
    answer.on("error", () => {}); // The dispatcher stops, or the test has ended.
    return answer;
  };
  const newSelf = (name: string) => ({ worker: name, id: randomUUID(), version: String(PROTOCOL) });
  const connects = async (name: string, unable?: string): Promise<Connected> => {
    const self = newSelf(name);
    const repeats = async () => void (await answered("GET", "token", "/work", { ...self, ...(unable === undefined ? {} : { unable }) })).resume();
    await repeats();
    return { asks: () => works(name, self), repeats };
  };
  const works = async (name: string, self = newSelf(name)): Promise<Working> => {
    let [has, passes, hasLeft] = [null as string | null, false, false];
    let ends: (how: Line) => void = () => {};
    const breaks = new AbortController();
    const goOn = async () => {
      while (!hasLeft) {
        const answer = await answered("GET", "token", "/work", { ...self, ready: "yes" }, "", AbortSignal.any([stop.signal, breaks.signal]));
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
      vanish: async () => {
        breaks.abort();
        await until(`${name} has gone`, async () => (await standOf(name))?.isConnected !== true); // It may be listed no more by then.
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
    works: (name) => works(name),
    connects,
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
/** How the dispatcher says that the worker of that name stands, or undefined when it doesn't list it. */
const standOf = async (name: string) => (await standsHere())!.machines.find((one) => one.name === name);
/** What all rented machines have cost in the last 7 days, as the dispatcher says it. */
const weekNow = async () => (await standsHere())!.rentedCost!.week;
const listedNoMore = (name: string) => `${name} was given back, so it is listed no more.\n`;

/** The files in which hive keeps something for a machine's name. */
const FILES: ("tiers" | "prices" | "off" | "held")[] = ["tiers", "prices", "off", "held"];

/** Has each of those files have a line for the worker of that name. */
function keepFor(name: string): void {
  for (const [file, line] of [["tiers", `4 ${name}`], ["prices", `6 ${name}`], ["off", name], ["held", name]] as const) appendFileSync(dispatcherFile(file), `${line}\n`);
}

/** Which of those files have a line for the worker of that name. */
const keptFor = (name: string, files = FILES) => files.filter((file) => existsSync(dispatcherFile(file)) && readFileSync(dispatcherFile(file), "utf8").split("\n").some((line) => line.split(" ").at(-1) === name));

/** What the dispatcher says when it can't read the file as it takes away what is kept for rent-1. */
const CANT_READ = { held: "Whether rent-1 is held can't be told", prices: "The prices of the rented machines can't be read" };

/** Has the machine called `name`, which has a price, go in that way while the file is a folder, so that what is kept for its name can't be taken away, and waits until the dispatcher has said so. */
async function cantForget({ cloud, here, look, works }: Scene, how: "the dispatcher gave back" | "is listed no more" | "went 10 minutes ago", file: keyof typeof CANT_READ, name = "rent-1"): Promise<void> {
  const breaks = () => {
    rmSync(dispatcherFile(file), { force: true });
    mkdirSync(dispatcherFile(file));
  };
  writeFileSync(dispatcherFile("prices"), `6 ubuntu@${name}\n`);
  if (how === "went 10 minutes ago") {
    breaks();
    await look();
    await look(10 * MINUTE);
  } else {
    cloud.add(name);
    const machine = await works(`ubuntu@${name}`);
    if (how === "is listed no more") {
      breaks();
      cloud.takesBack(name);
      await machine.vanish();
      await look();
    } else {
      assert.deepEqual(await look(3 * MINUTE), [name]);
      await until("it is terminated", () => cloud.terminated().length > 0);
      breaks();
      await machine.leave();
    }
  }
  await until("it says why", () => here.said().includes(CANT_READ[file]));
}

const isFree = (name: string) => async () => (await standsHere())!.machines.some((one) => one.name === name && one.state === "idle");

/** Waits until the machine, which has no run any more, is given back by the rules of off: within a minute by the test's clock, where low takes 3. The first look can come before its worker has asked for another run. */
async function givenBackAtOnce({ cloud, look }: Scene, name: string): Promise<void> {
  let leaving: string[] = [];
  for (let looks = 0; looks < 4 && leaving.length === 0; looks++) leaving = await look();
  assert.deepEqual(leaving, [name], "it is given back within a minute");
  await until("it is terminated", () => cloud.terminated().length > 0);
}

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

const [ARM, X86] = ["hive-rent-arm64", "hive-rent-x86_64"];
const ALL = sorted(names(32));
const refusal = (code: string, why: string) => `An error occurred (${code}) when calling the RunInstances operation: ${why}`;
const NO_ROOM = refusal("InsufficientInstanceCapacity", "There is no Spot capacity available that matches your request");
const NOT_THERE_AT_AWS = refusal("InvalidLaunchTemplateName.NotFoundException", "The specified launch template does not exist");
const NOT_ALLOWED = refusal("UnauthorizedOperation", "You are not authorized");

/** Each row is what AWS says at max to a launch from the arm64 template and from the x86_64 one, which works for null, how many machines are launched then, and how often the dispatcher says that the arm64 template isn't there. */
const TEMPLATES_AT_MAX: [what: string, arm: string, x86: string | null, rents: number, skips: number][] = [
  ["has no room in the arm64 template, all 32 come from the x86_64 one", NO_ROOM, null, 32, 0],
  ["has no arm64 template, all 32 come from the x86_64 one, and that is said once", NOT_THERE_AT_AWS, null, 32, 1],
  ["has no room in either spot template, none is rented, on demand neither, and why is said once", NO_ROOM, NO_ROOM, 0, 0],
];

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
    ["with test-shards: 4 at max while 8 machines are idle goes as 8 shards", 4, "max", 8, 8, "The tests run as 8 shards, the most at the level max, and what they print shows once all have ended."],
    ["with test-shards: 4 at max while 9 machines are idle goes as no more than 8 shards", 4, "max", 9, 8, "The tests run as 8 shards, the most at the level max, and what they print shows once all have ended."],
    ["with test-shards: 4 at max while 5 machines are idle goes as 5 shards", 4, "max", 5, 5, "The tests run as 5 shards, one for each machine that is free, and what they print shows once all have ended."],
    ["with test-shards: 10 at max while 10 machines are idle goes as the 10 shards that hive.yaml says", 10, "max", 10, 10, "The tests run as 10 shards, as the repo's hive.yaml says, and what they print shows once all have ended."],
    ["with test-shards: 4 at max while 1 machine is idle goes as one", 4, "max", 1, 0, "The tests run as one, since fewer than 2 machines are free."],
    ["with test-shards: 4 at max while a run waits goes as one", 4, "max", 0, 0, "The tests run as one, since 1 run waits for a machine."],
    ["with no test-shards at max while 8 machines are idle goes as one", undefined, "max", 8, 0, null],
    ["with test-shards: 4 at low while 8 machines are idle goes as the 4 shards that hive.yaml says", 4, "low", 8, 4, "The tests run as 4 shards, as the repo's hive.yaml says, and what they print shows once all have ended."],
  ] as [what: string, testShards: number | undefined, level: string, idle: number, shards: number, says: string | null][]).map(([what, testShards, level, idle, shards, says]): (typeof SCENES)[number] => [
    `a run of all the tests ${what}`,
    "off",
    async (scene, t) => {
      await setLevel(level, "2h"); // The clock stands still, so the dispatcher rents none.
      const mini = idle === 0 ? await busyMini(scene) : null; // With none idle, a run waits.
      if (mini !== null) await scene.handsIn("a");
      for (const name of names(idle)) (await scene.works(`ubuntu@${name}`)).passAll();
      const run = startTest(t, repoWithFile(t, testShards).checkout);
      if (mini !== null) await until("hive test says how the tests run", () => run.said().includes("The tests run as "));
      mini?.passAll();
      assert.equal(await run.ended, 0, run.said());
      assert.deepEqual(run.said().match(/^The tests run as .*$/gm), says === null ? null : [says]);
      const passed = run.said().match(/^Shard \d+ of \d+ passed on /gm) ?? [];
      assert.deepEqual(sorted(passed), sorted(Array.from({ length: shards }, (_, i) => `Shard ${i + 1} of ${shards} passed on `)));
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
    "a machine that is rented under a name that was left switched off takes the waiting run, and no second one is rented for it",
    "low",
    async (scene) => {
      const { cloud, here, look, works, handsIn } = scene;
      await busyMini(scene);
      writeFileSync(dispatcherFile("off"), "this Mac\nubuntu@rent-1\n");
      await handsIn("a");
      for (let i = 0; i < 3; i++) await look();
      assert.deepEqual(cloud.launched(), ["rent-1"]);
      assert.match(here.said(), /^rent-1 was switched off for test runs, and is switched on for the new machine\.\n[^]*^Rented rent-1, /m);
      assert.equal(readFileSync(dispatcherFile("off"), "utf8"), "this Mac\n");
      const machine = await works("ubuntu@rent-1");
      await until("rent-1 has the run", () => machine.has() !== null);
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
    async (scene) => {
      const { cloud, look, works, handsIn } = scene;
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
      await givenBackAtOnce(scene, "rent-1");
      await machine.leave();
      await look();
      await look();
      assert.deepEqual(cloud.terminated(), ["rent-1"]);
      assert.deepEqual(cloud.launched(), []);
    },
  ],
  ...([
    ["hasn't asked for a run 2 minutes after it connected", undefined, 2 * MINUTE],
    ["says at first that it can't run the tests", "just isn't installed", LOOK],
  ] as [string, string | undefined, number][]).map(([what, unable, ms]): (typeof SCENES)[number] => [
    `at off, a machine that ${what} isn't given back while a run waits, takes it, and is given back once it has no run`,
    "off",
    async (scene) => {
      const { cloud, look, connects, handsIn } = scene;
      cloud.add("rent-1");
      writeFileSync(dispatcherFile("prices"), "0.16 ubuntu@rent-1\n");
      await busyMini(scene);
      const run = await handsIn("a");
      const connected = await connects("ubuntu@rent-1", unable);
      assert.deepEqual(await look(ms), []);
      const machine = await connected.asks();
      await until("rent-1 has the run", () => machine.has() === "/a");
      machine.passAll();
      await allEnded([run]);
      await until("it has no run", isFree("ubuntu@rent-1"));
      await givenBackAtOnce(scene, "rent-1");
      assert.deepEqual([cloud.launched(), cloud.terminated()], [[], ["rent-1"]]);
    },
  ]),
  [
    "at off, a machine that goes on saying that it can't run the tests is given back a minute after it first said so, though a run waits",
    "off",
    async (scene) => {
      const { cloud, look, connects, handsIn } = scene;
      cloud.add("rent-1");
      writeFileSync(dispatcherFile("prices"), "0.16 ubuntu@rent-1\n");
      await busyMini(scene);
      await handsIn("a");
      const connected = await connects("ubuntu@rent-1", "just isn't installed");
      for (let i = 0; i < 3; i++) {
        assert.deepEqual(await look(), []);
        await connected.repeats();
      }
      assert.deepEqual(await look(), ["rent-1"]);
    },
  ],
  ...([["switched off", "off"], ["held", "held"]] as const).map(([what, file]): (typeof SCENES)[number] => [
    `at off, a machine that is ${what} and says that it can't run the tests is given back at the first look, though a run waits`,
    "off",
    async (scene) => {
      const { cloud, look, connects, handsIn } = scene;
      cloud.add("rent-1");
      writeFileSync(dispatcherFile("prices"), "0.16 ubuntu@rent-1\n");
      appendFileSync(dispatcherFile(file), "ubuntu@rent-1\n");
      await busyMini(scene);
      await handsIn("a");
      await connects("ubuntu@rent-1", "just isn't installed");
      assert.deepEqual(await look(), ["rent-1"]);
    },
  ]),
  [
    "a machine whose waiting run another one took while AWS couldn't be reached is given back 3 minutes after that, and not at the first look that works",
    "low",
    async (scene) => {
      const { cloud, look, connects, handsIn } = scene;
      cloud.add("rent-1");
      const mini = await busyMini(scene);
      await connects("ubuntu@rent-1");
      await handsIn("a");
      cloud.fails("Unable to locate credentials");
      for (const ms of [LOOK, 4 * MINUTE]) assert.deepEqual(await look(ms), []);
      mini.ends({ code: 0 });
      await until("mini has the run", () => mini.has() === "/a");
      cloud.fails(null);
      assert.deepEqual(await look(MINUTE), [], "the first look that AWS answers");
      assert.deepEqual(await look(2 * MINUTE - LOOK), []);
      assert.deepEqual(await look(), ["rent-1"]);
    },
  ],
  [
    "a machine that a run waited for is given back 3 minutes after another one took that run",
    "low",
    async (scene) => {
      const { cloud, look, connects, handsIn } = scene;
      cloud.add("rent-1");
      const mini = await busyMini(scene);
      await connects("ubuntu@rent-1");
      await handsIn("a");
      assert.deepEqual(await look(5 * MINUTE), []);
      mini.ends({ code: 0 });
      await until("mini has the run", () => mini.has() === "/a");
      assert.deepEqual(await look(3 * MINUTE - LOOK), []);
      assert.deepEqual(await look(), ["rent-1"]);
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
      const said = () => here.said().split(`${file} has no level that hive knows. The levels are low, moderate, aggressive, max and off. Set one with hive rent level <level>.\n`).length - 1;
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
    "a level set for 30 minutes has a machine rented for a run that waits, and after that the level is off again and the machine is given back once it has no run",
    "off",
    async (scene) => {
      const { cloud, look, works, handsIn } = scene;
      await busyMini(scene);
      const run = await handsIn("a");
      await look();
      assert.deepEqual(cloud.launched(), []);
      await setLevel("low", "30m");
      await look();
      assert.deepEqual(cloud.launched(), ["rent-1"]);
      const machine = await works("ubuntu@rent-1");
      await until("rent-1 has the run", () => machine.has() !== null);
      assert.deepEqual([await look(30 * MINUTE - LOOK - SECOND), levelNow()], [[], "low"]);
      assert.deepEqual([await look(), levelNow()], [[], "off"]);
      machine.passAll();
      await allEnded([run]);
      await until("it has no run", isFree("ubuntu@rent-1"));
      await givenBackAtOnce(scene, "rent-1");
      assert.deepEqual([cloud.launched(), cloud.terminated()], [["rent-1"], ["rent-1"]]);
    },
  ],
  [
    "a dispatcher that starts again within the time of a level goes on with it until the same moment",
    "off",
    async (scene) => {
      const { cloud, look, pass, works, handsIn } = scene;
      await setLevel("low", "30m");
      pass(10 * MINUTE);
      await scene.again();
      await busyMini(scene);
      await handsIn("a");
      await look();
      assert.deepEqual(cloud.launched(), ["rent-1"]);
      const machine = await works("ubuntu@rent-1");
      await until("rent-1 has the run", () => machine.has() !== null);
      await handsIn("b");
      await look(20 * MINUTE - LOOK - SECOND);
      assert.deepEqual(cloud.launched(), ["rent-1", "rent-2"], "the level holds for one more second");
      await handsIn("c");
      await look();
      assert.deepEqual(cloud.launched(), ["rent-1", "rent-2"]);
    },
  ],
  [
    "a dispatcher that starts again after the time of a level goes by the level before",
    "off",
    async (scene) => {
      const { cloud, look, pass, handsIn } = scene;
      await setLevel("low", "30m");
      pass(30 * MINUTE);
      await scene.again();
      await busyMini(scene);
      await handsIn("a");
      await look();
      await look();
      assert.deepEqual(cloud.launched(), []);
    },
  ],
  [
    "a level for a while also ends on time when its file can't be understood any more by then",
    "off",
    async (scene) => {
      const { cloud, look, handsIn } = scene;
      await busyMini(scene);
      await setLevel("low", "30m");
      await look();
      writeFileSync(dispatcherFile("rent-level"), "fast\n");
      await handsIn("a");
      await look();
      assert.deepEqual(cloud.launched(), ["rent-1"], "the level is still low");
      await handsIn("b");
      await look(30 * MINUTE);
      assert.deepEqual(cloud.launched(), ["rent-1"]);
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
  [
    "at max, 32 machines are rented with no run waiting and held while they are idle, one that AWS takes back is rented again a minute later, and all are given back once the time is over",
    "off",
    async ({ cloud, look, works }) => {
      await setLevel("max", "2h");
      await look();
      assert.deepEqual(sorted(cloud.launched()), ALL);
      assert.deepEqual(sorted(cloud.tries()), sorted(names(32).map((name) => `${ARM} ${name}`)));
      const machines = new Map<string, Working>();
      for (const name of names(32)) machines.set(name, await works(`ubuntu@${name}`));
      for (const ms of [LOOK, 60 * MINUTE]) assert.deepEqual(await look(ms), []);
      assert.deepEqual([cloud.launched().length, cloud.terminated()], [32, []]);
      assert.deepEqual((await standsHere())!.renting, { rented: 32, why: null });

      cloud.takesBack("rent-5");
      await machines.get("rent-5")!.leave();
      for (const ms of [LOOK, LOOK, MINUTE - LOOK - SECOND]) await look(ms); // The first one notices it.
      assert.equal(cloud.launched().length, 32, "it isn't a minute yet");
      await look();
      assert.deepEqual(cloud.launched().slice(32), ["rent-5"]);
      await works("ubuntu@rent-5");

      assert.deepEqual([await look(30 * MINUTE), levelNow()], [[], "max"]);
      const leaving = await look(30 * MINUTE);
      assert.deepEqual([sorted(leaving), levelNow()], [ALL, "off"]);
      await until("each machine is terminated", () => cloud.terminated().length >= 32);
      assert.deepEqual(sorted(cloud.terminated()), ALL);
    },
  ],
  ...TEMPLATES_AT_MAX.map(([what, arm, x86, rents, skips]): (typeof SCENES)[number] => [
    `at max, when AWS ${what}`,
    "off",
    async ({ cloud, here, look }) => {
      cloud.refuses(ARM, arm);
      if (x86 !== null) cloud.refuses(X86, x86);
      await setLevel("max", "2h");
      await look();
      assert.equal(cloud.launched().length, rents);
      const tries = cloud.tries();
      assert.deepEqual(sorted(tries.filter((one) => one.startsWith(`${X86} `))), sorted(names(32).map((name) => `${X86} ${name}`)));
      assert.ok(tries.every((one) => [ARM, X86].includes(one.split(" ")[0]!)), "none on demand");
      assert.equal(here.said().split(`There is no launch template called ${ARM} at AWS, so it is skipped.\n`).length - 1, skips);
      assert.equal(here.said().split("No machine was rented as ").length - 1, rents === 0 ? 1 : 0);
    },
  ]),
  [
    "at max, a machine that AWS refuses keeps no other from being rented, is tried again once a minute, and why is said once",
    "off",
    async ({ cloud, here, look }) => {
      const triesOf = (name: string) => cloud.tries().filter((one) => one.endsWith(` ${name}`)).length;
      const said = () => here.said().split(NOT_ALLOWED).length - 1;
      for (const name of ["rent-5", "rent-7"]) cloud.refuses(name, `${NOT_ALLOWED} Encoded authorization failure message: ${name}abc`);
      await setLevel("max", "2h");
      for (let i = 0; i < 4; i++) await look();
      assert.deepEqual([cloud.launched().length, triesOf("rent-5"), triesOf("rent-7"), said()], [30, 1, 1, 1]);
      const { rented, why } = (await standsHere())!.renting!;
      assert.equal(rented, 30);
      assert.match(why!, /^No machine was rented as rent-[57]\. AWS said:\n {2}hive-rent-arm64: An error occurred \(UnauthorizedOperation\)/);
      assert.ok(!/ubuntu@rent-[57]$/m.test(readFileSync(dispatcherFile("prices"), "utf8")), "neither has a price");
      await look();
      assert.deepEqual([cloud.launched().length, triesOf("rent-5"), triesOf("rent-7"), said()], [30, 2, 2, 1]);
      for (const name of ["rent-5", "rent-7"]) cloud.refuses(name, null);
      await look(MINUTE);
      assert.deepEqual(sorted(cloud.launched()), ALL);
      assert.deepEqual((await standsHere())!.renting, { rented: 32, why: null });
    },
  ],
  [
    "at max, 32 machines are rented at the next look, also after a launch that failed at another level and while a run waits that may not go to rent-1",
    "low",
    async (scene) => {
      const { cloud, here, look, works, handsIn } = scene;
      await busyMini(scene);
      await handsIn("a");
      await look();
      const first = await works("ubuntu@rent-1");
      await until("rent-1 has the run", () => first.has() !== null);
      await look(); // It sees that AWS lists rent-1.
      cloud.fails(NOT_ALLOWED, "run-instances");
      first.ends({ unstarted: "just isn't installed" });
      await until("the run waits again", async () => first.has() === null && (await standsHere())!.waiting === 1);
      cloud.takesBack("rent-1");
      await first.leave();
      await look();
      assert.ok(here.said().includes("No machine was rented as rent-2."), here.said());
      cloud.fails(null, "run-instances");
      await setLevel("max", "2h");
      await look();
      assert.deepEqual(sorted(cloud.launched().slice(1)), ALL);
    },
  ],
  [
    "at max, 8 machines are launched at a time, and runs go on meanwhile",
    "off",
    async (scene) => {
      const { cloud, look, handsIn } = scene;
      const mini = await busyMini(scene);
      const goesOn = cloud.holdsLaunches();
      await setLevel("max", "2h");
      const looked = look();
      await until("8 are being launched", () => cloud.launched().length >= 8);
      const run = await handsIn("a");
      mini.passAll();
      await allEnded([run]);
      assert.equal(cloud.launched().length, 8);
      goesOn();
      await looked;
      assert.deepEqual(sorted(cloud.launched()), ALL);
    },
  ],
  ...([
    ["the time of max ends", async ({ pass }) => pass(30 * MINUTE)],
    ["the human sets off", async () => void (await setLevel("off"))],
  ] as [string, (scene: Scene) => Promise<void>][]).map(([what, ends]): (typeof SCENES)[number] => [
    `when ${what} while machines are being launched, no more are`,
    "off",
    async (scene) => {
      const { cloud, look } = scene;
      const goesOn = cloud.holdsLaunches();
      await setLevel("max", "30m");
      const looked = look();
      await until("8 are being launched", () => cloud.launched().length >= 8);
      await ends(scene);
      goesOn();
      await looked;
      await look();
      assert.equal(cloud.launched().length, 8);
    },
  ]),
  ...([
    ["with no instance", "low", "ubuntu@rent-1", () => {}],
    ["with no instance at off, where one has a price", "off", "ubuntu@rent-1", () => writeFileSync(dispatcherFile("prices"), "0.16 ubuntu@rent-2\n")],
    ["whose instance has no tag", "low", "ubuntu@rent-1", (cloud) => cloud.add("rent-1", false)],
    ["whose name has no user", "low", "rent-32", () => {}],
    ...["ubuntu@rent-7", "ubuntu@rent-33", "ubuntu@rent-48213"].map((name) => [`called ${name}`, "low", name, () => {}]),
  ] as [string, string, string, (cloud: Cloud) => void][]).map(([what, level, name, arrange]): (typeof SCENES)[number] => [
    `a rented worker that has gone, ${what}, is listed no more from the next look on`,
    level,
    async ({ cloud, here, look, works }) => {
      arrange(cloud);
      await (await works(name)).vanish();
      await look();
      assert.equal(await standOf(name), undefined);
      assert.ok(here.said().includes(listedNoMore(name.replace("ubuntu@", ""))), here.said());
    },
  ]),
  ...([
    ["a rented worker whose instance still runs", "low", "ubuntu@rent-1", (cloud) => cloud.add("rent-1"), LOOK],
    ["a rented worker at off, where no machine has a price and AWS isn't asked,", "off", "ubuntu@rent-1", () => {}, 60 * MINUTE],
    ...["mini-1", "ubuntu@rent-0", "ubuntu@rent-01", "rent-1@mini-1", "ubuntu@my-rent-1"].map((name) => [`a worker called ${name}`, "low", name, () => {}, 60 * MINUTE]),
  ] as [string, string, string, (cloud: Cloud) => void, number][]).map(([what, level, name, arrange, ms]): (typeof SCENES)[number] => [
    `${what} stays listed as unreachable once it has gone`,
    level,
    async ({ cloud, here, look, works }) => {
      arrange(cloud);
      await (await works(name)).vanish();
      for (let i = 0; i < 3; i++) await look(ms);
      assert.equal((await standOf(name))?.state, "unreachable");
      assert.ok(!here.said().includes("listed no more"), here.said());
      if (level === "off") assert.equal(cloud.calls(), 0);
    },
  ]),
  [
    "a rented worker that has gone stays listed while AWS can't be reached, and is listed no more once it can",
    "low",
    async ({ cloud, here, look, works }) => {
      cloud.fails("Unable to locate credentials");
      await (await works("ubuntu@rent-1")).vanish();
      for (let i = 0; i < 3; i++) await look();
      assert.equal((await standOf("ubuntu@rent-1"))?.state, "unreachable");
      assert.ok(!here.said().includes("listed no more"), here.said());
      cloud.fails(null);
      await look(5 * MINUTE);
      assert.equal(await standOf("ubuntu@rent-1"), undefined);
    },
  ],
  [
    "that a machine is listed no more is said once, also when it had two workers, and one that asks again is listed again and stays while it is connected",
    "low",
    async ({ here, look, works }) => {
      for (const name of ["#x@rent-3", "ubuntu@rent-3"]) await (await works(name)).vanish();
      const said = () => here.said().split(listedNoMore("rent-3")).length - 1;
      for (let i = 0; i < 3; i++) await look();
      assert.equal(said(), 1, here.said());
      assert.deepEqual((await standsHere())!.machines.slice(1), []);
      await works("ubuntu@rent-3"); // It waits until the dispatcher lists it as connected.
      for (let i = 0; i < 2; i++) await look();
      assert.equal((await standOf("ubuntu@rent-3"))?.state, "idle");
      assert.equal(said(), 1, here.said());
    },
  ],
  ...([
    ["by the dispatcher", async ({ cloud, look }, machine) => {
      assert.deepEqual(await look(3 * MINUTE), ["rent-1"]);
      await until("it is terminated", () => cloud.terminated().length > 0);
      const cost = await weekNow();
      await machine.leave();
      return cost;
    }],
    ["by hive rent down", async ({ cloud, look }, machine) => {
      assert.deepEqual(await look(2 * MINUTE), []);
      const giving = giveBack("rent-1", { say: () => {}, stop: new AbortController().signal });
      await until("it is terminated", () => cloud.terminated().length > 0);
      const cost = await weekNow();
      await machine.leave();
      await giving;
      return cost;
    }],
    ["at AWS, so that it is listed no more", async ({ cloud, look, works }, machine) => {
      assert.deepEqual(await look(2 * MINUTE), []);
      cloud.takesBack("rent-1");
      await machine.vanish();
      await (await works("ubuntu@rent-1")).vanish(); // It was last heard from just now, so its cost counts up to here.
      const cost = await weekNow();
      await look();
      assert.equal(await standOf("ubuntu@rent-1"), undefined);
      return cost;
    }],
  ] as [string, (scene: Scene, machine: Working) => Promise<number>][]).map(([what, goes]): (typeof SCENES)[number] => [
    `a machine that is given back ${what} has no tier, no price and no mark any more, and what it cost stays`,
    "low",
    async (scene) => {
      const { cloud, works } = scene;
      for (const name of ["rent-1", "rent-10"]) {
        cloud.add(name);
        keepFor(`ubuntu@${name}`);
      }
      const before = await goes(scene, await works("ubuntu@rent-1"));
      assert.ok(before > 0.19, `it has cost $${before}`); // 2 minutes at $6 an hour.
      await until("nothing is kept for it", () => keptFor("ubuntu@rent-1").length === 0);
      assert.deepEqual(keptFor("ubuntu@rent-10"), FILES);
      assert.equal((await weekNow()).toFixed(6), before.toFixed(6)); // By now the dispatcher has read that it has no price.
      const [line, ...more] = readFileSync(path.join(process.env.HOME!, ".hive/rented.jsonl"), "utf8").trim().split("\n").map((text) => JSON.parse(text) as { name: string; price: number; cost: number });
      assert.deepEqual([line!.name, line!.price, line!.cost.toFixed(6), more], ["ubuntu@rent-1", 6, before.toFixed(6), []]);
      const list = await pricesNow();
      assert.ok(!/rent-1\b/.test(list) && list.endsWith(`\n7 days   $${before.toFixed(2)}`), list);
    },
  ]),
  ...([
    ["whose worker left and whose instance is gone", async ({ cloud, works }) => {
      cloud.add("rent-7");
      const machine = await works("ubuntu@rent-7");
      cloud.takesBack("rent-7");
      await machine.leave();
    }],
    ["that has no worker and no instance", async () => {}],
  ] as [string, (scene: Scene) => Promise<void>][]).map(([what, arrange]): (typeof SCENES)[number] => [
    `what is kept for a rented machine ${what} goes after 10 minutes, but not for one whose worker is connected or that has another name`,
    "low",
    async (scene) => {
      const { look, works } = scene;
      const others = ["ubuntu@rent-2", "ubuntu@rent-0", "ubuntu@rent-01", "ubuntu@my-rent-1", "rent-7@mini-1"];
      for (const name of ["ubuntu@rent-7", ...others]) keepFor(name);
      await works("ubuntu@rent-2"); // Its instance has no tag, so AWS doesn't list it.
      await arrange(scene);
      await look();
      await look(10 * MINUTE - SECOND);
      assert.deepEqual(keptFor("ubuntu@rent-7"), FILES, "it isn't 10 minutes yet");
      await look();
      assert.deepEqual(keptFor("ubuntu@rent-7"), []);
      for (const name of others) assert.deepEqual(keptFor(name), FILES, name);
    },
  ]),
  [
    "what is kept for a machine that has gone stays while another hive rents machines, and goes once that is done",
    "low",
    async ({ look, works }) => {
      for (const name of ["ubuntu@rent-1", "ubuntu@rent-2"]) keepFor(name);
      const free = lock(dispatcherFile("renting"), "another hive is renting machines")!;
      await (await works("ubuntu@rent-2")).vanish();
      for (const ms of [LOOK, 11 * MINUTE]) {
        await look(ms);
        assert.equal(await standOf("ubuntu@rent-2"), undefined);
        for (const name of ["ubuntu@rent-1", "ubuntu@rent-2"]) assert.deepEqual(keptFor(name), FILES, name);
      }
      free();
      await look();
      for (const name of ["ubuntu@rent-1", "ubuntu@rent-2"]) assert.deepEqual(keptFor(name), [], name);
    },
  ],
  [
    "a price that is set at off for a machine that is still to be launched stays, though the last one of its name went long before",
    "off",
    async ({ cloud, look }) => {
      writeFileSync(dispatcherFile("prices"), "6 ubuntu@rent-1\n");
      await look();
      assert.equal(cloud.calls(), 1);
      writeFileSync(dispatcherFile("prices"), "");
      await look(20 * MINUTE);
      assert.equal(cloud.calls(), 1);
      writeFileSync(dispatcherFile("prices"), "6 ubuntu@rent-1\n");
      await look();
      assert.equal(cloud.calls(), 2);
      assert.deepEqual(keptFor("ubuntu@rent-1"), ["prices"]);
    },
  ],
  [
    "that what is kept for a machine that has gone can't be taken away is said once, and its price goes once it can",
    "low",
    async ({ here, look }) => {
      writeFileSync(dispatcherFile("prices"), "6 ubuntu@rent-1\n");
      mkdirSync(dispatcherFile("held"));
      await look();
      for (const ms of [10 * MINUTE, 5 * MINUTE]) await look(ms);
      assert.deepEqual(keptFor("ubuntu@rent-1", ["prices"]), ["prices"]);
      assert.equal(here.said().split("Whether rent-1 is held can't be told").length - 1, 1, here.said());
      rmSync(dispatcherFile("held"), { recursive: true });
      await look(5 * MINUTE);
      assert.deepEqual(keptFor("ubuntu@rent-1"), []);
    },
  ],
  ...(["the dispatcher gave back", "is listed no more"] as const).flatMap((what) => [1, 2].map((times): (typeof SCENES)[number] => [
    `what is kept for a machine that ${what} goes 5 minutes after it couldn't be taken away ${times === 1 ? "once" : "twice"}, and why is said once`,
    "low",
    async (scene) => {
      const { here, look } = scene;
      await cantForget(scene, what, "held");
      if (times === 2) await look(5 * MINUTE);
      assert.equal(here.said().split(CANT_READ.held).length - 1, 1, here.said());
      rmSync(dispatcherFile("held"), { recursive: true });
      await look(5 * MINUTE - SECOND);
      assert.ok(keptFor("ubuntu@rent-1").includes("prices"), "it isn't 5 minutes yet");
      await look();
      assert.deepEqual(keptFor("ubuntu@rent-1"), []);
    },
  ])),
  ...([
    ["the dispatcher gave back", "prices", "once the file is gone", async () => {
      writeFileSync(dispatcherFile("tiers"), "4 ubuntu@rent-1\n");
    }],
    ["is listed no more", "prices", "once the file is gone", async () => {}],
    ["is listed no more", "held", "in place of the old one", async ({ look }) => {
      writeFileSync(dispatcherFile("prices"), "");
      await look();
    }],
    ["went 10 minutes ago", "held", "in place of the old one", async ({ look }) => {
      writeFileSync(dispatcherFile("prices"), "");
      await look();
    }],
    ["the dispatcher gave back", "held", "in place of the old one while AWS can't be reached", async ({ cloud, look }) => {
      cloud.fails("Unable to locate credentials");
      await look();
      writeFileSync(dispatcherFile("prices"), "");
      await look();
      cloud.fails(null);
    }],
  ] as [Parameters<typeof cantForget>[1], keyof typeof CANT_READ, string, (scene: Scene) => Promise<void>][]).map(([what, file, when, clears]): (typeof SCENES)[number] => [
    `a price that is set ${when} for the name of a machine that ${what} stays for 10 minutes, though what was kept before couldn't be taken away as ${file} couldn't be read`,
    "low",
    async (scene) => {
      const { look } = scene;
      await cantForget(scene, what, file);
      rmSync(dispatcherFile(file), { recursive: true });
      await clears(scene);
      writeFileSync(dispatcherFile("prices"), "6 ubuntu@rent-1\n");
      const kept = keptFor("ubuntu@rent-1");
      await look(5 * MINUTE);
      assert.deepEqual(keptFor("ubuntu@rent-1"), kept, "it stays when the old one would be tried again");
      await look(10 * MINUTE - SECOND);
      assert.deepEqual(keptFor("ubuntu@rent-1"), kept, "it isn't 10 minutes yet");
      await look();
      assert.deepEqual(keptFor("ubuntu@rent-1"), []);
    },
  ]),
  [
    "a price that is set for a machine called my-box stays, though the dispatcher gave back one by that name and couldn't take away what was kept for it",
    "low",
    async (scene) => {
      await cantForget(scene, "the dispatcher gave back", "prices", "my-box");
      rmSync(dispatcherFile("prices"), { recursive: true });
      writeFileSync(dispatcherFile("prices"), "6 ubuntu@my-box\n");
      for (const ms of [5 * MINUTE, 11 * MINUTE]) {
        await scene.look(ms);
        assert.ok(keptFor("ubuntu@my-box").includes("prices"));
      }
    },
  ],
  ...([
    ["a price is set for its name", async ({ look }) => {
      appendFileSync(dispatcherFile("prices"), "6 ubuntu@rent-1\n");
      await look();
    }],
    ["AWS couldn't be reached", async ({ cloud, look }) => {
      cloud.fails("Unable to locate credentials");
      await look();
      cloud.fails(null);
      await look(5 * MINUTE);
    }],
  ] as [string, (scene: Scene) => Promise<void>][]).map(([what, happens]): (typeof SCENES)[number] => [
    `the 10 minutes for which what is kept for a machine that has gone stays count anew once ${what}`,
    "low",
    async (scene) => {
      const { look } = scene;
      appendFileSync(dispatcherFile("off"), "ubuntu@rent-1\n");
      await look();
      await look(9 * MINUTE);
      await happens(scene);
      const kept = keptFor("ubuntu@rent-1");
      assert.ok(kept.includes("off"), "it stays at that look");
      await look(10 * MINUTE - SECOND);
      assert.deepEqual(keptFor("ubuntu@rent-1"), kept, "it isn't 10 minutes yet");
      await look();
      assert.deepEqual(keptFor("ubuntu@rent-1"), []);
    },
  ]),
  [
    "at off, the last machine with a price is given back, also as rent-48213, and is listed no more once its price is gone, without asking AWS again",
    "off",
    async ({ cloud, here, look, works }) => {
      cloud.add("rent-48213");
      writeFileSync(dispatcherFile("prices"), "6 ubuntu@rent-48213\n");
      const machine = await works("ubuntu@rent-48213");
      assert.deepEqual(await look(MINUTE), ["rent-48213"]);
      await until("it is terminated", () => cloud.terminated().length > 0);
      await machine.vanish();
      await until("its price is gone", () => keptFor("ubuntu@rent-48213").length === 0);
      const calls = cloud.calls();
      await until("it is listed no more", async () => (await standOf("ubuntu@rent-48213")) === undefined);
      for (let i = 0; i < 3; i++) await look();
      assert.equal(cloud.calls(), calls);
      assert.equal(here.said().split(listedNoMore("rent-48213")).length - 1, 1, here.said());
    },
  ],
];

for (const [what, level, play] of SCENES) test(what, async (t) => play(await sceneOf(t, level), t));

/** Each row is the levels that are set, each with the minute at which it is and the time that it is set for, if any, and then which level holds at some minutes. */
const IN_TURN: [what: string, sets: [minute: number, level: string, time?: string][], holds: [minute: number, level: string][]][] = [
  ["a level for a while over none", [[0, "low", "30m"]], [[0, "low"], [29.99, "low"], [30, "off"]]],
  ["a level without a time over one for a while", [[0, "low", "2h"], [10, "moderate"]], [[10, "moderate"], [120, "moderate"], [9_999, "moderate"]]],
  ["a level for a shorter while over one for a longer while", [[0, "moderate", "2h"], [10, "low", "30m"]], [[10, "low"], [39.99, "low"], [40, "moderate"], [119.99, "moderate"], [120, "off"]]],
  ["a level for a longer while over one for a shorter while", [[0, "moderate"], [0, "low", "30m"], [10, "off", "2h"]], [[10, "off"], [30, "off"], [129.99, "off"], [130, "moderate"]]],
];

for (const [what, sets, holds] of IN_TURN) {
  test(`${what} holds for its time, and then the one before does`, async (t) => {
    ownHome(t, "exit 0");
    const start = Date.now();
    t.mock.timers.enable({ apis: ["Date"], now: start });
    for (const [minute, level, time] of sets) {
      t.mock.timers.setTime(start + minute * MINUTE);
      await setLevel(level, time);
    }
    const held = holds.map(([minute]) => {
      t.mock.timers.setTime(start + minute * MINUTE);
      return [minute, levelNow()];
    });
    assert.deepEqual(held, holds);
  });
}

const NOW = 1_000 * MINUTE;
const run = (more: Partial<RunFact> = {}): RunFact => ({ of: "a", isTaken: false, isWanted: true, hasFree: false, isRuledOut: () => false, ...more });
/** That the run may not go to rent-1. */
const NOT_THERE = { isRuledOut: (name: string) => name === "ubuntu@rent-1" };
const worker = (stands: WorkerFact["stands"], minutes: number): WorkerFact => ({ name: "ubuntu@rent-1", stands, since: NOW - minutes * MINUTE });
const machine = (minutes: number, isLeaving = false): Machine => ({ name: "rent-1", since: NOW - minutes * MINUTE, isLeaving });

/** Each row is a run that waits, the one machine that is rented, how its worker stands, or null when none is connected, whether it gets no runs once it is, and what to do at low, or at the level that the row ends with. */
const DECIDES: [what: string, run: RunFact, machine: Machine | null, worker: WorkerFact | null, getsNone: boolean, does: Partial<Decision>, level?: "off" | "aggressive" | "max"][] = [
  ["rents for a run whose hive test is connected", run(), null, null, false, { rent: 1 }],
  ["rents none for a run whose hive test isn't connected", run({ isWanted: false }), null, null, false, {}],
  ["rents none for a run that a free machine with no price can take", run({ hasFree: true }), null, null, false, {}],
  ["rents beside a machine that is switched off or held", run(), machine(60), worker("unable", 1), false, { rent: 1 }],
  ["rents beside a machine that isn't connected yet and is switched off or held", run(), machine(1), null, true, { rent: 1 }],
  ["rents none beside a machine that is free", run(), machine(60), worker("free", 1), false, {}],
  ["rents none beside a machine that is still to ask for a run", run(), machine(60), worker("starting", 0), false, {}],
  ["rents beside a free machine that the run may not go to", run(NOT_THERE), machine(60), worker("free", 1), false, { rent: 1 }],
  ["rents beside a machine that is on its way and that the run may not go to", run(NOT_THERE), machine(1), null, false, { rent: 1 }],
  ["rents beside a machine that is being given back", run(), machine(60, true), worker("free", 9), false, { rent: 1 }],
  ["gives back a machine that is switched off or held once it is idle, and rents another", run(), machine(60), worker("unable", 3), false, { rent: 1, idle: ["rent-1"] }],
  ["gives back no machine that is still to ask for a run at off, though none waits", run({ isWanted: false }), machine(60), worker("starting", 0), false, {}, "off"],
  ["keeps a machine that hasn't asked for a run after a minute at off while one waits that it could take", run(), machine(60), worker("starting", 1), false, {}, "off"],
  ["gives back a machine that never asked for a run at off after a minute while none waits", run({ isWanted: false }), machine(60), worker("starting", 1), false, { idle: ["rent-1"] }, "off"],
  ["gives back a free machine at off while the one run that waits may not go to it", run(NOT_THERE), machine(60), worker("free", 0), false, { idle: ["rent-1"] }, "off"],
  ["rents another machine beside one that hasn't asked for a run for 3 minutes, and keeps that one", run(), machine(60), worker("starting", 3), false, { rent: 1 }],
  ["rents beside a machine that says it can't run tests", run(), machine(60), worker("failing", 0), false, { rent: 1 }],
  ["keeps a machine that has just said that it can't run tests at off while a run waits", run(), machine(60), worker("failing", 0), false, {}, "off"],
  ["gives back a machine that said a minute ago that it can't run tests at off", run(), machine(60), worker("failing", 1), false, { idle: ["rent-1"] }, "off"],
  ["gives back a machine that has just said that it can't run tests at off while no run waits", run({ isWanted: false }), machine(60), worker("failing", 0), false, { idle: ["rent-1"] }, "off"],
  ["gives back a machine that is switched off or held at off at once, though a run waits", run(), machine(60), worker("unable", 0), false, { idle: ["rent-1"] }, "off"],
  ["gives back no machine that isn't connected yet at off", run(), machine(9), null, false, {}, "off"],
  ["rents for a run that waits, and a spare", run(), null, null, false, { rent: 2 }, "aggressive"],
  ["rents a spare beside a free machine that the run may go to", run(), machine(60), worker("free", 1), false, { rent: 1 }, "aggressive"],
  ["rents one machine beside a free one that the run may not go to, which is the spare then", run(NOT_THERE), machine(60), worker("free", 60), false, { rent: 1 }, "aggressive"],
  ["keeps a machine that is still to ask for a run as the spare too", run(NOT_THERE), machine(60), worker("starting", 60), false, { rent: 1 }, "aggressive"],
  ["rents a spare beside a machine that has the one run", run({ isTaken: true }), machine(60), worker("busy", 1), false, { rent: 1 }, "aggressive"],
  ["rents a run's machine and a spare beside a machine that is switched off or held, and gives that one back once it is idle", run(), machine(60), worker("unable", 10), false, { rent: 2, idle: ["rent-1"] }, "aggressive"],
  ["rents no spare while no run waits and no machine has one", run({ isWanted: false }), null, null, false, {}, "aggressive"],
  ["gives back the machine that was the spare once it is idle and nothing is in use", run({ isWanted: false }), machine(60), worker("free", 10), false, { idle: ["rent-1"] }, "aggressive"],
  ["keeps a machine that is switched off or held, and rents up to 32 with it", run({ isWanted: false }), machine(600), worker("unable", 600), false, { rent: 31 }, "max"],
  ["gives back a machine that never connected", run({ isWanted: false }), machine(10), null, false, { rent: 31, silent: ["rent-1"] }, "max"],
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
const MAX = "The level is max: the dispatcher rents 32 machines at once, on spot only, and gives none back for being idle.\n";
const OFF = "The level is off: the dispatcher rents no machines, and gives each one that is rented back once it has no run and no run waits for it.\n";
const NO_DISPATCHER = "No dispatcher is running, so this counts once one runs.\n";
const OLDER = "The dispatcher is of an older hive, so it doesn't go by the level. Stop it, then start it again.\n";
const ANSWERED_500 = "The dispatcher didn't say how its machines stand. It answered with 500.\n";
const UNKNOWN ="How many machines are rented can't be told.\n";
const NO_SIGN_IN = "Unable to locate credentials";

/** An answer of aws with two machines. */
const TWO: AwsAnswer = { prints: { Reservations: [{ Instances: names(2).map((name) => ({ InstanceId: `i-${name}`, InstanceType: "c8g.2xlarge", LaunchTime: "2026-12-22T14:02:00+00:00", State: { Name: "running" }, Tags: [{ Key: "hive-rent", Value: "yes" }, { Key: "Name", Value: name }] })) }] } };

/** An answer of aws with none. */
const NONE: AwsAnswer = { prints: { Reservations: [] } };

/** What stands in for the rest: the file with the level, or null for none, or "a folder" in its place, what the dispatcher says of how it rents, or 500 for an error, or nothing when none runs, whether a machine has a price, or "a folder" in place of the file with the prices, and what aws answers. */
interface Around {
  file?: string | null;
  dispatcher?: object | 500;
  hasPrice?: boolean | "a folder";
  aws?: AwsAnswer;
}

interface Ended {
  status: number;
  stdout: string;
  stderr: string;
}

/** Runs hive rent level with those arguments, and gives back how it ends, with ~ for the test's home folder. Its local time is that of Kolkata. */
function rentLevel(t: TestContext, args: string[]): Promise<Ended> {
  setEnv(t, "TZ", "Asia/Kolkata");
  return new Promise((resolve) => {
    execFile(process.execPath, [CLI, "rent", "level", ...args], { timeout: LIMIT, killSignal: "SIGKILL" }, (error, stdout, stderr) => {
      const [out, err] = [stdout, stderr].map((text) => text.replaceAll(process.env.HOME!, "~"));
      resolve({ status: error === null ? 0 : (error.code as number), stdout: out!, stderr: err! });
    });
  });
}

/** What hive says of a level that holds until then, from what it says of one with no end. */
const until1602 = (said: string, next: string) => said.replace(":", ` until 22 Dec 16:02, and then ${next}:`);
const AT_1602 = "2099-12-22T10:32:00.000Z"; // By the clock of Kolkata.
const NO_LEVEL = "~/.hive/dispatcher/rent-level has no level that hive knows. The levels are low, moderate, aggressive, max and off. Set one with hive rent level <level>.\n";

/** Each row is what is there, what the command is given, or null for nothing, how it ends, the file with the level then, and how often it calls aws. The test's home folder is ~ in what it says. */
const SAYS: [what: string, around: Around, given: string | string[] | null, ends: Ended, file: string | null, calls: number][] = [
  ["says until when a level for a while holds, and which one is next", { file: `low ${AT_1602}\noff\n`, aws: NONE }, null, { status: 0, stdout: `${until1602(LOW, "off")}No machine is rented.\n${NO_DISPATCHER}`, stderr: "" }, `low ${AT_1602}\noff\n`, 1],
  ["says until when off holds", { file: `off ${AT_1602}\nlow\n` }, null, { status: 0, stdout: `${until1602(OFF, "low")}No machine is rented.\n${NO_DISPATCHER}`, stderr: "" }, `off ${AT_1602}\nlow\n`, 0],
  ["says which level for a while is next", { file: `low ${AT_1602}\nmoderate 2099-12-23T10:32:00.000Z\noff\n`, aws: NONE }, null, { status: 0, stdout: `${until1602(LOW, "moderate")}No machine is rented.\n${NO_DISPATCHER}`, stderr: "" }, `low ${AT_1602}\nmoderate 2099-12-23T10:32:00.000Z\noff\n`, 1],
  ["says no time once that of a level for a while is over", { file: "low 2020-12-22T10:32:00.000Z\noff\n" }, null, { status: 0, stdout: `${OFF}No machine is rented.\n${NO_DISPATCHER}`, stderr: "" }, "low 2020-12-22T10:32:00.000Z\noff\n", 0],
  ...[`low ${AT_1602}\n`, "low soon\noff\n", "low\noff\n", `fast ${AT_1602}\noff\n`, `low ${AT_1602} more\noff\n`, "low 2099-12-22\noff\n", "max\n", ""].map((file): (typeof SAYS)[number] => [`says so when the file has ${JSON.stringify(file)}`, { file }, null, { status: 1, stdout: "", stderr: NO_LEVEL }, file, 0]),
  ["sets a level with no end over one for a while", { file: `low ${AT_1602}\noff\n` }, "moderate", { status: 0, stdout: MODERATE + NO_DISPATCHER, stderr: "" }, "moderate\n", 0],
  ...["0m", "-1h", "1.5h", "2", "2d", "h", "02h", `${"9".repeat(20)}h`].map((time): (typeof SAYS)[number] => [`refuses the time ${time}`, { file: "moderate\n" }, ["low", "--for", time], { status: 1, stdout: "", stderr: `hive rent level can't be set for ${time}. Give a whole number from 1 up with m or h, as in 30m or 2h.\n` }, "moderate\n", 0]),
  ["refuses a level that is none before its time", { file: "low\n" }, ["fast", "--for", "0m"], { status: 1, stdout: "", stderr: "There is no level called fast. The levels are low, moderate, aggressive, max and off.\n" }, "low\n", 0],
  ["sets no level for a while when the file can't be read, since what holds after it isn't known", { file: "a folder" }, ["low", "--for", "2h"], { status: 1, stdout: "", stderr: "The level at which the dispatcher rents can't be read from ~/.hive/dispatcher/rent-level: EISDIR: illegal operation on a directory, read\n" }, "a folder", 0],
  ["sets no level for a while over a word that is none, since what holds after it isn't known", { file: "fast\n" }, ["low", "--for", "2h"], { status: 1, stdout: "", stderr: NO_LEVEL }, "fast\n", 0],
  ...[["--for"], ["low", "--for"], ["low", "--for", ""], ["--for", "2h"], ["--for", "2h", "low"], ["low", "2h"], ["low", "for", "2h"], ["low", "--for", "2h", "more"]].map((args): (typeof SAYS)[number] => [`${args.map((arg) => arg || '""').join(" ")} prints the usage`, { file: "moderate\n" }, args, { status: 2, stdout: "", stderr: `${USAGE}\n` }, "moderate\n", 0]),
  ["sets low", { dispatcher: { renting: { rented: 0, why: null } } }, "low", { status: 0, stdout: LOW, stderr: "" }, "low\n", 0],
  ["sets moderate", { file: "low\n", dispatcher: { renting: { rented: 0, why: null } } }, "moderate", { status: 0, stdout: MODERATE, stderr: "" }, "moderate\n", 0],
  ["sets aggressive", { file: "low\n", dispatcher: { renting: { rented: 0, why: null } } }, "aggressive", { status: 0, stdout: AGGRESSIVE, stderr: "" }, "aggressive\n", 0],
  ["sets off, also with no dispatcher", { file: "low\n" }, "off", { status: 0, stdout: OFF + NO_DISPATCHER, stderr: "" }, "off\n", 0],
  ["sets a level in place of a word that is none", { file: "fast\n" }, "low", { status: 0, stdout: LOW + NO_DISPATCHER, stderr: "" }, "low\n", 0],
  ["refuses max without a time", { file: "low\n" }, "max", { status: 1, stdout: "", stderr: "Max holds 32 machines, at about $4.20 an hour, so it needs a time, as in hive rent level max --for 2h.\n" }, "low\n", 0],
  ["says what max does, until when it holds, and which one is next", { file: `max ${AT_1602}\nlow\n`, aws: TWO }, null, { status: 0, stdout: `${until1602(MAX, "low")}2 machines are rented.\n${NO_DISPATCHER}`, stderr: "" }, `max ${AT_1602}\nlow\n`, 1],
  ...["fast", "constructor"].map((word): (typeof SAYS)[number] => [`refuses ${word}`, { file: "low\n" }, word, { status: 1, stdout: "", stderr: `There is no level called ${word}. The levels are low, moderate, aggressive, max and off.\n` }, "low\n", 0]),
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
  ["says so when the file has no level", { file: "fast\n" }, null, { status: 1, stdout: "", stderr: "~/.hive/dispatcher/rent-level has no level that hive knows. The levels are low, moderate, aggressive, max and off. Set one with hive rent level <level>.\n" }, "fast\n", 0],
  ["says so when the file can't be read", { file: "a folder" }, null, { status: 1, stdout: "", stderr: "The level at which the dispatcher rents can't be read from ~/.hive/dispatcher/rent-level: EISDIR: illegal operation on a directory, read\n" }, "a folder", 0],
  ["says so when the level can't be saved", { file: "a folder" }, "low", { status: 1, stdout: "", stderr: "The level can't be saved to ~/.hive/dispatcher/rent-level: EISDIR: illegal operation on a directory, rename '~/.hive/dispatcher/rent-level.new' -> '~/.hive/dispatcher/rent-level'\n" }, "a folder", 0],
];

for (const [what, { file = null, dispatcher, hasPrice = false, aws = "never" }, given, ends, after, calls] of SAYS) {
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
    assert.deepEqual(await rentLevel(t, given === null ? [] : [given].flat()), ends);
    if (after !== "a folder") assert.equal(existsSync(at) ? readFileSync(at, "utf8") : null, after);
    assert.equal(called().length, calls);
  });
}

for (const [time, lasts] of [["2h", 120 * MINUTE], ["1m", MINUTE]] as const) {
  test(`hive rent level low --for ${time} sets low until then, and says until when`, async (t) => {
    ownHome(t, "exit 0");
    const before = Date.now();
    const ended = await rentLevel(t, ["low", "--for", time]);
    const after = Date.now();
    const file = readFileSync(dispatcherFile("rent-level"), "utf8");
    const [, moment] = /^low (\S+)\noff\n$/.exec(file) ?? assert.fail(file);
    const ends = Date.parse(moment!);
    assert.ok(ends >= before + lasts && ends <= after + lasts, file);
    assert.deepEqual(ended, { status: 0, stdout: LOW.replace(":", ` until ${momentOf(ends)}, and then off:`) + NO_DISPATCHER, stderr: "" });
  });
}
