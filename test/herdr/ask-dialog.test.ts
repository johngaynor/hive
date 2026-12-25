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
/** The same card once it is stuck. */
const stuck = () => asking("q1", { status: "Stuck", text: "build failed", asks: null, resume: { key: "r1", command: ["node", "cli.ts", "resume"] } });

const NO_RUN = "The run of this card can't be read.";
/** The same card when hive can't read its run or its factory, or, with its `steps`, what the watch saw of it, and when it is through its steps and its worktree is on no branch. Neither can be answered or resumed. */
const unreadable = (steps: string[] = []) => asking("q1", { status: "Stuck", text: NO_RUN, steps, asks: null });
const offBranch = () => asking("q1", { status: "Stuck", text: "its worktree is on no branch", at: 4, asks: null });

/** What the panel last read, in the repo at `repo` of hive's space s, for the Herdr space with the id `space`. `more` is what differs. */
const tells = (cards: object[], repo: string | null = "/code/api", space = "s1", more: object = {}) => (world.kept["hive-seen"] = { repo, labels: ["Space/s"], hiveSpace: "/Users/me/.hive/spaces/s", cards, watch: null, space, ...more });

/** What a look finds: these cards, or what a look that fails prints, or why hive read none. */
type Found = object[] | string | { noRepo: string | null };

/** V3 with these cards, whose tile Needs you is drawn, and the dialog of the card in /code/export over it. `first` is what differs in where the panel read them. */
async function v3(cards: object[], kept: object = {}, first: object = {}) {
  newWorld({ props: { part: "ask", folder: FOLDER, overlay: "o1" }, kept });
  tells(cards, undefined, undefined, first);
  fakeHerdr();
  const { NeedsSection }: any = await import("../../herdr/mods/hive/needs.js");
  const { AskDialog }: any = await import("../../herdr/mods/hive/ask-dialog.js");
  const [ofTile, ofDialog] = [context(), context()];
  let shown = { tile: new NeedsSection(ofTile), cx: ofTile };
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
  const looks = async (cards: object[], code = 0, stderr = "", none: object = { noRepo: null, noGitIn: null }) => {
    await new Promise(setImmediate);
    assert.equal(world.reads.length, 1, "one command is under way");
    world.reads.shift()({ code, stdout: JSON.stringify({ cards, ...none }), stderr });
    await new Promise(setImmediate);
  };
  const finds = (found: Found) => (typeof found === "string" ? looks([], 1, found) : "noRepo" in found ? looks([], 0, "", found) : looks(found));
  const checks = () => tick(shown.cx, 20_000);
  const putOff = () => shown.cx.timers.filter(({ ms }: { ms: number }) => ms === 20_000).length;
  return {
    inDialog,
    inTile: () => read(shown.tile.draw(THEME, false, Infinity)), // Before it has a width, so with no scene.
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
    /** The dialog of the card in this folder is opened in its place. */
    opens: (folder: string) => {
      world.props = { ...world.props, folder };
      dialog = new AskDialog(context());
    },
    /** Herdr restarts: the tile is made anew, and what the one before had under way never ends. */
    restarts: () => {
      world.reads = [];
      spawned.length = 0;
      const cx = context();
      shown = { tile: new NeedsSection(cx), cx };
      cx.open = false;
    },
    makesBox: () => tick(ofDialog, 300),
    /** The tile starts what waits for it. */
    starts: () => tick(shown.cx, 300),
    /** The 20 seconds are over. */
    checks,
    /** How many looks the tile has put off for 20 seconds, those that have begun since among them. */
    putOff,
    /** The one command that is under way ends, a look at the cards with these, or one that fails and prints `stderr`. `none` is why hive read none, if so. */
    looks,
    /** The same, with what the look finds. */
    finds,
    /** The looks after sending, 20 seconds apart, each of which finds one of these. `between` is run after each but the last. The next is put off only once one has ended, and none is after the last. */
    looksAfter: async (found: Found[], between = () => {}) => {
      const before = putOff();
      for (const [i, each] of found.entries()) {
        checks();
        await new Promise(setImmediate);
        assert.equal(putOff(), before + i, "no look is put off while one is under way");
        await finds(each);
        const isLast = i === found.length - 1;
        assert.equal(putOff(), before + i + (isLast ? 0 : 1), isLast ? "there is no look after the last" : "the next is 20 seconds after the end of this one");
        if (!isLast) between();
      }
    },
    done: () => Promise.all(spawned),
  };
}
/** What all 6 looks after sending find, when each finds the same. */
const six = (found: Found): Found[] => Array(6).fill(found);
const tabs = () => world.runs.filter(([what]: [string]) => what === "tab.new").map(([, asked]: [string, object]) => asked);

/** Each row is a card, and what its dialog says after its title and steps, and the buttons that it has at its end. */
const DIALOGS: [what: string, card: any, asks: string, facts: string[], buttons: string[]][] = [
  ["a card that is Asking, with no brief", asking(), TEXT, ["On step", "plan, 1 of 4"], ["Yes", "No", "Send"]],
  ["a card that is Asking, with a brief, a model and an issue of Linear", asking("q1", { model: "fable", issue: "https://linear.app/acme/issue/LAB-12/export" }, { brief: BRIEF }), BRIEF, ["On step", "plan, 1 of 4", "Agent", "Fable · stopped until you answer"], ["Yes", "No", "Send", "Open in Linear"]],
  ["a card at a gate, with a brief and an issue of GitHub", approving({ id: "#12", at: 2, issue: "https://github.com/acme/api/issues/12" }, { brief: BRIEF }), BRIEF, ["On step", "review, 3 of 4"], ["Approve", "Send", "Open issue"]],
  ["a card at a gate, with no issue", approving({ id: null }), TEXT, ["On step", "plan, 1 of 4"], ["Approve", "Send"]],
  ["a card whose issue is no web page", asking("q1", { issue: "file:///Applications/Calculator.app" }), TEXT, ["On step", "plan, 1 of 4"], ["Yes", "No", "Send"]],
];
for (const [what, card, asks, facts, buttons] of DIALOGS) {
  test(`the dialog of ${what} has the card, what it asks, how it stands and its buttons`, async () => {
    const { inDialog, click, box } = await v3([card]);
    box().set_value("Name the columns"); // So that Send can be pressed too.
    const { texts, ids } = inDialog();
    const more = card.asks.brief === null ? [] : ["Show all"];
    assert.deepEqual(texts.map(({ text }) => text), [card.status, card.id ?? "export", "Export the orders", "×", "plan · build · review · pr", `${card.steps[card.at]} asked 8m ago`, asks, ...more, ...facts, ...buttons]);
    assert.equal(texts[0]!.color, "blocked");
    assert.equal(ids.get("ask-close").color, "muted");
    const light = ids.get("ask-light");
    assert.deepEqual([light.side, light.round, light.fill], [7, true, "blocked"]);
    assert.equal(ids.get("ask-title").tip, "Export the orders");
    assert.equal(ids.get("ask-steps").tip, `On ${card.steps[card.at]}, step ${card.at + 1} of 4`);
    assert.deepEqual(ids.get("ask-steps").kids.map(({ fill }: { fill: string }) => fill), card.steps.map((_: string, i: number) => (i < card.at ? "dim" : i === card.at ? "blocked" : "border")));
    assert.equal(ids.get("ask-question").scrollsY, true, "a long question scrolls");
    const lines = ids.get("ask-facts");
    assert.equal(lines.kids.length, facts.length / 2);
    assert.ok(lines.stacked === "down" && !("apart" in lines), "the lines of the facts are under each other with no gap, as in the design");
    const { edge, alpha } = ids.get("ask-question-edge");
    assert.deepEqual([edge, alpha], ["blocked", 0.33], "its edge is the status's colour, thinned to a third");
    for (const label of buttons) {
      const button = [...ids.values()].find(({ kids }) => kids.length === 1 && kids[0] === label);
      assert.equal(button.medium, true, `${label} has the weight of a button`);
      assert.equal(button.hovered?.({ bg: (fill: string) => fill }), "hover", `${label} lightens under the pointer`);
    }
    const inBox = ids.get("ask-box").kids;
    assert.equal(inBox.length, 1, "there is a box to type in");
    const typing = context();
    box().handlers.change({}, typing);
    assert.equal(typing.notified, 1, "Send lights up as you type");
    if (ids.has("ask-issue")) assert.deepEqual(click("ask-issue").opened, [card.issue]);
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
    assert.deepEqual(read(inDialog().ids.get("ask-sent")).texts, [{ text: `Your answer is on its way: ${answer}`, color: "muted" }]);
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

const BROKEN = "file:///x\nError: no git\n";
/** What cards.ts gives when hive runs no git in the card's worktree, since its .git leads elsewhere, or is gone, as it is while hive clears the worktree away. */
const REPLACED = { noRepo: `hive runs no git in the worktree ${FOLDER}, since its .git leads to "/x", and should lead to /y.`, noGitIn: { folder: FOLDER, gone: false } };
const GONE = { noRepo: `hive runs no git in the worktree ${FOLDER}, since its .git leads to no git folder, and should lead to /y.`, noGitIn: { folder: FOLDER, gone: true } };
/** What it gives when hive can't open the folder that has all of its spaces. */
const NO_SPACES = { noRepo: "hive can't read your spaces, so it can't tell: EACCES", noGitIn: null };
/** What it gives when the card's worktree is there, but git can't open it. One that is wholly gone gives the same with no `closed`. */
const UNOPENED = { noRepo: null, noGitIn: null, closed: [FOLDER] };
/** Each row is why an answer doesn't arrive, what the look just before finds, whether Herdr opens no tab, what each of the 6 looks after that finds, or null when there is none, and what V3 says. */
const FAILURES: [what: string, before: Found, noTab: boolean, after: Found[] | null, why: string][] = [
  ["the card is gone", [], false, null, "The card is gone."],
  ["the card asks something else", [asking("q2")], false, null, "The card asks something else now. Read that first."],
  ["the card can't be read", BROKEN, false, null, "Couldn't read the card: Error: no git"],
  ["the .git of the card's worktree leads elsewhere", REPLACED, false, null, `Couldn't read the card: ${REPLACED.noRepo}`],
  ["the .git of the card's worktree is gone before it is sent", GONE, false, null, `Couldn't read the card: ${GONE.noRepo}`],
  ["the .git of the card's worktree leads elsewhere at all 6 looks", [asking()], false, six(REPLACED), `Couldn't see whether hive took the answer: ${REPLACED.noRepo}`],
  ["hive can't read its spaces at all 6 looks", [asking()], false, six(NO_SPACES), `Couldn't see whether hive took the answer: ${NO_SPACES.noRepo}`],
  ["Herdr opens no tab", [asking()], true, null, "Couldn't open a tab: no room"],
  ["hive hasn't taken it after 6 looks", [asking()], false, six([asking()]), "hive hasn't taken the answer. Its tab, hive: export, says why."],
  ["the card can't be read at all 6 looks", [asking()], false, six(BROKEN), "Couldn't see whether hive took the answer: Error: no git"],
  ["the card's run can't be read at all 6 looks", [asking()], false, six([unreadable()]), `Couldn't see whether hive took the answer: ${NO_RUN}`],
  ["the card's worktree can't be opened at all 6 looks", [asking()], false, six(UNOPENED), "Couldn't see whether hive took the answer: hive can't open the card's worktree."],
  ["hive hasn't taken it at the sixth look, and the card couldn't be read before", [asking()], false, [...six(BROKEN).slice(1), [asking()]], "hive hasn't taken the answer. Its tab, hive: export, says why."],
  ["the card can't be read at the sixth look, and hive hadn't taken it before", [asking()], false, [...six([asking()]).slice(1), BROKEN], "Couldn't see whether hive took the answer: Error: no git"],
];
for (const closed of [false, true]) {
  for (const [what, before, noTab, after, why] of FAILURES) {
    test(`when ${what}, V3 says why in red ${closed ? "in the tile, though the dialog was closed right after sending" : "in the open dialog, where you can answer again"}`, async () => {
      const { inDialog, inTile, has, box, click, close, starts, looks, finds, looksAfter, done } = await v3([asking()]);
      if (noTab) world.answer = (asked: string) => {
        if (asked === "tab.new") throw new Error("no room");
      };
      box().set_value("Name the columns");
      const { ids: old } = inDialog();
      click("ask-send");
      if (closed) close();
      starts();
      await finds(before);
      if (noTab || after !== null) await looks([], 1); // Which tabs are idle can't be told.
      const isOnItsWay = () => {
        const { ids } = inTile();
        assert.ok(!ids.has("needs-unsent-q1"), "nothing is said before the sixth look");
        assert.ok(!ids.has(`needs-card-${FOLDER}`), "the row stays out of the tile");
        if (closed) return;
        assert.ok(has("ask-sent") && !has("ask-failure-q1"));
        for (const gone of ["ask-yes", "ask-no", "ask-send", "ask-box"]) assert.ok(!has(gone), `${gone} is still gone`);
        old.get("ask-no").click({}, context()); // What was drawn before the answer.
        assert.deepEqual(world.kept["hive-v3-to-send"], [], "no second answer is sent");
      };
      if (after !== null) {
        isOnItsWay();
        await looksAfter(after, isOnItsWay);
      }
      await done();
      const became = why.startsWith("Couldn't see whether") ? "may not have arrived" : "wasn't sent"; // It was sent when only the last look after that can't tell.
      const line = { text: `Your answer to Export the orders ${became}. ${why}`, color: "ansi1" };
      const typed = { text: "You answered: Name the columns", color: "muted" };
      const inIt = read(inTile().ids.get("needs-unsent-q1")).texts;
      assert.deepEqual(inIt, [line, typed, { text: "×", color: "muted" }]);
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

/** Each row is when a look shows that hive has taken an answer, and what each look up to that one finds. */
const TAKEN: [when: string, after: Found[]][] = [
  ["at the second look", [[asking()], [working()]]],
  ["at the sixth look", [...six([asking()]).slice(1), [working()]]],
  ["at the second look, after one that couldn't read the card", [BROKEN, [working()]]],
  ["at the second look, after one that couldn't read the card's run", [[unreadable()], [working()]]],
  ["at the second look, which finds the card's worktree gone, after one that couldn't open it", [UNOPENED, []]],
];
for (const [when, after] of TAKEN) {
  test(`when hive has taken an answer ${when}, V3 looks no more and says nothing`, async () => {
    const { inTile, has, click, starts, looks, looksAfter, done } = await v3([asking()]);
    const saysNothing = () => assert.ok(!has("ask-failure-q1") && !inTile().ids.has("needs-unsent-q1"));
    click("ask-yes");
    starts();
    await looks([asking()]);
    await looks([], 1); // Which tabs are idle can't be told.
    await looksAfter(after, saysNothing);
    await done();
    saysNothing();
    assert.deepEqual(world.kept["hive-answers-under-way"], {}, "a tile made anew doesn't look either");
    assert.equal(tabs().length, 1);
  });
}

test("when hive takes the worktree of a card away after an answer, V3 doesn't say that it wasn't sent, though the look 20 seconds later says why it read no cards", async () => {
  const { inTile, has, click, starts, looks, checks, done } = await v3([asking()]);
  click("ask-yes");
  starts();
  await looks([asking()]);
  await looks([], 1); // Which tabs are idle can't be told.
  checks();
  await looks([], 0, "", GONE);
  await done();
  assert.equal(tabs().length, 1);
  assert.ok(!has("ask-failure-q1") && !inTile().ids.has("needs-unsent-q1"));
});

test("two cards answered at once are both sent, and each dialog has only the failures of its own card, which a new answer to that one clears", async () => {
  const cards = [asking(), asking("q2", { name: "sort", title: "Sort the orders", folder: "/code/sort" })];
  const { inDialog, inTile, click, opens, starts, done } = await v3(cards);
  click("ask-yes");
  opens("/code/sort");
  click("ask-no");
  starts();
  assert.deepEqual(world.asked.map(([, [, folder]]: [string, string[]]) => folder), [FOLDER, "/code/sort"]);
  for (const ends of world.reads.splice(0)) ends({ code: 0, stdout: JSON.stringify({ cards: [] }), stderr: "" });
  await done();
  const failed = (ids: Map<string, unknown>, start: string) => [...ids.keys()].filter((id) => new RegExp(`^${start}-q\\d$`).test(id));
  assert.deepEqual(failed(inTile().ids, "needs-unsent"), ["needs-unsent-q1", "needs-unsent-q2"]);
  assert.deepEqual(failed(inDialog().ids, "ask-failure"), ["ask-failure-q2"]);
  const kept = world.kept["hive-v3-unsent"];
  world.kept["hive-v3-unsent"] = { ...kept, q0: kept.q2 }; // That of the question before.
  assert.deepEqual(failed(inDialog().ids, "ask-failure"), ["ask-failure-q2", "ask-failure-q0"]);
  click("ask-yes");
  assert.deepEqual(failed(inTile().ids, "needs-unsent"), ["needs-unsent-q1"]);
});

for (const when of ["right after", "just before, while the cards of the first still show"]) {
  test(`an answer goes to the space and the repo that its card was read in, though you go to another ${when}`, async () => {
    const { inTile, click, starts, looks, looksAfter, done } = await v3([asking()]);
    const goes = () => (world.spaces = ["s1", "s2"].map((id) => ({ id, name: id, active: id === "s2", tabs: [] })));
    if (when !== "right after") goes();
    click("ask-yes");
    goes();
    tells([], "/code/web", "s2");
    starts();
    await looks([asking()]);
    await looks([], 1);
    await done();
    assert.deepEqual(tabs().map(({ space }: { space: string }) => space), ["s1"]);
    await looksAfter(six([asking()]));
    await done();
    assert.ok(!inTile().ids.has("needs-unsent-q1"));
    tells([asking()]);
    assert.ok(inTile().ids.has("needs-unsent-q1"));
  });
}

/** What differs in the folder of a space with several repos, and when git can't open web, or hive can't use the space. */
const SEVERAL = { repo: null, repos: ["api", "web"].map((name) => ({ name, folder: `/code/${name}` })), noRepo: "The space /s has more than one repo." };
const UNREAD = { unread: [{ name: "web", why: "fatal: not yours" }] };
const NO_LINK = "The space s can't be used, since hive can't follow its link web.";

/** Each row is why V3 says that an answer didn't arrive, what the look just before it was sent finds, given the card, and whether Herdr opens no tab, and whether it was sent. */
const WHYS: [why: string, before: (card: any) => object[], noTab: boolean, wasSent: boolean][] = [
  ["hive hadn't taken it after 6 looks", (card) => [card], false, true],
  ["the card asked something else", (card) => [{ ...card, asks: asking("q2").asks }], false, false],
  ["Herdr opened no tab", (card) => [card], true, false],
];
/** Each row is what the panel reads of the card once V3 says so, those cards and what differs in where it read them, whether that shows that hive has taken an answer that was sent, and what differs in where the card was read first, when it isn't one repo. */
const READ_AFTER: [what: string, cards: object[], then: object, taken: boolean, first?: object][] = [
  ["it runs", [working()], {}, true],
  ["it asks something else", [asking("q2")], {}, true],
  ["it is stuck", [stuck()], {}, true],
  ["it is through its steps, and its worktree is on no branch", [offBranch()], {}, true],
  ["it runs, in the one repo of its space that git still opens", [working()], { repo: "/code/web" }, true, SEVERAL],
  ["its run can't be read", [unreadable()], {}, false],
  ["what the watch saw of it can't be read", [unreadable(asking().steps)], {}, false],
  ["it is gone", [], {}, true],
  ["it is gone from a space, another repo of which can't be read", [], { ...SEVERAL, unread: [{ name: "api", why: "fatal: not yours" }] }, true, SEVERAL],
  ["it still asks the same", [asking()], {}, false],
  ["the read failed", [], { problem: "node ended with 1" }, false],
  ["the read failed, and it has how the card stood before", [working()], { problem: "node ended with 1" }, false],
  ["its repo can't be read", [], { ...SEVERAL, ...UNREAD }, false, SEVERAL],
  ["its worktree can't be opened", [], { closed: [FOLDER] }, false],
  ["the panel is in another repo", [], { repo: "/code/web" }, false],
  ["the panel is in another space, with a repo of the same name", [], { ...SEVERAL, space: "s2" }, false, SEVERAL],
];
for (const [why, before, noTab, wasSent] of WHYS) {
  for (const [what, cards, then, taken, first] of READ_AFTER) {
    const goes = wasSent && taken;
    test(`when V3 says that an answer didn't arrive, since ${why}, and the panel then reads of the card that ${what}, that ${goes ? "goes away" : "stays"} in the tile and in the dialog`, async () => {
      const card = asking("q1", first && { repo: "web" });
      const { inTile, has, click, starts, looks, looksAfter, done } = await v3([card], {}, first);
      if (noTab) world.answer = (asked: string) => {
        if (asked === "tab.new") throw new Error("no room");
      };
      const says = () => [inTile().ids.has("needs-unsent-q1"), has("ask-failure-q1")];
      click("ask-yes");
      starts();
      await looks(before(card));
      if (noTab || wasSent) await looks([], 1); // Which tabs are idle can't be told.
      if (wasSent) await looksAfter(six([card]));
      await done();
      starts();
      assert.deepEqual(says(), [true, true], "the panel's last read is from before the answer");
      tells(cards, undefined, undefined, then);
      starts();
      if (goes) assert.deepEqual(says(), [false, false]);
      tells([card], undefined, undefined, first); // Where the tile says it again, if it is still there.
      starts();
      assert.deepEqual(says(), [!goes, !goes]);
    });
  }
}
/** Each row is how a card stops asking, what the panel then reads, what the dialog says, and what differs in where the panel read it first, when it isn't one repo. */
const STOPS: [what: string, reads: () => void, says: string, first?: typeof SEVERAL][] = [
  ["can't be read, as its repo can't", () => tells([], null, "s1", { ...SEVERAL, ...UNREAD }), "Couldn't read the cards of web: fatal: not yours", SEVERAL],
  ["is in a space that can't be used now", () => tells([], null, "s1", { labels: [], noRepo: NO_LINK }), NO_LINK],
  ["is of another repo than the panel's, whose next look fails", () => tells([], "/code/web", "s1", { problem: "node ended with 1" }), "The panel has the cards of another place now, so this one can't be answered here."],
  ["runs, and is of the one repo that git still opens", () => tells([working()], "/code/web", "s1", { unread: [{ name: "api", why: "fatal: not yours" }] }), "The card is running already.", SEVERAL],
  ["runs", () => tells([working()]), "The card is running already."],
  ["is stuck", () => tells([stuck()]), "The card no longer waits for an answer. It is Stuck: build failed"],
  ["is gone", () => tells([]), "The card is gone."],
  ["is of another repo than the panel's", () => tells([], "/code/web"), "The panel has the cards of another place now, so this one can't be answered here."],
];
for (const [what, reads, note, first] of STOPS) {
  test(`when the card ${what} while the dialog is open, the dialog says so and takes no answer`, async () => {
    const { inDialog, says, has, box, starts } = await v3([asking("q1", { model: "fable", ...(first && { repo: "web" }) })], {}, first);
    box().set_value("Name the columns");
    const { ids } = inDialog();
    const old = () => says().filter((text) => /asked .* ago|until you answer/.test(text));
    assert.equal(old().length, 2);
    reads();
    assert.ok(says().includes(note), says().join("\n"));
    const line = inDialog().ids.get("ask-note");
    assert.deepEqual([line.scrollsY, line.mostHigh], [true, 90], "a long one scrolls, so that the buttons stay in sight");
    assert.deepEqual(old(), [], "how it stood while it asked is gone");
    assert.equal(inDialog().ids.get("ask-question-edge").edge, "border");
    assert.ok(says().includes("Export the orders") && says().includes(TEXT), "the card and what it asked are still there");
    for (const id of ["ask-yes", "ask-no", "ask-send", "ask-box"]) assert.ok(!has(id), `${id} is gone`);
    ids.get("ask-yes").click({}, context()); // What was drawn just before.
    box().handlers.submit({}, context());
    starts();
    assert.deepEqual(world.asked, []);
  });
}

const ONLY_WEB = { repo: "/code/web", unread: [{ name: "api", why: "fatal: not yours" }] };
/** What differs in another Herdr space, in the folder of hive's space t, one of whose repos can't be read, and which never has the card's. */
const NOT_IN_T = { ...SEVERAL, space: "s2", labels: ["Space/t"], hiveSpace: "/Users/me/.hive/spaces/t", repos: ["docs", "more"].map((name) => ({ name, folder: `/code/${name}` })), unread: [{ name: "docs", why: "fatal: not yours" }] };
/** Each row is where a card was read since its dialog opened, where the panel was first, with the name of the card's repo there, which is null as of one repo and undefined where the card isn't there, where it is read later, what the panel then reads without the card, and what the dialog says. Each place is what differs. The rows of stuck-dialog.test.ts have all that the two dialogs tell apart. */
const AFTER: [what: string, first: object, name: string | null | undefined, later: object, then: object, says: string][] = [
  ["as of the only repo that git opened, and goes", SEVERAL, "web", ONLY_WEB, ONLY_WEB, "The card is gone."],
  ["as of the only repo that git opened, and the next look fails", SEVERAL, "web", ONLY_WEB, { ...ONLY_WEB, problem: "node ended with 1" }, "Couldn't read the cards: node ended with 1"],
  ["in another Herdr space, and is gone back in the first", {}, null, { space: "s2" }, {}, "The card is gone."],
  ["for the first time, and the panel is back in the folder of hive's space that the dialog opened in, where the card never was", NOT_IN_T, undefined, {}, NOT_IN_T, "The panel has the cards of another place now, so this one can't be answered here."],
];
for (const [what, first, name, later, then, note] of AFTER) {
  test(`when a card was read since its dialog opened ${what}, the dialog says so`, async () => {
    const { says } = await v3(name === undefined ? [] : [asking("q1", { repo: name })], {}, first);
    says(); // Drawn once, before anything changes.
    tells([working()], undefined, undefined, later);
    assert.ok(says().some((text) => text === "The card is running already." || text === "Working"));
    tells([], undefined, undefined, then);
    assert.ok(says().includes(note), says().join("\n"));
  });
}

/** Each row is what became of a card just before its dialog opened, what differs in what the panel had read, what the dialog says, and what differs in a look after that, if there is one before it says so. */
const BEFORE: [what: string, first: object, says: string, then?: object][] = [
  ["went", {}, "The card is gone."],
  ["may be in a repo that git can't open", UNREAD, "Couldn't read the cards of web: fatal: not yours"],
  ["may be in either of two repos that git can't open", { unread: ["docs", "web"].map((name) => ({ name, why: "fatal: not yours" })) }, "Couldn't read the cards of docs: fatal: not yours\nCouldn't read the cards of web: fatal: not yours"],
  ["is in a worktree that hive ran no git in any more", { repo: null, labels: [], hiveSpace: null, ...REPLACED }, REPLACED.noRepo],
  ["went from a repo, with a terminal in another space's folder, which then can't be used,", { hiveSpace: NOT_IN_T.hiveSpace }, "The panel has the cards of another place now, so this one can't be answered here.", { repo: null, labels: [], hiveSpace: NOT_IN_T.hiveSpace, noRepo: NO_LINK }],
];
for (const [what, first, note, then] of BEFORE) {
  test(`the dialog of a card that ${what} before it could read it says so`, async () => {
    const { says } = await v3([], {}, first);
    if (then !== undefined) {
      says(); // Drawn once, before anything changes.
      tells([], undefined, undefined, then);
    }
    assert.deepEqual(says(), ["×", note]);
  });
}

test("the card's next question shows in the open dialog, on its brief and with a box of its own, and what was drawn for the one before doesn't answer it", async () => {
  const { inDialog, says, has, box, click, makesBox, starts } = await v3([asking("q1", {}, { brief: "The first." })]);
  click("ask-all");
  box().set_value("Name the columns");
  const [first, ofFirst] = [inDialog().ids, box()];
  tells([asking("q2", {}, { brief: "The second." })]);
  first.get("ask-yes").click({}, context());
  ofFirst.handlers.submit({}, context());
  starts();
  assert.deepEqual([world.asked, world.kept["hive-answers"]], [[], undefined]);
  assert.ok(says().includes("The second.") && says().includes("Show all"));
  assert.ok(!("click" in inDialog().ids.get("ask-send")), "what was typed for the first isn't sent for the second");
  assert.equal(makesBox().notified, 1);
  assert.equal(box().value(), "");
  assert.equal(makesBox().notified, 0, "one box for each question");
  assert.ok(has("ask-yes"));
});

/** Has the answers that wait for the tile be as the version of the panel before dialogs could resume a card left them, with no word of what part of the card they are for. */
const asBefore = () => (world.kept["hive-v3-to-send"] = world.kept["hive-v3-to-send"].map(({ of: _, ...answer }: { of: string }) => answer));

for (const older of [false, true]) {
  test(`a tile that is made anew sends no answer that an earlier one${older ? ", of an older panel," : ""} left, lets its card be answered, and clears old failures`, async () => {
    const { inTile, click, starts, restarts, putOff } = await v3([asking()], { "hive-answers": { q9: "no" } });
    click("ask-yes");
    if (older) asBefore();
    world.kept["hive-v3-unsent"] = { q0: { title: "Old", folder: "/code/old", place: "/code/api", text: "yes", why: "The card is gone." } };
    restarts();
    starts();
    assert.deepEqual([world.asked, world.kept["hive-answers"], putOff()], [[], { q9: "no" }, 0]);
    assert.ok(inTile().ids.has(`needs-card-${FOLDER}`) && !inTile().ids.has("needs-unsent-q0"));
  });
}

test("the tile sends an answer that an open dialog of an older panel took", async () => {
  const { click, starts, looks, done } = await v3([asking()]);
  click("ask-yes");
  asBefore();
  starts();
  await looks([asking()]);
  await looks([], 1); // Which tabs are idle can't be told.
  await done();
  assert.deepEqual(tabs().map(({ argv }: { argv: string[] }) => argv), [["node", "cli.ts", "answer", "yes"]]);
});

type V3 = Awaited<ReturnType<typeof v3>>;
/** Each row is when the tile was made anew, and what was done before that. */
const LEFT: [what: string, sends: (v: V3) => Promise<void>][] = [
  ["the look before an answer", async ({ click, starts }) => {
    click("ask-yes");
    starts();
  }],
  ["the 20 seconds after an answer", async ({ click, starts, looks }) => {
    click("ask-yes");
    starts();
    await looks([asking()]);
    await looks([], 1);
  }],
  ["the 20 seconds after the second look", async ({ click, starts, looks, checks }) => {
    click("ask-yes");
    starts();
    await looks([asking()]);
    await looks([], 1);
    for (let look = 1; look <= 2; look++) {
      checks();
      await looks([asking()]);
    }
  }],
];
const UNSENT = ["Your answer to Export the orders wasn't sent. hive hasn't taken the answer. Its tab, hive: export, says why.", "You answered: yes", "×"];
for (const [what, sends] of LEFT) {
  for (const took of [false, true]) {
    test(`a tile that is made anew during ${what} starts again with the first of 6 looks, 20 seconds later, and ${took ? "says nothing when hive took it" : "says so when hive hasn't taken it, and the card's row is back"}`, async () => {
      const card: any = asking();
      const v = await v3([card]);
      await sends(v);
      v.restarts();
      assert.ok(!v.inTile().ids.has(`needs-card-${FOLDER}`), "it is still on its way");
      assert.equal(v.putOff(), 1);
      await v.looksAfter(took ? [[working()]] : six([card]), () => assert.ok(!v.inTile().ids.has("needs-unsent-q1"), "nothing is said before the sixth look"));
      await v.done();
      const { key } = card.asks;
      const { ids } = v.inTile();
      assert.deepEqual(ids.has(`needs-unsent-${key}`) ? read(ids.get(`needs-unsent-${key}`)).texts.map(({ text }) => text) : [], took ? [] : UNSENT);
      if (!took) assert.ok(ids.has(`needs-card-${FOLDER}`));
      v.restarts();
      assert.equal(v.putOff(), 0, "and it is looked at no more");
    });
  }
}