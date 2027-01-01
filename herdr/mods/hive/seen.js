// What the panel last read of the repo you are in. main.js reads it and tells
// the other sections here, so that they don't each read it all the time. With ALL
// chosen in the space selector, it is still that, and all-spaces.js has what was read
// of every space.
import { panes, setShared, shared, terminals } from "herdr";

const KEY = "hive-seen";
/** What was answered in a dialog of hive-v3, by the key of its question or of the stuck card, for the other sections to show too. A resume has null in place of a text. */
const SENT = "hive-answers";
/** The tabs that those answers run in, for tabs.js to close once they have done. */
const TABS = "hive-answer-tabs";

/** The repo, the label in Linear of its space, or null when that can't be told, as `labels` those of the spaces that its cards are or may be of, with `allLabels` true when these are all of them, as `namesIn`, by label, the names that it has in each of those spaces, or null when hive can't tell them all, its cards, its watch and its running and ended routines, as cards.ts gives them, and why they couldn't be read, as `problem`, if so, with `away` true when that is only since the space is on another computer. `space` is the id of the space that they were read for, which stays the one before for a moment when you go to another. That is Herdr's space: `hiveSpace` is the folder of hive's, the first that a terminal or the Herdr space is in the folder of, or null with none, or when hive can't tell. `reposIn` has, by the folder of each such space of hive's, the names of the repos that it has and git opens, whichever folder decided, without a space that hive can't use, and is missing when the read failed. `noGitIn` is the worktree or the main folder that hive runs no git in, when that is why there are no cards. In the folder of a space with several repos, the repo is null, `repos` has them all, the cards are those of all of them, each with its repo's name, `across` has the space's folder, which a routine is started in, the command that starts a watch for every repo there, the teams of the repos and the names of their links, `watches` says of each repo whether a watch runs for it, and as which process, and `did` has what the watches of all of them did, each line with its repo's name, without those of the repos in `didUnread`, each with why. The routines are then those of all of the repos too, each with its repo's name, as are those that can be started. `dev` has the dev instances that the hive.yaml of the repo, or of each of several, names, as devOf in src/card/overview.ts gives them, which is null with no repo, and after a read that failed is still that of the last one in the same space. `closed` has the folders of the worktrees that can't be opened, whose cards are missing too. `unread` has the repos of the space whose cards are missing, each with why, and `routines.unread` those of which routines are. Also this computer's dispatcher, its notifier and its hive remote, as `remote`, which are the same in every repo, each or its own `problem`. The watch of a repo and the dispatcher each have what they did as `did`, or why that can't be read as `didProblem`. Nothing until the first look. */
export function seen() {
  return shared(KEY) ?? {};
}

export function tell(read) {
  setShared(KEY, read);
}

export function sent() {
  return shared(SENT) ?? {};
}

export function tellSent(answers) {
  setShared(SENT, answers);
}

const UNDER_WAY = "hive-answers-under-way";

/** The answers and resumes that hive hasn't been seen to take yet, by their key in `sent`: the `card`, the `text`, the `place` that they were sent from, and `of`, which part of the card has the key: asks, resume or answer. Shared, so that a view made after the one that sent them can look at what became of them. */
export function underWay() {
  return shared(UNDER_WAY) ?? {};
}

export function tellUnderWay(answers) {
  setShared(UNDER_WAY, answers);
}

const TO_SEND = "hive-v3-to-send";
const UNSENT = "hive-v3-unsent";

/** The answers and resumes that the dialogs of hive-v3 took, as `take` and `takeOn` in sending.js give them, for the tile Needs you to send. */
export function toSend() {
  return shared(TO_SEND) ?? [];
}

export function tellToSend(answers) {
  setShared(TO_SEND, answers);
}

/** The answers and resumes from those dialogs that hive didn't get, by the key of their question or stuck card: the card's `title` and `folder`, the `place` that they were sent from, the `text`, which is null for a resume, `why`, and whether it was sent and may have arrived all the same, as `unsure`. One that was sent has `after` too, with the `card` and `of` as underWay has them, so that it can go once hive takes it after all. */
export function unsent() {
  return shared(UNSENT) ?? {};
}

export function tellUnsent(failures) {
  setShared(UNSENT, failures);
}

const TAKES = "hive-v3-takes";

/** The presses of Take over in the dialogs of stuck cards that are under way or have failed, by the card's folder, as takeOf in answers.js has them. Shared, so that a dialog that is opened again shows why one failed. */
export function takes() {
  return shared(TAKES) ?? {};
}

export function tellTakes(presses) {
  setShared(TAKES, presses);
}

const PICKED_LEVEL = "hive-v3-picked-level";

/** The level that was picked in the menu of level-menu.js, for the tile Test balance to set, or null once it has taken it. */
export function pickedLevel() {
  return shared(PICKED_LEVEL) ?? null;
}

export function tellPickedLevel(level) {
  setShared(PICKED_LEVEL, level);
}

const PICKED_FIGURE = "hive-v3-picked-figure";

/** What was picked in the menu of figure-menu.js, for the tile Autoscaler to save, or null once it has taken it: the `level`, the `figure` and the `value`, as hive rent set takes them, with null as the value for hive's default. */
export function pickedFigure() {
  return shared(PICKED_FIGURE) ?? null;
}

export function tellPickedFigure(picked) {
  setShared(PICKED_FIGURE, picked);
}

const PRESSES ="hive-watch-presses";

/**
 * When Start was last pressed, by the repo of the watch, by the folder of a space with several repos, or as `dispatcher` or `notifier`, and
 * Stop, by watching.js's keyOf, with why it failed if it did. The button of
 * the bar's Services widget goes by these for the watch of a repo and the watches of such a space, also in a bar
 * that Herdr has made anew since, the icons of the tile Services and the bar's lights at Thin for every service, the button in a space's row of that tile, the settings for the notifier, and so does Stop on the routines of the view Routines and in the tile Dev, whose starts dev.js notes. The Start of Routines keeps its own.
 * watching.js says for how long each counts, so nothing has to clear them.
 */
export function presses() {
  return shared(PRESSES) ?? { starts: {}, stops: {} };
}

export function tellPresses(now) {
  setShared(PRESSES, now);
}

/** The tabs that answers opened, as closing.js's `claim` has them. */
export function answerTabs() {
  return shared(TABS) ?? { pending: [], tabs: {} };
}

export function tellAnswerTabs(answers) {
  setShared(TABS, answers);
}

/** The tab that the process runs in, or null when that is no tab of this Herdr. */
export function tabOf(pid) {
  // Another computer's terminals have its name and a / in their address. The same id is another process there.
  const terminal = terminals().find(({ address, foreground }) => !address.includes("/") && foreground?.pid === pid);
  if (terminal === undefined) return null; // A pane can have no terminal, and must not pass for the one of a process that is in none.
  return panes().find((pane) => pane.terminal === terminal.address)?.tab ?? null;
}
