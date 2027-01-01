// The commands that run hive in the background, or install it to run there:
// hive dispatcher, hive dispatcher purge, hive dispatcher cancel, hive worker, hive notifier,
// hive remote, hive machine, and hive install and hive uninstall for the dispatcher, a worker,
// the notifier, hive remote and the watch.

import { isIPv6 } from "node:net";
import { homedir, hostname, userInfo } from "node:os";
import path from "node:path";
import { hearInterrupt } from "../card/stop.ts";
import { HiveError } from "../error.ts";
import { HIVE as THIS_HIVE, codeIn, startAgain, whenChanged } from "../git/code.ts";
import { checkoutOf } from "../git/git.ts";
import { worktreesOf } from "../git/worktree.ts";
import { FROM_LAUNCHD, calledIn, hasWatch, installKind, installWatches, uninstallKind, uninstallWatches } from "../launchd.ts";
import type { Kind } from "../launchd.ts";
import { answerChat } from "../notify/chat-answer.ts";
import { notify, threadsOn } from "../notify/run.ts";
import type { unpair } from "../notify/run.ts";
import { remoteOf } from "../remote/files.ts";
import { runRemote } from "../remote/run.ts";
import { MCP_PATH } from "../remote/serve.ts";
import { AlreadyRuns, dispatch, portIn } from "../runner/dispatcher.ts";
import { switchMachine } from "../runner/off.ts";
import { pricesNow, setPrice } from "../runner/prices.ts";
import { cancelOne, purgeRuns } from "../runner/purge.ts";
import { HOST, addressFile, addressIn, dispatcherOf, isName, mayNotEncrypt, notifierOf, tokenHere, unsafeAddressOf } from "../runner/reach.ts";
import { setTier } from "../runner/tiers.ts";
import { keepAwake, sandboxNote, work } from "../runner/worker.ts";
import { SpacesUnread, allReposOfSpace } from "../space/space.ts";
import type { Refused } from "../space/space.ts";
import { endWhenRented, installWorker, uninstallWorker } from "../systemd.ts";
import { HIVE, complain, fail, say } from "./out.ts";

/** hive machine off and hive machine on: switches the machine `name` off or on, and says what came of it. */
export async function machineSwitch(name: string, off: boolean): Promise<void> {
  say(await switchMachine(name, off));
}

/** hive machine tier: gives the machine `name` the tier `tier`, and says what came of it. */
export async function machineTier(name: string, tier: string): Promise<void> {
  say(await setTier(name, tier));
}

/** hive machine price with a name: gives the machine `name` the price `price` for an hour, or none for 0, and says what came of it. */
export async function machinePrice(name: string, price: string): Promise<void> {
  say(await setPrice(name, price));
}

/** hive machine price with nothing after it: lists the rented machines. */
export async function machinePrices(): Promise<void> {
  say(await pricesNow());
}

/** hive dispatcher purge: has the dispatcher cancel every run that it has, or with `waiting` only those that wait, and says how many of each name. */
export async function dispatcherPurge(waiting: boolean): Promise<void> {
  say(await purgeRuns(waiting));
}

/** hive dispatcher cancel: has the dispatcher cancel the run of that number alone, waiting or running, and says whose it was. */
export async function dispatcherCancel(number: string): Promise<void> {
  say(await cancelOne(number));
}

/** Runs the dispatcher until it is stopped or its own code has changed, and then until its tests have stopped. With new code it then starts again. One that launchd started ends with 0 after a stop, and also when another one runs already, since launchd would start it again after any other code. */
export async function dispatcher(): Promise<void> {
  const port = portIn(process.env);
  const isFromLaunchd = process.env[FROM_LAUNCHD] !== undefined; // It stays in this process's environment, also when the new code takes its place.
  try {
    await untilStopped((stop) => untilChanged("the dispatcher", stop, (ending) => dispatch(
      port,
      {
        listening: (own, address) => {
          if (address !== null && mayNotEncrypt(address)) say(unencrypted(address, WORKERS_SEND, "start the dispatcher again"));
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
export async function runNotifier(): Promise<void> {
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

/** Answers AI apps how the cards stand and what the rented machines cost, and stops, answers and resumes one for an app that may act, or asks the human to approve or start one for it, until it is stopped. With new code of its own it starts again. One that launchd started ends with 0 after a stop, and also when another one runs already, whatever its port and address are. */
export async function remote(): Promise<void> {
  const isFromLaunchd = process.env[FROM_LAUNCHD] !== undefined;
  const again = isFromLaunchd ? `run ${HIVE} install remote again` : "start hive remote again"; // One started beside launchd's only says that one runs already.
  try {
    await untilStopped((stop) => untilChanged("hive remote", stop, (ending) => runRemote(
      process.env,
      {
        listening: (own, address, files) => {
          if (address !== null && mayNotEncrypt(address)) say(unencrypted(address, "hive remote's tokens and what it says of your cards, rented machines and AWS bill", again));
          const how = address !== null ? "" : ` For AI apps on other computers too, put an IP address of this one, such as its Tailscale address, in ${addressFile()}, and ${again}.`;
          const stops = isFromLaunchd ? `To stop it and have it start no more, run ${HIVE} uninstall remote.` : "Stop it with Ctrl-C."; // launchd gives it no terminal.
          say(`Serving how your cards stand and what your rented machines cost, ${appsAt(own, address)}. Each request needs the token in ${files.read}. One that is to stop, answer or resume a card, or to ask to approve or start one, needs the one in ${files.act} instead.${how} ${stops}`);
          process.env.HIVE_REMOTE_PORT = String(own); // Or with port 0 its clients would lose it when it starts again.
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

/** Which AI apps reach hive remote at `port`, and where: on HOST, and on `address` when that is another one. */
function appsAt(port: number, address: string | null): string {
  const url = (host: string) => `http://${withPort(host, port)}${MCP_PATH}`;
  if (address === null || address === HOST) return `for AI apps on this computer alone, at ${url(HOST)}`;
  return `for AI apps, at ${url(HOST)} on this computer and at ${url(address)}, and at no other address`;
}

/** hive notifier chat: has Claude answer the messages that wait in the chat `id` in Telegram. The notifier starts it, for no human, so the usage doesn't list it. */
export async function runNotifierChat(id: string): Promise<void> {
  await answerChat(id, say);
}

/** What hive notifier pair says of the code it made. */
export function paired(code: string): string {
  const runs = notifierOf() !== null ? "" : `\nNo notifier runs on this computer, so the bot reads it only once one does. Start one with:\n  ${HIVE} notifier`;
  return `Send this code to the bot in Telegram, from the chat that is to be paired:\n  ${code}\nThe first chat that sends it is paired, and it works only once. A new ${HIVE} notifier pair replaces it.${runs}`;
}

/** What hive notifier unpair says of the chat it forgot, and of why the bot's menu may be left there, or of no chat. */
export function unpaired(forgotten: Awaited<ReturnType<typeof unpair>>): string {
  if (forgotten === null) return "No chat is paired, so none was forgotten.";
  const { chat, menuLeft } = forgotten;
  const left = menuLeft === null ? "" : `\nIts menu may still list the bot's commands, since hive couldn't take that away: ${menuLeft} To try again, pair the chat and unpair it again.`;
  return `The chat ${chat} is no longer paired. To pair one again:\n  ${HIVE} notifier pair${left}`;
}

/** hive notifier threads on: switches the bot's threads on, for hive alone to open, and says so once both are. */
export async function switchThreads(): Promise<void> {
  await threadsOn();
  say("Threads are on for the bot, and only hive opens them.");
}

/** Has the notifier start by itself from now on. */
export async function addNotifier(): Promise<void> {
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

/** Has hive remote start by itself from now on. */
export async function addRemote(): Promise<void> {
  const before = remoteOf();
  const { starts, log } = await installKind("remote", [], "after an error");
  const goesOn = before !== null && remoteOf()?.pid === before.pid; // As with the dispatcher.
  const again = "again each time that it crashes or ends with an error";
  const how =
    goesOn ? `A hive remote runs already on this computer, so that one goes on. From the next login, hive remote starts by itself, and ${again}.`
    : starts === "now" ? "The hive remote has started, and starts again at each login and each time that it crashes or ends with an error."
    : `Nobody is signed in on this computer's screen, so hive remote starts at the next login, and ${again}.`;
  say(`${how} ${afterInstall("remote", log)}`);
}

/** How other computers can take runs from the dispatcher at `port`, which listens only on `address`, and on HOST alone when that is null. */
function othersAt(port: number, address: string | null): string {
  if (address === HOST) return `. It listens on ${HOST} alone, so no other computer can take any.`;
  if (address === null) return `. It listens on ${HOST} alone, so no other computer can reach it. For other computers to take runs too, put an IP address of this one, such as its Tailscale address, in ${addressFile()}, and start the dispatcher again.`;
  const and = ", and as many on each computer that runs hive worker";
  return `${and} ${withPort(address, port)}. It listens on that address alone, and on ${HOST} for this computer.`;
}

/** An IP address with a port after it, as in a URL. */
function withPort(address: string, port: number): string {
  return `${isIPv6(address) ? `[${address}]` : address}:${port}`;
}

/** What crosses the network between the dispatcher and a worker, in a warning. */
const WORKERS_SEND = "the workers' token and your code";

/** The warning that others may read `what`, which crosses the network of `address`. `again` is what has the server that listens there take up another. */
function unencrypted(address: string, what: string, again: string): string {
  return `${crossing(address, what)} Others on that network may read them. Put this computer's Tailscale address in ${addressFile()} instead, and ${again}.`;
}

/** How the warning of the dispatcher, that of a worker and that of hive remote begin. */
function crossing(where: string, what: string): string {
  return `Warning: ${what} cross the network of ${where} unencrypted, unless something else encrypts it, such as a VPN.`;
}

/** Warns whoever sets up a worker when the network of the dispatcher's `host` may not encrypt, or hive can't tell. */
async function warnOfNetwork(host: string): Promise<void> {
  const found = await unsafeAddressOf(host);
  const advice = "Have the dispatcher listen on its computer's Tailscale address instead, and give this worker that one.";
  if ("why" in found) complain(`Warning: hive can't tell whether the network of ${host} encrypts what crosses it, since the name can't be looked up: ${found.why}. ${advice}`);
  else if (found.address !== null) complain(`${crossing(found.address === host ? host : `${host} (${found.address})`, WORKERS_SEND)} Others on that network may read them, or answer in the dispatcher's place and run commands on this computer. ${advice}`);
}

/** Takes runs from the dispatcher at `address` until it is stopped, and then until its tests have stopped. Once it has updated its hive, it starts again with that. */
export async function worker(address: string, given?: string): Promise<void> {
  const { at, name } = workerIn(address, given);
  const hive = ownCode();
  await untilStopped(async (stop) => {
    await warnOfNetwork(at.host); // Here and not in work, which asks for one run after another.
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

/** Whether systemd is to run the worker, and not launchd. HIVE_SYSTEM says which system this is in place of the real one, so that the tests of both run on either. */
function onLinux(): boolean {
  const { HIVE_SYSTEM: given } = process.env;
  return (given === "darwin" || given === "linux" ? given : process.platform) === "linux";
}

/** Has the worker start by itself from now on. With no name given, it looks up its hostname at each start. */
export async function addWorker(address: string, given?: string): Promise<void> {
  const { at, name } = workerIn(address, given);
  await warnOfNetwork(at.host);
  const args = [address, ...(given === undefined ? [] : [given])];
  if (onLinux()) {
    endWhenRented(THIS_HIVE);
    const { log, atBoot } = installWorker(args);
    const how =
      atBoot ? `The worker ${name} has started, and starts again at each boot and each time that it ends. `
      : `The worker ${name} has started, and starts again each time that it ends, but only while you are signed in. For it to start at boot, run: sudo loginctl enable-linger ${userInfo().username}\n`;
    say(`${how}${afterInstall("worker", log)}`);
    return;
  }
  const { starts, log } = await installKind("worker", args, "always");
  const how =
    starts === "now" ? `The worker ${name} has started, and starts again at each login and each time that it ends.`
    : `Nobody is signed in on this computer's screen, so the worker ${name} starts at the next login, and again each time that it ends.`;
  say(`${how} ${afterInstall("worker", log)}`);
}

/** Has the dispatcher start by itself from now on. */
export async function addDispatcher(): Promise<void> {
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

export async function removeKind(kind: Kind): Promise<void> {
  if (kind === "worker" && onLinux()) uninstallWorker();
  else await uninstallKind(kind);
  const goesOn = (kind === "dispatcher" && dispatcherOf() !== null) || (kind === "notifier" && notifierOf() !== null) || (kind === "remote" && remoteOf() !== null);
  say(goesOn ? `The ${calledIn(kind)} doesn't start by itself any more. One that launchd didn't start still runs, and goes on.` : `The ${calledIn(kind)} has stopped, and doesn't start by itself any more.`);
}

/** Has a watch start at login for the repo of each folder, and for every repo of the space of each that is a space's folder, or for none when one of them can't have it. A link of a space that hive can't use is passed over, and it says why. */
export function addWatches(folders: string[]): void {
  const spaces = new Map<string, Refused[]>();
  const named = folders.flatMap((folder) => {
    const its = checkoutOf(folder) === null ? spaceIn(folder, "Nothing is installed") : null;
    if (its === null) return [folder];
    if (its.repos.length === 0) throw new HiveError(`Nothing is installed, since the space ${its.space} has no repo.`);
    spaces.set(its.space, its.refused);
    return its.repos;
  });
  const repos = reposOf(named, "Nothing is installed", "the watch runs there");
  const logs = installWatches(repos);
  const later = [...spaces].map(([space, refused]) => {
    const passed = refused.map((one) => `\n${passedOver(space, one)} Run this again after that, unless its repo has a watch by then.`);
    return `\nA repo that is added to the space ${path.basename(space)} later gets no watch by this. Run this again then.${passed.join("")}`;
  }).join("");
  say(`From the next login on, a watch starts at each login for each of these repos. What it says goes to the file after it:\n${repos.map((repo, i) => `  ${repo}: ${logs[i]}`).join("\n")}\nNone was started now. To start one before that, run ${HIVE} watch in the repo. To have them start at login no more:\n  ${HIVE} uninstall watch ${repos.map((repo) => `"${repo}"`).join(" ")}${later}`);
}

/** That a link of the space in `space` is passed over, and why. It says nothing of the watch of its repo, which can have come or gone by another folder of that repo. */
function passedOver(space: string, { link, why }: Refused): string {
  return `repos/${link} of the space ${path.basename(space)} is passed over, since hive can't use that link: ${why}`;
}

/** What allReposOfSpace gives for `folder`. When the spaces can't be read, it throws a HiveError that says so after `so`, which is what comes of that. */
function spaceIn(folder: string, so: string): ReturnType<typeof allReposOfSpace> {
  try {
    return allReposOfSpace(folder);
  } catch (error) {
    if (!(error instanceof SpacesUnread)) throw error;
    throw new HiveError(`${so}, since hive can't tell which repos ${path.resolve(folder)} stands for: ${error.why}`);
  }
}

/** Has no watch start at login any more for the repo of each folder, and for every repo that has one of the space of each that is a space's folder, or for any when there is no folder. A link of a space that hive can't use is passed over, and it says why. */
export function removeWatches(folders: string[]): void {
  const found = folders.map(watchedBy);
  const repos = [...new Set(found.flatMap(({ watched }) => watched))];
  const passed = [...new Set(found.flatMap(({ passed }) => passed))];
  uninstallWatches(repos); // With no repo it removes every watch, so watchedBy never gives none.
  say([
    repos.length === 0 ? "No watch starts at login any more." : `No watch starts at login any more for:\n${repos.map((repo) => `  ${repo}`).join("\n")}`,
    "One that runs now goes on until you stop it.",
    ...passed,
  ].join("\n"));
}

/** What hive uninstall watch removes for `folder`: in `watched` the main folders of the repos whose watches go, which are never none: its repo's, or for a space's folder those of the space's repos that have a watch. `passed` says of each link of the space that hive can't use that it is passed over. It throws when the space has no repo with a watch that it can remove. */
function watchedBy(folder: string): { watched: string[]; passed: string[] } {
  const repo = mainFolderOf(folder);
  if (repo !== null) return { watched: [repo], passed: [] };
  const gone = path.resolve(folder); // A repo's folder may have gone since, and its watch goes also when the spaces can't be read.
  const its = hasWatch(gone) ? null : spaceIn(folder, "Nothing is removed");
  if (its === null) return { watched: [gone], passed: [] };
  if (its.repos.length === 0) throw new HiveError(`Nothing is removed, since the space ${its.space} has no repo.`);
  const passed = its.refused.map((one) => `${passedOver(its.space, one)} If its repo still has a watch then, run this again.`);
  const watched = its.repos.map((one) => mainFolderOf(one) ?? one).filter(hasWatch);
  if (watched.length === 0) throw new HiveError([`No watch is installed for any ${passed.length === 0 ? "" : "other "}repo of the space ${its.space}, so nothing is removed.`, ...passed].join(" "));
  return { watched, passed };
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
  let again: boolean | void;
  try {
    again = await work(stop.signal);
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    await hearInterrupt(); // A Ctrl-C reaches the ps that it asks for its lock too, and may be all that went wrong.
    if (stop.signal.aborted) process.exit(code);
    throw error;
  }
  if (again) await startAgain(stop.signal);
  process.exit(code);
}
