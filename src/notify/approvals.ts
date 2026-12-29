// The approvals that an AI app asks for through hive remote, as the notifier sees to
// them: it sends each to the paired chat with Confirm and Refuse under it, approves the
// card when Confirm is tapped, as Approve under any other message does, and ends each
// that nobody answered in time. hive remote only keeps the requests, and never talks to
// the chat.

import { setTimeout as wait } from "node:timers/promises";
import { runIn } from "../card/stop-way.ts";
import { HiveError } from "../error.ts";
import { inOneLine } from "../plain.ts";
import { noteOutcome } from "../remote/acts.ts";
import type { Outcome } from "../remote/acts.ts";
import { MINUTES, isWaiting, keptApprovals, readApproval, removeApproval } from "../remote/approvals.ts";
import type { Approval } from "../remote/approvals.ts";
import { pairedChat } from "../runner/reach.ts";
import { buttonsOf, linksOf, standOf, wayOf } from "./cards.ts";
import type { Letter, Sent } from "./cards.ts";
import { AGAIN, LOOK, Refused, cutTo } from "./notifier.ts";
import type { Notifier } from "./notifier.ts";
import { editSent, keep, readSent, reserve, saveSent } from "./sent.ts";

/** The most characters of a message, as its `length` counts them, which leaves room under it for what came of it, and of the card's title and of what came of it there. */
const [LONGEST, LONGEST_TITLE, LONGEST_OUTCOME] = [4000, 200, 1000];

const LAPSED = `Not approved: nobody confirmed it within ${MINUTES} minutes.`;

/** The requests that a tap or the loop is ending now, so that only one of them does. */
const ending = new Set<string>();

/** The requests whose message Telegram refused for good, which aren't sent again. */
const unsendable = new Set<string>();

/** Sends the paired chat each request once, and ends each that has lapsed, until `stop`. What can't be done for now is tried again. Why is said once, until it is another reason or all goes well again. */
export async function sendApprovals(service: Notifier, token: string, says: (text: string) => void, stop: AbortSignal): Promise<void> {
  let said: string | null = null;
  while (!stop.aborted) {
    let pause = LOOK;
    try {
      for (const { id } of keptApprovals()) {
        if (stop.aborted) return;
        await seeTo(service, token, id, says);
      }
      said = null;
    } catch (error) {
      if (stop.aborted) return;
      if (!(error instanceof HiveError)) throw error;
      if (error.message !== said) says(`${error.message}\nThe approvals that apps ask for are looked at again every ${AGAIN / 1000} seconds.`);
      said = error.message;
      pause = AGAIN;
    }
    await wait(pause, undefined, { signal: stop }).catch(() => {});
  }
}

/** Sends the request when it waits and has no message yet, and ends it when it has lapsed. Throws a HiveError when that can't be done for now. */
async function seeTo(service: Notifier, token: string, id: string, says: (text: string) => void): Promise<void> {
  const approval = readApproval(id); // Read again, since a tap may have ended it while another was sent.
  if (approval === null || ending.has(id)) return;
  const sent = readSent().sent.find((one) => one.approval === id);
  if (sent?.ended !== undefined) {
    removeApproval(id); // The notifier was killed right after it had noted what came of it.
    return editSent(service, token, sent, withOutcome(sent.text, sent.ended), [sent.links], { says });
  }
  if (isWaiting(approval)) return sent === undefined && !unsendable.has(id) ? send(service, token, approval, says) : undefined;
  ending.add(id);
  try {
    // First, so that it is tried again until the message says so. A chat that isn't paired any more is told nothing.
    if (sent !== undefined && sent.chat === pairedChat()) {
      await service.edit(token, sent.chat, sent.message, withOutcome(sent.text, LAPSED), [sent.links]).catch((error: unknown) => {
        if (!(error instanceof Refused)) throw error;
        says(error.message);
      });
    }
    end(approval, sent, LAPSED, { did: "lapsed" }, says);
  } finally {
    ending.delete(id);
  }
}

/** Sends the request to the paired chat, and keeps the message. With no chat paired any more, nothing is sent. A notifier that is killed after Telegram took the message and before it is kept sends it a second time, and the buttons of the first then do nothing. */
async function send(service: Notifier, token: string, approval: Approval, says: (text: string) => void): Promise<void> {
  const chat = pairedChat();
  if (chat === null) return;
  const n = reserve();
  const text = textOf(approval);
  const links = linksOf(approval);
  try {
    const message = await service.send(token, chat, text, { buttons: [buttonsOf(n, ["o", "n"]), links] });
    keep({ n, chat, message, at: Date.now(), text, links, worktree: approval.worktree, keys: {}, approval: approval.id });
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    unsendable.add(approval.id);
    says(`${error.message}\nThe approval of ${approval.card} that an app asks for isn't sent.`);
  }
}

/** What the message of the request says: which card it is, and what the step before the gate handed on, cut when it is long. */
function textOf({ label, title, text }: Approval): string {
  const line = inOneLine(title);
  const head = `An AI app asks to approve ${label}: ${line.length <= LONGEST_TITLE ? line : `${cutTo(line, LONGEST_TITLE - 1)}…`}\n\n`;
  if (head.length + text.length <= LONGEST) return head + text;
  const cut = ` … (cut, ${[...text].length.toLocaleString("en-US")} characters in all)`;
  return head + cutTo(text, LONGEST - head.length - cut.length) + cut;
}

/** The message's text with what came of it under that. When both don't fit in a message, the text is cut. */
const withOutcome = (text: string, outcome: string): string => `${cutTo(text, 4096 - 2 - outcome.length)}\n\n${outcome}`;

/** Does what the tap on the button `letter` under the message `sent` of a request asks, and has the message say what came of it, with no buttons but its links. A tap that comes while the request is ended does nothing more, and one after that only has the message say it again. */
export async function answerApproval(service: Notifier, token: string, sent: Sent, letter: Letter, says: (text: string) => void): Promise<void> {
  const id = sent.approval;
  if (id === undefined || (letter !== "o" && letter !== "n")) return;
  if (ending.has(id)) return says("Passed over a tap on an approval that has just lapsed.");
  const tell = (outcome: string) => editSent(service, token, sent, withOutcome(sent.text, outcome), [sent.links], { says });
  // Read again, since the taps are taken in turn, and one before this may have ended it.
  const ended = readSent().sent.find(({ n }) => n === sent.n)?.ended;
  if (ended !== undefined) return tell(ended);
  const approval = readApproval(id);
  if (approval === null) return tell("Not approved: hive has no such request any more."); // Someone removed its file, or spoiled it.
  ending.add(id);
  try {
    const { said, outcome } = await outcomeOf(approval, letter, says);
    end(approval, sent, said, outcome, says);
    await tell(said);
  } finally {
    ending.delete(id);
  }
}

/** Runs what the tap asks for, and gives what came of it, as the message says it and as the record has it. */
async function outcomeOf(approval: Approval, letter: "o" | "n", says: (text: string) => void): Promise<{ said: string; outcome: Outcome }> {
  const { worktree, key } = approval;
  const lapsed = { said: LAPSED, outcome: { did: "lapsed" } } as const;
  const not = (why: string) => {
    const said = cutTo(`Not approved: ${why}`, LONGEST_OUTCOME);
    return { said, outcome: { did: "not approved", why: said } } as const;
  };
  if (!isWaiting(approval)) return lapsed;
  if (letter === "n") return { said: "Refused.", outcome: { did: "refused by you" } };
  const card = await standOf(worktree);
  if (!isWaiting(approval)) return lapsed; // Reading the card takes a moment.
  const way = wayOf({ worktree, keys: { asks: key } }, { letter: "a" }, card);
  if ("not" in way) return not(way.not.replace(/^Not sent: /, ""));
  const { ok, said } = await runIn(worktree, way.command);
  says(`${ok ? "Ran" : "Couldn't run"} ${way.shown.split(" ").slice(0, 2).join(" ")} in ${worktree}.`);
  return ok ? { said: "Approved.", outcome: { did: "approved" } } : not(`${way.shown} failed: ${said}`);
}

/** Notes what came of the request, with its message when it has one, and in the record, and forgets it. */
function end(approval: Approval, sent: Sent | undefined, said: string, outcome: Outcome, says: (text: string) => void): void {
  if (sent !== undefined) {
    const all = readSent();
    saveSent({ ...all, sent: all.sent.map((kept) => (kept.n === sent.n ? { ...kept, ended: said } : kept)) });
  }
  noteOutcome(approval, outcome, says);
  removeApproval(approval.id);
}
