// Starts hive: none
// When the dispatcher takes away what hive keeps for a rented machine's name,
// which are its tier, its price and its marks, and when it stays.
// rent-level-shared.ts has the dispatcher that these run.

import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { TestContext } from "node:test";
import { lock } from "../../src/lock.ts";
import { giveBack } from "../../src/runner/instances.ts";
import { pricesNow } from "../../src/runner/prices.ts";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { standsHere } from "../../src/runner/stands.ts";
import { test, until } from "../dispatching.ts";
import { MINUTE } from "./dispatcher-shared.ts";
import { LOOK, SECOND, sceneOf, standOf } from "./rent-level-shared.ts";
import type { Scene, Working } from "./rent-level-shared.ts";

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
      assert.deepEqual(await look(MINUTE), [name]);
      await until("it is terminated", () => cloud.terminated().length > 0);
      breaks();
      await machine.leave();
    }
  }
  await until("it says why", () => here.said().includes(CANT_READ[file]));
}

/** Each row is how things stand, the level, or null when none was set, and what happens then. */
const SCENES: [what: string, level: string | null, play: (scene: Scene, t: TestContext) => Promise<void>][] = [
  ...([
    ["by the dispatcher", async ({ cloud, look }, machine) => {
      assert.deepEqual(await look(MINUTE), ["rent-1"]);
      await until("it is terminated", () => cloud.terminated().length > 0);
      const cost = await weekNow();
      await machine.leave();
      return cost;
    }],
    ["by hive rent down", async ({ cloud, look }, machine) => {
      assert.deepEqual(await look(50 * SECOND), []);
      const giving = giveBack("rent-1", { say: () => {}, stop: new AbortController().signal });
      await until("it is terminated", () => cloud.terminated().length > 0);
      const cost = await weekNow();
      await machine.leave();
      await giving;
      return cost;
    }],
    ["at AWS, so that it is listed no more", async ({ cloud, look, works }, machine) => {
      assert.deepEqual(await look(50 * SECOND), []);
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
      assert.ok(before > 0.08, `it has cost $${before}`); // 50 seconds or a minute at $6 an hour.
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
