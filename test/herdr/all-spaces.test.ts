// Starts hive: none
// ALL in the space selector of the layout hive-v3: what is read while it is chosen, what
// Needs you, Agents, the head row and the three tiles of the view Cards then have, in which
// space a click acts, and what ends it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { context, fakeHerdr, newWorld, read as drawn, world } from "../fake-herdr.ts";

const V3 = JSON.parse(readFileSync(path.join(import.meta.dirname, "../..", "herdr/layouts/hive-v3.json"), "utf8"));
/** The node `id` in `node`, or undefined. */
const find = (node: any, id: string): any => (node.id === id ? node : (node.children ?? []).map((kid: any) => find(kid, id)).find(Boolean));

type Ended = { code: number; stdout: string; stderr: string };
const says = (data: unknown): Ended => ({ code: 0, stdout: JSON.stringify(data), stderr: "" });
const FAILS: Ended = { code: 1, stdout: "", stderr: "Error: it broke\n" };

/** Herdr's spaces, of which the first is active. */
const ONE = { id: "s1", name: "one", folder: "/code/api", active: true, tabs: [] as object[] };
const TWO = { id: "s2", name: "two", folder: "/code/web", active: false, tabs: [] as object[] };
const FAR = { id: "s3", name: "three", folder: "/code/far", active: false, tabs: [] as object[], machine: "studio" };

const way = (key: string, command: string) => ({ key, step: "build", command: ["node", "cli.ts", command] });
/** A card of the repo whose main folder is `repo`, as cards.ts gives it. */
const card = (repo: string, name: string, status: string, more: object = {}) => ({
  id: null, title: `About ${name}`, name, folder: `${repo}-worktrees/${name}`, status, text: "", since: 1000, steps: ["plan", "build"], at: 1, model: "", cost: null, pid: null, issue: null, link: null,
  asks: null, resume: null, answer: null, take: null, noTake: null, stop: null, follow: null, said: null, clear: null, yours: false, repo: null, ...more,
});
const ASKS = { asks: { key: "q1", quick: "yes", text: "Should it?", brief: null, command: ["node", "cli.ts", "answer"] } };
const STUCK = { resume: way("r1", "resume"), answer: way("r1", "answer"), take: way("r1", "take") };
const RUNS = { pid: 7, stop: way("x1", "stop"), follow: ["node", "cli.ts", "follow"] };

/** The command that starts a routine, as cards.ts gives it. */
const HIVE_DO = ["node", "/hive/src/cli.ts", "do"];
/** The routines of a group, by the three lists that cards.ts has of them. One with no `repo` is of the group's one repo. */
type Routines = Partial<Record<"running" | "ended" | "can", any[]>>;
/** What a group has in the read of several spaces: the repo in its Herdr space's folder, as `repo`, its cards, the Linear teams that it names, its routines, and with several repos the folder of its hive space, as `across`. */
type Its = { space: { id: string }; spaceName?: string | null; repo: string; cards?: any[]; teams?: string[]; routines?: Routines; across?: string };
/** What cards.ts prints of these groups. `routinesUnread` is the `unread` of the routines. */
const groupsOf = (its: Its[], { routinesUnread = [], ...more }: { routinesUnread?: object[]; [more: string]: unknown } = {}) => ({
  teamsUnread: [],
  groups: its.map(({ space, spaceName = null, teams = [], repo, across }) => ({ herdrSpace: space.id, spaceName, labels: [], teams, folder: across ?? repo, links: across === undefined ? null : [], watch: { folder: across ?? repo, start: ["node", "cli.ts", "watch"] }, empty: false })),
  repos: its.map(({ space, spaceName = null, repo }) => ({ herdrSpace: space.id, spaceName, repo: path.basename(repo), folder: repo, links: null })),
  routines: {
    ...Object.fromEntries((["running", "ended", "can"] as const).map((list) => [list, its.flatMap(({ space, spaceName = null, repo, routines = {} }) => (routines[list] ?? []).map((one) => ({ repo: path.basename(repo), ...one, herdrSpace: space.id, spaceName })))])),
    start: HIVE_DO,
    unread: routinesUnread,
  },
  watches: [],
  did: [],
  didUnread: [],
  cards: its.flatMap(({ space, spaceName = null, repo, cards = [] }) => cards.map((one) => ({ ...one, herdrSpace: space.id, spaceName, repo: path.basename(repo) }))),
  reads: its.map(({ space, repo, cards = [] }) => ({ herdrSpace: space.id, repo, label: null, labels: [], allLabels: true, namesIn: {}, space: null, spaceUnsure: false, noRepo: null, noGitIn: null, repos: null, closed: [], unread: [], cards: cards.map(({ folder }) => ({ folder, repo: null })) })),
  unread: [],
  ...more,
});
/** What it prints of the active space alone. */
const alone = (cards: object[]) => says({ repo: "/code/api", label: null, cards, watch: null, version: "1.2.3" });

/** V3 in the space s1 of `spaces`, whose cards were read as `own`, with what Herdr kept from its last run. */
async function v3(spaces: any[], own: object[] = [], kept: object = {}) {
  fakeHerdr();
  (globalThis as any).window = { paint_path: () => ({ size_full: () => ({ kids: [] }) }) }; // Herdr's own, for the lines of Dependencies and the comb of Needs you.
  newWorld({ layout: structuredClone(V3), spaces: structuredClone(spaces), kept });
  world.answer = (what: string, asked: any) => {
    if (what === "layout.select") find(world.layout, asked.stack).active = asked.child;
    if (what === "space.select") goTo(asked.id);
  };
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const ended = new Set<number>();
  const spawned: Promise<unknown>[] = [];
  /** The part of the layout, or the dialog, that Herdr gives these props, with the timers that it set. */
  const make = (props: object) => {
    world.props = props;
    const cx = context();
    const view: any = new Hive();
    view.init({}, cx);
    spawned.push(...cx.spawned);
    return { view, timers: cx.timers as { ms: number; tick: (cx: object) => void }[] };
  };
  const call = (body: (cx: any) => void) => {
    const cx = context();
    body(cx);
    spawned.push(...cx.spawned);
  };
  const parts: Record<string, ReturnType<typeof make>> = Object.fromEntries(["reader", "views", "needs", "issues", "pipeline", "card-timeline", "flow", "routines", "services-tile"].map((part) => [part, make({ part })]));
  const draw = (part: string) => {
    let all: any;
    call((cx) => (all = drawn(parts[part]!.view.render(cx))));
    return all as ReturnType<typeof drawn>;
  };
  /** The commands that are under way, each by its place, its script and what that was given. */
  const underWay = () => world.asked.map(([, [file, ...args]]: [string, string[]], i: number) => ({ i, script: path.basename(file!), args })).filter(({ i }: { i: number }) => !ended.has(i)) as { i: number; script: string; args: string[] }[];
  const end = async (i: number, how: Ended) => {
    ended.add(i);
    world.reads[i](how);
    await new Promise(setImmediate);
  };
  const isOfAll = ({ script, args }: { script: string; args: string[] }) => script === "cards.ts" && args[0] === "--group";
  const ofAll = () => underWay().filter(isOfAll);
  const ofActive = () => underWay().filter((one) => one.script === "cards.ts" && !isOfAll(one));
  const it = {
    draw,
    texts: (part: string) => draw(part).texts.map(({ text }) => text),
    /** The reads for ALL that are under way, by what each was given. */
    asks: () => ofAll().map(({ args }) => args),
    /** The one read for ALL that is under way ends so. */
    endAll: async (how: Ended) => {
      const [one, ...more] = ofAll();
      assert.ok(one !== undefined && more.length === 0, "one read for ALL is under way");
      await end(one.i, how);
    },
    endActive: async (how: Ended) => {
      for (const { i } of ofActive()) await end(i, how);
    },
    /** All that is under way but the reads for ALL ends, and what that starts, with `how` for a script, or what that gives for its arguments. */
    settle: async (how: Record<string, Ended | ((args: string[]) => Ended)>) => {
      for (let round = 0; round < 10; round++) {
        for (const { i, script, args } of underWay().filter((one) => !isOfAll(one))) {
          const ends = how[script];
          if (ends) await end(i, typeof ends === "function" ? ends(args) : ends);
        }
        await new Promise(setImmediate);
      }
    },
    /** The timer of a part that goes off every `ms`. */
    tick: (part: string, ms: number) => parts[part]!.timers.filter((timer) => timer.ms === ms).forEach(({ tick }) => call(tick)),
    click: (part: string, id: string) => {
      const element = draw(part).ids.get(id);
      assert.ok(element !== undefined && "click" in element, `${id} takes a click`);
      call((cx) => element.click({}, cx));
    },
    /** A click in the dialog that was opened last. */
    inDialog: (id: string) => {
      const { view } = make({ ...world.overlays.at(-1).props, overlay: "o1" });
      call((cx) => drawn(view.render(cx)).ids.get(id).click({}, cx));
    },
    /** A click on a line of the space menu. */
    pick: (line: string) => {
      const { view } = make({ part: "space-menu", overlay: "o1" });
      call((cx) => drawn(view.render(cx)).ids.get(`space-menu-${line}`).click({}, cx));
      draw("reader"); // Herdr draws all anew once something that is kept has changed.
    },
    /** Herdr loads the panel again. */
    reloads: () => {
      for (const part of Object.keys(parts)) parts[part] = make({ part });
    },
    selector: () => drawn(draw("views").ids.get("space-selector")).texts.map(({ text }) => text)[1],
    menu: () => {
      const { view } = make({ part: "space-menu", overlay: "o1" });
      return drawn(view.render(context())).texts.map(({ text }) => text);
    },
    count: (name: string) => drawn(draw("views").ids.get(`v3-count-${name}`)).texts[0]!.text,
  };
  await it.endActive(alone(own));
  return it;
}

/** Goes to the space with this id. */
function goTo(id: string): void {
  for (const space of world.spaces) space.active = space.id === id;
}

const ALL = "hive-all";
const API = "/code/api";
const WEB = "/code/web";

test("a click on ALL, the first line of the space menu, closes the menu, asks Herdr for no space, has the tick alone and is the button's name, also once the panel is loaded again", async () => {
  const it = await v3([ONE, TWO]);
  assert.deepEqual(it.menu(), ["ALL", "✓", "one", "two"]);
  assert.equal(it.selector(), "one");
  it.pick(ALL);
  assert.deepEqual([world.closed, world.runs.filter(([what]: [string]) => what === "space.select")], [["o1"], []]);
  const isAll = () => assert.deepEqual([it.menu(), it.selector()], [["✓", "ALL", "one", "two"], "ALL"]);
  isAll();
  assert.deepEqual(it.asks(), [["--group", "s1", API, "--group", "s2", WEB]], "the cards of both spaces are read at once");
  await it.endAll(says(groupsOf([{ space: ONE, repo: API }, { space: TWO, repo: WEB }])));
  it.reloads();
  isAll();
  assert.equal(it.asks().length, 1, "and are read again");
  assert.ok(it.texts("needs").includes("Looking for cards."), "what was read before the panel was loaded doesn't show");
});

test("with ALL chosen, Needs you, Agents and the counts have the cards of two spaces, each row with its hive space's name or else its Herdr space's, and Issues has the issues of both spaces' teams and marks those with a card in either", async () => {
  const mine = card(API, "mine", "Working", { id: "LAB-1", ...RUNS });
  const stuck = card(API, "stuck", "Stuck", STUCK);
  const asks = card(WEB, "asks", "Asking", { id: "PHY-1", ...ASKS });
  const it = await v3([ONE, TWO], [mine, stuck], { "hive-teams": { s1: "LAB" } });
  const before = structuredClone(world.kept["hive-seen"]);
  it.pick(ALL);
  assert.ok(it.texts("needs").includes("Looking for cards."));
  await it.endAll(says(groupsOf([{ space: ONE, repo: API, cards: [stuck, mine] }, { space: TWO, spaceName: "beta", repo: WEB, cards: [asks], teams: ["PHY"] }])));

  const needs = it.draw("needs");
  assert.deepEqual([...needs.ids.keys()].filter((id) => String(id).startsWith("needs-card-")), [asks, stuck].map(({ folder }) => `needs-card-${folder}`), "those that ask come first, whichever space they are in");
  const tagIn = (ids: Map<string, any>, id: string) => drawn(ids.get(id)).texts.map(({ text }) => text);
  assert.deepEqual([asks, stuck].map(({ folder }) => tagIn(needs.ids, `needs-space-${folder}`)), [["beta"], ["one"]]);
  assert.deepEqual(drawn(needs.ids.get("needs-figures")).texts.slice(0, 3).map(({ text }) => text), ["3", "/", "2"]);
  assert.deepEqual([it.count("needs"), it.count("working")], ["2", "1"]);

  it.click("issues", "tab-Agents");
  const agents = it.draw("issues");
  assert.deepEqual(drawn(agents.ids.get("tab-Agents")).texts.map(({ text }) => text), ["Agents", "3"]);
  assert.deepEqual([asks, stuck, mine].map(({ folder }) => [`space-${folder}`, `repo-${folder}`].map((id) => tagIn(agents.ids, id)[0])), [["beta", "web"], ["one", "api"], ["one", "api"]]);
  assert.deepEqual(tagIn(agents.ids, `card-${asks.folder}`).filter((text) => ["beta", "web"].includes(text)), ["beta", "web"], "the space's comes before the repo's");

  assert.deepEqual(world.kept["hive-seen"], before, "what was read of the active space stays as it was");
  it.click("issues", "tab-Issues");
  await it.settle({ "issues.ts": (teams) => says({ issues: teams.flatMap((team) => [issue(`${team}-1`), issue(`${team}-2`)]) }) });
  const { ids } = it.draw("issues");
  assert.deepEqual(drawn(ids.get("tab-Issues")).texts.map(({ text }) => text), ["Issues", "4"]);
  assert.deepEqual(["LAB-1", "LAB-2", "PHY-1", "PHY-2"].map((id) => [ids.has(`issue-${id}`), ids.has(`issue-card-${id}`)]), [[true, true], [true, false], [true, true], [true, false]]);
});

test("with ALL chosen, what the panel lists has the worktrees of every space that can't be opened, so that their cards keep their cells in the comb of Needs you", async () => {
  const it = await v3([ONE, TWO]);
  const { listed }: any = await import("../../herdr/mods/hive/all-spaces.js");
  it.pick(ALL);
  assert.deepEqual(listed().closed, [], "before the first read");
  const read = groupsOf([{ space: ONE, repo: API }, { space: TWO, repo: WEB }]);
  const shut = [API, WEB].map((repo) => `${repo}-worktrees/shut`);
  await it.endAll(says({ ...read, reads: read.reads.map((one, i) => ({ ...one, closed: [shut[i]] })) }));
  assert.deepEqual(listed().closed, shut);
});

/** An open issue of Linear, as issues.ts prints it. */
const issue = (name: string, ...labels: string[]) => ({ id: name, identifier: name, title: `About ${name}`, url: "https://linear.app", state: { name: "Todo", type: "unstarted", position: 1 }, parent: null, labels, blockers: [] });

test("with ALL chosen, the tile Pipeline goes by the issues of every space's teams, and by those of the active space at once when ALL ends, and ALL chosen again shows nothing of what it had read", async () => {
  const it = await v3([ONE, TWO], [], { "hive-teams": { s1: "LAB" } });
  const { issuesHere }: any = await import("../../herdr/mods/hive/issues.js"); // TypeScript takes it for issues.ts, which is beside it.
  const here = () => issuesHere().list?.map(({ identifier }: { identifier: string }) => identifier);
  const both = says(groupsOf([{ space: ONE, repo: API }, { space: TWO, repo: WEB, teams: ["PHY"] }]));
  /** Linear has the issue `n` of each team. */
  const linearHas = (n: number) => it.settle({ "issues.ts": (teams) => says({ issues: teams.map((team) => issue(`${team}-${n}`)) }) });
  const names = () => it.texts("issues").filter((text) => /^[A-Z]+-\d$/.test(text));
  it.pick(ALL);
  await it.endAll(both);
  it.draw("issues");
  await linearHas(1);
  assert.deepEqual([names(), here()], [["LAB-1", "PHY-1"], ["LAB-1", "PHY-1"]]);

  it.tick("issues", 60_000); // Both are read once more, and ALL ends before those reads do.
  it.pick("s1");
  it.pick(ALL); // With no draw of the section between.
  await it.endAll(both);
  assert.deepEqual([names(), it.texts("issues").includes("Reading the open issues of LAB and PHY.")], [[], true]);
  await linearHas(2);
  assert.deepEqual([names(), here()], [[], undefined], "a read from before doesn't show");
  await linearHas(3);
  assert.deepEqual([names(), here()], [["LAB-3", "PHY-3"], ["LAB-3", "PHY-3"]]);

  it.pick("s1");
  assert.deepEqual([names(), here()], [["LAB-2"], ["LAB-2"]]);
});

type V = Awaited<ReturnType<typeof v3>>;
type Drawn = ReturnType<typeof drawn>;
const words = (tree: any): string[] => drawn(tree).texts.map(({ text }) => text);

const NOON = new Date(2026, 11, 23, 12).getTime();
/** Two factories of hive's spaces, the second of which only a repo of beta uses. */
const MAIN = "/hive/factories/main";
const TEXT = "/spaces/beta/factories/text";
const factory = (folder: string, steps: string[]) => ({ folder, graph: { steps: steps.map((name) => ({ name })), starts: [{ step: steps[0] }], edges: steps.map((from, i) => ({ from, to: steps[i + 1] ?? "end" })) } });
const FACTORIES = [factory(MAIN, ["plan", "build"]), factory(TEXT, ["write"])];
const LISTED = says({ spaces: [{ name: "acme", uses: { folder: MAIN }, factories: FACTORIES.slice(0, 1) }, { name: "beta", uses: { folder: MAIN }, repos: [{ name: "site", uses: { folder: TEXT } }], factories: FACTORIES }] });
/** What is logged in each of these repos: a card of that name that has merged, and how many seconds another was at plan. */
const LOGGED: Record<string, [merged: string, plan: number]> = { [API]: ["LAB-8", 60], [WEB]: ["PHY-8", 600], "/code/docs": ["LAB-8", 60], "/work/docs": ["PHY-8", 600] };
const figuresOf = (folders: string[], unread: object[] = []) => says({
  merged: folders.map((repo) => ({ repo, time: new Date(NOON - 60_000).toISOString(), title: `About ${LOGGED[repo]![0]}`, name: LOGGED[repo]![0], factory: MAIN })),
  lines: folders.map((repo) => ({ repo, time: new Date(NOON - 3_600_000).toISOString(), step: "plan", event: "done", seconds: LOGGED[repo]![1] })),
  unread,
});
/** What Flow shows of any repos, of which `merged` cards merged. */
const flowOf = (merged: number, unread: object[] = []) => {
  const none = { median: null, most: null, medianAt: null, mostAt: null };
  return says({ flows: { "14d": { merged, took: "1h 52m", sentBack: 38, neededYou: 41, steps: [], waits: none } }, unread });
};
const READS = { "factories.ts": LISTED, "pipeline-reads.ts": (folders: string[]) => figuresOf(folders), "flow-log.ts": flowOf(5), "card-timeline-log.ts": says({ pid: null, lines: [] }) };

/** V3 with Cards showing at noon, once ALL is chosen and these groups were read, and all that the tiles then read has ended, with `how` in place of READS for what it has. */
async function cardsInAll(t: TestContext, its: Its[], how: Parameters<V["settle"]>[0] = {}, own: object[] = []) {
  t.mock.timers.enable({ apis: ["Date"], now: NOON });
  const it = await v3([ONE, TWO], own, { "hive-teams": { s1: "LAB" } });
  const { pickV3View }: any = await import("../../herdr/mods/hive/v3-view.js");
  pickV3View("cards");
  t.after(() => pickV3View("overview"));
  it.pick(ALL);
  await it.endAll(says(groupsOf(its)));
  const settle = async () => {
    for (const part of ["issues", "pipeline", "card-timeline", "flow"]) it.draw(part);
    await it.settle({ ...READS, ...how });
  };
  await settle();
  return { ...it, settle };
}
/** What is in each column of Pipeline, by the ids of its cards, its merged ones as their names and its issues, in order. */
const columnsIn = ({ ids }: Drawn) => {
  const its = (id: string, start: string) => ids.get(id).kids.map(({ elementId }: any) => elementId.slice(start.length));
  const steps = ids.get("pipeline-columns").kids.map(({ elementId }: any) => elementId).slice(1, -1).map((id: string) => id.slice("pipeline-step-".length));
  return {
    todo: its("pipeline-todo-issues", "pipeline-issue-"),
    steps: Object.fromEntries(steps.map((step: string) => [step, its(`pipeline-step-${step}-cards`, "pipeline-card-")])),
    merged: words(ids.get("pipeline-merged-cards")).filter((text) => /^[A-Z]+-\d+$/.test(text)),
  };
};
const tagsIn = ({ ids }: Drawn) => [...ids.keys()].filter((id) => /^pipeline-(space|merged-space|issue-space)-/.test(String(id)));
const inFactory = (repo: string, name: string, status: string, more: object = {}) => card(repo, name, status, { factory: MAIN, ...more });

test("with ALL chosen, Pipeline has the cards under way, the merged ones and the issues in Todo of two spaces on the same factory, each with its space's name between its title and its name, and figures of both, and those of the active space alone once ALL ends", async (t) => {
  const mine = inFactory(API, "mine", "Asking", { at: 0, since: NOON - 60_000 });
  const theirs = inFactory(WEB, "theirs", "Working", { since: NOON - 120_000 });
  const it = await cardsInAll(t, [{ space: ONE, spaceName: "acme", repo: API, cards: [mine] }, { space: TWO, spaceName: "beta", repo: WEB, cards: [theirs], teams: ["PHY"] }], {
    "issues.ts": (teams) => says({ issues: [issue("LAB-1", "Space/acme"), issue("LAB-2"), ...(teams.includes("PHY") ? [issue("PHY-1", "Space/beta")] : [])] }),
  }, [mine]);
  const all = it.draw("pipeline");
  assert.deepEqual(words(all.ids.get("pipeline-head")), ["Pipeline", "2", "cards under way", "1", "need you", "3", "wait to start", "2", "merged today", "Factory", "main", "text", "All repos", "api in acme", "web in beta"]);
  assert.deepEqual(columnsIn(all), { todo: ["LAB-1", "LAB-2", "PHY-1"], steps: { plan: [mine.folder], build: [theirs.folder] }, merged: ["LAB-8", "PHY-8"] });
  assert.deepEqual([mine, theirs].map(({ folder }) => words(all.ids.get(`pipeline-card-${folder}`))), [["About mine", "acme", "mine", "1m"], ["About theirs", "beta", "theirs", "2m"]]);
  assert.deepEqual([0, 1].map((i) => words(all.ids.get(`pipeline-merged-card-${i}`))), [["About LAB-8", "acme", "LAB-8", "11:59"], ["About PHY-8", "beta", "PHY-8", "11:59"]]);
  assert.deepEqual(["LAB-1", "LAB-2", "PHY-1"].map((id) => words(all.ids.get(`pipeline-issue-${id}`))), [["About LAB-1", "acme", "LAB-1"], ["About LAB-2", "no space", "LAB-2"], ["About PHY-1", "beta", "PHY-1"]]);
  assert.equal(all.ids.get("pipeline-issue-space-LAB-2").tip, "No watch starts it from Todo until it has the label of its space");
  assert.equal(tagsIn(all).length, 7);
  assert.deepEqual(words(all.ids.get("pipeline-step-plan-time")), ["median 5m"], "where the one repo has 1m and the other 10m");

  it.pick("s1");
  await it.settle();
  const one = it.draw("pipeline");
  assert.deepEqual([tagsIn(one), columnsIn(one)], [[], { todo: ["LAB-1", "LAB-2"], steps: { plan: [mine.folder], build: [] }, merged: ["LAB-8"] }]);
  assert.deepEqual(words(one.ids.get("pipeline-step-plan-time")), ["median 1m"]);
});

test("with ALL chosen, Pipeline has a chip for each repo of every space, which keeps only that one's cards, merged cards and issues, also beside one of the same name, and the factories of every space, and a pick holds until a read surely has its repo no more", async (t) => {
  const [ours, theirs] = ["/code/docs", "/work/docs"];
  const [a, b] = [inFactory(ours, "a", "Working"), inFactory(theirs, "b", "Working")];
  const acme: Its = { space: ONE, spaceName: "acme", repo: ours, cards: [a] };
  const beta: Its = { space: TWO, spaceName: "beta", repo: theirs, cards: [b], teams: ["PHY"] };
  const it = await cardsInAll(t, [acme, beta], { "issues.ts": says({ issues: [issue("LAB-1", "Space/acme"), issue("LAB-2"), issue("PHY-1", "Space/beta")] }) });
  const both = { todo: ["LAB-1", "LAB-2", "PHY-1"], steps: { plan: [], build: [a.folder, b.folder] }, merged: ["LAB-8", "PHY-8"] };
  const now = () => columnsIn(it.draw("pipeline"));
  const chips = () => words(it.draw("pipeline").ids.get("pipeline-repos"));
  const picked = () => it.draw("pipeline").ids.get("pipeline-repos").kids.filter((kid: any) => !("click" in kid)).flatMap(words);
  assert.deepEqual([chips(), picked(), now()], [["All repos", "docs in acme", "docs in beta"], ["All repos"], both]);
  /** Each row is the chip to click, and what that leaves. */
  for (const [repo, left, median] of [
    [ours, { todo: ["LAB-1"], steps: { plan: [], build: [a.folder] }, merged: ["LAB-8"] }, "median 1m"],
    [theirs, { todo: ["PHY-1"], steps: { plan: [], build: [b.folder] }, merged: ["PHY-8"] }, "median 10m"],
  ] as const) {
    it.click("pipeline", `pipeline-repo-${repo}`);
    assert.deepEqual([now(), words(it.draw("pipeline").ids.get("pipeline-step-plan-time"))], [left, [median]], repo);
  }

  const reads = async (its: Its[], more: Parameters<typeof groupsOf>[1] = {}) => {
    it.tick("reader", 5000);
    await it.endAll(says(groupsOf(its, more)));
    await it.settle();
  };
  await reads([acme], { unread: [{ herdrSpace: "s2", repo: null, why: "It broke off." }] });
  assert.deepEqual([now().steps, it.draw("pipeline").ids.has("pipeline-repos")], [{ plan: [], build: [a.folder] }, false], "all repos show, of which there is one");
  await reads([acme, beta]);
  assert.deepEqual(picked(), ["docs in beta"], "that read couldn't tell");
  await reads([acme]);
  await reads([acme, beta]);
  assert.deepEqual([picked(), now()], [["All repos"], both], "it was gone for a while");

  const factories = () => it.draw("pipeline").ids.get("pipeline-factories").kids.map(words).flat();
  assert.deepEqual(factories(), ["main", "text"], "text is there, which only beta uses");
  it.click("pipeline", `pipeline-factory-${TEXT}`);
  assert.deepEqual(now(), { ...both, steps: { write: [] }, merged: [] });
  it.click("pipeline", `pipeline-factory-${MAIN}`);
  assert.deepEqual(now(), both);
});

test("with ALL chosen, a click on a card of any space in Pipeline has Card timeline show its run with its space's name, also while its space can't be read, and Flow has the figures of the cards of both spaces", async (t) => {
  const [mine, theirs] = [inFactory(API, "mine", "Working"), inFactory(WEB, "theirs", "Working")];
  const acme: Its = { space: ONE, spaceName: "acme", repo: API, cards: [mine, inFactory(API, "over", "Finished")] };
  const beta: Its = { space: TWO, spaceName: "beta", repo: WEB, cards: [theirs] };
  const it = await cardsInAll(t, [acme, beta], { "issues.ts": says({ issues: [] }) });
  const askedFor = (script: string): string[][] => world.asked.map(([, [file, ...args]]: [string, string[]]) => [path.basename(file!), ...args]).filter(([file]: string[]) => file === script).map(([, ...args]: string[]) => args);
  const head = () => words(it.draw("card-timeline").ids.get("card-timeline-head")).slice(0, 3);
  assert.deepEqual(it.texts("card-timeline"), ["Card timeline", "Pick a card in Pipeline."]);
  /** Each row is a card, the repo whose log has its run, and the name of its space. */
  for (const [{ name, folder }, repo, space] of [[theirs, WEB, "beta"], [mine, API, "acme"], [theirs, WEB, "beta"]] as const) {
    it.click("pipeline", `pipeline-card-${folder}`);
    await it.settle();
    assert.deepEqual([head(), askedFor("card-timeline-log.ts").at(-1)], [[name, space, `About ${name}`], [repo, name, folder]]);
    assert.ok(it.draw("pipeline").ids.has(`pipeline-tint-${folder}`));
  }
  const repos = [{ name: "api in acme", folder: API, underWay: ["mine"] }, { name: "web in beta", folder: WEB, underWay: ["theirs"] }];
  assert.deepEqual(askedFor("flow-log.ts").map(([asked]) => JSON.parse(asked!)), [repos]);
  assert.deepEqual(words(it.draw("flow").ids.get("flow-figures")), ["5", "merged", "1h 52m", "start to merge", "38%", "sent back", "41%", "needed you"]);

  const { pickedCard }: any = await import("../../herdr/mods/hive/card-pick.js");
  const reads = async (its: Its[], more: Parameters<typeof groupsOf>[1] = {}) => {
    it.tick("reader", 5000);
    await it.endAll(says(groupsOf(its, more)));
  };
  const waiting = () => words(it.draw("pipeline").ids.get("pipeline-wait"))[0];
  assert.equal(waiting(), "0");
  await reads([acme], { unread: [{ herdrSpace: "s2", repo: null, why: "It broke off." }] });
  assert.deepEqual([pickedCard(), head()], [theirs.folder, ["theirs", "beta", "About theirs"]], "it stays as it was");
  assert.equal(waiting(), "–", "the repos of that space may name another team");
  it.pick("s1");
  assert.deepEqual(head().slice(0, 2), ["theirs", "About theirs"], "ALL has ended");
  it.pick(ALL);
  await it.endAll(says(groupsOf([acme, beta])));
  await reads([acme, { ...beta, cards: [] }]);
  assert.deepEqual([pickedCard(), it.texts("card-timeline")], [null, ["Card timeline", "Pick a card in Pipeline."]], "its run is over");
});

test("with ALL chosen, Pipeline and Flow each name the repo whose log can't be read, with its space and why, with signs for control characters, and have the figures of the others", async (t) => {
  const [docs, why] = ["/code/docs", "It is shut."];
  const it = await cardsInAll(t, [{ space: ONE, spaceName: "ac\u001bme", repo: docs }, { space: TWO, spaceName: "beta", repo: WEB }], {
    "issues.ts": says({ issues: [] }),
    "pipeline-reads.ts": (folders) => figuresOf(folders.filter((folder) => folder !== docs), [{ repo: docs, why }]),
    "flow-log.ts": ([repos]) => flowOf(5, JSON.parse(repos!).filter(({ folder }: { folder: string }) => folder === docs).map(({ name }: { name: string }) => ({ name, why }))),
  });
  const note = { text: `Couldn't read the log of docs in ac␛me: ${why}`, color: "ansi1" };
  const pipeline = it.draw("pipeline");
  assert.deepEqual(drawn(pipeline.ids.get("pipeline-note-0")).texts, [note]);
  assert.deepEqual([columnsIn(pipeline).merged, words(pipeline.ids.get("pipeline-step-plan-time"))], [["PHY-8"], ["median 10m"]]);
  const flow = it.draw("flow");
  assert.deepEqual(drawn(flow.ids.get("flow-unread")).texts, [note]);
  assert.deepEqual(words(flow.ids.get("flow-figures")).slice(0, 2), ["5", "merged"]);
});

/** Each row is what is done on a card, the card, and how. */
const ACTS: [what: string, card: any, act: (it: V, folder: string) => void, command: string[]][] = [
  ["an answer", card(WEB, "theirs", "Asking", ASKS), (it, folder) => (it.click("needs", `needs-card-${folder}`), it.inDialog("ask-yes")), ["node", "cli.ts", "answer", "yes"]],
  ["a resume", card(WEB, "theirs", "Stuck", STUCK), (it, folder) => (it.click("needs", `needs-card-${folder}`), it.inDialog("stuck-resume")), ["node", "cli.ts", "resume"]],
  ["Take over", card(WEB, "theirs", "Stuck", STUCK), (it, folder) => (it.click("needs", `needs-card-${folder}`), it.inDialog("stuck-take")), ["node", "cli.ts", "take"]],
  ["Follow", card(WEB, "theirs", "Working", RUNS), (it, folder) => (it.click("issues", "tab-Agents"), it.click("issues", `follow-${folder}`)), ["node", "cli.ts", "follow"]],
];
for (const [what, theirs, act, command] of ACTS) {
  test(`with ALL chosen, ${what} on a card of a space other than the active one opens its tab in that card's space`, async () => {
    const it = await v3([ONE, TWO]);
    it.pick(ALL);
    await it.endAll(says(groupsOf([{ space: ONE, repo: API }, { space: TWO, repo: WEB, cards: [theirs] }])));
    act(it, theirs.folder);
    it.tick("needs", 300); // Needs you sends what a dialog took.
    await it.settle({ "cards.ts": says({ repo: WEB, cards: [theirs], noRepo: null, noGitIn: null }), "idle.ts": says({ idle: [], bare: [], gone: [], ended: [] }) });
    const tabs = world.runs.filter(([asked]: [string]) => asked === "tab.new").map(([, { space, folder, argv }]: [string, any]) => ({ space, folder, argv }));
    assert.deepEqual(tabs, [{ space: "s2", folder: theirs.folder, argv: command }]);
  });
}

test("with ALL chosen, the dialog of a See PR card of another space has the card, and says so once it is gone", async () => {
  const theirs = card(WEB, "theirs", "See PR", { at: 2, text: "ready to merge" });
  const it = await v3([ONE, TWO]);
  it.pick(ALL);
  const has = (...cards: object[]) => it.endAll(says(groupsOf([{ space: ONE, repo: API }, { space: TWO, repo: WEB, cards }])));
  await has(theirs);
  it.click("needs", `needs-card-${theirs.folder}`);
  world.props = { ...world.overlays[0].props, overlay: "o1" };
  const { StandsDialog }: any = await import("../../herdr/mods/hive/stands-dialog.js");
  const dialog = new StandsDialog(context());
  const { THEME } = await import("../fake-herdr.ts");
  const texts = () => drawn(dialog.draw(THEME)).texts.map(({ text }) => text);
  assert.ok(texts().includes("ready to merge"));
  it.tick("reader", 5000);
  await has();
  assert.ok(texts().includes("The card is gone."));
});

test("with ALL chosen, an answer that wasn't sent to a card of another space is said in Needs you, and goes once a read shows that hive has taken it", async () => {
  const theirs = card(WEB, "theirs", "Asking", ASKS);
  const it = await v3([ONE, TWO]);
  it.pick(ALL);
  const has = (...cards: object[]) => it.endAll(says(groupsOf([{ space: ONE, repo: API }, { space: TWO, repo: WEB, cards }])));
  await has(theirs);
  world.kept["hive-v3-unsent"] = { q1: { title: "Theirs", folder: theirs.folder, place: WEB, text: "yes", why: "It broke.", after: { card: theirs, of: "asks" } } };
  const isSaid = () => it.draw("needs").ids.has("needs-unsent-q1");
  it.tick("needs", 300);
  assert.ok(isSaid());
  it.tick("reader", 5000);
  await it.endAll(says(groupsOf([{ space: ONE, repo: API }], { unread: [{ herdrSpace: "s2", repo: null, why: "It broke off." }] })));
  it.tick("needs", 300);
  assert.ok(isSaid(), "also while that space can't be read");
  it.tick("reader", 5000);
  await has({ ...theirs, status: "Working", asks: null });
  it.tick("needs", 300);
  assert.ok(!isSaid());
});

/** Each row is a way to end ALL, chosen in s1, and the name that the button then has. */
const ENDS: [what: string, end: (it: V) => void, name: string][] = [
  ["choosing another space in the menu", (it) => it.pick("s2"), "two"],
  ["choosing the space that is active already", (it) => it.pick("s1"), "one"],
  [
    "going to another space in Herdr, also once you are back",
    (it) => {
      goTo("s2");
      assert.equal(it.selector(), "two", "before the panel has looked again");
      it.draw("reader");
      goTo("s1");
      it.draw("reader");
    },
    "one",
  ],
];
for (const [what, end, name] of ENDS) {
  test(`${what} ends ALL, and a read for it that ends later changes nothing`, async () => {
    const theirs = card(WEB, "theirs", "Asking", ASKS);
    const all = says(groupsOf([{ space: ONE, repo: API }, { space: TWO, repo: WEB, cards: [theirs] }]));
    const it = await v3([ONE, TWO]);
    it.pick(ALL);
    await it.endAll(all);
    assert.ok(it.draw("needs").ids.has(`needs-card-${theirs.folder}`));
    it.tick("reader", 5000);
    end(it);
    await it.endAll(all);
    await it.endActive(alone([]));
    assert.equal(it.selector(), name);
    assert.equal(it.menu()[0], "ALL", "with no tick before it");
    assert.ok(!it.draw("needs").ids.has(`needs-card-${theirs.folder}`));
    assert.equal(world.kept["hive-seen-all"] ?? null, null);
    it.tick("reader", 5000);
    assert.deepEqual(it.asks(), [], "nothing is read for ALL any more");
  });
}

const DOCS = { herdrSpace: "s2", repo: "docs", why: "It is shut." };
/** Each row is what is missing, Herdr's other spaces, what the read has of s2, if it is read, what it can't read, the line that says it with its colour, and the count of what isn't there. */
const MISSING: [what: string, others: object[], two: object | null, unread: object[], line: string, color: string, none: string][] = [
  ["a space on another computer", [TWO, FAR], {}, [], "three is on another computer, so its cards aren't here.", "muted", "0"],
  ["three spaces on another computer", [FAR, { ...FAR, id: "s4", name: "four" }, { ...FAR, id: "s5", name: "five" }], null, [], "three, four and five are on another computer, so their cards aren't here.", "muted", "0"],
  ["a space that can't be read", [TWO], null, [{ herdrSpace: "s2", repo: null, why: "It is broken." }], "Couldn't read the cards of two: It is broken.", "ansi1", "–"],
  ["a repo that can't be read", [TWO], { spaceName: "beta" }, [DOCS], "Couldn't read the cards of docs in beta: It is shut.", "ansi1", "–"],
  ["a repo of no hive space that can't be read", [TWO], {}, [DOCS], "Couldn't read the cards of docs in two: It is shut.", "ansi1", "–"],
];
for (const [what, others, two, unread, line, color, none] of MISSING) {
  test(`with ALL chosen and ${what}, the other cards show, and Needs you, Agents and Pipeline each say what is missing`, async () => {
    const asks = inFactory(API, "asks", "Asking", ASKS);
    const it = await v3([ONE, ...others]);
    it.pick(ALL);
    assert.deepEqual(it.asks().map((args) => args.filter((_, i) => args[i - 1] === "--group")), [others.includes(TWO) ? ["s1", "s2"] : ["s1"]]);
    await it.endAll(says(groupsOf([{ space: ONE, repo: API, cards: [asks] }, ...(two === null ? [] : [{ space: TWO, repo: WEB, ...two }])], { unread })));
    it.click("issues", "tab-Agents");
    for (const [part, id] of [["needs", `needs-card-${asks.folder}`], ["issues", `card-${asks.folder}`], ["pipeline", `pipeline-card-${asks.folder}`]] as const) {
      const { ids, texts } = it.draw(part);
      assert.ok(ids.has(id), part);
      assert.deepEqual(texts.filter(({ text }) => text === line), [{ text: line, color }], part);
    }
    assert.equal(drawn(it.draw("pipeline").ids.get("pipeline-todo-note")).texts[0]!.color, unread.some(({ repo }: any) => repo === null) ? "ansi1" : "muted", "no team is known, which is wrong only when a space couldn't be read");
    assert.equal(drawn(it.draw("needs").ids.get("needs-count-stuck")).texts[0]!.text, none);
    assert.deepEqual([it.count("needs"), it.count("working")], ["1", none]);
  });
}

test("with ALL chosen and every space on another computer, nothing is read for it, the counts are 0, and Needs you and Agents say only that", async () => {
  const line = "three is on another computer, so its cards aren't here.";
  const it = await v3([{ ...FAR, active: true }]);
  it.pick(ALL);
  await new Promise(setImmediate);
  assert.deepEqual(it.asks(), []);
  assert.deepEqual([it.count("needs"), it.count("working")], ["0", "0"]);
  it.click("issues", "tab-Agents");
  assert.deepEqual(drawn(it.draw("needs").ids.get("needs-rows")).texts.map(({ text }) => text), [line]);
  const agents = it.texts("issues");
  assert.ok(agents.includes(line) && !agents.some((text) => /^(No cards yet|Looking)/.test(text)));
});

test("with ALL chosen, a read that fails leaves the cards of the one before, and says why, also in the dialog of one", async () => {
  const theirs = card(WEB, "theirs", "See PR", { at: 2, text: "ready to merge" });
  const it = await v3([ONE, TWO]);
  it.pick(ALL);
  await it.endAll(says(groupsOf([{ space: ONE, repo: API }, { space: TWO, repo: WEB, cards: [theirs] }])));
  it.tick("reader", 5000);
  await it.endAll(FAILS);
  it.click("issues", "tab-Agents");
  const line = "Couldn't read the cards: Error: it broke";
  for (const [part, id] of [["needs", `needs-card-${theirs.folder}`], ["issues", `card-${theirs.folder}`]] as const) {
    const { ids, texts } = it.draw(part);
    assert.deepEqual([ids.has(id), texts.filter(({ text }) => text === line)], [true, [{ text: line, color: "ansi1" }]], part);
  }
  assert.deepEqual([it.count("needs"), it.count("working")], ["1", "–"]);
  const { seenIn } = await import("../../herdr/mods/hive/all-spaces.js");
  const { cards, problem } = seenIn("s2");
  assert.deepEqual([cards.map(({ folder }: { folder: string }) => folder), problem], [[theirs.folder], "Error: it broke"]);
});

test("with ALL chosen and the watches of two spaces running, Stop on the row of one in the tile Services interrupts only its watch, and Start then opens a tab in that space, while the other still says watch on", async () => {
  const it = await v3([ONE, TWO]);
  /** The watches of both, by their pids, or null for one that is off. */
  const has = (one: number | null, two: number | null) => it.endAll(says(groupsOf([{ space: ONE, repo: API }, { space: TWO, spaceName: "beta", repo: WEB }], {
    watches: [["s1", null, "api", one] as const, ["s2", "beta", "web", two] as const].map(([herdrSpace, spaceName, repo, pid]) => ({ herdrSpace, spaceName, repo, running: pid !== null, process: pid && { pid, since: 1 }, why: null })),
  })));
  const row = (id: string) => drawn(it.draw("services-tile").ids.get(`services-tile-space-${id}`)).texts.map(({ text }) => text);
  it.pick(ALL);
  await has(11, 12);
  assert.deepEqual([row("s1"), row("s2")], [["one", "watch on", "Stop"], ["beta", "watch on", "Stop"]]);
  it.click("services-tile", "services-tile-watch-s2");
  const stops = () => world.asked.filter(([, [file]]: [string, string[]]) => path.basename(file!) === "stop.ts").map(([, [, ...pids]]: [string, string[]]) => pids);
  assert.deepEqual(stops(), [["12"]]);
  await it.settle({ "stop.ts": { code: 0, stdout: "", stderr: "" } });
  assert.deepEqual([row("s1"), row("s2")], [["one", "watch on", "Stop"], ["beta", "stopping…", "Stop"]]);
  it.tick("reader", 5000);
  await has(11, null);
  assert.deepEqual([row("s1"), row("s2")], [["one", "watch on", "Stop"], ["beta", "watch off", "Start"]]);
  it.click("services-tile", "services-tile-watch-s2");
  assert.deepEqual(world.runs.filter(([what]: [string]) => what === "tab.new"), [["tab.new", { name: "hive watch", space: "s2", folder: WEB, argv: ["node", "cli.ts", "watch"], focus: false }]]);
  assert.equal(stops().length, 1);
  assert.equal(it.selector(), "ALL");
});

const NOW = new Date(2026, 0, 5, 18, 0).getTime();
const SINCE = new Date(2026, 0, 5, 14, 2).getTime();
const canStart = (name: string, more: object = {}) => ({ name, description: `Does ${name}.`, card: false, issues: null, ...more });
const going = (pid: number, more: object = {}) => ({ name: "flaky-tests", pid, since: SINCE, ended: 4, waiting: 2, ...more });
const over = (id: string, hour: number, more: object = {}) => ({ id, name: "guard", time: new Date(2026, 0, 5, hour, 0).toISOString(), how: "stopped", runs: 4, ...more });
const BETA = "/spaces/beta";

test("with ALL chosen, Routines has the routines of a space with one repo and of one with two, those that can be started by space and then by repo, each with its space's Tag before its repo's, and with a space chosen again, those of that one with no Tag of a space", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const it = await v3([ONE, TWO]);
  it.pick(ALL);
  await it.endAll(says(groupsOf([
    { space: ONE, repo: API, routines: { running: [going(7)], ended: [over("g", 17)], can: [canStart("guard"), canStart("security")] } },
    {
      space: TWO, spaceName: "beta", repo: WEB, across: BETA,
      routines: { running: [going(8, { repo: "web" })], ended: [over("g", 16, { repo: "api" })], can: ["api", "web"].map((repo) => canStart("guard", { repo, ...(repo === "web" ? { issues: "LAB", card: true } : {}) })) },
    },
  ])));
  const words = ["flaky-tests", "since 14:02 · 4 runs ended · 2 wait", "Stop"];
  const stopped = ["guard", "4 runs ended", "Stopped, so there is no report."];
  assert.deepEqual(it.texts("routines"), [
    "Routines",
    "one", "api", "guard", "Does guard.", "Start",
    "one", "api", "security", "Does security.", "Start",
    "beta", "api", "guard", "Does guard.", "Start",
    "beta", "web", "guard", "Does guard.", "Can make a card in LAB and start it, or add to its open issue.", "Start",
    "one", "api", ...words,
    "beta", "web", ...words,
    "17:00", "one", "api", ...stopped,
    "16:00", "beta", "api", ...stopped,
  ]);
  const { ids } = it.draw("routines");
  const tags = [["can", "s2 web guard"], ["running", `8 ${SINCE}`], ["ended", "s2 api g"]].map(([kind, id]) => ids.get(`${kind === "ended" ? "ended" : kind === "can" ? "routine-can" : "routine"}-space-${id}`));
  assert.deepEqual(tags.map((tag) => [tag?.tip, tag?.high, tag?.fill]), Array(3).fill(["beta", 18, "surface"]), "a Tag, which says the whole name when hovered");

  it.pick("s1");
  world.kept["hive-seen"] = { repo: API, cards: [], space: "s1", routines: { running: [going(7)], ended: [], can: [canStart("guard")], start: HIVE_DO, issues: null, unread: [] } };
  assert.deepEqual(it.texts("routines"), ["Routines", "guard", "Does guard.", "Start", ...words]);
});

/** Each row is which of two spaces with a repo `api` the clicked row is of, its id, the folder that hive do runs in, what that is given, and the id of the other's row. */
const STARTS: [what: string, clicked: string, folder: string, args: string[], name: string, other: string][] = [
  ["one repo", "s1 api security", API, ["security"], "one", "s2 api security"],
  ["several repos", "s2 api security", BETA, ["--repo", "api", "security"], "beta", "s1 api security"],
];
for (const [what, clicked, folder, args, name, other] of STARTS) {
  test(`with ALL chosen and a repo api in two spaces, Start on the row of the space with ${what} runs hive do ${args.join(" ")} in ${folder}, before the active space was read too, and only that row says that it starts or why it failed`, async () => {
    const it = await v3([ONE, TWO]);
    it.pick(ALL);
    const can = [canStart("security")];
    await it.endAll(says(groupsOf([{ space: ONE, repo: API, routines: { can } }, { space: TWO, spaceName: "beta", repo: "/code/beta/api", across: BETA, routines: { can } }])));
    world.kept["hive-seen"] = {};
    const { startWith } = await import("../../herdr/mods/hive/starting.js");
    /** What the row says below what the routine does, and whether its Start can be pressed. */
    const row = (id: string) => {
      const { ids } = it.draw("routines");
      return [drawn(ids.get(`routine-can-${id}`)).texts.slice(4, -1), "click" in ids.get(`routine-start-${id}`)];
    };
    assert.equal(it.draw("routines").ids.get(`routine-start-${clicked}`).tip, `Run hive do for it on api in ${name}, as a chat does, so that it runs on by itself`);
    const before = world.asked.length;
    it.click("routines", `routine-start-${clicked}`);
    assert.deepEqual(world.asked.slice(before), [[...startWith([...HIVE_DO, ...args], folder), { cwd: folder, timeout: 120_000 }]]);
    assert.deepEqual([row(clicked), row(other)], [[[{ text: "starting…", color: "muted" }], false], [[], true]]);
    world.reads[before]({ code: 1, stdout: "", stderr: "It has no origin.\n" });
    await new Promise(setImmediate);
    assert.deepEqual([row(clicked), row(other)], [[[{ text: "It has no origin.", color: "ansi1" }], true], [[], true]]);
  });
}

test("with ALL chosen, each group of Routines has the rows of both spaces, by space and repo and then by name, and Start on a row acts on that row's own repo", async () => {
  const it = await v3([ONE, TWO]);
  it.pick(ALL);
  const shared = { from: { what: "import", repo: "acme/parts" } };
  const own = { from: { what: "factory" } };
  const on = (repo: string) => [canStart("audit", { ...own, repo }), canStart("dead-code", { ...shared, repo }), canStart("security", { ...shared, repo })];
  await it.endAll(says(groupsOf([{ space: ONE, repo: API, routines: { can: on("api") } }, { space: TWO, spaceName: "beta", repo: WEB, across: BETA, routines: { can: [...on("api"), ...on("web")] } }])));
  const repos = [["one", "api"], ["beta", "api"], ["beta", "web"]];
  const rows = (...names: string[]) => repos.flatMap((tags) => names.flatMap((name) => [...tags, name, `Does ${name}.`, "Start"]));
  assert.deepEqual(it.texts("routines").slice(0, -1), ["Routines", "Inherited from acme/parts", ...rows("dead-code", "security"), "Added by this factory", ...rows("audit")]);

  const { startWith } = await import("../../herdr/mods/hive/starting.js");
  for (const [name, repo] of [["security", "web"], ["audit", "api"]] as const) {
    const before = world.asked.length;
    it.click("routines", `routine-start-s2 ${repo} ${name}`);
    assert.deepEqual(world.asked.slice(before), [[...startWith([...HIVE_DO, "--repo", repo, name], BETA), { cwd: BETA, timeout: 120_000 }]]);
  }
});

test("with ALL chosen and a routine that runs in each of two spaces, Stop on the row of one interrupts only that one", async () => {
  const it = await v3([ONE, TWO]);
  it.pick(ALL);
  await it.endAll(says(groupsOf([{ space: ONE, repo: API, routines: { running: [going(7)] } }, { space: TWO, repo: WEB, routines: { running: [going(8)] } }])));
  const before = world.asked.length;
  it.click("routines", `routine-stop-8 ${SINCE}`);
  assert.deepEqual(world.asked.slice(before), [["node", ["/home/herdr/mods/hive/stop.ts", "8"]]]);
  const { ids } = it.draw("routines");
  assert.deepEqual([7, 8].map((pid) => "click" in ids.get(`routine-stop-${pid} ${SINCE}`)), [true, false]);
});

const NONE_ANYWHERE = "No routine runs or has ended on any repo of these spaces.";
const RUNS_IN_ONE: Its = { space: ONE, repo: API, routines: { running: [going(7)] } };
const QUIET: Its[] = [{ space: ONE, repo: API }, { space: TWO, repo: WEB }];
/** Each row is what is so, Herdr's other spaces, how each read for ALL ends, in turn, the lines that Routines then has on what it can't list, each with its colour, and whether the routine that runs in the first space shows. */
const LINES: [what: string, others: object[], reads: Ended[], lines: [text: string, color: string][], shows: boolean][] = [
  ["a repo whose routines can't be read", [TWO], [says(groupsOf([RUNS_IN_ONE, { space: TWO, spaceName: "acme", repo: WEB }], { routinesUnread: [DOCS] }))], [["Couldn't read the routines of docs in acme: It is shut.", "ansi1"]], true],
  ["a space that can't be read", [TWO], [says(groupsOf([RUNS_IN_ONE], { unread: [{ herdrSpace: "s2", repo: null, why: "It is broken." }] }))], [["Couldn't read the routines of two: It is broken.", "ansi1"]], true],
  ["a repo of which only the cards can't be read", [TWO], [says(groupsOf([RUNS_IN_ONE], { unread: [DOCS] }))], [], true],
  ["a space on another computer", [FAR], [says(groupsOf([RUNS_IN_ONE]))], [["three is on another computer, so its routines aren't here.", "muted"]], true],
  ["two spaces on another computer and no routine on this one", [FAR, { ...FAR, id: "s4", name: "four" }], [says(groupsOf([{ space: ONE, repo: API }]))], [["three and four are on another computer, so their routines aren't here.", "muted"]], false],
  ["no routine that runs or ended", [TWO], [says(groupsOf(QUIET))], [[NONE_ANYWHERE, "muted"]], false],
  ["a repo that can't be read and no routine elsewhere", [TWO], [says(groupsOf(QUIET, { routinesUnread: [DOCS] }))], [["Couldn't read the routines of docs in two: It is shut.", "ansi1"]], false],
  ["no read yet", [TWO], [], [["Looking for cards.", "muted"]], false],
  ["a first read that failed", [TWO], [FAILS], [["Couldn't read the cards: Error: it broke", "ansi1"]], false],
  ["a read that failed after one that worked", [TWO], [says(groupsOf([RUNS_IN_ONE])), FAILS], [["Couldn't read the cards: Error: it broke", "ansi1"]], false],
  ["a read that failed beside a space on another computer", [FAR], [FAILS], [["Couldn't read the cards: Error: it broke", "ansi1"], ["three is on another computer, so its routines aren't here.", "muted"]], false],
  [
    "control characters in the names of spaces", [{ ...TWO, name: "t\u001bwo" }, { ...FAR, name: "th\u001bree" }], [says(groupsOf([RUNS_IN_ONE], { unread: [{ herdrSpace: "s2", repo: null, why: "It is broken." }] }))],
    [["Couldn't read the routines of t␛wo: It is broken.", "ansi1"], ["th␛ree is on another computer, so its routines aren't here.", "muted"]], true,
  ],
];
for (const [what, others, reads, lines, shows] of LINES) {
  test(`with ALL chosen and ${what}, Routines says ${lines.length === 0 ? "nothing of it" : `"${lines[0]![0]}"`}${shows ? ", and the others show" : ""}`, async () => {
    const it = await v3([ONE, ...others]);
    it.pick(ALL);
    for (const [i, how] of reads.entries()) {
      if (i > 0) it.tick("reader", 5000);
      await it.endAll(how);
    }
    const { ids, texts } = it.draw("routines");
    assert.equal(ids.has(`routine-stop-7 ${SINCE}`), shows);
    assert.deepEqual(texts.filter(({ text }) => /^(Couldn't|No routine|Looking)|on another computer/.test(text)), lines.map(([text, color]) => ({ text, color })));
  });
}

test("with ALL chosen, the Tags of a routine's row and what its Start says show a control character in the names of its space and its repo as a sign", async () => {
  const it = await v3([ONE]);
  it.pick(ALL);
  await it.endAll(says(groupsOf([{ space: ONE, spaceName: "be\u001bta", repo: API, routines: { can: [canStart("guard", { repo: "a\u001bpi" })] } }])));
  const { ids, texts } = it.draw("routines");
  assert.deepEqual(texts.slice(1, 3).map(({ text }) => text), ["be␛ta", "a␛pi"]);
  assert.equal(ids.get("routine-start-s1 a\u001bpi guard").tip, "Run hive do for it on a␛pi in be␛ta, as a chat does, so that it runs on by itself");
});

test("with ALL chosen and every space on another computer, Routines says only that", async () => {
  const it = await v3([{ ...FAR, active: true }]);
  it.pick(ALL);
  await new Promise(setImmediate);
  assert.deepEqual(it.texts("routines"), ["Routines", "three is on another computer, so its routines aren't here."]);
});

test("after a read for ALL, each space that was read has its idle tabs in folders that are gone closed, and one whose read broke off keeps its own", async () => {
  const spaces = [ONE, TWO, { ...FAR, machine: undefined }].map((space) => ({ ...space, tabs: [{ id: `t-${space.id}`, name: "hive: gone", active: true }] }));
  const it = await v3(spaces);
  await it.settle({ "idle.ts": says({ idle: [], bare: [], gone: [], ended: [] }) }); // The look at the active space's tabs, from before ALL.
  Object.assign(world, {
    panes: spaces.map(({ id }) => ({ tab: `t-${id}`, terminal: `m-${id}`, cwd: `/code/gone-${id}` })),
    terminals: spaces.map(({ id }, i) => ({ address: `m-${id}`, foreground: { pid: 100 + i } })),
  });
  it.pick(ALL);
  await it.endAll(says(groupsOf([{ space: ONE, repo: API }, { space: TWO, repo: WEB }], { unread: [{ herdrSpace: "s3", repo: null, why: "It broke off." }] })));
  await it.settle({ "idle.ts": says({ idle: [100, 101, 102], bare: [], gone: spaces.map(({ id }) => `/code/gone-${id}`), ended: [] }) });
  assert.deepEqual(world.runs.filter(([what]: [string]) => what === "tab.close").map(([, { id }]: [string, { id: string }]) => id), ["t-s1", "t-s2"]);
});
