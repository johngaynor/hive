// The tabs of Herdr that answers to cards run in: it opens each, and closes those that
// have done. closing.js says which those are.
import { appHome, exec, panes, run, spaces, terminals } from "herdr";
import { claim, hiveTabs, replaced, tabName, toClose } from "./closing.js";
import { answerTabs, seen, tellAnswerTabs } from "./seen.js";

/** Whether tabs are being looked at, so that two looks don't close the same tab twice. */
let looking = false;

/** The pids of the tabs' processes that are idle shells, those of them that are bare, and the tabs' folders that are gone, as idle.ts says. What can't be told gives nothing, so that every tab stays. chat.js asks it of the chats' terminals too. */
export async function probe(tabs) {
  const pids = [...new Set(tabs.flatMap((tab) => tab.pids).filter((pid) => pid !== null))];
  const folders = [...new Set(tabs.flatMap((tab) => tab.folders).filter((folder) => typeof folder === "string"))];
  try {
    const { code, stdout } = await exec("node", [`${appHome()}/mods/hive/idle.ts`, JSON.stringify({ pids, folders })]);
    if (code !== 0) return { idle: new Set(), bare: new Set(), gone: new Set() };
    const { idle, bare, gone } = JSON.parse(stdout);
    return { idle: new Set(idle), bare: new Set(bare), gone: new Set(gone) };
  } catch {
    return { idle: new Set(), bare: new Set(), gone: new Set() };
  }
}

async function close(ids) {
  for (const id of ids) {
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
 * `spaceId`, which is the one that the card was read in, however long the
 * looks since have taken. Idle tabs of the card are closed first, so that it has
 * one at most.
 */
export async function openAnswer(card, argv, key, spaceId) {
  const space = spaces().find((space) => space.id === spaceId);
  let before = space?.tabs.map(({ id }) => id) ?? [];
  if (space !== undefined && !space.machine) {
    const tabs = hiveTabs(space, panes(), terminals());
    const { idle } = await probe(tabs);
    const old = replaced({ tabs: unchanged(space.id, tabs), card, idle, cards: seen().cards ?? [], answers: answerTabs().tabs });
    await close(old);
    before = before.filter((id) => !old.includes(id));
  }
  await run("tab.new", { name: tabName(card.name), space: spaceId, folder: card.folder, argv, focus: false });
  if (space === undefined || space.machine) return; // Nothing here looks at the tabs of another computer.
  const wait = { space: space.id, name: tabName(card.name), folder: card.folder, key, before, at: Date.now() };
  tellAnswerTabs({ ...answerTabs(), pending: [...answerTabs().pending, wait] });
}