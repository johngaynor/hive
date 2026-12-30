// The approvals and the starts of cards that an AI app asks for through hive remote, as
// the notifier sees to them: it sends each to the paired chat with Confirm and Refuse
// under it, does it when Confirm is tapped, and ends each that nobody answered in time.
// It approves a card as Approve under any other message does, and starts one with hive
// run. hive remote only keeps the requests, and never talks to the chat.

import { existsSync } from "node:fs";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { cardsFrom } from "../card/breakdown.ts";
import { approves } from "../card/position.ts";
import { readRun } from "../card/run-file.ts";
import { BEING_STARTED } from "../card/start.ts";
import { runIn } from "../card/stop-way.ts";
import { HiveError } from "../error.ts";
import { inOneLine } from "../plain.ts";
import { noteOutcome } from "../remote/acts.ts";
import type { Outcome } from "../remote/acts.ts";
import { MINUTES, isWaiting, keptRequests, readRequest, removeRequest } from "../remote/approvals.ts";
import type { Approval, Request, Start } from "../remote/approvals.ts";
import { pairedChat } from "../runner/reach.ts";
import { repoInSpace } from "../space/space.ts";
import { buttonsOf, linksOf, standOf, wayOf } from "./cards.ts";
import type { Letter, Sent } from "./cards.ts";
import { AGAIN, LOOK, Refused, cutTo } from "./notifier.ts";
import type { Notifier } from "./notifier.ts";
import { editSent, keep, readSent, reserve, saveSent } from "./sent.ts";

/** The most characters of a message, as its `length` counts them, which leaves room under it for what came of it, of the card's title there, and of what came of an approval and of a start. The last leaves little of the message's own text, whose end is cut. */
const [LONGEST, LONGEST_TITLE, LONGEST_OUTCOME, LONGEST_START] = [4000, 200, 1000, 4000];

/** How a text starts that says that hive didn't do what was asked. */
const notDone = ({ tool }: Pick<Request, "tool">): string => (tool === "start_card" ? "Not started" : "Not approved");

const lapsedText = (request: Pick<Request, "tool">): string => `${notDone(request)}: nobody confirmed it within ${MINUTES} minutes.`;

/** What a tap on Confirm gets once the request has lapsed. It may have been in time, since Telegram doesn't say when it was, and keeps it while the notifier is off. */
const lateText = (request: Pick<Request, "tool">): string => `${notDone(request)}: the ${MINUTES} minutes were over before hive could see to your tap.`;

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
      for (const { id } of keptRequests()) {
        if (stop.aborted) return;
        await seeTo(service, token, id, says);
      }
      said = null;
    } catch (error) {
      if (stop.aborted) return;
      if (!(error instanceof HiveError)) throw error;
      if (error.message !== said) says(`${error.message}\nWhat apps ask you to approve or start is looked at again every ${AGAIN / 1000} seconds.`);
      said = error.message;
      pause = AGAIN;
    }
    await wait(pause, undefined, { signal: stop }).catch(() => {});
  }
}

/** Sends the request when it waits and has no message yet in the chat that is paired now, and ends it when it has lapsed. Throws a HiveError when that can't be done for now. */
async function seeTo(service: Notifier, token: string, id: string, says: (text: string) => void): Promise<void> {
  const request = readRequest(id); // Read again, since a tap may have ended it while another was sent.
  if (request === null || ending.has(id)) return;
  // A chat that isn't paired any more is told nothing. One that was paired since gets the request too.
  const chat = pairedChat();
  const all = readSent().sent.filter((one) => one.approval === id);
  const sent = all.find((one) => one.chat === chat);
  if (sent?.ended !== undefined) {
    removeRequest(id); // The notifier was killed right after it had noted what came of it.
    return editSent(service, token, sent, withOutcome(sent.text, sent.ended), [sent.links], { says });
  }
  if (isWaiting(request)) return chat !== null && sent === undefined && !unsendable.has(`${chat} ${id}`) ? send(service, token, chat, request, says) : undefined;
  await alone(id, async () => {
    const { said, outcome } = await cameOf(request, all.some(({ confirmed }) => confirmed === true), () => lapsed(request, lapsedText(request)));
    if (sent !== undefined) {
      // First, so that it is tried again until the message says so.
      await service.edit(token, sent.chat, sent.message, withOutcome(sent.text, said), [sent.links]).catch((error: unknown) => {
        if (!(error instanceof Refused)) throw error;
        says(error.message);
      });
    }
    end(request, said, outcome, says);
  });
}

/** Sends the request to the paired `chat`, and keeps the message. A notifier that is killed after Telegram took the message and before it is kept sends it a second time, and the buttons of the first then do nothing. */
async function send(service: Notifier, token: string, chat: string, request: Request, says: (text: string) => void): Promise<void> {
  const n = reserve();
  const isStart = request.tool === "start_card";
  const text = isStart ? startText(request) : approvalText(request);
  const links = linksOf(isStart ? { pull: null, issue: request.link } : request);
  try {
    const message = await service.send(token, chat, text, { buttons: [buttonsOf(n, ["o", "n"]), links] });
    keep({ n, chat, message, at: Date.now(), text, links, worktree: isStart ? null : request.worktree, keys: {}, approval: request.id, ...(isStart && { tool: request.tool }) });
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    unsendable.add(`${chat} ${request.id}`);
    says(`${error.message}\nThe ${isStart ? `start of ${request.issue}` : `approval of ${request.card}`} that an app asks for isn't sent.`);
  }
}

/** The title in one line, cut when it is long. */
function titleOf({ title }: Request): string {
  const line = inOneLine(title);
  return line.length <= LONGEST_TITLE ? line : `${cutTo(line, LONGEST_TITLE - 1)}…`;
}

/** What the message of an approval says: which card it is, and what the step before the gate handed on, cut when it is long. */
function approvalText(request: Approval): string {
  const { label, text } = request;
  const head = `An AI app asks to approve ${label}: ${titleOf(request)}\n\n`;
  if (head.length + text.length <= LONGEST) return head + text;
  const cut = ` … (cut, ${[...text].length.toLocaleString("en-US")} characters in all)`;
  return head + cutTo(text, LONGEST - head.length - cut.length) + cut;
}

/** What the message of a start says: which issue it is, and where its card would start. */
const startText = (request: Start): string => `An AI app asks to start ${request.issue} in ${request.space}: ${titleOf(request)}\n\nIt would start in the repo ${request.repo}.`;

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
  if (ended !== undefined) return tell(ended === lapsedText(sent) && letter === "o" ? lateText(sent) : ended);
  let request: Request | null; // Nothing waits from here to alone(), so the loop can't begin to end it in between.
  try {
    request = readRequest(id);
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    says(error.message);
    return tell(`${notDone(sent)}: hive can't read the request. What hive notifier prints says why.`);
  }
  if (request === null) return tell(`${notDone(sent)}: hive has no such request any more.`); // Someone removed its file, or spoiled it.
  const asked = request;
  await alone(id, async () => {
    const { said, outcome } = await cameOf(asked, confirmed === true, () => outcomeOf(asked, letter, confirmed === true, says));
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
const STARTED: Came = { said: "Started.", outcome: { did: "started" } };

/** What came of the request: that it was done, when a tap on Confirm did it right before the notifier was killed, or else what `otherwise` gives. A start that was `confirmed` and lapsed since with no card there wasn't left unconfirmed, and says so. */
async function cameOf(request: Request, confirmed: boolean, otherwise: () => Promise<Came>): Promise<Came> {
  if (!confirmed) return otherwise();
  if (request.tool === undefined) return isApproved(request) ? APPROVED : otherwise();
  const there = cardOf(request);
  if (typeof there === "string") return STARTED;
  if (isWaiting(request)) return otherwise();
  if (there === null) return notStarted(`the notifier stopped right after you confirmed it, and there is no card of ${request.issue}.`);
  return { said: `The notifier stopped right after you confirmed it, and hive can't tell whether there is a card of ${request.issue}.`, outcome: { did: "lapsed" } };
}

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

/** The name of the worktree of the card that the repo has of the issue by now, or null when it has none. It is undefined when hive can't tell, such as when the repo is gone or git can't open it, which movedTo or hive run then says. */
function cardOf({ main, issue }: Start): string | null | undefined {
  try {
    const [folder] = cardsFrom(main, issue);
    return folder === undefined ? null : path.basename(folder);
  } catch {
    return undefined;
  }
}

/** The command that approves the card at the request's gate, as the Approve of any other message has it, or why it isn't run, as the card stands now. */
async function wayTo({ worktree, key }: Approval): Promise<Exclude<ReturnType<typeof wayOf>, { not: string }> | { not: string }> {
  const way = wayOf({ worktree, keys: { asks: key } }, { letter: "a" }, await standOf(worktree));
  return "not" in way ? { not: cutTo(`Not approved: ${way.not.replace(/^Not sent: /, "")}`, LONGEST_OUTCOME) } : way;
}

/** What came of a request that has lapsed: `said`, unless it is an approval whose gate was answered another way meanwhile, as in Herdr, or hive can't tell. The message then says that, since the card may well have been approved. */
async function lapsed(request: Request, said: string): Promise<Came> {
  const outcome = { did: "lapsed" } as const;
  if (request.tool === "start_card") return { said, outcome };
  const answer = answerIn(request);
  if (answer === undefined) return { said: UNSURE, outcome };
  const way = answer === null ? null : await wayTo(request);
  return { said: way !== null && "not" in way ? way.not : said, outcome };
}

/** Runs what the tap asks for, and gives what came of it. `again` is whether a tap on Confirm had it run before, right before the notifier was killed. */
async function outcomeOf(request: Request, letter: "o" | "n", again: boolean, says: (text: string) => void): Promise<Came> {
  if (!isWaiting(request)) return lapsed(request, letter === "o" ? lateText(request) : lapsedText(request));
  if (letter === "n") return { said: "Refused.", outcome: { did: "refused by you" } };
  return request.tool === "start_card" ? start(request, again, says) : approve(request, says);
}

/** Approves the card at the request's gate, and gives what came of that. */
async function approve(approval: Approval, says: (text: string) => void): Promise<Came> {
  const { worktree } = approval;
  const because = (did: "approved" | "not approved", text: string): Came => {
    const said = cutTo(text, LONGEST_OUTCOME);
    return { said, outcome: { did, why: said } };
  };
  const way = await wayTo(approval);
  if (!isWaiting(approval)) return lapsed(approval, lateText(approval)); // Reading the card takes a moment.
  if ("not" in way) return because("not approved", way.not);
  mark(approval.id, { confirmed: true });
  const { ok, said } = await runIn(worktree, way.command);
  says(`${ok ? "Ran" : "Couldn't run"} ${way.shown.split(" ").slice(0, 2).join(" ")} in ${worktree}.`);
  if (ok) return APPROVED;
  // It saves the answer before it goes on with the card, and may fail at that, as when the card can't be broken down.
  return isApproved(approval) ? because("approved", `Approved, but ${way.shown} failed: ${said}`) : because("not approved", `Not approved: ${way.shown} failed: ${said}`);
}

/** Starts the card with hive run, which ends once the card is under way, and gives what came of that. It runs in the repo that the message named, so that an issue whose label names another one by now isn't started there. The hive run of a notifier that was killed may still go on when the tap comes `again`, and the card is then the one that you confirmed. */
async function start(request: Start, again: boolean, says: (text: string) => void): Promise<Came> {
  const { id, issue, repo, main } = request;
  const { HIVE } = await import("../card/overview.ts");
  const there = cardOf(request);
  if (typeof there === "string") return again ? STARTED : notStarted(`there is a card of ${issue} already: ${there}.`);
  const moved = movedTo(request);
  if (moved !== null) return notStarted(moved);
  mark(id, { confirmed: true });
  const ran = await runIn(main, [...HIVE, "run", "--repo", repo, issue]);
  says(`${ran.ok ? "Ran" : "Couldn't run"} hive run in ${main}.`);
  if (again && !ran.ok) {
    for (const end = Date.now() + 30_000; ran.said.includes(BEING_STARTED) && cardOf(request) === null && Date.now() < end; ) await wait(200);
    if (typeof cardOf(request) === "string" && !hasMade(ran.said)) return STARTED;
  }
  return cameOfRun(ran, typeof cardOf(request) === "string");
}

/** That the repo's folder is gone, where hive run couldn't be run at all, or that the repo is in another space by now than the one that the request's message named, or null when neither is so. When hive can't tell the space, as when the repo is in none, hive run says why. */
function movedTo({ main, repo, space }: Start): string | null {
  if (!existsSync(main)) return `hive can't find the folder of the repo ${repo} any more.`;
  try {
    const now = repoInSpace(main).space;
    return now === space ? null : `the repo ${repo} is in the space ${now} by now, and no longer in ${space}.`;
  } catch {
    return null;
  }
}

/** Whether hive run made the card before it failed, by what it `said`, since it then says first where the card runs. */
const hasMade = (said: string): boolean => /^The card runs in .+, on the branch /m.test(said);

/** What came of a start by how hive run ended, and whether the card `isThere` after that. Something else, such as a watch, may have started the card while hive run read the issue, so a card that is there after a failure is only this one's when hive run says that it made it. One that was ended for its time has said nothing yet. */
export function cameOfRun({ ok, said, isLate }: Awaited<ReturnType<typeof runIn>>, isThere: boolean): Came {
  if (ok) return STARTED;
  if (isLate && !isThere) return notStarted("hive run took longer than 2 minutes, so hive ended it. The card may still start.");
  if (!isLate && !hasMade(said)) return notStarted(said);
  const but = cutTo(`Started. ${isLate ? "But hive run didn't say within 2 minutes that the card goes on." : `But hive run failed: ${said}`}`, LONGEST_START);
  return { said: but, outcome: { did: "started", why: but } };
}

/** That the card wasn't started, and why. */
function notStarted(why: string): Came {
  const said = cutTo(`Not started: ${why}`, LONGEST_START);
  return { said, outcome: { did: "not started", why: said } };
}

/** Keeps `more` with each message of the request with that id. */
function mark(id: string, more: Pick<Sent, "confirmed" | "ended">): void {
  const all = readSent();
  saveSent({ ...all, sent: all.sent.map((kept) => (kept.approval === id ? { ...kept, ...more } : kept)) });
}

/** Notes what came of the request, with its messages and in the record, and forgets it. */
function end(request: Request, said: string, outcome: Outcome, says: (text: string) => void): void {
  mark(request.id, { ended: said });
  noteOutcome(request, outcome, says);
  removeRequest(request.id);
}
