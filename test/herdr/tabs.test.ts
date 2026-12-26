import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { context, fakeHerdr, newWorld, onlyCards, world } from "../fake-herdr.ts";

const HERE = "/code/api-worktrees/export";
/** The worktree of a card of the same name in another repo of the space. */
const TWIN = "/code/web-worktrees/export";
/** A card as cards.ts gives it. */
const card = (folder: string) => ({ name: "export", folder, status: "On PR", pid: null, asks: null });
const CARDS = [card(HERE), card(TWIN)];

/** The panel's tabs in the space s1, where both cards were read, with a `hive: export` tab for each of `folders`, by its id, in which nothing runs. */
async function tabsIn(folders: Record<string, string>) {
  const ids = Object.keys(folders);
  newWorld({
    tabs: ids.map((id) => ({ id, name: "hive: export", active: false })),
    panes: ids.map((id) => ({ tab: id, terminal: id, cwd: folders[id] })),
    terminals: ids.map((id, i) => ({ address: id, foreground: { pid: 100 + i } })),
    kept: { "hive-seen": { repo: null, cards: CARDS } },
  });
  fakeHerdr();
  const tabs: any = await import("../../herdr/mods/hive/tabs.js");
  const seen: any = await import("../../herdr/mods/hive/seen.js");
  /** What `doing` comes to, once idle.ts has said that every tab has an idle shell. */
  const probed = async (doing: Promise<unknown>) => {
    assert.equal(world.reads.length, 1, "idle.ts is asked once");
    world.reads.shift()({ code: 0, stdout: JSON.stringify({ idle: ids.map((_, i) => 100 + i), gone: [] }), stderr: "" });
    await doing;
  };
  return { ...tabs, ...seen, probed };
}

const closed = () => world.runs.filter(([what]: string[]) => what === "tab.close").map(([, { id }]: any[]) => id);

test("a new answer closes the card's own idle tabs, and not those that are, or may be, of a card of the same name in another repo", async () => {
  const { openAnswer, tellAnswerTabs, answerTabs, probed } = await tabsIn({ others: TWIN, unknown: "/home", own: HERE, answered: "/home" });
  const tabs = { answered: { folder: HERE, key: "q1" } };
  tellAnswerTabs({ pending: [], tabs });
  await probed(openAnswer(CARDS[0], ["hive", "answer"], "q2", "s1"));
  assert.deepEqual(closed(), ["own", "answered"]);
  assert.deepEqual(world.runs.at(-1), ["tab.new", { name: "hive: export", space: "s1", folder: HERE, argv: ["hive", "answer"], focus: false }]);
  assert.deepEqual(answerTabs().pending.map(({ folder, key, before }: any) => [folder, key, before]), [[HERE, "q2", ["others", "unknown"]]]);
});

test("when Herdr can't close the card's old tab, a new answer goes out all the same, and the old tab doesn't pass for its own", async () => {
  const { openAnswer, answerTabs, probed } = await tabsIn({ own: HERE });
  world.answer = (asked: string) => (asked === "tab.close" ? Promise.reject(new Error("Herdr won't")) : undefined);
  await probed(openAnswer(CARDS[0], ["hive", "answer"], "q2", "s1"));
  assert.deepEqual(world.runs.map(([what]: string[]) => what), ["tab.close", "tab.new"]);
  assert.deepEqual(answerTabs().pending.map(({ before }: any) => before), [["own"]]);
});

test("a look gives an answer its own tab, and closes that one once the card has gone on, and not one that may be of a card of the same name", async () => {
  const { closeIdle, tellAnswerTabs, answerTabs, probed } = await tabsIn({ unknown: "/home", others: TWIN, own: HERE });
  tellAnswerTabs({ pending: [{ space: "s1", name: "hive: export", folder: HERE, key: "q1", before: [], at: Date.now() }], tabs: {} });
  await probed(closeIdle("s1", CARDS, ["/code/api"]));
  assert.deepEqual(answerTabs(), { pending: [], tabs: { own: { folder: HERE, key: "q1" } } });
  assert.deepEqual(closed(), ["own"]);
});

/** A tab that is there: a follow tab of the space s1 where the process 100 runs in the card's folder, but for what is said. With null for `folder` or `pid`, Herdr doesn't know that of its pane, with null for `terminal`, its pane has none, and with null for `pane`, it has no pane of the tab yet. */
interface There {
  name?: string;
  space?: "s1" | "s2" | "far";
  folder?: string | null;
  pid?: number | null;
  terminal?: null;
  pane?: null;
}
/** Has these tabs there, by their ids, in the Herdr spaces s1 and s2, of which `active` is the one that you are in, and one on another computer. */
function thereAre(tabs: Record<string, There>, active = "s1"): void {
  const all = Object.entries(tabs).map(([id, { name = "hive follow: export", space = "s1", folder = HERE, pid = 100, terminal, pane }]) => ({ id, name, space, folder, pid, terminal, pane }));
  world.spaces = ["s1", "s2", "far"].map((id) => ({ id, name: id, active: id === active, ...(id === "far" ? { machine: "mini" } : {}), tabs: all.filter(({ space }) => space === id).map(({ id, name }) => ({ id, name, active: false })) }));
  const addressOf = ({ id, space }: { id: string; space: string }) => (space === "far" ? `mini/${id}` : id);
  world.panes = all.filter(({ pane }) => pane !== null).map((tab) => ({ tab: tab.id, ...(tab.terminal === null ? {} : { terminal: addressOf(tab) }), ...(tab.folder === null ? {} : { cwd: tab.folder }) }));
  world.terminals = all.filter(({ terminal }) => terminal !== null).map((tab) => ({ address: addressOf(tab), ...(tab.pid === null ? {} : { foreground: { pid: tab.pid } }) }));
}

const opens = ["tab.new", { name: "hive follow: export", space: "s1", folder: HERE, argv: ["hive", "follow"], focus: true }];
const goesTo = (id: string) => ["tab.select", { id }];
const closes = (id: string) => ["tab.close", { id, confirmed: true }];
const goesToSpace = (id: string) => ["space.select", { id }];

/** The folders that exist: both cards' worktrees, the main folders of their repos, and one of no repo. */
const EXIST = [HERE, TWIN, "/code/api", "/code/web", "/home"];
/** The processes that are idle shells, for idle.ts to say so of those that it is asked about, or null when it fails. */
type Idle = number[] | null;
/** What idle.ts says to what it was last asked, and of nothing else, as the real one does: which folders are gone goes by EXIST, and `ended` are the processes that aren't there. */
function saysIdle(idle: Idle, ended: number[] = []): object {
  if (idle === null) return { code: 1, stdout: "", stderr: "Couldn't tell: ps failed" };
  const [, [script, given]] = world.asked.at(-1);
  assert.ok(script.endsWith("/idle.ts"), script);
  const { pids, folders } = JSON.parse(given);
  return { code: 0, stdout: JSON.stringify({ idle: idle.filter((pid) => pids.includes(pid)), gone: folders.filter((folder: string) => folder.startsWith("/") && !EXIST.includes(folder)), ended: ended.filter((pid) => pids.includes(pid)) }), stderr: "" };
}
/** The process of the hive take that has the card in HERE, when the human has it. */
const TAKER = 4123;
/** Has Follow, or what `open` names, clicked on the card in HERE, read in s1 with `cards`, where there are the tabs that `there` gives. `meanwhile` is done before idle.ts answers. With no `idle`, it isn't asked. With `last`, it is asked once more at the end, and says that. */
async function follow(there: () => void, idle?: Idle, cards = CARDS, meanwhile = () => {}, open: "openFollow" | "openTake" | "goToTake" = "openFollow", last?: () => object): Promise<unknown[]> {
  newWorld({ kept: { "hive-seen": { repo: null, space: "s1", cards } } });
  fakeHerdr();
  there();
  const tabs: any = await import("../../herdr/mods/hive/tabs.js");
  const doing = tabs[open]({ ...card(HERE), pid: TAKER, follow: ["hive", "follow"], take: { key: "r1", command: ["hive", "take"] } }, "s1");
  if (idle !== undefined || last === undefined) assert.equal(world.reads.length, idle === undefined ? 0 : 1, "idle.ts is asked only where there is a tab to ask about");
  if (idle !== undefined) {
    meanwhile();
    world.reads.shift()(saysIdle(idle));
  }
  if (last !== undefined) {
    await Promise.race([setImmediate(), doing]); // It throws here when it doesn't ask.
    assert.equal(world.reads.length, 1, "idle.ts is asked once more");
    world.reads.shift()(last());
  }
  await doing;
  return world.runs;
}

/** Each row is the tabs that are there, the idle shells when idle.ts is asked, what Herdr is asked for, and the cards that the panel has when not both of the same name. */
const FOLLOWS: [what: string, tabs: Record<string, There>, idle: Idle | undefined, runs: unknown[], cards?: typeof CARDS][] = [
  ["with no tab there", {}, undefined, [opens]],
  ["with one where something runs", { t1: {} }, [], [goesTo("t1")]],
  ["with one where something runs in another Herdr space", { t1: { space: "s2" } }, [], [goesToSpace("s2"), goesTo("t1")]],
  ["with one where a shell is idle", { t1: {} }, [100], [closes("t1"), opens]],
  ["with one where a shell is idle in another Herdr space", { t1: { space: "s2" } }, [100], [closes("t1"), opens]],
  ["with one whose process Herdr doesn't know", { t1: { pid: null } }, [], [closes("t1"), opens]],
  ["with one that idle.ts can't tell of", { t1: {} }, null, [goesTo("t1")]],
  ["with one that is idle and one where something runs", { t1: {}, t2: { pid: 101 } }, [100], [goesTo("t2")]],
  ["with two that are idle", { t1: {}, t2: { pid: 101 } }, [100, 101], [closes("t1"), closes("t2"), opens]],
  ["with one in the main folder of its repo, where hive follow goes itself", { t1: { folder: "/code/api" } }, [], [goesTo("t1")]],
  ["with that of the card of the same name in another repo", { t1: { folder: TWIN } }, [], [opens]],
  ["with that of the card of the same name in another repo, whose cards the panel doesn't show", { t1: { folder: TWIN } }, [], [opens], [card(HERE)]],
  ["with that one in the main folder of its repo", { t1: { folder: "/code/web" } }, [], [opens]],
  ["with that one in the main folder of its repo, whose cards the panel doesn't show", { t1: { folder: "/code/web" } }, [], [opens], [card(HERE)]],
  ["with one that a cd took out of its folder", { t1: { folder: "/home" } }, [100], [closes("t1"), opens], [card(HERE)]],
  ["with one that a cd took out of its folder, which may be that of the card of the same name in another repo", { t1: { folder: "/home" } }, [100], [opens]],
  ["with one where something runs, whose folder Herdr doesn't know", { t1: { folder: null } }, [], [goesTo("t1")], [card(HERE)]],
  ["with one whose folder Herdr doesn't know, which may be that of the card of the same name in another repo", { t1: { folder: null } }, [], [opens]],
  ["with one that Herdr has no pane of yet", { t1: { pane: null } }, [], [goesTo("t1")], [card(HERE)]],
  ["with only an answer's tab and that of another card", { t1: { name: "hive: export" }, t2: { name: "hive follow: sort" } }, undefined, [opens]],
  ["with one in a space of another computer", { t1: { space: "far" } }, undefined, [opens]],
];
for (const [what, tabs, idle, runs, cards] of FOLLOWS) {
  const [does] = runs.at(-1) as [string];
  test(`${what}, Follow ${does === "tab.select" ? "goes to the tab where something runs" : `${runs.length > 1 ? "closes what is idle and " : ""}opens one`}`, async () => {
    assert.deepEqual(await follow(() => thereAre(tabs), idle, cards), runs);
  });
}

const TAKE = "hive take: export";
const takes = ["tab.new", { name: TAKE, space: "s1", folder: HERE, argv: ["hive", "take"], focus: true }];
/** Each row is the tabs that are there as Take over is clicked, the idle shells when idle.ts is asked, and what Herdr is asked for. The card is the only one of its name. */
const TAKES: [what: string, tabs: Record<string, There>, idle: Idle | undefined, runs: unknown[]][] = [
  ["with no tab there", {}, undefined, [takes]],
  ["with one where something runs", { t1: { name: TAKE } }, [], [goesTo("t1")]],
  ["with one whose process Herdr doesn't know, which may be your session", { t1: { name: TAKE, pid: null } }, [], [goesTo("t1")]],
  ["with one that Herdr has no pane of yet, as just after the click that opened it", { t1: { name: TAKE, pane: null } }, [], [goesTo("t1")]],
  ["with one where a shell is idle", { t1: { name: TAKE } }, [100], [closes("t1"), takes]],
  ["with only the card's tabs of Follow and of an answer", { t1: {}, t2: { name: "hive: export", pid: 101 } }, undefined, [takes]],
];
for (const [what, tabs, idle, runs] of TAKES) {
  test(`${what}, Take over ${runs[0] === takes ? "opens one" : runs.length > 1 ? "closes that and opens one" : "goes to it"}`, async () => {
    assert.deepEqual(await follow(() => thereAre(tabs), idle, [card(HERE)], undefined, "openTake"), runs);
  });
}

const IN_NO_TAB = "Herdr finds no tab with your session. hive take runs as process 4123, in the terminal where you started it.";
const HAS_ENDED = "hive take no longer runs as process 4123. The card says how it stands once it has been read again.";
const CANT_TELL = "Herdr finds no tab with your session. hive take ran as process 4123 when the card was last read, and hive couldn't look whether it still does.";
/** Each row is the tabs that are there as Go to tab is clicked, the idle shells when idle.ts is asked, and what Herdr is asked for, or what Go to tab says when it finds none. Before it says that, idle.ts is asked whether the hive take still runs. `fails` is how that ends when it can't tell. */
const GOES: [what: string, tabs: Record<string, There>, idle: Idle | undefined, runs: unknown[] | string, fails?: () => object][] = [
  ["with hive take run by hand in a tab of another name", { t1: {}, t2: { name: "zsh", folder: "/home", pid: TAKER } }, undefined, [goesTo("t2")]],
  ["with it run in a tab of another Herdr space", { t1: { name: "zsh", space: "s2", pid: TAKER } }, undefined, [goesToSpace("s2"), goesTo("t1")]],
  ["with it run by hand beside the tab of Take over, where something else runs", { t1: { name: TAKE }, t2: { name: "zsh", pid: TAKER } }, undefined, [goesTo("t2")]],
  ["with the tab of Take over, whose process Herdr doesn't know", { t1: { name: TAKE, pid: null } }, [], [goesTo("t1")]],
  ["with the tab of Take over in another Herdr space, where Herdr gives another process", { t1: { name: TAKE, space: "s2" } }, [], [goesToSpace("s2"), goesTo("t1")]],
  ["with the tab of Take over, of which Herdr has no pane yet", { t1: { name: TAKE, pane: null, pid: null } }, [], [goesTo("t1")]],
  ["with a process of the same id on another computer", { t1: { name: "zsh", space: "far", pid: TAKER } }, undefined, IN_NO_TAB],
  ["with no tab there", {}, undefined, IN_NO_TAB],
  ["with no tab there, when idle.ts can't tell whether hive take runs", {}, undefined, CANT_TELL, () => saysIdle(null)],
  ["with no tab there, when idle.ts can't be started", {}, undefined, CANT_TELL, () => Promise.reject(new Error("spawn node ENOENT"))],
  ["with only a tab whose pane has no terminal", { t1: { name: "zsh", terminal: null } }, undefined, IN_NO_TAB],
  ["with only a tab of another name whose process Herdr doesn't know, which may be your session", { t1: { name: "zsh", pid: null } }, undefined, IN_NO_TAB],
  ["with the tab of Take over, where a shell is idle", { t1: { name: TAKE } }, [100], IN_NO_TAB],
  ["with only the tab of Take over of the card of the same name in another repo", { t1: { name: TAKE, folder: TWIN } }, [], IN_NO_TAB],
  ["with the tab of Take over, where a shell is idle since you left your session", { t1: { name: TAKE } }, [100], HAS_ENDED],
  ["with no tab there since your session ended with its own", {}, undefined, HAS_ENDED],
];
for (const [what, tabs, idle, runs, fails] of GOES) {
  test(`${what}, Go to tab ${typeof runs === "string" ? `says "${runs}", and opens and closes none` : "goes to the tab of the session"}`, async () => {
    const goes = (last?: () => object) => follow(() => thereAre(tabs), idle, CARDS.slice(0, 1), undefined, "goToTake", last);
    if (typeof runs !== "string") return assert.deepEqual(await goes(), runs);
    await assert.rejects(goes(fails ?? (() => saysIdle([], runs === HAS_ENDED ? [TAKER] : []))), { message: runs });
    assert.deepEqual(world.runs, []);
  });
}

/** Each row is what becomes of an idle follow tab while idle.ts looks at it, and what Herdr is asked for. */
const MEANWHILE: [what: string, tabs: Record<string, There>, runs: unknown[]][] = [
  ["in which something is started", { t1: { pid: 101 } }, [goesTo("t1")]],
  ["that is closed", {}, [opens]],
];
for (const [what, tabs, runs] of MEANWHILE) {
  test(`with an idle tab ${what} while it is looked at, Follow ${runs[0] === opens ? "opens one" : "goes to it"}`, async () => {
    assert.deepEqual(await follow(() => thereAre({ t1: {} }), [100], CARDS, () => thereAre(tabs)), runs);
  });
}

test("when an idle tab closes by itself just before Herdr is asked to close it, Follow opens one", async () => {
  const there = () => {
    thereAre({ t1: {} });
    world.answer = (asked: string) => {
      if (asked !== "tab.close") return undefined;
      thereAre({});
      return Promise.reject(new Error("there is no such tab"));
    };
  };
  assert.deepEqual(await follow(there, [100]), [closes("t1"), opens]);
});

test("when you are in another Herdr space than the one that the card was read in, Follow goes back to that one and opens the tab there", async () => {
  assert.deepEqual(await follow(() => thereAre({}, "s2")), [goesToSpace("s1"), opens]);
});

/** Each row is what Herdr refuses to do, the tabs that are there, the space that you are in, the idle shells when idle.ts is asked, all that Herdr is asked for, of which it refuses only the first, and what Follow then says, or Go to tab. */
const REFUSED: [what: string, tabs: Record<string, There>, active: string, idle: Idle | undefined, runs: unknown[][], says: string, open?: "goToTake"][] = [
  ["open the tab", {}, "s1", undefined, [opens], "Couldn't open a tab: Herdr won't"],
  ["go to the space that the card was read in", {}, "s2", undefined, [goesToSpace("s1")], "Couldn't open a tab: Herdr won't"],
  ["close the tab where a shell is idle", { t1: {} }, "s1", [100], [closes("t1")], "Couldn't open a tab: the old one couldn't be closed: Herdr won't"],
  ["close one of two tabs where a shell is idle", { t1: {}, t2: { pid: 101 } }, "s1", [100, 101], [closes("t1"), closes("t2")], "Couldn't open a tab: the old one couldn't be closed: Herdr won't"],
  ["go to the tab where something runs", { t1: {} }, "s1", [], [goesTo("t1")],"Couldn't go to its tab: Herdr won't"],
  ["go to the space where that tab is", { t1: { space: "s2" } }, "s1", [], [goesToSpace("s2")], "Couldn't go to its tab: Herdr won't"],
  ["go to the tab of the session", { t1: { name: "zsh", pid: TAKER } }, "s1", undefined, [goesTo("t1")], "Couldn't go to its tab: Herdr won't", "goToTake"],
  ["go to the space where the tab of the session is", { t1: { name: "zsh", space: "s2", pid: TAKER } }, "s1", undefined, [goesToSpace("s2")], "Couldn't go to its tab: Herdr won't", "goToTake"],
];
for (const [what, tabs, active, idle, runs, says, open] of REFUSED) {
  test(`when Herdr can't ${what}, ${open === undefined ? "Follow" : "Go to tab"} says "${says}", and opens none`, async () => {
    const there = () => {
      thereAre(tabs, active);
      world.answer = () => (world.runs.length === 1 ? Promise.reject(new Error("Herdr won't")) : undefined); // What is asked is in `runs` by then.
    };
    await assert.rejects(follow(there, idle, undefined, undefined, open), { message: says });
    assert.deepEqual(world.runs, runs);
  });
}

/** Each row is where the panel is, and what cards.ts then gives of its repos. */
const SHOWN: [what: string, repos: object][] = [
  ["in one repo", { repo: "/code/api" }],
  ["in a space with several repos", { repo: null, repos: [{ name: "web", folder: "/code/web" }, { name: "api", folder: "/code/api" }] }],
];
for (const [what, repos] of SHOWN) {
  test(`${what}, the panel's look at an idle follow tab that Herdr has in the main folder of a repo asks whether the card's own folder is gone, and closes the tab once it is`, async () => {
    newWorld();
    fakeHerdr();
    thereAre({ t1: { folder: "/code/api" } });
    const Hive = (await import("../../herdr/mods/hive/main.js")).default;
    const hive: any = new Hive();
    const look = async (looks: (cx: any) => void, gone: string[]) => {
      const cx = context();
      world.asked = []; // onlyCards goes by what is asked from here on.
      looks(cx);
      onlyCards();
      world.reads.shift()({ code: 0, stdout: JSON.stringify({ cards: [], watch: null, ...repos }), stderr: "" });
      await Promise.all(cx.spawned);
      const [, [script, given]] = world.asked.at(-1);
      assert.ok(script.endsWith("/idle.ts"), script);
      assert.ok(JSON.parse(given).folders.includes(HERE), given);
      world.reads.shift()({ code: 0, stdout: JSON.stringify({ idle: [100], gone }), stderr: "" });
      await setImmediate();
      return world.runs.filter(([what]: [string]) => what.startsWith("tab.")); // The look also has Herdr hide the bottom bar.
    };
    assert.deepEqual(await look((cx) => hive.init({}, cx), []), []);
    assert.deepEqual(await look((cx) => hive.look(cx), [HERE]), [closes("t1")]);
  });
}