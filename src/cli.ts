#!/usr/bin/env node
// The command line: reads the command, calls the engine and prints what it
// gives back. It decides nothing itself.

import { mkdirSync } from "node:fs";
import { isIPv6 } from "node:net";
import { homedir, hostname } from "node:os";
import path from "node:path";
import { inspect, parseArgs, styleText } from "node:util";
import { hasCard, howStand, madeSoFar, makeSlices, startFree } from "./card/breakdown.ts";
import { headOf, linked, putInIssue, readCard, settleQuestion, startHint } from "./card/card.ts";
import type { Card, NewIssue } from "./card/card.ts";
import { SessionError } from "./agent/claude.ts";
import { HIVE as THIS_HIVE, codeIn, startAgain, whenChanged } from "./git/code.ts";
import { readRepo } from "./spec/commands.ts";
import { changedAreas } from "./tests/changed.ts";
import { compute } from "./tests/compute.ts";
import { switchMachine } from "./tests/off.ts";
import { setTier } from "./tests/tiers.ts";
import { logSummary } from "./card/log-summary.ts";
import { DESIGN_KINDS, isSaved, ownDesignFiles, ownDesignFolder, recordSaved, savedDesign, spaceNamed, whenSaved } from "./spec/design.ts";
import { designsOf } from "./spec/designs-of.ts";
import type { DesignKind, NamedDesign, NamedDesigns } from "./spec/design.ts";
import { CARRY_ON, isInChat, keepOutput, routineUnderWay, startApart, takeHanded, underWay } from "./card/detach.ts";
import type { Apart, Kept } from "./card/detach.ts";
import { AlreadyRuns, dispatch, portIn } from "./tests/dispatcher.ts";
import { noteCard } from "./routine/ended.ts";
import { HiveError } from "./error.ts";
import { graphOf, mermaid, readFactory, readRoutine } from "./spec/factory.ts";
import type { Factory } from "./spec/factory.ts";
import { stopCard } from "./card/hold.ts";
import { FROM_LAUNCHD, installKind, installWatches, uninstallKind, uninstallWatches } from "./launchd.ts";
import type { Kind } from "./launchd.ts";
import { plain } from "./plain.ts";
import { notify, pair, sendTest, unpair } from "./notify/run.ts";
import { HOST, addressFile, addressIn, dispatcherOf, isName, notifierOf, tokenHere } from "./tests/reach.ts";
import { routines, runRoutine } from "./routine/routine.ts";
import type { ReportCard } from "./card/card.ts";
import { answerGate, resumeRun, runCard } from "./card/run.ts";
import { MOST_TIMES, isFinished, issuesShown, position, waitsFor } from "./card/position.ts";
import type { Stop } from "./card/run.ts";
import { checkoutOf } from "./git/git.ts";
import { carriedIn, holdOf, readRun, saveEnding, saveRun } from "./card/run-file.ts";
import type { CardStart, Handoff, Run } from "./card/run-types.ts";
import { RECIPES, composeFile, serviceAddresses, serviceLines, servicesDown } from "./spec/services.ts";
import { lockWatch, watchOf } from "./watch/watch-file.ts";
import { holdRun, isStartedElsewhere, startCard } from "./card/start.ts";
import { factoryOf, listSpaces, repoOfSpace, spaceDesigns, spaceLabel, spaceOf, spaceOfRepos, whoseFactory } from "./spec/space.ts";
import type { SpaceListing, SpaceOfRepos } from "./spec/space.ts";
import { changeRepo, newSpace, removeSpace, renameSpace, setDesign, setFactory } from "./spec/space-edit.ts";
import type { SpaceChange, SpaceRemoval } from "./spec/space-edit.ts";
import { hearInterrupt } from "./card/stop.ts";
import { keepWatch, newWatch } from "./watch/watch.ts";
import type { Status } from "./watch/watch-types.ts";
import { leftOpen } from "./watch/watch-close.ts";
import { runTests } from "./tests/tests.ts";
import { TRACKERS } from "./trackers/index.ts";
import type { IssueName } from "./trackers/tracker.ts";
import { keepAwake, sandboxNote, work } from "./tests/worker.ts";
import { dropWorktree, worktreesOf, wrongWith } from "./git/worktree.ts";

/** How to call this hive, for commands the person can copy. */
const HIVE = path.basename(process.argv[1]!) === "hive" ? "hive" : `node ${process.argv[1]}`;

const USAGE = `Usage:
  hive show <factory>         Check a factory and print its steps
  hive show <factory> --mermaid
                              Print its steps, ways in and edges as a Mermaid flowchart, for a README, a pull request or an issue
  hive factories [--json]     List each space in ~/.hive/spaces with the factory that it uses, its own factories and hive's,
                              and what is wrong with any that can't be used. With --json, for a program, with each usable factory's graph
  hive space new <name> --repo <main folder> [--factory <factory>] [--dry-run] [--json]
                              Make the space ~/.hive/spaces/<name> for the repo whose main folder that is, with a hive.yaml that names
                              the factory, hive:default when none is given. Each check is made first, and a refusal writes nothing.
                              With --dry-run, say what would be written and write nothing. With --json, for a program
  hive space factory <space> <factory> [--dry-run] [--json]
                              Set the factory that the space's hive.yaml names: a bare name, hive:<name> or space:<name>.
                              The file's comments and other keys stay as they were, and cards under way keep their factory.
                              Each check is made first, and a refusal writes nothing. --dry-run and --json as above
  hive space design <space> <system|prototypes> <link> [--dry-run] [--json]
  hive space design <space> <system|prototypes> --remove [--dry-run] [--json]
                              Set the link of that design under design in the space's hive.yaml, one https://claude.ai/ link with
                              artifact in its path, or with --remove take it out. The file's comments and other keys stay as they were,
                              and cards under way keep their copy. Each check is made first, and a refusal writes nothing. --dry-run and --json as above
  hive space repo <space> <main folder> [--dry-run] [--json]
  hive space repo <space> --remove [--dry-run] [--json]
                              Make that repo the space's one repo, in place of the links in its repos, or with --remove take them out.
                              Each check is made first, and a refusal changes nothing. A watch of either repo has to be started again
  hive space rename <space> <new name> [--label] [--dry-run] [--json]
                              Rename the space's folder, unless a card is under way through one of its own factories. Say how many
                              open issues still have the old label Space/<space>, and when a watch has to be started again.
                              With --label, rename that label in Linear to Space/<new name> first, and the folder only once it is
  hive space remove <space> [--dry-run] [--json]
                              Delete the space's folder, the links in its repos and its own factories, and never a repo that a link leads to.
                              It refuses while anything in its repos is no link, or a card under way goes through one of its own factories.
                              With --dry-run, say what would be removed and remove nothing. With --json, for a program
  hive run <card>             Run a card of the repo you are in, in a new worktree, through the factory that the repo's space names.
                              The card is its text, or the issue that holds it: a link, LAB-123 or "#12"
  hive run <factory> <card>   The same through the factory in this folder, whatever the space names, such as to try one out
  hive answer <text>          In a card's worktree, answer what its run asks you,
                              or tell a step that failed or stopped what to do differently
  hive resume                 In a card's worktree, pick up its run, such as at a step that failed
  hive stop                   In a card's worktree, stop its run, whichever terminal it is in, or only this card when hive watch runs it.
                              No watch runs it again until resume or answer goes on with it.
                              One that waits on its pull request is held too: no watch sends it back, and GitHub doesn't merge it by itself
  hive test [<area>...]       Run all the tests of the checkout you are in with just test, as a card's agents do.
                              They run through hive dispatcher while that runs, also on each machine with a hive worker.
                              Otherwise they run here, at once.
                              With areas, run only those, wherever that is, when just test takes them
  hive test --changed         Run only the areas of what changed against origin's default branch, committed or not, after saying which and why.
                              A file that it can't place by its path runs all the tests
  hive dispatcher             Take every hive test on this computer and run one at a time, until you stop it.
                              Each card has a queue, and each routine, and each checkout where you run hive test, and the queues take turns
  hive worker <address> [<name>]
                              On another computer, run what the dispatcher at that address has waiting too, one at a time, until you stop it.
                              The name is what ssh knows this computer by, when that isn't its hostname
  hive install worker <address> [<name>]
                              On a Mac, have that worker start now, at each login and again each time that it ends,
                              in place of the one that was installed before
  hive uninstall worker       Stop the worker that was installed, and have it start no more
  hive install dispatcher     On a Mac, have the dispatcher start now, at each login and again when it crashes or ends with an error.
                              One that runs already goes on, and once you stop it, it stays off until the next login
  hive uninstall dispatcher   Stop the dispatcher that was installed, and have it start no more
  hive machine off <name>     Have the dispatcher give that machine no new runs, by the name that Tests in Herdr shows, such as "this Mac".
                              Its worker stays up, and a run that it has goes on to its end. It stays so until hive machine on
  hive machine on <name>      Have the dispatcher give that machine runs again
  hive machine tier <name> <n>
                              Have the dispatcher give that machine a run only when no machine of a lower tier is free.
                              Every machine is in tier 1 until it is set, also one that isn't connected yet
  hive notifier               Read what is sent to hive's Telegram bot, until you stop it. One runs on a computer at most.
                              The bot's token is in HIVE_TELEGRAM_TOKEN, or else in the keychain item hive-telegram
  hive notifier pair          Print a code that pairs the chat that sends it to the bot first. Only one chat is paired
  hive notifier unpair        Forget the chat that is paired
  hive notifier test          Send the chat that is paired a test message, whether or not the notifier runs
  hive install notifier       On a Mac, have the notifier start now, at each login and again when it crashes or ends with an error.
                              One that runs already goes on, and once you stop it, it stays off until the next login
  hive uninstall notifier     Stop the notifier that was installed, and have it start no more
  hive do <routine>           Do a routine on the repo you are in, which ends in a report and changes nothing there.
                              It can make an issue too, in the team that the repo's hive.yaml names, and start its card,
                              or add to the open one it made before.
                              With no name, list the routines there are
  hive compute                Show the vCPU-hours that the tests used, by machine and by repo, and what they would cost to rent
  hive log                    Sum up the log of the repo you are in: for each step its runs, minutes and dollars, then how often
                              review sent a card back to build, a step asked you and a run of the tests failed, each with on how many cards
  hive watch                  Watch every card of the repo you are in, and its pull request, until you stop it
  hive watching               Say whether a watch runs for the repo you are in, and whether it starts the issues in Todo
                              of the Linear team that the repo's hive.yaml names
  hive design                 List the designs on claude.ai that the hive.yaml of the repo's space or the repo's own names, the space's
                              winning, each with the folder that a chat saves its files into, and when they were saved there.
                              In the folder of a space with several repos, list only those that the space's hive.yaml names
  hive design saved <system|prototypes>
                              Record that a chat has just saved that design's files, from the link that hive design lists.
                              Each card's worktree made from then on gets a copy of them
  hive design card <issue>    Make and print the folder that a chat saves the files of the design that the issue links itself into,
                              before its card starts, and list those saved there. Each step of the card gets a copy of them
  hive services               List the local services that the repo's hive.yaml names, each with its recipe, port and what it depends on,
                              then print the Compose file that hive would run for them in this checkout, where Docker picks each host port
  hive install watch <repo folder>...
                              On a Mac, have a watch of each of these repos start at each login, and only then
  hive uninstall watch [<repo folder>...]
                              Have the watches of these repos start at login no more, or with none named, all of them.
                              One that runs goes on`;

/** What carries on a run that is stuck at a step: as it was, or with what to do differently. */
const STUCK = ["resume", 'answer "<what to change>"'];

/** Says why this hive ends to the watch that started it for a card, if one did. */
let tellWatch: (why: string) => void = () => {};

process.on("uncaughtException", crash); // Such as one thrown in a callback, which the catch below doesn't get.

const [command, ...args] = process.argv.slice(2);
try {
  if (command !== "space" && args.some((arg) => arg.trim() === "")) fail(USAGE, 2); // hive space says itself what is wrong with an empty name.
  else if (command === "show" && args.length === 1) say(show(readFactory(args[0]!)));
  else if (command === "show" && args.length === 2 && args[1] === "--mermaid") say(mermaid(graphOf(readFactory(args[0]!))));
  else if (command === "factories" && args.length === 0) say(factoriesText(listSpaces()));
  else if (command === "factories" && args.length === 1 && args[0] === "--json") say(JSON.stringify({ spaces: listSpaces() }, null, 2));
  else if (command === "space" && args[0] === "new") spaceNew(args.slice(1));
  else if (command === "space" && args[0] === "factory") spaceFactory(args.slice(1));
  else if (command === "space" && args[0] === "design") spaceSetDesign(args.slice(1));
  else if (command === "space" && args[0] === "repo") spaceRepo(args.slice(1));
  else if (command === "space" && args[0] === "rename") await spaceRename(args.slice(1));
  else if (command === "space" && args[0] === "remove") spaceRemove(args.slice(1));
  else if (command === "run" && args.length === 1) await outliving(() => start(factoryOf(checkout()), args[0]!));
  else if (command === "run" && args.length === 2) await outliving(() => start(args[0]!, args[1]!));
  else if (command === "answer" && args.length > 0) await outliving(() => answer(args.join(" ")));
  else if (command === "resume" && args.length === 0) await outliving(resume);
  else if (command === "stop" && args.length === 0) await stop();
  else if (command === "test" && args.includes("--changed") && args.length > 1) fail("hive test --changed picks the areas itself, so it takes nothing else. Run hive test --changed, or hive test with the names of areas.", 2);
  else if (command === "test" && args[0] === "--changed") process.exitCode = await testChanged(checkout());
  else if (command === "test") process.exitCode = await runTests(checkout(), [...new Set(args)]);
  else if (command === "dispatcher" && args.length === 0) await dispatcher();
  else if (command === "worker" && (args.length === 1 || args.length === 2)) await worker(args[0]!, args[1]);
  else if (command === "install" && args[0] === "worker" && (args.length === 2 || args.length === 3)) await addWorker(args[1]!, args[2]);
  else if (command === "install" && args[0] === "dispatcher" && args.length === 1) await addDispatcher();
  else if (command === "install" && args[0] === "notifier" && args.length === 1) await addNotifier();
  else if (command === "uninstall" && (args[0] === "worker" || args[0] === "dispatcher" || args[0] === "notifier") && args.length === 1) await removeKind(args[0]);
  else if (command === "machine" && (args[0] === "off" || args[0] === "on") && args.length === 2) say(await switchMachine(args[1]!, args[0] === "off"));
  else if (command === "machine" && args[0] === "tier" && args.length === 3) say(await setTier(args[1]!, args[2]!));
  else if (command === "notifier" && args.length === 0) await runNotifier();
  else if (command === "notifier" && args.length === 1 && args[0] === "pair") say(paired(await pair()));
  else if (command === "notifier" && args.length === 1 && args[0] === "unpair") say(unpaired(await unpair()));
  else if (command === "notifier" && args.length === 1 && args[0] === "test") say(`The test message was sent to the chat ${await sendTest()}.`);
  else if (command === "install" && args[0] === "watch" && args.length > 1) addWatches(args.slice(1));
  else if (command === "uninstall" && args[0] === "watch") removeWatches(args.slice(1));
  else if (command === "do" && args.length <= 1) await doRoutine(args[0]);
  else if (command === "compute" && args.length === 0) say(compute());
  else if (command === "log" && args.length === 0) say(logSummary(checkout()));
  else if (command === "watch" && args.length === 0) await watch();
  else if (command === "watching" && args.length === 0) say(watching());
  else if (command === "design" && args.length === 0) say(design());
  else if (command === "design" && args[0] === "saved" && args.length === 2) say(designSaved(args[1]!));
  else if (command === "design" && args[0] === "card" && args.length === 2) say(designCard(args[1]!));
  else if (command === "services" && args.length === 0) say(services());
  else if (command === CARRY_ON && args.length === 0) await carryOn();
  else fail(USAGE, 2);
} catch (error) {
  if (!(error instanceof HiveError)) crash(error);
  fail(error.message);
}

/** Prints it on stdout. All that hive says goes through this or complain, since it may hold what others wrote, which must not act on the terminal. */
function say(text: string): void {
  console.log(plain(text));
}

/** Prints it on stderr, as say does on stdout. */
function complain(text: string): void {
  console.error(plain(text));
}

function fail(message: string, code = 1): void {
  complain(message);
  process.exitCode = code;
}

/** Ends hive at once on an error that it doesn't expect, as node would, but with what it prints made safe. */
function crash(error: unknown): never {
  complain(inspect(error));
  tellWatch(wrongWith(error));
  process.exit(1);
}

function show(factory: Factory): string {
  const lines = [`${factory.name}, for ${factory.repos.join(", ") || "any repo"}`, `Starts at ${factory.first}`];
  for (const { label, step } of factory.labelled) lines.push(`Starts at ${step}, for a card with the label ${label}`);
  for (const step of Object.values(factory.steps)) {
    const own = step.agent === factory.mainAgent ? "the main agent" : "a fresh session";
    lines.push("", `${step.name} (${step.agent}, ${own})`);
    if (step.model !== "") lines.push(`  runs on ${step.model}`);
    if (step.web) lines.push("  can search the web and read pages");
    if (!step.push) lines.push("  may not commit, push or open a pull request");
    if (step.services !== "none") lines.push(`  brings up services: ${typeof step.services === "string" ? step.services : step.services.join(", ")}`);
    if (step.keepServices) lines.push("  keeps its services up while its pull request is open");
    for (const gate of step.gates) lines.push(`  asks you: ${gate.prompt}${gate.when === undefined ? "" : ` When: ${gate.when}`}${gate.label === undefined ? "" : ` Only for a card with the label ${gate.label}`}`);
    for (const { step: name, when } of step.next) lines.push(`  then ${name}${when === undefined ? "" : `: ${when}`}`);
  }
  return lines.join("\n");
}

/** Each space, for a person: which factory it uses or why none, whether it has a CLAUDE.md that its cards' steps are given, then its own factories and hive's, with what is wrong with each that can't be used. */
function factoriesText(spaces: SpaceListing[]): string {
  if (spaces.length === 0) return `There are no spaces in ${path.join(homedir(), ".hive/spaces")}.`;
  const indent = (text: string, by: string) => text.split("\n").map((line) => `${by}${line}`).join("\n");
  return spaces
    .map(({ name, folder, claudeMd, uses, problem, factories }) => {
      const lines = [`${name}, in ${folder}`];
      if (uses !== undefined) lines.push(`  Uses ${uses.called}`);
      lines.push(claudeMd ? "  Has a CLAUDE.md, which each step of its cards is given" : "  Has no CLAUDE.md");
      if (problem !== undefined) lines.push(`  No card of it starts:`, indent(problem, "    "));
      for (const [whose, title] of [["space", "Its own factories:"], ["hive", "hive's factories:"]] as const) {
        const listed = factories.filter((factory) => factory.whose === whose);
        if (listed.length === 0) continue;
        lines.push(`  ${title}`);
        for (const factory of listed) {
          const hides = factory.hides ? `, which hides hive's factory ${factory.name}` : "";
          if (factory.problems === undefined) lines.push(`    ${factory.name}${hides}`);
          else lines.push(`    ${factory.name}${hides}, ${hides === "" ? "which" : "and"} can't be used:`, ...factory.problems.map((one) => indent(`- ${one}`, "      ")));
        }
      }
      return lines.join("\n");
    })
    .join("\n\n");
}

/** hive space new, with what follows `new`: makes the space, and says what it wrote, for a person or with --json for a program. A set of arguments that it can't take is the usage, with exit 2. */
function spaceNew(rest: string[]): void {
  let parsed;
  try {
    parsed = parseArgs({ args: rest, allowPositionals: true, strict: true, options: { repo: { type: "string" }, factory: { type: "string" }, "dry-run": { type: "boolean" }, json: { type: "boolean" } } });
  } catch {
    return fail(USAGE, 2);
  }
  const { positionals, values } = parsed;
  if (positionals.length !== 1 || values.repo === undefined) return fail(USAGE, 2);
  sayChange(values.json === true, () => newSpace({ name: positionals[0]!, repo: values.repo!, factory: values.factory, dryRun: values["dry-run"] === true }), ({ space, folder, written }) =>
    written ? `Made the space ${space} in ${folder}:` : `The space ${space} would be made in ${folder}, but --dry-run writes nothing:`,
  );
}

/** hive space repo, with what follows `repo`: puts the repo whose main folder it is given in the space in place of the links that it has, or with --remove takes them out, and says what it wrote, as spaceNew does. */
function spaceRepo(rest: string[]): void {
  let parsed;
  try {
    parsed = parseArgs({ args: rest, allowPositionals: true, strict: true, options: { remove: { type: "boolean" }, "dry-run": { type: "boolean" }, json: { type: "boolean" } } });
  } catch {
    return fail(USAGE, 2);
  }
  const { positionals, values } = parsed;
  const remove = values.remove === true;
  if (positionals.length !== (remove ? 1 : 2)) return fail(USAGE, 2);
  sayChange(values.json === true, () => changeRepo({ space: positionals[0]!, repo: remove ? null : positionals[1]!, dryRun: values["dry-run"] === true }), ({ space, folder, written }) => {
    if (remove) return written ? `Took the repo out of the space ${space} in ${folder}:` : `The repo of the space ${space} would be taken out in ${folder}, but --dry-run writes nothing:`;
    return written ? `Changed the repo of the space ${space} in ${folder}:` : `The repo of the space ${space} would be changed in ${folder}, but --dry-run writes nothing:`;
  });
}

/** hive space factory, with what follows `factory`: sets the factory that the space's hive.yaml names, and says what it wrote, for a person or with --json for a program. A set of arguments that it can't take is the usage, with exit 2. */
function spaceFactory(rest: string[]): void {
  let parsed;
  try {
    parsed = parseArgs({ args: rest, allowPositionals: true, strict: true, options: { "dry-run": { type: "boolean" }, json: { type: "boolean" } } });
  } catch {
    return fail(USAGE, 2);
  }
  const { positionals, values } = parsed;
  if (positionals.length !== 2) return fail(USAGE, 2);
  sayChange(values.json === true, () => setFactory({ space: positionals[0]!, factory: positionals[1]!, dryRun: values["dry-run"] === true }), ({ space, folder, written }) =>
    written ? `Set the factory of the space ${space} in ${folder}:` : `The factory of the space ${space} would be set in ${folder}, but --dry-run writes nothing:`,
  );
}

/** hive space design, with what follows `design`: sets the link of a design that the space's hive.yaml names, or with --remove takes it out, and says what it wrote, as spaceFactory does. A set of arguments that it can't take is the usage, with exit 2. */
function spaceSetDesign(rest: string[]): void {
  let parsed;
  try {
    parsed = parseArgs({ args: rest, allowPositionals: true, strict: true, options: { remove: { type: "boolean" }, "dry-run": { type: "boolean" }, json: { type: "boolean" } } });
  } catch {
    return fail(USAGE, 2);
  }
  const { positionals, values } = parsed;
  const remove = values.remove === true;
  if (positionals.length !== (remove ? 2 : 3)) return fail(USAGE, 2);
  const [name, kind] = [positionals[0]!, positionals[1]!];
  sayChange(values.json === true, () => setDesign({ space: name, kind, link: remove ? null : positionals[2]!, dryRun: values["dry-run"] === true }), ({ space, folder, written, hiveYaml }) => {
    if (remove && hiveYaml.removed.length === 0) return `Nothing to take out of the space ${space} in ${folder}:`;
    if (remove) return written ? `Took the ${kind} design out of the space ${space} in ${folder}:` : `The ${kind} design of the space ${space} would be taken out in ${folder}, but --dry-run writes nothing:`;
    return written ? `Set the ${kind} design of the space ${space} in ${folder}:` : `The ${kind} design of the space ${space} would be set in ${folder}, but --dry-run writes nothing:`;
  });
}

/** Says what `change` did, under the header that `header` gives it, or with `json` all of it for a program. A refusal with `json` is { refused } on stdout, with exit 1, and without it is thrown. */
function sayChange(json: boolean, change: () => SpaceChange, header: (change: SpaceChange) => string): void {
  let done: SpaceChange;
  try {
    done = change();
  } catch (error) {
    if (!json || !(error instanceof HiveError)) throw error;
    say(JSON.stringify({ refused: error.message }, null, 2));
    process.exitCode = 1;
    return;
  }
  say(json ? JSON.stringify(done, null, 2) : spaceChangeText(header(done), done));
}

/** hive space rename, with what follows `rename`: renames the space's folder, and says what it did and left as it was, for a person or with --json for a program. A set of arguments that it can't take is the usage, with exit 2. */
async function spaceRename(rest: string[]): Promise<void> {
  let parsed;
  try {
    parsed = parseArgs({ args: rest, allowPositionals: true, strict: true, options: { "dry-run": { type: "boolean" }, json: { type: "boolean" }, label: { type: "boolean" } } });
  } catch {
    return fail(USAGE, 2);
  }
  const { positionals, values } = parsed;
  if (positionals.length !== 2) return fail(USAGE, 2);
  // It asks Linear, so it is awaited here, and sayChange then says what it gave or why it refused, as for the others.
  let done: SpaceChange | HiveError;
  try {
    done = await renameSpace({ space: positionals[0]!, to: positionals[1]!, dryRun: values["dry-run"] === true, label: values.label === true });
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    done = error;
  }
  sayChange(
    values.json === true,
    () => {
      if (done instanceof HiveError) throw done;
      return done;
    },
    ({ space, written, renamed, label }) => {
      const [from, to] = [renamed!.from, renamed!.to];
      const header = written ? `Renamed the space ${space} to ${path.basename(to)}: ${from} → ${to}` : `The space ${space} would be renamed to ${path.basename(to)}: ${from} → ${to}, but --dry-run writes nothing`;
      if (label === undefined) return header;
      if (label === null) return `${header}\nLinear has no label Space/${space} in the repo's team, so there was none to rename.`;
      return `${header}\n${written ? `Renamed the label ${label.from} to ${label.to} in Linear.` : `The label ${label.from} would be renamed to ${label.to} in Linear, but --dry-run changes nothing there.`}`;
    },
  );
}

/** hive space remove, with what follows `remove`: removes the space, and says what it removed, for a person or with --json for a program. A set of arguments that it can't take is the usage, with exit 2. */
function spaceRemove(rest: string[]): void {
  let parsed;
  try {
    parsed = parseArgs({ args: rest, allowPositionals: true, strict: true, options: { "dry-run": { type: "boolean" }, json: { type: "boolean" } } });
  } catch {
    return fail(USAGE, 2);
  }
  const { positionals, values } = parsed;
  if (positionals.length !== 1) return fail(USAGE, 2);
  const json = values.json === true;
  let removal: SpaceRemoval;
  try {
    removal = removeSpace({ name: positionals[0]!, dryRun: values["dry-run"] === true });
  } catch (error) {
    if (!json || !(error instanceof HiveError)) throw error;
    say(JSON.stringify({ refused: error.message }, null, 2));
    process.exitCode = 1;
    return;
  }
  say(json ? JSON.stringify(removal, null, 2) : spaceRemovalText(removal));
}

/** What hive space remove removed, or would remove, for a person. */
function spaceRemovalText({ space, folder, removed, links, factories, untouched }: SpaceRemoval): string {
  const lines = [removed ? `Removed the space ${space} from ${folder}:` : `The space ${space} would be removed from ${folder}, but --dry-run deletes nothing:`];
  for (const { link, to } of links.removed) lines.push(`  ${link} → ${to}, removed`);
  for (const name of factories) lines.push(`  factories/${name}, deleted`);
  if (untouched.length > 0) lines.push("Left as it is:", ...untouched.map((note) => `  ${note}`));
  return lines.join("\n");
}

/** What a hive space command changed, or would change, for a person, under `header`. */
function spaceChangeText(header: string, { hiveYaml, links, untouched }: SpaceChange): string {
  const lines = [header];
  if (hiveYaml.removed.length + hiveYaml.added.length > 0) lines.push("  hive.yaml:", ...hiveYaml.removed.map((line) => `    - ${line}`), ...hiveYaml.added.map((line) => `    + ${line}`));
  for (const { link, to } of links.made) lines.push(`  ${link} → ${to}`);
  for (const { link, to } of links.removed) lines.push(`  ${link} → ${to}, removed`);
  if (untouched.length > 0) lines.push("Left as it is:", ...untouched.map((note) => `  ${note}`));
  return lines.join("\n");
}

/** Does `work` on a card or a routine here, or in a chat, has a hive do it that goes on when the chat is closed. */
async function outliving(work: () => Promise<void>): Promise<void> {
  if (!isInChat()) return work();
  // Or it fails here, and says so. From a space's folder, the hive apart runs in its repo.
  process.exitCode = tellApart(await startApart(checkout(), process.argv.slice(2)));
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

/** Says that a card or a routine that was started apart goes on, and where to read how. */
function runsOn({ file, after, routine }: Kept): string {
  if (routine !== undefined) return `The routine runs on by itself from here, also once this chat is closed. What it prints is kept in ${file}\nIt isn't done yet. To stop it before it is:\n  kill ${routine}`;
  const moves = after === undefined ? "" : `\nIf the card is broken down, its worktree goes, and the file is then ${after}`;
  return `The card runs on by itself from here, also once this chat or terminal is closed. What it prints is kept in ${file}${moves}`;
}

async function start(folder: string, text: string): Promise<void> {
  const factory = readFactory(folder);
  const from = checkout();
  spaceOf(from); // As startCard does, but before the card is read, so that what is said is the same whatever its tracker says.
  await begin(from, folder, await readCard(text), (run) => goOn(factory, run));
}

/** Starts the card in the repo that `from` is of, says where it runs and through whose factory with `tell`, moves its issue, and does `work` on its run while that is kept to this hive. */
async function begin(from: string, factory: string, card: Card, work: (run: Run) => Promise<void>, tell: (line: string) => void = say): Promise<void> {
  const { run, branch, free } = startCard(from, factory, card);
  try {
    tell(`The card runs in ${run.folder}, on the branch ${branch}, through ${whoseFactory(run.factory)}.`);
    if (card.begin !== undefined) tell(await card.begin()); // Only now, so that a card that doesn't start moves nothing.
    await work(run);
  } finally {
    free();
  }
}

async function answer(text: string): Promise<void> {
  await alone(checkout(), async () => {
    const run = keptRun();
    const factory = readFactory(run.factory);
    answerGate(factory, run, text);
    const lines = await settleQuestion(run);
    saveRun(run);
    for (const line of lines) say(line);
    takeUp(run);
    await goOn(factory, run);
  });
}

async function resume(): Promise<void> {
  await alone(checkout(), async () => {
    const run = keptRun();
    const factory = readFactory(run.factory);
    if (position(factory, run).gate !== undefined) say(run.handoffs.at(-1)!.text);
    else resumeRun(run);
    takeUp(run);
    await goOn(factory, run);
  });
}

/** Makes the card the human's to go on with: it is stopped no more, and no watch tells of the steps that run from here as its own. */
function takeUp({ folder }: Run): void {
  holdOf(folder).lift();
  carriedIn(folder).drop();
}

/** Runs a card's steps for the watch that started this hive, and says to it why they ended. The watch sees to all the rest, such as a breakdown. */
async function carryOn(): Promise<void> {
  const folder = checkout();
  const free = await takeHanded(folder);
  tellWatch = (why) => saveEnding(folder, why);
  try {
    const run = readRun(folder)!;
    await runSteps(readFactory(run.factory), run);
    tellWatch("");
  } catch (error) {
    tellWatch(wrongWith(error));
    throw error;
  } finally {
    tellWatch = () => {}; // Once the run is free, another hive may have it.
    free();
  }
}

async function stop(): Promise<void> {
  const { folder } = runHere();
  const { atEnd, mayMerge } = await stopCard(folder);
  if (atEnd) {
    say(`The card is held. No hive watch sends it back to a step or has GitHub merge it until you go on with it:\n${commands(folder, "resume")}`);
    if (mayMerge !== null) fail(`GitHub may still merge its pull request by itself, since ${mayMerge}\nOnce that is put right, run this again:\n${commands(folder, "stop")}`);
  } else say(`The card has stopped. No hive watch runs it again until you go on with it, as it was or with what to do differently:\n${commands(folder, ...STUCK)}`);
}

async function doRoutine(name?: string): Promise<void> {
  const folder = routines().find((folder) => path.basename(folder) === name);
  if (name === undefined) return say(listRoutines());
  if (folder === undefined) return fail(`There is no routine ${name}.\n${listRoutines()}`);
  await outliving(() => runToReport(folder, name));
}

/** Does the routine called `name`, in `folder`, prints its report, and sees to its card. */
async function runToReport(folder: string, name: string): Promise<void> {
  const from = checkout();
  let left = "";
  try {
    const report = await runRoutine(folder, from, {
      start: ({ step, agent }) => say(`Running ${step.name}, with ${agent.name}. This can take a while, since the agent may run the tests many times.`),
      started: () => routineUnderWay(from, name),
      doing: showDoing,
      left: (own, why) => (left = `The routine's own checkout is still there, since it can't be removed: ${why}\nTo remove it:\n  git worktree remove --force --force "${own}"`),
    });
    if (report === null) process.exitCode = 130;
    else {
      say(`\n${report.text}\nThe report is kept in ${report.file}${report.runs === 0 ? "" : "\nThe output of each run is beside it."}`);
      const { card } = report;
      if (card === null) say("\nThere is no card to make.");
      else if (card !== undefined) await giveCard(card, report.file);
      if (report.problem !== null) fail(report.problem);
    }
  } finally {
    if (left !== "") complain(left);
  }
}

/** Puts a routine's card in an issue where the repo says to: a new one, with the label of the repo's space where there is one, which hive then starts, or a comment on the routine's open one, which it doesn't. Where the repo says nothing, or that can't be done, the card is printed, for the human to make. What became of it is noted for the Dashboard, with the routine whose report is in `file`. */
async function giveCard({ place, ...card }: ReportCard, file: string): Promise<void> {
  const printed = `\nThe card to make, with the label ${card.label}:\n\n${card.title}\n\n${card.text}`;
  if (place === null) {
    noteCard(file, { what: "printed" });
    return say(printed);
  }
  let space: string | null;
  try {
    space = spaceLabel(checkout());
  } catch {
    space = null; // The repo is in no space, or in more than one, which startMade says once the issue is made.
  }
  let put: Awaited<ReturnType<typeof putInIssue>>;
  try {
    put = await putInIssue(place, card, space);
  } catch (error) {
    noteCard(file, { what: "failed", why: wrongWith(error) });
    say(printed);
    return fail(`hive couldn't put the card in an issue, so do that yourself, as a comment if this routine has an open one. ${wrongWith(error)}`);
  }
  const { issue } = put;
  const { name, title, link } = issue;
  const became = { what: put.isNew ? "made" : "added", issue: { name, title, link } } as const;
  noteCard(file, became); // Before it starts, so that the issue is known also when hive is killed meanwhile.
  if (!put.isNew) return say(`\nhive added what it found to the routine's open issue, as a comment: ${linked(issue)}`);
  const missing = put.labelled ? "" : `\nIt has no label, since there is no label ${card.label} there, and hive makes none.`;
  say(`\nhive made the card an issue: ${linked(issue)}${missing}`);
  const why = startMade(checkout(), put, card.label, await startIssueCard(checkout(), put, card.label));
  if (why !== null) noteCard(file, { ...became, why });
}

/** Says what came of the start of the card of an issue that hive do has just made in the repo that `from` is of, as `started` has it. When it couldn't be started, it says how to start it, and gives back why, or else null. */
function startMade(from: string, { issue, labelled, readsLabels }: NewIssue, label: string, started: IssueStart): string | null {
  for (const line of started.said) say(line);
  if (started.became === "elsewhere") {
    say("Something else, such as hive watch, has started the card already, so hive do leaves it to that.");
    return null;
  }
  const code = started.apart === undefined ? undefined : tellApart(started.apart); // It prints why, when that isn't 0.
  if (started.became === "started") return null;
  const { why, folder } = started;
  if (folder === undefined) {
    fail(`hive couldn't start the card. ${why}\nTo start it${startHint({ labelled, readsLabels }, label)}:\n${commands(from, `run ${issue.link}`)}`);
    return why;
  }
  fail(`The card has its worktree, but hive couldn't run it there.${code === undefined ? ` ${why}` : ""} Its issue is ${linked(issue)}\nOnce that is put right, go on with it:\n${commands(folder, "resume")}`);
  return why;
}

/**
 * What came of the start of the card of an issue that hive made: it started, with
 * the step that it starts at, something else such as a watch started it first, or
 * it couldn't be started, with why, and its worktree when it got one. `said` is
 * what the start had to say until then, and `apart` what the hive that runs the
 * card said, when one was started.
 */
type IssueStart =
  | { became: "started"; step: string; said: string[]; apart: Apart }
  | { became: "elsewhere"; said: string[] }
  | { became: "failed"; why: string; folder?: string; said: string[]; apart?: Apart };

/**
 * Starts the card of an issue that hive has just made, in the repo that `from` is
 * of, in the factory that the repo's space names, at the step that `label` leads
 * to, whether or not the issue has it. Another hive runs it, which goes on once
 * this one has ended. When something else started it first, such as a watch that
 * found the issue in Todo, it leaves the card to that. It prints nothing, and
 * gives back what came of it.
 */
async function startIssueCard(from: string, { issue }: Pick<NewIssue, "issue">, label: string): Promise<IssueStart> {
  const said: string[] = [];
  let folder = "";
  let start = "";
  try {
    const factory = factoryOf(from);
    const card = await readCard(issue.link);
    const work = async (run: Run) => {
      folder = run.folder;
      start = run.start ?? "";
    };
    await begin(from, factory, { ...card, labels: [...card.labels, label] }, work, (line) => said.push(line));
  } catch (error) {
    if (isStartedElsewhere(error, from, issue.name)) return { became: "elsewhere", said };
    return { became: "failed", why: wrongWith(error), said };
  }
  try {
    const apart = await startApart(folder, ["resume"]);
    if ("kept" in apart || apart.code === 0) return { became: "started", step: start, said, apart };
    return { became: "failed", why: apart.said.trim() || `hive resume ended with ${apart.code}`, folder, said, apart };
  } catch (error) {
    return { became: "failed", why: wrongWith(error), folder, said };
  }
}

/** Starts the card of an issue that hive made of the card that a step of the run in `folder` gave, as startIssueCard does, and gives back what came of it for the step's hand-off. It never throws. */
async function startStepsCard(folder: string, made: Pick<NewIssue, "issue">, label: string): Promise<CardStart> {
  try {
    const started = await startIssueCard(worktreesOf(folder).repo, made, label);
    if (started.became === "started") return { started: started.step, runs: started.said[0] }; // The first that begin says is where the card runs.
    if (started.became === "elsewhere") return { elsewhere: true };
    return { why: started.why, ...(started.folder === undefined ? {} : { folder: started.folder }) };
  } catch (error) {
    return { why: wrongWith(error) };
  }
}

/** Prints what an agent does, dimmed. Not with say, which would take out this colour too. */
function showDoing(text: string): void {
  console.log(styleText("dim", `  ${plain(text)}`));
}

function listRoutines(): string {
  const all = routines().map(readRoutine);
  const width = Math.max(...all.map(({ name }) => name.length));
  return [`The routines, each run with ${HIVE} do <routine>:`, ...all.map(({ name, description }) => `  ${name.padEnd(width)}   ${description}`.trimEnd())].join("\n");
}

/** Says whether a watch runs for the repo of the checkout this is in, and whether it starts the issues in Todo of a team and through whose factory, as the watch decides that. It reads hive.yaml, and then the repo's space, only when one runs. */
function watching(): string {
  const { repo } = worktreesOf(checkout());
  if (watchOf(repo) === null) return `No hive watch runs for ${repo}, so nothing starts an issue in Todo. Start a card with hive run.`;
  const { issues } = readRepo(repo);
  const tracker = issues === null ? undefined : TRACKERS.find((one) => one.todo !== undefined && one.isPlace(issues));
  if (issues === null || tracker === undefined) return `A hive watch runs for ${repo}, but starts no issue by its status, since its hive.yaml names no Linear team in issues. Start a card with hive run.`;
  let factory: string;
  let label: string;
  try {
    factory = factoryOf(repo);
    label = spaceLabel(repo);
  } catch (error) {
    return `A hive watch runs for ${repo}, but starts none of the issues in Todo of the Linear team ${issues}:\n${wrongWith(error)}`; // hive run would be refused for the same reason, so this doesn't send anyone there.
  }
  return `A hive watch runs for ${repo}, and starts each issue in Todo of the Linear team ${issues} that has the label ${label} and that nothing blocks, through ${whoseFactory(factory)}.`;
}

/** Lists the designs that the hive.yaml of the repo this is in or that of its space names, the space's winning, each with its link, the folder to save its files into, when they were saved there from that link, and which file names it. In the folder of a space with more than one repo, it lists only the space's, since no repo is meant. */
function design(): string {
  const several = severalHere();
  if (several !== null) return spaceDesign(several);
  const { repo } = worktreesOf(checkout());
  const designs = designsOf(repo);
  const named = DESIGN_KINDS.filter((kind) => designs[kind] !== undefined);
  if (named.length === 0) return `Neither the hive.yaml of ${repo} nor that of its space names a design, so the repo names no design. Name one under design, as system or prototypes, with its link on claude.ai, in either.`;
  return [`The designs named for ${repo}:`, ...designLines(designs), designNote()].join("\n");
}

/** What hive design says of the designs of a space with more than one repo, from its folder: those that the space's hive.yaml names, and where to find those that each repo names for itself. */
function spaceDesign({ space, repos }: SpaceOfRepos): string {
  const file = path.join(space, "hive.yaml");
  const designs = spaceNamed(space, spaceDesigns(space), {});
  const each = repos.map(({ name, main }) => `  ${name}: ${main}`).join("\n");
  if (DESIGN_KINDS.every((kind) => designs[kind] === undefined)) {
    return `The hive.yaml of the space ${space}, ${file}, names no design. Name one under design there, as system or prototypes, with its link on claude.ai, for all of the space's repos. A repo can also name its own in its hive.yaml. To list those, run hive design in its repo:\n${each}`;
  }
  const others = `A design that a repo names for itself in its own hive.yaml isn't listed here. To list those, run hive design in its repo:\n${each}`;
  return [`The designs named in the hive.yaml of the space ${space}, for all of its repos:`, ...designLines(designs), designNote(), others].join("\n");
}

/** What hive design says under the designs that it lists. A function, since the command runs before a const this far down would be set. */
function designNote(): string {
  return "Save each file under the path that it has in the design. Each card's worktree gets a copy in .hive-design/ as hive makes it, of each design that is saved.";
}

/** Each design that is named, with its link, the folder to save its files into, when they were saved there from that link, and which file names it. */
function designLines(designs: NamedDesigns): string[] {
  return DESIGN_KINDS.filter((kind) => designs[kind] !== undefined).map((kind) => {
    const one = designs[kind]!;
    const saved = savedDesign(kind, one);
    const state =
      saved !== null
        ? `Its files were saved there on ${whenSaved(saved.at)}.`
        : isSaved(one.folder)
          ? `Its files there aren't recorded as saved for this link. Save them again, then run hive design saved ${kind}.` // As when the link has changed since.
          : `Nothing is saved there yet. Save its files there, then run hive design saved ${kind}.`;
    const by = one.from === "space" ? `Named in the space's hive.yaml, ${one.file}.` : "Named in the repo's hive.yaml.";
    const over = one.overrides === undefined ? "" : `\n    The repo's hive.yaml also names a ${kind} design, ${one.overrides}, which the space's overrides. It can be removed from the repo's hive.yaml.`;
    return `  ${kind}: ${one.link}\n    save its files in ${one.folder}\n    ${state}\n    ${by}${over}`;
  });
}

/** The space whose folder hive is run in, when it has more than one repo, or null where hive is in a checkout or anywhere else. */
function severalHere(): SpaceOfRepos | null {
  return checkoutOf(process.cwd()) === null ? spaceOfRepos(process.cwd()) : null;
}

/** Records that a chat has just saved the files of the design of `kind`, from the link that the hive.yaml of the repo's space or the repo's own names now, beside the folder that `hive design` gives. In the folder of a space with more than one repo, only the space's designs can be recorded. */
function designSaved(kind: string): string {
  if (!(DESIGN_KINDS as readonly string[]).includes(kind)) throw new HiveError(`hive design saved takes ${DESIGN_KINDS.join(" or ")}, not ${kind}.`);
  const several = severalHere();
  let one: NamedDesign | undefined;
  if (several === null) {
    const { repo } = worktreesOf(checkout());
    one = designsOf(repo)[kind as DesignKind];
    if (one === undefined) throw new HiveError(`Neither the hive.yaml of ${repo} nor that of its space names a ${kind} design, so the repo names no ${kind} design, and there is nothing to record. Name it under design, with its link on claude.ai, in either.`);
  } else {
    const { space } = several;
    one = spaceNamed(space, spaceDesigns(space), {})[kind as DesignKind];
    if (one === undefined) throw new HiveError(`The hive.yaml of the space ${space}, ${path.join(space, "hive.yaml")}, names no ${kind} design, so there is nothing to record here. Run hive design saved ${kind} in the repo that names it, or name it under design in the space's hive.yaml, with its link on claude.ai.`);
  }
  if (!isSaved(one.folder)) throw new HiveError(`No file of the ${kind} design is saved in ${one.folder}. Save its files there first, then run this again.`);
  const { at } = recordSaved(kind as DesignKind, one);
  return `Recorded that the ${kind} design, ${one.link}, was saved in ${one.folder} on ${whenSaved(at)}. Each card's worktree that hive makes from now on gets a copy of it.`;
}

/** Makes the folder, shared by the worktrees of the repo this is in, that a chat saves the files of the design that `issue` links itself into, and says where it is and which files are saved there already. */
function designCard(issue: string): string {
  const name = issue.replace(/[^A-Za-z0-9-]/g, "");
  if (name === "") throw new HiveError(`hive design card takes the name of an issue, such as LAB-123, with letters, digits or -, not ${issue}.`);
  const { repo } = worktreesOf(checkout());
  const folder = ownDesignFolder(repo, name);
  mkdirSync(folder, { recursive: true });
  const files = ownDesignFiles(repo, name);
  const saved = files.length === 0 ? "Nothing is saved there yet." : `Saved there already:\n${files.map((file) => `  ${file.split(path.sep).join("/")}`).join("\n")}`;
  return `Save the files of ${name}'s own design in ${folder}, each under the path that it has in the design, such as project/Name.dc.html, with the stylesheets that it links beside it. The card's worktree gets a copy of them in .hive-design/ as hive makes it, and again as each of its steps starts.\n${saved}`;
}

/** Lists the services that the hive.yaml of the repo this is in names, as comments, then the Compose file that would run them in this checkout, so that all of it can be saved as that file. */
function services(): string {
  const here = checkout();
  const { repo } = worktreesOf(here);
  const { services: named } = readRepo(repo);
  if (Object.keys(named).length === 0) return `The hive.yaml of ${repo} names no service. Name each one under services, with its recipe: ${RECIPES.join(", ")}.`;
  const lines = serviceLines(named).map((line) => `#   ${line}`);
  const { hosts, why } = serviceAddresses();
  if (why !== undefined) console.error(why); // Not with the rest, which is the Compose file as it stands.
  const [loopback, ...others] = hosts;
  const also = others.length === 0 ? "" : `, a command service's also on ${others.join(" and ")}`;
  const note = `# The Compose file that hive would run for them, with each port published on ${loopback}${also}, and each host port left to Docker:`;
  return [`# The services that the hive.yaml of ${repo} names:`, ...lines, note, composeFile(named, here, hosts).trimEnd()].join("\n");
}

async function watch(): Promise<void> {
  // The watch passes Ctrl-C on to the hives that it started, whose sessions take a few seconds to end. A second Ctrl-C doesn't wait for them. It is heard from here on, since a watch before this one may have left some running.
  const stop = new AbortController();
  process.once("SIGINT", () => stop.abort());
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
    sliced: (run, stands, kept, yours) => say(`\n${path.basename(run.folder)} was broken down.\n\n${stands}\n\n${afterwards(run, own.repo, kept, yours ? "what is yours" : null)}`),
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
  if (again) startAgain();
  process.exit(130);
}

/** Runs the dispatcher until it is stopped or its own code has changed, and then until its tests have stopped. With new code it then starts again. One that launchd started ends with 0 after a stop, and also when another one runs already, since launchd would start it again after any other code. */
async function dispatcher(): Promise<void> {
  const port = portIn(process.env);
  const isFromLaunchd = process.env[FROM_LAUNCHD] !== undefined; // It stays in this process's environment, also when the new code takes its place.
  try {
    await untilStopped((stop) => untilChanged("the dispatcher", stop, (ending) => dispatch(
      port,
      {
        listening: (own, address) => {
          say(`Running what hive test hands in, one run at a time here${othersAt(own, address)} Stop it with Ctrl-C, which stops its tests here too. Each hive test then waits until it runs again.${sandboxNote()}`);
          if (port === 0) process.env.HIVE_DISPATCHER_PORT = String(own); // Or the workers would lose it when it starts again.
        },
        says: complain,
      },
      ending,
    )), isFromLaunchd ? 0 : 130);
  } catch (error) {
    if (!isFromLaunchd || !(error instanceof AlreadyRuns)) throw error;
    fail(error.message, 0);
  }
}

/** Does `work`, which is to end on its signal: on `stop`, or once hive's own code has changed, which it says that `what` starts again for. Gives back whether that is why it ended. */
async function untilChanged(what: string, stop: AbortSignal, work: (ending: AbortSignal) => Promise<void>): Promise<boolean> {
  let changed = false;
  const ending = new AbortController();
  stop.addEventListener("abort", () => ending.abort());
  const looking = whenChanged(() => {
    say(`\nhive itself has changed, so ${what} starts again.`);
    changed = true;
    ending.abort();
  }, ending.signal);
  try {
    await work(ending.signal);
  } finally {
    ending.abort(); // It may have failed, and then nothing else ends the looking.
    await looking;
  }
  return changed;
}

/** Reads what is sent to hive's bot until it is stopped. With new code of its own it starts again. One that launchd started ends as the dispatcher does. */
async function runNotifier(): Promise<void> {
  const isFromLaunchd = process.env[FROM_LAUNCHD] !== undefined;
  try {
    await untilStopped((stop) => untilChanged("the notifier", stop, (ending) => notify(
      {
        listening: (bot) => say(`Reading what is sent to the bot ${bot}. Pair a chat with it with ${HIVE} notifier pair. Stop it with Ctrl-C.`),
        says: say,
      },
      ending,
    )), isFromLaunchd ? 0 : 130);
  } catch (error) {
    if (!isFromLaunchd || !(error instanceof AlreadyRuns)) throw error;
    fail(error.message, 0);
  }
}

/** What hive notifier pair says of the code it made. */
function paired(code: string): string {
  const runs = notifierOf() !== null ? "" : `\nNo notifier runs on this computer, so the bot reads it only once one does. Start one with:\n  ${HIVE} notifier`;
  return `Send this code to the bot in Telegram, from the chat that is to be paired:\n  ${code}\nThe first chat that sends it is paired, and it works only once. A new ${HIVE} notifier pair replaces it.${runs}`;
}

/** What hive notifier unpair says of the chat it forgot, or of none. */
function unpaired(chat: string | null): string {
  return chat === null ? "No chat is paired, so none was forgotten." : `The chat ${chat} is no longer paired. To pair one again:\n  ${HIVE} notifier pair`;
}

/** Has the notifier start by itself from now on. */
async function addNotifier(): Promise<void> {
  const before = notifierOf();
  const { starts, log } = await installKind("notifier", [], "after an error");
  const goesOn = before !== null && notifierOf()?.pid === before.pid; // As with the dispatcher.
  const again = "again each time that it crashes or ends with an error";
  const how =
    goesOn ? `A notifier runs already on this computer, so that one goes on. From the next login, the notifier starts by itself, and ${again}.`
    : starts === "now" ? `The notifier has started, and starts again at each login and each time that it crashes or ends with an error.`
    : `Nobody is signed in on this computer's screen, so the notifier starts at the next login, and ${again}.`;
  say(`${how} It reads the bot's token from the keychain item hive-telegram. ${afterInstall("notifier", log)}`);
}

/** How other computers can take runs from the dispatcher at `port`, which listens only on `address`, and on HOST alone when that is null. */
function othersAt(port: number, address: string | null): string {
  if (address === HOST) return `. It listens on ${HOST} alone, so no other computer can take any.`;
  if (address === null) return `. It listens on ${HOST} alone, so no other computer can reach it. For other computers to take runs too, put an IP address of this one, such as its Tailscale address, in ${addressFile()}, and start the dispatcher again.`;
  const and = ", and as many on each computer that runs hive worker";
  return `${and} ${isIPv6(address) ? `[${address}]` : address}:${port}. It listens on that address alone, and on ${HOST} for this computer.`;
}

/** Takes runs from the dispatcher at `address` until it is stopped, and then until its tests have stopped. Once it has updated its hive, it starts again with that. */
async function worker(address: string, given?: string): Promise<void> {
  const { at, name } = workerIn(address, given);
  const hive = ownCode();
  await untilStopped((stop) => {
    keepAwake();
    return work({ name, reach: () => ({ ...at, token: tokenHere() }), say: complain, stop, hive });
  });
}

/** The code that this worker runs, or null when its hive isn't in a checkout of its own, or git can't say, so that it can't update it. */
function ownCode(): ReturnType<typeof codeIn> | null {
  try {
    return checkoutOf(THIS_HIVE) === THIS_HIVE ? codeIn(THIS_HIVE) : null;
  } catch {
    return null;
  }
}

/** The dispatcher and the name that a worker is given, which is its hostname when that is none. It throws when either can't be. */
function workerIn(address: string, name = hostname()): { at: ReturnType<typeof addressIn>; name: string } {
  const at = addressIn(address);
  if (!isName(name)) throw new HiveError(`A worker can't be called ${name}. Give it a name with no spaces, such as the one that ssh knows this computer by, after the address.`);
  return { at, name };
}

/** Has the worker start by itself from now on. With no name given, it looks up its hostname at each start. */
async function addWorker(address: string, given?: string): Promise<void> {
  const { name } = workerIn(address, given);
  const { starts, log } = await installKind("worker", [address, ...(given === undefined ? [] : [given])], "always");
  const how =
    starts === "now" ? `The worker ${name} has started, and starts again at each login and each time that it ends.`
    : `Nobody is signed in on this computer's screen, so the worker ${name} starts at the next login, and again each time that it ends.`;
  say(`${how} ${afterInstall("worker", log)}`);
}

/** Has the dispatcher start by itself from now on. */
async function addDispatcher(): Promise<void> {
  const before = dispatcherOf();
  const { starts, log } = await installKind("dispatcher", [], "after an error");
  const goesOn = before !== null && dispatcherOf()?.pid === before.pid; // The install stops one that launchd started, so this is another.
  const again = "again each time that it crashes or ends with an error";
  const how =
    goesOn ? `A dispatcher runs already on this computer, so that one goes on. From the next login, the dispatcher starts by itself, and ${again}.`
    : starts === "now" ? `The dispatcher has started, and starts again at each login and each time that it crashes or ends with an error.`
    : `Nobody is signed in on this computer's screen, so the dispatcher starts at the next login, and ${again}.`;
  say(`${how} ${afterInstall("dispatcher", log)}`);
}

/** Where the output of what was installed goes, and how to remove it. */
function afterInstall(kind: Kind, log: string): string {
  return `What it says goes to ${log}. To stop it and have it start no more:\n  ${HIVE} uninstall ${kind}`;
}

async function removeKind(kind: Kind): Promise<void> {
  await uninstallKind(kind);
  const goesOn = (kind === "dispatcher" && dispatcherOf() !== null) || (kind === "notifier" && notifierOf() !== null);
  say(goesOn ? `The ${kind} doesn't start by itself any more. One that launchd didn't start still runs, and goes on.` : `The ${kind} has stopped, and doesn't start by itself any more.`);
}

/** Has a watch start at login for the repo of each folder, or for none when one of them can't have it. */
function addWatches(folders: string[]): void {
  const repos = reposOf(folders, "Nothing is installed", "the watch runs there");
  const logs = installWatches(repos);
  say(`From the next login on, a watch starts at each login for each of these repos. What it says goes to the file after it:\n${repos.map((repo, i) => `  ${repo}: ${logs[i]}`).join("\n")}\nNone was started now. To start one before that, run ${HIVE} watch in the repo. To have them start at login no more:\n  ${HIVE} uninstall watch ${repos.map((repo) => `"${repo}"`).join(" ")}`);
}

/** Has no watch start at login any more for the repo of each folder, or for any when there is none. */
function removeWatches(folders: string[]): void {
  const repos = [...new Set(folders.map((folder) => mainFolderOf(folder) ?? path.resolve(folder)))]; // The folder may have gone since.
  uninstallWatches(repos);
  say(`${repos.length === 0 ? "No watch starts at login any more." : `No watch starts at login any more for:\n${repos.map((repo) => `  ${repo}`).join("\n")}`}\nOne that runs now goes on until you stop it.`);
}

/** The main folder of the repo of each folder, each once. When one has none that is a checkout, it throws with `so`, which is what comes of that, and `needs`, which is why it has to be one. */
function reposOf(folders: string[], so: string, needs: string): string[] {
  return [...new Set(folders.map((folder) => {
    const repo = mainFolderOf(folder);
    if (repo === null) throw new HiveError(`${so}, since ${path.resolve(folder)} is in no git checkout.`);
    if (checkoutOf(repo) === null) throw new HiveError(`${so}, since the main folder of the repo of ${path.resolve(folder)}, ${repo}, is no checkout, and ${needs}.`);
    return repo;
  }))];
}

/** The main folder of the repo that `folder` is in, or null when it is in no checkout. */
function mainFolderOf(folder: string): string | null {
  const its = checkoutOf(folder);
  return its === null ? null : worktreesOf(its).repo;
}

/** Does `work` until it ends after a stop, such as Ctrl-C, and ends hive with `code` then. A second stop doesn't wait for that. When `work` gives back true, hive starts again, unless it was stopped meanwhile. */
async function untilStopped(work: (stop: AbortSignal) => Promise<boolean | void>, code = 130): Promise<never> {
  const stop = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(signal, () => {
      if (stop.signal.aborted) process.exit(code);
      stop.abort();
    });
  }
  process.chdir(homedir()); // The folder it was started in may be a card's, which goes once the card has merged.
  const again = await work(stop.signal);
  if (again) await hearInterrupt(); // Nothing may come between this and the new code, which wouldn't know of a stop.
  if (again && !stop.signal.aborted) startAgain();
  process.exit(code);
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

/** Runs the test areas of what has changed in `folder`, or all the tests, having said which and why. */
async function testChanged(folder: string): Promise<number> {
  const { areas, says } = changedAreas(folder);
  complain(says);
  return runTests(folder, areas);
}

/** The checkout that hive is run in, or the main folder of the one repo of the space whose folder it is run in. */
function checkout(): string {
  const folder = checkoutOf(process.cwd()) ?? repoOfSpace(process.cwd());
  if (folder === null) throw new HiveError("Run this from a checkout of the card's repo. This folder isn't in one.");
  return folder;
}

/** What checkout gives, or null where it would throw. */
function checkoutHere(): string | null {
  try {
    return checkout();
  } catch (error) {
    if (error instanceof HiveError) return null;
    throw error;
  }
}

function runHere(): Run {
  const run = readRun(checkout());
  if (run === null) throw new HiveError(`This checkout has no run. Go to the card's own worktree first, or start a card with: ${HIVE} run <card>`);
  return run;
}

/** The run in this checkout, once it can go on. */
function keptRun(): Run {
  const run = runHere();
  readRepo(run.folder); // No step could start when GitHub can't be asked, or with what hive can't take. This says so before an answer is kept.
  return run;
}

/** The commands that carry on the run in `folder`, to copy. They work only in the card's worktree, so from elsewhere they start by going there. */
function commands(folder: string, ...own: string[]): string {
  const there = checkoutHere() === folder ? [] : [`cd "${folder}"`];
  return [...there, ...own.map((command) => `${HIVE} ${command}`)].map((line) => `  ${line}`).join("\n");
}

function printHandoff({ step, text, next, needsHuman, session }: Handoff, card = ""): void {
  say(`\n## ${card}${step}\n\n${text}\n`);
  say(`${step} ${needsHuman ? "needs you" : next === null ? "failed" : "is done"}. To see how it went: claude --resume ${session}`);
}

/** Runs the card's steps on from where it is, printing each hand-off, and gives back why they stopped. */
async function runSteps(factory: Factory, run: Run): Promise<Stop> {
  // Ctrl-C and hive stop reach the agent too, which ends by itself. The run is left as it was when its step began.
  const interrupted = () => {
    const { next, slices } = position(factory, run);
    const before = slices === undefined ? `${next} was done. To run it again` : "its sub-issues were made. To go on with it";
    complain(`\nStopped before ${before}, as it was or with what to do differently:\n${commands(run.folder, ...STUCK)}`);
    servicesDown(run.folder); // runCard's own finally doesn't run, since hive ends here.
    process.exit(130);
  };
  process.once("SIGINT", interrupted);
  try {
    const stop = await runCard(factory, run, {
      start: ({ name, agent }) => {
        say(`Running ${name}, with ${agent}. This can take a few minutes.`);
        underWay(run);
      },
      doing: showDoing,
      handoff: (handoff) => printHandoff(handoff),
      asked: (line) => say(`\n${line}`),
      startCard: (made, label) => startStepsCard(run.folder, made, label),
    });
    if (stop === "sliced" || stop === "stopped") await hearInterrupt(); // No sub-issue is to be made after it, and one that was stopped is about to hear it. Any other run ends here by itself.
    return stop;
  } catch (error) {
    await hearInterrupt(); // It may be why this failed.
    throw error;
  } finally {
    process.off("SIGINT", interrupted);
  }
}

/** Runs the card on from where it is, as runSteps does, and says why it stopped. */
async function goOn(factory: Factory, run: Run): Promise<void> {
  let stop: Stop;
  try {
    stop = await runSteps(factory, run);
  } catch (error) {
    if (!(error instanceof SessionError)) throw error;
    return fail(`${error.message}\nOnce that is put right, go on with resume. An answer also says what to do differently:\n${commands(run.folder, ...STUCK)}`);
  }

  const { next, gate } = position(factory, run);
  if (stop === "gate") {
    say(`\n${gate!.prompt}${gate!.when === undefined ? "" : `\nThis is asked when: ${gate!.when}`}`);
    const replies = run.handoffs.at(-1)!.needsHuman ? ["answer yes", 'answer "<your answer>"'] : ["answer approve", 'answer "<what to change>"'];
    say(commands(run.folder, ...replies));
  } else if (stop === "end") {
    const waits = waitsFor(run);
    say(
      waits === null
        ? `The run ended after ${run.handoffs.at(-1)!.step}. If it has a pull request, hive watch sees to it from here.`
        : `The run ended after ${run.handoffs.at(-1)!.step}. It waits for ${issuesShown(waits)}, and hive watch goes on with it once ${waits.length === 1 ? "that is" : "those are"} closed as done, and asks you if ${waits.length === 1 ? "it" : "one"} is closed with nothing merged.`,
    );
  }
  else if (stop === "sliced") await makeSubIssues(run);
  else if (stop === "looping") fail(`The run stops here, since ${next} has run ${MOST_TIMES} times with no word from you in between. To have it go on all the same, or with what to do differently:\n${commands(run.folder, ...STUCK)}`);
  else fail(`\nThe run stops here. To run ${next} again, as it was or with what to do differently:\n${commands(run.folder, ...STUCK)}`);
}

/** Breaks the run's card down into the slices its last step gave, and starts each that nothing blocks. The card itself is then never built, so its worktree goes. That goes last, so that resume there does the rest when hive is stopped meanwhile. */
async function makeSubIssues(run: Run): Promise<void> {
  const { folder } = run;
  let sliced: Awaited<ReturnType<typeof makeSlices>>;
  try {
    sliced = await makeSlices(run);
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    const made = madeSoFar(run);
    if (isFinished(run.handoffs.at(-1)!.slices!)) {
      return fail(`${error.message}\n\nThe sub-issues are made, but couldn't be read, so no more of them were started:${made}\n\nOnce that is put right, resume starts the rest:\n${commands(folder, "resume")}`);
    }
    return fail(`${error.message}

The breakdown isn't finished.${made === "" ? "" : ` Made so far:${made}\n`}
Once that is put right, resume makes the rest. An answer sends the card back to ${run.handoffs.at(-1)!.step} instead, and leaves what was made for you to close:
${commands(folder, "resume", 'answer "<what to do instead>"')}`);
  }
  const { repo } = worktreesOf(folder);
  process.chdir(repo); // This may be in the folder that goes.
  if (sliced !== null) await startFree(run, sliced, (issue) => startSubIssue(repo, run, issue));
  const { stands, yours } = howStand(run, sliced);
  say(`\n${stands}\n`);
  keepOutput(folder);
  say(afterwards(run, repo, dropWorktree(folder), yours ? "what is yours" : null));
}

/** Starts a sub-issue of the run's card, in the same factory, with a hive of its own that goes on once this one has ended. Says what became of it, also when it can't be started, and gives back whether it has a card then. */
async function startSubIssue(repo: string, run: Run, { name, link }: IssueName): Promise<"started" | "left"> {
  const parent = headOf(run.card).id;
  const hadCard = `\nhive didn't start ${name} after ${parent} was broken down, since it has a card already: ${link}`;
  let why: string;
  try {
    if (hasCard(repo, name)) {
      say(hadCard);
      return "started";
    }
    const apart = await startApart(repo, ["run", run.factory, link]);
    if ("kept" in apart) {
      say(`\n${name} has started, since ${parent} was broken down and nothing blocks it.\n${apart.said}\n${runsOn(apart.kept)}`);
      return "started";
    }
    why = apart.said.trimEnd();
    if (hasCard(repo, name)) {
      say(`${hadCard}\n${why}`); // Such as by a hive that one started which was stopped since.
      return "started";
    }
  } catch (error) {
    why = wrongWith(error);
  }
  say(`\nhive couldn't start ${name} after ${parent} was broken down: ${link}\n${why}`);
  return "left";
}

/** What became of the worktree of a card that was broken down, which is gone unless `kept` says why not, and how to start those of its sub-issues that `yours` says, or null when none is the human's to start. */
function afterwards({ factory }: Run, repo: string, kept: string | null, yours: string | null): string {
  const own = `This card's own ${kept === null ? "worktree and branch are gone" : `worktree is still there, since ${kept}. Once that is settled, hive resume there clears it away`}.`;
  return yours === null ? own : `${own} Start ${yours} from the repo:\n  cd "${repo}"\n  ${HIVE} run "${factory}" <link>`;
}
