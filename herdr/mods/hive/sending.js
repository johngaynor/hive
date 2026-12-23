// Sends an answer to a card, or a resume of one, for the Dashboard, and for the
// dialogs of hive-v3, which ask-dialog.js and stuck-dialog.js draw.
//
// An answer is `hive answer`, and a resume `hive resume`, each run in a tab of
// its own in the card's folder, as openAnswer in tabs.js does. The panel can't
// read what that prints, so it looks at the card afresh just before, and again a
// while after. answers.js says what those looks mean.
//
// Each goes in two parts. `take` marks an answer to a question as on its way, at the
// click, so that no second one is sent, and `takeOn` does so for a stuck card, with a
// resume or with what to do differently. `go` of a Sending does the rest, which takes
// over 20 seconds, with the `cx` of a view that lasts that long. The Dashboard does
// both. A dialog may be closed right after a click, so it only takes, and the
// tile Needs you, which stays, does the rest: needs.js looks for what toSend in
// seen.js has.
//
// The view can still go before it has looked again: Herdr restarts, or you switch
// the layout. The card would then count as Working for good, with no way to answer
// it. So underWay in seen.js has all that hive hasn't been seen to take, and a new
// tile Needs you looks at those, whichever view sent them. The Agents section of
// Vibe lets go of them instead.
import { appHome, exec } from "herdr";
import { mayResume, maySend, mayTell, whyNot, whyNotResumed, whyNotResumedYet, whyNotTaken } from "./answers.js";
import { seen, sent, tellSent, tellUnderWay, tellUnsent, underWay, unsent } from "./seen.js";
import { openAnswer } from "./tabs.js";

/** How long hive has to take an answer, before the card can be answered again. */
const TAKES_MS = 20_000;

/** The failures of the answers and resumes that hive-v3 sent, shared, so that the dialogs and the tile all show them. It has as much of a Map as a Sending needs. */
export const sharedFailures = {
  set: (key, failure) => tellUnsent({ ...unsent(), [key]: failure }),
  delete(key) {
    const { [key]: failure, ...others } = unsent();
    if (failure !== undefined) tellUnsent(others); // It has every part of Herdr drawn again.
  },
};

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
  const { space } = seen();
  const place = placeOf(seen());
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

  /** Answers the card, once a fresh look has shown that it still asks the same. */
  send(card, text, cx) {
    this.start(take(card, text, this.failures), cx);
  }

  /** Resumes the stuck card, or with a `text` tells it that, as what to do differently, once a fresh look has shown that it is stuck the same. */
  carryOn(card, text, cx) {
    this.start(takeOn(card, text, this.failures), cx);
  }

  /** Sends what `take` or `takeOn` gave, unless that is null. */
  start(taken, cx) {
    if (taken === null) return;
    cx.notify();
    this.go(taken, cx);
  }

  /** Sends an answer or a resume that `take` or `takeOn` gave. Just after an update of the panel, it can be one of the version before, which had only answers and no `of`. */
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

  /** Sees whether hive has taken it, once it has had the time to. */
  checkLater({ card, of, text, place }) {
    this.cx.timer.after(TAKES_MS, (cx) => (of === "asks" ? this.check(card, { place, text }, cx) : this.checkCarriedOn(card, of, { place, text }, cx)));
  }

  /** Sees whether hive has taken the answer. */
  check(card, answer, cx) {
    cx.spawn(async (cx) => {
      const read = await look(card.folder, true);
      const why = whyNotTaken(read, card);
      if (why !== null) this.fail(card, card.asks.key, { ...answer, why, unsure: Boolean(read.problem) }, cx);
      else looked(card.asks.key);
    });
  }

  /** Has what an earlier view left under way looked at, a while from now. That view may have gone just before it opened the tab, or just after, so hive gets as long as ever to take it. */
  lookAgain() {
    for (const each of Object.values(underWay())) this.checkLater(each);
  }

  /** Sees whether hive has gone on with the card. The key is let go whatever it finds, or a card that is stuck again could never be resumed. */
  checkCarriedOn(card, of, how, cx) {
    const { key } = card[of];
    cx.spawn(async (cx) => {
      const read = await look(card.folder, true);
      const why = whyNotResumedYet(read, card, of);
      if (why !== null) return this.fail(card, key, { ...how, why, unsure: Boolean(read.problem) }, cx);
      letGo(key);
      cx.notify();
    });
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
 * something was `sent`, a worktree with no .git at all is one that hive is clearing away, so the card is gone, and hive has taken it. */
async function look(folder, sent = false) {
  try {
    const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/cards.ts`, folder]);
    if (code !== 0) throw new Error(stderr.trim().split("\n").find((line) => line.includes("Error")) ?? `node ended with ${code}`);
    const read = JSON.parse(stdout);
    const isCleared = sent && read.noGitIn?.gone;
    return read.noRepo && !isCleared ? { ...read, problem: read.noRepo } : read;
  } catch (error) {
    return { cards: [], problem: error.message };
  }
}

/** What is said of an answer that hive didn't get, or of a resume, whose text is null. One that was sent, but of which it couldn't be seen whether hive took it, is `unsure`. */
export const unsentLine = ({ title, text, why, unsure }) => `Your ${text === null ? "resume of" : "answer to"} ${title} ${unsure ? "may not have arrived" : "wasn't sent"}. ${why}`;
