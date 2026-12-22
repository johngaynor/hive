// The tabs of Herdr that cards run in, and how long a card has stood as it does,
// for the Agents section and the Dashboard.
import { appHome, exec, panes, run, spaces, terminals } from "herdr";
import { claim, hiveTabs, isTabOf, replaced, shellOf, tabName, toClose } from "./closing.js";
import { answerTabs, seen, tabOf, tellAnswerTabs } from "./seen.js";
import { show } from "./views.js";
import { age } from "./watching.js";

export { age, tabName };

/** Whether tabs are being looked at, so that two looks don't close the same tab twice. */
let looking = false;

/** Which of the tabs have nothing running in them, and which of their folders are gone. What can't be told gives nothing, so that every tab stays. */
async function probe(tabs) {
  const pids = [...new Set(tabs.flatMap((tab) => tab.pids).filter((pid) => pid !== null))];
  const folders = [...new Set(tabs.flatMap((tab) => tab.folders).filter((folder) => typeof folder === "string"))];
  try {
    const { code, stdout } = await exec("node", [`${appHome()}/mods/hive/idle.ts`, JSON.stringify({ pids, folders })]);
    if (code !== 0) return { idle: new Set(), gone: new Set() };
    const { idle, gone } = JSON.parse(stdout);
    return { idle: new Set(idle), gone: new Set(gone) };
  } catch {
    return { idle: new Set(), gone: new Set() };
  }
}

/** The tabs that this closed. Herdr shows another tab in place of one that was closed, which isn't you going to look at another. */
const closed = new Set();

/** Whether the panel closed the tab, and it is gone, so that the Dashboard, the Services tab, the pixel hive, the Tests view and the Machines tab that were over it needn't give way. A close that Herdr refused leaves the tab there, and it counts for nothing. */
export function closedHere(id) {
  return closed.has(id) && !spaces().some((space) => space.tabs.some((tab) => tab.id === id));
}

async function close(ids) {
  for (const id of ids) {
    closed.add(id);
    try {
      await run("tab.close", { id, confirmed: true });
    } catch {} // It may have closed already.
  }
}

/** Those of `tabs`, of the space with the id, that are still as they were: nothing else has started in one, or has been moved to another folder, while others were looked at. */
function unchanged(spaceId, tabs) {
  const now = hiveTabs(spaces().find((space) => space.id === spaceId) ?? { tabs: [] }, panes(), terminals());
  return tabs.filter((tab) => JSON.stringify(now.find((each) => each.id === tab.id)) === JSON.stringify(tab));
}

/**
 * Closes the `hive: ` tabs of the space with `id` that nothing runs in, when
 * their folders are gone, or when they answered a question that has been dealt
 * with. `cards` are those that the panel has there, as read without a problem.
 */
export async function closeIdle(id, cards) {
  if (looking) return;
  looking = true;
  try {
    const space = spaces().find((space) => space.id === id);
    if (space === undefined || space.machine) return;
    const tabs = hiveTabs(space, panes(), terminals());
    const answers = claim(answerTabs(), { space: id, tabs, now: Date.now(), live: spaces().flatMap((space) => space.tabs.map((tab) => tab.id)), spaces: spaces().map((space) => space.id), cards });
    if (JSON.stringify(answers) !== JSON.stringify(answerTabs())) tellAnswerTabs(answers);
    if (tabs.length === 0) return;
    const { idle, gone } = await probe(tabs);
    await close(toClose({ tabs: unchanged(id, tabs), cards, idle, gone, answers: answers.tabs }));
  } finally {
    looking = false;
  }
}

/**
 * Runs `argv` in a new tab for the card's answer, in the space with the id
 * `spaceId`, which is the one that the answer was sent from, however long the
 * looks since have taken. Idle tabs of the card are closed first, so that it has
 * one at most.
 */
export async function openAnswer(card, argv, key, spaceId) {
  const space = spaces().find((space) => space.id === spaceId);
  let before = space?.tabs.map(({ id }) => id) ?? [];
  if (space !== undefined && !space.machine) {
    const tabs = hiveTabs(space, panes(), terminals());
    const { idle } = await probe(tabs);
    const old = replaced({ tabs: unchanged(space.id, tabs), card, idle, ...known() });
    await close(old);
    before = before.filter((id) => !old.includes(id));
  }
  await run("tab.new", { name: tabName(card.name), space: spaceId, folder: card.folder, argv, focus: false });
  if (space === undefined || space.machine) return; // Nothing here looks at the tabs of another computer.
  const wait = { space: space.id, name: tabName(card.name), folder: card.folder, key, before, at: Date.now() };
  tellAnswerTabs({ ...answerTabs(), pending: [...answerTabs().pending, wait] });
}

/** Goes to the card's tab, or opens one in its folder. */
export function goTo(card) {
  show("work");
  const tab = tabFor(card);
  if (tab === null) run("tab.new", { name: tabName(card.name), folder: card.folder });
  else run("tab.select", { id: tab.id });
}

/**
 * Goes to a shell in the folder of a stuck card: that of the card's own idle tab,
 * or else a new one. The card's tab may be one whose command has ended, which
 * takes no typing, or one that a `cd` has taken elsewhere, so its name isn't enough.
 */
export async function openShell(card) {
  show("work");
  const space = spaces().find((space) => space.active);
  let id = null;
  if (space !== undefined && !space.machine) {
    const tabs = hiveTabs(space, panes(), terminals());
    const { idle } = await probe(tabs);
    id = shellOf({ tabs: unchanged(space.id, tabs), card, idle });
  }
  if (id === null) await run("tab.new", { name: tabName(card.name), space: space?.id, folder: card.folder });
  else await run("tab.select", { id });
}

/** The tab that hive runs the card in, or else its own in the space you are in, as isTabOf in closing.js has it, and whether it is the one you are in. Null when there is none. */
export function tabFor(card) {
  const all = spaces().flatMap((space) => space.tabs.map((tab) => ({ ...tab, shows: space.active && tab.active, here: space.active })));
  const runs = card.pid === null ? null : tabOf(card.pid);
  const running = all.find(({ id }) => id === runs);
  if (running !== undefined) return running;
  const named = all.filter((tab) => tab.here && tab.name === tabName(card.name));
  if (named.length === 0) return null;
  const own = hiveTabs({ tabs: named }, panes(), terminals()).find((tab) => isTabOf(tab, card, known()));
  return named.find(({ id }) => id === own?.id) ?? null;
}

/** What isTabOf goes by: the cards that were read, and the tabs that answers opened. */
function known() {
  return { cards: seen().cards ?? [], answers: answerTabs().tabs };
}
