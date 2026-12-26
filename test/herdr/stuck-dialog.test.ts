// Starts hive: none
// The dialog of the layout hive-v3 that a click on a Stuck row opens, and how its
// resumes, and what it says to do differently, go out through the tile Needs you,
// which outlasts it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read, world } from "../fake-herdr.ts";

const MINUTE = 60_000;
const FOLDER = "/code/sort";
const LINEAR = "https://linear.app/acme/issue/LAB-131/sort";
const SAID = "There is no orders table.\n\n- The migration isn't on main.";

const resumes = (key = "r1", step: string | null = "build") => ({ key, step, command: ["node", "cli.ts", "resume"] });
const tells = (key = "r1") => ({ key, command: ["node", "cli.ts", "answer"] });
const takes = (key = "r1") => ({ key, command: ["node", "cli.ts", "take"] });
/** What a card has that can't be got going. */
const NEITHER = { resume: null, answer: null, take: null };
/** What a card has whose step would start a new session. */
const NO_SESSION = { take: null, noTake: "review would start a new session, so there is none to open" };
/** A stuck card in /code/sort, as cards.ts gives it, which can be resumed and told what to do differently, and whose step can be taken over. */
const stuck = (more: object = {}) => ({
  id: "LAB-131", title: "Sort the orders", name: "sort", folder: FOLDER, status: "Stuck", text: "build failed: There is no orders table.", steps: ["plan", "build", "review", "pr"], at: 1,
  since: Date.now() - 41 * MINUTE, model: "", issue: null, cost: null, pid: null, asks: null, link: null, resume: resumes(), answer: tells(), take: takes(), noTake: null, stop: null, said: null, clear: null, ...more,
});
/** The same card, stuck once more after it ran. */
const again = () => stuck({ text: "build failed: No disk.", resume: resumes("r2"), answer: tells("r2"), take: takes("r2") });
/** The same card once it runs. */
const working = () => stuck({ status: "Working", text: "build", ...NEITHER });

const NO_RUN = "The run of this card can't be read.";
/** The same card when hive can't read its run or its factory, or, with its `steps`, what the watch saw of it, and when it is through its steps and its worktree is on no branch. Neither can be answered or resumed. */
const unreadable = (steps: string[] = []) => stuck({ text: NO_RUN, steps, at: 0, ...NEITHER });
const offBranch = () => stuck({ text: "its worktree is on no branch", at: 4, ...NEITHER });

/** The folder of hive's space with this name. */
const spaceAt = (name: string) => `/Users/me/.hive/spaces/${name}`;
/** What the panel last read, in the repo at /code/api of hive's space s, for the Herdr space s1. `more` is what differs. */
const reads = (cards: object[], more: { labels?: string[]; repo?: string | null; space?: string } = {}) => {
  const { labels = ["Space/s"], repo = "/code/api" } = more;
  world.kept["hive-seen"] = { repo, label: labels.length === 1 ? labels[0] : null, labels, allLabels: repo !== null, hiveSpace: spaceAt("s"), cards, watch: null, space: "s1", ...more };
};
/** What differs with no repo to read. */
const NONE = { repo: null, labels: [] };
/** What differs in the folder of a space with several repos. */
const SEVERAL = { repo: null, repos: ["api", "web"].map((name) => ({ name, folder: `/code/${name}` })), noRepo: "The space /s has more than one repo." };
const CLOSED = "fatal: detected dubious ownership in repository";
/** Why hive can't use a space with a link that can't be followed, whose cards it then doesn't read. */
const NO_LINK = "The space s can't be used, since hive can't follow its link web.";
/** What cards.ts gives when hive can't open the folder that has all of its spaces. */
const NO_SPACES = { noRepo: "hive can't read your spaces, so it can't tell: EACCES", noGitIn: null };
/** What cards.ts gives when hive runs no git in the worktree in `folder`, since its .git leads elsewhere, or is gone, as it is while hive clears the worktree away. */
const replaced = (folder = FOLDER) => ({ noRepo: `hive runs no git in the worktree ${folder}, since its .git leads to "/x", and should lead to /y.`, noGitIn: { folder, gone: false } });
const GONE = { noRepo: `hive runs no git in the worktree ${FOLDER}, since its .git leads to no git folder, and should lead to /y.`, noGitIn: { folder: FOLDER, gone: true } };
/** What cards.ts gives when the card's worktree is there, but git can't open it. One that is wholly gone gives the same with no `closed`. */
const UNOPENED = { noRepo: null, noGitIn: null, closed: [FOLDER] };
/** What cards.ts gives when hive runs no git in the main folder `folder`, since the repo's own git folder has a commondir. */
const noGitInMain = (folder: string) => ({ noRepo: `hive runs no git in ${folder}, since the git folder of its repo, ${folder}/.git, has a commondir.`, noGitIn: { folder, gone: false, main: true } });

/** What a look finds: these cards, or what a look that fails prints, or why hive read none. */
type Found = object[] | string | { noRepo: string | null };

/** V3 with these cards, whose tile Needs you is drawn, and the dialog of the card in /code/sort over it. `more` is as `reads` takes it. */
async function v3(cards: object[], more: object = {}) {
  newWorld({ props: { part: "stuck", folder: FOLDER, overlay: "o1" } });
  reads(cards, more);
  fakeHerdr();
  const { NeedsSection }: any = await import("../../herdr/mods/hive/needs.js");
  const { StuckDialog }: any = await import("../../herdr/mods/hive/stuck-dialog.js");
  const [ofTile, ofDialog] = [context(), context()];
  let shown = { tile: new NeedsSection(ofTile), cx: ofTile };
  let dialog = new StuckDialog(ofDialog);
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
  const inTile = () => read(shown.tile.draw(THEME));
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
    inTile,
    says: () => inDialog().texts.map(({ text }) => text),
    has: (id: string) => inDialog().ids.has(id),
    hasRow: () => inTile().ids.has(`needs-card-${FOLDER}`),
    box: () => dialog.box,
    click: (id: string) => {
      const cx = context();
      inDialog().ids.get(id).click({}, cx);
      cx.open = false; // The dialog may be closed from here on, so nothing can count on it.
      return cx;
    },
    /** Herdr restarts: the tile is made anew. */
    restarts: () => {
      const cx = context();
      shown = { tile: new NeedsSection(cx), cx };
      cx.open = false;
    },
    /** The dialog is closed, and opened again from the card's row. */
    reopens: () => void (dialog = new StuckDialog(context())),
    makesBox: () => tick(ofDialog, 300),
    /** Another half minute that the card is stuck. */
    ages: () => tick(ofDialog, 30_000),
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

const STEPS = "plan · build · review · pr";
const WHY = "build failed: There is no orders table.";
const CUT_OFF = "its start was cut off, and it has no run. Clear it away to start the card again";
const CLEAR = ['cd "/code/api"', 'git worktree remove --force --force "/code/sort"', "git branch -D card/sort"];
/** What a card has whose step the human had from 14:02 to 14:14, by this computer's clock, and when hive didn't see the end of that. */
const HAD = { had: { step: "build", from: new Date(2026, 11, 26, 14, 2).getTime(), to: new Date(2026, 11, 26, 14, 14).getTime() } };
const NO_END = { had: { ...HAD.had, to: null } };
/** Each row is a stuck card, what its dialog says after its status, name and title and the ×, and the buttons at its end, and whether it has the box. */
const DIALOGS: [what: string, card: any, says: string[], buttons: string[], box: boolean][] = [
  [
    "of which hive knows everything",
    stuck({ model: "sonnet", cost: 0.4, issue: LINEAR, said: { step: "build", text: SAID, session: "s" } }),
    [STEPS, "Stuck for 41m", WHY, "How build ended:", SAID, "On step", "build, 2 of 4", "Agent", "Sonnet", "Cost", "$0.40 so far, at API prices", "Worktree", "sort"],
    ["Run build again", "Take over", "Send", "Linear"],
    true,
  ],
  ["whose reason has all that its step said", stuck({ said: { step: "build", text: "There is no orders table.", session: null } }), [STEPS, "Stuck for 41m", WHY, "On step", "build, 2 of 4", "Worktree", "sort"], ["Run build again", "Take over", "Send"], true],
  ["with an issue of GitHub, stopped before review, which would start a new session", stuck({ id: "#12", at: 2, resume: resumes("r1", "review"), ...NO_SESSION, issue: "https://github.com/acme/api/issues/12" }), [STEPS, "Stuck for 41m", WHY, "On step", "review, 3 of 4", "Worktree", "sort", "Take over", NO_SESSION.noTake], ["Run review again", "Take over", "Send", "Open issue"], true],
  ["whose issue is no web page", stuck({ issue: "file:///Applications/Calculator.app" }), [STEPS, "Stuck for 41m", WHY, "On step", "build, 2 of 4", "Worktree", "sort"], ["Run build again", "Take over", "Send"], true],
  ["whose step the human had, until their session ended", stuck({ cost: 0.4, ...HAD }), [STEPS, "Stuck for 41m", WHY, "On step", "build, 2 of 4", "You had it", "build, from 14:02 to 14:14", "Cost", "$0.40 so far, at API prices", "Worktree", "sort"], ["Hand back", "Take over", "Send"], true],
  ["whose step the human had, in a session whose end hive didn't see", stuck(NO_END), [STEPS, "Stuck for 41m", WHY, "On step", "build, 2 of 4", "You had it", "build, from 14:02 on", "Worktree", "sort"], ["Hand back", "Take over", "Send"], true],
  ["whose breakdown isn't finished", stuck({ at: 0, resume: resumes("r1", null), take: null }), [STEPS, "Stuck for 41m", WHY, "On step", "plan, 1 of 4", "Worktree", "sort"], ["Resume", "Send"], true],
  ["that was broken down", stuck({ at: 0, resume: resumes("r1", null), answer: null, take: null }), [STEPS, "Stuck for 41m", WHY, "On step", "plan, 1 of 4", "Worktree", "sort"], ["Resume"], false],
  ["that an older panel read, with no step", stuck({ resume: { key: "r1", command: [] }, take: undefined, noTake: undefined }), [STEPS, "Stuck for 41m", WHY, "On step", "build, 2 of 4", "Worktree", "sort"], ["Resume", "Send"], true],
  ["whose run can't be read", stuck({ id: null, steps: [], at: 0, text: "It is broken.", ...NEITHER }), ["Stuck for 41m", "It is broken.", "Worktree", "sort"], [], false],
  ["that is past its steps", stuck({ at: 4, text: "its worktree is on no branch", ...NEITHER }), [STEPS, "Stuck for 41m", "its worktree is on no branch", "Worktree", "sort"], [], false],
  ["whose start was cut off", stuck({ id: null, steps: [], at: 0, text: CUT_OFF, clear: CLEAR, ...NEITHER }), ["Stuck for 41m", CUT_OFF, `\`\`\`sh\n${CLEAR.join("\n")}\n\`\`\``, "Worktree", "sort"], [], false],
];
for (const [what, card, says, buttons, withBox] of DIALOGS) {
  test(`the dialog of a stuck card ${what} has the card, why it is stuck, what hive knows of it, and what gets it going`, async () => {
    const { inDialog, click, box, ages } = await v3([card]);
    box()?.set_value("Sort by date"); // So that Send can be pressed too.
    const { texts, ids } = inDialog();
    assert.deepEqual(texts.map(({ text }) => text), ["Stuck", card.id ?? "sort", "Sort the orders", "×", ...says, ...buttons]);
    assert.equal(texts[0]!.color, "ansi1");
    const light = ids.get("stuck-light");
    assert.deepEqual([light.side, light.round, light.fill], [7, true, "ansi1"]);
    assert.equal(texts.find(({ text }) => text === card.text)!.color, "ansi1", "why is in red");
    if (card.steps.length > 0) {
      assert.equal(ids.get("stuck-steps").tip, card.at < 4 ? `On ${card.steps[card.at]}, step ${card.at + 1} of 4` : "Past all 4 steps");
      assert.deepEqual(ids.get("stuck-steps").kids.map(({ fill }: { fill: string }) => fill), card.steps.map((_: string, i: number) => (i < card.at ? "dim" : i === card.at ? "ansi1" : "border")));
    }
    assert.equal(ids.get("stuck-worktree").tip, FOLDER);
    const [takeOver, noTake] = [ids.get("stuck-take"), ids.get("stuck-no-take")];
    assert.deepEqual([takeOver && ["click" in takeOver, "alpha" in takeOver], noTake?.tip], card.take ? [[true, false], undefined] : card.noTake ? [[false, true], card.noTake] : [undefined, undefined], "Take over is lit, or dimmed with why, or not there");
    const facts = ids.get("stuck-facts");
    assert.ok(facts.kids.length > 0 && facts.kids.every(({ high }: { high: number }) => high === 19));
    assert.ok(facts.stacked === "down" && !("apart" in facts), "the lines of the facts are under each other with no gap, as in the design");
    assert.deepEqual([ids.get("stuck-why").scrollsY, ids.get("stuck-why").mostHigh], [true, 90], "a long reason scrolls, so that the buttons stay in sight");
    if (ids.has("stuck-more")) assert.equal(ids.get("stuck-more").scrollsY, true, "and so does what else is long");
    for (const id of ["stuck-said", "stuck-clear"]) if (ids.has(id)) assert.equal(ids.get(id).selects, true, `${id} can be copied`);
    assert.equal(ages().notified, 1, "how long it has been stuck goes on");
    assert.equal(ids.has("stuck-box"), withBox);
    if (withBox) {
      const typing = context();
      box().handlers.change({}, typing);
      assert.equal(typing.notified, 1, "Send lights up as you type");
    }
    if (ids.has("stuck-issue")) assert.deepEqual(click("stuck-issue").opened, [card.issue]);
    if (card.resume?.step === null) assert.match(ids.get("stuck-resume").tip, /breaking it down/);
    if (card.had) assert.equal(ids.get("stuck-resume").tip, "Have build run once more on what you did, as hive resume does");
    click("stuck-close");
    assert.deepEqual(world.closed, ["o1"]);
  });
}

/** Each row is how you get the card going, what is typed, what does it, the command's end, what the dialog then says, and what differs in the card, if anything. */
const WAYS: [how: string, typed: string, id: string | null, argv: string[], says: string, more?: object][] = [
  ["Run build again", "", "stuck-resume", ["resume"], "hive resume is on its way"],
  ["Hand back", "", "stuck-resume", ["resume"], "hive resume is on its way", HAD],
  ["Run build again, with something typed,", "Sort by date", "stuck-resume", ["resume"], "hive resume is on its way"],
  ["Send", "Sort by date", "stuck-send", ["answer", "Sort by date"], "Your answer is on its way: Sort by date"],
  ["Enter in the box", "Sort by date", null, ["answer", "Sort by date"], "Your answer is on its way: Sort by date"],
];
for (const [how, typed, id, argv, line, more] of WAYS) {
  test(`${how} runs hive ${argv[0]} once, after a fresh look, in a background tab, and the dialog says that it is on its way`, async () => {
    const { inDialog, says, has, hasRow, box, starts, looks, checks, done } = await v3([stuck(more)]);
    if (id === "stuck-resume") assert.ok(how.startsWith(read(inDialog().ids.get(id)).texts[0]!.text), "it is the button with that name");
    box().set_value(typed);
    assert.ok(hasRow());
    const { ids } = inDialog();
    const enter = () => box().handlers.submit({}, context());
    if (id === null) enter();
    else ids.get(id).click({}, context());
    assert.deepEqual(read(inDialog().ids.get("stuck-sent")).texts, [{ text: line, color: "muted" }]);
    for (const gone of ["stuck-resume", "stuck-take", "stuck-send", "stuck-box"]) assert.ok(!has(gone), `${gone} is gone`);
    assert.equal(says().includes("You had it"), more === HAD, "the facts on the card stay");
    assert.ok(!hasRow(), "the row leaves the tile");
    // Clicks on what was drawn before, on any way.
    ids.get("stuck-resume").click({}, context());
    ids.get("stuck-take").click({}, context());
    ids.get("stuck-send").click?.({}, context());
    enter();
    starts();
    starts();
    assert.deepEqual(world.asked, [["node", ["/home/herdr/mods/hive/cards.ts", FOLDER]]], "it looks first, once");
    assert.deepEqual(world.runs, []);
    await looks([stuck(more)]);
    await looks([], 1); // Which tabs are idle can't be told.
    await done();
    assert.deepEqual(tabs(), [{ name: "hive: sort", space: "s1", folder: FOLDER, argv: ["node", "cli.ts", ...argv], focus: false }]);
    reads([working()]);
    checks();
    await looks([working()]);
    await done();
    assert.ok(says().includes("The card is no longer stuck. It is Working: build"), says().join("\n"));
    assert.ok(!has("stuck-failure-r1"));
    assert.equal(tabs().length, 1);
    assert.deepEqual(world.kept["hive-answers"], {}, "so that it can be resumed when it is stuck again");
  });
}

test("the samples that Herdr's check draws have a stuck card whose step the human had, until their session ended and with no end that hive saw", async () => {
  newWorld();
  fakeHerdr();
  const { samples }: any = await import("../../herdr/mods/hive/stuck-dialog.js");
  const all: string[][] = samples(THEME).map((sample: any) => read(sample).texts.map(({ text }) => text));
  const had = all.filter((texts) => texts.includes("You had it")).map((texts) => [texts[texts.indexOf("You had it") + 1]!.replace(/\d\d:\d\d/g, "<time>"), texts.includes("Hand back")]);
  assert.deepEqual(had, [["build, from <time> to <time>", true], ["build, from <time> on", true]]);
});

const TAKES_OVER = ["tab.new", { name: "hive take: sort", space: "s1", folder: FOLDER, argv: ["node", "cli.ts", "take"], focus: true }];
const SHOWS_TERMINAL = ["layout.select", { stack: "v3-views", child: "v3-terminal" }];
/** What the click on Take over started goes on, until it waits for something else than Herdr's answers so far. */
const goesOn = () => new Promise(setImmediate);

test("a click on Take over opens a tab in front that runs hive take in the card's folder, in the Herdr space that the card was read in, and then shows the view Terminal and closes the dialog, once for two clicks while the tab is being opened", async () => {
  const { inDialog, has, click } = await v3([stuck()]);
  world.spaces = ["s1", "s2"].map((id) => ({ id, name: id, active: id === "s2", tabs: [] }));
  let opened = () => {};
  let closedByThen: unknown[] | null = null;
  world.answer = (what: string) => {
    if (what === "layout.select") closedByThen = [...world.closed];
    return what === "tab.new" ? new Promise<void>((resolve) => (opened = resolve)) : undefined;
  };
  const before = inDialog().ids.get("stuck-take");
  const lit = () => "click" in inDialog().ids.get("stuck-take");
  assert.ok(lit());
  click("stuck-take");
  assert.ok(!lit(), "it is dimmed while the tab is being opened");
  before.click({}, context()); // It can come before the button is drawn as dimmed.
  await goesOn();
  const opens = [["space.select", { id: "s1" }], TAKES_OVER];
  assert.deepEqual([world.runs, world.closed], [opens, []], "the view and the dialog wait for the tab");
  assert.ok(has("stuck-resume") && !has("stuck-no-take"));
  world.props = null; // The dialog may be closed by now, and the code that waits is then no part of it.
  opened();
  await goesOn();
  assert.deepEqual([world.runs, closedByThen, world.closed], [[...opens, SHOWS_TERMINAL], [], ["o1"]]);
  assert.ok(lit() && !has("stuck-take-failure"));
});

/** Each row is what Herdr can't do, whether the card has a tab of Take over there, in which something runs, what Herdr is asked for that it refuses, and what the dialog says. */
const NOT_TAKEN: [what: string, isThere: boolean, refuses: unknown[], says: string][] = [
  ["open the tab of Take over", false, TAKES_OVER, "Couldn't open a tab: no room"],
  ["go to the tab of Take over that is there", true, ["tab.select", { id: "t1" }], "Couldn't go to its tab: no room"],
];
for (const [what, isThere, refuses, says] of NOT_TAKEN) {
  test(`when Herdr can't ${what}, the dialog stays and says why in red, also once it is opened again, until Take over is pressed again or the card is stuck anew`, async () => {
    const { inDialog, has, click, looks, reopens } = await v3([stuck()]);
    if (isThere) Object.assign(world, { tabs: [{ id: "t1", name: "hive take: sort", active: false }], panes: [{ tab: "t1", terminal: "t1", cwd: FOLDER }], terminals: [{ address: "t1", foreground: { pid: 100 } }] });
    const presses = async () => {
      click("stuck-take");
      if (isThere) await looks([], 1); // Which tabs are idle can't be told, so something may run in it.
      await goesOn();
    };
    const saysWhy = () => {
      const { ids } = inDialog();
      const failure = ids.get("stuck-take-failure");
      assert.deepEqual(read(failure).texts, [{ text: says, color: "ansi1" }]);
      assert.deepEqual([failure.scrollsY, failure.mostHigh], [true, 90], "a long one scrolls, so that the buttons stay in sight");
      assert.ok("click" in ids.get("stuck-take"), "it can be pressed again");
    };
    world.answer = (asked: string) => {
      if (asked === refuses[0]) throw new Error("no room");
    };
    await presses();
    assert.deepEqual([world.runs, world.closed], [[refuses], []], "it asks for no other view");
    saysWhy();
    reopens();
    saysWhy();
    reads([stuck({ since: Date.now() + MINUTE })]);
    assert.ok(has("stuck-take") && !has("stuck-take-failure"), "it ran since, and is stuck anew");
    reads([stuck()]);
    let does = () => {};
    world.answer = (asked: string) => (asked === refuses[0] ? new Promise<void>((resolve) => (does = resolve)) : undefined);
    await presses();
    assert.deepEqual([world.runs, world.closed], [[refuses, refuses], []], "Herdr is still at it");
    assert.ok(!has("stuck-take-failure") && !("click" in inDialog().ids.get("stuck-take")), "the press before this one says nothing any more");
    does();
    await goesOn();
    assert.deepEqual([world.runs, world.closed], [[refuses, refuses, SHOWS_TERMINAL], ["o1"]]);
    assert.ok(!has("stuck-take-failure"));
  });
}

test("a press of Take over that never came to an end, as when Herdr restarted, keeps the button dimmed for 30 seconds at most", async () => {
  const { inDialog } = await v3([stuck()]);
  const lit = () => "click" in inDialog().ids.get("stuck-take");
  world.kept["hive-v3-takes"] = { [FOLDER]: { at: Date.now() } };
  assert.ok(!lit());
  world.kept["hive-v3-takes"] = { [FOLDER]: { at: Date.now() - 31_000 } };
  assert.ok(lit());
});

test("the dialog of a stuck card whose step has no session to open says nothing of that once a resume is on its way", async () => {
  const { has, click } = await v3([stuck({ at: 2, resume: resumes("r1", "review"), ...NO_SESSION })]);
  assert.ok(has("stuck-take") && has("stuck-no-take"));
  click("stuck-resume");
  assert.ok(!has("stuck-take") && !has("stuck-no-take") && has("stuck-sent"));
});

test("Send and Enter in the dialog of a stuck card do nothing while the box is blank", async () => {
  const { inDialog, box, starts } = await v3([stuck()]);
  for (const typed of ["", " \n"]) {
    box().set_value(typed);
    assert.ok(!("click" in inDialog().ids.get("stuck-send")));
    box().handlers.submit({}, context());
  }
  starts();
  assert.deepEqual([world.asked, world.kept["hive-answers"]], [[], undefined]);
});

const BROKEN = "file:///x\nError: no git\n";
/** Each row is why a card isn't got going, what the look just before finds, whether Herdr opens no tab, what each of the 6 looks after that finds, or null when there is none, and what V3 says of a resume and of an answer. */
const FAILURES: [what: string, before: Found, noTab: boolean, after: Found[] | null, resume: string, answer: string][] = [
  ["the card is gone", [], false, null, "The card is gone.", "The card is gone."],
  ["the card is stuck anew", [again()], false, null, "The card has run since, and is stuck again. Read how it stands first.", "The card has run since, and is stuck again. Read how it stands first."],
  ["the card can't be read", BROKEN, false, null, "Couldn't read the card: Error: no git", "Couldn't read the card: Error: no git"],
  ["the .git of the card's worktree leads elsewhere", replaced(), false, null, `Couldn't read the card: ${replaced().noRepo}`, `Couldn't read the card: ${replaced().noRepo}`],
  ["the .git of the card's worktree is gone before it is sent", GONE, false, null, `Couldn't read the card: ${GONE.noRepo}`, `Couldn't read the card: ${GONE.noRepo}`],
  ["Herdr opens no tab", [stuck()], true, null, "Couldn't open a tab: no room", "Couldn't open a tab: no room"],
  ["the .git of the card's worktree leads elsewhere at all 6 looks", [stuck()], false, six(replaced()), `Couldn't see whether hive resumed the card: ${replaced().noRepo}`, `Couldn't see whether hive took the answer: ${replaced().noRepo}`],
  ["hive can't read its spaces at all 6 looks", [stuck()], false, six(NO_SPACES), `Couldn't see whether hive resumed the card: ${NO_SPACES.noRepo}`, `Couldn't see whether hive took the answer: ${NO_SPACES.noRepo}`],
  ["hive hasn't taken it after 6 looks", [stuck()], false, six([stuck()]), "hive hasn't resumed the card. Its tab, hive: sort, says why.", "hive hasn't taken the answer. Its tab, hive: sort, says why."],
  ["the card's run can't be read at all 6 looks", [stuck()], false, six([unreadable()]), `Couldn't see whether hive resumed the card: ${NO_RUN}`, `Couldn't see whether hive took the answer: ${NO_RUN}`],
  ["the card's worktree can't be opened at all 6 looks", [stuck()], false, six(UNOPENED), "Couldn't see whether hive resumed the card: hive can't open the card's worktree.", "Couldn't see whether hive took the answer: hive can't open the card's worktree."],
  ["hive hasn't taken it at the sixth look, and the card couldn't be read before", [stuck()], false, [...six(BROKEN).slice(1), [stuck()]], "hive hasn't resumed the card. Its tab, hive: sort, says why.", "hive hasn't taken the answer. Its tab, hive: sort, says why."],
  ["the card can't be read at the sixth look, and hive hadn't taken it before", [stuck()], false, [...six([stuck()]).slice(1), BROKEN], "Couldn't see whether hive resumed the card: Error: no git", "Couldn't see whether hive took the answer: Error: no git"],
];
for (const [what, before, noTab, after, ...whys] of FAILURES) {
  for (const [i, id] of ["stuck-resume", "stuck-send"].entries()) {
    test(`when ${what}, V3 says why ${i === 0 ? "a resume" : "what to do differently"} has to be sent again, in the tile and in the dialog, where you can try again`, async () => {
      const { inDialog, inTile, has, hasRow, box, click, starts, looks, finds, looksAfter, done } = await v3([stuck()]);
      if (noTab) world.answer = (asked: string) => {
        if (asked === "tab.new") throw new Error("no room");
      };
      box().set_value("Sort by date");
      const { ids: old } = inDialog();
      click(id);
      starts();
      await finds(before);
      if (noTab || after !== null) await looks([], 1); // Which tabs are idle can't be told.
      const isOnItsWay = () => {
        assert.ok(!inTile().ids.has("needs-unsent-r1") && !has("stuck-failure-r1"), "nothing is said before the sixth look");
        assert.ok(!hasRow(), "the row stays out of the tile");
        assert.ok(has("stuck-sent"));
        for (const gone of ["stuck-resume", "stuck-send", "stuck-box"]) assert.ok(!has(gone), `${gone} is still gone`);
        for (const way of ["stuck-resume", "stuck-send"]) old.get(way).click({}, context()); // What was drawn before.
        assert.deepEqual(world.kept["hive-v3-to-send"], [], "nothing more is sent");
      };
      if (after !== null) {
        isOnItsWay();
        await looksAfter(after, isOnItsWay);
      }
      await done();
      const became = whys[0]!.startsWith("Couldn't see whether") ? "may not have arrived" : "wasn't sent"; // It was sent when only the last look after that can't tell.
      const said = i === 0
        ? [{ text: `Your resume of Sort the orders ${became}. ${whys[0]}`, color: "ansi1" }]
        : [{ text: `Your answer to Sort the orders ${became}. ${whys[1]}`, color: "ansi1" }, { text: "You answered: Sort by date", color: "muted" }];
      assert.deepEqual(read(inTile().ids.get("needs-unsent-r1")).texts, [...said, { text: "×", color: "muted" }]);
      assert.ok(hasRow(), "its row is back");
      const failure = inDialog().ids.get("stuck-failure-r1");
      assert.deepEqual(read(failure).texts, said);
      assert.deepEqual([failure.scrollsY, failure.mostHigh], [true, 90], "a long one scrolls, so that the buttons stay in sight");
      assert.equal(box().value(), "Sort by date", "what you typed stays");
      click("stuck-resume");
      assert.ok(!has("stuck-failure-r1") && has("stuck-sent"), "a new try clears it");
    });
  }
}

/** Each row is when a look shows that hive has gone on with a stuck card, and what each look up to that one finds. */
const TAKEN: [when: string, after: Found[]][] = [
  ["at the second look", [[stuck()], [working()]]],
  ["at the sixth look", [...six([stuck()]).slice(1), [working()]]],
  ["at the second look, after one that couldn't read the card", [BROKEN, [working()]]],
  ["at the second look, after one that couldn't read the card's run", [[unreadable()], [working()]]],
  ["at the second look, which finds the card's worktree gone, after one that couldn't open it", [UNOPENED, []]],
];
for (const [when, after] of TAKEN) {
  for (const id of ["stuck-resume", "stuck-send"]) {
    test(`when hive has taken what a click on ${id} sent ${when}, V3 looks no more and says nothing, and the card can be got going when it is stuck again`, async () => {
      const { inTile, has, hasRow, box, click, starts, looks, looksAfter, done } = await v3([stuck()]);
      const saysNothing = () => assert.ok(!has("stuck-failure-r1") && !inTile().ids.has("needs-unsent-r1"));
      box().set_value("Sort by date");
      click(id);
      starts();
      await looks([stuck()]);
      await looks([], 1); // Which tabs are idle can't be told.
      await looksAfter(after, saysNothing);
      await done();
      saysNothing();
      assert.deepEqual([world.kept["hive-answers"], world.kept["hive-answers-under-way"]], [{}, {}]);
      assert.equal(tabs().length, 1);
      reads([again()]);
      assert.ok(hasRow() && has("stuck-resume"));
    });
  }
}

/** Each row is why V3 says that what was sent to a stuck card didn't arrive, what the look just before it was sent finds, given the card, whether Herdr opens no tab, and whether it was sent. */
const WHYS: [why: string, before: (card: any) => object[], noTab: boolean, wasSent: boolean][] = [
  ["hive hadn't taken it after 6 looks", (card) => [card], false, true],
  ["the card was stuck anew", (card) => [{ ...card, resume: resumes("r2"), answer: tells("r2") }], false, false],
  ["Herdr opened no tab", (card) => [card], true, false],
];
/** Each row is what the panel reads of the card once V3 says so, those cards and what differs in where it read them, whether that shows that hive has taken what was sent, and what differs in where the card was read first, when it isn't one repo. */
const READ_AFTER: [what: string, cards: object[], then: object, taken: boolean, first?: object][] = [
  ["it runs", [working()], {}, true],
  ["it is stuck anew", [again()], {}, true],
  ["it asks something", [stuck({ status: "Asking", text: "build asks: Which?", ...NEITHER, asks: { key: "q1", quick: "yes", text: "Which?", brief: null, command: [] } })], {}, true],
  ["it is through its steps, and its worktree is on no branch", [offBranch()], {}, true],
  ["it runs, in the one repo of its space that git still opens", [working()], { repo: "/code/web" }, true, SEVERAL],
  ["its run can't be read", [unreadable()], {}, false],
  ["what the watch saw of it can't be read", [unreadable(stuck().steps)], {}, false],
  ["it is gone", [], {}, true],
  ["it is gone from a space, another repo of which can't be read", [], { ...SEVERAL, unread: [{ name: "api", why: CLOSED }] }, true, SEVERAL],
  ["it is still stuck the same", [stuck()], {}, false],
  ["the read failed", [], { problem: "node ended with 1" }, false],
  ["the read failed, and it has how the card stood before", [working()], { problem: "node ended with 1" }, false],
  ["its repo can't be read", [], { ...SEVERAL, unread: [{ name: "web", why: CLOSED }] }, false, SEVERAL],
  ["its worktree can't be opened", [], { closed: [FOLDER] }, false],
  ["the panel is in another repo", [], { repo: "/code/web" }, false],
  ["the panel is in another space, with a repo of the same name", [], { ...SEVERAL, space: "s2" }, false, SEVERAL],
];
for (const [why, before, noTab, wasSent] of WHYS) {
  for (const [what, cards, then, taken, first] of READ_AFTER) {
    for (const id of ["stuck-resume", "stuck-send"]) {
      const goes = wasSent && taken;
      test(`when V3 says that what a click on ${id} sent didn't arrive, since ${why}, and the panel then reads of the card that ${what}, that ${goes ? "goes away" : "stays"} in the tile and in the dialog`, async () => {
        const card = stuck(first && { repo: "web" });
        const { inTile, has, box, click, starts, looks, looksAfter, done } = await v3([card], first);
        if (noTab) world.answer = (asked: string) => {
          if (asked === "tab.new") throw new Error("no room");
        };
        const says = () => [inTile().ids.has("needs-unsent-r1"), has("stuck-failure-r1")];
        box().set_value("Sort by date");
        click(id);
        starts();
        await looks(before(card));
        if (noTab || wasSent) await looks([], 1); // Which tabs are idle can't be told.
        if (wasSent) await looksAfter(six([card]));
        await done();
        starts();
        assert.deepEqual(says(), [true, true], "the panel's last read is from before the click");
        reads(cards, then);
        starts();
        if (goes) assert.deepEqual(says(), [false, false]);
        reads([card], first); // Where the tile says it again, if it is still there.
        starts();
        assert.deepEqual(says(), [!goes, !goes]);
      });
    }
  }
}

for (const id of ["stuck-resume", "stuck-send"]) {
  test(`when hive takes the worktree of a card away after a click on ${id}, V3 doesn't say that it wasn't sent, though the look 20 seconds later says why it read no cards`, async () => {
    const { inTile, has, box, click, starts, looks, checks, done } = await v3([stuck()]);
    box().set_value("Sort by date");
    click(id);
    starts();
    await looks([stuck()]);
    await looks([], 1); // Which tabs are idle can't be told.
    checks();
    await looks([], 0, "", GONE);
    await done();
    assert.equal(tabs().length, 1);
    assert.ok(!has("stuck-failure-r1") && !inTile().ids.has("needs-unsent-r1"));
    assert.deepEqual(world.kept["hive-answers"], {});
  });
}

const ELSEWHERE = "The panel has the cards of another place now, so this one can't be got going here.";
/** Each row is what becomes of a card that was stuck, what differs in where the panel read it, as `reads` takes it, the cards that it reads after that, what differs then, and what the dialog says. */
const STOPS: [what: string, first: object, cards: object[], then: object, says: string][] = [
  ["runs", {}, [working()], {}, "The card is no longer stuck. It is Working: build"],
  ["is gone", {}, [], {}, "The card is gone."],
  ["is of another repo than the panel's", {}, [], { repo: "/code/web" }, ELSEWHERE],
  ["is of another repo than the panel's, whose next look fails", {}, [], { repo: "/code/web", problem: "node ended with 1" }, ELSEWHERE],
  ["is of another Herdr space than the panel's, whose folder can't be used", {}, [], { ...NONE, noRepo: NO_LINK, space: "s2" }, ELSEWHERE],
  ["is of another space of hive's than the panel's, which can't be used", {}, [], { ...NONE, noRepo: NO_LINK, hiveSpace: spaceAt("t") }, ELSEWHERE],
  ["is of another space of hive's than the panel's, with a repo of the same name that can't be read", SEVERAL, [], { ...NONE, noRepo: "none", hiveSpace: spaceAt("t"), unread: [{ name: "web", why: CLOSED }] }, ELSEWHERE],
  ["is gone from the panel, whose next look fails", {}, [], { problem: "node ended with 1" }, "Couldn't read the cards: node ended with 1"],
  ["is gone from the panel of several repos, whose next look fails", SEVERAL, [], { repo: null, problem: "node ended with 1" }, "Couldn't read the cards: node ended with 1"],
  ["is of a space that can't be used now", {}, [], { ...NONE, noRepo: NO_LINK }, NO_LINK],
  ["is of a space that can't be used now, with a slash after its folder", {}, [], { ...NONE, noRepo: NO_LINK, hiveSpace: `${spaceAt("s")}/` }, NO_LINK],
  ["is of a space that can't be used now, and was read from a terminal in its repo, with one in another space", { hiveSpace: spaceAt("t") }, [], { ...NONE, noRepo: NO_LINK }, NO_LINK],
  ["is of a repo in several spaces, and was read from a terminal there, with one of the spaces' folder deciding now, which can't be used", { labels: ["Space/s", "Space/u"], hiveSpace: null }, [], { ...NONE, noRepo: NO_LINK }, NO_LINK],
  ["is of a space with several repos that can't be used now", SEVERAL, [], { ...NONE, noRepo: NO_LINK }, NO_LINK],
  ["is of the one repo of a space, which git can't open now", {}, [], { ...NONE, noRepo: "The space /s has no repo.", unread: [{ name: "api", why: CLOSED }] }, `Couldn't read the cards of api: ${CLOSED}\nThe space /s has no repo.`],
  ["is of the one repo of a space, beside one that git can't open, and is gone", { unread: [{ name: "web", why: CLOSED }] }, [], { unread: [{ name: "web", why: CLOSED }] }, "The card is gone."],
  ["is of the one repo of a space, which has another now, and can't be read", {}, [], { ...SEVERAL, unread: [{ name: "api", why: CLOSED }] }, `Couldn't read the cards of api: ${CLOSED}`],
  ["is of a repo that is no longer in the space", SEVERAL, [], { ...SEVERAL, repos: ["api", "docs"].map((name) => ({ name, folder: `/code/${name}` })) }, ELSEWHERE],
  ["is of the one repo of a space, which has another now that can't be read, and is gone", {}, [], { ...SEVERAL, unread: [{ name: "web", why: CLOSED }] }, "The card is gone."],
  ["is of one of two repos, neither of which git can open now", SEVERAL, [], { ...NONE, noRepo: "The space /s has no repo.", unread: ["api", "web"].map((name) => ({ name, why: CLOSED })) }, `Couldn't read the cards of web: ${CLOSED}`],
  ["is of another space of hive's than the panel's, with one repo, beside one of the same name that can't be read", SEVERAL, [], { repo: "/code/docs", labels: ["Space/t"], hiveSpace: spaceAt("t"), unread: [{ name: "web", why: CLOSED }] }, ELSEWHERE],
  ["is in a worktree that hive runs no git in now", {}, [], { ...NONE, hiveSpace: null, ...replaced() }, replaced().noRepo],
  ["is read no more, since the only terminal is in another worktree, which hive runs no git in", {}, [], { ...NONE, hiveSpace: null, ...replaced("/code/sort-2") }, ELSEWHERE],
  ["is read no more, since the only terminal is in its repo's main folder, which hive runs no git in", {}, [], { ...NONE, hiveSpace: null, ...noGitInMain("/code/api") }, noGitInMain("/code/api").noRepo],
  ["is read no more, since the only terminal is in another repo's main folder, which hive runs no git in", {}, [], { ...NONE, hiveSpace: null, ...noGitInMain("/code/web") }, ELSEWHERE],
  ["is read no more, since hive can't read its spaces", SEVERAL, [], { ...NONE, hiveSpace: null, ...NO_SPACES }, NO_SPACES.noRepo],
  ["is read no more, since no terminal is in a repo", {}, [], { ...NONE, hiveSpace: null, noRepo: null }, "Open a terminal in a repo to see its cards."],
  ["runs, and is of the one repo that git still opens", SEVERAL, [working()], { unread: [{ name: "api", why: CLOSED }], repo: "/code/web" }, "The card is no longer stuck. It is Working: build"],
  ["is of one of several repos, which can't be read now", SEVERAL, [], { ...SEVERAL, unread: [{ name: "web", why: CLOSED }] }, `Couldn't read the cards of web: ${CLOSED}`],
  ["is of one of two repos, which git can't open now", SEVERAL, [], { unread: [{ name: "web", why: CLOSED }] }, `Couldn't read the cards of web: ${CLOSED}`],
  ["is gone from one of several repos, another of which can't be read", SEVERAL, [], { ...SEVERAL, unread: [{ name: "api", why: CLOSED }] }, "The card is gone."],
];
for (const [what, first, cards, then, note] of STOPS) {
  test(`when a card that was stuck ${what}, its open dialog says so and does nothing more`, async () => {
    const { inDialog, says, has, box, starts } = await v3([stuck({ model: "sonnet", cost: 0.4, ...("repos" in first ? { repo: "web" } : {}) })], first);
    box().set_value("Sort by date");
    const { ids } = inDialog();
    reads(cards, then);
    assert.ok(says().includes(note), says().join("\n"));
    const line = inDialog().ids.get("stuck-note");
    assert.deepEqual([line.scrollsY, line.mostHigh], [true, 90], "a long one scrolls");
    assert.ok(says().includes("Sort the orders"), "the card is still there");
    for (const old of [WHY, "On step", "Agent", "Cost", "Worktree"]) assert.ok(!says().includes(old), `${old} is how it stood while it was stuck, and is gone`);
    for (const id of ["stuck-resume", "stuck-take", "stuck-send", "stuck-box"]) assert.ok(!has(id), `${id} is gone`);
    ids.get("stuck-resume").click({}, context()); // What was drawn just before.
    ids.get("stuck-take").click({}, context());
    box().handlers.submit({}, context());
    starts();
    await new Promise(setImmediate);
    assert.deepEqual([world.asked, world.runs], [[], []]);
  });
}

const FAILED = { problem: "node ended with 1" };
const NOT_READ = "Couldn't read the cards: node ended with 1";
/** What differs when git opens only web of the two repos, or neither. */
const ONLY_WEB = { repo: "/code/web", unread: [{ name: "api", why: CLOSED }] };
const NO_REPO = { ...NONE, noRepo: "The space /s has no repo.", unread: ["api", "web"].map((name) => ({ name, why: CLOSED })) };
const NO_WEB = { ...SEVERAL, unread: [{ name: "web", why: CLOSED }] };
/** What differs in a terminal in web, which is in two of hive's spaces, with none in the folder of either. */
const IN_WEB = { repo: "/code/web", labels: ["Space/s", "Space/t"], hiveSpace: null };
/** What differs in the folder of hive's space t: with its one repo, web, with the repos docs and site, where site leads to web, and when it can't be used. */
const ONE_IN_T = { ...IN_WEB, hiveSpace: spaceAt("t") };
const IN_T = { ...SEVERAL, labels: ["Space/t"], hiveSpace: spaceAt("t"), repos: ["docs", "site"].map((name) => ({ name, folder: name === "site" ? "/code/web" : "/code/docs" })) };
const BAD_T = { ...NONE, hiveSpace: spaceAt("t"), noRepo: NO_LINK };
/** What differs in the folder of hive's space t when it has the repos docs and more, of which docs can't be read, and never the card's. */
const NOT_IN_T = { ...IN_T, repos: ["docs", "more"].map((name) => ({ name, folder: `/code/${name}` })), unread: [{ name: "docs", why: CLOSED }] };
/** What differs in a terminal in web, when hive knows the links to it in both spaces, and in the folder of t when git can't open its repo lib, or that and web, beside docs, the one that it opens. */
const LINKED = { ...IN_WEB, namesIn: { "Space/s": ["web"], "Space/t": ["site", "web"] } };
const NO_LIB = { repo: "/code/docs", labels: ["Space/t"], hiveSpace: spaceAt("t"), unread: [{ name: "lib", why: CLOSED }] };
const NO_LIB_OR_WEB = { ...NO_LIB, unread: ["lib", "web"].map((name) => ({ name, why: CLOSED })) };
/** Each row is where a card was read since its dialog opened, what the panel then reads without the card, what the dialog says, where it was read first, each as what differs, and the name of its repo in each of these. The name is null as of one repo, and undefined where the card isn't there. */
const AFTER: [what: string, first: object, name: string | null | undefined, later: [more: object, name: string | null][], then: object, says: string][] = [
  ["as of the only repo that git opened, and goes", SEVERAL, "web", [[ONLY_WEB, null]], ONLY_WEB, "The card is gone."],
  ["as of the only repo that git opened, and the next look fails", SEVERAL, "web", [[ONLY_WEB, null]], { ...ONLY_WEB, ...FAILED }, NOT_READ],
  ["as of the only repo that git opened, which can't be read once it opens both", SEVERAL, "web", [[ONLY_WEB, null]], NO_WEB, `Couldn't read the cards of web: ${CLOSED}`],
  ["as of the only repo that git opened, which then opens neither", SEVERAL, "web", [[ONLY_WEB, null]], NO_REPO, `Couldn't read the cards of web: ${CLOSED}`],
  ["by a look that failed, and goes when git opens only its repo", SEVERAL, "web", [[{ repo: null, ...FAILED }, "web"]], ONLY_WEB, "The card is gone."],
  ["in another Herdr space, where the next look fails", {}, null, [[{ space: "s2" }, null]], { space: "s2", ...FAILED }, NOT_READ],
  ["in another Herdr space, and is gone back in the first", {}, null, [[{ space: "s2" }, null]], {}, "The card is gone."],
  ["in another Herdr space, and the look back in the first fails", {}, null, [[{ space: "s2" }, null]], FAILED, NOT_READ],
  ["in two other Herdr spaces, and is gone back in the second", {}, null, [[{ space: "s2" }, null], [{ space: "s3" }, null]], { space: "s2" }, "The card is gone."],
  ["in another Herdr space, and the panel is in a third", {}, null, [[{ space: "s2" }, null]], { space: "s3" }, ELSEWHERE],
  ["from a terminal in its repo, which can't be read back in the space's folder", SEVERAL, "web", [[IN_WEB, null]], { repo: "/code/api", unread: [{ name: "web", why: CLOSED }] }, `Couldn't read the cards of web: ${CLOSED}`],
  ["in another of hive's spaces under another name, and can't be read back in the first", SEVERAL, "web", [[IN_T, "site"]], NO_REPO, `Couldn't read the cards of web: ${CLOSED}`],
  ["in another of hive's spaces, which can't be used any more", SEVERAL, "web", [[IN_T, "site"]], BAD_T, NO_LINK],
  ["as of the one repo of another of hive's spaces, which can't be used any more", SEVERAL, "web", [[{ ...ONE_IN_T, space: "s2" }, null]], { ...BAD_T, space: "s2" }, NO_LINK],
  ["as of the one repo of another of hive's spaces, which git can't open any more", SEVERAL, "web", [[ONE_IN_T, null]], { ...BAD_T, noRepo: "The space /t has no repo.", unread: [{ name: "site", why: CLOSED }] }, `Couldn't read the cards of site: ${CLOSED}\nThe space /t has no repo.`],
  ["in its space's folder, and the panel is in that of a space that a terminal beside its repo was in, which can't be used", { ...IN_WEB, labels: ["Space/s", "Space/u"], hiveSpace: spaceAt("t") }, null, [[SEVERAL, "web"]], BAD_T, ELSEWHERE],
  ["in the same space, where its repo has another name now, and git opens neither repo any more", SEVERAL, "web", [[{ ...SEVERAL, repos: [{ name: "api", folder: "/code/api" }, { name: "site", folder: "/code/web" }] }, "site"]], { ...NO_REPO, unread: ["api", "site"].map((name) => ({ name, why: CLOSED })) }, `Couldn't read the cards of site: ${CLOSED}`],
  ["from a terminal in its repo, which has left one of hive's spaces since, whose folder then can't be used", IN_WEB, null, [[{ ...IN_WEB, labels: ["Space/s"] }, null]], BAD_T, ELSEWHERE],
  ["from a terminal in its repo, while hive couldn't tell all of its spaces, and can't be read back in the first", SEVERAL, "web", [[{ ...IN_WEB, labels: [], allLabels: false }, null]], NO_REPO, `Couldn't read the cards of web: ${CLOSED}`],
  ["for the first time, in another Herdr space, and can't be read back where the dialog opened, as it couldn't then", NO_WEB, undefined, [[{ ...IN_WEB, space: "s2" }, null]], NO_WEB, `Couldn't read the cards of web: ${CLOSED}`],
  ["for the first time, and the panel is back in the space of hive's that the dialog opened in, where the card never was", NOT_IN_T, undefined, [[SEVERAL, "web"]], { ...BAD_T, unread: NOT_IN_T.unread }, ELSEWHERE],
  ["for the first time, by a look that failed, and the panel is back in the repo that the dialog opened in, where the card never was", { repo: "/code/docs", hiveSpace: null }, undefined, [[{ repo: null, ...FAILED }, "web"]], { repo: "/code/docs", hiveSpace: null }, ELSEWHERE],
  ["from a terminal in its repo, and the panel is in another of its spaces, where git can't open another repo", SEVERAL, "web", [[LINKED, null]], NO_LIB, ELSEWHERE],
  ["from a terminal in its repo, and the panel is in another of its spaces, with several repos, where git can't open another one", SEVERAL, "web", [[LINKED, null]], { ...IN_T, repos: NOT_IN_T.repos, unread: NO_LIB.unread }, ELSEWHERE],
  ["from a terminal in its repo, and the panel is in another of its spaces, where git can open neither it nor another repo", SEVERAL, "web", [[LINKED, null]], NO_LIB_OR_WEB, `Couldn't read the cards of web: ${CLOSED}`],
  ["from a terminal in its repo, and the panel is in another of its spaces, which has no repo that git opens, and whose link to it is wrong", SEVERAL, "web", [[LINKED, null]], { ...BAD_T, unread: NO_LIB.unread }, NO_LINK],
  ["from a terminal in its repo, by a look that then can't tell which links lead to it, and the panel is in another of its spaces, where git can't open another repo", LINKED, null, [[{ ...IN_WEB, namesIn: { "Space/s": ["web"], "Space/t": null } }, null]], NO_LIB, ELSEWHERE],
  ["from a terminal in its repo, while hive can't tell which links lead to it, and the panel is in another of its spaces, where git can't open some repo", SEVERAL, "web", [[{ ...IN_WEB, namesIn: { "Space/s": ["web"], "Space/t": null } }, null]], NO_LIB, `Couldn't read the cards of lib: ${CLOSED}`],
  ["from a terminal in its repo, whose link has another name now, and git opens neither repo any more", SEVERAL, "web", [[{ ...IN_WEB, namesIn: { "Space/s": ["site"], "Space/t": ["web"] } }, null]], { ...NO_REPO, unread: ["api", "site"].map((name) => ({ name, why: CLOSED })) }, `Couldn't read the cards of site: ${CLOSED}`],
  ["as of its repo, which another link of the space leads to a lost worktree of, and goes", LINKED, null, [], { ...ONE_IN_T, unread: [{ name: "site", why: CLOSED }] }, "The card is gone."],
];
for (const [what, first, name, later, then, note] of AFTER) {
  test(`when a card was read since its dialog opened ${what}, the dialog says so`, async () => {
    const { says } = await v3(name === undefined ? [] : [stuck({ repo: name })], first);
    says(); // Drawn once, before anything changes.
    for (const [more, name] of later) {
      reads([{ ...working(), repo: name }], more);
      assert.ok(says().includes("The card is no longer stuck. It is Working: build"));
    }
    reads([], then);
    assert.ok(says().includes(note), says().join("\n"));
  });
}

/** Each row is what became of a card just before its dialog opened, what differs in what the panel had read, what the dialog says, and what differs in a look after that, if there is one before it says so. */
const BEFORE: [what: string, at: object, says: string, then?: object][] = [
  ["went", {}, "The card is gone."],
  ["went from one of several repos", SEVERAL, "The card is gone."],
  ["couldn't be read any more", { ...SEVERAL, unread: [{ name: "web", why: CLOSED }] }, `Couldn't read the cards of web: ${CLOSED}`],
  ["may be in a repo that git can't open, beside the only one that it opens,", { namesIn: { "Space/s": ["api"] }, unread: [{ name: "web", why: CLOSED }] }, `Couldn't read the cards of web: ${CLOSED}`],
  ["may be in either of two repos that git can't open", { unread: ["docs", "web"].map((name) => ({ name, why: CLOSED })) }, `Couldn't read the cards of docs: ${CLOSED}\nCouldn't read the cards of web: ${CLOSED}`],
  ["was in a space that couldn't be used any more", { ...NONE, noRepo: NO_LINK }, NO_LINK],
  ["is in a worktree that hive ran no git in any more", { ...NONE, hiveSpace: null, ...replaced() }, replaced().noRepo],
  ["may be of the repo whose main folder hive ran no git in any more", { ...NONE, hiveSpace: null, ...noGitInMain("/code/web") }, noGitInMain("/code/web").noRepo],
  ["went from a repo, with a terminal in another space's folder, which then can't be used,", { hiveSpace: spaceAt("t") }, ELSEWHERE, BAD_T],
];
for (const [what, at, note, then] of BEFORE) {
  test(`the dialog of a stuck card that ${what} before the dialog could read it says so`, async () => {
    const { says } = await v3([], at);
    if (then !== undefined) {
      says(); // Drawn once, before anything changes.
      reads([], then);
    }
    assert.deepEqual(says(), ["×", note]);
  });
}

test("a card that is stuck again shows why in the open dialog, with a box of its own, and what was drawn for the stop before doesn't act on it", async () => {
  const { inDialog, says, box, makesBox, starts } = await v3([stuck()]);
  box().set_value("Sort by date");
  const [first, ofFirst] = [inDialog().ids, box()];
  reads([again()]);
  first.get("stuck-resume").click({}, context());
  first.get("stuck-take").click({}, context());
  first.get("stuck-send").click({}, context());
  ofFirst.handlers.submit({}, context());
  starts();
  await new Promise(setImmediate);
  assert.deepEqual([world.asked, world.runs, world.kept["hive-answers"]], [[], [], undefined]);
  assert.ok(says().includes("build failed: No disk.") && says().includes("Run build again"));
  assert.ok(!("click" in inDialog().ids.get("stuck-send")), "what was typed for the first isn't sent for the second");
  assert.equal(makesBox().notified, 1);
  assert.equal(box().value(), "");
  assert.equal(makesBox().notified, 0, "one box for each stop");
});

for (const id of ["stuck-resume", "stuck-send"]) {
  test(`a tile that is made anew drops what a click on ${id} left and an earlier tile never started, and the card can be got going again`, async () => {
    const { has, hasRow, box, click, starts, restarts } = await v3([stuck()]);
    box().set_value("Sort by date");
    click(id);
    restarts();
    starts();
    assert.deepEqual([world.asked, world.kept["hive-answers"]], [[], {}]);
    assert.ok(hasRow() && has(id));
  });
}

/** Each row is the button that was clicked, and what the tile says once hive hasn't taken what it sent. */
const LEFT: [id: string, says: string[]][] = [
  ["stuck-resume", ["Your resume of Sort the orders wasn't sent. hive hasn't resumed the card. Its tab, hive: sort, says why.", "×"]],
  ["stuck-send", ["Your answer to Sort the orders wasn't sent. hive hasn't taken the answer. Its tab, hive: sort, says why.", "You answered: Sort by date", "×"]],
];
for (const [id, says] of LEFT) {
  for (const looked of [0, 2]) {
    for (const took of [false, true]) {
      test(`a tile that is made anew during the 20 seconds after ${looked === 0 ? "" : "the second look after "}a click on ${id} starts again with the first of 6 looks, 20 seconds later, and ${took ? "says nothing when hive took it" : "says so when hive hasn't taken it"}, and the card can be got going again`, async () => {
        const { inTile, has, hasRow, box, click, starts, restarts, putOff, looks, checks, looksAfter, done } = await v3([stuck()]);
        box().set_value("Sort by date");
        click(id);
        starts();
        await looks([stuck()]);
        await looks([], 1); // Which tabs are idle can't be told.
        for (let look = 1; look <= looked; look++) {
          checks();
          await looks([stuck()]);
        }
        await done();
        assert.equal(tabs().length, 1);
        restarts();
        assert.ok(!hasRow() && !has(id), "it is still on its way");
        assert.equal(putOff(), 1);
        await looksAfter(took ? [[working()]] : six([stuck()]), () => assert.ok(!inTile().ids.has("needs-unsent-r1"), "nothing is said before the sixth look"));
        await done();
        const { ids } = inTile();
        assert.deepEqual(ids.has("needs-unsent-r1") ? read(ids.get("needs-unsent-r1")).texts.map(({ text }) => text) : [], took ? [] : says);
        assert.deepEqual([world.kept["hive-answers"], world.kept["hive-answers-under-way"]], [{}, {}], "and it is looked at no more");
        assert.ok(hasRow() && has(id));
      });
    }
  }
}

for (const id of ["stuck-resume", "stuck-send"]) {
  test(`in the folder of a space with several repos, V3 says why what a click on ${id} sent has to be sent again, and not in the folder of another such space`, async () => {
    const { inTile, box, click, starts, looks, done } = await v3([stuck({ repo: "web" })], SEVERAL);
    box().set_value("Sort by date");
    click(id);
    starts();
    await looks([]);
    await done();
    const says = () => inTile().ids.has("needs-unsent-r1");
    assert.ok(says());
    reads([], { ...SEVERAL, space: "s2" });
    assert.ok(!says(), "another space doesn't say it");
    reads([], SEVERAL);
    assert.ok(says(), "and it is there again once you are back");
  });
}
