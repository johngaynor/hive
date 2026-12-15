// The tabs of Herdr that cards run in, and how long a card has stood as it does,
// for the Agents section and the Dashboard.
import { appHome, exec, panes, run, spaces, terminals } from "herdr";
import { claim, hiveTabs, replaced, tabName, toClose } from "./closing.js";
import { answerTabs, tabOf, tellAnswerTabs } from "./seen.js";
import { show } from "./views.js";

export { tabName };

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

async function close(ids) {
  for (const id of ids) {
    try {
      await run("tab.close", { id, confirmed: true });
    } catch {} // It may have closed already.
  }
}

/**
 * Closes the `hive: ` tabs of the space with `id` that nothing runs in, when
 * their folders are gone, or when they answered a question that has been dealt
 * with. `cards` are those of the space's repo, as read without a problem.
 */
export async function closeIdle(id, cards) {
  if (looking) return;
  looking = true;
  try {
    const space = spaces().find((space) => space.id === id);
    if (space === undefined || space.machine) return;
    const tabs = hiveTabs(space, panes(), terminals());
    const answers = claim(answerTabs(), tabs, Date.now(), spaces().flatMap((space) => space.tabs.map((tab) => tab.id)));
    if (JSON.stringify(answers) !== JSON.stringify(answerTabs())) tellAnswerTabs(answers);
    if (tabs.length === 0) return;
    const { idle, gone } = await probe(tabs);
    // Something may have started in a tab while the others were looked at, so only a tab as it was is closed.
    const now = hiveTabs(spaces().find((space) => space.id === id) ?? { tabs: [] }, panes(), terminals());
    const same = tabs.filter((tab) => JSON.stringify(now.find((each) => each.id === tab.id)) === JSON.stringify(tab));
    await close(toClose({ tabs: same, cards, idle, gone, answers: answers.tabs }));
  } finally {
    looking = false;
  }
}

/** Runs `argv` in a new tab for the card's answer. Idle tabs of the card are closed first, so that it has one at most. */
export async function openAnswer(card, argv, key) {
  const space = spaces().find((space) => space.active);
  let before = space?.tabs.map(({ id }) => id) ?? [];
  if (space !== undefined && !space.machine) {
    const tabs = hiveTabs(space, panes(), terminals());
    const { idle } = await probe(tabs);
    const old = replaced({ tabs, card, idle });
    await close(old);
    before = before.filter((id) => !old.includes(id));
  }
  await run("tab.new", { name: tabName(card.name), folder: card.folder, argv, focus: false });
  const wait = { name: tabName(card.name), folder: card.folder, key, before, at: Date.now() };
  tellAnswerTabs({ ...answerTabs(), pending: [...answerTabs().pending, wait] });
}

/** Goes to the card's tab, or opens one in its folder. */
export function goTo(card) {
  show("work");
  const tab = tabFor(card);
  if (tab === null) run("tab.new", { name: tabName(card.name), folder: card.folder });
  else run("tab.select", { id: tab.id });
}

/** The tab that hive runs the card in, or else the one that was opened in its folder, and whether it is the one you are in. Null when there is none. */
export function tabFor({ name, pid }) {
  const all = spaces().flatMap((space) => space.tabs.map((tab) => ({ ...tab, shows: space.active && tab.active, here: space.active })));
  const runs = pid === null ? null : tabOf(pid);
  return all.find(({ id }) => id === runs) ?? all.find((tab) => tab.here && tab.name === tabName(name)) ?? null;
}

export function age(since) {
  const minutes = Math.max(0, Math.floor((Date.now() - since) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h ${minutes % 60}m` : `${Math.floor(hours / 24)}d`;
}
