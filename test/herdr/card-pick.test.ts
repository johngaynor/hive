// Starts hive: none
// The card that is picked in the layout hive-v3, which any tile can read.
// That a click in the tile Pipeline picks one is in pipeline-tile.test.ts.
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { context, fakeHerdr, newWorld, world } from "../fake-herdr.ts";

fakeHerdr();
newWorld();
const { lookAtPick, lookAtPickIn, pickCard, pickedCard }: any = await import("../../herdr/mods/hive/card-pick.js");

const card = (name: string, more: object = {}) => ({ name, folder: `/code/${name}`, status: "Working", steps: ["plan", "build"], at: 0, ...more });
/** What the panel read in the Herdr space s1: of one repo, or of a space with the repos api and web. */
const ONE = { repo: "/code/api", space: "s1" };
const SEVERAL = { repo: null, space: "s1", repos: ["api", "web"].map((name) => ({ name, folder: `/code/${name}` })), noRepo: "The space /s has more than one repo.", unread: [] };
const OF_API = card("a", { repo: "api" });
const OF_WEB = card("a", { repo: "web" });
const missing = (name: string) => [{ name, why: "It is broken." }];

/** Has the panel read this, as main.js tells it, and gives how many redraws the look at the pick asked for. */
function reads(at: object): number {
  const cx = context();
  world.kept["hive-seen"] = at;
  lookAtPick(at, cx);
  return cx.notified;
}

test("a tile reads which card is picked, as another is picked and as the pick ends, and only a click that picks one asks for a redraw", () => {
  newWorld();
  reads({ ...ONE, cards: [card("a"), card("b", { status: "Asking" }), card("done", { status: "Finished" })] });
  assert.equal(pickedCard(), null, "none at the start");
  /** Clicks the card, and gives how many redraws that asked for, and the picked card after it. */
  const click = (name: string) => {
    const cx = context();
    pickCard(`/code/${name}`, cx);
    return [cx.notified, pickedCard()];
  };

  assert.deepEqual(click("a"), [1, "/code/a"]);
  assert.deepEqual(click("a"), [0, "/code/a"], "it was picked already");
  assert.deepEqual(click("b"), [1, "/code/b"]);
  for (const name of ["done", "gone"]) assert.deepEqual(click(name), [0, "/code/b"], "a card that ended since the tile was drawn isn't picked");

  assert.deepEqual([reads({ ...ONE, cards: [card("a")] }), pickedCard()], [0, null], "main.js asks for the redraw after a read");
  assert.deepEqual(click("a"), [1, "/code/a"]);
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

/** What main.js has read for ALL: the active space s1 on the repo api, and s2 on web with the cards `theirs`, or null when its read broke off. */
function allOf(theirs: object[] | null): object {
  const its = [{ herdrSpace: "s1", repo: "/code/api", cards: [] as object[] }, ...(theirs === null ? [] : [{ herdrSpace: "s2", repo: "/code/web", cards: theirs }])];
  return {
    names: { s1: "one", s2: "two" },
    away: [],
    groups: ["s1", "s2"].map((herdrSpace) => ({ herdrSpace, spaceName: null })),
    repos: its.map(({ herdrSpace, repo }) => ({ herdrSpace, spaceName: null, repo: path.basename(repo), folder: repo, links: null })),
    cards: its.flatMap(({ herdrSpace, repo, cards }) => cards.map((one) => ({ ...one, herdrSpace, spaceName: null, repo: path.basename(repo) }))),
    reads: its.map(({ cards, ...read }) => ({ ...read, repos: null, closed: [], unread: [], cards: cards.map((one: any) => ({ folder: one.folder, repo: null })) })),
    unread: theirs === null ? [{ herdrSpace: "s2", repo: null, why: "It broke off." }] : [],
  };
}
/** Each row is what is read after the card /code/a of s2 was picked in ALL, for ALL or of the active space s1 alone, and whether it is still picked then. */
const ALL_READS: [what: string, then: { all: object } | { active: object }, stays: boolean][] = [
  ["a read of its own space doesn't have it", { all: allOf([]) }, false],
  ["its own space couldn't be read", { all: allOf(null) }, true],
  ["a read of every space failed", { all: { ...allOf([]), problem: "node ended with 1" } }, true],
  ["only the read of the active space doesn't have it", { active: { ...ONE, cards: [] } }, true],
];
for (const [what, then, stays] of ALL_READS) {
  test(`with ALL chosen, once ${what}, the card of another space than the active one is ${stays ? "still" : "no longer"} picked`, async (t) => {
    const { seenEach }: any = await import("../../herdr/mods/hive/all-spaces.js");
    const readsAll = (all: object) => {
      world.kept["hive-seen-all"] = all;
      lookAtPickIn(seenEach(), context());
    };
    newWorld({ kept: { "hive-all-spaces": { space: "s1", choice: 1 }, "hive-seen": { ...ONE, cards: [] }, "hive-seen-all": allOf([card("a")]) }, spaces: [{ id: "s1", name: "one", active: true, tabs: [] }, { id: "s2", name: "two", active: false, tabs: [] }] });
    pickCard("/code/a", context());
    t.after(() => {
      readsAll(allOf([]));
      assert.equal(pickedCard(), null);
    });
    assert.equal(pickedCard(), "/code/a");
    if ("all" in then) readsAll(then.all);
    else reads(then.active);
    assert.equal(pickedCard(), stays ? "/code/a" : null);
  });
}

/** What main.js has read for ALL when s1, the active one, and s2 both lead to the repo web, whose cards are listed as those of `first`. Only the spaces in `open` are in Herdr. */
function sharedBy(first: string, open: string[], cards: object[]): any {
  const all: any = allOf(cards);
  const reads = open.map((herdrSpace) => ({ ...all.reads[1], herdrSpace }));
  return { ...all, names: Object.fromEntries(open.map((id) => [id, id])), reads, cards: all.cards.map((one: object) => ({ ...one, herdrSpace: first })) };
}
/** Each row is what follows the pick of the card /code/a, which both spaces have and which is listed as one of s2, and ends with the card gone. */
const SHARED_READS: [what: string, then: (readsAll: (all: object) => void) => void][] = [
  ["ALL has ended and the active space's read doesn't have it", () => {
    world.kept["hive-all-spaces"] = null;
    reads({ ...ONE, repo: "/code/web", cards: [] });
  }],
  ["the other space was closed in Herdr and a read for ALL doesn't have it", (readsAll) => [[card("a")], []].forEach((cards) => readsAll(sharedBy("s1", ["s1"], cards)))],
  ["you went to the other space before, chose ALL there, and the first was closed", (readsAll) => {
    for (const space of world.spaces) space.active = space.id === "s2";
    world.kept["hive-all-spaces"] = { space: "s2", choice: 2 };
    for (const cards of [[card("a")], []]) readsAll(sharedBy("s2", ["s2"], cards));
  }],
];
for (const [what, then] of SHARED_READS) {
  test(`with ALL chosen, a picked card of a repo that two spaces lead to is no longer picked once ${what}`, async () => {
    const { seenEach }: any = await import("../../herdr/mods/hive/all-spaces.js");
    newWorld({ kept: { "hive-all-spaces": { space: "s1", choice: 1 }, "hive-seen": { ...ONE, cards: [] }, "hive-seen-all": sharedBy("s2", ["s1", "s2"], [card("a")]) }, spaces: [{ id: "s1", name: "one", active: true, tabs: [] }, { id: "s2", name: "two", active: false, tabs: [] }] });
    pickCard("/code/a", context());
    assert.equal(pickedCard(), "/code/a");
    then((all) => {
      world.kept["hive-seen-all"] = all;
      lookAtPickIn(seenEach(), context());
    });
    assert.equal(pickedCard(), null);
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
  for (const { ms, tick } of cx.timers) if (ms === 5000) tick(context());
  await end([]);
  assert.equal(pickedCard(), null);
});
