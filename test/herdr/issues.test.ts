import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { graphOf } from "../../herdr/mods/hive/graph.js";
import { THEME, context, fakeHerdr, newWorld, onlyCards, read, world } from "../fake-herdr.ts";

const TEAMS = { "hive-teams": { s1: "LAB", s2: "OPS" } };
const ISSUE = (name: string, ...blockers: string[]) => ({ id: name, identifier: name, title: `About ${name}`, url: `https://linear.app/acme/issue/${name}`, state: { name: "Todo", type: "unstarted", position: 1 }, parent: null, blockers: blockers.map((id) => ({ id })) });
const LISTS = (...issues: object[]) => ({ code: 0, stdout: JSON.stringify({ issues }), stderr: "" });
const OK = (...names: string[]) => LISTS(...names.map((name) => ISSUE(name)));
/** numberWidth of the panel's issues.js. tsc reads issues.ts, the script beside it, for the types of that path, so it is typed here. */
const numberWidthOf = async () => ((await import("../../herdr/mods/hive/issues.js")) as unknown as { numberWidth: (identifiers: (string | null)[]) => number }).numberWidth;
const NO_CONNECTION ={ code: 1, stdout: "", stderr: "Error: Couldn't reach Linear. Check your connection, and try again.\n" };

/** The section of Dependencies and Issues as it is when Herdr starts, `width` wide, with what a person and the clock do to it. */
async function panel(width = 600) {
  fakeHerdr();
  // Herdr's own, for the lines of Dependencies. What it gives is as big as what it is in, `whole`, only once it was asked to be.
  (globalThis as any).window = { paint_path: (path: object, color: string) => ({ kids: [], painted: color, path, whole: false, size_full() { return { ...this, whole: true }; } }) };
  const { IssuesSection } = await import("../../herdr/mods/hive/issues-section.js");
  const start = context();
  const section: any = new IssuesSection(start);
  start.open = false;
  const spawned: Promise<unknown>[] = [];
  /** Runs one of Herdr's calls, whose `cx` is good only until it returns. */
  const call = <T>(body: (cx: any) => T): T => {
    const cx = context();
    const result = body(cx);
    cx.open = false;
    spawned.push(...cx.spawned);
    return result;
  };
  const draw = () => call((cx) => read(section.draw(THEME, false, width, 400, cx)));
  return {
    draw,
    texts: () => draw().texts.map(({ text }) => text),
    /** The head, which has the pills and the search box. */
    head: () => call((cx) => section.draw(THEME, false, width, 400, cx).kids[0]),
    /** What is under the head: the body of the list that shows. */
    body: () => call((cx) => section.draw(THEME, false, width, 400, cx).kids[1]),
    /** A click on what has the first of `ids`, as it was `drawn`, which goes on to those it is in, the others, until something stops it, as Herdr's does. Gives the `cx` of the click, which has the URLs it opened and how often it asked for the section to be drawn again, and in `later` how often what it started has. */
    click: (ids: string[], drawn = draw()) => call((cx) => {
      for (const id of ids) {
        const element = drawn.ids.get(id);
        assert.ok(element !== undefined, `there is a ${id}`);
        if (!cx.stopped && "click" in element) element.click({}, cx);
      }
      return cx;
    }),
    /** Half a minute goes by: how often the section asks to be drawn again. */
    halfMinute: () => start.timers.filter(({ ms }: { ms: number }) => ms === 30_000).reduce((sum: number, { tick }: { tick: (cx: object) => void }) => sum + call((cx) => (tick(cx), cx)).notified, 0),
    /** What the Issues pill itself says: its name, and its count when it has one. */
    pill: () => read(draw().ids.get("tab-Issues")).texts.map(({ text }) => text),
    /** A click on a pill. Gives how often it asked for the section to be drawn again. */
    pick: (tab: string): number => {
      const pill = draw().ids.get(`tab-${tab}`);
      return call((cx) => (pill.click({}, cx), cx)).notified;
    },
    /** A minute goes by: each timer that is for one is called. */
    minute: () => start.timers.filter(({ ms }: { ms: number }) => ms === 60_000).forEach(({ tick }: { tick: (cx: object) => void }) => call(tick)),
    /** The pointer comes onto the card of an issue in Dependencies, as it was `drawn`, or leaves it. */
    point: (name: string, hovered: boolean, drawn = draw()) => {
      const card = drawn.ids.get(`dep-${name}`);
      assert.ok(card !== undefined && "hover" in card, `dep-${name} takes the pointer`);
      call((cx) => card.hover(hovered, cx));
    },
    /** Types the words in the search box, in place of any there. Gives how often that asked for the section to be drawn again. */
    search: (words: string): number => {
      section.search.set_value(words);
      return call((cx) => (section.search.handlers.change({}, cx), cx)).notified;
    },
    /** Linear answers the one read that is under way. It ends once all is done that can be before another answer. */
    answer: async (said: object) => {
      assert.equal(world.reads.length, 1, "one read is under way");
      world.reads.shift()(said);
      await Promise.race([Promise.all(spawned), new Promise((resolve) => setImmediate(resolve))]);
    },
  };
}

test("the issues are read again every minute, whichever list shows, and on a click on either pill, one read at a time", async () => {
  newWorld({ kept: { ...TEAMS, "hive-seen": SEEN } });
  const { minute, pick, answer, pill, texts } = await panel();
  pick("Issues");
  minute();
  await answer(OK("LAB-1")); // It says that the minute started no second read.
  assert.ok(texts().includes("LAB-1"));

  minute();
  await answer(OK("LAB-2", "LAB-3"));
  const now = texts();
  assert.ok(now.includes("LAB-2") && now.includes("LAB-3") && !now.includes("LAB-1"), "the list is as Linear has it now");
  assert.deepEqual(pill(), ["Issues", "2"], "and so is the pill's count");

  for (const name of ["Dependencies", "Issues", "Dependencies"]) {
    pick(name);
    assert.equal(world.reads.length, 1, `a click on ${name} reads them`);
    await answer(OK("LAB-2", "LAB-3"));
  }
  minute();
  minute();
  await answer(OK("LAB-2", "LAB-3", "LAB-4"));
  assert.deepEqual(pill(), ["Issues", "3"], "the count is kept up to date with Dependencies showing too");
});

const READY = (name: string) => ({ ...ISSUE(name), state: { name: "Backlog", type: "backlog", position: 0 } });
/** What the panel last read of the repo, as main.js tells it. */
const SEEN = { space: "s1", repo: "/code/api", cards: [] as object[] };
/** Goes to Herdr's space `space`, whose repo the panel has read. */
const goTo = (space: string) => Object.assign(world, { space, kept: { ...world.kept, "hive-seen": { ...SEEN, space } } });

test("the section has the pills Dependencies, which is lit at the start, Issues and Agents, the first two each light and show their list, only Issues has a count while there are no cards, and none has a way to start an issue", async () => {
  newWorld({ kept: { ...TEAMS, "hive-seen": SEEN } });
  const { pick, answer, draw, head, texts } = await panel();
  const names = ["LAB-4", "LAB-3", "LAB-2", "LAB-1"];
  // LAB-4 is in the backlog, with no card and nothing that blocks it. LAB-3 is blocked by it, and LAB-1 is the parent of LAB-2.
  const issues = LISTS(READY("LAB-4"), ISSUE("LAB-3", "LAB-4"), { ...ISSUE("LAB-2"), parent: { id: "LAB-1" } }, ISSUE("LAB-1"));
  draw();
  await answer(issues);
  for (const [click, lit, list] of [[null, "Dependencies", "deps"], ["Issues", "Issues", "issues"], ["Dependencies", "Dependencies", "deps"]] as const) {
    if (click !== null) {
      pick(click);
      await answer(issues);
    }
    const shows = click === null ? "at the start" : `after a click on ${click}`;
    const { ids } = draw();
    assert.deepEqual(["deps", "issues"].filter((id) => ids.has(id)), [list], shows);
    assert.deepEqual(names.filter((name) => texts().includes(name)), names, shows);
    const pills = [...ids].filter(([id]) => String(id).startsWith("tab-"));
    assert.deepEqual(pills.map(([, pill]) => read(pill).texts.map(({ text }) => text)), [["Dependencies"], ["Issues", "4"], ["Agents"]], shows);
    assert.deepEqual(pills.filter(([, pill]) => pill.fill === "foreground").map(([id]) => id), [`tab-${lit}`], shows);
    assert.equal(head().padLeft, 12, shows);
    assert.deepEqual(texts().filter((text) => /^(Block\sChains|Ready to start|Start|Start all)$/.test(text)), [], shows);
  }
});

/** Each row is a way to clear the search, on the section as it was `drawn`. */
const CLEARS: [what: string, does: (drawn: ReturnType<typeof read>, cx: object) => void][] = [
  ["Escape", ({ ids }, cx) => ids.get("issues-search").keyDown({ key: "escape" }, cx)],
  ["×", ({ ids }, cx) => ids.get("issues-clear").click({}, cx)],
];
for (const [what, does] of CLEARS) {
  test(`${what} clears the search of the issues, in Dependencies and in Issues`, async () => {
    newWorld({ kept: { ...TEAMS, "hive-seen": SEEN } });
    const { pick, answer, draw, search, texts } = await panel();
    draw();
    await answer(OK("LAB-2", "LAB-1"));
    for (const name of ["Dependencies", "Issues"]) {
      pick(name);
      search("lab-2");
      assert.ok(!texts().includes("LAB-1"), name);
      const cx = context();
      does(draw(), cx);
      assert.equal(cx.notified, 1, name);
      assert.deepEqual([texts().includes("LAB-1"), draw().ids.has("issues-clear")], [true, false], name);
    }
  });
}

test("the Issues tab lists the issues by status, a parent as any other with its sub-issue under it, and a click on a row opens the issue in Linear", async () => {
  newWorld({ kept: { ...TEAMS, "hive-seen": SEEN } });
  const { pick, answer, draw, pill } = await panel();
  pick("Issues");
  await answer(LISTS(ISSUE("LAB-4", "LAB-3", "closed", "LAB-1"), { ...ISSUE("LAB-3"), parent: { id: "LAB-0" } }, ISSUE("LAB-2", "LAB-1"), READY("LAB-1"), ISSUE("LAB-0")));
  const { ids } = draw();
  const rows = (...names: string[]) => names.flatMap((name) => [name, `About ${name}`, "Todo"]);
  assert.deepEqual(read(ids.get("issues")).texts.map(({ text }) => text), ["Todo", ...rows("LAB-4", "LAB-2", "LAB-0", "LAB-3"), "Backlog", "LAB-1", "About LAB-1", "Backlog"]);
  assert.deepEqual(read(ids.get("issue-LAB-0")).texts.map(({ color }) => color), ["dim", "foreground", "muted"], "a parent isn't dulled");
  assert.deepEqual(pill(), ["Issues", "5"]);
  const opened: string[] = [];
  ids.get("issue-LAB-2").click({}, { open_url: (url: string) => opened.push(url) });
  assert.deepEqual(opened, ["https://linear.app/acme/issue/LAB-2"]);
});

/** An issue with the labels `labels`, as openIssues gives them. */
const LABELLED = (issue: object, ...labels: string[]) => ({ ...issue, labels });
/** A read of the issues of two spaces: LAB-4, in the backlog, is api's, and another space's issue, LAB-3, blocks it. LAB-2, in the backlog too, has no label, and LAB-1 only one of another group. */
const SPACES = LISTS(
  LABELLED({ ...READY("LAB-4"), blockers: [{ id: "LAB-3" }] }, "Space/api"),
  LABELLED(ISSUE("LAB-3"), "Space/web"),
  LABELLED(READY("LAB-2")),
  LABELLED(ISSUE("LAB-1"), "Area/ui"),
);

/** The panel, once it has read SPACES in the space s1 and draws `tab`, with the repo then read as `seen`. */
async function spacesPanel(seen: object, tab: string) {
  newWorld({ kept: { ...TEAMS, "hive-seen": { ...seen, space: "s1" } } });
  const made = await panel();
  made.pick(tab);
  await made.answer(SPACES);
  world.kept["hive-seen"] = seen;
  return made;
}

test("the Issues tab leaves out the issues of another space, and counts only those it lists", async () => {
  const { draw, pill } = await spacesPanel({ ...SEEN, label: "Space/api" }, "Issues");
  const listed = (id: string) => read(draw().ids.get(id)).texts.map(({ text }) => text);
  const rows = (name: string) => [name, `About ${name}`, "Backlog"];
  /** The row of an issue with no Space label, which says so. */
  const bare = (name: string, status = "Backlog") => [name, `About ${name}`, "no space", status];
  assert.deepEqual(listed("issues"), ["Todo", ...bare("LAB-1", "Todo"), "Backlog", ...rows("LAB-4"), ...bare("LAB-2")]);
  assert.deepEqual(pill(), ["Issues", "3"]);
});

test("the Dependencies tab, before Issues, places what the one read found as cards in columns by how many steps they wait, with another space's blocker, the free-standing ones under No relations, and the search that Issues had", async () => {
  newWorld({ kept: { ...TEAMS, "hive-seen": { ...SEEN, label: "Space/api" } } });
  const { minute, pick, answer, draw, search } = await panel();
  /** The texts of the graph itself, under the head. */
  const listed = () => read(draw().ids.get("deps")).texts.map(({ text }) => text);
  // LAB-5 waits for LAB-4, which waits for another space's LAB-3. LAB-2 and LAB-1 have no relations.
  const DEPS = LISTS(LABELLED(ISSUE("LAB-5", "LAB-4"), "Space/api"), LABELLED({ ...READY("LAB-4"), blockers: [{ id: "LAB-3" }] }, "Space/api"), LABELLED(ISSUE("LAB-3"), "Space/web"), LABELLED(READY("LAB-2")), LABELLED(ISSUE("LAB-1"), "Area/ui"));
  pick("Dependencies");
  await answer(DEPS);
  assert.deepEqual(listed(), ["Nothing blocks it", "Waits for 1 step", "Waits for 2 steps", "LAB-5", "Todo", "LAB-4", "Backlog", "LAB-3", "Todo", "No relations", "LAB-2", "Backlog", "LAB-1", "Todo"]);
  assert.deepEqual(read(draw().ids.get("tab-Dependencies")).texts.map(({ text }) => text), ["Dependencies"], "it has no count");
  const { ids } = draw();
  assert.deepEqual(read(ids.get("dep-LAB-4")).texts, [{ text: "LAB-4", color: "foreground" }, { text: "Backlog", color: "muted" }]);
  const names = ["LAB-5", "LAB-4", "LAB-3", "LAB-2", "LAB-1"];
  assert.deepEqual(names.map((name) => ids.get(`dep-${name}`).tip), ["About LAB-5", "About LAB-4", "About LAB-3\nOf the space web, not this one", "About LAB-2", "About LAB-1"]);
  const opened: string[] = [];
  for (const name of names) ids.get(`dep-${name}`).click({}, { open_url: (url: string) => opened.push(url) });
  assert.deepEqual(opened, names.map((name) => `https://linear.app/acme/issue/${name}`));

  pick("Issues");
  search("lab-4");
  assert.deepEqual(read(draw().ids.get("issues")).texts.map(({ text }) => text), ["Backlog", "LAB-4", "About LAB-4", "Backlog"]);
  pick("Dependencies");
  assert.deepEqual(listed(), ["Nothing blocks it", "Waits for 1 step", "LAB-4", "Backlog", "LAB-3", "Todo"], "what is typed stays, and keeps another space's blocker of what it finds");
  await answer(DEPS);
  search("lab-5");
  assert.deepEqual(listed(), ["Waits for 2 steps", "LAB-5", "Todo"], "a search moves no card to another column");
  search("no such issue");
  assert.ok(draw().texts.some(({ text, color }) => text === "No issue matches the search." && color === "muted"));
  search("");

  minute();
  await answer(NO_CONNECTION);
  const note = "Couldn't read the issues of LAB: Couldn't reach Linear. Check your connection, and try again.";
  assert.deepEqual(draw().texts.filter(({ text }) => text === note), [{ text: note, color: "ansi1" }]);
  assert.ok(listed().includes("LAB-5"), "what the last read found still shows");
  minute();
  await answer(LISTS());
  assert.deepEqual(draw().texts.filter(({ text }) => text === "LAB has no open issues."), [{ text: "LAB has no open issues.", color: "muted" }]);
  assert.deepEqual(listed(), []);
});

/** How a path is painted: its colour, how thick it is, and its dashes, or null when it is solid. */
type Stroke = [color: string, thick: number, dashes: number[] | null];
/** The stroke of a line by how its blocker stands, with no pointer on a card. */
const STROKES: Record<"stuck" | "worked" | "waits", Stroke> = { stuck: ["ansi1", 1.5, null], worked: ["accent", 2, null], waits: ["dim", 1.5, [4, 4]] };
/** How a relation looks whose blocker stands as `stands`: as it is by itself, `lit` as the pointer is on a card at one of its ends, or `faded` as it is on another. */
function looks(stands: keyof typeof STROKES, pointer: "none" | "lit" | "faded" = "none") {
  const [color, thick, dashes] = STROKES[stands];
  return { line: [color, pointer === "lit" ? thick + 0.5 : thick, dashes], chevron: [color, thick, null], opacity: pointer === "faded" ? 0.18 : 1 };
}
/** How the relation of the element `link` looks, as `looks` has it. */
function lookOf(link: any) {
  const { line, chevron, opacity } = relation(link);
  return { line: line.stroke, chevron: chevron.stroke, opacity };
}

/** A path that is painted, by its stroke and its points, in the pixels of the element that it is in. */
type Painted = { stroke: Stroke; points: number[][] };
/** The paths of `element`, called `what`, each painted over the whole of it. */
function paintedIn(element: any, what: string): Painted[] {
  return element.kids.map((box: any) => {
    const { atLeft, atTop, kids: [{ painted, path, whole }] } = box;
    // The box's own are looked for by name, since any name that isn't there reads as a method of the kit's.
    assert.deepEqual(
      { atLeft, atTop, apart: "apartFromFlow" in box, whole: "whole" in box, pathWhole: whole },
      { atLeft: 0, atTop: 0, apart: true, whole: true, pathWhole: true },
      `${what} is painted over the whole of its element`,
    );
    const part = (at: string) => {
      assert.match(at, /^[\d.]+%$/, "a place is a share of the element");
      return Number(at.slice(0, -1)) / 100;
    };
    return { stroke: [painted, path.thick, "dashes" in path ? path.dashes : null], points: path.through.map(([x, y]: [string, string]) => [part(x) * element.wide, part(y) * element.high]) };
  });
}

/** The two paths of a relation's element, its line and its chevron, and the element's opacity. */
function relation(link: any): { line: Painted; chevron: Painted; opacity: number | undefined } {
  const [line, chevron, ...more] = paintedIn(link, link.elementId);
  assert.ok(line !== undefined && chevron !== undefined, `${link.elementId} has a line and a chevron`);
  assert.equal(more.length, 0, `${link.elementId} has only a line and a chevron`);
  return { line, chevron, opacity: "alpha" in link ? link.alpha : undefined };
}

test("the Dependencies tab joins each blocker to what it blocks with a line that ends in a chevron, behind the cards, and none to a card that the search hides", async () => {
  newWorld({ kept: { ...TEAMS, "hive-seen": { ...SEEN, label: "Space/api" } } });
  const { pick, answer, draw, search } = await panel();
  // LAB-5 waits for LAB-4 and for another space's LAB-3, and LAB-4 for LAB-2.
  pick("Dependencies");
  const issues = [LABELLED(ISSUE("LAB-5", "LAB-4", "LAB-3"), "Space/api"), LABELLED(ISSUE("LAB-4", "LAB-2"), "Space/api"), LABELLED(ISSUE("LAB-3"), "Space/web"), LABELLED(ISSUE("LAB-2"), "Space/api")];
  await answer(LISTS(...issues));
  /** The ids of the graph's own elements, in the order they are drawn, and each element by its id. */
  const drawn = () => {
    const { ids } = draw();
    return { order: ids.get("deps").kids[0].kids.filter((kid: object) => "elementId" in kid).map(({ elementId }: { elementId: string }) => elementId) as string[], ids };
  };
  const { order, ids } = drawn();
  const links = ["link-LAB-4-LAB-5", "link-LAB-3-LAB-5", "link-LAB-2-LAB-4"];
  assert.deepEqual(order.filter((id) => id.startsWith("link-")), links);
  // Where graph.js puts them, which graph.test.ts checks.
  const graph = graphOf(issues, issues, "Space/api", 600) as unknown as { width: number; height: number; cards: { issue: { id: string }; left: number; top: number; width: number; height: number }[]; links: { from: string; to: string; points: number[][]; chevron: number[][] }[] };
  // The lines are worked out to the edges of these cards, so they join them only when what is painted is there too.
  const chart = ids.get("deps").kids[0];
  assert.deepEqual(["holds" in chart, chart.wide, chart.high], [true, graph.width, graph.height], "what the cards and lines are placed in is as big as the graph");
  assert.deepEqual(graph.cards.map(({ issue }) => issue.id), ["LAB-5", "LAB-4", "LAB-3", "LAB-2"]);
  for (const { issue, left, top, width, height } of graph.cards) {
    const card = ids.get(`dep-${issue.id}`);
    assert.deepEqual(["apartFromFlow" in card, card.atLeft, card.atTop, card.wide, card.high], [true, left, top, width, height], `${issue.id} is where its lines meet it`);
  }
  assert.deepEqual(graph.links.map(({ from, to, points }) => [`link-${from}-${to}`, points.length]), [[links[0], 2], [links[1], 26], [links[2], 13]], "one is straight, one has a curve on each side of a column that it skips, and one is a curve");
  for (const { from, to, points, chevron } of graph.links) {
    const id = `link-${from}-${to}`;
    const link = ids.get(id);
    assert.deepEqual(["apartFromFlow" in link, link.atLeft, link.atTop, link.wide, link.high], [true, 0, 0, graph.width, graph.height], `${id} is as big as the graph, and moves no card`);
    const painted = relation(link);
    /** To a millionth of a pixel, since the shares of the element that are painted are rounded. */
    const places = (some: number[][]) => some.map((point) => point.map((at) => at.toFixed(6)));
    assert.deepEqual(places(painted.line.points), places(points), `${id} goes through each point of its line`);
    assert.deepEqual(places(painted.chevron.points), places(chevron), `${id} ends in its chevron`);
  }
  assert.ok(order.indexOf(links.at(-1)!) < order.findIndex((id) => id.startsWith("dep-")), "the lines are behind the cards");

  search("lab-5");
  assert.deepEqual(drawn().order.filter((id) => id.startsWith("link-")), ["link-LAB-3-LAB-5"], "a card that the search hides has no line");
});

/** Each row is a blocker: the status of its card, or null when it has none, the type of its Linear status, and how the line that starts at it says that it stands. */
const BLOCKERS: [what: string, card: string | null, type: string, stands: keyof typeof STROKES][] = [
  ["a card that is Stuck, though Linear has it started", "Stuck", "started", "stuck"],
  ["a card that is Working, though Linear has it unstarted", "Working", "unstarted", "worked"],
  ["a card that is On PR, though Linear has it unstarted", "On PR", "unstarted", "worked"],
  ["no card and a started status", null, "started", "worked"],
  ["no card and an unstarted status", null, "unstarted", "waits"],
  ["no card and a backlog status", null, "backlog", "waits"],
  ["no card and a triage status", null, "triage", "waits"],
];
for (const [what, status, type, stands] of BLOCKERS) {
  test(`a line in Dependencies from a blocker with ${what} has the colour, thickness and dashes of "${stands}"`, async () => {
    // What it blocks has a card of its own, which says nothing of the line.
    const cards = [CARD("LAB-2", stands === "stuck" ? "Working" : "Stuck", 0), ...(status === null ? [] : [CARD("LAB-1", status, 0)])];
    newWorld({ kept: { ...TEAMS, "hive-seen": { ...SEEN, label: "Space/api", cards } } });
    const { pick, answer, draw } = await panel();
    pick("Dependencies");
    // Relations go by Linear's own ids, and the repo's cards by the identifiers.
    await answer(LISTS(LABELLED({ ...ISSUE("LAB-2", "id-1"), id: "id-2" }, "Space/api"), LABELLED({ ...ISSUE("LAB-1"), id: "id-1", state: { name: "Its status", type, position: 1 } }, "Space/api")));
    assert.deepEqual(lookOf(draw().ids.get("link-id-1-id-2")), looks(stands));
  });
}

test("pointing at a card in Dependencies lights it and the cards at the other ends of its lines in the accent colour, makes those lines thicker and fades the others, until the pointer leaves it", async () => {
  newWorld({ kept: { ...TEAMS, "hive-seen": { ...SEEN, label: "Space/api", cards: [CARD("LAB-4", "Working", 0, [])] } } });
  const { pick, answer, draw, point } = await panel();
  // LAB-5 waits for LAB-4, which is being worked on and waits for LAB-3. Apart from them, LAB-1 waits for LAB-2.
  pick("Dependencies");
  await answer(LISTS(...[ISSUE("LAB-5", "LAB-4"), ISSUE("LAB-4", "LAB-3"), ISSUE("LAB-3"), ISSUE("LAB-2"), ISSUE("LAB-1", "LAB-2")].map((issue) => LABELLED(issue, "Space/api"))));
  const cards = ["LAB-5", "LAB-4", "LAB-3", "LAB-2", "LAB-1"];
  const links = [["link-LAB-4-LAB-5", "worked"], ["link-LAB-3-LAB-4", "waits"], ["link-LAB-2-LAB-1", "waits"]] as const;
  /** The colours of each card, as its border and its identifier, and the look of each line with its chevron, by its id. */
  const colours = () => {
    const { ids } = draw();
    return Object.fromEntries([
      ...cards.map((name) => [`dep-${name}`, [ids.get(`dep-${name}`).edge, read(ids.get(`dep-${name}`)).texts[0]?.color]]),
      ...links.map(([id]) => [id, lookOf(ids.get(id))]),
    ]);
  };
  /** Those with what lights in `lit`, which has nothing while the pointer is on no card. */
  const expected = (...lit: string[]) => Object.fromEntries([
    ...cards.map((name) => [`dep-${name}`, lit.includes(`dep-${name}`) ? ["accent", "accent"] : ["border", "foreground"]]),
    ...links.map(([id, stands]) => [id, looks(stands, lit.length === 0 ? "none" : lit.includes(id) ? "lit" : "faded")]),
  ]);
  assert.deepEqual(colours(), expected(), "nothing lights or fades before the pointer is on a card");

  point("LAB-4", true);
  const middle = expected("dep-LAB-5", "dep-LAB-4", "dep-LAB-3", "link-LAB-4-LAB-5", "link-LAB-3-LAB-4");
  assert.deepEqual(colours(), middle, "the card, both of its lines and both cards at their ends light, and the line of the pair apart fades");
  const { ids } = draw();
  assert.deepEqual(read(ids.get("dep-LAB-4")).texts[1], { text: "Todo", color: "muted" }, "the status stays muted");
  assert.equal(ids.get("dep-LAB-4").tip, "About LAB-4", "the tooltip is as it was");
  const opened: string[] = [];
  ids.get("dep-LAB-4").click({}, { open_url: (url: string) => opened.push(url) });
  assert.deepEqual(opened, ["https://linear.app/acme/issue/LAB-4"], "a click on the lit card still opens it");

  point("LAB-4", false);
  assert.deepEqual(colours(), expected(), "all is as it was once the pointer leaves");

  point("LAB-4", true);
  const drawn = draw();
  point("LAB-5", true, drawn);
  point("LAB-4", false, drawn);
  assert.deepEqual(colours(), expected("dep-LAB-5", "dep-LAB-4", "link-LAB-4-LAB-5"), "leaving a card after coming onto another leaves the other lit");
  point("LAB-5", false);
  assert.deepEqual(colours(), expected());
});

test("pointing at a parent in Dependencies also lights the cards of its sub-issues that show, but no line for them, and pointing at a sub-issue doesn't light its parent", async () => {
  newWorld({ kept: { ...TEAMS, "hive-seen": { ...SEEN, label: "Space/api" } } });
  const { pick, answer, draw, point, search } = await panel();
  // LAB-6 blocks LAB-5, and has the sub-issues LAB-4, which blocks LAB-3, and LAB-2, which has no relations, as LAB-1 has none. Only LAB-4 and LAB-3 are about invoices.
  const SUB = (issue: object) => ({ ...issue, parent: { id: "LAB-6" } });
  const INVOICES = (issue: object) => ({ ...issue, title: "Send the invoices" });
  pick("Dependencies");
  await answer(LISTS(...[ISSUE("LAB-6"), ISSUE("LAB-5", "LAB-6"), SUB(INVOICES(ISSUE("LAB-4"))), INVOICES(ISSUE("LAB-3", "LAB-4")), SUB(ISSUE("LAB-2")), ISSUE("LAB-1")].map((issue) => LABELLED(issue, "Space/api"))));
  /** The colours of each card that shows, as its border and its identifier, and the look of each line with its chevron, by its id. */
  const colours = () => Object.fromEntries([...draw().ids].filter(([id]) => /^(dep|link)-LAB-/.test(String(id)))
    .map(([id, element]) => [id, String(id).startsWith("dep-") ? [element.edge, read(element).texts[0]?.color] : lookOf(element)]));
  /** Those with all six cards and the only two lines there are, with what lights in `lit`, which has nothing while the pointer is on no card. */
  const expected = (...lit: string[]) => Object.fromEntries([
    ...["LAB-6", "LAB-5", "LAB-4", "LAB-3", "LAB-2", "LAB-1"].map((name) => [`dep-${name}`, lit.includes(`dep-${name}`) ? ["accent", "accent"] : ["border", "foreground"]]),
    ...["link-LAB-6-LAB-5", "link-LAB-4-LAB-3"].map((id) => [id, looks("waits", lit.length === 0 ? "none" : lit.includes(id) ? "lit" : "faded")]),
  ]);
  assert.deepEqual(colours(), expected(), "nothing lights or fades before the pointer is on a card");

  point("LAB-6", true);
  assert.deepEqual(colours(), expected("dep-LAB-6", "dep-LAB-5", "link-LAB-6-LAB-5", "dep-LAB-4", "dep-LAB-2"), "both sub-issues light, and neither the line of one nor the card at its end does");
  search("lab-2");
  assert.deepEqual(colours(), { "dep-LAB-2": ["border", "foreground"] }, "a sub-issue isn't lit when the search hides its parent");
  search("invoices");
  assert.deepEqual(colours(), { "dep-LAB-4": ["border", "foreground"], "dep-LAB-3": ["border", "foreground"], "link-LAB-4-LAB-3": looks("waits") }, "no line fades when the search hides the card that the pointer is on");
  search("");
  point("LAB-6", false);
  assert.deepEqual(colours(), expected(), "all is as it was once the pointer leaves");

  point("LAB-4", true);
  assert.deepEqual(colours(), expected("dep-LAB-4", "dep-LAB-3", "link-LAB-4-LAB-3"), "a sub-issue lights its own line and the card at its end, and not its parent");
  point("LAB-4", false);
  point("LAB-2", true);
  assert.deepEqual(colours(), expected("dep-LAB-2"), "a sub-issue with no relations lights alone, and every line fades");
});

test("a legend under the chart of Dependencies, which doesn't scroll with it, names the three kinds of line, each with a sample, and isn't there when no line is", async () => {
  newWorld({ kept: { ...TEAMS, "hive-seen": { ...SEEN, label: "Space/api" } } });
  const { pick, answer, body, draw, minute, point, search } = await panel();
  /** The ids of what is in the body, from the top down. */
  const parts = () => body().kids.filter((kid: object) => "elementId" in kid).map(({ elementId }: { elementId: string }) => elementId);
  /** Whether `element`, or anything in it, has an opacity of its own. */
  const fades = (element: any): boolean => typeof element === "object" && ("alpha" in element || element.kids.some(fades));
  /** Each entry of the legend: the gap in it, the size of its sample, the sample's one path, and its words with their colour and size. */
  const entries = () => {
    const row = draw().ids.get("deps-legend");
    assert.ok(!fades(row), "nothing in it is faded");
    return row.kids.map((entry: any) => {
      const [sample, words, ...more] = entry.kids;
      assert.equal(more.length, 0, "an entry has only a sample and its words");
      return { apart: entry.apart, size: [sample.wide, sample.high], painted: paintedIn(sample, "a sample"), words: words.kids, color: words.color, textSize: words.textSize };
    });
  };
  const entry = (stands: keyof typeof STROKES, words: string) => ({ apart: 8, size: [22, 6], painted: [{ stroke: STROKES[stands], points: [[0, 3], [22, 3]] }], words: [words], color: "muted", textSize: 11 });
  const legend = [entry("worked", "blocker being worked on"), entry("stuck", "blocker stuck"), entry("waits", "blocker not started")];
  pick("Dependencies");
  // LAB-3 waits for LAB-2, and LAB-1 has no relations.
  await answer(LISTS(...[ISSUE("LAB-3", "LAB-2"), ISSUE("LAB-2"), ISSUE("LAB-1")].map((issue) => LABELLED(issue, "Space/api"))));
  assert.deepEqual(parts(), ["deps", "deps-legend"], "it is under the chart, not in it");
  const whole = body();
  const [chart, row] = whole.kids.filter((kid: object) => "elementId" in kid);
  assert.deepEqual([whole, chart, row].map((element) => ["scrollsX" in element, "scrollsY" in element]), [[false, false], [true, true], [false, false]], "only the chart scrolls, both ways");
  assert.ok("fixed" in row, "it doesn't shrink");
  assert.ok("wraps" in row, "it wraps in a narrow panel");
  assert.deepEqual(["apartAcross" in row && row.apartAcross, "apartDown" in row && row.apartDown], [22, 4], "its entries are as far apart as the design has them, and its lines closer");
  assert.deepEqual(entries(), legend);
  for (const name of ["LAB-2", "LAB-1"]) {
    point(name, true);
    assert.deepEqual(entries(), legend, `the pointer on ${name} changes nothing in it`);
    point(name, false);
  }

  search("lab-3");
  assert.deepEqual(parts(), ["deps"], "a search that leaves no line leaves no legend");
  search("");
  assert.deepEqual(parts(), ["deps", "deps-legend"]);
  minute();
  await answer(LISTS(LABELLED(ISSUE("LAB-2"), "Space/api"), LABELLED(ISSUE("LAB-1"), "Space/api")));
  assert.deepEqual(parts(), ["deps"], "nor is it there with only issues that have no relations");
});

/** A card of the repo, for the issue `id`, on the step `at` of `steps`. */
const CARD = (id: string, status: string, at: number, steps = ["plan", "build", "review", "pr"]) => ({ id, title: `About ${id}`, folder: `/code/api-worktrees/${id}`, status, steps, at, since: 0, cost: null });
/** LAB-5 waits for LAB-4, which waits for another space's LAB-3. LAB-2 and LAB-1 have no relations. */
const DEPENDS = LISTS(LABELLED(ISSUE("LAB-5", "LAB-4"), "Space/api"), LABELLED(ISSUE("LAB-4", "LAB-3"), "Space/api"), LABELLED(ISSUE("LAB-3"), "Space/web"), LABELLED(ISSUE("LAB-2"), "Space/api"), LABELLED(ISSUE("LAB-1"), "Space/api"));

test("a Dependencies card of an issue with a card shows a rectangle for each of its steps under its status, and names the step in its tooltip, and one with no card or no steps shows none", async () => {
  const cards = [CARD("LAB-4", "Working", 1), CARD("LAB-5", "Stuck", 4), CARD("LAB-3", "Asking", 0), CARD("LAB-2", "Working", 0, [])];
  newWorld({ kept: { ...TEAMS, "hive-seen": { ...SEEN, label: "Space/api", cards } } });
  const { pick, answer, draw } = await panel();
  pick("Dependencies");
  await answer(DEPENDS);
  const { ids } = draw();

  const steps = ids.get("dep-steps-LAB-4");
  assert.ok(steps !== undefined, "LAB-4 has a row of steps");
  assert.deepEqual(read(steps).fills, ["dim", "working", "border", "border"]);
  assert.deepEqual(steps.kids.map(({ wide, high }: { wide: number; high: number }) => [wide, high]), [[10, 4], [10, 4], [10, 4], [10, 4]]);
  const card = ids.get("dep-LAB-4");
  assert.deepEqual(read(card).texts, [{ text: "LAB-4", color: "foreground" }, { text: "Todo", color: "muted" }]);
  assert.equal(card.kids.indexOf(steps), 2, "the steps are under the status");
  assert.deepEqual(read(ids.get("dep-steps-LAB-3")).fills, ["blocked", "border", "border", "border"], "the step it is on has the colour of its status");

  for (const [name, tip] of [
    ["LAB-4", "About LAB-4\nOn build, step 2 of 4"],
    ["LAB-5", "About LAB-5\nPast all 4 steps"],
    ["LAB-3", "About LAB-3\nOn plan, step 1 of 4\nOf the space web, not this one"],
    ["LAB-2", "About LAB-2"],
    ["LAB-1", "About LAB-1"],
  ]) assert.equal(ids.get(`dep-${name}`).tip, tip, name);
  assert.deepEqual([...ids.keys()].filter((id) => String(id).startsWith("dep-steps-")), ["dep-steps-LAB-5", "dep-steps-LAB-4", "dep-steps-LAB-3"], "an issue with no card, or whose card has no steps, has none");
});

test("the Dependencies cards are 64 high when they show their steps and 48 when they don't, as wide and in the same columns, and what is under them moves down", async () => {
  const places = async (cards: object[]) => {
    newWorld({ kept: { ...TEAMS, "hive-seen": { ...SEEN, label: "Space/api", cards } } });
    const { pick, answer, draw } = await panel();
    pick("Dependencies");
    await answer(DEPENDS);
    const { ids } = draw();
    return ["LAB-5", "LAB-4", "LAB-3", "LAB-2", "LAB-1"].map((name) => {
      const { atLeft, atTop, wide, high } = ids.get(`dep-${name}`);
      return { name, atLeft, atTop, wide, high };
    });
  };
  const without = await places([]);
  const withSteps = await places(["LAB-5", "LAB-4", "LAB-3", "LAB-2", "LAB-1"].map((name) => CARD(name, "Working", 1, ["plan", "build", "review", "pr", "one", "two", "three", "four", "five", "six"])));
  // LAB-2 and LAB-1 are under No relations, below the graph, which is as much higher as its cards are.
  assert.deepEqual(withSteps, without.map((place) => ({ ...place, high: 64, atTop: place.atTop + (["LAB-2", "LAB-1"].includes(place.name) ? 16 : 0) })));
  assert.deepEqual(await places([CARD("LAB-4", "Working", 0, []), CARD("LAB-2", "Working", 0, [])]), without, "a card of the repo with no steps makes none taller");
  assert.ok(without.every(({ atLeft, atTop, wide, high }) => typeof atLeft === "number" && typeof atTop === "number" && wide === 112 && high === 48), "each is 112 wide and 48 high, at a place of its own");
});

/** The issue with sub-issues of the status types `types`, none of them trashed, as openIssues gives them. */
const PARENT = (issue: object, ...types: string[]) => ({ ...issue, subIssues: types.map((type) => ({ type, trashed: false })) });

test("a parent's card in Dependencies says how many of its sub-issues are done in place of its status, which its tooltip gives with all the counts, and has a bar for each under that in place of any steps", async () => {
  const cards = [CARD("LAB-2", "Working", 1), CARD("LAB-1", "Working", 1)];
  newWorld({ kept: { ...TEAMS, "hive-seen": { ...SEEN, label: "Space/api", cards } } });
  const { pick, answer, draw } = await panel();
  pick("Dependencies");
  await answer(LISTS(
    LABELLED(PARENT(ISSUE("LAB-2", "LAB-1"), "backlog", "completed", "canceled", "started", "unstarted", "completed", "triage"), "Space/api"),
    LABELLED(PARENT(ISSUE("LAB-1"), "completed", "completed"), "Space/web"),
  ));
  const { ids } = draw();
  assert.deepEqual(read(ids.get("dep-LAB-2")).texts, [{ text: "LAB-2", color: "foreground" }, { text: "2/6 sub-issues", color: "muted" }]);
  assert.deepEqual(read(ids.get("dep-LAB-1")).texts, [{ text: "LAB-1", color: "foreground" }, { text: "2/2 sub-issues", color: "muted" }]);
  assert.equal(ids.get("dep-LAB-2").tip, "About LAB-2\nTodo\nhive builds its sub-issues, not this issue: 2 done, 1 in progress, 3 not started");
  assert.equal(ids.get("dep-LAB-1").tip, "About LAB-1\nTodo\nhive builds its sub-issues, not this issue: 2 done, 0 in progress, 0 not started\nOf the space web, not this one");
  assert.deepEqual([...ids.keys()].filter((id) => String(id).startsWith("dep-steps-")), [], "also when the issue has a card with steps");
  const bars = ids.get("dep-subs-LAB-2");
  assert.ok(bars !== undefined, "LAB-2 has a row of bars");
  assert.equal(ids.get("dep-LAB-2").kids.indexOf(bars), 2, "the bars are under the line that counts them");
  assert.deepEqual(read(bars).fills, ["dim", "dim", "working", "border", "border", "border"]);
  assert.ok(bars.kids.every(({ wide, high }: { wide: number; high: number }) => wide === 10 && high === 4), "each is as big as a step's");
  assert.deepEqual(read(ids.get("dep-subs-LAB-1")).fills, ["dim", "dim"]);
});

/** Each row is what bars a card has, the id of their row, what makes its issue such a one, the repo's cards, how many issues block it, and how high that makes it. */
const ROOM: [what: string, bars: string, made: (issue: object) => object, cards: object[], lines: number, high: number][] = [
  ["steps and one line", "dep-steps-LAB-9", (issue) => issue, [CARD("LAB-9", "Working", 1)], 1, 64],
  ["steps and more lines than fit", "dep-steps-LAB-9", (issue) => issue, [CARD("LAB-9", "Working", 1)], 6, 112],
  ["sub-issues and one line", "dep-subs-LAB-9", (issue) => PARENT(issue, "started"), [], 1, 64],
  ["sub-issues and more lines than fit", "dep-subs-LAB-9", (issue) => PARENT(issue, "started"), [], 6, 112],
];
for (const [what, bars, made, cards, lines, high] of ROOM) {
  test(`a Dependencies card with ${what} has at least 8 pixels free between its bars and its bottom border`, async () => {
    newWorld({ kept: { ...TEAMS, "hive-seen": { ...SEEN, label: "Space/api", cards } } });
    const { pick, answer, draw } = await panel();
    pick("Dependencies");
    const blockers = Array.from({ length: lines }, (_, at) => `LAB-${at + 1}`);
    await answer(LISTS(...[made(ISSUE("LAB-9", ...blockers)), ...blockers.map((name) => ISSUE(name))].map((issue) => LABELLED(issue, "Space/api"))));
    const { ids } = draw();
    const card = ids.get("dep-LAB-9");
    assert.equal(card.high, high);
    const [identifier, status, row, ...more] = card.kids;
    assert.deepEqual([row.elementId, more.length], [bars, 0], "the bars are the last in the card");
    const heights = [identifier.high, status.high, row.padTop, row.kids[0].high];
    assert.ok(heights.every((one) => typeof one === "number"), "all that is in the card has a height of its own");
    // What else would take room up or down, or move the bars off the middle, by the names that the stand-in kit keeps it under.
    const spacing = [...["apart", "apartDown", "padTop", "padBottom"].filter((name) => name in card).map((name) => `card ${name}`), ...["padBottom", "high"].filter((name) => name in row).map((name) => `bars ${name}`)];
    assert.deepEqual(spacing, [], "nothing else in the card takes room up or down");
    // Its border, a pixel at each edge, is part of its height, and what is in it is in the middle.
    assert.equal("centred" in card, true);
    const free = (card.high - 2 - heights.reduce((sum, one) => sum + one, 0)) / 2;
    assert.ok(free >= 8, `${free} are free`);
  });
}

test("a parent's card in Dependencies is 64 high, and what is under it moves down, and an issue whose sub-issues are all trashed, cancelled or duplicates is a card as before", async () => {
  const drawn = async (parent: (issue: object) => object, none: (issue: object) => object) => {
    newWorld({ kept: { ...TEAMS, "hive-seen": { ...SEEN, label: "Space/api", cards: [CARD("LAB-3", "Working", 1)] } } });
    const { pick, answer, draw } = await panel();
    pick("Dependencies");
    // LAB-4 waits for LAB-3, which waits for LAB-2 and for LAB-0, which is under LAB-2. LAB-1, a sub-issue of LAB-2, has no relations.
    await answer(LISTS(...[ISSUE("LAB-4", "LAB-3"), none(ISSUE("LAB-3", "LAB-2", "LAB-0")), parent(ISSUE("LAB-2")), ISSUE("LAB-0"), { ...ISSUE("LAB-1"), parent: { id: "LAB-2" } }].map((issue) => LABELLED(issue, "Space/api"))));
    const { ids } = draw();
    const places = ["LAB-4", "LAB-3", "LAB-2", "LAB-0", "LAB-1"].map((name) => {
      const { atLeft, atTop, wide, high } = ids.get(`dep-${name}`);
      return { name, atLeft, atTop, wide, high };
    });
    const card = ids.get("dep-LAB-3");
    const rows = [...ids.keys()].filter((id) => String(id).startsWith("dep-subs-")).map((id) => [id, ids.get(id).kids.length]);
    return { rows, drawing: { places, card: { texts: read(card).texts, tip: card.tip, steps: read(ids.get("dep-steps-LAB-3")).fills } } };
  };
  const { rows: none, drawing: before } = await drawn((issue) => issue, (issue) => issue);
  // LAB-2 has more bars than fit in its card.
  const { rows, drawing: after } = await drawn((issue) => PARENT(issue, ...Array(12).fill("backlog")), (issue) => ({ ...issue, subIssues: [{ type: "started", trashed: true }, { type: "canceled", trashed: false }, { type: "duplicate", trashed: false }] }));
  assert.deepEqual([none, rows], [[], [["dep-subs-LAB-2", 12]]], "only the parent has bars");
  assert.deepEqual(before.places.map(({ high }) => high), [48, 64, 48, 48, 48], "only LAB-3, which has steps, is taller without them");
  const moved = before.places.map((place) => ({ ...place, high: place.name === "LAB-2" ? 64 : place.high, atTop: place.atTop + (["LAB-0", "LAB-1"].includes(place.name) ? 16 : 0) }));
  assert.deepEqual(after, { ...before, places: moved });
  assert.deepEqual(after.card, { texts: [{ text: "LAB-3", color: "foreground" }, { text: "Todo", color: "muted" }], tip: "About LAB-3\nOn build, step 2 of 4", steps: ["dim", "working", "border", "border"] });
});

test("the Issues tab tags each issue with no Space label, and says that the watch won't start it from Todo until it has the space's", async () => {
  const { draw } =await spacesPanel({ ...SEEN, label: "Space/api" }, "Issues");
  const TIP = "The watch won't start it from Todo until it has the label Space/api";
  const tags = (...keys: string[]) => {
    const { ids } = draw();
    return keys.map((key) => {
      const tag = ids.get(`issue-no-space-${key}`);
      assert.ok(tag !== undefined, `there is a tag on ${key}`);
      return [read(tag).texts.map(({ text }) => text), tag.tip];
    });
  };
  /** The ids of the tags on the issues that have a Space label. */
  const others = () => [...draw().ids.keys()].filter((id) => /^issue-no-space-LAB-[34]$/.test(String(id)));
  assert.deepEqual(tags("LAB-2", "LAB-1"), [[["no space"], TIP], [["no space"], TIP]]);
  assert.deepEqual(others(), []);
});

/** Each row is what was read of the repo when the space's label can't be told. */
const UNKNOWN: [what: string, seen: object][] = [
  ["the repo is in no space, or in several", { ...SEEN, label: null }],
  ["what was read is of the space you just left", { ...SEEN, space: "s2", label: "Space/api" }],
];
for (const [what, seen] of UNKNOWN) {
  test(`the Issues tab lists every issue, and tags none as having no space, when ${what}`, async () => {
    const { texts, pill, draw } = await spacesPanel(seen, "Issues");
    assert.ok(["LAB-4", "LAB-3", "LAB-2", "LAB-1"].every((name) => texts().includes(name)));
    assert.deepEqual([...draw().ids.keys()].filter((id) => String(id).startsWith("issue-no-space-")), []);
    assert.deepEqual(pill(), ["Issues", "4"]);
  });
}

test("in Issues, a long number shows whole, in a column as wide as it needs, and a short one lines up with it", async () => {
  newWorld({ kept: { ...TEAMS, "hive-seen": SEEN } });
  const { pick, answer, draw } = await panel();
  const numberWidth = await numberWidthOf();
  pick("Issues");
  await answer(OK("LAB-12345", "LAB-9"));
  const { ids } = draw();
  const [long, short] = [ids.get("issue-id-LAB-12345"), ids.get("issue-id-LAB-9")];
  assert.deepEqual(read(long).texts.map(({ text }) => text), ["LAB-12345"]);
  assert.deepEqual(read(short).texts.map(({ text }) => text), ["LAB-9"]);
  assert.equal(long.wide, numberWidth(["LAB-12345"]));
  assert.ok(long.wide > 64, "wider than the column that would cut it off");
  assert.equal(short.wide, long.wide, "the numbers line up");
});

test("the number column is as wide as the longest number needs, in the monospace font, and none without numbers", async () => {
  fakeHerdr();
  const numberWidth = await numberWidthOf();
  const nine = numberWidth(["LAB-12345"]);
  const rows: [identifiers: (string | null)[], width: number][] = [
    [[], 0],
    [[null], 0],
    [["LAB-9"], Math.ceil(5 * 0.6 * 12) + 2],
    [["LAB-984", "LAB-12345"], nine],
    [[null, "LAB-12345", "LAB-1"], nine],
  ];
  for (const [identifiers, width] of rows) assert.equal(numberWidth(identifiers), width, JSON.stringify(identifiers));
  assert.equal(nine, Math.ceil(9 * 0.6 * 12) + 2);
});

/** What the panel last read in the folder of the space shop, whose repos are api, which is linked as api-too as well, and web, of the teams LAB and WEB. */
const SHOP = {
  ...SEEN, repo: null, label: "Space/shop", noRepo: "The space /s/shop has more than one repo.",
  repos: [{ name: "api", folder: "/code/api" }, { name: "web", folder: "/code/web" }],
  across: { folder: "/s/shop", teams: ["LAB", "WEB"], repos: [{ name: "api", folder: "/code/api", links: ["api", "api-too"] }, { name: "web", folder: "/code/web", links: ["web"] }], unread: [] as object[] },
};

test("in the folder of a space with several repos, when the team of one can't be told, the tabs say which and why in red, read no others' issues, and keep what the last read found", async () => {
  const broken = { ...SHOP, across: { ...SHOP.across, teams: ["LAB"], unread: [{ name: "web", why: "hive.yaml isn't YAML" }] } };
  const note = { text: "Couldn't tell which Linear team web names, so no issues are read: hive.yaml isn't YAML", color: "ansi1" };
  for (const kept of [TEAMS, {}]) {
    newWorld({ kept: { ...kept, "hive-seen": broken } });
    const { minute, pick, draw, pill } = await panel();
    for (const tab of ["Dependencies", "Issues"]) {
      pick(tab);
      assert.deepEqual(draw().texts.filter(({ color }) => color === "ansi1"), [note], tab);
      assert.ok(!draw().texts.some(({ text }) => text.startsWith("This space has no Linear team")), tab);
    }
    minute();
    assert.deepEqual([world.asked.length, pill()], [0, ["Issues"]], "with nothing of api's shown as if that were all");
  }

  newWorld({ kept: { ...TEAMS, "hive-seen": SHOP } });
  const { minute, pick, answer, draw, texts } = await panel();
  pick("Issues");
  world.kept["hive-seen"] = broken; // While the read is under way.
  await answer(OK("LAB-1", "WEB-1"));
  assert.ok(draw().texts.some(({ text, color }) => text === note.text && color === note.color));
  assert.ok(texts().includes("LAB-1") && texts().includes("WEB-1"));
  minute();
  assert.equal(world.asked.length, 1);
  world.kept["hive-seen"] = { ...broken, across: { ...broken.across, folder: "/s/other" } };
  assert.ok(!texts().includes("WEB-1"), "they aren't another space's");

  world.kept["hive-seen"] = SHOP;
  assert.ok(texts().includes("WEB-1") && !texts().includes(note.text));
  minute();
  assert.equal(world.asked.length, 2, "it is read again once every team can be told");
});

test("in the folder of a space with several repos, the issues of every repo's team are read at once, and with no team there, those of the team in the settings", async () => {
  newWorld({ kept: { ...TEAMS, "hive-seen": SHOP } });
  const { minute, pick, answer, pill, texts } = await panel();
  const keys = () => world.asked.map(([, args]: [string, string[]]) => args.slice(1));
  pick("Issues");
  assert.deepEqual(keys(), [["LAB", "WEB"]]);
  assert.ok(texts().includes("Reading the open issues of LAB and WEB."));
  await answer(LISTS(LABELLED(ISSUE("WEB-1"), "Space/shop"), LABELLED(ISSUE("LAB-2"), "Space/other"), LABELLED(ISSUE("LAB-1"))));
  assert.deepEqual(pill(), ["Issues", "2"], "another space's is left out");
  assert.ok(texts().includes("WEB-1") && texts().includes("LAB-1"));

  minute();
  await answer({ code: 1, stdout: "", stderr: "Error: WEB: Linear refused the key\n" });
  assert.ok(texts().includes("Couldn't read the issues of LAB and WEB: WEB: Linear refused the key"));
  assert.ok(texts().includes("WEB-1"), "what the last read found still shows");

  world.asked = [];
  world.kept["hive-seen"] = { ...SHOP, across: { ...SHOP.across, teams: [] } };
  assert.deepEqual(pill(), ["Issues"], "they are of other teams");
  assert.deepEqual(keys(), [["LAB"]]);
  await answer(OK("LAB-1"));
  assert.deepEqual(pill(), ["Issues", "1"]);

  world.asked = [];
  world.kept["hive-seen"] = { ...SHOP, space: "s2" }; // Just after you came from that space.
  assert.deepEqual(pill(), ["Issues", "1"]);
  assert.deepEqual(keys(), [], "the teams of the space before aren't this one's");
});

test("when a later look at a space with several repos fails, its teams, repos and folder stay as they were", async () => {
  newWorld({});
  fakeHerdr();
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const cx = context();
  (new Hive() as any).init({}, cx);
  onlyCards();
  const settled = () => new Promise((resolve) => setImmediate(resolve));
  const { space: _space, ...read } = SHOP;
  world.reads.shift()({ code: 0, stdout: JSON.stringify({ ...read, space: "/s/shop" }), stderr: "" });
  await settled();
  assert.deepEqual(world.kept["hive-seen"], { ...read, hiveSpace: "/s/shop", space: "s1" });
  cx.timers.find(({ ms }: { ms: number }) => ms === 5000).tick(context());
  world.reads.shift()({ code: 1, stdout: "", stderr: "Error: broken\n" });
  await settled();
  world.reads.shift()({ code: 1, stdout: "", stderr: "Error: broken\n" }); // The look at what is of no repo.
  await settled();
  const { problem, across, label } = world.kept["hive-seen"] as any;
  assert.deepEqual([problem, across, label], ["Error: broken", SHOP.across, "Space/shop"]);
});

/** Each row is the Herdr space's folder, the folder of the terminal in its active tab and of the one in its other tab, and the folders that cards.ts is given. */
const GIVEN: [what: string, folder: string | undefined, near: string, far: string, given: string[]][] = [
  ["the terminals are elsewhere", "/s/shop", "/code/api", "/code/web", ["/code/api", "/code/web", "/s/shop"]],
  ["the nearest terminal is in that folder too", "/s/shop", "/s/shop", "/code/web", ["/s/shop", "/code/web", "/s/shop"]],
  ["both terminals are in one folder", "/s/shop", "/code/api", "/code/api", ["/code/api", "/s/shop"]],
  ["the Herdr space has no folder", undefined, "/code/api", "/s/shop", ["/code/api", "/s/shop", ""]],
];
for (const [what, folder, near, far, given] of GIVEN) {
  test(`the panel gives cards.ts the terminals' folders, the nearest first, and the Herdr space's own last, when ${what}`, async () => {
    const tabs = [{ id: "t1", name: "far", active: false }, { id: "t2", name: "near", active: true }];
    newWorld({ spaces: [{ id: "s1", name: "shop", active: true, folder, tabs }], panes: [{ pane: "p1", tab: "t1", cwd: far }, { pane: "p2", tab: "t2", cwd: near }] });
    fakeHerdr();
    const Hive = (await import("../../herdr/mods/hive/main.js")).default;
    (new Hive() as any).init({}, context());
    const asked = world.asked.map(([, args]: [string, string[]]) => args).find(([file]: string[]) => file!.endsWith("/cards.ts"));
    assert.deepEqual(asked.slice(1), given);
  });
}

/** Each row is the labels of an issue in the space of SHOP, and what its row's Tag says, and in which colour. */
const REPO_TAGS: [name: string, labels: string[], says: string, color: string][] = [
  ["LAB-1", ["Space/shop", "Repo/web"], "web", "muted"],
  ["LAB-2", ["Space/shop", "Repo/api-too"], "api", "muted"],
  ["LAB-3", ["Space/shop", "Repo/docs"], "docs", "muted"],
  ["LAB-4", ["Space/shop", "Area/web"], "no repo", "blocked"],
];

test("in the folder of a space with several repos, each row of Issues has its issue's repo as a Tag, by the repo's first link, or no repo in the colour of a warning", async () => {
  newWorld({ kept: { ...TEAMS, "hive-seen": SHOP } });
  const { pick, answer, draw } = await panel();
  const issues = LISTS(
    ...REPO_TAGS.map(([name, labels]) => LABELLED(READY(name), ...labels)),
    LABELLED(ISSUE("LAB-7")),
  );
  const shows = (id: string, says: string, color: string) => {
    const tag = draw().ids.get(`issue-repo-${id}`);
    assert.ok(tag !== undefined, `the row ${id} has a Tag`);
    assert.deepEqual([read(tag).texts, tag.high, tag.fill, tag.edge], [[{ text: says, color }], 18, "surface", "border"], id);
  };
  pick("Issues");
  await answer(issues);
  for (const [name, , says, color] of REPO_TAGS) shows(name, says, color);
  assert.deepEqual(read(draw().ids.get("issue-LAB-7")).texts.map(({ text }) => text), ["LAB-7", "About LAB-7", "no repo", "no space", "Todo"]);

  world.kept["hive-seen"] = { ...SEEN, label: "Space/shop" };
  assert.deepEqual([...draw().ids.keys()].filter((id) => String(id).startsWith("issue-repo-")), [], "in one repo there is none");
});

/** A group of the read for ALL, as overviewOfGroups gives it: the hive space `spaceName` in the Herdr space `herdrSpace`, whose repos name `teams`. */
const GROUP = (herdrSpace: string, spaceName: string | null, teams: string[], links: object[] | null = null) => ({ herdrSpace, spaceName, labels: [], teams, links });
/** The space api with one repo, of the team LAB, and the space shop, whose repos are those of SHOP, of the team PHY. */
const TWO_SPACES = [GROUP("s1", "api", ["LAB"]), GROUP("s2", "shop", ["PHY"], SHOP.across.repos)];
/** What is kept with ALL chosen in the space s1, once `groups` were read. The space s1 alone names no team, so that no issues are read for it beside those of ALL, unless one is set for it. */
const EVERY = (groups: object[], more: object = {}) => ({
  "hive-seen": { ...SEEN, label: "Space/api" },
  "hive-all-spaces": { space: "s1", choice: 0.5 },
  "hive-seen-all": { groups, cards: [], reads: [], unread: [], teamsUnread: [], names: { s1: "one", s2: "two" }, away: [], ...more },
});
/** The teams that each read of issues was given. */
const teamsAsked = () => world.asked.map(([, args]: [string, string[]]) => args.slice(1));
/** The open issues of LAB and PHY: LAB-3 is of the space api and waits for PHY-2, which is of shop, as PHY-1 is. LAB-2 is of a space that isn't read, and LAB-1 of none. */
const OF_TWO = LISTS(
  LABELLED(ISSUE("PHY-2"), "Space/shop", "Repo/api-too"),
  LABELLED(ISSUE("PHY-1"), "Space/shop"),
  LABELLED(ISSUE("LAB-3", "PHY-2"), "Space/api", "Repo/site"),
  LABELLED(ISSUE("LAB-2"), "Space/other"),
  LABELLED(ISSUE("LAB-1"), "Area/ui"),
);

test("with ALL chosen, Issues lists the open issues of two spaces' teams from one read, also those of any other space, each with its space's Tag before its repo's, counts them all, finds them by their space, and reads them again every minute and on a click", async () => {
  newWorld({ kept: EVERY(TWO_SPACES) });
  const { minute, pick, answer, draw, pill, search, texts } = await panel();
  pick("Issues");
  assert.deepEqual(teamsAsked(), [["LAB", "PHY"]]);
  assert.ok(texts().includes("Reading the open issues of LAB and PHY."));
  await answer(OF_TWO);
  const listed = () => read(draw().ids.get("issues")).texts.map(({ text }) => text);
  const row = (name: string, ...tags: string[]) => [name, `About ${name}`, ...tags, "Todo"];
  assert.deepEqual(listed(), ["Todo", ...row("PHY-2", "shop", "api"), ...row("PHY-1", "shop", "no repo"), ...row("LAB-3", "api", "site"), ...row("LAB-2", "other"), ...row("LAB-1", "no space")]);
  assert.deepEqual(pill(), ["Issues", "5"]);

  search("SHOP phy-1");
  assert.deepEqual(listed(), ["Todo", ...row("PHY-1", "shop", "no repo")]);
  search("other");
  assert.deepEqual(listed(), ["Todo", ...row("LAB-2", "other")]);
  search("");

  minute();
  await answer(NO_CONNECTION);
  assert.ok(texts().includes("Couldn't read the issues of LAB and PHY: Couldn't reach Linear. Check your connection, and try again."));
  assert.ok(texts().includes("PHY-1"), "what the last read found still shows");
  pick("Dependencies");
  await answer(OF_TWO);
  assert.deepEqual(teamsAsked(), [["LAB", "PHY"], ["LAB", "PHY"], ["LAB", "PHY"]]);
});

/** Each row is the teams that the repos of the spaces s1 and s2 name, those set in the settings, and the teams of each read: that of the space you are in alone, when it has a team, and that of ALL. */
const ALL_TEAMS: [what: string, one: string[], two: string[], set: object, reads: string[][]][] = [
  ["a space whose repos name none has one set", ["LAB"], [], { s2: "OPS" }, [["LAB", "OPS"]]],
  ["a space whose repos name one has another set", ["LAB"], ["PHY"], { s2: "OPS" }, [["LAB", "PHY"]]],
  ["both spaces name the same teams", ["LAB", "PHY"], ["PHY", "LAB"], {}, [["LAB", "PHY"]]],
  ["the team that one names is set for the other", ["LAB"], [], { s2: "LAB" }, [["LAB"]]],
  ["the space you are in has one set", [], ["PHY"], { s1: "OPS" }, [["OPS"], ["OPS", "PHY"]]],
  ["neither has one", [], [], {}, []],
];
for (const [what, one, two, set, reads] of ALL_TEAMS) {
  test(`with ALL chosen, when ${what}, the teams that are read are ${JSON.stringify(reads)}`, async () => {
    newWorld({ kept: { ...EVERY([GROUP("s1", "api", one), GROUP("s2", "shop", two)]), "hive-teams": set } });
    const { draw, texts } = await panel();
    draw();
    assert.deepEqual(teamsAsked(), reads);
    assert.equal(texts().some((text) => text.startsWith("None of the spaces on this computer has a Linear team.")), reads.length === 0);
  });
}

test("with ALL chosen, Dependencies draws the line from a blocker of one space and team to the issue that it blocks in another, and pointing at a card names its space", async () => {
  newWorld({ kept: EVERY(TWO_SPACES) });
  const { answer, draw } = await panel();
  draw();
  await answer(OF_TWO);
  const { ids } = draw();
  assert.deepEqual([...ids.keys()].filter((id) => /^(link|dep)-(LAB|PHY)-/.test(String(id))).sort(), ["dep-LAB-1", "dep-LAB-2", "dep-LAB-3", "dep-PHY-1", "dep-PHY-2", "link-PHY-2-LAB-3"]);
  assert.deepEqual(["PHY-2", "LAB-3", "LAB-1"].map((name) => ids.get(`dep-${name}`).tip), [
    "About PHY-2\nOf the space shop",
    "About LAB-3\nOf the space api",
    "About LAB-1\nOf no space: no watch starts it from Todo until it has the label of its space",
  ]);
});

test("with ALL chosen, an issue with a card in a space that isn't the active one is marked and has its card's steps, and the tag no space names no label", async () => {
  newWorld({ kept: EVERY(TWO_SPACES, { cards: [{ ...CARD("PHY-1", "Working", 1), herdrSpace: "s2", spaceName: "shop", repo: "web" }] }) });
  const { pick, answer, draw } = await panel();
  pick("Dependencies");
  await answer(OF_TWO);
  const starting = (start: string) => [...draw().ids.keys()].filter((id) => String(id).startsWith(start));
  assert.deepEqual(starting("dep-steps-"), ["dep-steps-PHY-1"]);
  assert.equal(draw().ids.get("dep-PHY-1").tip, "About PHY-1\nOn build, step 2 of 4\nOf the space shop");
  pick("Issues");
  assert.deepEqual([starting("issue-card-"), starting("issue-no-space-")], [["issue-card-PHY-1"], ["issue-no-space-LAB-1"]]);
  assert.equal(draw().ids.get("issue-card-PHY-1").tip, "It has a card already");
  assert.equal(draw().ids.get("issue-no-space-LAB-1").tip, "No watch starts it from Todo until it has the label of its space");
});

test("with ALL chosen, while the team of a repo of any space can't be told, nothing is read, and both lists say which space and repo, and why, over what was last read", async () => {
  const shut = EVERY(TWO_SPACES, { teamsUnread: [{ herdrSpace: "s2", repo: "docs", why: "It is shut." }] });
  const note = { text: "Couldn't tell which Linear team docs in shop names, so no issues are read: It is shut.", color: "ansi1" };
  newWorld({ kept: shut });
  const { minute, pick, answer, draw, pill, texts } = await panel();
  const isSaid = () => {
    for (const tab of ["Dependencies", "Issues"]) {
      pick(tab);
      assert.deepEqual(draw().texts.filter(({ color }) => color === "ansi1"), [note], tab);
    }
  };
  isSaid();
  minute();
  assert.deepEqual([world.asked.length, pill()], [0, ["Issues"]]);

  world.kept = EVERY(TWO_SPACES);
  draw();
  await answer(OF_TWO);
  assert.ok(!texts().includes(note.text));
  world.kept = shut;
  isSaid();
  minute();
  assert.deepEqual([world.asked.length, pill()], [1, ["Issues", "5"]], "what was last read still shows");
});

test("with ALL chosen, before the spaces are read both lists say that their teams are looked for, and when they can't be read, why in red", async () => {
  newWorld({ kept: { ...EVERY([]), "hive-seen-all": null } });
  const { draw, minute } = await panel();
  assert.ok(draw().texts.some(({ text, color }) => text === "Looking for the Linear teams of all the spaces." && color === "muted"));
  world.kept["hive-seen-all"] = { names: {}, away: [], problem: "Error: it broke" };
  assert.ok(draw().texts.some(({ text, color }) => text === "Couldn't read the spaces, so no issues are read: Error: it broke" && color === "ansi1"));
  minute();
  assert.equal(world.asked.length, 0);
});

test("with ALL chosen, when a space can't be read and no other has a team, both lists name it and say why in red, and it holds up no other space's team", async () => {
  const unread = [{ herdrSpace: "s2", repo: null, why: "It is broken." }, { herdrSpace: "s1", repo: "web", why: "Its cards are." }];
  newWorld({ kept: EVERY([GROUP("s1", "api", []), GROUP("s2", null, [])], { unread }) });
  const { draw, pick } = await panel();
  for (const tab of ["Dependencies", "Issues"]) {
    pick(tab);
    const red = draw().texts.filter(({ color }) => color === "ansi1").map(({ text }) => text);
    assert.equal(red.length, 1, tab);
    assert.match(red[0]!, /^Couldn't read two, so the Linear teams that its repos name aren't known: It is broken\.\nNone of the spaces that could be read has a Linear team\./);
  }
  assert.deepEqual(teamsAsked(), []);
  world.kept = EVERY([GROUP("s1", "api", ["LAB"]), GROUP("s2", null, [])], { unread });
  draw();
  assert.deepEqual(teamsAsked(), [["LAB"]]);
});

test("with ALL chosen, a control character in the name of an issue's space or repo shows as a sign, in the tags of Issues and the tooltip in Dependencies", async () => {
  newWorld({ kept: EVERY(TWO_SPACES) });
  const { pick, answer, draw } = await panel();
  pick("Issues");
  await answer(LISTS(LABELLED(ISSUE("LAB-1"), "Space/a\u001bb", "Repo/c\u001bd")));
  const { ids } = draw();
  const tag = (id: string) => read(ids.get(id)).texts.map(({ text }) => text);
  assert.deepEqual([tag("issue-space-LAB-1"), tag("issue-repo-LAB-1")], [["a␛b"], ["c␛d"]]);
  pick("Dependencies");
  assert.equal(draw().ids.get("dep-LAB-1").tip, "About LAB-1\nOf the space a␛b");
});

/** Each row is a way for the space you are in to have another team. */
const CHANGES: [what: string, change: () => void][] = [
  ["you go to a space with another team", () => goTo("s2")],
  ["you set another team in the settings", () => (world.kept["hive-teams"] = { ...TEAMS["hive-teams"], s1: "WEB" })],
];
for (const [what, change] of CHANGES) {
  test(`with no click on Issues, its count becomes the other team's when ${what}`, async () => {
    newWorld({ kept: { ...TEAMS, "hive-seen": SEEN } });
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
  newWorld({ kept: { ...TEAMS, "hive-seen": SEEN } });
  const { draw, minute, answer, pill } = await panel();
  draw();
  await answer(OK("LAB-1"));
  assert.deepEqual(pill(), ["Issues", "1"]);
  goTo("s3");
  assert.deepEqual(pill(), ["Issues"]);
  minute();
  assert.equal(world.reads.length, 0);
});

test("the issues aren't read while Herdr's window can't be seen", async () => {
  newWorld({ kept: { ...TEAMS, "hive-seen": SEEN }, visible: false });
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
  newWorld({ kept: { ...TEAMS, "hive-seen": SEEN } });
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

/** The list that shows when a read ends after you went to a space with another team. */
for (const tab of ["Issues", "Dependencies"]) {
  test(`a read that ends in another space, with ${tab} showing, starts one of that space's team`, async () => {
    newWorld({ kept: { ...TEAMS, "hive-seen": SEEN } });
    const { pick, answer, texts } = await panel();
    pick("Issues");
    pick(tab);
    goTo("s2");
    await answer(OK("LAB-1"));
    assert.ok(!texts().includes("LAB-1"), "nothing of the team of the space you left shows");
    assert.equal(world.reads.length, 1);
  });
}

const LAYOUT = JSON.parse(readFileSync(path.join(import.meta.dirname, "../..", "herdr/layouts/hive-v3.json"), "utf8"));
/** A card as cards.ts gives it, for the list of Agents. */
const AGENT = (name: string, status: string, more: object = {}) => ({ ...CARD(name, status, 1), name, text: "build", pid: null, model: "", asks: null, link: null, resume: null, answer: null, stop: null, follow: null, subagents: 0, ...more });
const FOLDER = "/code/api-worktrees/LAB-7";
/** A card that a hive runs, in FOLDER. */
const RUNS = (more: object = {}) => AGENT("LAB-7", "Working", { pid: 7, stop: { key: "s7", command: ["node", "cli.ts", "stop"] }, follow: ["node", "cli.ts", "follow"], ...more });

/** The section in the layout hive-v3, with `seen` as what was last read of the repo, and `kept` besides that. */
async function panelIn(seen: object, kept: object = {}, width?: number) {
  newWorld({ layout: structuredClone(LAYOUT), kept: { "hive-seen": seen, ...kept } });
  return panel(width);
}

test("in V3 the section has a third pill, Agents, with the count of all the cards whichever pill is picked", async () => {
  const cards = [RUNS(), AGENT("LAB-6", "On PR")];
  const { pick, answer, draw, search } = await panelIn({ ...SEEN, cards }, TEAMS);
  /** What each pill says, and which one is lit. */
  const pills = () => {
    const all = [...draw().ids].filter(([id]) => String(id).startsWith("tab-"));
    return [all.map(([, pill]) => read(pill).texts.map(({ text }) => text).join(" ")), all.filter(([, pill]) => pill.fill === "foreground").map(([id]) => id)];
  };
  const three = ["Dependencies", "Issues 1", "Agents 2"];
  draw();
  await answer(OK("LAB-1"));
  assert.deepEqual(pills(), [three, ["tab-Dependencies"]], "Dependencies shows at the start");
  pick("Issues");
  await answer(OK("LAB-1"));
  assert.deepEqual(pills(), [three, ["tab-Issues"]]);
  pick("Agents");
  assert.deepEqual(pills(), [three, ["tab-Agents"]]);
  search("no such card");
  assert.deepEqual(pills(), [three, ["tab-Agents"]], "the count is of all of them, whatever the search finds");
  search("");
  world.kept["hive-seen"] = { ...SEEN, cards: [] };
  assert.deepEqual(pills()[0], ["Dependencies", "Issues 1", "Agents"], "no card, no count");
});

for (const [width, steps] of [[400, true], [399, false]] as const) {
  test(`in V3, ${width} wide, Agents lists the cards, ${steps ? "with" : "without"} their steps, and scrolls`, async () => {
    const cards = [
      AGENT("LAB-9", "Stuck", { repo: "web", text: "build failed", cost: 0.4, resume: { key: "r9", command: [] } }),
      RUNS({ repo: "api", model: "fable", subagents: 2, cost: 12.345 }),
      AGENT("LAB-12345", "On PR", { repo: "api", id: null }),
    ];
    const { pick, draw } = await panelIn({ ...SEEN, ...SPACE_OF_TWO, cards }, {}, width);
    world.kept["hive-answers"] = { r9: null }; // The resume of LAB-9 is on its way.
    pick("Agents");
    const { ids } = draw();
    const list = ids.get("agents");
    assert.equal("scrollsY" in list, true);
    assert.deepEqual(list.kids.map(({ elementId }: { elementId: string }) => elementId), cards.map(({ folder }) => `card-${folder}`));
    const texts = read(list.kids[1]).texts.map(({ text }) => text);
    assert.deepEqual([texts.slice(0, 7), texts.length, texts.at(-1)], [["LAB-7", "api", "About LAB-7", "Fable · build", "Working", "Stop", "Follow"], 9, "$12.35"], "the one between them is its time");
    assert.equal(ids.has(`steps-${FOLDER}`), steps);

    const resumed = read(list.kids[0]).texts.map(({ text }) => text);
    assert.deepEqual(["Working", "hive resume is on its way", "Stuck", "build failed"].filter((text) => resumed.includes(text)), ["Working", "hive resume is on its way"]);
  });
}

test("in V3 a click on Agents draws the section again and reads no issues, which are still read every minute, and its times are drawn again every 30 seconds while the window can be seen", async () => {
  const { pick, answer, draw, minute, halfMinute } = await panelIn({ ...SEEN, cards: [RUNS()] }, TEAMS);
  draw();
  await answer(OK("LAB-1"));
  assert.equal(halfMinute(), 0, "Dependencies has no times");
  assert.equal(pick("Agents"), 1);
  draw();
  assert.equal(world.reads.length, 0);
  minute();
  await answer(OK("LAB-1", "LAB-2"));
  assert.deepEqual(read(draw().ids.get("tab-Issues")).texts.map(({ text }) => text), ["Issues", "2"]);
  assert.equal(halfMinute(), 1);
  world.visible = false;
  assert.equal(halfMinute(), 0, "not in a hidden window");
});

test("in V3 the section's one search finds cards while Agents is picked, by their status and line too, and keeps its words across the pills", async () => {
  const { pick, answer, draw, search, click } = await panelIn({ ...SEEN, cards: [RUNS({ text: "review, 3 subagents" }), AGENT("LAB-2", "On PR")] }, TEAMS);
  draw();
  await answer(OK("LAB-2", "LAB-1"));
  const listed = () => [...draw().ids.keys()].filter((id) => /^(card-|dep-LAB|issue-LAB)/.test(String(id)));
  search("lab-2");
  assert.deepEqual(listed(), ["dep-LAB-2"]);
  pick("Agents");
  assert.deepEqual(listed(), ["card-/code/api-worktrees/LAB-2"]);
  pick("Issues");
  assert.deepEqual(listed(), ["issue-LAB-2"]);
  pick("Agents");
  for (const words of ["working", "3 subagents"]) {
    assert.equal(search(words), 1, "what is typed draws the section again");
    assert.deepEqual(listed(), [`card-${FOLDER}`], words);
  }
  assert.equal(click(["issues-clear"]).notified, 1);
  assert.equal(listed().length, 2, "× clears it");
});

const SPACE_OF_TWO = { repo: null, repos: ["api", "web"].map((name) => ({ name, folder: `/code/${name}` })), noRepo: "The space /s has more than one repo." };
/** Each row is what was read, the search, what Agents says over its rows, and how many rows it has. */
const NOTES: [what: string, seen: object, search: string, says: { text: string; color: string }[], rows: number][] = [
  ["there are no cards", { repo: "/code/api", cards: [] }, "", [{ text: "No cards yet. Start one with hive run.", color: "muted" }], 0],
  ["the search finds none", { repo: "/code/api", cards: [RUNS()] }, "no such card", [{ text: "No card matches the search.", color: "muted" }], 0],
  ["nothing is read yet", {}, "", [{ text: "Looking for cards.", color: "muted" }], 0],
  ["a later look failed", { repo: "/code/api", cards: [RUNS()], problem: "node ended with 1" }, "", [{ text: "Couldn't read the cards: node ended with 1", color: "ansi1" }], 1],
  ["the cards of some repos of the space couldn't be read", { ...SPACE_OF_TWO, cards: [RUNS()], unread: [{ name: "web", why: "EACCES" }, { name: "docs", why: "no git" }] }, "", [{ text: "Couldn't read the cards of web: EACCES", color: "ansi1" }, { text: "Couldn't read the cards of docs: no git", color: "ansi1" }], 1],
  ["there is no repo", { repo: null, cards: [], noRepo: null },"", [{ text: "Open a terminal in a repo to see its cards.", color: "muted" }], 0],
  ["the space has no repo", { repo: null, cards: [], noRepo: "The space /s has no repo." }, "", [{ text: "The space /s has no repo.", color: "muted" }], 0],
];
for (const [what, seen, words, says, rows] of NOTES) {
  test(`in V3, when ${what}, Agents says so over its rows`, async () => {
    const { pick, draw, head, search } = await panelIn(seen);
    pick("Agents");
    search(words);
    const { texts, ids } = draw();
    const list = ids.get("agents");
    assert.deepEqual(texts.slice(read(head()).texts.length, texts.length - read(list).texts.length), says);
    assert.equal(list.kids.length, rows);
  });
}

test("in V3 a card's row opens nothing: it has no click, no pointer, no hover and no fill, also when its tab is in front, and its title is muted", async () => {
  const { pick, draw, click } = await panelIn({ ...SEEN, cards: [AGENT("LAB-7", "On PR")] });
  pick("Agents");
  /** What the row has of these, and the colour of its title. */
  const looks = () => {
    const { ids } = draw();
    const row = ids.get(`card-${FOLDER}`);
    return [["click", "pointer", "hovered", "fill"].filter((name) => name in row), ids.get(`title-${FOLDER}`).color];
  };
  assert.deepEqual(looks(), [[], "muted"]);
  world.tabs = [{ id: "t1", name: "hive: LAB-7", active: true }];
  world.panes = [{ tab: "t1", terminal: "a", cwd: FOLDER }];
  assert.deepEqual(looks(), [[], "muted"]);
  click([`title-${FOLDER}`, `card-${FOLDER}`]);
  assert.deepEqual([world.runs, world.asked], [[], []]);
});

test("in V3, Stop runs hive stop in the card's folder once and says why under the card's line when it fails", async () => {
  const { pick, draw, click, answer } = await panelIn({ ...SEEN, cards: [RUNS()] });
  pick("Agents");
  const button = `stop-${FOLDER}`;
  const stop = [button, `stop-box-${FOLDER}`, `card-${FOLDER}`];
  const before = draw();
  const pressed = click(stop, before);
  assert.equal(pressed.notified, 1, "the click draws the button again");
  click(stop, before); // It can come before the button is drawn as dimmed.
  click(stop);
  assert.deepEqual(world.asked.map(([file, args, { cwd }]: any[]) => [file, args, cwd]), [["node", ["cli.ts", "stop"], FOLDER]]);
  assert.equal("click" in draw().ids.get(button), false, "it is dimmed");
  await answer({ code: 1, stdout: "", stderr: "Its agent is still at work.\n" });
  assert.equal(pressed.later.notified, 1, "the end of hive stop draws the card again");
  const line = read(draw().ids.get(`card-${FOLDER}`)).texts;
  assert.deepEqual(line.slice(2, 4), [{ text: "build", color: "muted" }, { text: "Its agent is still at work.", color: "ansi1" }]);
  assert.equal("click" in draw().ids.get(button), true, "and it can be pressed again");
  assert.deepEqual(world.runs, [], "no tab is opened");
});
