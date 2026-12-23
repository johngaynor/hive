// Starts hive: none
// The dialog of the layout hive-v3 that a click on an Asking or Approve? row opens,
// and how its answers go out through the tile Needs you, which outlasts it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read, world } from "../fake-herdr.ts";

const MINUTE = 60_000;
const BRIEF = "Export orders as CSV.\nIt needs to know about the header.";
const TEXT = "Should the file have a header line?\n\nI recommend yes.";
const FOLDER = "/code/export";

/** A card in /code/export, as cards.ts gives it, that asks the question with this key. */
const asking = (key = "q1", more: object = {}, asks: object = {}) => ({
  id: "LAB-12", title: "Export the orders", name: "export", folder: FOLDER, status: "Asking", text: "plan asks: Should it?", steps: ["plan", "build", "review", "pr"], at: 0,
  since: Date.now() - 8 * MINUTE, model: "", issue: null, cost: null, pid: null, link: null, resume: null, answer: null, stop: null,
  asks: { key, quick: "yes", text: TEXT, brief: null, command: ["node", "cli.ts", "answer"], ...asks }, ...more,
});
const approving = (more: object = {}, asks: object = {}) => asking("q1", { status: "Approve?", ...more }, { quick: "approve", ...asks });
/** The same card once it runs. */
const working = () => asking("q1", { status: "Working", text: "build", at: 1, asks: null });

/** What the panel last read, in the repo at `repo`. */
const tells = (cards: object[], repo = "/code/api") => (world.kept["hive-seen"] = { repo, cards, watch: null });

/** V3 with these cards, whose tile Needs you is drawn, and the dialog of the card in /code/export over it. */
async function v3(cards: object[], kept: object = {}) {
  newWorld({ props: { part: "ask", folder: FOLDER, overlay: "o1" }, kept });
  tells(cards);
  fakeHerdr();
  await import("../../herdr/mods/hive/agents.js"); // First, as main.js has it, since it and dashboard.js import each other.
  const { NeedsSection }: any = await import("../../herdr/mods/hive/needs.js");
  const { AskDialog }: any = await import("../../herdr/mods/hive/ask-dialog.js");
  const [ofTile, ofDialog] = [context(), context()];
  const tile = new NeedsSection(ofTile);
  let dialog = new AskDialog(ofDialog);
  ofTile.open = ofDialog.open = false;
  const spawned: Promise<unknown>[] = [];
  /** Has the view of `cx` do what it put off for `ms`, the last time that it did. */
  const tick = (cx: any, ms: number) => {
    const now = context();
    cx.timers.findLast((timer: { ms: number }) => timer.ms === ms).tick(now);
    now.open = false;
    spawned.push(...now.spawned);
    return now;
  };
  const inDialog = () => read(dialog.draw(THEME));
  return {
    inDialog,
    inTile: () => read(tile.draw(THEME)),
    says: () => inDialog().texts.map(({ text }) => text),
    has: (id: string) => inDialog().ids.has(id),
    box: () => dialog.box,
    /** A click on the element with this id, in the dialog. */
    click: (id: string) => {
      const cx = context();
      inDialog().ids.get(id).click({}, cx);
      cx.open = false;
      return cx;
    },
    /** The dialog is closed, and does nothing any more. */
    close: () => (dialog = null),
    makesBox: () => tick(ofDialog, 300),
    /** The tile starts what waits for it. */
    starts: () => tick(ofTile, 300),
    /** The 20 seconds are over. */
    checks: () => tick(ofTile, 20_000),
    timers: ofTile.timers,
    /** The one command that is under way ends, a look at the cards with these. */
    looks: async (cards: object[], code = 0) => {
      await new Promise(setImmediate);
      assert.equal(world.reads.length, 1, "one command is under way");
      world.reads.shift()({ code, stdout: JSON.stringify({ cards }), stderr: "" });
      await new Promise(setImmediate);
    },
    done: () => Promise.all(spawned),
  };
}
const tabs = () => world.runs.filter(([what]: [string]) => what === "tab.new").map(([, asked]: [string, object]) => asked);

/** Each row is a card, and what its dialog says after its title and steps, and the buttons that it has at its end. */
const DIALOGS: [what: string, card: any, asks: string, facts: string[], buttons: string[]][] = [
  ["a card that is Asking, with no brief", asking(), TEXT, ["On step", "plan, 1 of 4"], ["Yes", "No", "Send"]],
  ["a card that is Asking, with a brief, a model and an issue of Linear", asking("q1", { model: "fable", issue: "https://linear.app/acme/issue/LAB-12/export" }, { brief: BRIEF }), BRIEF, ["On step", "plan, 1 of 4", "Agent", "Fable · stopped until you answer"], ["Yes", "No", "Send", "Open in Linear"]],
  ["a card at a gate, with a brief and an issue of GitHub", approving({ id: "#12", at: 2, issue: "https://github.com/acme/api/issues/12" }, { brief: BRIEF }), BRIEF, ["On step", "review, 3 of 4"], ["Approve", "Send", "Open issue"]],
  ["a card at a gate, with no issue", approving({ id: null }), TEXT, ["On step", "plan, 1 of 4"], ["Approve", "Send"]],
];
for (const [what, card, asks, facts, buttons] of DIALOGS) {
  test(`the dialog of ${what} has the card, what it asks, how it stands and its buttons`, async () => {
    const { inDialog, click } = await v3([card]);
    const { texts, ids } = inDialog();
    const more = card.asks.brief === null ? [] : ["Show all"];
    assert.deepEqual(texts.map(({ text }) => text), [card.status, card.id ?? "export", "Export the orders", "×", "plan · build · review · pr", `${card.steps[card.at]} asked 8m ago`, asks, ...more, ...facts, ...buttons]);
    assert.equal(texts[0]!.color, "blocked");
    const light = ids.get("ask-light");
    assert.deepEqual([light.side, light.round, light.fill], [7, true, "blocked"]);
    assert.equal(ids.get("ask-title").tip, "Export the orders");
    assert.equal(ids.get("ask-steps").tip, `On ${card.steps[card.at]}, step ${card.at + 1} of 4`);
    assert.deepEqual(ids.get("ask-steps").kids.map(({ fill }: { fill: string }) => fill), card.steps.map((_: string, i: number) => (i < card.at ? "dim" : i === card.at ? "blocked" : "border")));
    assert.equal(ids.get("ask-question").scrollsY, true, "a long question scrolls");
    assert.ok(ids.has("ask-box"));
    if (card.issue !== null) assert.deepEqual(click("ask-issue").opened, [card.issue]);
    click("ask-close");
    assert.deepEqual(world.closed, ["o1"]);
  });
}

test("the dialog of a card with a brief shows all that it asks with Show all, and Show less goes back", async () => {
  const { says, click } = await v3([asking("q1", {}, { brief: BRIEF })]);
  const shows = () => [BRIEF, TEXT, "Show all", "Show less"].filter((text) => says().includes(text));
  assert.deepEqual(shows(), [BRIEF, "Show all"]);
  assert.ok(click("ask-all").notified > 0);
  assert.deepEqual(shows(), [TEXT, "Show less"]);
  click("ask-less");
  assert.deepEqual(shows(), [BRIEF, "Show all"]);
});

/** Each row is how you answer, the card, what is typed, what does it, and what the card is then answered. */
const ANSWERS: [how: string, card: any, typed: string, id: string | null, answer: string][] = [
  ["Yes", asking(), "", "ask-yes", "yes"],
  ["No", asking(), "", "ask-no", "no"],
  ["Approve", approving(), "", "ask-approve", "approve"],
  ["Send", asking(), "Name the columns", "ask-send", "Name the columns"],
  ["Enter in the box", approving(), "Name the columns", null, "Name the columns"],
];
for (const [how, card, typed, id, answer] of ANSWERS) {
  test(`${how} answers "${answer}" once, after a fresh look, in a background tab, and the dialog says that it is on its way`, async () => {
    const { inDialog, inTile, has, says, box, starts, looks, checks, done } = await v3([card]);
    box().set_value(typed);
    assert.ok(inTile().ids.has(`needs-card-${FOLDER}`));
    const button = id === null ? null : inDialog().ids.get(id);
    const press = () => (button === null ? box().handlers.submit({}, context()) : button.click({}, context()));
    press();
    assert.ok(says().includes(`Your answer is on its way: ${answer}`));
    for (const gone of ["ask-yes", "ask-no", "ask-approve", "ask-send", "ask-box"]) assert.ok(!has(gone), `${gone} is gone, so there is no second answer`);
    assert.ok(!inTile().ids.has(`needs-card-${FOLDER}`), "the row leaves the tile");
    press(); // The second of a double click, on what was drawn before.
    starts();
    starts();
    assert.deepEqual(world.asked, [["node", ["/home/herdr/mods/hive/cards.ts", FOLDER]]], "it looks first, once");
    assert.deepEqual(world.runs, []);
    await looks([card]);
    await looks([], 1); // Which tabs are idle can't be told.
    await done();
    assert.deepEqual(tabs(), [{ name: "hive: export", space: "s1", folder: FOLDER, argv: ["node", "cli.ts", "answer", answer], focus: false }]);
    checks();
    await looks([working()]);
    await done();
    tells([working()]);
    assert.ok(says().includes(`The card has your answer: ${answer}. It is Working.`));
    assert.ok(!has("ask-failure-q1") && !inTile().ids.has("needs-unsent-q1"));
    assert.equal(tabs().length, 1);
  });
}

test("Send and Enter do nothing while the box is empty or blank", async () => {
  const { inDialog, box, starts } = await v3([asking()]);
  for (const typed of ["", " \n"]) {
    box().set_value(typed);
    assert.ok(!("click" in inDialog().ids.get("ask-send")));
    box().handlers.submit({}, context());
  }
  starts();
  assert.deepEqual([world.asked, world.kept["hive-answers"]], [[], undefined]);
});

/** Each row is why an answer doesn't arrive, what the look just before finds, whether Herdr opens no tab, what the look 20 seconds later finds, or null when there is none, and what V3 says. */
const FAILURES: [what: string, before: object[], noTab: boolean, after: object[] | null, why: string][] = [
  ["the card is gone", [], false, null, "The card is gone."],
  ["the card asks something else", [asking("q2")], false, null, "The card asks something else now. Read that first."],
  ["Herdr opens no tab", [asking()], true, null, "Couldn't open a tab: no room"],
  ["hive hasn't taken it after 20 seconds", [asking()], false, [asking()], "hive hasn't taken the answer. Its tab, hive: export, says why."],
];
for (const closed of [false, true]) {
  for (const [what, before, noTab, after, why] of FAILURES) {
    test(`when ${what}, V3 says why in red ${closed ? "in the tile, though the dialog was closed right after sending" : "in the open dialog, where you can answer again"}`, async () => {
      const { inDialog, inTile, has, box, click, close, starts, looks, checks, done } = await v3([asking()]);
      if (noTab) world.answer = (asked: string) => {
        if (asked === "tab.new") throw new Error("no room");
      };
      box().set_value("Name the columns");
      click("ask-send");
      if (closed) close();
      starts();
      await looks(before);
      if (before.length > 0 && !why.includes("something else")) await looks([], 1);
      if (after !== null) {
        assert.ok(!inTile().ids.has("needs-unsent-q1"), "nothing is said before the 20 seconds are over");
        checks();
        await looks(after);
      }
      await done();
      const line = { text: `Your answer to Export the orders wasn't sent. ${why}`, color: "ansi1" };
      const typed = { text: "You answered: Name the columns", color: "muted" };
      const inIt = read(inTile().ids.get("needs-unsent-q1")).texts;
      assert.deepEqual(inIt.filter(({ text }) => text !== "×"), [line, typed]);
      assert.ok(inTile().ids.has(`needs-card-${FOLDER}`), "its row is back");
      if (!closed) {
        assert.deepEqual(read(inDialog().ids.get("ask-failure-q1")).texts, [line, typed]);
        assert.equal(box().value(), "Name the columns", "what you typed stays");
        click("ask-yes");
        assert.ok(!has("ask-failure-q1"), "a new answer clears it");
        return;
      }
      tells([], "/code/web");
      assert.ok(!inTile().ids.has("needs-unsent-q1"), "another repo doesn't say it");
      tells([]);
      inTile().ids.get("needs-unsent-clear-q1").click({}, context());
      assert.ok(!inTile().ids.has("needs-unsent-q1"));
    });
  }
}

/** Each row is how a card stops asking, what the panel then reads, and what the dialog says. */
const STOPS: [what: string, reads: () => void, says: string][] = [
  ["runs", () => tells([working()]), "The card is running already."],
  ["is stuck", () => tells([asking("q1", { status: "Stuck", text: "build failed", asks: null })]), "The card no longer waits for an answer. It is Stuck: build failed"],
  ["is gone", () => tells([]), "The card is gone."],
  ["is of another repo than the panel's", () => tells([], "/code/web"), "The panel has the cards of another place now, so this one can't be answered here."],
];
for (const [what, reads, note] of STOPS) {
  test(`when the card ${what} while the dialog is open, the dialog says so and takes no answer`, async () => {
    const { inDialog, says, has, box, starts } = await v3([asking()]);
    box().set_value("Name the columns");
    const { ids } = inDialog();
    reads();
    assert.ok(says().includes(note), says().join("\n"));
    assert.ok(says().includes("Export the orders") && says().includes(TEXT), "the card and what it asked are still there");
    for (const id of ["ask-yes", "ask-no", "ask-send", "ask-box"]) assert.ok(!has(id), `${id} is gone`);
    ids.get("ask-yes").click({}, context()); // What was drawn just before.
    box().handlers.submit({}, context());
    starts();
    assert.deepEqual(world.asked, []);
  });
}

test("the card's next question shows in the open dialog, on its brief and with a box of its own", async () => {
  const { inDialog, says, has, box, click, makesBox } =await v3([asking("q1", {}, { brief: "The first." })]);
  click("ask-all");
  box().set_value("Name the columns");
  tells([asking("q2", {}, { brief: "The second." })]);
  assert.ok(says().includes("The second.") && says().includes("Show all"));
  assert.ok(!("click" in inDialog().ids.get("ask-send")), "what was typed for the first isn't sent for the second");
  assert.equal(makesBox().notified, 1);
  assert.equal(box().value(), "");
  assert.equal(makesBox().notified, 0, "one box for each question");
  assert.ok(has("ask-yes"));
});

test("a tile that is made anew sends no answer that an earlier one left, lets its card be answered, and clears old failures", async () => {
  const left = { card: asking(), text: "yes", place: "/code/api", space: "s1" };
  const { inTile, starts } = await v3([asking()], { "hive-v3-to-send": [left], "hive-answers": { q1: "yes", q9: "no" }, "hive-v3-unsent": { q0: { title: "Old", folder: "/code/old", place: "/code/api", text: "yes", why: "The card is gone." } } });
  starts();
  assert.deepEqual([world.asked, world.kept["hive-answers"]], [[], { q9: "no" }]);
  assert.ok(inTile().ids.has(`needs-card-${FOLDER}`) && !inTile().ids.has("needs-unsent-q0"));
});
