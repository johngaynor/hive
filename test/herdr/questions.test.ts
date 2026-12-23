import assert from "node:assert/strict";
import { test } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read, world } from "../fake-herdr.ts";

/** A card of the repo /code/api that asks something, with its step's brief, if any. */
const card = (name: string, status: string, key: string, quick: string, text: string, brief: string | null = null) => ({
  id: "LAB-12",
  title: `The card ${name}`,
  name,
  folder: `/code/${name}`,
  status,
  text: "",
  steps: ["plan", "build"],
  at: 0,
  since: 0,
  model: "",
  cost: null,
  pid: null,
  link: null,
  resume: null,
  answer: null,
  said: null,
  clear: null,
  asks: { key, quick, text, brief, command: ["node", "cli.ts", "answer"] },
});

/** The Dashboard of a repo with these cards, and what a person does to it. */
async function dashboard(cards: object[]) {
  newWorld({ kept: { "hive-seen": { repo: "/code/api", cards, watch: null } } });
  fakeHerdr();
  await import("../../herdr/mods/hive/agents.js"); // First, as main.js has it, since the two import each other.
  const { Dashboard } = await import("../../herdr/mods/hive/dashboard.js");
  const own = context();
  const made: any = new Dashboard(own);
  const draw = () => read(made.draw(THEME));
  return {
    draw,
    /** What it does later, each as it was put off, such as the look a while after an answer. */
    timers: own.timers as { ms: number; tick: (cx: object) => void }[],
    says: () => draw().texts.map(({ text }) => text),
    /** A click on the element with this id. */
    click: (id: string) => {
      const cx = context();
      draw().ids.get(id).click({}, cx);
      cx.open = false;
      return cx;
    },
  };
}

/** Each row is a card that asks, the first line of what it asks, and all of that, which ends with the gate's prompt at a gate. */
const ASKS: [what: string, status: string, quick: string, line: string, text: string][] = [
  ["a card that is Asking", "Asking", "yes", "Should the file have a header line?", "Should the file have a header line?\n\nI recommend yes."],
  ["a card at a gate", "Approve?", "approve", "**Type:** feat", "\n**Type:** feat\n\n- [ ] It filters.\n\nApprove the plan."],
];
for (const [what, status, quick, line, text] of ASKS) {
  test(`the question of ${what} starts on one line, opens with a click on it, and closes with a click on its title`, async () => {
    const { draw, says, click } = await dashboard([card("export", status, "q1", quick, text)]);
    const closed = () => {
      const { texts, ids } = draw();
      const words = texts.map(({ text }) => text);
      assert.ok(words.includes("The card export") && words.includes("LAB-12") && words.includes(status), "its title row is there");
      assert.ok(words.includes(line), "its first line is there");
      assert.ok(!words.includes(text), "all that it asks isn't");
      assert.equal(ids.get("question-line-q1").tip, line);
      assert.equal(ids.get("question-q1").tip, "Open it");
      for (const id of ["question-text-q1", "quick-q1", "send-q1", "terminal-q1", "question-head-q1"]) assert.ok(!ids.has(id), `${id} isn't there`);
    };
    closed();
    const cx = click("question-q1");
    assert.ok(cx.notified > 0, "it is drawn again");
    const { ids } = draw();
    assert.ok(says().includes(text), "all that it asks is there");
    if (status === "Approve?") assert.ok(text.endsWith("Approve the plan."));
    for (const id of ["question-text-q1", "quick-q1", "send-q1", "terminal-q1"]) assert.ok(ids.has(id), `${id} is there`);
    for (const id of ["question-line-q1", "question-brief-q1", "question-all-q1", "question-less-q1"]) assert.ok(!ids.has(id), `${id} isn't there, since it has no brief`);
    assert.ok(!("click" in ids.get("question-q1")), "a click on what it asks doesn't close it");
    assert.equal(ids.get("question-head-q1").tip, "Close it");
    click("question-head-q1");
    closed();
  });
}

const BRIEF = "Export orders as CSV.\nThe button is there.\nIt needs to know about the header.";
for (const [what, status, quick, line, text] of ASKS) {
  test(`the question of ${what} with a brief opens to the brief, Show all opens it to all of it, Show less goes back, and a click on its title closes it`, async () => {
    const { draw, says, click } = await dashboard([card("export", status, "q1", quick, text, BRIEF)]);
    const closed = () => {
      const { ids } = draw();
      assert.ok(says().includes(line), "its first line is there");
      for (const id of ["question-brief-q1", "question-text-q1", "quick-q1", "send-q1", "terminal-q1", "question-all-q1", "question-less-q1"]) assert.ok(!ids.has(id), `${id} isn't there while it is closed`);
    };
    const atBrief = () => {
      const { ids } = draw();
      assert.ok(says().includes(BRIEF), "the brief is there");
      assert.ok(!says().includes(text), "all that it asks isn't");
      for (const id of ["question-brief-q1", "quick-q1", "send-q1", "terminal-q1", "question-all-q1", "question-head-q1"]) assert.ok(ids.has(id), `${id} is there at the brief`);
      for (const id of ["question-line-q1", "question-text-q1", "question-less-q1"]) assert.ok(!ids.has(id), `${id} isn't there at the brief`);
      assert.deepEqual(read(ids.get("question-all-q1")).texts.map(({ text }) => text), ["Show all"]);
    };
    closed();
    click("question-q1");
    atBrief();
    assert.ok(click("question-all-q1").notified > 0, "it is drawn again");
    const { ids } = draw();
    assert.ok(says().includes(text), "all that it asks is there");
    if (status === "Approve?") assert.ok(text.endsWith("Approve the plan."), "with the gate's prompt after it");
    for (const id of ["question-text-q1", "quick-q1", "send-q1", "terminal-q1", "question-less-q1", "question-head-q1"]) assert.ok(ids.has(id), `${id} is there at all of it`);
    for (const id of ["question-line-q1", "question-brief-q1", "question-all-q1"]) assert.ok(!ids.has(id), `${id} isn't there at all of it`);
    assert.deepEqual(read(ids.get("question-less-q1")).texts.map(({ text }) => text), ["Show less"]);
    click("question-less-q1");
    atBrief();
    click("question-head-q1");
    closed();
    click("question-q1");
    atBrief();
    click("question-all-q1");
    click("question-head-q1");
    closed();
  });
}

/** What the panel reads in the folder of a space with several repos, for the Herdr space with this id. */
const several = (space: string, cards: object[]) => ({ repo: null, repos: ["api", "web"].map((name) => ({ name, folder: `/code/${name}` })), noRepo: "The space /s has more than one repo.", space, cards, watch: null });

test("in the folder of a space with several repos, each card of the Dashboard has its repo's name as a Tag before its title, and the reason for no one repo isn't there", async () => {
  const asking = card("export", "Asking", "q1", "yes", "Header?");
  const stuck = { ...card("sort", "Stuck", "", "", ""), asks: null, text: "build failed" };
  const { draw, says } = await dashboard([]);
  const heads = () => ["question-q1", "other-/code/sort"].map((id) => read(draw().ids.get(id)).texts.map(({ text }) => text).slice(0, 3));
  world.kept["hive-seen"] = several("s1", [{ ...asking, repo: "api" }, { ...stuck, repo: "web" }]);
  assert.deepEqual(heads(), [["LAB-12", "api", "The card export"], ["LAB-12", "web", "The card sort"]]);
  assert.equal(says()[0], "LAB-12", "nothing is said over the cards");
  world.kept["hive-seen"] = several("s1", []);
  assert.deepEqual(says(), ["Nothing needs you."]);

  world.kept["hive-seen"] = { repo: "/code/api", repos: null, cards: [{ ...asking, repo: null }, { ...stuck, repo: null }], watch: null };
  assert.deepEqual(heads().map((words) => words.slice(0, 2)), [["LAB-12", "The card export"], ["LAB-12", "The card sort"]], "with one repo there is no Tag");
});

/** What the panel reads in the repo at `repo`, in the Herdr space s1. */
const inRepo = (repo: string, cards: object[]) => ({ repo, repos: null, noRepo: null, space: "s1", cards, watch: null });
const ASKING = card("export", "Asking", "q1", "yes", "Header?");
const STUCK = { ...card("sort", "Stuck", "", "", ""), asks: null, text: "build failed", resume: { key: "r1", command: ["node", "cli.ts", "resume"] } };
/** Each row is where you are, what the panel reads there, and what it reads in another place, which has no word of the answer. */
const PLACES: [where: string, here: (cards: object[]) => object, elsewhere: object][] = [
  ["in a space with several repos", (cards) => several("s1", cards), several("s2", [])],
  ["in one repo", (cards) => inRepo("/code/api", cards), inRepo("/code/web", [])],
];
/** Each row is what you do, the card, the clicks that do it, the key it goes by, whether the look just before finds the card gone, or else the look a while after finds it as it was or fails, and what the Dashboard then says. */
const UNSENT: [what: string, card: object, clicks: string[], key: string, found: "gone" | "as it was" | "fails", says: string][] = [
  ["an answer to a card that is gone", ASKING, ["question-q1", "quick-q1"], "q1", "gone", "Your answer to The card export wasn't sent. The card is gone."],
  ["an answer that hive hasn't taken", ASKING, ["question-q1", "quick-q1"], "q1", "as it was", "Your answer to The card export wasn't sent. hive hasn't taken the answer. Its tab, hive: export, says why."],
  ["an answer that hive may have taken", ASKING, ["question-q1", "quick-q1"], "q1", "fails", "Your answer to The card export may not have arrived. Couldn't see whether hive took the answer: node ended with 1"],
  ["a resume of a card that is gone", STUCK, ["resume-/code/sort"], "r1", "gone", "Your resume of The card sort wasn't sent. The card is gone."],
  ["a resume that hive hasn't done", STUCK, ["resume-/code/sort"], "r1", "as it was", "Your resume of The card sort wasn't sent. hive hasn't resumed the card. Its tab, hive: sort, says why."],
  ["a resume that hive may have done", STUCK, ["resume-/code/sort"], "r1", "fails", "Your resume of The card sort may not have arrived. Couldn't see whether hive resumed the card: node ended with 1"],
];
for (const [where, here, elsewhere] of PLACES) {
  for (const [what, one, clicks, key, found, why] of UNSENT) {
    test(`${where}, the Dashboard says what became of ${what}, and only there`, async () => {
      const { draw, says, click, timers } = await dashboard([]);
      /** The command that the panel waits for ends. */
      const ends = async (code: number, cards: object[]) => {
        await new Promise(setImmediate); // For what goes on after the last one to start it.
        assert.equal(world.reads.length, 1, "one command is under way");
        world.reads.shift()({ code, stdout: JSON.stringify({ cards }), stderr: "" });
      };
      world.kept["hive-seen"] = here([one]);
      const { spawned } = clicks.map(click).at(-1)!;
      await ends(0, found === "gone" ? [] : [one]);
      if (found !== "gone") {
        await ends(1, []); // Which tabs are idle can't be told.
        await Promise.all(spawned);
        const cx = context();
        timers.at(-1)!.tick(cx);
        spawned.push(...cx.spawned);
        await ends(found === "fails" ? 1 : 0, [one]);
      }
      await Promise.all(spawned);
      world.kept["hive-seen"] = here([]);
      assert.ok(draw().ids.has(`unsent-${key}`));
      assert.ok(says().includes(why), says().join("\n"));
      world.kept["hive-seen"] = elsewhere;
      assert.ok(!draw().ids.has(`unsent-${key}`), "another place doesn't say it");
    });
  }
}

test("a question stays open while the Dashboard redraws and another repo shows, and the card's next question starts closed", async () => {
  const ASKING = card("export", "Asking", "q1", "yes", "Header?\n\nI recommend yes.");
  const { draw, click } = await dashboard([ASKING, card("sort", "Asking", "q2", "yes", "By date?\n\nI recommend yes.")]);
  const isOpen = (key: string) => draw().ids.has(`question-text-${key}`);
  click("question-q1");
  assert.deepEqual([isOpen("q1"), isOpen("q2")], [true, false]);
  assert.ok(isOpen("q1"), "after a redraw");
  const api = world.kept["hive-seen"];
  world.kept["hive-seen"] = { repo: "/code/web", cards: [card("other", "Asking", "w1", "yes", "Which one?")], watch: null };
  assert.ok(!draw().ids.has("question-q1"), "another repo's questions show");
  world.kept["hive-seen"] = api;
  assert.ok(isOpen("q1"), "after coming back");
  world.kept["hive-seen"] = { ...api, cards: [{ ...ASKING, asks: { ...ASKING.asks, key: "q3" } }, api.cards[1]] };
  assert.ok(!isOpen("q3"), "its next question starts closed");
  assert.ok(draw().ids.has("question-line-q3"));
});
