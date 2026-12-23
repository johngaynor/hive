// Starts hive: none
// The tile Needs you of the layout hive-v3, drawn from what the panel last read.
import assert from "node:assert/strict";
import { test } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read, world } from "../fake-herdr.ts";

const MINUTE = 60_000;
const STEPS = ["plan", "build", "review", "pr"];
/** A card in the folder of its name, as cards.ts gives it, that has stood so for `minutes`. */
const card = (name: string, status: string, minutes = 0, more: object = {}) => ({ id: null, title: `About ${name}`, name, folder: `/code/${name}`, status, text: "", since: Date.now() - minutes * MINUTE, steps: STEPS, at: 1, asks: null, resume: null, answer: null, stop: null, ...more });

/** The tile with this read of the cards, and what was answered, by its key. */
async function tile(seen: object | undefined, answers: object = {}) {
  newWorld();
  fakeHerdr();
  await import("../../herdr/mods/hive/agents.js"); // First, as main.js has it, since it and dashboard.js import each other.
  const { NeedsSection }: any = await import("../../herdr/mods/hive/needs.js");
  world.kept = { "hive-seen": seen, "hive-answers": answers };
  const cx = context();
  const section = new NeedsSection(cx);
  const { texts, ids } = read(section.draw(THEME));
  const words = (id: string) => read(ids.get(id)).texts;
  return {
    cx,
    ids,
    texts,
    words,
    /** The count of each word of the head row, and its colour. */
    counts: ["asking", "stuck", "to merge", "no PR"].map((word) => {
      const [count, said] = words(`needs-count-${word}`);
      assert.deepEqual(said, { text: word, color: "muted" });
      return [count!.text, count!.color];
    }),
    figures: words("needs-figures"),
    /** The names of the cards that have a row, in their order. */
    rows: [...ids.keys()].filter((id) => typeof id === "string" && id.startsWith("needs-card-")).map((id) => id.slice("needs-card-/code/".length)),
  };
}

test("the tile Needs you has the cards under way and those that need you, each reason's count, and a row for each, by status and then the longest first", async () => {
  const { ids, words, counts, figures, rows, cx } = await tile({
    repo: "/code/api",
    cards: [
      card("no-pr", "No PR", 3 * 24 * 60),
      card("stuck-new", "Stuck", 41, { id: "LAB-131", title: "Sort the orders by date" }),
      card("merged", "Finished"),
      card("see-pr", "See PR", 185, { id: "LAB-126", at: 4 }),
      card("works", "Working"),
      card("approve", "Approve?", 9),
      card("on-pr", "On PR"),
      card("stuck-old", "Stuck", 90, { steps: [], at: 0 }),
      card("asks", "Asking", 8, { id: "LAB-1234", at: 0 }),
    ],
  });
  assert.deepEqual(figures, [{ text: "8", color: "dim" }, { text: "/", color: "dim" }, { text: "6", color: "blocked" }, { text: "need you", color: "muted" }]);
  assert.equal(ids.get("needs-figures").tip, "8 cards under way, 6 of them need you");
  assert.deepEqual(counts, [["2", "blocked"], ["2", "ansi1"], ["1", "foreground"], ["1", "foreground"]]);
  assert.deepEqual(rows, ["asks", "approve", "stuck-old", "stuck-new", "see-pr", "no-pr"]);
  assert.equal(ids.get("needs-rows").scrollsY, true);

  const said = (status: string, color: string, name: string, title: string, time: string) => [{ text: status, color }, { text: name, color: "dim" }, { text: title, color: "foreground" }, { text: time, color: "muted" }];
  assert.deepEqual(words("needs-card-/code/asks"), said("Asking", "blocked", "LAB-1234", "About asks", "8m"));
  assert.deepEqual(words("needs-card-/code/approve"), said("Approve?", "blocked", "approve", "About approve", "9m"), "a card with no issue has its own name");
  assert.deepEqual(words("needs-card-/code/stuck-new"), said("Stuck", "ansi1", "LAB-131", "Sort the orders by date", "41m"));
  assert.deepEqual(words("needs-card-/code/see-pr"), said("See PR", "blocked", "LAB-126", "About see-pr", "3h"));
  assert.deepEqual(words("needs-card-/code/no-pr"), said("No PR", "blocked", "no-pr", "About no-pr", "3d"));

  const light = ids.get("needs-light-/code/stuck-new");
  assert.deepEqual([light.side, light.round, light.fill], [7, true, "ansi1"]);
  const title = ids.get("needs-title-/code/stuck-new");
  assert.deepEqual([title.cut, title.tip], [true, "Sort the orders by date"]);
  const steps = ids.get("needs-steps-/code/stuck-new");
  assert.deepEqual([steps.tip, steps.kids.map(({ fill }: { fill: string }) => fill)], ["On build, step 2 of 4", ["dim", "ansi1", "border", "border"]]);
  assert.equal(ids.get("needs-steps-/code/see-pr").tip, "Past all 4 steps");
  assert.ok(!ids.has("needs-steps-/code/stuck-old"), "a card with no steps has no bar");
  for (const name of rows) {
    const row = ids.get(`needs-card-/code/${name}`);
    assert.ok(!("click" in row) && !("hovered" in row), "a click on a row does nothing yet, and nothing says that it would");
  }

  assert.deepEqual(cx.timers.map(({ ms }: { ms: number }) => ms), [30_000]);
  const redraws = () => {
    const later = context();
    cx.timers[0].tick(later);
    return later.notified;
  };
  assert.equal(redraws(), 1, "the times are drawn again as they go by");
  world.visible = false;
  assert.equal(redraws(), 0, "but not while the window is hidden");
});

test("an issue's name shows whole in the tile Needs you, and a card's own long name is cut short, with the whole of it in its tooltip", async () => {
  const long = "a-card-with-a-name-that-goes-on-and-on";
  const { ids } = await tile({ repo: "/code/api", cards: [card("issue", "Stuck", 1, { id: "LONGTEAM-1234567" }), card(long, "Stuck")] });
  const { numberWidth } = (await import("../../herdr/mods/hive/issues.js")) as unknown as { numberWidth: (names: string[]) => number };
  const [issue, own] = [ids.get("needs-name-/code/issue"), ids.get(`needs-name-/code/${long}`)];
  assert.deepEqual([issue.wide, own.wide], Array(2).fill(numberWidth(["LONGTEAM-1234567"])), "in one column");
  assert.deepEqual([own.cut, own.tip], [true, long]);
});

test("a card whose answer or resume is on its way is under way in the tile Needs you, but in no count and no row", async () => {
  const cards = [card("asks", "Asking", 1, { asks: { key: "q1" } }), card("stuck", "Stuck", 1, { resume: { key: "r1" } })];
  const { figures, counts, rows, texts } = await tile({ repo: "/code/api", cards }, { q1: "Yes", r1: null });
  assert.deepEqual(figures.slice(0, 3).map(({ text }) => text), ["2", "/", "0"]);
  assert.deepEqual(counts, Array(4).fill(["0", "muted"]), "a count of 0 is there, muted");
  assert.deepEqual(rows, []);
  assert.ok(texts.some(({ text }) => text === "Nothing needs you."));
  assert.deepEqual(world.sets, [], "and what was answered is kept");
});

/** Each row is how many minutes a card has stood so, and how the tile says it. */
const TIMES: [minutes: number, said: string][] = [[0, "0m"], [8, "8m"], [59, "59m"], [60, "1h"], [185, "3h"], [24 * 60 - 1, "23h"], [24 * 60, "1d"], [2 * 24 * 60, "2d"]];
test("the time in the tile Needs you is in minutes under an hour, in hours under a day, and else in days", async () => {
  fakeHerdr();
  await import("../../herdr/mods/hive/agents.js");
  const { stoodFor }: any = await import("../../herdr/mods/hive/needs.js");
  assert.deepEqual(TIMES.map(([minutes]) => [minutes, stoodFor(1000, 1000 + minutes * MINUTE)]), TIMES);
});

const NO_REPO = "The space /s has more than one repo.";
const REPOS = ["api", "web"].map((name) => ({ name, folder: `/code/${name}` }));
const UNREAD = [{ name: "web", why: "It is broken." }];
const STUCK = [card("stuck", "Stuck")];
const NOTHING = { text: "Nothing needs you.", color: "muted" };
const FAILED = { text: "Couldn't read the cards: node ended with 1", color: "ansi1" };
const WEB = { text: "Couldn't read the cards of web: It is broken.", color: "ansi1" };
/** Each row is what was read, what the tile says above its rows, and whether the stuck card has its row under that. */
const NOTES: [what: string, seen: object | undefined, said: object[], row: boolean][] = [
  ["no cards", { repo: "/code/api", cards: [] }, [NOTHING], false],
  ["only cards that don't need you", { repo: "/code/api", cards: ["Working", "On PR", "Finished"].map((status) => card(status, status)) }, [NOTHING], false],
  ["a card that needs you", { repo: "/code/api", cards: STUCK }, [], true],
  ["a read that failed after one that worked", { repo: "/code/api", cards: STUCK, problem: "node ended with 1" }, [FAILED], true],
  ["a first read that failed", { repo: null, cards: [], problem: "node ended with 1" }, [FAILED], false],
  ["nothing read yet", undefined, [{ text: "Looking for cards.", color: "muted" }], false],
  ["a space that can't be used", { repo: null, cards: [], noRepo: NO_REPO }, [{ text: NO_REPO, color: "muted" }], false],
  ["no repo", { repo: null, cards: [], noRepo: null }, [{ text: "Open a terminal in a repo to see its cards.", color: "muted" }], false],
  ["a space with several repos", { repo: null, repos: REPOS, cards: [], noRepo: NO_REPO }, [NOTHING], false],
  ["a repo that can't be read beside one with a card", { repo: null, repos: REPOS, cards: STUCK, noRepo: NO_REPO, unread: UNREAD }, [WEB], true],
  ["a repo that can't be read beside one with no card", { repo: null, repos: REPOS, cards: [], noRepo: NO_REPO, unread: UNREAD }, [WEB], false],
];
for (const [what, seen, said, row] of NOTES) {
  test(`the tile Needs you, with ${what}, says ${said.length > 0 ? "so" : "nothing"} under the head row, ${row ? "over the card's row" : "with no row"}`, async () => {
    const { ids, rows, words } = await tile(seen);
    assert.deepEqual(words("needs-rows").slice(0, said.length), said);
    assert.deepEqual(rows, row ? ["stuck"] : []);
    const all = words("needs-rows").length;
    assert.equal(all, said.length + (row ? words("needs-card-/code/stuck").length : 0), "and nothing else");
    assert.ok(ids.has("needs-figures"), "the head row is always there");
  });
}
