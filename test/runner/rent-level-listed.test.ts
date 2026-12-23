// Starts hive: none
// When the dispatcher lists a rented worker that has gone no more, and when it
// stays listed. rent-level-shared.ts has the dispatcher that these run.

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import type { TestContext } from "node:test";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { standsHere } from "../../src/runner/stands.ts";
import { test } from "../dispatching.ts";
import type { Cloud } from "../fake-aws.ts";
import { MINUTE } from "./dispatcher-shared.ts";
import { LOOK, sceneOf, standOf } from "./rent-level-shared.ts";
import type { Scene } from "./rent-level-shared.ts";

const listedNoMore = (name: string) => `${name} was given back, so it is listed no more.\n`;

/** Each row is how things stand, the level, or null when none was set, and what happens then. */
const SCENES: [what: string, level: string | null, play: (scene: Scene, t: TestContext) => Promise<void>][] = [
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
];

for (const [what, level, play] of SCENES) test(what, async (t) => play(await sceneOf(t, level), t));
