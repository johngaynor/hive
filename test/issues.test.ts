import assert from "node:assert/strict";
import { test } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read, world } from "./fake-herdr.ts";

const TEAMS = { "hive-teams": { s1: "LAB", s2: "OPS" } };
const OK = (...names: string[]) => ({ code: 0, stdout: JSON.stringify({ issues: names.map((name) => ({ id: name, identifier: name, title: `About ${name}`, url: `https://linear.app/acme/issue/${name}`, state: { name: "Todo", type: "unstarted", position: 1 }, parent: null })) }), stderr: "" });
const NO_CONNECTION = { code: 1, stdout: "", stderr: "Error: Couldn't reach Linear. Check your connection, and try again.\n" };

/** The Agents section as it is when Herdr starts, with what a person and the clock do to it. */
async function panel() {
  fakeHerdr();
  const { AgentsSection } = await import("../herdr/mods/hive/agents.js");
  const start = context();
  const section: any = new AgentsSection(start);
  start.open = false;
  let spawned: Promise<unknown>[] = [];
  /** Runs one of Herdr's calls, whose `cx` is good only until it returns. */
  const call = <T>(body: (cx: any) => T): T => {
    const cx = context();
    const result = body(cx);
    cx.open = false;
    spawned.push(...cx.spawned);
    return result;
  };
  const draw = () => call((cx) => read(section.draw(THEME, false, 600, 400, cx)));
  return {
    draw,
    texts: () => draw().texts.map(({ text }) => text),
    pick: (tab: string) => {
      const pill = draw().ids.get(`tab-${tab}`);
      call((cx) => pill.click({}, cx));
    },
    /** A minute goes by: each timer that is for one is called. */
    minute: () => start.timers.filter(({ ms }: { ms: number }) => ms === 60_000).forEach(({ tick }: { tick: (cx: object) => void }) => call(tick)),
    /** Linear answers the one read that is under way. */
    answer: async (said: object) => {
      assert.equal(world.reads.length, 1, "one read is under way");
      world.reads.shift()(said);
      await Promise.all(spawned);
      spawned = [];
    },
  };
}

test("the issues are read again every minute while their tab shows, one read at a time", async () => {
  newWorld({ kept: { ...TEAMS } });
  const { minute, pick, answer, texts } = await panel();
  minute();
  assert.equal(world.reads.length, 0, "not while the Agents tab shows");

  pick("Issues");
  minute();
  await answer(OK("LAB-1")); // It says that the minute started no second read.
  assert.ok(texts().includes("LAB-1"));

  minute();
  await answer(OK("LAB-2", "LAB-3"));
  const now = texts();
  assert.ok(now.includes("LAB-2") && now.includes("LAB-3") && !now.includes("LAB-1"), "the list is as Linear has it now");
  assert.ok(now.includes("2"), "and so is the tab's count");

  pick("Agents");
  minute();
  assert.equal(world.reads.length, 0, "not once the Agents tab shows again");
});

test("the issues aren't read while Herdr's window can't be seen", async () => {
  newWorld({ kept: { ...TEAMS } });
  const { minute, pick, answer } = await panel();
  pick("Issues");
  await answer(OK("LAB-1"));
  world.visible = false;
  minute();
  assert.equal(world.reads.length, 0);
  world.visible = true;
  minute();
  assert.equal(world.reads.length, 1, "they are again once it can");
});

test("a later read that fails says so above what the last one found, and the next that works clears that", async () => {
  newWorld({ kept: { ...TEAMS } });
  const { minute, pick, answer, draw, texts } = await panel();
  const note = "Couldn't read the issues of LAB: Couldn't reach Linear. Check your connection, and try again.";
  pick("Issues");
  await answer(OK("LAB-1"));
  minute();
  await answer(NO_CONNECTION);
  assert.deepEqual(draw().texts.filter(({ text }) => text === note), [{ text: note, color: "ansi1" }]);
  assert.ok(texts().includes("LAB-1"));
  minute();
  await answer(OK("LAB-1"));
  assert.ok(!texts().includes(note));
});

/** Each row is the tab that shows when a read ends after you went to a space with another team, and how many reads that starts. */
const LEFT: [tab: string, reads: number][] = [["Issues", 1], ["Agents", 0]];
for (const [tab, reads] of LEFT) {
  test(`a read that ends in another space, with the ${tab} tab showing, starts ${reads} of that space's team`, async () => {
    newWorld({ kept: { ...TEAMS } });
    const { pick, answer, texts } = await panel();
    pick("Issues");
    pick(tab);
    world.space = "s2";
    await answer(OK("LAB-1"));
    assert.ok(!texts().includes("LAB-1"), "nothing of the team of the space you left shows");
    assert.equal(world.reads.length, reads);
  });
}
