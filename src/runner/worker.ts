// A worker, on the dispatcher's own computer or on another one: asks the
// dispatcher for a run of the tests, runs that with worker.sh, sends back what it
// prints and how it ended, and asks again.
//
// It has a run for as long as the dispatcher hears from it, and so sends a
// heartbeat while it has one. When the dispatcher can't be reached, that may only
// be starting again. So the tests go on, the worker keeps what they print, and it
// stops them once the dispatcher says that the run is no longer its own.
//
// When the dispatcher refuses it since its hive doesn't match, it updates its
// checkout of hive, and then ends so that it can start again with the new code.

import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import type { ClientRequest, IncomingMessage } from "node:http";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { promisify } from "node:util";
import { hasChanged } from "../git/code.ts";
import type { Code } from "../git/code.ts";
import { saidBy } from "../error.ts";
import { hiveFolder, save } from "../files.ts";
import { KEYS, keylessEnv } from "../agent/keys.ts";
import { everyTick } from "./lease.ts";
import { askOrigin } from "../git/origin.ts";
import { AREAS, IS_SHARD, LIMIT, MOST_WAITING, NOT_RUN, OTHER_HIVE, OVERDUE, OWN, PACKAGES, PICTURES, PROTOCOL, SHARD, WITHOUT, areasIn, asText, ask, shownName } from "./reach.ts";
import type { Dispatcher, Line } from "./reach.ts";
import { git } from "../git/git.ts";
import { quoted } from "../plain.ts";
import { toolsIn } from "./shown.ts";
import { noting, sandboxSettings, scriptText, unsandboxedFile } from "./tests.ts";
import { pullDefaultBranch, wrongWith } from "../git/worktree.ts";

/** How long worker.sh has to say whether this machine can take a run, in milliseconds. It is never a limit on a run. */
const CHECK_LIMIT = 30_000;

/** How long worker.sh has to say what the tests run with here, in milliseconds. It is to be well within the lease, since the dispatcher hears nothing meanwhile. */
const TOOLS_LIMIT = 10_000;

/** How long the output of a run can be silent once the run has ended, in milliseconds, before the worker goes on without its end. */
const SILENT = 2000;

/** How long until a worker that can't do runs, or can't reach the dispatcher, tries again, in milliseconds. */
const AGAIN = 5000;

/** How long until a worker that couldn't update its hive tries that again, in milliseconds. docs/tests.md, and what the worker says, name it too. */
const UPDATE_AGAIN = 60_000;

/** How long npm install has, in milliseconds. */
const INSTALL_LIMIT = 5 * 60_000;

/** How much the dispatcher is told of why hive couldn't be updated, in characters. It goes in a URL. */
const MOST_SAID = 500;

/** How long until a worker that has a run tries again to reach the dispatcher, in milliseconds. It is to be well within the lease. */
const RETRY = 1000;

/** How long the dispatcher has to answer, in milliseconds: a request that it answers at once, and one for a run, which it holds for 25 seconds. */
const ANSWERS = 10_000;
const HOLDS = 40_000;

/** The file in ~/.hive that has when the dispatcher last answered this computer's worker, in whole seconds since 1970. rent/end.sh reads it on a rented machine. */
const ANSWERED = "answered";

/** How long a worker goes on without writing that file again, in milliseconds. */
const NOTE_AGAIN = 5000;

/** What a dispatcher answers a worker with, beside a run. One that refuses it is there too. */
const OF_DISPATCHER = [204, 401, 409, 410];

/** Holds the process of a worker whose Mac is kept awake already, in its environment, so that a restart of it doesn't keep it awake twice. Another process that gets it, such as a worker that this one's tests start, isn't that one. */
const AWAKE = "HIVE_WORKER_AWAKE";

/** How long a worker that is stopped tries to tell the dispatcher, in milliseconds. */
const LEAVES = 2000;

/** How much of what the script says is kept, in characters, to say why a run couldn't start. */
const KEPT = 2000;

/** How each line starts, after the machine's name, with which worker.sh says that a run waits for its turn. */
const WAITED = "waiting for the test runs ahead of this one";

interface Worker {
  /** What the dispatcher and hive test call its machine. */
  name: string;
  /** How to reach the dispatcher now. It can throw. */
  reach: () => Dispatcher;
  /** Told how the worker stands, each time that changes. */
  say: (text: string) => void;
  stop: AbortSignal;
  /** The hive that it runs, which it updates when the dispatcher's doesn't match, or null when that is in no checkout of its own, so that it can't. A worker with none here, as the dispatcher's own, never does. */
  hive?: Code | null;
}

/**
 * Keeps this Mac from falling asleep by idling until this process has ended,
 * also when it is killed. It is for hive worker only, and so not in work, which
 * the dispatcher's own computer has too. That one is kept awake by worker.sh,
 * for as long as a run goes on. A worker that starts again after an update is
 * the same process, which the first one still keeps awake, so it starts no second.
 */
export function keepAwake(): void {
  const own = String(process.pid);
  if (process.env[AWAKE] === own) return;
  process.env[AWAKE] = own; // The restart keeps the environment.
  spawn("caffeinate", ["-i", "-w", own], { stdio: "ignore" }).on("error", () => {}); // Only a Mac has it.
}

/**
 * Does one run after another until `stop`, and then until the tests have
 * stopped. Its run goes back in the queue then. It also ends once it has updated
 * its hive, and gives back whether it is to start again for that. It tries again
 * after `again` milliseconds, and to update its hive after `update`.
 */
export async function work({ name, reach, say, stop, hive }: Worker, { again = AGAIN, update = UPDATE_AGAIN } = {}): Promise<boolean> {
  if (stop.aborted) return false;
  const self = { worker: name, id: randomUUID(), version: String(PROTOCOL) };
  /** What the tests run with here, as it was last read, or "" when that isn't known. */
  let tools = "";
  /** Lets go of the run that it has or asks for. */
  let drop = () => {};
  const leave = async () => {
    try {
      const request = ask(reach(), "POST", "/leave", self, AbortSignal.timeout(LEAVES));
      request.end();
      (await answerTo(request)).resume();
    } catch {
      // It can't be reached, and sees that this worker is gone.
    }
  };
  // The dispatcher is told first, so that it knows why the connection closes.
  const left = once(stop, "abort").then(leave).then(() => drop());

  const onAnswer = name === OWN ? () => {} : noteAnswers(); // The dispatcher's own computer has no use for the note.
  let said = "";
  const tell = (text: string) => {
    if (text !== said) say(text);
    said = text;
  };
  /** Tells the dispatcher how this worker stands, and gives back why that refuses it, or null. */
  const greet = async (unable: string | null) => {
    const request = ask(reach(), "GET", "/work", { ...self, tools, ...(unable === null ? {} : { unable }) }, AbortSignal.any([stop, AbortSignal.timeout(ANSWERS)]));
    request.end();
    const answer = await answerTo(request);
    onAnswer(answer);
    return refusal(answer);
  };
  /** Whether it got a run when it last asked for one. */
  let hadRun = false as boolean;
  /** Asks for a run and does it. Gives back whether all went well, so that it can ask again at once. */
  const takeRun = async () => {
    hadRun = false;
    const held = new AbortController();
    drop = () => held.abort();
    const limit = setTimeout(drop, HOLDS);
    let letGo = () => {};
    try {
      const request = ask(reach(), "GET", "/work", { ...self, tools, ready: "yes" }, held.signal);
      request.end();
      const answer = await answerTo(request);
      onAnswer(answer);
      clearTimeout(limit);
      const { "x-take": take, "x-lease": lease, "x-checkout": checkout, [AREAS]: areas = "", [SHARD]: given = "", [WITHOUT]: without = "", [PACKAGES]: packages = "", [PICTURES]: pictures } = answer.headers as Record<string, string | undefined>;
      const shard = IS_SHARD.test(given) ? given : ""; // The dispatcher sends no other.
      if (take === undefined) return (await refusal(answer)) === null;
      hadRun = true;
      const toTell = openToTell(reach, take, held);
      const onReach = (why: string | null) => tell(why === null ? "The dispatcher is there again." : `The dispatcher can't be reached: ${why}\nThe tests go on, and what they print is kept until it is there again.`);
      letGo = keepLease({ reach, take, lease: Number(lease), toTell, lost: drop, onReach, onAnswer }); // From now on, since a large checkout can take longer than the lease to get here.
      const files = Buffer.concat((await answer.toArray()) as Buffer[]);
      if (stop.aborted) return true; // The run has gone back.
      const run = () => runTests({ name, files, areas: areasIn(decodeURIComponent(areas)), shard, without: areasIn(decodeURIComponent(without)), packages, pictures: pictures === "yes", toTell, held, stop });
      const why = await (name === OWN ? noting(decodeURIComponent(checkout!), run) : run());
      if (why !== null) say(`A run couldn't start here: ${why}`);
      return why === null;
    } finally {
      clearTimeout(limit);
      letGo();
    }
  };

  /** The update of hive that goes on now. The worker goes on telling the dispatcher that it is there meanwhile. */
  let updating = null as Promise<void> | null;
  let isUpdated = false as boolean;
  /** Why the last update came to nothing, or null when none was tried since the hives last matched. */
  let stale = null as string | null;
  /** When the next one can start. */
  let next = 0;
  const startUpdate = (own: Code | null) =>
    whyNotUpdated(own, stop).then((why) => {
      [updating, isUpdated, stale, next] = [null, why === null, why, Date.now() + update];
    });

  // Once it is stopped, the dispatcher hears nothing more from it, or would take it for a worker that is there.
  for (let isFine = false; !stop.aborted && !isUpdated; ) {
    const why: string[] = [];
    let then = "Trying again until it works.";
    let isStale = false;
    try {
      if (!isFine) {
        const unable = await whyUnable(name, stop);
        if (stop.aborted) break;
        tools = unable === null ? await toolsHere(name, stop) : "";
        if (stop.aborted) break;
        if (unable !== null) why.push(`This machine can't run the tests: ${unable}`);
        const all = [unable, stale].filter((one) => one !== null);
        const refused = await greet(all.length === 0 ? null : all.join(" "));
        if (stop.aborted) break;
        isStale = hive !== undefined && refused?.isOther === true;
        if (isStale) {
          why.push("The dispatcher refuses this machine, since its hive doesn't match the dispatcher's.");
          then = stale === null ? "Updating hive here, and then this worker starts again." : `${stale}\nTrying that again about once a minute until it works.`;
        } else if (refused !== null) why.push(refused.why);
        else {
          [stale, next] = [null, 0];
          if (updating !== null) why.push("hive is still being updated here, and this worker takes no runs meanwhile.");
        }
      }
      if (why.length === 0) {
        if (!isFine) tell(`Taking runs of the tests, as ${name}.${sandboxNote()} Stop it with Ctrl-C, which stops its tests too, and gives its run back.`);
        isFine = await takeRun();
        if (isFine && hadRun && !stop.aborted) tools = await toolsHere(name, stop); // Someone may have updated one of them meanwhile.
        continue;
      }
    } catch (error) {
      why.push(`The dispatcher can't be reached: ${whyUnreached(error)}`);
    }
    isFine = false;
    if (stop.aborted) break;
    tell(`${why.join("\n")}\n${then}`);
    if (isStale && updating === null && Date.now() >= next) updating = startUpdate(hive!);
    await Promise.race([wait(again, undefined, { signal: stop }).catch(() => {}), ...(updating === null ? [] : [updating])]);
  }
  if (isUpdated && !stop.aborted) {
    say("hive is updated here, so this worker starts again.");
    await leave(); // Or the dispatcher would take the next one for another worker with this name.
    if (!stop.aborted) return true;
  }
  await left;
  return false;
}

/** Brings the hive that this worker runs up to origin's default branch, with its packages. Gives back null once there is other code to start again with, and otherwise why not, in one line. It never fails. */
async function whyNotUpdated(hive: Code | null, stop: AbortSignal): Promise<string | null> {
  const cannot = (why: string) => `hive can't be updated here: ${why}`.replace(/\s+/g, " ").trim().slice(0, MOST_SAID);
  if (hive === null) return cannot("it isn't in a git checkout of its own.");
  const { folder } = hive;
  try {
    const { branch } = askOrigin(folder);
    const on = git(folder, "branch", "--show-current");
    if (on !== branch) return cannot(`the checkout in ${folder} is on ${on || "no branch"}, and not on ${branch}.`); // A pull says so only when that branch is behind.
    await pullDefaultBranch(folder);
    // Someone may have pulled it already, or it was pulled before an npm install that failed.
    if (!hasChanged(hive)) return "This is the latest hive, so the dispatcher's may be an older one. Update hive on its computer, and it starts itself again.";
  } catch (error) {
    return cannot(wrongWith(error));
  }
  try {
    // Without --no-save, npm may rewrite package-lock.json, which would be in the way of the next pull. With --ignore-scripts, a bad update of a package runs no code just by being installed.
    await promisify(execFile)("npm", ["install", "--no-save", "--ignore-scripts"],{ cwd: folder, env: environment(), timeout: INSTALL_LIMIT, killSignal: "SIGKILL", signal: stop });
    return null;
  } catch (error) {
    if ((error as { killed?: boolean }).killed) return cannot(`npm install didn't end in ${INSTALL_LIMIT / 60_000} minutes.`);
    // The name of npm's log differs each time, and the dispatcher would take that for another reason.
    const said = saidBy(error).split("\n").filter((line) => !/^npm warn|-debug-\d+\.log/i.test(line));
    return cannot(`npm install failed: ${said.join("\n") || "it didn't say why."}`);
  }
}

function whyUnreached(error: unknown): string {
  const { name: kind, message, code } = error as NodeJS.ErrnoException;
  const gaveUp = kind === "AbortError" || kind === "TimeoutError" || code === "ABORT_ERR";
  return gaveUp ? "it doesn't answer" : message || String(code);
}

async function answerTo(request: ClientRequest): Promise<IncomingMessage> {
  const [answer] = (await once(request, "response")) as [IncomingMessage];
  return answer;
}

/** Gives back what is to be called with each answer. It notes in ANSWERED when a dispatcher last gave one, though not each time when they come one after another. */
function noteAnswers(): (answer: IncomingMessage) => void {
  let noted = -Infinity;
  return ({ statusCode, headers }) => {
    const now = performance.now(); // The clock may be set back.
    if (now - noted < NOTE_AGAIN || (headers["x-take"] === undefined && !OF_DISPATCHER.includes(statusCode!))) return;
    try {
      save(path.join(hiveFolder(), ANSWERED), `${Math.floor(Date.now() / 1000)}\n`);
      noted = now;
    } catch {
      // Such as on a full disk. The runs go on without the note, and the next answer tries again.
    }
  };
}

interface Refusal {
  why: string;
  /** The reason is that its hive doesn't match the dispatcher's. */
  isOther: boolean;
}

/** Why the dispatcher refuses this worker, or null when it doesn't. */
async function refusal(answer: IncomingMessage): Promise<Refusal | null> {
  const said = Buffer.concat((await answer.toArray()) as Buffer[]).toString();
  const refused = (why: string) => ({ why, isOther: false });
  if (answer.statusCode === 204) return null;
  if (answer.statusCode === 401) return refused("The dispatcher refuses this machine, whose token in ~/.hive/dispatcher/token is missing or wrong. Copy that file from the dispatcher's computer.");
  if (answer.statusCode === 409) return { why: `The dispatcher refuses this machine: ${said}`, isOther: answer.headers[OTHER_HIVE] === "yes" };
  return refused(`What answers there isn't a dispatcher that this hive knows. It answered with ${answer.statusCode}.`);
}

/** Why this machine can't run any tests, or null when it can. What it gives says nothing once `stop` has ended it. */
async function whyUnable(name: string, stop: AbortSignal): Promise<string | null> {
  const shown = shownName(name); // Read once, since whyNot looks for the one that the script has.
  try {
    await promisify(execFile)("bash", ["-c", runScript(), "hive", shown, "check"], { timeout: CHECK_LIMIT, env: environment(), signal: stop });
    return null;
  } catch (error) {
    return whyNot(error, shown);
  }
}

/** What the tests run with here, in one line, as worker.sh says it, or "" when it can't, or isn't done in time. That doesn't keep the machine from taking runs. */
async function toolsHere(name: string, stop: AbortSignal): Promise<string> {
  try {
    const { stdout } = await promisify(execFile)("bash", ["-c", runScript(), "hive", shownName(name), "tools"], { timeout: TOOLS_LIMIT, env: environment(), signal: stop });
    return toolsIn(stdout.trimEnd().split("\n").at(-1)!);
  } catch {
    return "";
  }
}

/** Why this machine, which the script was told is called `name`, can't take any run, from how worker.sh failed. */
function whyNot(error: unknown, name: string): string {
  if ((error as { killed?: boolean }).killed) return `it gave no answer in ${CHECK_LIMIT / 1000} seconds`;
  // What the script says starts with the machine's name. That it waited for its turn before is no reason. When it couldn't run at all, why comes last.
  const said = saidBy(error).split("\n");
  return said.find((line) => line.startsWith(`${name}: `) && !line.startsWith(`${name}: ${WAITED}`))?.slice(`${name}: `.length) ?? said.at(-1)!;
}

/** The text of worker.sh, with the functions it uses, the options for env that keep hive's keys from the tests, since the login shell that they run in may set those again, and the sandbox for the tests with the checkout of hive that it keeps them from. The secrets for agents, whose names it can't list, worker.sh takes out itself. */
export function runScript(): string {
  const keyless = `keyless='${KEYS.map((name) => `-u ${name}`).join(" ")}'\n`;
  return keyless + sandboxSettings() + scriptText("overdue.sh") + scriptText("sandbox.sh") + scriptText("worker.sh");
}

/** The three places by which worker.sh tells how the tests run here. */
interface Places {
  /** What it runs them in on a Mac. */
  sandbox: string;
  /** The mark that rent/image.sh leaves, with the name of the tests' user. */
  mark: string;
  /** The file with which the owner lets them run where there is neither. */
  file: string;
}

const placesHere = (): Places => ({ sandbox: "/usr/bin/sandbox-exec", mark: "/etc/hive-tests-user", file: unsandboxedFile() });

/** What a worker says at its start when only the owner's file lets its tests run, with all of its user's rights, and otherwise nothing. That is also nothing where the mark names the worker's own user, as in the runs of hive's own tests, though they have that user's rights then too. */
export function sandboxNote({ sandbox, mark, file }: Places = placesHere()): string {
  return existsSync(sandbox) || existsSync(mark) || !existsSync(file) ? "" : " Its tests aren't sandboxed, since this computer has no sandbox-exec and has the file ~/.hive/unsandboxed-tests.";
}

/** What the tests and npm get of this process's environment. They get none of hive's keys and no secret for agents, since they could print them, nor what reaches GitHub. AWAKE is for this process alone. */
function environment(): NodeJS.ProcessEnv {
  return { ...keylessEnv(), [AWAKE]: undefined, GH_TOKEN: undefined, GITHUB_TOKEN: undefined, SSH_AUTH_SOCK: undefined };
}

interface Lease {
  reach: Worker["reach"];
  take: string;
  /** How long the dispatcher waits for a heartbeat, in milliseconds. */
  lease: number;
  toTell: ToTell;
  /** Called when the dispatcher says that this worker no longer has the run. */
  lost: () => void;
  /** Called with why the dispatcher can't be reached, and with null once it can be again. */
  onReach: (why: string | null) => void;
  /** Called with each answer. */
  onAnswer: (answer: IncomingMessage) => void;
}

/** Sends heartbeats for the run until the function it gives back is called. */
function keepLease({ reach, take, lease, toTell, lost, onReach, onAnswer }: Lease): () => void {
  let asked = Date.now();
  let isAsking = false;
  let isReached = true;
  let isDone = false;
  const note = (why: string | null) => {
    if (isDone || isReached === (why === null)) return;
    isReached = why === null;
    onReach(why);
  };
  const stopTicking = everyTick(lease, (slept) => {
    const now = Date.now();
    if (isAsking || (!slept && now - asked < Math.min(lease / 3, isReached ? Infinity : RETRY))) return;
    asked = now;
    try {
      const request = ask(reach(), "POST", `/takes/${take}/heartbeat`, toTell.isOver() ? { over: "yes" } : {}, AbortSignal.timeout(lease / 3));
      isAsking = true;
      request.on("close", () => (isAsking = false));
      request.on("error", (error) => note(whyUnreached(error)));
      request.on("response", (answer) => {
        answer.on("error", () => {}).resume();
        onAnswer(answer);
        if (answer.statusCode === 410) return lost();
        if (answer.statusCode !== 204) return note(`it answers with ${answer.statusCode}`);
        note(null);
        toTell.has(Number(answer.headers["x-got"]));
      });
      request.end();
    } catch (error) {
      note(whyUnreached(error));
    }
  });
  return () => {
    isDone = true;
    stopTicking();
  };
}

/** What a worker has to tell of its run, each line of which is kept until the dispatcher is known to have it. */
interface ToTell {
  /** Begins to send it. It goes on until the worker no longer has the run, and tries again when the connection breaks. */
  open: () => void;
  add: (line: Line) => void;
  /** Adds the last line, and waits until the dispatcher has it all, or the worker no longer has the run. */
  finish: (line: Line) => Promise<void>;
  /** The last line is there. */
  isOver: () => boolean;
  /** The dispatcher has so many of the lines. */
  has: (count: number) => void;
  /** So much is kept that the tests are to wait. */
  isFull: () => boolean;
  /** Calls it each time that it may no longer be full. */
  onRoom: (call: () => void) => void;
}

function openToTell(reach: Worker["reach"], take: string, held: AbortController): ToTell {
  const { signal } = held;
  const lines: string[] = [];
  /** The number of the first one in `lines`, and of the next one to send. */
  let first = 0;
  let next = 0;
  let size = 0;
  let isOver = false;
  let output: ClientRequest | null = null;
  let isBlocked = false;
  let room = () => {};

  const send = () => {
    if (output === null) return;
    for (; !isBlocked && next < first + lines.length; next++) isBlocked = !output.write(lines[next - first]!);
    if (isOver && next === first + lines.length && !output.writableEnded) output.end();
  };
  const connect = () => {
    if (signal.aborted) return;
    const again = () => void wait(RETRY).then(connect);
    let request: ClientRequest;
    try {
      request = ask(reach(), "POST", `/takes/${take}/output`, { from: String(first), ...(isOver ? { over: "yes" } : {}) }, signal);
    } catch {
      return again(); // Such as when the dispatcher of this computer isn't there.
    }
    const isBroken = () => {
      if (output !== request) return;
      output = null;
      request.destroy();
      again();
    };
    request.on("response", (answer) => {
      answer.on("error", () => {}).resume();
      if (answer.statusCode === 204 || answer.statusCode === 410) held.abort(); // It has it all, or no one wants the run of this worker any more.
      else isBroken();
    });
    request.on("error", isBroken);
    request.on("close", isBroken);
    request.on("drain", () => {
      if (output !== request) return;
      isBlocked = false;
      send();
    });
    [output, next, isBlocked] = [request, first, false];
    request.flushHeaders(); // Or the dispatcher would only hear of it, and could only answer, once the tests print something.
    send();
  };
  const add = (line: Line) => {
    if (signal.aborted) return;
    const text = asText(line);
    lines.push(text);
    size += text.length;
    send();
  };
  return {
    open: connect,
    add,
    finish: async (line) => {
      if (signal.aborted) return;
      isOver = true;
      add(line);
      if (!signal.aborted) await once(signal, "abort");
    },
    isOver: () => isOver,
    has: (count) => {
      const gone = lines.splice(0, Math.max(0, Math.min(count, next) - first)); // Those that this connection is still to send again are counted there.
      first += gone.length;
      for (const { length } of gone) size -= length;
      if (gone.length > 0 && size <= MOST_WAITING) room();
    },
    isFull: () => size > MOST_WAITING,
    onRoom: (call) => (room = call),
  };
}

interface Work {
  name: string;
  files: Buffer;
  /** The areas of the tests to run, or none for all of them. */
  areas: string[];
  /** The shard to run of `areas`, or of all the tests with none, such as 2/4, or "" for no shard. */
  shard: string;
  /** The areas that the tests are to leave out, or none. */
  without: string[];
  /** The apt packages that the tests need, with a space between them, or "" for none. */
  packages: string;
  /** Whether the tests get a folder for pictures, which are to come back. */
  pictures: boolean;
  toTell: ToTell;
  /** Aborted once the worker no longer has the run. */
  held: AbortController;
  stop: AbortSignal;
}

/** Runs them to their end, or until the worker no longer has the run or is stopped. Gives back why the run couldn't start, or else null. */
async function runTests({ name, files, areas, shard, without, packages, pictures, toTell, held, stop }: Work): Promise<string | null> {
  const { signal } = held;
  toTell.open();

  const shown = shownName(name); // Read once, as in whyUnable.
  // Detached, so that Ctrl-C doesn't reach it. It would end then, as if the tests had failed. The shard, the areas to leave out, the packages and whether pictures come back are in the script's text, and in no variable that the tests could get.
  const script = spawn("bash", ["-c", `shard=${shard}\nwithout=${quoted(without.join(" "))}\npackages=${quoted(packages)}\npictures=${pictures ? "yes" : ""}\n${runScript()}`, "hive", shown, "run", ...areas], { stdio: ["pipe", "pipe", "pipe"], detached: true, env: environment() });
  const cancel = () => script.stdin.destroy(); // The script stops the tests then, as it does when this process is killed.
  script.stdin.on("error", () => {}); // It may end without reading it all. How it ended says why.
  script.stdin.write(`${files.length}\n`);
  script.stdin.write(files);

  const printed = [script.stdout, script.stderr];
  let heard = Date.now();
  let full = false;
  let complaint = "";
  const goOn = () => {
    full = false;
    heard = Date.now();
    for (const stream of printed) stream.resume();
  };
  const pass = (line: Line) => {
    heard = Date.now();
    toTell.add(line);
    if (signal.aborted || !toTell.isFull()) return;
    full = true; // The dispatcher is slower than the tests, or hasn't been there for long.
    for (const stream of printed) stream.pause();
  };
  script.stdout.on("data", (chunk: Buffer) => pass({ out: chunk.toString("base64") }));
  script.stderr.on("data", (chunk: Buffer) => {
    complaint = (complaint + chunk).slice(-KEPT);
    pass({ err: chunk.toString("base64") });
  });
  toTell.onRoom(goOn);
  let isLate = false;
  const limit = setTimeout(() => {
    isLate = true;
    cancel();
  }, LIMIT); // The dispatcher ends it then, but may not be there.
  const onLost = () => {
    cancel();
    goOn();
  };
  signal.addEventListener("abort", onLost);
  stop.addEventListener("abort", cancel);
  if (signal.aborted) onLost();
  if (stop.aborted) cancel();

  const closed = once(script, "close").then(() => true);
  const [code, endedBy] = (await once(script, "exit")) as [number | null, NodeJS.Signals | null];
  // A process that the tests left can hold the output open for good, and the other runs aren't to wait for that.
  while (!(await Promise.race([closed, wait(SILENT / 4, false)]))) if (!full && Date.now() - heard > SILENT) break;
  for (const stream of printed) stream.destroy();
  stop.removeEventListener("abort", cancel);
  clearTimeout(limit);
  if (signal.aborted || stop.aborted) return null; // How the tests ended says nothing.
  if (isLate) { // Nor does it here. The dispatcher has the run as timed out as soon as it is there.
    await once(signal, "abort");
    return null;
  }
  const why = code === NOT_RUN ? whyNot({ stderr: complaint }, shown) : null;
  await toTell.finish(why !== null ? { unstarted: why } : code === null ? { failed: `What ran the tests was ended by ${endedBy}.` } : code === OVERDUE ? { code: 1, overdue: true } : { code });
  return why;
}
