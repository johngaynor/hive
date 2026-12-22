import assert from "node:assert/strict";
import { test } from "node:test";
import { startWith } from "../../herdr/mods/hive/starting.js";
import { THEME, context, fakeHerdr, newWorld, read, world } from "../fake-herdr.ts";

const TEAMS = { "hive-teams": { s1: "LAB", s2: "OPS" } };
const ISSUE = (name: string, ...blockers: string[]) => ({ id: name, identifier: name, title: `About ${name}`, url: `https://linear.app/acme/issue/${name}`, state: { name: "Todo", type: "unstarted", position: 1 }, parent: null, blockers: blockers.map((id) => ({ id })) });
const LISTS = (...issues: object[]) => ({ code: 0, stdout: JSON.stringify({ issues }), stderr: "" });
const OK = (...names: string[]) => LISTS(...names.map((name) => ISSUE(name)));
/** numberWidth of the panel's issues.js. tsc reads issues.ts, the script beside it, for the types of that path, so it is typed here. */
const numberWidthOf = async () => ((await import("../../herdr/mods/hive/issues.js")) as unknown as { numberWidth: (identifiers: (string | null)[]) => number }).numberWidth;
const NO_CONNECTION ={ code: 1, stdout: "", stderr: "Error: Couldn't reach Linear. Check your connection, and try again.\n" };

/** The Agents section as it is when Herdr starts, with what a person and the clock do to it. */
async function panel() {
  fakeHerdr();
  const { AgentsSection } = await import("../../herdr/mods/hive/agents.js");
  const start = context();
  const section: any = new AgentsSection(start);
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
  const draw = () => call((cx) => read(section.draw(THEME, false, 600, 400, cx)));
  return {
    draw,
    texts: () => draw().texts.map(({ text }) => text),
    /** What the Issues tab itself says: its name, and its count when it has one. */
    pill: () => read(draw().ids.get("tab-Issues")).texts.map(({ text }) => text),
    pick: (tab: string) => {
      const pill = draw().ids.get(`tab-${tab}`);
      call((cx) => pill.click({}, cx));
    },
    /** A minute goes by: each timer that is for one is called. */
    minute: () => start.timers.filter(({ ms }: { ms: number }) => ms === 60_000).forEach(({ tick }: { tick: (cx: object) => void }) => call(tick)),
    /** A click on an issue's Start as it was `drawn`, or on the rest of its row, which goes on to what it is in until something stops it, as Herdr's does. It gives back what that opened. */
    click: (name: string, drawn = draw(), from: "start" | "row" = "start") => {
      const opened: string[] = [];
      call((cx) => {
        cx.open_url = (url: string) => opened.push(url);
        for (const id of [...(from === "start" ? [`start-${name}`, `start-box-${name}`] : []), `issue-ready-${name}`]) {
          const element = drawn.ids.get(id);
          assert.ok(element !== undefined, `there is a ${id}`);
          if (!cx.stopped && "click" in element) element.click({}, cx);
        }
      });
      return opened;
    },
    /** A click on Start all as it was `drawn`, which does nothing when it is dimmed. */
    startAll: (drawn = draw()) => {
      const button = drawn.ids.get("start-all");
      assert.ok(button !== undefined, "there is a Start all");
      if ("click" in button) call((cx) => button.click({}, cx));
    },
    /** The pointer comes onto the card of an issue in Dependencies, as it was `drawn`, or leaves it. */
    point: (name: string, hovered: boolean, drawn = draw()) => {
      const card = drawn.ids.get(`dep-${name}`);
      assert.ok(card !== undefined && "hover" in card, `dep-${name} takes the pointer`);
      call((cx) => card.hover(hovered, cx));
    },
    /** Types the words in the search box, in place of any there. */
    search: (words: string) => section.search.set_value(words),
    /** How long each wait was for that the panel began once, and not for every so often. */
    waits: () => start.timers.map(({ ms }: { ms: number }) => ms).filter((ms: number) => ![30_000, 60_000].includes(ms)),
    /** Linear, or the hive run of a Start, answers the one read that is under way. It ends once all is done that can be before another answer. */
    answer: async (said: object) => {
      assert.equal(world.reads.length, 1, "one read is under way");
      world.reads.shift()(said);
      await Promise.race([Promise.all(spawned), new Promise((resolve) => setImmediate(resolve))]);
    },
  };
}

test("the Issues tab shows its count once Herdr has started, with no click on it", async () => {
  newWorld({ kept: { ...TEAMS } });
  const { answer, pill } = await panel();
  assert.deepEqual(pill(), ["Issues"], "nothing is read yet");
  await answer(OK("LAB-1", "LAB-2"));
  assert.deepEqual(pill(), ["Issues", "2"]);
});

test("the issues are read again every minute, whichever tab shows, one read at a time", async () => {
  newWorld({ kept: { ...TEAMS } });
  const { minute, pick, answer, pill, texts } = await panel();
  pick("Issues");
  minute();
  await answer(OK("LAB-1")); // It says that the minute started no second read.
  assert.ok(texts().includes("LAB-1"));

  minute();
  await answer(OK("LAB-2", "LAB-3"));
  const now = texts();
  assert.ok(now.includes("LAB-2") && now.includes("LAB-3") && !now.includes("LAB-1"), "the list is as Linear has it now");
  assert.deepEqual(pill(), ["Issues", "2"], "and so is the tab's count");

  pick("Agents");
  assert.equal(world.reads.length, 0, "going back to the Agents tab reads nothing by itself");
  minute();
  minute();
  await answer(OK("LAB-2", "LAB-3", "LAB-4"));
  assert.deepEqual(pill(), ["Issues", "3"], "the count is kept up to date with the Agents tab showing too");
});

test("the Block Chains tab, before Issues, shows what the one read found, those ready to start over the blocked issues under their blockers over the unblocked ones, and those with sub-issues under both, dulled", async () => {
  newWorld({ kept: { ...TEAMS } });
  const { minute, pick, answer, draw, pill } = await panel();
  /** The texts of the list itself, under the row of tabs. */
  const listed = (id: string) => read(draw().ids.get(id)).texts.map(({ text }) => text);
  pick("Issues");
  await answer(LISTS(ISSUE("LAB-4", "LAB-3", "closed", "LAB-1"), { ...ISSUE("LAB-3"), parent: { id: "LAB-0" } }, ISSUE("LAB-2", "LAB-1"), { ...ISSUE("LAB-1"), state: { name: "Backlog", type: "backlog", position: 0 } }, ISSUE("LAB-0")));
  assert.deepEqual([...draw().ids.keys()].filter((id) => String(id).startsWith("tab-")), ["tab-Agents", "tab-Block Chains", "tab-Issues", "tab-Dependencies"]);
  const rows = (...names: string[]) => names.flatMap((name) => [name, `About ${name}`, "Todo"]);
  const ready = ["LAB-1", "About LAB-1", "Backlog"];
  /** The colours of an issue's identifier, title and status. */
  const colours = (name: string) => read(draw().ids.get(`issue-${name}`)).texts.map(({ color }) => color);
  assert.deepEqual(listed("issues"), ["Todo", ...rows("LAB-4", "LAB-2", "LAB-0", "LAB-3"), "Backlog", ...ready]);
  assert.deepEqual(colours("LAB-0"), ["dim", "foreground", "muted"], "a parent isn't dulled in Issues");

  pick("Block Chains");
  const blocked = [...rows("LAB-3"), "LAB-4", "About LAB-4", "by LAB-3 +1", "Todo", ...ready, "LAB-2", "About LAB-2", "by LAB-1", "Todo"];
  assert.deepEqual(listed("chains"), ["Ready to start", "Start all", ...ready, "Start", "Blocked", ...blocked, "Unblocked", ...rows("LAB-3"), ...ready, "Has sub-issues, never built", ...rows("LAB-0")], "the list is there before the click's own read ends");
  assert.deepEqual(pill(), ["Issues", "5"], "one that is in several sections counts once");
  assert.deepEqual(colours("LAB-0"), ["muted", "muted", "muted"]);
  assert.deepEqual(colours("LAB-1"), ["dim", "foreground", "muted"]);
  const { ids } = draw();
  const bold = [...ids].filter(([id, el]) => String(id).startsWith("issue-title-") && el.bold === true).map(([id]) => id);
  assert.deepEqual(bold, ["issue-title-head-LAB-3", "issue-title-head-LAB-1"], "only the unblocked ones in Blocked stand out");
  assert.equal(ids.get("issue-blockers-LAB-4").tip, "Blocked by LAB-3 and LAB-1");
  const opened: string[] = [];
  for (const id of ["issue-LAB-2", "issue-ready-LAB-1", "issue-head-LAB-1", "issue-LAB-1"]) ids.get(id).click({}, { open_url: (url: string) => opened.push(url) });
  assert.deepEqual(opened, ["LAB-2", "LAB-1", "LAB-1", "LAB-1"].map((name) => `https://linear.app/acme/issue/${name}`));

  await answer(OK("LAB-4")); // The click reads the issues again, as one on Issues does.
  assert.deepEqual(listed("chains"), ["Unblocked", ...rows("LAB-4")]);
  minute();
  await answer(OK("LAB-5")); // It says that the minute started one read, and not one for each tab.
  assert.deepEqual(listed("chains"), ["Unblocked", ...rows("LAB-5")]);
});

const READY = (name: string) => ({ ...ISSUE(name), state: { name: "Backlog", type: "backlog", position: 0 } });
/** What the panel last read of the repo, as main.js tells it. */
const SEEN = { space: "s1", repo: "/code/api", cards: [] as object[], start: ["node", "cli.ts", "run"] };
const STARTED = { code: 0, stdout: "The card runs in /code/api-worktrees/lab-1.\n", stderr: "" };

/** An issue with the labels `labels`, as openIssues gives them. */
const LABELLED = (issue: object, ...labels: string[]) => ({ ...issue, labels });
/** A read of the issues of two spaces: LAB-4, in the backlog, is api's, and another space's issue, LAB-3, blocks it. LAB-2, in the backlog too, has no label, and LAB-1 only one of another group. */
const SPACES = LISTS(
  LABELLED({ ...READY("LAB-4"), blockers: [{ id: "LAB-3" }] }, "Space/api"),
  LABELLED(ISSUE("LAB-3"), "Space/web"),
  LABELLED(READY("LAB-2")),
  LABELLED(ISSUE("LAB-1"), "Area/ui"),
);

/** The panel, with the repo that was read as `seen`, once it has read SPACES and draws `tab`. */
async function spacesPanel(seen: object, tab: string) {
  newWorld({ kept: { ...TEAMS, "hive-seen": seen } });
  const made = await panel();
  made.pick(tab);
  await made.answer(SPACES);
  return made;
}

test("both tabs leave out the issues of another space, and count only those they list, but Block Chains shows another space's blocker over what it blocks, only there, tagged with its space", async () => {
  const { pick, draw, pill } = await spacesPanel({ ...SEEN, label: "Space/api" }, "Issues");
  const listed = (id: string) => read(draw().ids.get(id)).texts.map(({ text }) => text);
  const rows = (name: string, status = "Backlog") => [name, `About ${name}`, status];
  /** The row of an issue with no Space label, which says so. */
  const bare = (name: string, status = "Backlog") => [name, `About ${name}`, "no space", status];
  assert.deepEqual(listed("issues"), ["Todo", ...bare("LAB-1", "Todo"), "Backlog", ...rows("LAB-4"), ...bare("LAB-2")]);
  assert.deepEqual(pill(), ["Issues", "3"]);

  pick("Block Chains");
  assert.deepEqual(listed("chains"), [
    "Ready to start", "Start all", ...bare("LAB-2"), "Start",
    "Blocked", "LAB-3", "About LAB-3", "web", "Todo", "LAB-4", "About LAB-4", "by LAB-3", "Backlog",
    "Unblocked", ...bare("LAB-2"), ...bare("LAB-1", "Todo"),
  ], "the one with no label is ready to start, and the one that another space's issue blocks stays blocked, under that one");
  const { ids } = draw();
  assert.ok(ids.has("start-LAB-2") && !ids.has("start-LAB-4"));
  const tag = ids.get("issue-space-head-LAB-3");
  assert.deepEqual([read(tag).texts.map(({ text }) => text), tag.tip], [["web"], "Of the space web, not this one"]);
  assert.deepEqual(["start-LAB-3", "issue-ready-LAB-3", "issue-LAB-3"].filter((id) => ids.has(id)), [], "it is only a blocker, with no Start");
  assert.deepEqual(pill(), ["Issues", "3"]);
});

test("the Dependencies tab, after Issues, places what the one read found as cards in columns by how many steps they wait, with another space's blocker, the free-standing ones under No relations, and the search of the other tabs", async () => {
  newWorld({ kept: { ...TEAMS, "hive-seen": { ...SEEN, label: "Space/api" } } });
  const { minute, pick, answer, draw, search } = await panel();
  /** The texts of the graph itself, under the row of tabs. */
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

  pick("Agents");
  pick("Dependencies");
  assert.equal(world.reads.length, 1, "a click on it reads the issues again, as one on the other issue tabs does");
  await answer(DEPS);

  pick("Block Chains");
  search("lab-4");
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

test("the Dependencies tab joins each blocker to what it blocks with a line in the dim colour, behind the cards, and none to a card that the search hides", async () => {
  newWorld({ kept: { ...TEAMS, "hive-seen": { ...SEEN, label: "Space/api" } } });
  const { pick, answer, draw, search } = await panel();
  // LAB-5 waits for LAB-4 and for another space's LAB-3, and LAB-4 for LAB-2.
  pick("Dependencies");
  await answer(LISTS(LABELLED(ISSUE("LAB-5", "LAB-4", "LAB-3"), "Space/api"), LABELLED(ISSUE("LAB-4", "LAB-2"), "Space/api"), LABELLED(ISSUE("LAB-3"), "Space/web"), LABELLED(ISSUE("LAB-2"), "Space/api")));
  /** The ids of the graph's own elements, in the order they are drawn, and each element by its id. */
  const drawn = () => {
    const { ids } = draw();
    return { order: ids.get("deps").kids[0].kids.filter((kid: object) => "elementId" in kid).map(({ elementId }: { elementId: string }) => elementId) as string[], ids };
  };
  const { order, ids } = drawn();
  const links = ["link-LAB-4-LAB-5", "link-LAB-3-LAB-5", "link-LAB-2-LAB-4"];
  assert.deepEqual(order.filter((id) => id.startsWith("link-")), links);
  for (const id of links) {
    const { fills } = read(ids.get(id));
    assert.ok(fills.length > 1 && fills.every((fill) => fill === "dim"), `${id} is drawn in the dim colour`);
  }
  assert.ok(order.indexOf(links.at(-1)!) < order.findIndex((id) => id.startsWith("dep-")), "the lines are behind the cards");

  search("lab-5");
  assert.deepEqual(drawn().order.filter((id) => id.startsWith("link-")), ["link-LAB-3-LAB-5"], "a card that the search hides has no line");
});

test("pointing at a card in Dependencies lights it, its lines and the cards at their other ends in the accent colour, and nothing else, until the pointer leaves it", async () => {
  newWorld({ kept: { ...TEAMS, "hive-seen": { ...SEEN, label: "Space/api" } } });
  const { pick, answer, draw, point } = await panel();
  // LAB-5 waits for LAB-4, which waits for LAB-3. Apart from them, LAB-1 waits for LAB-2.
  pick("Dependencies");
  await answer(LISTS(...[ISSUE("LAB-5", "LAB-4"), ISSUE("LAB-4", "LAB-3"), ISSUE("LAB-3"), ISSUE("LAB-2"), ISSUE("LAB-1", "LAB-2")].map((issue) => LABELLED(issue, "Space/api"))));
  const cards = ["LAB-5", "LAB-4", "LAB-3", "LAB-2", "LAB-1"];
  const links = ["link-LAB-4-LAB-5", "link-LAB-3-LAB-4", "link-LAB-2-LAB-1"];
  /** The colours of each card, as its border and its identifier, and of each line, as all of its fills, by its id, with what lights in `lit`. */
  const colours = () => {
    const { ids } = draw();
    return Object.fromEntries([
      ...cards.map((name) => [`dep-${name}`, [ids.get(`dep-${name}`).edge, read(ids.get(`dep-${name}`)).texts[0]?.color]]),
      ...links.map((id) => [id, [...new Set(read(ids.get(id)).fills)]]),
    ]);
  };
  const expected = (...lit: string[]) => Object.fromEntries([
    ...cards.map((name) => [`dep-${name}`, lit.includes(`dep-${name}`) ? ["accent", "accent"] : ["border", "foreground"]]),
    ...links.map((id) => [id, [lit.includes(id) ? "accent" : "dim"]]),
  ]);
  assert.deepEqual(colours(), expected(), "nothing lights before the pointer is on a card");

  point("LAB-4", true);
  const middle = expected("dep-LAB-5", "dep-LAB-4", "dep-LAB-3", "link-LAB-4-LAB-5", "link-LAB-3-LAB-4");
  assert.deepEqual(colours(), middle, "the card, both of its lines and both cards at their ends light, and the pair apart doesn't");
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
  // LAB-6 blocks LAB-5, and has the sub-issues LAB-4, which blocks LAB-3, and LAB-2, which has no relations, as LAB-1 has none.
  const SUB = (issue: object) => ({ ...issue, parent: { id: "LAB-6" } });
  pick("Dependencies");
  await answer(LISTS(...[ISSUE("LAB-6"), ISSUE("LAB-5", "LAB-6"), SUB(ISSUE("LAB-4")), ISSUE("LAB-3", "LAB-4"), SUB(ISSUE("LAB-2")), ISSUE("LAB-1")].map((issue) => LABELLED(issue, "Space/api"))));
  /** The colours of each card that shows, as its border and its identifier, and of each line, as all of its fills, by its id. */
  const colours = () => Object.fromEntries([...draw().ids].filter(([id]) => /^(dep|link)-LAB-/.test(String(id)))
    .map(([id, element]) => [id, String(id).startsWith("dep-") ? [element.edge, read(element).texts[0]?.color] : [...new Set(read(element).fills)]]));
  /** Those colours with all six cards and the only two lines there are, with what lights in `lit`. */
  const expected = (...lit: string[]) => Object.fromEntries([
    ...["LAB-6", "LAB-5", "LAB-4", "LAB-3", "LAB-2", "LAB-1"].map((name) => [`dep-${name}`, lit.includes(`dep-${name}`) ? ["accent", "accent"] : ["border", "foreground"]]),
    ...["link-LAB-6-LAB-5", "link-LAB-4-LAB-3"].map((id) => [id, [lit.includes(id) ? "accent" : "dim"]]),
  ]);
  assert.deepEqual(colours(), expected(), "nothing lights before the pointer is on a card");

  point("LAB-6", true);
  assert.deepEqual(colours(), expected("dep-LAB-6", "dep-LAB-5", "link-LAB-6-LAB-5", "dep-LAB-4", "dep-LAB-2"), "both sub-issues light, and neither the line of one nor the card at its end does");
  search("lab-2");
  assert.deepEqual(colours(), { "dep-LAB-2": ["border", "foreground"] }, "a sub-issue isn't lit when the search hides its parent");
  search("");
  point("LAB-6", false);
  assert.deepEqual(colours(), expected(), "all is as it was once the pointer leaves");

  point("LAB-4", true);
  assert.deepEqual(colours(), expected("dep-LAB-4", "dep-LAB-3", "link-LAB-4-LAB-3"), "a sub-issue lights its own line and the card at its end, and not its parent");
  point("LAB-4", false);
  point("LAB-2", true);
  assert.deepEqual(colours(), expected("dep-LAB-2"), "a sub-issue with no relations lights alone");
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

test("the Dependencies cards keep their places and sizes when they show their steps", async () => {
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
  assert.deepEqual(withSteps, without);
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

test("sub-issues move and resize no card in Dependencies, and an issue whose sub-issues are all trashed, cancelled or duplicates is a card as before", async () => {
  const drawn = async (parent: (issue: object) => object, none: (issue: object) => object) => {
    newWorld({ kept: { ...TEAMS, "hive-seen": { ...SEEN, label: "Space/api", cards: [CARD("LAB-3", "Working", 1)] } } });
    const { pick, answer, draw } = await panel();
    pick("Dependencies");
    // LAB-4 waits for LAB-3, which waits for LAB-2. LAB-1, a sub-issue of LAB-2, has no relations.
    await answer(LISTS(...[ISSUE("LAB-4", "LAB-3"), none(ISSUE("LAB-3", "LAB-2")), parent(ISSUE("LAB-2")), { ...ISSUE("LAB-1"), parent: { id: "LAB-2" } }].map((issue) => LABELLED(issue, "Space/api"))));
    const { ids } = draw();
    const places = ["LAB-4", "LAB-3", "LAB-2", "LAB-1"].map((name) => {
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
  assert.deepEqual(after, before);
  assert.deepEqual(after.card, { texts: [{ text: "LAB-3", color: "foreground" }, { text: "Todo", color: "muted" }], tip: "About LAB-3\nOn build, step 2 of 4", steps: ["dim", "working", "border", "border"] });
});

test("both tabs tag each issue with no Space label, and say that the watch won't start it from Todo until it has the space's", async () => {
  const { pick, draw } = await spacesPanel({ ...SEEN, label: "Space/api" }, "Issues");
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
  const others = () => [...draw().ids.keys()].filter((id) => /^issue-no-space-(.*-)?LAB-[34]$/.test(String(id)));
  assert.deepEqual(tags("LAB-2", "LAB-1"), [[["no space"], TIP], [["no space"], TIP]]);
  assert.deepEqual(others(), []);
  pick("Block Chains");
  assert.deepEqual(tags("ready-LAB-2", "LAB-2", "LAB-1"), [[["no space"], TIP], [["no space"], TIP], [["no space"], TIP]]);
  assert.deepEqual(others(), [], "neither the space's own issue nor another space's blocker is tagged");
});

/** Each row is what was read of the repo when the space's label can't be told. */
const UNKNOWN: [what: string, seen: object][] = [
  ["the repo is in no space, or in several", { ...SEEN, label: null }],
  ["what was read is of the space you just left", { ...SEEN, space: "s2", label: "Space/api" }],
];
for (const [what, seen] of UNKNOWN) {
  test(`both tabs list every issue, and tag none as having no space, when ${what}`, async () => {
    const { pick, texts, pill, draw } = await spacesPanel(seen, "Issues");
    const tagged = () => [...draw().ids.keys()].filter((id) => String(id).startsWith("issue-no-space-"));
    assert.ok(["LAB-4", "LAB-3", "LAB-2", "LAB-1"].every((name) => texts().includes(name)));
    assert.deepEqual(tagged(), []);
    pick("Block Chains");
    assert.ok(["LAB-4", "LAB-3", "LAB-2", "LAB-1"].every((name) => texts().includes(name)));
    assert.deepEqual(tagged(), []);
    assert.deepEqual(pill(), ["Issues", "4"]);
  });
}

for (const tab of ["Issues", "Block Chains"]) {
  test(`in ${tab}, a long number shows whole, in a column as wide as it needs, and a short one lines up with it`, async () => {
    newWorld({ kept: { ...TEAMS } });
    const { pick, answer, draw } = await panel();
    const numberWidth = await numberWidthOf();
    pick(tab);
    await answer(OK("LAB-12345", "LAB-9"));
    const { ids } = draw();
    const [long, short] = [ids.get("issue-id-LAB-12345"), ids.get("issue-id-LAB-9")];
    assert.deepEqual(read(long).texts.map(({ text }) => text), ["LAB-12345"]);
    assert.deepEqual(read(short).texts.map(({ text }) => text), ["LAB-9"]);
    assert.equal(long.wide, numberWidth(["LAB-12345"]));
    assert.ok(long.wide > 64, "wider than the column that would cut it off");
    assert.equal(short.wide, long.wide, "the numbers line up");
  });
}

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

/** The panel with Block Chains showing, and the issues `names` ready to start there. */
async function readyPanel(seen: object = SEEN, names = ["LAB-1", "LAB-2"]) {
  newWorld({ kept: { ...TEAMS, "hive-seen": seen } });
  const made = await panel();
  made.pick("Block Chains");
  await made.answer(LISTS(...names.map(READY)));
  world.asked = []; // Only what Start runs is of interest from here on.
  const { draw } = made;
  return {
    ...made,
    /** Whether an issue's Start can be clicked, or Start all, as `all`. */
    can: (name = "LAB-1") => "click" in draw().ids.get(`start-${name}`),
    /** What the row says between the title and the status, and in which colour. */
    says: (name = "LAB-1") => read(draw().ids.get(`issue-ready-${name}`)).texts.slice(2, -2),
  };
}
const STARTING = [{ text: "Starting…", color: "working" }];

test("a click on Start runs hive run for that issue once, in the repo's folder, and opens nothing, and one on the rest of the row opens the issue", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const { draw, click, can, says, answer, waits } = await readyPanel();
  const before = draw();
  assert.deepEqual([can(), says()], [true, []]);
  assert.deepEqual(click("LAB-1", before, "row"), ["https://linear.app/acme/issue/LAB-1"]);
  assert.equal(world.asked.length, 0);

  assert.deepEqual(click("LAB-1", before), []);
  assert.deepEqual(click("LAB-1", before), [], "it can come before the button is drawn as dimmed");
  assert.deepEqual(click("LAB-1"), [], "nor does a click on the dimmed button open it");
  assert.equal(world.asked.length, 1);
  const [file, args, { cwd, timeout }] = world.asked[0];
  assert.deepEqual([file, args, cwd, timeout], [...startWith([...SEEN.start, "LAB-1"], "/code/api"), "/code/api", 120_000]);
  assert.deepEqual([can(), says()], [false, STARTING]);
  assert.deepEqual([can("LAB-2"), says("LAB-2")], [true, []], "another issue can be started meanwhile");

  await answer(STARTED);
  assert.deepEqual([can(), says()], [false, STARTING], "the panel has yet to read its card");
  assert.deepEqual(waits(), [20_000], "it is drawn again then");
  t.mock.timers.setTime(1_000_000 + 20_000);
  assert.deepEqual([can(), says()], [true, []], "no card has come");

  world.kept["hive-seen"] = { ...SEEN, cards: [{ id: "LAB-1", title: "About LAB-1", status: "Working" }] };
  const { ids } = draw();
  assert.deepEqual([ids.has("issue-ready-LAB-1"), ids.has("issue-ready-LAB-2")], [false, true]);
});

test("an issue that is starting still says so once its repo shows again, and not in another repo", async () => {
  const { click, can, says } = await readyPanel();
  click("LAB-1");
  world.kept["hive-seen"] = { ...SEEN, repo: "/code/web" };
  assert.deepEqual([can(), says()], [true, []]);
  world.kept["hive-seen"] = { ...SEEN, problem: "node ended with 1" };
  assert.deepEqual([can(), says()], [false, STARTING]);
});

/** Each row is how hive run ends when it fails, and what the row then says. */
const FAILED: [what: string, ends: () => object, says: string][] = [
  ["says why", () => ({ code: 1, stdout: "", stderr: "LAB-1 About LAB-1 is blocked.\nIt waits for:\n- LAB-3\n" }), "LAB-1 About LAB-1 is blocked.\nIt waits for:\n- LAB-3"],
  ["says nothing", () => ({ code: 127, stdout: "", stderr: "" }), "Couldn't start it: hive run ended with 127"],
  ["takes too long", () => Promise.reject(new Error("timed out")), "Couldn't see whether it started: timed out. Look for its card in Agents before you start it again."],
];
for (const [what, ends, why] of FAILED) {
  test(`a row says why in red when hive run ${what}, until Start is clicked again`, async () => {
    const { click, can, says, answer } = await readyPanel();
    click("LAB-1");
    await answer(ends());
    assert.deepEqual([can(), says()], [true, [{ text: why, color: "ansi1" }]]);
    click("LAB-1");
    assert.deepEqual([can(), says(), world.asked.length], [false, STARTING, 2]);
  });
}

/** What hive run was asked for an issue, as a Start in the repo of SEEN asks it. */
const RUN = (name: string) => [...startWith([...SEEN.start, name], "/code/api"), { cwd: "/code/api", timeout: 120_000 }];

test("a click on Start all runs hive run for each issue that isn't starting yet, one after the other, and all say at once that they are starting", async () => {
  const { draw, click, startAll, can, says, answer } = await readyPanel(SEEN, ["LAB-1", "LAB-2", "LAB-3"]);
  click("LAB-2");
  await answer(STARTED);
  const before = draw();
  assert.equal(can("all"), true, "two can still be started");

  startAll(before);
  assert.deepEqual(["LAB-1", "LAB-2", "LAB-3"].map((name) => says(name)), [STARTING, STARTING, STARTING]);
  assert.equal(can("all"), false);
  startAll(before); // It can come before the button is drawn as dimmed.
  assert.deepEqual(world.asked, ["LAB-2", "LAB-1"].map(RUN), "the last one waits for its turn");
  await answer(STARTED);
  assert.deepEqual(world.asked, ["LAB-2", "LAB-1", "LAB-3"].map(RUN));
  await answer(STARTED);
  assert.deepEqual([world.asked.length, world.reads.length], [3, 0]);
});

test("with a search, Start all starts only the issues that it finds", async () => {
  const { draw, search, startAll, says, answer } = await readyPanel(SEEN, ["LAB-1", "LAB-2", "LAB-12"]);
  search("lab-1");
  assert.equal(draw().ids.has("issue-ready-LAB-2"), false);
  startAll();
  await answer(STARTED);
  await answer(STARTED);
  assert.deepEqual(world.asked, ["LAB-1", "LAB-12"].map(RUN));
  search("");
  assert.deepEqual(says("LAB-2"), []);
});

test("an issue that Start all couldn't start says why in its own row, and the next one still starts", async () => {
  const { startAll, can, says, answer } = await readyPanel();
  startAll();
  await answer({ code: 1, stdout: "", stderr: "LAB-1 About LAB-1 is blocked.\n" });
  assert.deepEqual([says("LAB-1"), says("LAB-2")], [[{ text: "LAB-1 About LAB-1 is blocked.", color: "ansi1" }], STARTING]);
  assert.deepEqual(world.asked, ["LAB-1", "LAB-2"].map(RUN));
  assert.equal(can("all"), true, "the one that failed can be started again");
  await answer(STARTED);
  assert.deepEqual(says("LAB-2"), STARTING);
});

/** Each row is what the panel has read when no issue can be started, and what the dimmed Start and Start all say of that. */
const CANT: [what: string, seen: object, tip: string][] = [
  ["there is no repo", { space: "s1", repo: null, cards: [], start: null }, "Open a terminal in a repo to see its cards."],
  ["the space can't be used", { space: "s1", repo: null, cards: [], start: null, noRepo: "The space /s has no repo." }, "The space /s has no repo."],
  ["the cards couldn't be read", { space: "s1", repo: "/code/api", cards: [], problem: "node ended with 1" }, "Couldn't read the cards: node ended with 1"],
  ["nothing is read yet", {}, "Looking for cards."],
  ["the cards are of the space you just left", { ...SEEN, space: "s2" }, "Looking for cards."],
];
for (const [what, seen, tip] of CANT) {
  test(`Start and Start all are dimmed and say why when ${what}`, async () => {
    const { draw, click, startAll, can } = await readyPanel(seen);
    assert.deepEqual([can(), draw().ids.get("start-LAB-1").tip], [false, tip]);
    assert.deepEqual([can("all"), draw().ids.get("start-all").tip], [false, tip]);
    assert.deepEqual(click("LAB-1"), []);
    startAll();
    assert.equal(world.asked.length, 0);
  });
}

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
    for (const tab of ["Issues", "Block Chains", "Dependencies"]) {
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
  const settled = () => new Promise((resolve) => setImmediate(resolve));
  const { space: _space, ...read } = SHOP;
  world.reads.shift()({ code: 0, stdout: JSON.stringify(read), stderr: "" });
  await settled();
  assert.deepEqual(world.kept["hive-seen"], { ...read, space: "s1" });
  cx.timers.find(({ ms }: { ms: number }) => ms === 5000).tick(context());
  world.reads.shift()({ code: 1, stdout: "", stderr: "Error: broken\n" });
  await settled();
  world.reads.shift()({ code: 1, stdout: "", stderr: "Error: broken\n" }); // The look at what is of no repo.
  await settled();
  const { problem, across, label } = world.kept["hive-seen"] as any;
  assert.deepEqual([problem, across, label], ["Error: broken", SHOP.across, "Space/shop"]);
});

/** Each row is the labels of an issue in the space of SHOP, and what its row's Tag says, and in which colour. */
const REPO_TAGS: [name: string, labels: string[], says: string, color: string][] = [
  ["LAB-1", ["Space/shop", "Repo/web"], "web", "muted"],
  ["LAB-2", ["Space/shop", "Repo/api-too"], "api", "muted"],
  ["LAB-3", ["Space/shop", "Repo/docs"], "docs", "muted"],
  ["LAB-4", ["Space/shop", "Area/web"], "no repo", "blocked"],
];

test("in the folder of a space with several repos, each row of both tabs has its issue's repo as a Tag, by the repo's first link, or no repo in the colour of a warning", async () => {
  newWorld({ kept: { ...TEAMS, "hive-seen": SHOP } });
  const { pick, answer, draw } = await panel();
  const issues = LISTS(
    ...REPO_TAGS.map(([name, labels]) => LABELLED(READY(name), ...labels)),
    LABELLED(ISSUE("LAB-5", "LAB-6"), "Space/shop", "Repo/web"),
    LABELLED(ISSUE("LAB-6"), "Space/other", "Repo/api-too"),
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
  pick("Block Chains");
  await answer(issues);
  for (const [name, , says, color] of REPO_TAGS) for (const id of [name, `ready-${name}`]) shows(id, says, color);
  shows("LAB-5", "web", "muted");
  shows("head-LAB-6", "api-too", "muted"); // Another space's blocker, whose repos this space doesn't know.

  world.kept["hive-seen"] = { ...SEEN, label: "Space/shop" };
  assert.deepEqual([...draw().ids.keys()].filter((id) => String(id).startsWith("issue-repo-")), [], "in one repo there is none");
});

test("in the folder of a space with several repos, Start and Start all run hive run in the space's folder, and a refusal shows in red and doesn't stop the next", async () => {
  const { click, startAll, can, says, answer, draw } = await readyPanel(SHOP, ["LAB-1", "LAB-2", "LAB-3"]);
  /** What the row says of its start, without its tags. */
  const said = (name: string) => says(name).filter(({ text }) => !["no repo", "no space"].includes(text));
  const run = (name: string) => [...startWith([...SHOP.start, name], "/s/shop"), { cwd: "/s/shop", timeout: 120_000 }];
  click("LAB-3");
  assert.deepEqual(world.asked, [run("LAB-3")]);
  await answer(STARTED);
  startAll();
  const refusal = "LAB-1 has no Repo label, and the space shop has several repos, so hive can't tell which one it is for:\n  repos/api → /code/api\n  repos/web → /code/web";
  await answer({ code: 1, stdout: "", stderr: `${refusal}\n` });
  assert.deepEqual(world.asked, ["LAB-3", "LAB-1", "LAB-2"].map(run));
  assert.deepEqual([can("LAB-1"), said("LAB-1"), said("LAB-2")], [true, [{ text: refusal, color: "ansi1" }], STARTING]);

  world.kept["hive-seen"] = { ...SHOP, across: { ...SHOP.across, folder: "/s/other" } };
  assert.deepEqual(said("LAB-2"), [], "another space's folder has starts of its own");
  world.kept["hive-seen"] = { ...SHOP, problem: "node ended with 1" };
  assert.deepEqual([can("LAB-1"), draw().ids.get("start-LAB-1").tip], [false, "Couldn't read the cards: node ended with 1"]);
});

test("a click on Start as it was drawn before you went to another space starts nothing", async () => {
  const { draw, click } = await readyPanel();
  const before = draw();
  world.space = "s2";
  click("LAB-1", before);
  assert.equal(world.asked.length, 0);
});

/** Each row is a way for the space you are in to have another team. */
const CHANGES: [what: string, change: () => void][] = [
  ["you go to a space with another team", () => (world.space = "s2")],
  ["you set another team in the settings", () => (world.kept["hive-teams"] = { ...TEAMS["hive-teams"], s1: "WEB" })],
];
for (const [what, change] of CHANGES) {
  test(`with the Agents tab showing, the count becomes the other team's when ${what}`, async () => {
    newWorld({ kept: { ...TEAMS } });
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
  newWorld({ kept: { ...TEAMS } });
  const { draw, minute, answer, pill } = await panel();
  draw();
  await answer(OK("LAB-1"));
  assert.deepEqual(pill(), ["Issues", "1"]);
  world.space = "s3";
  assert.deepEqual(pill(), ["Issues"]);
  minute();
  assert.equal(world.reads.length, 0);
});

test("the issues aren't read while Herdr's window can't be seen", async () => {
  newWorld({ kept: { ...TEAMS }, visible: false });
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
  newWorld({ kept: { ...TEAMS } });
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

/** The tab that shows when a read ends after you went to a space with another team. */
for (const tab of ["Issues", "Agents"]) {
  test(`a read that ends in another space, with the ${tab} tab showing, starts one of that space's team`, async () => {
    newWorld({ kept: { ...TEAMS } });
    const { pick, answer, texts } = await panel();
    pick("Issues");
    pick(tab);
    world.space = "s2";
    await answer(OK("LAB-1"));
    assert.ok(!texts().includes("LAB-1"), "nothing of the team of the space you left shows");
    assert.equal(world.reads.length, 1);
  });
}
