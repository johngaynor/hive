import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeHerdr, newWorld, world } from "../fake-herdr.ts";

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
  await import("../../herdr/mods/hive/agents.js"); // First, as main.js has it, since some of them import each other.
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

test("a look gives an answer its own tab, and closes that one once the card has gone on, and not one that may be of a card of the same name", async () => {
  const { closeIdle, tellAnswerTabs, answerTabs, probed } = await tabsIn({ unknown: "/home", others: TWIN, own: HERE });
  tellAnswerTabs({ pending: [{ space: "s1", name: "hive: export", folder: HERE, key: "q1", before: [], at: Date.now() }], tabs: {} });
  await probed(closeIdle("s1", CARDS));
  assert.deepEqual(answerTabs(), { pending: [], tabs: { own: { folder: HERE, key: "q1" } } });
  assert.deepEqual(closed(), ["own"]);
});

test("a card's tab is the one that an answer to it opened, also once a cd took it elsewhere, and no card of the same name has it", async () => {
  const { tabFor, tellAnswerTabs } = await tabsIn({ unknown: "/home", answered: "/home" });
  const ids = () => CARDS.map((card) => tabFor(card)?.id ?? null);
  assert.deepEqual(ids(), [null, null], "nothing says whose they are");
  tellAnswerTabs({ pending: [], tabs: { answered: { folder: HERE, key: "q1" } } });
  assert.deepEqual(ids(), ["answered", null]);
});
