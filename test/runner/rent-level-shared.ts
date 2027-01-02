// What the tests of the rent-level*.test.ts files, scaler-log.test.ts,
// scaler-did.test.ts, rent-shards-rents.test.ts and dispatcher-shards-ended.test.ts
// share: the dispatcher in this process, by a clock that the test moves, with workers and hive tests that are requests to it. It calls
// no test() itself: test/count.ts loads it once for all of them.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import path from "node:path";
import type { TestContext } from "node:test";
import { setLevel } from "../../src/runner/level.ts";
import { HOST, PROTOCOL, asText, ask, dispatcherFile, tokenHere } from "../../src/runner/reach.ts";
import type { Line } from "../../src/runner/reach.ts";
import { standsHere } from "../../src/runner/stands.ts";
import { dispatchHere, ownHome, until } from "../dispatching.ts";
import type { Here } from "../dispatching.ts";
import { cloudAws } from "../fake-aws.ts";
import type { Cloud } from "../fake-aws.ts";
import { fakeRandom } from "../fake-random.ts";
import { MINUTE, switchOff } from "./dispatcher-shared.ts";

export const SECOND = 1000;
export const LOOK = 15 * SECOND;
export const DAY = 24 * 60 * MINUTE;

export const cantReach = (why: string) => `hive can't reach AWS with this computer's sign-in: ${why}. Sign in, such as with aws sso login or aws configure, and run this again.\n`;

/** A worker as the dispatcher sees one, which has each run for as long as the test wants. */
export interface Working {
  /** Which run it has, by its checkout, or null. */
  has: () => string | null;
  /** Has the run that it has, and each one that it gets from now on, pass. */
  passAll: () => void;
  /** Ends the run that it has with that. */
  ends: (how: Line) => void;
  /** Has the run that it has pass, and doesn't ask for another, as while a worker looks at its tools after a run. With `unable`, it then says that it can't run the tests any more, and why. */
  rests: (unable?: string) => Promise<void>;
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
export interface HandedIn {
  /** Whether the dispatcher has said that it ended. */
  hasEnded: () => boolean;
  /** Has its hive test come back for it, as it does once the dispatcher has started again. Until then, no machine is rented while a run waits whose hive test may still come, and the dispatcher cancels a run that none came for within 30 seconds. */
  goesOn: () => Promise<void>;
}

/** The dispatcher with an AWS and a clock. */
export interface Scene {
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
  /** Hands in a run, or a shard of one, and has it go only to the machine `pinned` when that is given. `told` is what else its hive test tells, such as how it split the run. */
  handsIn: (name: string, shard?: string, pinned?: string, told?: Record<string, string>) => Promise<HandedIn>;
  /** Starts the dispatcher again. */
  again: () => Promise<void>;
}

/** Starts the dispatcher at the level, or with none set for null. Its own worker is switched off, so that each run waits for one that the test has, and the scene begins once that worker is connected, also when the dispatcher starts again. The tests of a run do `just` on it, once a scene has switched it on. The machines that it launches are named as `drawn` has it. */
export async function sceneOf(t: TestContext, level: string | null, just = "exit 0"): Promise<Scene> {
  let running: Here | undefined;
  t.after(() => running?.stop()); // What is added first runs first, so this comes before the folders are deleted, where an aws that it started may still write.
  fakeRandom(t);
  const home = ownHome(t, just);
  mkdirSync(path.join(home, ".hive/dispatcher"), { recursive: true });
  switchOff(home);
  if (level !== null) writeFileSync(dispatcherFile("rent-level"), `${level}\n`);
  let now = Date.now();
  const cloud = cloudAws(t, now);
  t.mock.timers.enable({ apis: ["Date"], now }); // The dispatcher is in this process, and all else goes by the real time.
  const looks: string[][] = [];
  const start = async () => {
    const started = (running = await dispatchHere(t, { hold: DAY, lease: DAY }, 0, (leaving) => looks.push(leaving)));
    await until("the dispatcher's own worker is connected", async () => (await standsHere())!.machines.some(({ isOwn, isConnected }) => isOwn && isConnected === true)); // Until then, its computer counts as idle, though it is switched off.
    return started;
  };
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
      rests: async (unable) => {
        hasLeft = true; // It is still connected, and only asks no more.
        ends({ code: 0 });
        await until(`${name} has no run`, () => has === null);
        if (unable !== undefined) (await answered("GET", "token", "/work", { ...self, unable })).resume();
      },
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
  const handsIn = async (name: string, shard?: string, pinned?: string, told: Record<string, string> = {}): Promise<HandedIn> => {
    const answer = await answered("POST", "own-token", "/runs", { queue: name, checkout: `/${name}`, ...(shard === undefined ? {} : { shard }), ...(pinned === undefined ? {} : { pinned }), ...told });
    let hasEnded = false;
    answer.resume().on("end", () => (hasEnded = true));
    return {
      hasEnded: () => hasEnded,
      goesOn: async () => {
        const again = await answered("GET", "own-token", `/runs/${answer.headers["x-run"] as string}`, { from: "0" });
        assert.equal(again.statusCode, 200);
        again.resume();
      },
    };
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
export async function busyMini({ works, handsIn }: Scene): Promise<Working> {
  const mini = await works("mini");
  await handsIn("first");
  await until("mini has a run", () => mini.has() !== null);
  return mini;
}

/** Has one look at max rent so many machines, beside those that the test adds, which are all that is missing to 32 and never connect. The level is low from then on. */
export async function rentedAtMax({ cloud, look }: Scene, count: number): Promise<void> {
  for (const name of names(32 - count)) cloud.add(name);
  await setLevel("max", "2h");
  await look();
  await setLevel("low");
  assert.deepEqual(sorted(cloud.launched()), drawn(count));
}

/** The names of so many machines that the test itself adds. */
export const names = (count: number) => Array.from({ length: count }, (_, i) => `rent-${i + 1}`);
/** The names of the first machines that the dispatcher launches, as fakeRandom has them drawn, without the first `after` of them. */
export const drawn = (count: number, after = 0) => Array.from({ length: count }, (_, i) => `rent-${10_001 + after + i}`);
export const sorted = (all: string[]) => [...all].sort();
export const allEnded = (runs: HandedIn[]) => until("every run has ended", () => runs.every(({ hasEnded }) => hasEnded()));
/** How the dispatcher says that the worker of that name stands, or undefined when it doesn't list it. */
export const standOf = async (name: string) => (await standsHere())!.machines.find((one) => one.name === name);
export const isFree = (name: string) => async () => (await standsHere())!.machines.some((one) => one.name === name && one.state === "idle");

/** Waits until the machine, which has no run any more, is given back by the rules of off: within 45 seconds by the test's clock, where low takes a minute. The first look can come before its worker has asked for another run. */
export async function givenBackAtOnce({ cloud, look }: Scene, name: string): Promise<void> {
  let leaving: string[] = [];
  for (let looks = 0; looks < 3 && leaving.length === 0; looks++) leaving = await look();
  assert.deepEqual(leaving, [name], "it is given back within 45 seconds");
  await until("it is terminated", () => cloud.terminated().length > 0);
}
