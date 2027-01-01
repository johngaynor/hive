import assert from "node:assert/strict";
import { test } from "node:test";
import { cardLine, routineRows, startRows, startState } from "../../herdr/mods/hive/routines.js";
import { startWith } from "../../herdr/mods/hive/starting.js";
import { STOPS_MS } from "../../herdr/mods/hive/watching.js";
import { THEME, context, fakeHerdr, newWorld, read, world } from "../fake-herdr.ts";

const NOW = new Date(2026, 0, 5, 18, 0).getTime();
const SINCE = new Date(2026, 0, 5, 14, 2).getTime();
const running = (more: object = {}) => ({ name: "flaky-tests", pid: 7, since: SINCE, ended: 4, waiting: 2, ...more });
const KEY = `7 ${SINCE}`;
const ONE = { routines: { running: [running()] } };
const WORDS = "since 14:02 · 4 runs ended · 2 wait";
const ago = (seconds: number) => NOW - seconds * 1000;

/** Each row is what the panel read, then of each row of the tile Routines its name, its words, whether Stop can be pressed, what is below and whether that is a fault, and last each Stop that was pressed. */
const ROWS: [what: string, at: object, rows: [name: string, words: string, can?: boolean, below?: string, fault?: boolean][], stops?: object][] = [
  ["a routine runs", { routines: { running: [running()] } }, [["flaky-tests", "since 14:02 · 4 runs ended · 2 wait"]]],
  ["one of its runs has ended and one waits", { routines: { running: [running({ ended: 1, waiting: 1 })] } }, [["flaky-tests", "since 14:02 · 1 run ended · 1 waits"]]],
  ["it has run no tests yet", { routines: { running: [running({ ended: 0, waiting: 0 })] } }, [["flaky-tests", "since 14:02 · 0 runs ended · 0 wait"]]],
  ["no one knows how many of its runs wait", { routines: { running: [running({ waiting: null })] } }, [["flaky-tests", "since 14:02 · 4 runs ended"]]],
  ["it has run since the day before", { routines: { running: [running({ since: SINCE - 24 * 3600_000 })] } }, [["flaky-tests", "since Jan 4 14:02 · 4 runs ended · 2 wait"]]],
  [
    "two run at once",
    { routines: { running: [running(), running({ pid: 8, ended: 0 })] } },
    [["flaky-tests", "since 14:02 · 4 runs ended · 2 wait"], ["flaky-tests", "since 14:02 · 0 runs ended · 2 wait"]],
  ],
  ["none runs", { routines: { running: [] } }, []],
  ["an older cards.ts read the repo", { repo: "/code/api", cards: [] }, []],
  ["nothing is read yet", {}, []],
  ["it was told to stop", ONE, [["flaky-tests", "stopping…", false]], { [KEY]: { at: ago(19) } }],
  ["it was told to stop a while ago", ONE, [["flaky-tests", WORDS, true, "It hasn't stopped yet. Stop interrupts it again."]], { [KEY]: { at: ago(20) } }],
  ["it couldn't be stopped", ONE, [["flaky-tests", WORDS, true, "Couldn't stop it: no", true]], { [KEY]: { at: ago(1), why: "Couldn't stop it: no" } }],
  ["an earlier one with its pid was told to stop", ONE, [["flaky-tests", WORDS]], { [`7 ${SINCE - 1}`]: { at: ago(1) } }],
];
for (const [what, at, rows, stops = {}] of ROWS) {
  test(`the tile Routines has ${rows.length === 0 ? "no row" : rows.map(([, words]) => `"${words}"`).join(" and ")} when ${what}`, () => {
    const found = routineRows(at, { starts: {}, stops }, NOW);
    assert.deepEqual(found.map(({ name, words, can, below, fault }: any) => [name, words, can, below, fault]), rows.map(([name, words, can = true, below = null, fault = false]) => [name, words, can, below, fault]));
    assert.equal(new Set(found.map(({ key }: { key: string }) => key)).size, rows.length, "each has a key of its own");
  });
}

/** What the panel reads in the folder of a space with several repos. */
const SEVERAL = { repo: null, repos: ["api", "web"].map((name) => ({ name, folder: `/code/${name}` })), noRepo: "The space /s has more than one repo.", across: { folder: "/s", teams: [], repos: [], unread: [] }, cards: [], space: "s1" };

/** Each row is where two routines run, what the panel read there, and the repo that each has in its row's Tag, or null for none. */
const STOP_ON: [where: string, seen: object, repos: (string | null)[]][] = [
  ["one repo", { repo: "/code/api", cards: [], routines: { running: [running(), running({ pid: 8 })] } }, [null, null]],
  ["two repos of a space", { ...SEVERAL, routines: { running: [running({ repo: "api" }), running({ pid: 8, repo: "web" })], ended: [], can: [], start: null, issues: null, unread: [] } }, ["api", "web"]],
];
for (const [where, seen, repos] of STOP_ON) {
  test(`with two routines that run on ${where}, Stop on the row of one interrupts only that one, once however often it is clicked, and says why in red when it couldn't`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: NOW });
    fakeHerdr();
    newWorld({ kept: { "hive-seen": seen } });
    const { RoutinesView } = await import("../../herdr/mods/hive/routineview.js");
    const tab = new RoutinesView();
    const draw = () => read((tab as any).draw(THEME));
    const [other, clicked] = [`routine-stop-${KEY}`, `routine-stop-8 ${SINCE}`];
    const tags = [KEY, `8 ${SINCE}`].map((key) => draw().ids.get(`routine-repo-${key}`));
    assert.deepEqual(tags.map((tag) => (tag === undefined ? null : [read(tag).texts[0]!.text, tag.tip, tag.high, tag.fill])), repos.map((repo) => repo && [repo, repo, 18, "surface"]), "a Tag, which says the whole name when hovered");
    /** Whether the Stop of each of the two can be pressed. */
    const can = () => [other, clicked].map((id) => "click" in draw().ids.get(id));
    assert.deepEqual(can(), [true, true]);

    const before = draw();
    const cxs = [context(), context()];
    for (const cx of cxs) {
      before.ids.get(clicked).click({}, cx); // The second can come before the button is drawn as dimmed.
      cx.open = false;
    }
    assert.deepEqual(world.asked, [["node", ["/home/herdr/mods/hive/stop.ts", "8"]]]);
    assert.deepEqual(can(), [true, false]);
    assert.deepEqual(cxs.map(({ timers }) => timers.map(({ ms }: { ms: number }) => ms)), [[STOPS_MS], []], "it is drawn again once Stop can be pressed again");

    world.reads.shift()({ code: 1, stdout: "", stderr: "Couldn't stop it: no" });
    await Promise.all(cxs.flatMap(({ spawned }) => spawned));
    assert.deepEqual(can(), [true, true]);
    assert.deepEqual(draw().texts.filter(({ text }) => text.startsWith("Couldn't")), [{ text: "Couldn't stop it: no", color: "ansi1" }]);
  });
}

const NO_ORIGIN = "A routine works on the default branch of the repo's origin, and this repo has no remote called origin.";
const TIMED_OUT = "Couldn't see whether it started: timed out. Look for its row among the routines that run before you start it again.";

/** Each row is the last press of a routine's Start, and how its Start then stands. */
const PRESSED: [what: string, press: object | undefined, stands: { can: boolean; starting: boolean; why: string | null }][] = [
  ["it was never pressed", undefined, { can: true, starting: false, why: null }],
  ["hive do still runs", {}, { can: false, starting: true, why: null }],
  ["hive do has ended well", { ended: NOW, why: null }, { can: true, starting: false, why: null }],
  ["hive do failed", { ended: NOW, why: NO_ORIGIN }, { can: true, starting: false, why: NO_ORIGIN }],
  ["hive do couldn't be seen through", { ended: NOW, why: TIMED_OUT }, { can: true, starting: false, why: TIMED_OUT }],
];
for (const [what, press, stands] of PRESSED) {
  test(`a routine's Start ${stands.can ? "can" : "can't"} be pressed when ${what}`, () => {
    assert.deepEqual(startState(press), stands);
  });
}

/** Each row is where hive.yaml says a routine's card goes, whether the routine gives a card, and what its Start's row says of that. */
const CARD_LINES: [issues: string | null, card: boolean, line: string | null][] = [
  ["LAB", true, "Can make a card in LAB and start it, or add to its open issue."],
  ["github", true, "Can make a card on GitHub and start it, or add to its open issue."],
  [null, true, null],
  ["LAB", false, null],
];
for (const [issues, card, line] of CARD_LINES) {
  test(`a routine's Start ${line === null ? "says nothing of a card" : `says "${line}"`} with issues ${issues} and ${card ? "a card" : "no card"}`, () => {
    assert.equal(cardLine(issues, card), line);
  });
}

/** Each row is where hive.yaml says a routine's card goes, and what the row of a routine whose import isn't fetched says. */
const UNFETCHED_LINES: [issues: string | null, line: string][] = [
  ["LAB", "Its import isn't fetched yet, and Start fetches it. If the routine gives a card, it is made in LAB and started, or added to its open issue."],
  ["github", "Its import isn't fetched yet, and Start fetches it. If the routine gives a card, it is made on GitHub and started, or added to its open issue."],
  [null, "Its import isn't fetched yet, and Start fetches it."],
];
for (const [issues, line] of UNFETCHED_LINES) {
  test(`the row of a routine whose import isn't fetched says "${line}" with issues ${issues}`, () => {
    const at = { repo: "/code/api", routines: { can: [{ name: "flaky-tests", description: "", fetched: false }], issues } };
    assert.deepEqual(startRows(at, new Map(), null), [{ id: "flaky-tests", name: "flaky-tests", repo: null, description: "", line, from: null, can: true, starting: false, why: null }]);
  });
}

const CAN = [
  { name: "flaky-tests", description: "Runs the tests many times.", card: true },
  { name: "security", description: "Looks for vulnerabilities.", card: false },
];
const START = ["node", "/hive/src/cli.ts", "do"];
const SEEN = { repo: "/code/api", cards: [], space: "s1", routines: { running: [], ended: [], can: CAN, start: START } };
/** The same where the import of the first routine isn't fetched. */
const SEEN_UNFETCHED = { ...SEEN, routines: { ...SEEN.routines, can: [{ name: "flaky-tests", description: "Runs the tests many times.", fetched: false }, CAN[1]], issues: "LAB" } };
/** What SEEN has, in the folder of a space with two repos, of which only web's hive.yaml names a place for a routine's card. */
const SEEN_ACROSS = { ...SEVERAL, routines: { running: [], ended: [], can: [["api", null], ["web", "LAB"]].flatMap(([repo, issues]) => CAN.map((routine) => ({ ...routine, repo, issues }))), start: START, issues: null, unread: [] } };

/** The tile Routines of a fresh view over what the panel read as `seen`, and what a person does to it. */
async function routinesTile(seen: object = SEEN) {
  fakeHerdr();
  newWorld({ kept: { "hive-seen": seen } });
  const { RoutinesView } = await import("../../herdr/mods/hive/routineview.js");
  const tile: any = new RoutinesView();
  const draw = () => read(read(tile.draw(THEME)).ids.get("routines")); // What is under its title.
  return {
    draw,
    /** Whether the routine's Start can be clicked, or null when it has none. */
    can: (name = "flaky-tests") => {
      const button = draw().ids.get(`routine-start-${name}`);
      return button === undefined ? null : "click" in button;
    },
    /** What the routine's row says below what it does and its line on its card or its import, and in which colour. */
    says: (name = "flaky-tests") => {
      const { texts } = read(draw().ids.get(`routine-can-${name}`));
      return texts.slice(texts.findIndex(({ text }) => CAN.some(({ description }) => description === text)) + 1, -1).filter(({ text }) => !/^(Can make a card|Its import isn't fetched yet)/.test(text));
    },
  };
}

/** Lets what was spawned on a click go on to its end. */
const settled = () => new Promise((resolve) => setImmediate(resolve));

/** Each row is where hive.yaml says a routine's card goes, as the panel read it, and what the rows of the routines that can be started say, the first of which gives a card. */
const START_ROWS: [issues: string | null | undefined, texts: string[]][] = [
  [undefined, ["flaky-tests", "Runs the tests many times.", "Start", "security", "Looks for vulnerabilities.", "Start"]],
  [null, ["flaky-tests", "Runs the tests many times.", "Start", "security", "Looks for vulnerabilities.", "Start"]],
  ["LAB", ["flaky-tests", "Runs the tests many times.", "Can make a card in LAB and start it, or add to its open issue.", "Start", "security", "Looks for vulnerabilities.", "Start"]],
];
for (const [issues, rows] of START_ROWS) {
  test(`the tile Routines has a row with Start for each routine that hive do lists, in its order, over those that run, with issues ${issues}`, async () => {
    const { draw, can } = await routinesTile({ ...SEEN, routines: { ...SEEN.routines, running: [running()], ...(issues === undefined ? {} : { issues }) } });
    const { ids, texts } = draw();
    assert.deepEqual([can("flaky-tests"), can("security")], [true, true]);
    assert.deepEqual(texts.slice(0, rows.length).map(({ text }) => text), rows);
    assert.ok(ids.has(`routine-stop-${KEY}`), "the routine that runs is still there, below");
  });
}

test("in the folder of a space with two repos, the tile Routines has a row with Start for each routine of each, by repo and then by name, with its repo's name in a Tag, and where its card goes by its own repo's hive.yaml", async () => {
  const { draw } = await routinesTile(SEEN_ACROSS);
  const { ids, texts } = draw();
  assert.deepEqual(texts.slice(0, -1).map(({ text }) => text), [
    "api", "flaky-tests", "Runs the tests many times.", "Start",
    "api", "security", "Looks for vulnerabilities.", "Start",
    "web", "flaky-tests", "Runs the tests many times.", "Can make a card in LAB and start it, or add to its open issue.", "Start",
    "web", "security", "Looks for vulnerabilities.", "Start",
  ]);
  for (const repo of ["api", "web"]) {
    const tag = ids.get(`routine-can-repo-${repo} flaky-tests`);
    assert.deepEqual([read(tag).texts[0]!.text, tag.tip, tag.high, tag.fill], [repo, repo, 18, "surface"]);
  }
});

const OWN = { what: "factory" };
const HIVES = { what: "hive" };
const SHARED = { what: "import", repo: "johngaynor/hive-factories" };
const PARTS = { what: "import", repo: "acme/parts" };
/** A routine that can be started, with where it is from, and on which repo of a space with several. */
const canFrom = (name: string, from: object, repo?: string) => ({ name, description: `Does ${name}.`, card: false, from, ...(repo === undefined ? {} : { repo, issues: null }) });
/** The texts of its row. */
const rowOf = (name: string, repo?: string) => [...(repo === undefined ? [] : [repo]), name, `Does ${name}.`, "Start"];
const FROM_SHARED = "Inherited from johngaynor/hive-factories";
const ADDED = "Added by this factory";

/** Each row is what the routines that can be started are from, what the panel read of them, by repo and then by name, and all the texts of their list. */
const GROUPED: [what: string, can: object[], texts: string[]][] = [
  ["an import and the factory", [canFrom("dead-code", SHARED), canFrom("security", SHARED), canFrom("tidy", OWN)], [FROM_SHARED, ...rowOf("dead-code"), ...rowOf("security"), ADDED, ...rowOf("tidy")]],
  ["an import alone", [canFrom("dead-code", SHARED), canFrom("security", SHARED)], [FROM_SHARED, ...rowOf("dead-code"), ...rowOf("security")]],
  ["the factory alone", [canFrom("tidy", OWN)], [ADDED, ...rowOf("tidy")]],
  [
    "the factory, hive and two imports", [canFrom("a", OWN), canFrom("b", HIVES), canFrom("c", SHARED), canFrom("d", PARTS), canFrom("e", OWN)],
    ["Inherited from acme/parts", ...rowOf("d"), FROM_SHARED, ...rowOf("c"), "Inherited from hive", ...rowOf("b"), ADDED, ...rowOf("a"), ...rowOf("e")],
  ],
  [
    "an import and the factory on each of two repos", ["api", "web"].flatMap((repo) => [canFrom("audit", OWN, repo), canFrom("dead-code", SHARED, repo), canFrom("security", SHARED, repo)]),
    [FROM_SHARED, ...["api", "web"].flatMap((repo) => [...rowOf("dead-code", repo), ...rowOf("security", repo)]), ADDED, ...rowOf("audit", "api"), ...rowOf("audit", "web")],
  ],
];
for (const [what, can, texts] of GROUPED) {
  test(`with routines from ${what}, the tile Routines has them in a group for each, under its heading, and no other heading`, async () => {
    const seen = can.some((routine) => "repo" in routine) ? SEEN_ACROSS : SEEN;
    const { draw } = await routinesTile({ ...seen, routines: { ...seen.routines, can } });
    assert.deepEqual(draw().texts.slice(0, -1).map(({ text }) => text), texts); // The last says that none runs.
  });
}

const NOT_FETCHED = "hive's routines aren't fetched yet. hive do fetches them.";
const IMPORT_NOT_FETCHED = "Any routines that the factory imports aren't fetched yet, and take the place of hive's own of the same name. hive do in the repo fetches them.";
const NOTES = [NOT_FETCHED, IMPORT_NOT_FETCHED];
const NONE_RUNS = "No routine runs or has ended on this repo.";
/** Each row is what the panel read, and the last lines of the tile, from the last Start on, if any, or of the whole tile. */
const NOT_FETCHED_IN: [what: string, seen: object, lines: string[]][] = [
  ["the checkout's own routines", { ...SEEN, routines: { ...SEEN.routines, unfetched: true } }, ["Start", NOT_FETCHED, NONE_RUNS]],
  ["no other routine", { ...SEEN, routines: { ...SEEN.routines, can: [], unfetched: true } }, [NOT_FETCHED, NONE_RUNS]],
  ["the checkout's own routines on each repo of a space", { ...SEEN_ACROSS, routines: { ...SEEN_ACROSS.routines, unfetched: true } }, ["Start", NOT_FETCHED, "No routine runs or has ended on any repo of this space."]],
  ["a factory whose import isn't fetched", { ...SEEN, routines: { ...SEEN.routines, importUnfetched: true } }, ["Start", IMPORT_NOT_FETCHED, NONE_RUNS]],
  ["neither hive's own nor the factory's import fetched", { ...SEEN, routines: { ...SEEN.routines, unfetched: true, importUnfetched: true } }, ["Start", NOT_FETCHED, IMPORT_NOT_FETCHED, NONE_RUNS]],
  ["no routine at all, and neither hive's own nor the factory's import fetched", { ...SEEN, routines: { ...SEEN.routines, can: [], unfetched: true, importUnfetched: true } }, [NOT_FETCHED, IMPORT_NOT_FETCHED, NONE_RUNS]],
  ["a factory whose import isn't fetched on a repo of a space", { ...SEEN_ACROSS, routines: { ...SEEN_ACROSS.routines, importUnfetched: true } }, ["Start", IMPORT_NOT_FETCHED, "No routine runs or has ended on any repo of this space."]],
  ["all routines, which are fetched", SEEN, ["Start", NONE_RUNS]],
  ["cards that can't be read", { ...SEEN, routines: { ...SEEN.routines, unfetched: true, importUnfetched: true }, problem: "node ended with 1" }, ["Couldn't read the cards: node ended with 1"]],
];
for (const [what, seen, lines] of NOT_FETCHED_IN) {
  const notes = lines.filter((line) => NOTES.includes(line));
  test(`with ${what}, the tile Routines ${notes.length > 0 ? "says once, below them, which aren't fetched yet" : "says nothing of a fetch"}`, async () => {
    const { texts } = (await routinesTile(seen)).draw();
    assert.deepEqual(texts.slice(Math.max(0, texts.findLastIndex(({ text }) => text === "Start"))).map(({ text }) => text), lines);
    assert.deepEqual(texts.filter(({ text }) => NOTES.includes(text)), notes.map((text) => ({ text, color: "muted" })));
  });
}

/** Each row is where a routine is started, what the panel read there, the row whose Start is clicked, what that adds to hive do, the folder it runs in, the rows that can still be started meanwhile, where its Start says that it runs, and what the panel reads in another space that has a row of the same name. */
const START_ON: [where: string, seen: object, clicked: string, args: string[], folder: string, others: string[], on: string, elsewhere: object][] = [
  ["a repo", SEEN, "flaky-tests", ["flaky-tests"], "/code/api", ["security"], "here", { ...SEEN, repo: "/code/web", space: "s2" }],
  ["a repo, with an import that isn't fetched yet,", SEEN_UNFETCHED, "flaky-tests", ["flaky-tests"], "/code/api", ["security"], "here", { ...SEEN_UNFETCHED, repo: "/code/web", space: "s2" }],
  [
    "the second of two repos of a space", SEEN_ACROSS, "web flaky-tests", ["--repo", "web", "flaky-tests"], "/s", ["api flaky-tests", "web security", "api security"], "on web",
    { ...SEEN_ACROSS, across: { ...SEVERAL.across, folder: "/other" }, space: "s2" },
  ],
];
for (const [where, seen, clicked, args, folder, others, on, elsewhere] of START_ON) {
  test(`Start on a routine of ${where} runs hive do ${args.join(" ")} once in ${folder}, however often it is clicked, and can be pressed again once that has ended, or says why in red when it failed`, async () => {
    const { draw, can, says } = await routinesTile(seen);
    const before = draw();
    assert.equal(before.ids.get(`routine-start-${clicked}`).tip, `Run hive do for it ${on}, as a chat does, so that it runs on by itself`);
    const cxs = [context(), context()];
    for (const cx of cxs) {
      before.ids.get(`routine-start-${clicked}`).click({}, cx); // The second can come before the button is drawn as dimmed.
      cx.open = false;
    }
    assert.deepEqual(world.asked, [[...startWith([...START, ...args], folder), { cwd: folder, timeout: 120_000 }]]);
    assert.deepEqual([can(clicked), says(clicked)], [false, [{ text: "starting…", color: "muted" }]]);
    for (const other of others) assert.deepEqual([can(other), says(other)], [true, []], `${other} can be started meanwhile`);

    world.reads.shift()({ code: 0, stdout: "", stderr: "" });
    await Promise.all(cxs.flatMap(({ spawned }) => spawned));
    assert.deepEqual([can(clicked), says(clicked)], [true, []], "two can run at once");

    draw().ids.get(`routine-start-${clicked}`).click({}, context());
    assert.equal(world.asked.length, 2);
    world.reads.shift()({ code: 1, stdout: "", stderr: `${NO_ORIGIN}\n` });
    await settled();
    assert.deepEqual([can(clicked), says(clicked)], [true, [{ text: NO_ORIGIN, color: "ansi1" }]]);
    for (const other of others) assert.deepEqual(says(other), [], `${other} says nothing of it`);

    Object.assign(world, { space: "s2", kept: { ...world.kept, "hive-seen": elsewhere } });
    assert.deepEqual([can(clicked), says(clicked)], [true, []], "nor does the row of the same name in another space");
  });
}

/** Each row is how hive do ends when it can't be seen through or says nothing, and what the row then says. */
const UNSEEN: [what: string, ends: () => object, says: string][] = [
  ["takes too long", () => Promise.reject(new Error("timed out")), TIMED_OUT],
  ["says nothing", () => ({ code: 127, stdout: "", stderr: "" }), "Couldn't start it: hive do ended with 127"],
];
for (const [what, ends, why] of UNSEEN) {
  test(`a routine's row says why in red when hive do ${what}`, async () => {
    const { draw, can, says } = await routinesTile();
    draw().ids.get("routine-start-flaky-tests").click({}, context());
    world.reads.shift()(ends());
    await settled();
    assert.deepEqual([can(), says()], [true, [{ text: why, color: "ansi1" }]]);
  });
}

/** Each row is what the panel read, whether each routine's Start can be pressed, or null when it has none, what the tile says, and the rows of the two routines, when they aren't by name alone. */
const CANT: [what: string, seen: object, can: (boolean | null)[], note: string, rows?: string[]][] = [
  ["the two repos of the space before", { ...SEEN_ACROSS, space: "s2" }, [false, false], "No routine runs or has ended on any repo of this space.", ["api flaky-tests", "web flaky-tests"]],
  ["no repo", { repo: null, cards: [], space: "s1", routines: { running: [], ended: [], can: [], start: null } }, [null, null], "Open a terminal in a repo to see its cards."],
  ["cards that can't be read", { ...SEEN, problem: "node ended with 1" }, [null, null], "Couldn't read the cards: node ended with 1"],
  ["the repo of the space before", { ...SEEN, space: "s2" }, [false, false], "No routine runs or has ended on this repo."],
  ["an older cards.ts", { ...SEEN, routines: { running: [], ended: [] } }, [null, null], "No routine runs or has ended on this repo."],
];
for (const [what, seen, stands, note, rows = ["flaky-tests", "security"]] of CANT) {
  test(`with ${what}, no routine can be started from the tile Routines, which says why`, async () => {
    const { draw, can } = await routinesTile(seen);
    assert.deepEqual(rows.map((row) => can(row)), stands);
    assert.ok(draw().texts.some(({ text }) => text === note), JSON.stringify(draw().texts));
  });
}
