// The approvals that an AI app asks for through hive remote, as the notifier sees to
// them: it sends each to the paired chat with Confirm and Refuse under it, approves the
// card when Confirm is tapped, as Approve under any other message does, and ends each
// that nobody answered in time. hive remote only keeps the requests, and never talks to
// the chat.

import { setTimeout as wait } from "node:timers/promises";
import { approves } from "../card/position.ts";
import { readRun } from "../card/run-file.ts";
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

/** What a tap on Confirm gets once the request has lapsed. It may have been in time, since Telegram doesn't say when it was, and keeps it while the notifier is off. */
const LATE = `Not approved: the ${MINUTES} minutes were over before hive could see to your tap.`;

/** What a request gets that has lapsed while the run that it is of is gone, as once the card was broken down, or can't be read. */
const UNSURE = `Not approved here: the ${MINUTES} minutes are over, and hive can't tell whether the gate was answered another way.`;

/** The requests that a tap or the loop is ending now, each with what settles once it has tried to, so that only one of them does at a time. */
const ending = new Map<string, Promise<void>>();

/** Does `work`, which ends the request with that id, while nothing else does. It is only called when nothing else does yet. */
async function alone(id: string, work: () => Promise<void>): Promise<void> {
  const done = work();
  ending.set(id, done);
  try {
    await done;
  } finally {
    ending.delete(id);
  }
}

/** The requests whose message Telegram refused for good, each after the chat that it was for, where it isn't sent again. */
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

/** Sends the request when it waits and has no message yet in the chat that is paired now, and ends it when it has lapsed. Throws a HiveError when that can't be done for now. */
async function seeTo(service: Notifier, token: string, id: string, says: (text: string) => void): Promise<void> {
  const approval = readApproval(id); // Read again, since a tap may have ended it while another was sent.
  if (approval === null || ending.has(id)) return;
  // A chat that isn't paired any more is told nothing. One that was paired since gets the request too.
  const chat = pairedChat();
  const sent = readSent().sent.find((one) => one.approval === id && one.chat === chat);
  if (sent?.ended !== undefined) {
    removeApproval(id); // The notifier was killed right after it had noted what came of it.
    return editSent(service, token, sent, withOutcome(sent.text, sent.ended), [sent.links], { says });
  }
  if (isWaiting(approval)) return chat !== null && sent === undefined && !unsendable.has(`${chat} ${id}`) ? send(service, token, chat, approval, says) : undefined;
  await alone(id, async () => {
    // A tap on Confirm may have approved the card right before the notifier was killed.
    const { said, outcome } = sent?.confirmed === true && isApproved(approval) ? APPROVED : await lapsed(approval, LAPSED);
    if (sent !== undefined) {
      // First, so that it is tried again until the message says so.
      await service.edit(token, sent.chat, sent.message, withOutcome(sent.text, said), [sent.links]).catch((error: unknown) => {
        if (!(error instanceof Refused)) throw error;
        says(error.message);
      });
    }
    end(approval, said, outcome, says);
  });
}

/** Sends the request to the paired `chat`, and keeps the message. A notifier that is killed after Telegram took the message and before it is kept sends it a second time, and the buttons of the first then do nothing. */
async function send(service: Notifier, token: string, chat: string, approval: Approval, says: (text: string) => void): Promise<void> {
  const n = reserve();
  const text = textOf(approval);
  const links = linksOf(approval);
  try {
    const message = await service.send(token, chat, text, { buttons: [buttonsOf(n, ["o", "n"]), links] });
    keep({ n, chat, message, at: Date.now(), text, links, worktree: approval.worktree, keys: {}, approval: approval.id });
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    unsendable.add(`${chat} ${approval.id}`);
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

/** Does what the tap on the button `letter` under the message `sent` of a request asks, and has the message say what came of it, with no buttons but its links. A tap that comes while the loop ends the request waits for that, and one on a request that has ended only has the message say it again. */
export async function answerApproval(service: Notifier, token: string, sent: Sent, letter: Letter, says: (text: string) => void): Promise<void> {
  const id = sent.approval;
  if (id === undefined || (letter !== "o" && letter !== "n")) return;
  await ending.get(id)?.catch(() => {}); // The loop says why when it couldn't, and the request is then ended here.
  const tell = (outcome: string) => editSent(service, token, sent, withOutcome(sent.text, outcome), [sent.links], { says });
  // Read again, since the taps are taken in turn, and one before this may have ended it.
  const { ended, confirmed } = readSent().sent.find(({ n }) => n === sent.n) ?? sent;
  if (ended !== undefined) return tell(ended === LAPSED && letter === "o" ? LATE : ended);
  let approval: Approval | null; // Nothing waits from here to alone(), so the loop can't begin to end it in between.
  try {
    approval = readApproval(id);
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    says(error.message);
    return tell("Not approved: hive can't read the request. What hive notifier prints says why.");
  }
  if (approval === null) return tell("Not approved: hive has no such request any more."); // Someone removed its file, or spoiled it.
  const asked = approval;
  await alone(id, async () => {
    const { said, outcome } = confirmed === true && isApproved(asked) ? APPROVED : await outcomeOf(asked, letter, says);
    end(asked, said, outcome, says);
    await tell(said);
  });
}

/** What came of a request, as its message says it and as the record has it. */
interface Came {
  said: string;
  outcome: Outcome;
}

const APPROVED: Came = { said: "Approved.", outcome: { did: "approved" } };

/** The answer that the gate of the request has by now, from wherever it was given, or null when it has none. It is undefined when hive can't tell, since the run is gone, is another one or can't be read. The request's key ends with when the run started, how many hand-offs it had, and how many answers the last of those had. */
function answerIn({ worktree, key }: Approval): string | null | undefined {
  const [started, handoffs, answers] = key.slice(worktree.length + 1).split(" ");
  try {
    const run = readRun(worktree);
    const handoff = run?.started === started ? run?.handoffs[Number(handoffs) - 1] : undefined;
    return handoff && (handoff.answers[Number(answers)] ?? null);
  } catch {
    return undefined;
  }
}

const isApproved = (approval: Approval): boolean => approves(answerIn(approval) ?? "");

/** The command that approves the card at the request's gate, as the Approve of any other message has it, or why it isn't run, as the card stands now. */
async function wayTo({ worktree, key }: Approval): Promise<Exclude<ReturnType<typeof wayOf>, { not: string }> | { not: string }> {
  const way = wayOf({ worktree, keys: { asks: key } }, { letter: "a" }, await standOf(worktree));
  return "not" in way ? { not: cutTo(`Not approved: ${way.not.replace(/^Not sent: /, "")}`, LONGEST_OUTCOME) } : way;
}

/** What came of a request that has lapsed: `said`, unless its gate was answered another way meanwhile, as in Herdr, or hive can't tell. The message then says that, since the card may well have been approved. */
async function lapsed(approval: Approval, said: string): Promise<Came> {
  const outcome = { did: "lapsed" } as const;
  const answer = answerIn(approval);
  if (answer === undefined) return { said: UNSURE, outcome };
  const way = answer === null ? null : await wayTo(approval);
  return { said: way !== null && "not" in way ? way.not : said, outcome };
}

/** Runs what the tap asks for, and gives what came of it. */
async function outcomeOf(approval: Approval, letter: "o" | "n", says: (text: string) => void): Promise<Came> {
  const { worktree } = approval;
  const because = (did: "approved" | "not approved", text: string): Came => {
    const said = cutTo(text, LONGEST_OUTCOME);
    return { said, outcome: { did, why: said } };
  };
  if (!isWaiting(approval)) return lapsed(approval, letter === "o" ? LATE : LAPSED);
  if (letter === "n") return { said: "Refused.", outcome: { did: "refused by you" } };
  const way = await wayTo(approval);
  if (!isWaiting(approval)) return lapsed(approval, LATE); // Reading the card takes a moment.
  if ("not" in way) return because("not approved", way.not);
  mark(approval.id, { confirmed: true });
  const { ok, said } = await runIn(worktree, way.command);
  says(`${ok ? "Ran" : "Couldn't run"} ${way.shown.split(" ").slice(0, 2).join(" ")} in ${worktree}.`);
  if (ok) return APPROVED;
  // It saves the answer before it goes on with the card, and may fail at that, as when the card can't be broken down.
  return isApproved(approval) ? because("approved", `Approved, but ${way.shown} failed: ${said}`) : because("not approved", `Not approved: ${way.shown} failed: ${said}`);
}

/** Keeps `more` with each message of the request with that id. */
function mark(id: string, more: Pick<Sent, "confirmed" | "ended">): void {
  const all = readSent();
  saveSent({ ...all, sent: all.sent.map((kept) => (kept.approval === id ? { ...kept, ...more } : kept)) });
}

/** Notes what came of the request, with its messages and in the record, and forgets it. */
function end(approval: Approval, said: string, outcome: Outcome, says: (text: string) => void): void {
  mark(approval.id, { ended: said });
  noteOutcome(approval, outcome, says);
  removeApproval(approval.id);
}
