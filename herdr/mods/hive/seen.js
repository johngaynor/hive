// What the panel last read of the repo you are in. main.js reads it and tells
// the other sections here, so that they don't each read it all the time.
import { panes, setShared, shared, terminals } from "herdr";

const KEY = "hive-seen";
/** What was answered in the Dashboard, by the key of its question, for the other sections to show too. */
const SENT = "hive-answers";
/** The tabs that those answers run in, for tabs.js to close once they have done. */
const TABS = "hive-answer-tabs";

/** The repo, its cards and its watch, as cards.ts gives them, and why they couldn't be read, if so. Nothing until the first look. */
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
  return panes().find((pane) => pane.terminal === terminal?.address)?.tab ?? null;
}
