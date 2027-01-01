// Sends an answer to a card, or a resume of one, for the dialogs that ask-dialog.js
// and stuck-dialog.js draw.
//
// An answer is `hive answer`, and a resume `hive resume`, each run in a tab of
// its own in the card's folder, as openAnswer in tabs.js does. The panel can't
// read what that prints, so it looks at the card afresh just before, and again up to
// 6 times after, 20 seconds apart, until hive has taken it. answers.js says what those
// looks mean. When hive takes it later still, the panel's own reads of the cards show
// that, and dropTaken then drops what was said after the last look.
//
// Each goes in two parts. `take` marks an answer to a question as on its way, at the
// click, so that no second one is sent, and `takeOn` does so for a stuck card, with a
// resume or with what to do differently. `go` of a Sending does the rest, which takes
// from 20 seconds to over two minutes, with the `cx` of a view that lasts that long. A
// dialog may be closed right after a click, so it only takes, and the tile Needs you,
// which stays, does the rest: needs.js looks for what toSend in seen.js has.
//
// The tile can still go before its last look, as when Herdr restarts. The card
// would then count as Working for good, with no way to answer it. So underWay in
// seen.js has all that hive hasn't been seen to take, and a new tile Needs you looks
// at those, from the first look on.
import { appHome, exec } from "herdr";
import { hasGoneOn, mayResume, maySend, mayTell, whyNot, whyNotResumed, whyNotResumedYet, whyNotTaken, whyUnread } from "./answers.js";
import { seenEach, seenIn } from "./all-spaces.js";
import { hasReadOf } from "./card-pick.js";
import { sent, tellSent, tellUnderWay, tellUnsent, underWay, unsent } from "./seen.js";
import { openAnswer } from "./tabs.js";

/** How long after an answer is sent, and then after the end of each look, the next look sees whether hive has taken it. */
const TAKES_MS = 20_000;
/** How many of those looks there are at most, before the card can be answered again. */
const LOOKS = 6;

/** The failures of the answers and resumes that hive-v3 sent, shared, so that the dialogs and the tile all show them. It has as much of a Map as a Sending needs. */
export const sharedFailures = {
  set: (key, failure) => tellUnsent({ ...unsent(), [key]: failure }),
  delete(key) {
    const { [key]: failure, ...others } = unsent();
    if (failure !== undefined) tellUnsent(others); // It has every part of Herdr drawn again.
  },
};

/** Drops the failures of answers and resumes that were sent, once the panel's last read shows that hive has taken them after all. It is by `after`, which only a failure of the last look has. */
export function dropTaken() {
  const all = Object.entries(unsent());
  if (all.length === 0) return;
  const each = seenEach();
  const taken = all.filter(([, { after, place }]) => after && each.some((at) => {
    if (!hasGoneOn(at, after.card, after.of)) return false;
    const { folder, repo: name = null } = after.card;
    if (at.cards.some((card) => card.folder === folder)) return true;
    return place === placeOf(at) && hasReadOf(at, { folder, repo: place, name });
  }));
  if (taken.length > 0) tellUnsent(without(unsent(), taken.map(([key]) => key))); // It has every part of Herdr drawn again.
}

/** Whose cards were read as `at`: the repo, or with no one repo, as in the folder of a space with several, the id of the Herdr space. An answer that wasn't sent shows only there. */
export const placeOf = ({ repo, space }) => repo ?? space;

/** Marks `text` as on its way to the card that asks, and gives what `go` sends, or null when it can't be sent, as when another is on its way. */
export function take(card, text, failures) {
  if (!maySend(card, new Set(Object.keys(sent())), text)) return null;
  return mark(card, "asks", text, failures);
}

/** The same for the stuck card, which `text` tells what to do differently, or resumes when it is null. Both go by one key, so only one of them can be on its way. */
export function takeOn(card, text, failures) {
  const keys = new Set(Object.keys(sent()));
  if (text === null ? !mayResume(card, keys) : !mayTell(card, keys, text)) return null;
  return mark(card, text === null ? "resume" : "answer", text, failures);
}

/** Marks `text`, null for a resume, as sent by the key of the card's part `of`, and gives it with that, and the place and the Herdr space that the card was read in. The tab opens in that space, whichever you are in by then. You can be in another already at the click, since the cards of the one before show until main.js has read those of the new one. */
function mark(card, of, text, failures) {
  const { key } = card[of];
  const at = seenIn(card.herdrSpace);
  const { space } = at;
  const place = placeOf(at);
  tellSent({ ...sent(), [key]: text });
  tellUnderWay({ ...underWay(), [key]: { card, of, text, place } });
  failures.delete(key);
  return { card, of, text, place, space };
}

/** `all` without these keys. */
const without = (all, keys) => Object.fromEntries(Object.entries(all).filter(([key]) => !keys.includes(key)));

/** Lets the keys be used again. */
export function letGo(...keys) {
  tellSent(without(sent(), keys));
  looked(...keys);
}

/** Notes that what was sent by these keys needs no more look at what became of it. */
function looked(...keys) {
  if (keys.some((key) => key in underWay())) tellUnderWay(without(underWay(), keys));
}

export class Sending {
  /** `cx` is that of the view whose timer looks a while after, and `failures` gets each answer that hive didn't get, by the key of its question, and why. */
  constructor(cx, failures) {
    this.cx = cx;
    this.failures = failures;
  }

  /** Sends an answer or a resume that `take` or `takeOn` gave, once a fresh look has shown that the card still asks the same, or is stuck the same. Just after an update of the panel, it can be one of the version before, which had only answers and no `of`. */
  go({ card, of = "asks", text, place, space }, cx) {
    const { key, command } = card[of];
    cx.spawn(async (cx) => {
      const read = await look(card.folder);
      let why = of === "asks" ? whyNot(read, card) : whyNotResumed(read, card, of);
      try {
        if (why === null) await openAnswer(card, text === null ? command : [...command, text], key, space);
      } catch (error) {
        why = `Couldn't open a tab: ${error.message}`;
      }
      if (why !== null) this.fail(card, key, { place, text, why }, cx);
      else this.checkLater({ card, of, text, place });
    });
  }

  /** Sees whether hive has taken what was `sent`, as underWay has it, a while from now, by the look with the number `nth` of LOOKS. */
  checkLater(sent, nth = 1) {
    this.cx.timer.after(TAKES_MS, (cx) => (sent.of === "asks" ? this.check(sent, nth, cx) : this.checkCarriedOn(sent, nth, cx)));
  }

  /** Sees whether hive has taken the answer. */
  check(sent, nth, cx) {
    const { card } = sent;
    cx.spawn(async (cx) => {
      const read = await look(card.folder, true);
      const why = whyNotTaken(read, card);
      if (why !== null) this.notYet(sent, nth, { why, unsure: Boolean(read.problem) }, cx);
      else looked(card.asks.key);
    });
  }

  /** Has what an earlier view left under way looked at, a while from now. That view may have gone just before it opened the tab, or just after, so hive gets as long as ever to take it. */
  lookAgain() {
    for (const each of Object.values(underWay())) this.checkLater(each);
  }

  /** Sees whether hive has gone on with the card. The key is let go once it has, or a card that is stuck again could never be resumed. */
  checkCarriedOn(sent, nth, cx) {
    const { card, of } = sent;
    cx.spawn(async (cx) => {
      const read = await look(card.folder, true);
      const why = whyNotResumedYet(read, card, of);
      if (why !== null) return this.notYet(sent, nth, { why, unsure: Boolean(read.problem) }, cx);
      letGo(card[of].key);
      cx.notify();
    });
  }

  /** Looks once more after a look, the `nth`, that didn't see hive take what was `sent`, or says so after the last. */
  notYet(sent, nth, how, cx) {
    if (nth < LOOKS) return this.checkLater(sent, nth + 1);
    const { card, of, text, place } = sent;
    this.fail(card, card[of].key, { place, text, ...how, after: { card, of } }, cx);
  }

  /** Lets the question be answered, or the card resumed, again, and says why it has to be. The box still has what you typed. */
  fail(card, key, failure, cx) {
    this.failures.set(key, { title: card.title, folder: card.folder, ...failure });
    letGo(key);
    cx.notify();
  }
}

/** Reads the cards of the repo that `folder` is in afresh, as main.js does. Of those, only the one in `folder` counts here.
 * When hive read none and says why, as for a worktree whose .git leads elsewhere, that is the `problem`, since the card may still be there. But once
 * something was `sent`, a worktree with no .git at all is one that hive is clearing away, so the card is gone, and hive has taken it. And a card whose
 * worktree couldn't be opened, or whose run or factory couldn't be read, then has that as the `problem` too, since it doesn't show whether hive has taken it. */
async function look(folder, sent = false) {
  try {
    const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/cards.ts`, folder]);
    if (code !== 0) throw new Error(stderr.trim().split("\n").find((line) => line.includes("Error")) ?? `node ended with ${code}`);
    const read = JSON.parse(stdout);
    const isCleared = sent && read.noGitIn?.gone;
    if (read.noRepo && !isCleared) return { ...read, problem: read.noRepo };
    const unread = sent ? whyUnread(read, folder) : null;
    return unread === null ? read : { ...read, problem: unread };
  } catch (error) {
    return { cards: [], problem: error.message };
  }
}

/** What is said of an answer that hive didn't get, or of a resume, whose text is null. One that was sent, but of which it couldn't be seen whether hive took it, is `unsure`. */
export const unsentLine = ({ title, text, why, unsure }) => `Your ${text === null ? "resume of" : "answer to"} ${title} ${unsure ? "may not have arrived" : "wasn't sent"}. ${why}`;
