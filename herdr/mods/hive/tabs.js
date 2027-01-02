// The tabs of Herdr that answers to cards run in, those that Follow has hive follow run
// in, and those that Take over has hive take run in: it opens each, goes to a tab of
// Follow or Take over that is there, and closes those that have done. closing.js says
// which those are. For Go to tab it goes to the tab that your session on a card runs in,
// also one that hive didn't open.
import { appHome, exec, panes, run, spaces, terminals } from "herdr";
import { cardFolders, claim, followName, followTabs, hiveTabs, isBusy, replaced, tabName, takeName, toClose } from "./closing.js";
import { listed } from "./all-spaces.js";
import { answerTabs, tabOf, tellAnswerTabs } from "./seen.js";

/** Whether tabs are being looked at, so that two looks don't close the same tab twice. */
let looking = false;

/** The pids of the tabs' processes that are idle shells, those of them that are bare, the pids that are shells or login, idle or not, the folders that are gone, of the tabs' and of `more`, and the pids whose processes have ended, as idle.ts says. What can't be told gives nothing, so that every tab stays, and null for `ended`, so that no process passes for one that was seen to run. chat.js asks it of the chats' terminals too, and dev.js of those of the dev instances. */
export async function probe(tabs, more = []) {
  const pids = [...new Set(tabs.flatMap((tab) => tab.pids).filter((pid) => pid !== null))];
  const folders = [...new Set([...tabs.flatMap((tab) => tab.folders), ...more].filter((folder) => typeof folder === "string"))];
  const unknown = { idle: new Set(), bare: new Set(), shells: new Set(), gone: new Set(), ended: null };
  try {
    const { code, stdout } = await exec("node", [`${appHome()}/mods/hive/idle.ts`, JSON.stringify({ pids, folders })]);
    if (code !== 0) return unknown;
    const { idle, bare, shells, gone, ended } = JSON.parse(stdout);
    return { idle: new Set(idle), bare: new Set(bare), shells: new Set(shells), gone: new Set(gone), ended: new Set(ended) };
  } catch {
    return unknown;
  }
}

/** Closes the tabs with the ids, and gives those that Herdr can't close, each with its id and `why`, as Herdr says it. One that has closed already isn't among them. */
async function close(ids) {
  const left = [];
  for (const id of ids) {
    try {
      await run("tab.close", { id, confirmed: true });
    } catch (error) {
      if (tabIds().includes(id)) left.push({ id, why: error.message });
    }
  }
  return left;
}

/** The id of every tab that there is, in all of Herdr's spaces. */
const tabIds = () => spaces().flatMap(({ tabs }) => tabs.map(({ id }) => id));

/** Those of `tabs`, of the space with the id, that are still as they were: nothing else has started in one, or has been moved to another folder, while others were looked at. */
function unchanged(spaceId, tabs) {
  const now = hiveTabs(spaces().find((space) => space.id === spaceId) ?? { tabs: [] }, panes(), terminals());
  return tabs.filter((tab) => JSON.stringify(now.find((each) => each.id === tab.id)) === JSON.stringify(tab));
}

/**
 * Closes the `hive: `, `hive follow: ` and `hive take: ` tabs of the space with `id`
 * that nothing runs in, when their folders are gone, or when they answered a question that has
 * been dealt with. `cards` are those that the panel has there, as read without a
 * problem, and `mains` the main folders of the repos that they were read of. One that
 * Herdr can't close is looked at again with the next look.
 */
export async function closeIdle(id, cards, mains) {
  if (looking) return;
  looking = true;
  try {
    const space = spaces().find((space) => space.id === id);
    if (space === undefined || space.machine) return;
    const tabs = hiveTabs(space, panes(), terminals());
    const answers = claim(answerTabs(), { space: id, tabs, now: Date.now(), live: tabIds(), spaces: spaces().map((space) => space.id), cards });
    if (JSON.stringify(answers) !== JSON.stringify(answerTabs())) tellAnswerTabs(answers);
    if (tabs.length === 0) return;
    const { idle, gone } = await probe(tabs, tabs.flatMap((tab) => cardFolders(tab, mains)));
    await close(toClose({ tabs: unchanged(id, tabs), cards, idle, gone, answers: answers.tabs, mains }));
  } finally {
    looking = false;
  }
}

/**
 * Runs `argv` in a new tab for the card's answer, in the space with the id
 * `spaceId`, which is the one that the card was read in, however long the
 * looks since have taken. The idle tabs there that are the card's by `replaced` in
 * closing.js are closed first, so that they don't pile up. When Herdr can't close
 * one, the answer goes out all the same.
 */
export async function openAnswer(card, argv, key, spaceId) {
  const space = spaces().find((space) => space.id === spaceId);
  let before = space?.tabs.map(({ id }) => id) ?? [];
  if (space !== undefined && !space.machine) {
    const tabs = hiveTabs(space, panes(), terminals());
    const { idle } = await probe(tabs);
    const old = replaced({ tabs: unchanged(space.id, tabs), card, idle, cards: listed().cards ?? [], answers: answerTabs().tabs });
    const left = await close(old);
    // One that Herdr can't close is still there, and must not pass for the answer's own.
    before = before.filter((id) => !old.includes(id) || left.some((tab) => tab.id === id));
  }
  await run("tab.new", { name: tabName(card.name), space: spaceId, folder: card.folder, argv, focus: false });
  if (space === undefined || space.machine) return; // Nothing here looks at the tabs of another computer.
  const wait = { space: space.id, name: tabName(card.name), folder: card.folder, key, before, at: Date.now() };
  tellAnswerTabs({ ...answerTabs(), pending: [...answerTabs().pending, wait] });
}

/** Goes to the tab in which hive follow runs for the card, or opens one, as goOrOpen says. */
export const openFollow = (card, spaceId) => goOrOpen(followName(card.name), card.follow, card, spaceId);

/** The same for the tab in which hive take runs for the stuck card, or may run. */
export const openTake = (card, spaceId) => goOrOpen(takeName(card.name), card.take.command, card, spaceId);

/**
 * Goes to the card's tab with this `name`, one of Follow or Take over, in which
 * something runs or may run, as isBusy has it, in whichever space of this computer it
 * is. With none, it closes those where nothing runs, and opens one in front that runs
 * `argv`, in the space with the id `spaceId`, which is the one that the card was read
 * in. When Herdr can't do one of these, it throws which, and what Herdr says of the
 * first. With one that can't be closed, it still closes the others, and opens none.
 * Those that aren't the card's by followTabs are left as they are, also one that may be.
 */
async function goOrOpen(name, argv, card, spaceId) {
  const { busy, idle } = await tabsNamed(name, card);
  if (busy !== undefined) return goTo(busy.id, busy.space);
  const [left] = await close(idle);
  if (left !== undefined) throw new Error(`Couldn't open a tab: the old one couldn't be closed: ${left.why}`);
  await inSpace(spaceId, "Couldn't open a tab", "tab.new", { name, space: spaceId, folder: card.folder, argv, focus: true });
}

/**
 * Goes to the tab with your session on the card, whose step you have, in whichever
 * space of this computer it is: the one that its hive take runs in, by the card's
 * `pid`, whatever that tab is called. Herdr may not know that process. Then it is the
 * card's own tab of Take over in which something runs or may run. With neither, or
 * when Herdr can't go there, it throws why. The hive take can have ended since the card
 * was read, so it looks at that before it says where it runs, and when it can't, it
 * says so. It opens and closes no tab.
 */
export async function goToTake(card) {
  const id = tabOf(card.pid);
  const space = here().find(({ tabs }) => tabs.some((tab) => tab.id === id));
  if (space !== undefined) return goTo(id, space.id);
  const { busy } = await tabsNamed(takeName(card.name), card);
  if (busy !== undefined) return goTo(busy.id, busy.space);
  const { ended } = await probe([{ pids: [card.pid], folders: [] }]);
  if (ended === null) throw new Error(`Herdr finds no tab with your session. hive take ran as process ${card.pid} when the card was last read, and hive couldn't look whether it still does.`);
  if (ended.has(card.pid)) throw new Error(`hive take no longer runs as process ${card.pid}. The card says how it stands once it has been read again.`);
  throw new Error(`Herdr finds no tab with your session. hive take runs as process ${card.pid}, in the terminal where you started it.`);
}

/** Herdr's spaces on this computer. */
const here = () => spaces().filter(({ machine }) => !machine);

/** The card's tabs with this `name`, by followTabs, in all the spaces of this computer: as `busy` the first in which something runs or may run, by its id and the id of its space, or undefined with none, and as `idle` the ids of all of them then, in which nothing runs. */
async function tabsNamed(name, card) {
  const named = here().flatMap((space) => hiveTabs(space, panes(), terminals()).filter((tab) => tab.name === name).map((tab) => ({ space: space.id, tab })));
  if (named.length === 0) return { busy: undefined, idle: [] };
  const tabs = named.map(({ tab }) => tab);
  const { idle, gone } = await probe(tabs, tabs.flatMap((tab) => cardFolders(tab, tab.folders)));
  const its = followTabs({ tabs, name, card, cards: listed().cards ?? [], gone });
  const there = tabIds();
  // One that has changed since the look began may have something running in it by now.
  const busy = named.find(({ space, tab }) => its.includes(tab) && there.includes(tab.id) && (isBusy(tab, idle) || unchanged(space, [tab]).length === 0));
  if (busy !== undefined) return { busy: { id: busy.tab.id, space: busy.space }, idle: [] };
  return { busy: undefined, idle: its.map(({ id }) => id).filter((id) => there.includes(id)) };
}

/** Goes to the tab with this `id`, in the space with the id `space`. */
const goTo = (id, space) => inSpace(space, "Couldn't go to its tab", "tab.select", { id });

/** Goes to the space with the id and has Herdr do `command` there, or throws why it can't, after `couldnt`. */
async function inSpace(id, couldnt, command, given) {
  try {
    await goToSpace(id);
    await run(command, given);
  } catch (error) {
    throw new Error(`${couldnt}: ${error.message}`);
  }
}

/** Goes to the space with the id, unless you are in it, so that the view Terminal shows its tabs. */
async function goToSpace(id) {
  if (spaces().some((space) => space.id === id && !space.active)) await run("space.select", { id });
}