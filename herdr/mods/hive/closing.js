// Which tabs that hive's panel opened for a card to close, in a space, and which of them
// are a card's. An answer or a resume runs in one called `hive: <card>`, Follow has
// hive follow run in one called `hive follow: <card>`, and Take over has hive take run in
// one called `hive take: <card>`. It imports nothing of Herdr's, so that the tests can run
// it.
//
// A tab closes only when nothing runs in it: every terminal in it has a shell at
// its prompt, as idle.ts says. What can't be told counts as running, and stays. For a
// follow tab, a terminal whose process Herdr doesn't know counts as one in which nothing
// runs, since closing the tab stops nothing of the card. In a tab of Take over, that may
// be your session.

/** The tabs that answers and resumes run in start with this, so that nothing else that goes by the names of tabs takes one for its own. */
const PREFIX = "hive: ";
/** Those that Follow opens start with this. It doesn't start with PREFIX, so that none passes for the tab of an answer. */
const FOLLOW = "hive follow: ";
/** Those that Take over opens start with this, for the same reason. */
const TAKE = "hive take: ";
/** How long an answer's tab has to show up in Herdr, before it is given up. */
const SHOWS_MS = 60_000;

/** The name of the tab for the card. */
export function tabName(name) {
  return `${PREFIX}${name}`;
}

/** The name of the tab that Follow opens for the card. */
export function followName(name) {
  return `${FOLLOW}${name}`;
}

/** The name of the tab that Take over opens for the card. */
export function takeName(name) {
  return `${TAKE}${name}`;
}

/** The tabs of `space` whose names start with `hive: `, `hive follow: ` or `hive take: `, each with the folder and the foreground process of each of its panes. A pane that isn't known has no pid. */
export function hiveTabs(space, panes, terminals) {
  return space.tabs.filter(({ name }) => typeof name === "string" && [PREFIX, FOLLOW, TAKE].some((start) => name.startsWith(start))).map(({ id, name }) => {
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

/**
 * Whether `tab`, as hiveTabs gives it, is the card's. Cards of two repos can have
 * the same name, and so can their tabs. A tab that an answer opened, by
 * `answers` as toClose has them, is that answer's card's, and one in the card's
 * folder is the card's. One in neither, as a `cd` leaves it, is too, unless it is
 * in another repo's worktree of that name, or `cards` has another card of the
 * name, whose tab it may be.
 */
export function isTabOf(tab, card, { cards, answers }) {
  if (tab.name !== tabName(card.name)) return false;
  const answer = answers[tab.id];
  if (answer !== undefined) return answer.folder === card.folder;
  const folders = knownFolders(tab);
  return isIn(folders, card) || !mayBeOthers(folders, card, cards);
}

/**
 * Those of `tabs`, as hiveTabs gives them, that Follow or Take over opened for the
 * card, by the `name` that such a tab has, as followName or takeName gives it. It goes
 * by the same as isTabOf, but no answer opened one. One in the main folder of the
 * card's repo is the card's too, since hive follow goes there itself. So one in the
 * main folder of another repo, where that has a card of the name, is that card's:
 * `gone` has the folders that don't exist, of those that cardFolders gives for the
 * folders of each tab.
 */
export function followTabs({ tabs, name, card, cards, gone }) {
  return tabs.filter((tab) => {
    if (tab.name !== name) return false;
    const folders = knownFolders(tab);
    const cardsIn = folders.map((folder) => cardIn(folder, card.name));
    if (isIn(folders, card) || cardsIn.includes(card.folder)) return true;
    return !mayBeOthers(folders, card, cards) && cardsIn.every((folder) => gone.has(folder));
  });
}

const knownFolders = ({ folders }) => folders.filter((folder) => typeof folder === "string");

/** Whether one of the folders is the card's own, or in it. */
const isIn = (folders, card) => folders.some((folder) => `${folder}/`.startsWith(`${card.folder}/`));

/** Whether a tab with the card's name in these folders, none of which is the card's, may be that of a card of the same name in another repo. */
function mayBeOthers(folders, card, cards) {
  return cards.some(({ name, folder }) => name === card.name && folder !== card.folder) || folders.some((folder) => inOtherRepo(folder, card));
}

/** Whether the folder is in a worktree with the card's name of another repo, since hive makes each as `<repo>-worktrees/<name>`. */
function inOtherRepo(folder, { name, folder: own }) {
  const [repo, inside] = `${folder}/`.split(`-worktrees/${name}/`);
  return inside !== undefined && `${repo}-worktrees` !== own.slice(0, own.lastIndexOf("/"));
}

/** The folder of the card called `name` of the repo whose main folder is `main`. */
const cardIn = (main, name) => `${main}-worktrees/${name}`;

/** Whether the card's worktree isn't where hive makes it in any of `mains`, the main folders of repos, such as after `git worktree move`. */
const hasMoved = ({ name, folder }, mains) => !mains.some((main) => cardIn(main, name) === folder);

/** The folders that `tab`, one of Follow's or Take over's, is in, but with that of its card for each that is one of `mains`, the main folders of repos. */
export function cardFolders({ name, folders }, mains) {
  const start = name.startsWith(TAKE) ? TAKE : FOLLOW;
  return folders.map((folder) => (mains.includes(folder) ? cardIn(folder, name.slice(start.length)) : folder));
}

/** Whether nothing runs in the tab: it has a pane, and each pane's foreground process is an idle shell. */
function isIdle({ pids }, idle) {
  return pids.length > 0 && pids.every((pid) => pid !== null && idle.has(pid));
}

/** Whether something runs in a tab of Follow or Take over, or may run in it. In one of Follow, that is when Herdr knows a process of it that isn't an idle shell, or no pane of it yet: once hive follow has ended, the tab has a shell, or no process that is known. In one of Take over, a process that isn't known may be your session. */
export function isBusy(tab, idle) {
  if (tab.name.startsWith(TAKE)) return !isIdle(tab, idle);
  return tab.pids.length === 0 || tab.pids.some((pid) => pid !== null && !idle.has(pid));
}

/**
 * The answers' tabs, as `{ pending, tabs }`: `pending` has answers whose tab
 * hasn't shown in Herdr yet, each with the space it was opened in and the ids of
 * that space's tabs from before it, and `tabs` has the tabs that were taken for
 * an answer's, by id, with the card's folder and the key of the question.
 *
 * `tabs` are those of the space with the id `space`, which is the only one that an
 * answer is looked for in, and the only one where it can be given up. `live` has
 * the id of every tab that there is, and `spaces` that of every space. `cards` are
 * as toClose has them, for isTabOf to tell apart those of the same name.
 */
export function claim(answers, { space, tabs, now, live, spaces, cards }) {
  const known = Object.fromEntries(Object.entries(answers.tabs).filter(([id]) => live.includes(id)));
  const pending = [];
  const cardOf = ({ name, folder }) => ({ name: name.slice(PREFIX.length), folder });
  const all = [...cards, ...answers.pending.map(cardOf)];
  for (const wait of answers.pending) {
    if (wait.space !== space) {
      if (spaces.includes(wait.space)) pending.push(wait);
      continue;
    }
    const tab = tabs.find((tab) => !wait.before.includes(tab.id) && !(tab.id in known) && isTabOf(tab, cardOf(wait), { cards: all, answers: known }));
    if (tab !== undefined) known[tab.id] = { folder: wait.folder, key: wait.key };
    else if (now - wait.at < SHOWS_MS) pending.push(wait);
  }
  return { pending, tabs: known };
}

/**
 * The ids of the tabs to close, among `tabs` as hiveTabs gives them. `idle` has
 * the pids of the idle shells, and `gone` the folders that don't exist any more.
 * `cards` are those of the repo, as cards.ts gives them, and `answers` has the
 * tabs that answered a question, by id. `mains` are the main folders of the repos
 * that the cards were read of.
 *
 * A tab closes when nothing runs in it and either:
 * - every folder it is in is gone, such as that of a card that has merged and been cleared away. A tab of Follow or Take over in one of `mains` goes by its card's folder there, and stays while its card is in one that its worktree was moved to. In the main folder of any other repo it stays, since that is there. Or
 * - it answered a question, and the card no longer asks that one, no hive runs it, and it isn't stuck. A step that failed leaves the card stuck, or still asking, so that its tab says why.
 */
export function toClose({ tabs, cards, idle, gone, answers, mains }) {
  const allGone = (folders) => folders.every((folder) => typeof folder === "string" && gone.has(folder));
  return tabs.filter((tab) => {
    if (tab.name.startsWith(FOLLOW) || tab.name.startsWith(TAKE)) {
      const hasMovedAway = cards.some((card) => [followName(card.name), takeName(card.name)].includes(tab.name) && hasMoved(card, mains));
      return !isBusy(tab, idle) && allGone(cardFolders(tab, mains)) && !hasMovedAway;
    }
    if (!tab.name.startsWith(PREFIX) || !isIdle(tab, idle)) return false;
    if (allGone(tab.folders)) return true;
    const answer = answers[tab.id];
    const card = answer && cards.find(({ folder }) => folder === answer.folder);
    return card !== undefined && card.pid === null && card.status !== "Working" && card.status !== "Stuck" && card.asks?.key !== answer.key;
  }).map(({ id }) => id);
}

/** The tabs that a new answer to the card replaces: its own, as isTabOf has it by `cards` and `answers`, with nothing running in them, in whatever folder a `cd` has taken them to. */
export function replaced({ tabs, card, idle, cards, answers }) {
  return tabs.filter((tab) => isTabOf(tab, card, { cards, answers }) && isIdle(tab, idle)).map(({ id }) => id);
}
