// The commands that work on cards, routines and automations: hive run, answer, resume,
// take, stop, follow, carry-on, do, watch, watching and log. Each reads what it is
// given, has src/card/, src/routine/ or src/watch/ do the work, and prints what they
// give back.

import path from "node:path";
import { styleText } from "node:util";
import { automationsOf, cardOfAutomation, startAutomation } from "../card/automation.ts";
import type { WithAutomations } from "../card/automation.ts";
import { headOf, readCard, readLabelled, settleQuestion } from "../card/card.ts";
import type { Card } from "../card/card.ts";
import { copy } from "../card/copy.ts";
import { isInChat, startApart, takeHanded } from "../card/detach.ts";
import type { Apart } from "../card/detach.ts";
import { followCard } from "../card/follow.ts";
import { STUCK, TO_ANSWER, afterwards, goOn, repliesTo, runSteps, runsOn, trialEnded } from "../card/go-on.ts";
import type { Tell } from "../card/go-on.ts";
import { stopCard } from "../card/hold.ts";
import { begin } from "../card/issue-start.ts";
import { logSummary } from "../card/log-summary.ts";
import { missedRuns } from "../card/missed.ts";
import { QUESTION, position } from "../card/position.ts";
import { ChangedRun, carriedIn, holdOf, isLocked, isTrialByRecord, readRun, saveEnding, saveRun } from "../card/run-file.ts";
import { factoryFor, moveRun } from "../card/run-factory.ts";
import type { Handoff, Run } from "../card/run-types.ts";
import { answerGate, resumeRun } from "../card/run.ts";
import { holdRun, importsIn } from "../card/start.ts";
import { askedBy, dropAskedBy } from "../card/stop-way.ts";
import { hearInterrupt, trialOver } from "../card/stop.ts";
import { takeStep } from "../card/take.ts";
import { HiveError } from "../error.ts";
import { startAgain } from "../git/code.ts";
import { checkoutOf } from "../git/git.ts";
import { worktreesOf, wrongWith } from "../git/worktree.ts";
import { inOneLine, plain } from "../plain.ts";
import { runToReport } from "../routine/report-card.ts";
import { readOwnRoutine } from "../routine/routine.ts";
import { findRoutines, ownRoutines, routinesOfFactory, withFactory } from "../routine/source.ts";
import type { Found, OfFactory } from "../routine/source.ts";
import { readRepo } from "../repo/commands.ts";
import { readForCards } from "../factory/expand.ts";
import type { Routine } from "../factory/factory.ts";
import { factoryOf, repoInSpace, reposToWatch, severalOrClosed, spaceAt, spaceLabel, spaceOf, whoseFactory, whyNotFor } from "../space/space.ts";
import type { PickedFor, SpaceOfRepos } from "../space/space.ts";
import { TRACKERS } from "../trackers/index.ts";
import { leftOpen } from "../watch/close.ts";
import { lockWatch, watchOf } from "../watch/file.ts";
import { watchSpace } from "../watch/space-watch.ts";
import type { Status } from "../watch/types.ts";
import { keepWatch, newWatch } from "../watch/watch.ts";
import { HIVE, cardCheckout, checkout, commands, complain, fail, goToPicked, pickedRepo, say, setTellWatch, severalHere, tellWatch } from "./out.ts";

/** How what runs a card's steps prints. */
const tell: Tell = { say, complain, fail, commands, doing: showDoing, handoff: (handoff, isTrial) => printHandoff(handoff, "", isTrial), apart: tellApart, hive: HIVE };

/** Does `work` on a card or a routine here, or in a chat, has a hive do it that goes on when the chat is closed. That one is run in the repo that `repo` gives, or with `named`, when --repo named the repo, in the folder that this one is run in. There it picks the repo by the same rules, and goes there itself. */
export async function outliving(work: () => Promise<void>, repo: () => string | Promise<string> = checkout, named = false): Promise<void> {
  if (!isInChat()) return work();
  const folder = await repo(); // Or it fails here, and says so.
  process.exitCode = tellApart(await startApart(folder, process.argv.slice(2), named ? process.cwd() : folder));
}

/** Prints what a hive that was started apart has said, and gives back the exit code for this one. */
function tellApart(apart: Apart): number {
  if ("kept" in apart) {
    say(`${apart.said}\n${runsOn(apart.kept)}`);
    return 0;
  }
  (apart.code === 0 ? process.stdout : process.stderr).write(apart.said);
  return apart.code;
}

/** Starts the card in the repo that hive is run in, or from its space's folder, in the one called `name` or that the label of the card's issue names, through the factory that the space names. */
export async function run(text: string, name?: string): Promise<void> {
  dropAskedBy();
  let card: Card | null = null; // Kept once it is read for its label, so that its issue is read only once.
  const repo = () =>
    pickedRepo("card", name, async () => {
      card = await readLabelled(text);
      return card && { name: headOf(card.card).id ?? text.trim(), labels: card.labels };
    });
  await outliving(async () => {
    const from = await repo();
    if (name !== undefined || card !== null) goToPicked(from); // A card that was read here was picked by its label.
    await start(factoryOf(from), text, from, undefined, card);
  }, repo, name !== undefined);
}

/** Starts the card in the repo that `from` is of, through the factory in `folder`. `own` is that factory's own folder when `folder` is what it was expanded into, as the hive that starts a sub-issue says. `card` is what `text` leads to, when that was read already. `imports` is what that hive says of the SHAs that the factory's import files named. */
export async function start(folder: string, text: string, from?: string, own?: string, card: Card | null = null, imports?: string): Promise<void> {
  const pins = imports === undefined ? undefined : importsIn(imports);
  const { repos } = readForCards(folder).factory; // As startCard does, but before the card is read, and so are spaceOf and whyNotFor below, so that what is said is the same whatever its tracker says.
  from ??= checkout();
  spaceOf(from);
  const why = whyNotFor(own ?? folder, repos, from);
  if (why !== null) throw new HiveError(why);
  await begin(from, folder, card ?? (await readCard(text)), (run) => goOn(moveRun(run), run, tell), say, own, pins);
}

export async function answer(text: string): Promise<void> {
  await alone(cardCheckout(), async () => {
    const run = keptRun();
    if (askedBy() === "app") refuseGate(run);
    const factory = moveRun(run);
    answerGate(factory, run, text);
    const lines = await settleQuestion(run);
    saveRun(run);
    for (const line of lines) say(line);
    takeUp(run);
    await goOn(factory, run, tell);
  });
}

/** Throws a HiveError when the card waits at a gate, which no AI app answers. hive remote looks before it has hive answer run, but the card may come to a gate just after that. It is asked before moveRun, which may save the run, so that the card stays as it was. */
function refuseGate(run: Run): void {
  const { gate } = position(factoryFor(run), run);
  if (gate !== undefined && gate !== QUESTION) throw new HiveError("This card waits at a gate, and an AI app can't approve one.");
}

export async function resume(): Promise<void> {
  await alone(cardCheckout(), async () => {
    const run = keptRun();
    const factory = moveRun(run);
    if (position(factory, run).gate !== undefined) say(run.handoffs.at(-1)!.text);
    else resumeRun(run);
    takeUp(run);
    await goOn(factory, run, tell);
  });
}

/** Makes the card the human's to go on with: it is stopped no more, and no watch tells of the steps that run from here as its own. Its agents aren't told who asked for that. */
function takeUp({ folder }: Run): void {
  dropAskedBy();
  holdOf(folder).lift();
  carriedIn(folder).drop();
}

/** Opens the session of the step that the card here is stuck at, for the human to go on with in this terminal. A chat has none. */
export async function take(): Promise<void> {
  const folder = cardCheckout();
  if (isInChat()) throw new HiveError(`hive take opens Claude Code in a terminal, and this is a chat. Run it in a terminal:\n${commands(folder, "take")}`);
  await alone(folder, async () => {
    const run = runHere();
    const factory = moveRun(run, (move) => move()); // Not saved here, so that a card that can't be taken over stays as it was. takeStep saves it once the session is there.
    await takeStep(factory, run, tell);
  });
}

/** Runs a card's steps for the watch that started this hive, and says to it why they ended. The watch sees to all the rest, such as a breakdown. */
export async function carryOn(): Promise<void> {
  const folder = checkout();
  const free = await takeHanded(folder);
  setTellWatch((why) => saveEnding(folder, why));
  try {
    const run = readRun(folder)!;
    await runSteps(moveRun(run), run, tell);
    tellWatch("");
  } catch (error) {
    tellWatch(wrongWith(error));
    throw error;
  } finally {
    setTellWatch(() => {}); // Once the run is free, another hive may have it.
    free();
  }
}

export async function stop(): Promise<void> {
  const folder = cardCheckout();
  if (runGoingHere(folder)?.trial?.ended !== undefined) throw trialOver();
  const { atEnd, asks, onlyResumes, ended, changed, mayMerge, isGone } = await stopCard(folder, askedBy());
  if (isGone) say("The whole benchmark that this trial is of was stopped with it. Its hive bench removes the trials' repos, and says so when it can't.");
  else if (atEnd) say(`The card is held. No hive watch sends it back to a step or has GitHub merge it until you go on with it:\n${commands(folder, "resume")}`);
  else if (changed !== null) say(`The card has stopped. ${changed}`);
  else if (ended !== null) say(trialEnded(ended)); // It did so after the look above.
  else if (asks) say(`The card has stopped, and waits for your answer. ${TO_ANSWER}:\n${commands(folder, "resume", ...repliesTo(readRun(folder)!))}`);
  else if (onlyResumes) say(`The card has stopped. To go on with it:\n${commands(folder, "resume")}`);
  else say(`The card has stopped. No hive watch runs it again until you go on with it, as it was or with what to do differently:\n${commands(folder, ...STUCK)}`);
  if (mayMerge !== null) fail(`GitHub may still merge its pull request by itself, since ${mayMerge}\nOnce that is put right, run this again:\n${commands(folder, "stop")}`);
}

/** Prints what the hive that runs the card here prints, until none runs it, and then how the card stands. */
export async function follow(): Promise<void> {
  const folder = cardCheckout();
  if (isTrialByRecord(folder)) throw new HiveError("This is a benchmark's trial, and hive keeps nothing of what its steps are doing.");
  runGoingHere(folder);
  const { repo } = worktreesOf(folder);
  process.chdir(repo); // The card's worktree may go meanwhile.
  say(await followCard(folder, repo, say));
}

/** What the repo is picked for whose factory's automations hive do lists, or starts one of. */
const AUTOMATIONS: PickedFor = { called: "the list of automations", naming: "hive do --repo <name> <automation>" };

/** Does the routine called `name` on the repo that hive is run in, or on the one called `repo` from its space's folder, or starts the automation of that name of the factory that the repo's cards go through. The routine is that factory's own, or else one that hive has for every repo. With no `name`, lists both. */
export async function doNamed(name?: string, repo?: string): Promise<void> {
  const here = await automationsHere(repo, name === undefined ? AUTOMATIONS : { called: "this routine or automation", naming: `hive do --repo <name> ${name}` });
  const ofFactory = routinesIn(here);
  if (name === undefined) return say(listWith(here, ofFactory));
  const named = (folder: string) => path.basename(folder) === name;
  // First those of the factory and then the checkout's own, since neither needs hive's commit to be fetched.
  let folder = ofFactory?.routines.map(({ folder }) => folder).find(named);
  // Also for the name of one of hive's own or of an automation, since the factory may have a routine of that name.
  if (folder === undefined && ofFactory !== null && ofFactory.problem !== null) return fail(`hive can't tell whether the repo's factory has a routine called ${name}:\n${ofFactory.problem}`);
  folder ??= ownRoutines().find(named);
  if (folder === undefined) {
    const found = findRoutines();
    folder = found.folders.find(named);
    if (folder === undefined) return startNamed(name, found, here, ofFactory, repo);
  }
  const routine = folder;
  const picked = () => pickedRepo("routine", repo);
  await picked(); // Or it fails here, and says so, since hive may not know which repo is meant.
  if (here !== null && "automations" in here && here.automations.some((one) => one.name === name)) return fail(`${name} is both a routine and an automation of the factory ${here.name}. Rename one of them.`);
  await outliving(async () => {
    const from = await picked();
    if (repo !== undefined) goToPicked(from);
    if (await runToReport(routine, name, from, tell)) process.exitCode = 130;
  }, picked, repo !== undefined);
}

/** The routines of the factory that the repo's cards go through, by what automationsHere gave, or null when that factory can't be told. An import of it that isn't fetched yet is fetched. */
const routinesIn = (here: WithAutomations | Untold | null) => (here === null || "why" in here ? null : routinesOfFactory(here.folder));

/** Starts the card of the automation called `name`, which neither a routine of the factory nor one of `found` is called, as hive run starts a card of its text. `here` is what automationsHere gave for `repo`, and `ofFactory` what routinesIn gave for that. When there is none, or hive can't tell, it says so, and lists what there is. While some routines can't be found, one of them may be called that, so it then says only why they can't, and why it can't tell of the factory's routines and automations either, if that is for another cause. */
async function startNamed(name: string, found: Found, here: WithAutomations | Untold | null, ofFactory: OfFactory | null, repo?: string): Promise<void> {
  const isNone = here === null || "why" in here || cardOfAutomation(here, name) === null;
  if (isNone && found.problem !== null) {
    const causes = found.problem.split("\n- ").slice(1).map((one) => one.slice(one.indexOf(": ") + 2)); // Without the file that each is of.
    const other = here !== null && "why" in here && !causes.every((cause) => here.why.includes(cause)) ? here.why : null; // The factory often imports the same commit.
    return fail([found.problem, ...(other === null ? [] : [`Nor can hive tell whether the repo's factory has a routine or automation ${name}:\n${other}`])].join("\n\n"));
  }
  if (here !== null && "why" in here) {
    const untold = here.unnamed ? `hive can't tell whether there is a routine or automation ${name}:` : `There is no routine ${name}, and hive can't tell whether an automation is called that:`;
    fail(`${untold}\n${here.why}\n`);
    return complain(listRoutines(found));
  }
  if (isNone) {
    fail(`There is no routine or automation ${name}.`);
    return complain(listWith(here, ofFactory, found));
  }
  const picked = () => pickedRepo(AUTOMATIONS, repo);
  await outliving(async () => {
    const from = await picked();
    if (repo !== undefined) goToPicked(from);
    await startAutomation(from, name, (run) => goOn(moveRun(run), run, tell), say);
  }, picked, repo !== undefined);
}

/** The automations of the factory that the cards of the repo that `checkout` is of go through, or why they can't be told. A routine needs neither a space nor a factory, so nothing of these keeps hive do from going on. */
function automationsIn(checkout: string): WithAutomations | Untold {
  try {
    return automationsOf(checkout);
  } catch (error) {
    return { why: wrongWith(error), unnamed: false };
  }
}

/** Why hive can't tell which automations and which routines of its own the factory has, and whether that is only since the space has several repos and none was named. */
interface Untold {
  why: string;
  unnamed: boolean;
}

/** What automationsIn gives for the repo that hive is run in, or for the one called `repo`, or null in a folder that is in no checkout and is no space's. It throws when no repo here is called `repo`. `what` is what the repo is picked for, as why it can't be told which one says it. */
async function automationsHere(repo: string | undefined, what: PickedFor): Promise<WithAutomations | Untold | null> {
  if (repo !== undefined) return automationsIn(await pickedRepo(what, repo));
  let unnamed = false;
  try {
    if (checkoutOf(process.cwd()) === null && spaceAt(process.cwd()) === null) return null;
    unnamed = severalHere() !== null;
    return automationsIn(await pickedRepo(what));
  } catch (error) {
    return { why: wrongWith(error), unnamed };
  }
}

/** The list of the routines `found` and those of the factory in `here`, which are `ofFactory`, with why some of these can't be read below it, and then the automations there that are on, or why hive can't tell of the factory's. */
function listWith(here: WithAutomations | Untold | null, ofFactory: OfFactory | null, found = findRoutines()): string {
  const listed = [listRoutines(withFactory(found, ofFactory)), ofFactory?.problem ?? null].filter((part) => part !== null).join("\n\n");
  if (here === null) return listed;
  if ("why" in here) return `${listed}\n\n${here.why}`;
  const on = here.automations.filter(({ isOn }) => isOn).map(({ name, displayName }) => ({ name: inOneLine(name), displayName: inOneLine(displayName) }));
  if (on.length === 0) return listed;
  const width = Math.max(...on.map(({ name }) => name.length));
  return [`${listed}\n`, `The automations of the factory ${here.name}, each started with ${HIVE} do <automation>:`, ...on.map(({ name, displayName }) => `  ${name.padEnd(width)}   ${displayName}`.trimEnd())].join("\n");
}

/** Prints what an agent does, dimmed, and in the copy for hive follow, where nothing is. Not with say, which would take out this colour too. */
function showDoing(text: string): void {
  const line = `  ${plain(text)}`;
  console.log(styleText("dim", line));
  copy(line);
}

/** The routines in `folders`, each with what it does, and below them why each that can't be used can't, such as one whose import can't be fetched, so that it doesn't keep the others from being listed. Last comes `problem`, once, which is why those that routines/source.yaml names can't be used. */
export function listRoutines({ folders, problem }: Pick<Found, "folders" | "problem">): string {
  const all: Pick<Routine, "name" | "description">[] = [];
  const unusable: string[] = [];
  for (const folder of folders) {
    try {
      const { name, description } = readOwnRoutine(folder);
      all.push({ name: inOneLine(name), description: inOneLine(description) }); // They can be from a shared repo.
    } catch (error) {
      unusable.push(wrongWith(error));
    }
  }
  const width = Math.max(...all.map(({ name }) => name.length));
  const listed = [`The routines, each run with ${HIVE} do <routine>:`, ...all.map(({ name, description }) => `  ${name.padEnd(width)}   ${description}`.trimEnd())].join("\n");
  return [listed, ...unusable, ...(problem === null ? [] : [problem])].join("\n\n");
}

/** What hive log says: a summary of the log of the steps that cards ran in the repo that hive is run in, or with `repo`, in the one that --repo named. In the folder of a space with several repos, with no `repo`, that of each of them, under its name. There, a repo that can't be opened has the reason in place of its summary, and hive exits with 1. */
export async function log(repo?: string): Promise<string> {
  if (repo !== undefined) return logSummary(await pickedRepo("card", repo)); // "card" only words the refusal for no name, and there is one here.
  const several = checkoutOf(process.cwd()) === null ? severalOrClosed(process.cwd()) : null; // Not severalHere, which leaves out a repo that can't be opened.
  if (several === null) return logSummary(checkout()); // One repo that is linked twice is refused there.
  if (several.repos.some(({ closed }) => closed !== null)) process.exitCode = 1;
  return several.repos.map(({ name, main, closed }) => `${name}:\n${closed === null ? logSummary(main) : `hive can't open this repo: ${closed}`}`).join("\n\n");
}

/** What hive log --missed says of the log of the repo that hive is run in, or only of the days from `first` on, or to `last`, when they are given. */
export function missed(first?: string, last?: string): string {
  return missedRuns(checkout(), first, last);
}

/** Says how the watch stands of the repo of the checkout this is in, or, in the folder of a space with several repos, of each of them, as a paragraph each. There, a repo for which that fails has the reason as its paragraph, and hive exits with 1. */
export function watching(): string {
  const several = checkoutOf(process.cwd()) === null ? severalOrClosed(process.cwd()) : null; // Not severalHere, which leaves out a repo that can't be opened.
  if (several === null) return watchingOf(checkout()); // One repo that is linked twice is refused there.
  if (several.repos.some(({ closed }) => closed !== null)) process.exitCode = 1;
  const paragraphs = several.repos.map(({ name, main, closed }) => {
    if (closed !== null) return `hive can't open the repo ${name}: ${closed}`;
    try {
      return watchingOf(main);
    } catch (error) {
      process.exitCode = 1;
      return wrongWith(error);
    }
  });
  return paragraphs.join("\n\n");
}

/** Says whether a watch runs for the repo that `checkout` is of, and whether it starts the issues in Todo of a team and through whose factory, as the watch decides that. It reads hive.yaml, and then the repo's space, only when one runs. */
function watchingOf(checkout: string): string {
  const { repo } = worktreesOf(checkout);
  if (watchOf(repo) === null) return `No hive watch runs for ${repo}, so nothing starts an issue in Todo. Start a card with hive run.`;
  const { issues } = readRepo(repo);
  const tracker = issues === null ? undefined : TRACKERS.find((one) => one.todo !== undefined && one.isPlace(issues));
  if (issues === null || tracker === undefined) return `A hive watch runs for ${repo}, but starts no issue by its status, since its hive.yaml names no Linear team in issues. Start a card with hive run.`;
  let factory: string;
  let labels: string;
  try {
    factory = factoryOf(repo);
    const { label } = repoInSpace(repo);
    labels = label === null ? `label ${spaceLabel(repo)}` : `labels ${spaceLabel(repo)} and ${label}`;
  } catch (error) {
    return `A hive watch runs for ${repo}, but starts none of the issues in Todo of the Linear team ${issues}:\n${wrongWith(error)}`; // hive run would be refused for the same reason, so this doesn't send anyone there.
  }
  return `A hive watch runs for ${repo}, and starts each issue in Todo of the Linear team ${issues} that has the ${labels} and that nothing blocks, while claude can be started, through ${whoseFactory(factory)}.`;
}

/** Watches the repo of the checkout this is in, or in the folder of a space with several repos, each of them. */
export async function watch(): Promise<void> {
  // The watch passes Ctrl-C on to the hives that it started, whose sessions take a few seconds to end. A second Ctrl-C doesn't wait for them. It is heard from here on, since a watch before this one may have left some running.
  const stop = new AbortController();
  process.once("SIGINT", () => stop.abort());
  let several: SpaceOfRepos | null;
  try {
    several = checkoutOf(process.cwd()) === null ? reposToWatch(process.cwd()) : null; // Not severalHere, which leaves out a repo that can't be opened.
  } catch (error) {
    await hearInterrupt(); // A Ctrl-C reaches the git that looks at each repo too, and may be all that went wrong.
    if (stop.signal.aborted) process.exit(130);
    throw error;
  }
  if (several !== null) process.exit(await watchSpace(several, { say, complain })); // It hears each Ctrl-C itself, also one that came just now, since nothing is waited for in between.
  /** What `ask` gives. A Ctrl-C reaches its git and its ps too, so when one has come, that may be all that went wrong, and it is asked again. */
  const evenIfStopped = async <T>(ask: () => T): Promise<T> => {
    try {
      return ask();
    } catch (error) {
      await hearInterrupt();
      if (!stop.signal.aborted) throw error;
      return ask();
    }
  };
  const own = await evenIfStopped(() => newWatch(checkout(), {
    handoff: (card, handoff) => printHandoff(handoff, `${card}: `),
    merged: (card, { url }, closing) => {
      const closed = closing?.closed === "now" ? `, and ${closing.name} is closed` : "";
      say(`\n${card} has merged, so its worktree and branch are gone${closed}: ${url}`);
      if (closing?.closed === null) say(leftOpen(closing));
    },
    chained: (text) => say(`\n${text}`),
    sliced: (run, stands, kept, yours) => say(`\n${path.basename(run.folder)} was broken down.\n\n${stands}\n\n${afterwards(run, own.repo, kept, yours ? "what is yours" : null, HIVE)}`),
    parent: (text) => say(`\n${text}`),
    updated: (branch) => say(`\n${own.repo} has the latest ${branch}.`),
    outOfDate: () => say("\nhive itself has changed, so the watch starts again."),
  }));
  const free = await evenIfStopped(() => lockWatch(own.repo));
  if (free === null) throw new HiveError(`A hive watch is running already for ${own.repo}, and one sees to every card. To run it here instead, stop that one first.`);
  process.chdir(own.repo); // The folder it was started in may be a card's, which goes once the card has merged.
  say(`Watching every card of ${own.repo}, once a minute. Stop it with Ctrl-C: the next one goes on from there.`);
  let before = "";
  let again: boolean;
  try {
    again = await keepWatch(own, (cards) => {
      const now = list(cards);
      if (now !== before) say(`\n${new Date().toTimeString().slice(0, 5)}\n${now}`);
      before = now;
    }, stop.signal);
  } finally {
    free(); // Also before it starts again, since the new code would take the lock for that of another watch.
  }
  if (again) await startAgain(stop.signal);
  process.exit(130);
}

/** How the cards stand, with those that wait for the human first. */
function list(cards: Status[]): string {
  const part = (title: string, needsYou: boolean) => {
    const lines = cards
      .filter((card) => card.needsYou === needsYou)
      .map(({ card, folder, text, resume, answer, clear = [] }) => `- ${card}: ${text}${resume ? `\n${commands(folder, ...(answer ? STUCK : ["resume"]))}` : ""}${clear.map((line) => `\n  ${line}`).join("")}`);
    return lines.length === 0 ? [] : [`${title}:\n${lines.join("\n")}`];
  };
  return [...part("Needs you", true), ...part("In hand", false)].join("\n") || "There are no cards.";
}

/** Does `work` on the run in `folder` with no other hive, such as the watch, at it too. */
async function alone(folder: string, work: () => Promise<void>): Promise<void> {
  const free = holdRun(folder);
  try {
    await work();
  } finally {
    free();
  }
}

function runHere(): Run {
  return someRun(readRun(cardCheckout()));
}

/** Gives back `run`, as readRun read it in this checkout. Throws a HiveError that says where to go when there is none. */
function someRun(run: Run | null): Run {
  if (run === null) throw new HiveError(`This checkout has no run. Go to the card's own worktree first, or start a card with: ${HIVE} run <card>`);
  return run;
}

/** The run in this checkout, which is `folder`, or null when something other than hive changed it, or it can't be read while a hive or an agent has it. What runs such a card goes on all the same, so it can still be stopped and followed. Throws a HiveError when there is none. */
function runGoingHere(folder: string): Run | null {
  let run: Run | null;
  try {
    run = readRun(folder);
  } catch (error) {
    if (error instanceof ChangedRun || (error instanceof HiveError && isLocked(folder))) return null;
    throw error;
  }
  return someRun(run);
}

/** The run in this checkout, once it can go on. */
function keptRun(): Run {
  const run = runHere();
  readRepo(run.folder); // No step could start when GitHub can't be asked, or with what hive can't take. This says so before an answer is kept.
  return run;
}

/** Prints a step's hand-off, with `card` before the step's name, and how the step ended. A step of a benchmark's trial that asks needs no one, since hive answers it or ends the trial. */
function printHandoff({ step, text, next, needsHuman, skipped, session }: Handoff, card = "", isTrial = false): void {
  say(`\n## ${card}${step}\n\n${text}\n`);
  // A step that an older hive skipped has no session to look at.
  say(`${step} ${needsHuman ? (isTrial ? "asks something" : "needs you") : next === null ? "failed" : "is done"}.${skipped ? "" : ` To see how it went: claude --resume ${session}`}`);
}
