import assert from "node:assert/strict";
import { test } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read, world } from "./fake-herdr.ts";

const TEAMS = { "hive-teams": { s1: "LAB", s2: "OPS" } };
const ISSUE = (name: string, ...blockers: string[]) => ({ id: name, identifier: name, title: `About ${name}`, url: `https://linear.app/acme/issue/${name}`, state: { name: "Todo", type: "unstarted", position: 1 }, parent: null, blockers: blockers.map((id) => ({ id })) });
const LISTS = (...issues: object[]) => ({ code: 0, stdout: JSON.stringify({ issues }), stderr: "" });
const OK = (...names: string[]) => LISTS(...names.map((name) => ISSUE(name)));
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
    /** What the Issues tab itself says: its name, and its count when it has one. */
    pill: () => read(draw().ids.get("tab-Issues")).texts.map(({ text }) => text),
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

test("the Issues tab shows its count once Herdr has started, with no click on it", async () => {
  newWorld({ kept: { ...TEAMS } });
  const { answer, pill } = await panel();
  assert.deepEqual(pill(), ["Issues"], "nothing is read yet");
  await answer(OK("LAB-1", "LAB-2"));
  assert.deepEqual(pill(), ["Issues", "2"]);
});

test("the issues are read again every minute, whichever tab shows, one read at a time", async () => {
  newWorld({ kept: { ...TEAMS } });
  const { minute, pick, answer, pill, texts } = await panel();
  pick("Issues");
  minute();
  await answer(OK("LAB-1")); // It says that the minute started no second read.
  assert.ok(texts().includes("LAB-1"));

  minute();
  await answer(OK("LAB-2", "LAB-3"));
  const now = texts();
  assert.ok(now.includes("LAB-2") && now.includes("LAB-3") && !now.includes("LAB-1"), "the list is as Linear has it now");
  assert.deepEqual(pill(), ["Issues", "2"], "and so is the tab's count");

  pick("Agents");
  assert.equal(world.reads.length, 0, "going back to the Agents tab reads nothing by itself");
  minute();
  minute();
  await answer(OK("LAB-2", "LAB-3", "LAB-4"));
  assert.deepEqual(pill(), ["Issues", "3"], "the count is kept up to date with the Agents tab showing too");
});

test("the Block Chains tab, before Issues, shows what the one read found, those ready to start over the blocked issues under their blockers over the unblocked ones, and those with sub-issues under both, dulled", async () => {
  newWorld({ kept: { ...TEAMS } });
  const { minute, pick, answer, draw, pill } = await panel();
  /** The texts of the list itself, under the row of tabs. */
  const listed = (id: string) => read(draw().ids.get(id)).texts.map(({ text }) => text);
  pick("Issues");
  await answer(LISTS(ISSUE("LAB-4", "LAB-3", "closed", "LAB-1"), { ...ISSUE("LAB-3"), parent: { id: "LAB-0" } }, ISSUE("LAB-2", "LAB-1"), { ...ISSUE("LAB-1"), state: { name: "Backlog", type: "backlog", position: 0 } }, ISSUE("LAB-0")));
  assert.deepEqual([...draw().ids.keys()].filter((id) => String(id).startsWith("tab-")), ["tab-Agents", "tab-Block Chains", "tab-Issues"]);
  const rows = (...names: string[]) => names.flatMap((name) => [name, `About ${name}`, "Todo"]);
  const ready = ["LAB-1", "About LAB-1", "Backlog"];
  /** The colours of an issue's identifier, title and status. */
  const colours = (name: string) => read(draw().ids.get(`issue-${name}`)).texts.map(({ color }) => color);
  assert.deepEqual(listed("issues"), ["Todo", ...rows("LAB-4", "LAB-2", "LAB-0", "LAB-3"), "Backlog", ...ready]);
  assert.deepEqual(colours("LAB-0"), ["dim", "foreground", "muted"], "a parent isn't dulled in Issues");

  pick("Block Chains");
  const blocked = [...rows("LAB-3"), "LAB-4", "About LAB-4", "by LAB-3 +1", "Todo", ...ready, "LAB-2", "About LAB-2", "by LAB-1", "Todo"];
  assert.deepEqual(listed("chains"), ["Ready to start", ...ready, "Blocked", ...blocked, "Unblocked", ...rows("LAB-3"), ...ready, "Has sub-issues, never built", ...rows("LAB-0")], "the list is there before the click's own read ends");
  assert.deepEqual(pill(), ["Issues", "5"], "one that is in several sections counts once");
  assert.deepEqual(colours("LAB-0"), ["muted", "muted", "muted"]);
  assert.deepEqual(colours("LAB-1"), ["dim", "foreground", "muted"]);
  const { ids } = draw();
  const bold = [...ids].filter(([id, el]) => String(id).startsWith("issue-title-") && el.bold === true).map(([id]) => id);
  assert.deepEqual(bold, ["issue-title-head-LAB-3", "issue-title-head-LAB-1"], "only the unblocked ones in Blocked stand out");
  assert.equal(ids.get("issue-blockers-LAB-4").tip, "Blocked by LAB-3 and LAB-1");
  const opened: string[] = [];
  for (const id of ["issue-LAB-2", "issue-ready-LAB-1", "issue-head-LAB-1", "issue-LAB-1"]) ids.get(id).click({}, { open_url: (url: string) => opened.push(url) });
  assert.deepEqual(opened, ["LAB-2", "LAB-1", "LAB-1", "LAB-1"].map((name) => `https://linear.app/acme/issue/${name}`));

  await answer(OK("LAB-4")); // The click reads the issues again, as one on Issues does.
  assert.deepEqual(listed("chains"), ["Unblocked", ...rows("LAB-4")]);
  minute();
  await answer(OK("LAB-5")); // It says that the minute started one read, and not one for each tab.
  assert.deepEqual(listed("chains"), ["Unblocked", ...rows("LAB-5")]);
});

/** Each row is a way for the space you are in to have another team. */
const CHANGES: [what: string, change: () => void][] = [
  ["you go to a space with another team", () => (world.space = "s2")],
  ["you set another team in the settings", () => (world.kept["hive-teams"] = { ...TEAMS["hive-teams"], s1: "WEB" })],
];
for (const [what, change] of CHANGES) {
  test(`with the Agents tab showing, the count becomes the other team's when ${what}`, async () => {
    newWorld({ kept: { ...TEAMS } });
    const { draw, answer, pill } = await panel();
    draw();
    await answer(OK("LAB-1"));
    assert.deepEqual(pill(), ["Issues", "1"]);
    change();
    assert.deepEqual(pill(), ["Issues"], "the count of the team before doesn't show");
    await answer(OK("X-1", "X-2"));
    assert.deepEqual(pill(), ["Issues", "2"]);
  });
}

test("a space with no team reads nothing and shows no count, also after one that had a count", async () => {
  newWorld({ kept: { ...TEAMS } });
  const { draw, minute, answer, pill } = await panel();
  draw();
  await answer(OK("LAB-1"));
  assert.deepEqual(pill(), ["Issues", "1"]);
  world.space = "s3";
  assert.deepEqual(pill(), ["Issues"]);
  minute();
  assert.equal(world.reads.length, 0);
});

test("the issues aren't read while Herdr's window can't be seen", async () => {
  newWorld({ kept: { ...TEAMS }, visible: false });
  const { draw, minute, answer } = await panel();
  draw();
  minute();
  assert.equal(world.reads.length, 0, "not when the panel starts in a hidden window");
  world.visible = true;
  draw();
  await answer(OK("LAB-1"));
  world.visible = false;
  draw();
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

/** The tab that shows when a read ends after you went to a space with another team. */
for (const tab of ["Issues", "Agents"]) {
  test(`a read that ends in another space, with the ${tab} tab showing, starts one of that space's team`, async () => {
    newWorld({ kept: { ...TEAMS } });
    const { pick, answer, texts } = await panel();
    pick("Issues");
    pick(tab);
    world.space = "s2";
    await answer(OK("LAB-1"));
    assert.ok(!texts().includes("LAB-1"), "nothing of the team of the space you left shows");
    assert.equal(world.reads.length, 1);
  });
}
