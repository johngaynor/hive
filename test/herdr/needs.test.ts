// Starts hive: none
// The tile Needs you of the layout hive-v3, drawn from what the panel last read.
import assert from "node:assert/strict";
import { test } from "node:test";
import { PIECES } from "../../herdr/mods/hive/pieces.js";
import { THEME, context, fakeHerdr, newWorld, read, world } from "../fake-herdr.ts";

const MINUTE = 60_000;
const DAY = 24 * 60;
const STEPS = ["plan", "build", "review", "pr"];
/** A card in the folder of its name, as cards.ts gives it, that has stood so for `minutes`. */
const card = (name: string, status: string, minutes = 0, more: object = {}) => ({ id: null, title: `About ${name}`, name, folder: `/code/${name}`, status, text: "", since: Date.now() - minutes * MINUTE, steps: STEPS, at: 1, asks: null, resume: null, answer: null, stop: null, ...more });

/** Cards that don't need you, another number of each status, so that none can be taken for another: three are under way. */
const IDLE = ["Working", "On PR", "On PR", "Finished", "Finished", "Finished"].map((status, i) => card(`idle-${i}`, status));

/** The tile with this read of the cards, what was answered, by its key, and how each machine stands, this computer first. */
async function tile(seen: object | undefined, answers: object = {}, machines: string[] = []) {
  newWorld();
  fakeHerdr();
  await import("../../herdr/mods/hive/agents.js"); // First, as main.js has it, since it and dashboard.js import each other.
  const { NeedsSection }: any = await import("../../herdr/mods/hive/needs.js");
  world.kept = { "hive-seen": seen, "hive-answers": answers, "hive-machines": machines.map((state) => ({ state })) };
  const cx = context();
  const section = new NeedsSection(cx);
  const { texts, ids } = read(section.draw(THEME));
  const words = (id: string) => read(ids.get(id)).texts;
  return {
    cx,
    /** Every element by its id, when it is drawn once more. */
    again: () => read(section.draw(THEME)).ids,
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
    /** The names of the pieces of the pixel hive, the lowest first, or null when the tile doesn't have it. */
    hive: (ids.get("needs-hive")?.kids[0].kids.map((piece: any) => piece.kids[0].file.replace(/^mods\/hive\/pixel\/(.*)\.gif$/, "$1")) ?? null) as string[] | null,
    /** The names of the cards that have a row, in their order. */
    rows: [...ids.keys()].filter((id) => typeof id === "string" && id.startsWith("needs-card-")).map((id) => id.slice("needs-card-/code/".length)),
  };
}

test("the tile Needs you has the cards under way and those that need you, each reason's count, and a row for each, by status and then the longest first", async () => {
  // Each reason has another count of cards, and none has 0, so that no two can be taken for each other.
  const { ids, words, counts, figures, rows, cx } = await tile({
    repo: "/code/api",
    cards: [
      card("no-pr-3", "No PR", 1),
      card("no-pr-1", "No PR", 3 * DAY),
      card("stuck-new", "Stuck", 41, { id: "LAB-131", title: "Sort the orders by date" }),
      card("see-pr", "See PR", 185, { id: "LAB-126", at: 4 }),
      ...IDLE,
      card("approve-new", "Approve?", 2, { asks: { key: "q3" } }),
      card("approve-old", "Approve?", 9, { asks: { key: "q2" } }),
      card("no-pr-4", "No PR"),
      card("stuck-old", "Stuck", 90, { steps: [], at: 0 }),
      card("no-pr-2", "No PR", 2),
      card("asks", "Asking", 8, { id: "LAB-1234", at: 0, asks: { key: "q1" } }),
    ],
  });
  assert.deepEqual(figures, [{ text: "13", color: "dim" }, { text: "/", color: "dim" }, { text: "10", color: "blocked" }, { text: "need you", color: "muted" }]);
  assert.equal(ids.get("needs-figures").tip, "13 cards under way, 10 of them need you");
  assert.deepEqual(counts, [["3", "blocked"], ["2", "ansi1"], ["1", "foreground"], ["4", "foreground"]]);
  assert.deepEqual(rows, ["asks", "approve-old", "approve-new", "stuck-old", "stuck-new", "see-pr", "no-pr-1", "no-pr-2", "no-pr-3", "no-pr-4"]);
  assert.equal(ids.get("needs-rows").scrollsY, true);
  assert.equal(ids.get("needs-head").wraps, true, "no count is cut off in a narrow tile");

  const said = (status: string, color: string, name: string, title: string, time: string) => [{ text: status, color }, { text: name, color: "dim" }, { text: title, color: "foreground" }, { text: time, color: "muted" }];
  assert.deepEqual(words("needs-card-/code/asks"), said("Asking", "blocked", "LAB-1234", "About asks", "8m"));
  assert.deepEqual(words("needs-card-/code/approve-old"), said("Approve?", "blocked", "approve-old", "About approve-old", "9m"), "a card with no issue has its own name");
  assert.deepEqual(words("needs-card-/code/stuck-new"), said("Stuck", "ansi1", "LAB-131", "Sort the orders by date", "41m"));
  assert.deepEqual(words("needs-card-/code/see-pr"), said("See PR", "blocked", "LAB-126", "About see-pr", "3h"));
  assert.deepEqual(words("needs-card-/code/no-pr-1"), said("No PR", "blocked", "no-pr-1", "About no-pr-1", "3d"));

  const light = ids.get("needs-light-/code/stuck-new");
  assert.deepEqual([light.side, light.round, light.fill], [7, true, "ansi1"]);
  const title = ids.get("needs-title-/code/stuck-new");
  assert.deepEqual([title.cut, title.tip], [true, "Sort the orders by date"]);
  const steps = ids.get("needs-steps-/code/stuck-new");
  assert.deepEqual([steps.tip, steps.kids.map(({ fill }: { fill: string }) => fill)], ["On build, step 2 of 4", ["dim", "ansi1", "border", "border"]]);
  assert.equal(ids.get("needs-steps-/code/see-pr").tip, "Past all 4 steps");
  assert.ok(!ids.has("needs-steps-/code/stuck-old"), "a card with no steps has no bar");
  const asking = ["asks", "approve-old", "approve-new"];
  for (const name of rows) {
    const row = ids.get(`needs-card-/code/${name}`);
    const opens = !name.startsWith("stuck");
    assert.deepEqual(["click" in row, "hovered" in row], [opens, opens], `${name}: every row but a stuck one takes a click, and only those say so`);
    if (opens) row.click({}, context());
  }
  assert.deepEqual(world.overlays, rows.filter((name) => !name.startsWith("stuck")).map((name) => {
    const [part, height] = asking.includes(name) ? ["ask", 480] : ["stands", 260];
    return { mod: "hive", props: { part, folder: `/code/${name}` }, kind: "dialog", width: 540, height };
  }), "it opens the dialog of its card, where you answer it or see how it stands");

  assert.deepEqual(cx.timers.map(({ ms }: { ms: number }) => ms), [30_000, 300], "the times, and the answers of the dialog");
  const redraws = () => {
    const later = context();
    cx.timers[0].tick(later);
    return later.notified;
  };
  assert.equal(redraws(), 1, "the times are drawn again as they go by");
  world.visible = false;
  assert.equal(redraws(), 0, "but not while the window is hidden");
});

const LONG = "a-card-with-a-name-that-goes-on-and-on";
/** Each row is the cards of a tile, as the issue, or null, and the name of each, and how wide their column of names is: as wide as the longest issue can be in the panel's own font, and at most 110 for a card's own name. */
const WIDTHS: [what: string, cards: [id: string | null, name: string][], wide: number][] = [
  ["an issue and a long name", [["LAB-1234", "issue"], [null, LONG]], 110],
  ["an issue longer than a card's own name may be", [["LONGTEAM-1234567", "issue"], [null, LONG]], 144],
  ["an issue of wide letters", [["WWW-1", "issue"]], 55],
  ["only a long name", [[null, LONG]], 110],
  ["only a short name", [[null, "fix-it"]], 51],
  ["only a short name of wide letters", [[null, "warm-swim"]], 91],
];
for (const [what, cards, wide] of WIDTHS) {
  test(`the names in the tile Needs you, with ${what}, are in one column, in the panel's own font`, async () => {
    const { ids } = await tile({ repo: "/code/api", cards: cards.map(([id, name]) => card(name, "Stuck", 0, { id })) });
    for (const [id, name] of cards) {
      const drawn = ids.get(`needs-name-/code/${name}`);
      assert.deepEqual([drawn.wide, drawn.cut, drawn.tip], [wide, true, id ?? name]);
      assert.ok(!("font" in drawn), "the design has a card's name in Inter, as the rest of the row");
    }
  });
}

test("a card whose answer or resume is on its way is under way in the tile Needs you, but in no count and no row", async () => {
  const cards = [card("asks", "Asking", 1, { asks: { key: "q1" } }), card("stuck", "Stuck", 1, { resume: { key: "r1" } })];
  const { figures, counts, rows, hive } = await tile({ repo: "/code/api", cards }, { q1: "Yes", r1: null });
  assert.deepEqual(figures.slice(0, 3), [{ text: "2", color: "dim" }, { text: "/", color: "dim" }, { text: "0", color: "muted" }]);
  assert.deepEqual(counts, Array(4).fill(["0", "muted"]), "a count of 0 is there, muted");
  assert.deepEqual(rows, []);
  assert.deepEqual(hive, ["awake", "glow", "bee-1", "bee-2"], "and each has a working bee");
  assert.deepEqual(world.sets, [], "and what was answered is kept");
});

/** Each row is how the machines stand, this computer first, the cards, none of which needs you, and the pieces of the pixel hive that show, the lowest first. */
const HIVES: [what: string, machines: string[], cards: object[], pieces: string[]][] = [
  ["asleep with no card and no machine known", [], [], ["asleep"]],
  ["awake with bees that fly to a mini that runs tests", ["idle", "busy"], [], ["awake", "glow", "path-1", "bees-1"]],
  ["awake with a bee for a working card", ["idle", "idle"], [card("works", "Working")], ["awake", "glow", "bee-1"]],
  ["awake with small bees for the subagents of a working card", [], [card("works", "Working", 0, { subagents: 2 })], ["awake", "glow", "bee-1-with-2"]],
];
for (const [what, machines, cards, pieces] of HIVES) {
  test(`the pixel hive in the tile Needs you is ${what}`, async () => {
    const { hive } = await tile({ repo: "/code/api", cards }, {}, machines);
    assert.deepEqual(hive, pieces);
  });
}

test("the pixel hive in the tile Needs you is at half its size, in the middle of its own dark", async () => {
  const { ids, hive } = await tile({ repo: "/code/api", cards: [card("works", "Working")] }, {}, ["idle", "busy"]);
  const room = ids.get("needs-hive");
  assert.deepEqual([room.fill, room.centred, room.middled, room.clips], ["#0d0b0a", true, true, true]);
  const picture = room.kids[0];
  assert.deepEqual([picture.wide, picture.high, picture.holds, picture.fixed], [210, 118, true, true]);
  assert.deepEqual(hive, ["awake", "glow", "path-1", "bee-1", "bees-1"]);
  const places: Record<string, number[]> = PIECES;
  picture.kids.forEach((piece: any, i: number) => {
    const [left, top, width, height] = places[hive![i]!]!.map((pixels) => pixels / 2) as [number, number, number, number];
    assert.deepEqual([piece.apartFromFlow, piece.atLeft, piece.atTop, piece.wide, piece.high, piece.clips], [true, left, top, width, height, true], hive![i]);
    const gif = piece.kids[0]; // With its clear edge of a pixel of the picture, which is cut off.
    assert.deepEqual([gif.apartFromFlow, gif.atLeft, gif.atTop, gif.wide, gif.high], [true, -0.5, -0.5, width + 1, height + 1], hive![i]);
  });
});

test("the tile Needs you has an answer that wasn't sent over the pixel hive, which is then only as high as its picture", async () => {
  const { again, ids } = await tile({ repo: "/code/api", cards: [] });
  const alone = ids.get("needs-hive");
  assert.deepEqual([ids.has("needs-rows"), "high" in alone, "fixed" in alone, alone.grows, alone.leastHigh, alone.spans], [false, false, false, true, 0, true], "with none, the hive has all of the room");
  const { tellUnsent }: any = await import("../../herdr/mods/hive/seen.js");
  tellUnsent({ q1: { title: "About asks", place: "/code/api", text: "Yes", why: "It is gone." } });
  const now = again();
  assert.deepEqual([...now.keys()].filter((id) => ["needs-rows", "needs-unsent-q1", "needs-hive"].includes(id)), ["needs-rows", "needs-unsent-q1", "needs-hive"]);
  assert.equal(now.get("needs-rows").scrollsY, true);
  const under = now.get("needs-hive");
  assert.deepEqual([under.high, under.fixed, "grows" in under, now.get("needs-rows").grows], [118, true, false, true], "and the answer has the rest of the room");
});

/** Each row is how many minutes a card has stood so, and how the tile says it. A card can have a `since` that is a little later than now. */
const TIMES: [minutes: number, said: string][] = [[-5, "0m"], [0, "0m"], [0.9, "0m"], [8, "8m"], [59.9, "59m"], [60, "1h"], [119, "1h"], [185, "3h"], [DAY - 1, "23h"], [DAY, "1d"], [47 * 60, "1d"], [2 * DAY, "2d"]];
test("the time in the tile Needs you is in minutes under an hour, in hours under a day, and else in days", async () => {
  fakeHerdr();
  await import("../../herdr/mods/hive/agents.js");
  const { stoodFor }: any = await import("../../herdr/mods/hive/needs.js");
  const now = 10 * DAY * MINUTE;
  assert.deepEqual(TIMES.map(([minutes]) => [minutes, stoodFor(now - minutes * MINUTE, now)]), TIMES);
});

const NO_REPO = "The space /s has more than one repo.";
const REPOS = ["api", "web"].map((name) => ({ name, folder: `/code/${name}` }));
const UNREAD = [{ name: "web", why: "It is broken." }];
const STUCK = [card("stuck", "Stuck")];
const FAILED = { text: "Couldn't read the cards: node ended with 1", color: "ansi1" };
const WEB = { text: "Couldn't read the cards of web: It is broken.", color: "ansi1" };
/** What the head row says: its two figures and its four counts, and the tooltip of the figures. */
type Head = [figures: string, tip: string];
const NONE: Head = ["0 / 0, 0 0 0 0", "0 cards under way, 0 of them need you"];
const ONE: Head = ["1 / 1, 0 1 0 0", "1 card under way, 1 of them need you"];
const SOME: Head = ["1 / 1, – 1 – –", "Of the cards that were read: 1 card under way, 1 of them need you"];
const SOME_IDLE: Head = ["3 / –, – – – –", "Of the cards that were read: 3 cards under way, 0 of them need you"];
const UNKNOWN: Head = ["– / –, – – – –", "Not known, since no cards were read"];
/** Each row is what was read, what the head row says, what the tile says above its rows, and whether the stuck card has its row under that. With neither, the tile has the pixel hive. */
const NOTES: [what: string, seen: object | undefined, head: Head, said: object[], row: boolean][] = [
  ["no cards", { repo: "/code/api", cards: [] }, NONE, [], false],
  ["only cards that don't need you", { repo: "/code/api", cards: IDLE }, ["3 / 0, 0 0 0 0", "3 cards under way, 0 of them need you"], [], false],
  ["a read that failed after one of only cards that don't need you", { repo: "/code/api", cards: IDLE, problem: "node ended with 1" }, SOME_IDLE, [FAILED], false],
  ["a repo that can't be read beside one with only cards that don't need you", { repo: null, repos: REPOS, cards: IDLE, noRepo: NO_REPO, unread: UNREAD }, SOME_IDLE, [WEB], false],
  ["a card that needs you", { repo: "/code/api", cards: STUCK }, ONE, [], true],
  ["a read that failed after one that worked", { repo: "/code/api", cards: STUCK, problem: "node ended with 1" }, SOME, [FAILED], true],
  ["a first read that failed", { repo: null, cards: [], problem: "node ended with 1" }, UNKNOWN, [FAILED], false],
  ["nothing read yet", undefined, UNKNOWN, [{ text: "Looking for cards.", color: "muted" }], false],
  ["a space that can't be used", { repo: null, cards: [], noRepo: NO_REPO }, UNKNOWN, [{ text: NO_REPO, color: "muted" }], false],
  ["no repo", { repo: null, cards: [], noRepo: null }, UNKNOWN, [{ text: "Open a terminal in a repo to see its cards.", color: "muted" }], false],
  ["a space with several repos", { repo: null, repos: REPOS, cards: [], noRepo: NO_REPO }, NONE, [], false],
  ["a repo that can't be read beside one with a card", { repo: null, repos: REPOS, cards: STUCK, noRepo: NO_REPO, unread: UNREAD }, SOME, [WEB], true],
  ["a repo that can't be read beside one with no card", { repo: null, repos: REPOS, cards: [], noRepo: NO_REPO, unread: UNREAD }, UNKNOWN, [WEB], false],
];
for (const [what, seen, head, said, row] of NOTES) {
  const pictured = said.length === 0 && !row;
  test(`the tile Needs you, with ${what}, says ${said.length > 0 ? "so" : "nothing"} under the head row, ${row ? "over the card's row" : pictured ? "and has the pixel hive there" : "with no row"}, and has no 0 for what it doesn't know`, async () => {
    const { ids, rows, words, figures, counts, texts, hive } = await tile(seen);
    assert.equal(hive !== null, pictured, "the pixel hive shows only when it is known that nothing needs you");
    assert.equal(texts.length, words("needs-head").length + words("needs-rows").length, "no text is anywhere else");
    assert.deepEqual(words("needs-rows").slice(0, said.length), said);
    assert.deepEqual(rows, row ? ["stuck"] : []);
    const all = words("needs-rows").length;
    assert.equal(all, said.length + (row ? words("needs-card-/code/stuck").length : 0), "and nothing else");

    const [under, slash, need] = figures.map(({ text }) => text);
    assert.deepEqual([`${under} ${slash} ${need}, ${counts.map(([count]) => count).join(" ")}`, ids.get("needs-figures").tip], head);
    assert.equal(figures[2]!.color, row ? "blocked" : "muted");
    assert.deepEqual(counts.map(([, color]) => color), ["muted", row ? "ansi1" : "muted", "muted", "muted"]);
  });
}
