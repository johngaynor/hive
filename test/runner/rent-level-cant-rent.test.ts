// Starts hive: none
// When the dispatcher writes to the events file that it can't rent, since AWS
// can't be reached or the profile to ask it with can't be read.
// rent-level-shared.ts has the dispatcher that these run.

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { TestContext } from "node:test";
import type { Event } from "../../src/card/events.ts";
import { readLines } from "../../src/card/log.ts";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { test, until } from "../dispatching.ts";
import { commands, setEnv } from "../fake-claude.ts";
import { MINUTE } from "./dispatcher-shared.ts";
import { busyMini, cantReach, drawn, sceneOf } from "./rent-level-shared.ts";
import type { Scene } from "./rent-level-shared.ts";

const ENDED = "aws: [ERROR]: Your session has expired. Please reauthenticate using 'aws login'";
const NO_SIGN_IN = cantReach(ENDED).trimEnd();
const NO_AWS = "hive rents machines with the aws command, and there is none here. Install the AWS CLI and sign in.";

const NO_PROFILE = "The AWS profile that hive rents with can't be read from ~/.hive/dispatcher/aws-profile: EISDIR: illegal operation on a directory, read.";

/** The lines of the events file, without the id and the time of each, and with ~ for the test's home folder. */
const events = () => readLines<Event>(path.join(process.env.HOME!, ".hive/events.jsonl")).map(({ id: _id, time: _time, summary, ...rest }) => ({ ...rest, summary: summary.replaceAll(process.env.HOME!, "~") }));
const cantRent = (summary: string) => ({ event: "cant-rent", summary });
const setLevel = (level: string) => writeFileSync(dispatcherFile("rent-level"), `${level}\n`);

/** Each row is how things stand, the level, and what happens then. */
const SCENES: [what: string, level: string, play: (scene: Scene, t: TestContext) => Promise<void>][] = [
  ...([
    ["the sign-in has ended and a run waits", ["a"], (cloud) => cloud.fails(`${ENDED}.`), `${NO_SIGN_IN} 1 run waits.`],
    ["the sign-in has ended and two runs wait", ["a", "b"], (cloud) => cloud.fails(`${ENDED}.`), `${NO_SIGN_IN} 2 runs wait.`],
    ["there is no aws and a run waits", ["a"], (_cloud, t) => setEnv(t, "PATH", commands(t, { ps: 'exec /bin/ps "$@"' })), `${NO_AWS} 1 run waits.`], // The locks need ps.
    ["the file with the AWS profile can't be read and a run waits", ["a"], () => mkdirSync(dispatcherFile("aws-profile")), `${NO_PROFILE} 1 run waits.`],
  ] as [string, string[], (cloud: Scene["cloud"], t: TestContext) => void, string][]).map(([what, runs, breaks, summary]): (typeof SCENES)[number] => [
    `one event is written, of no card and no repo, when ${what}`,
    "moderate",
    async (scene, t) => {
      await busyMini(scene);
      for (const run of runs) await scene.handsIn(run);
      breaks(scene.cloud, t);
      await scene.look();
      assert.deepEqual(events(), [cantRent(summary)]);
    },
  ]),
  [
    "none is written at off, and one is at the first look of the same outage at another level",
    "off",
    async (scene) => {
      const { cloud, look, handsIn } = scene;
      writeFileSync(dispatcherFile("prices"), "0.16 ubuntu@rent-2\n"); // So that AWS is asked at off too.
      await busyMini(scene);
      await handsIn("a");
      cloud.fails(ENDED);
      await look();
      await look();
      assert.deepEqual([cloud.calls(), events()], [1, []]);
      setLevel("moderate");
      await look();
      assert.deepEqual([cloud.calls(), events()], [1, [cantRent(`${NO_SIGN_IN} 1 run waits.`)]]);
    },
  ],
  [
    "none is written while no run waits, and one is at the first look at which one does, before AWS is asked again",
    "moderate",
    async (scene) => {
      const { cloud, look, handsIn } = scene;
      await busyMini(scene);
      cloud.fails(ENDED);
      await look();
      await look();
      assert.deepEqual([cloud.calls(), events()], [1, []]);
      await handsIn("a");
      await look();
      assert.deepEqual([cloud.calls(), events()], [1, [cantRent(`${NO_SIGN_IN} 1 run waits.`)]]);
    },
  ],
  [
    "one is written for each outage, however many looks it has and also when the level is off meanwhile, and another once AWS has answered and can't be reached anew",
    "moderate",
    async (scene) => {
      const { cloud, look, handsIn } = scene;
      await busyMini(scene);
      await handsIn("a");
      cloud.fails(ENDED);
      await look();
      await look();
      await look(5 * MINUTE);
      setLevel("off");
      await look();
      setLevel("moderate");
      await look();
      assert.deepEqual([cloud.calls(), events().length], [3, 1]);
      cloud.fails(null);
      await look(5 * MINUTE);
      assert.deepEqual([cloud.launched(), events().length], [drawn(1), 1]);
      cloud.fails(ENDED);
      await look();
      const line = cantRent(`${NO_SIGN_IN} 1 run waits.`);
      assert.deepEqual(events(), [line, line]);
    },
  ],
  [
    "none is written when aws answers with what isn't JSON, which also ends an outage, so that the next one is written",
    "moderate",
    async (scene, t) => {
      const { cloud, here, look, handsIn } = scene;
      await busyMini(scene);
      await handsIn("a");
      cloud.fails(ENDED);
      /** A look at which another aws is first on the PATH, whose answer can't be read. */
      const looksUnreadable = async () => {
        const before = process.env.PATH;
        commands(t, { aws: "echo '<html>'" });
        await look(5 * MINUTE);
        setEnv(t, "PATH", before);
      };
      const said = () => here.said().split("hive can't read what aws answered, since it isn't JSON.\n").length - 1;
      const line = cantRent(`${NO_SIGN_IN} 1 run waits.`);
      await looksUnreadable();
      await look(); // One that doesn't ask AWS again.
      assert.deepEqual([said(), events()], [1, []]);
      await look(5 * MINUTE);
      assert.deepEqual(events(), [line]);
      await looksUnreadable();
      assert.deepEqual([said(), events()], [2, [line]]);
      await look(5 * MINUTE);
      assert.deepEqual(events(), [line, line]);
    },
  ],
  [
    "none is written when AWS refuses a launch and a termination, though the termination is said in the same words",
    "moderate",
    async (scene) => {
      const { cloud, here, look, handsIn } = scene;
      await busyMini(scene);
      cloud.add("rent-1");
      for (const run of ["a", "b"]) await handsIn(run);
      const noLaunch = "An error occurred (UnauthorizedOperation) when calling the RunInstances operation: No launch for you";
      const noEnd = "No termination for you";
      cloud.fails(noLaunch, "run-instances");
      cloud.fails(noEnd, "terminate-instances");
      await look(10 * MINUTE);
      await until("the launch is refused", () => here.said().includes(`No machine was rented as ${drawn(1)[0]}. AWS said:\n  hive-rent-arm64: ${noLaunch}\n`));
      await until("the termination is refused", () => here.said().includes(`${cantReach(noEnd)}rent-1 wasn't given back.`));
      await look();
      assert.deepEqual(events(), []);
    },
  ],
];

for (const [what, level, play] of SCENES) test(what, async (t) => play(await sceneOf(t, level), t));
