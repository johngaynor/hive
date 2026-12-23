// Starts hive: none
// The card that is picked in the layout hive-v3, which any tile can read and be told of.
// That a click in the tile Pipeline picks one is in pipeline-tile.test.ts.
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { context, fakeHerdr, newWorld, world } from "../fake-herdr.ts";

fakeHerdr();
newWorld();
const { lookAtPick, onPick, pickCard, pickedCard }: any = await import("../../herdr/mods/hive/card-pick.js");

const card = (name: string, more: object = {}) => ({ name, folder: `/code/${name}`, status: "Working", steps: ["plan", "build"], at: 0, ...more });
/** What the panel read in the Herdr space s1: of one repo, or of a space with the repos api and web. */
const ONE = { repo: "/code/api", space: "s1" };
const SEVERAL = { repo: null, space: "s1", repos: ["api", "web"].map((name) => ({ name, folder: `/code/${name}` })), noRepo: "The space /s has more than one repo.", unread: [] };
const OF_API = card("a", { repo: "api" });
const OF_WEB = card("a", { repo: "web" });
const missing = (name: string) => [{ name, why: "It is broken." }];

/** Has the panel read this, as main.js tells it. */
function reads(at: object): void {
  world.kept["hive-seen"] = at;
  lookAtPick(at, context());
}

test("a tile reads which card is picked, and is told as another is picked and as the pick ends, until it stops listening", () => {
  newWorld();
  reads({ ...ONE, cards: [card("a"), card("b", { status: "Asking" }), card("done", { status: "Finished" })] });
  assert.equal(pickedCard(), null, "none at the start");
  const told: unknown[] = [];
  const stop = onPick((folder: string | null, cx: any) => {
    cx.notify(); // It is that of the call, which still works.
    told.push([folder, pickedCard()]);
  });
  const click = (name: string) => pickCard(`/code/${name}`, context());

  click("a");
  assert.deepEqual(told, [["/code/a", "/code/a"]]);
  click("a");
  assert.deepEqual([pickedCard(), told.length], ["/code/a", 1], "it was picked already");
  click("b");
  assert.deepEqual(told.at(-1), ["/code/b", "/code/b"]);
  for (const name of ["done", "gone"]) click(name);
  assert.deepEqual([pickedCard(), told.length], ["/code/b", 2], "a card that ended since the tile was drawn isn't picked");

  reads({ ...ONE, cards: [card("a")] });
  assert.deepEqual(told.slice(2), [[null, null]]);
  stop();
  click("a");
  assert.deepEqual([pickedCard(), told.length], ["/code/a", 3]);
});

/** Each row is what the panel had read as the card /code/a was picked, what it reads after that, and whether the card is still picked then. */
const READS: [what: string, before: object, then: object[], stays: boolean][] = [
  ["the card is gone", { ...ONE, cards: [card("a")] }, [{ ...ONE, cards: [card("b")] }], false],
  ["the card is Finished", { ...ONE, cards: [card("a")] }, [{ ...ONE, cards: [card("a", { status: "Finished" })] }], false],
  ["the card of a space with several repos is gone", { ...SEVERAL, cards: [OF_WEB] }, [{ ...SEVERAL, cards: [] }], false],
  ["the card is gone and another repo can't be read", { ...SEVERAL, cards: [OF_WEB] }, [{ ...SEVERAL, cards: [], unread: missing("api") }], false],
  ["the space got a second repo and then the card is gone", { ...ONE, cards: [card("a")] }, [{ ...SEVERAL, cards: [OF_API] }, { ...SEVERAL, cards: [] }], false],
  ["the card is gone when the space is first read with a second repo", { ...ONE, cards: [card("a")] }, [{ ...SEVERAL, cards: [] }], false],
  ["the card is gone when the space is first read with its repo alone", { ...SEVERAL, cards: [OF_API] }, [{ ...ONE, cards: [], unread: missing("web") }], false],
  ["the card is gone and another card's worktree can't be opened", { ...ONE, cards: [card("a")] }, [{ ...ONE, cards: [], closed: ["/code/b"] }], false],
  ["the card ended while another Herdr space showed and this one is back", { ...ONE, cards: [card("a")] }, [{ ...ONE, space: "s2", cards: [] }, { ...ONE, cards: [] }], false],
  ["the card is on another step and asks", { ...ONE, cards: [card("a")] }, [{ ...ONE, cards: [card("a", { at: 1, status: "Asking" })] }], true],
  ["a read failed", { ...ONE, cards: [card("a")] }, [{ ...ONE, cards: [], problem: "node ended with 1" }], true],
  ["the card's repo can't be read", { ...SEVERAL, cards: [OF_WEB] }, [{ ...SEVERAL, cards: [], unread: missing("web") }], true],
  ["the space can't be used", { ...SEVERAL, cards: [OF_WEB] }, [{ ...SEVERAL, repos: null, cards: [], noRepo: "The link docs can't be followed." }], true],
  ["the Herdr space has the cards of another repo", { ...ONE, cards: [card("a")] }, [{ ...ONE, repo: "/code/web", cards: [] }], true],
  ["the space has a second repo and the card's can't be read", { ...ONE, cards: [card("a")] }, [{ ...SEVERAL, cards: [], unread: missing("api") }], true],
  ["the space has several repos and no longer the card's", { ...ONE, cards: [card("a")] }, [{ ...SEVERAL, repos: ["docs", "web"].map((name) => ({ name, folder: `/code/${name}` })), cards: [] }], true],
  ["git can't open the card's repo, which leaves the space with another one", { ...SEVERAL, cards: [OF_WEB] }, [{ ...ONE, cards: [], unread: missing("web") }], true],
  ["the card's worktree can't be opened", { ...ONE, cards: [card("a")] }, [{ ...ONE, cards: [], closed: ["/code/a"] }], true],
  ["the card's worktree in a space with several repos can't be opened", { ...SEVERAL, cards: [OF_WEB] }, [{ ...SEVERAL, cards: [], closed: ["/code/a"] }], true],
  ["another Herdr space shows", { ...ONE, cards: [card("a")] }, [{ ...ONE, space: "s2", cards: [] }], true],
  ["another Herdr space on the same repo has the card as Finished", { ...ONE, cards: [card("a")] }, [{ ...ONE, space: "s2", cards: [card("a", { status: "Finished" })] }], true],
  ["another Herdr space showed and this one is back", { ...ONE, cards: [card("a")] }, [{ ...ONE, repo: "/code/web", space: "s2", cards: [] }, { ...ONE, cards: [card("a")] }], true],
];
for (const [what, before, then, stays] of READS) {
  test(`once ${what}, the card is ${stays ? "still" : "no longer"} picked`, (t) => {
    newWorld();
    world.kept["hive-seen"] = before;
    pickCard("/code/a", context());
    // So that the next row picks it afresh, also when this one fails.
    t.after(() => {
      reads({ ...before, cards: [card("a", { status: "Finished" })] });
      assert.equal(pickedCard(), null);
    });
    assert.equal(pickedCard(), "/code/a");
    for (const at of then) reads(at);
    assert.equal(pickedCard(), stays ? "/code/a" : null);
  });
}

test("the panel's own read of the cards ends the pick, with no tile drawn", async () => {
  newWorld({ props: { part: "reader" } });
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const cx = context();
  const reader: any = new Hive();
  reader.init({}, cx);
  const end = async (cards: object[]) => {
    const last = world.asked.findLastIndex(([, [file]]: [string, string[]]) => path.basename(file!) === "cards.ts");
    world.reads[last]({ code: 0, stdout: JSON.stringify({ repo: "/code/api", cards }), stderr: "" });
    await new Promise(setImmediate);
  };
  await end([card("a")]);
  pickCard("/code/a", context());
  assert.equal(pickedCard(), "/code/a");
  const told: unknown[] = [];
  const stop = onPick((folder: string | null) => told.push(folder));
  for (const { ms, tick } of cx.timers) if (ms === 5000) tick(context());
  await end([]);
  stop();
  assert.deepEqual([pickedCard(), told], [null, [null]]);
});
