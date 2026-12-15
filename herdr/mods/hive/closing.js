// Which `hive: <card>` tabs of a space to close, which an answer replaces, and
// which has a shell for you to type in. It imports nothing of Herdr's, so that the
// tests can run it.
//
// A tab closes only when nothing runs in it: every terminal in it has a shell at
// its prompt, as idle.ts says. What can't be told counts as running, and stays.

/** The tabs that hive's panel opens start with this, so that nothing else that goes by the names of tabs takes one for its own. */
export const PREFIX = "hive: ";
/** How long an answer's tab has to show up in Herdr, before it is given up. */
const SHOWS_MS = 60_000;

/** The name of the tab for the card. */
export function tabName(name) {
  return `${PREFIX}${name}`;
}

/** The tabs of `space` whose names start with `hive: `, each with the folder and the foreground process of each of its panes. A pane that isn't known has no pid. */
export function hiveTabs(space, panes, terminals) {
  return space.tabs.filter(({ name }) => typeof name === "string" && name.startsWith(PREFIX)).map(({ id, name }) => {
    const ofTab = panes.filter((pane) => pane.tab === id);
    return {
      id,
      name,
      folders: ofTab.map(({ cwd }) => cwd),
      // Another computer's terminals have its name and a / in their address. The same pid is another process there.
      pids: ofTab.map((pane) => terminals.find(({ address }) => address === pane.terminal && !address.includes("/"))?.foreground?.pid ?? null),
    };
  });
}

/** Whether nothing runs in the tab: it has a pane, and each pane's foreground process is an idle shell. */
export function isIdle({ pids }, idle) {
  return pids.length > 0 && pids.every((pid) => pid !== null && idle.has(pid));
}

/**
 * The answers' tabs, as `{ pending, tabs }`: `pending` has answers whose tab
 * hasn't shown in Herdr yet, each with the space it was opened in and the ids of
 * that space's tabs from before it, and `tabs` has the tabs that were taken for
 * an answer's, by id, with the card's folder and the key of the question.
 *
 * `tabs` are those of the space with the id `space`, which is the only one that an
 * answer is looked for in, and the only one where it can be given up. `live` has
 * the id of every tab that there is, and `spaces` that of every space.
 */
export function claim(answers, { space, tabs, now, live, spaces }) {
  const known = Object.fromEntries(Object.entries(answers.tabs).filter(([id]) => live.includes(id)));
  const pending = [];
  for (const wait of answers.pending) {
    if (wait.space !== space) {
      if (spaces.includes(wait.space)) pending.push(wait);
      continue;
    }
    const tab = tabs.find(({ id, name }) => name === wait.name && !wait.before.includes(id) && !(id in known));
    if (tab !== undefined) known[tab.id] = { folder: wait.folder, key: wait.key };
    else if (now - wait.at < SHOWS_MS) pending.push(wait);
  }
  return { pending, tabs: known };
}

/**
 * The ids of the tabs to close, among `tabs` as hiveTabs gives them. `idle` has
 * the pids of the idle shells, and `gone` the folders that don't exist any more.
 * `cards` are those of the repo, as cards.ts gives them, and `answers` has the
 * tabs that answered a question, by id.
 *
 * A tab closes when nothing runs in it and either:
 * - every folder it is in is gone, such as that of a card that has merged and been cleared away, or
 * - it answered a question, and the card no longer asks that one, no hive runs it, and it isn't stuck. A step that failed leaves the card stuck, or still asking, so that its tab says why.
 */
export function toClose({ tabs, cards, idle, gone, answers }) {
  return tabs.filter((tab) => {
    if (!tab.name.startsWith(PREFIX) || !isIdle(tab, idle)) return false;
    if (tab.folders.every((folder) => typeof folder === "string" && gone.has(folder))) return true;
    const answer = answers[tab.id];
    const card = answer && cards.find(({ folder }) => folder === answer.folder);
    return card !== undefined && card.pid === null && card.status !== "Working" && card.status !== "Stuck" && card.asks?.key !== answer.key;
  }).map(({ id }) => id);
}

/** The id of the card's tab with a shell that takes what you type, in the card's own folder, or null when there is none. A tab whose command has ended has no process that is known, so it is never that one. */
export function shellOf({ tabs, card, idle }) {
  return tabs.find((tab) => tab.name === tabName(card.name) && isIdle(tab, idle) && tab.folders.every((folder) => folder === card.folder))?.id ?? null;
}

/** The tabs that a new answer to the card replaces: those named for it, with nothing running in them, in whatever folder a `cd` has taken them to. */
export function replaced({ tabs, card, idle }) {
  return tabs.filter((tab) => tab.name === tabName(card.name) && isIdle(tab, idle)).map(({ id }) => id);
}
