// What the tests of the dispatcher-*.test.ts and machine-held*.test.ts files
// share. It calls no test() itself: test/count.ts loads it once for all of them.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { save } from "../../src/files.ts";
import { lock } from "../../src/lock.ts";
import { noteRoutine } from "../../src/routine/routine-note.ts";
import { DISPATCHING, HOST, OWN, dispatcherFile } from "../../src/runner/reach.ts";
import type { Line } from "../../src/runner/reach.ts";
import { TAKES, finish, letEnd, otherComputer, ownHome, portOf, startNamed, startWorker, tokenOf, until } from "../dispatching.ts";
import type { Computer, Dispatching, Named } from "../dispatching.ts";
import { SAYS_VERSION } from "../fake-claude.ts";
import { remember } from "../leftovers.ts";

/** A test that fails when it isn't done in time. Each one here waits for other processes, and one that never did what it waits for would hold up the whole run. */
export { test } from "../dispatching.ts";

export const MINUTE = 60_000;

/** Starts a run for each name, and what it said without the lines on its turn: they are in test/dispatching.ts, where the purge tests use them too. */
export { butTurns, startAll } from "../dispatching.ts";

/** Says that the dispatcher's own worker and one called mini are free, and that no run waits. */
export const TWO_FREE = (answer: ServerResponse) => answer.writeHead(200).end(JSON.stringify({ workers: [{ name: "mini", state: "idle", why: null, since: 5, checkout: null }], waiting: [] }));

/** Has this process pass for the dispatcher, in a home folder of its own, where it sends `begins` as the start of each answer, when there is one, and then does `then`. `headers` has what else is in the answer to a request. A worker that only says how it stands is heard, and `state` answers who asks how the machines stand. */
export async function standIn(t: TestContext, begins: string | null, then: (answer: ServerResponse, request: IncomingMessage) => void, headers: (request: IncomingMessage) => Record<string, string> = () => ({}), state = TWO_FREE): Promise<void> {
  const home = ownHome(t, "exit 0");
  mkdirSync(path.join(home, ".hive/dispatcher"), { recursive: true });
  t.after(lock(dispatcherFile("lock"), DISPATCHING)!);
  const server = createServer((request, answer) => {
    request.resume().on("end", () => {
      if (request.url!.startsWith("/work?") && !request.url!.includes("ready=")) return void answer.writeHead(204).end();
      if (request.method === "GET" && request.url!.split("?")[0] === "/state") return void state(answer);
      if (begins !== null) answer.writeHead(200, { "x-take": "1", "x-lease": "30000", "x-checkout": "here", ...headers(request) }).write(begins);
      then(answer, request);
    });
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  await once(server.listen(0, HOST), "listening");
  writeFileSync(dispatcherFile("token"), "a token");
  writeFileSync(dispatcherFile("port"), String((server.address() as AddressInfo).port));
}

/** The 8 bytes that each PNG starts with, as bytes and as the sh of the tests prints them. */
export const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const SIGN = "printf '\\211PNG\\r\\n\\032\\n'";

/** A small PNG, as far as hive looks, with a text in it that tells it from others. */
export const png = (text: string) => Buffer.concat([SIGNATURE, Buffer.from(text)]);

/** What a run of a stand-in dispatcher is told by its worker. */
export const out = (bytes: string | Buffer): Line => ({ out: base64(bytes) });
export const base64 = (text: string | Buffer) => Buffer.from(text).toString("base64");

/** A picture as worker.sh sends it, with the size that it has unless another is given. */
export function sent(name: string, bytes: Buffer, size = bytes.length): Line[] {
  const pieces = Array.from({ length: Math.ceil(bytes.length / 2250) }, (_, i) => bytes.subarray(i * 2250, (i + 1) * 2250));
  const marks = pieces.map((piece) => `\x1epiece\n${base64(name)}\n${base64(piece)}\n\x1e`);
  const lines = Array.from({ length: Math.ceil(marks.length / 20) }, (_, i) => out(marks.slice(i * 20, (i + 1) * 20).join("")));
  return [out(`\x1epicture\n${base64(name)} ${size}\n\x1e`), ...lines];
}

/** Where the pictures of the tests are in a checkout. */
export const screensOf = (checkout: string) => path.join(checkout, ".hive-screens");

/** What hive test says of pictures, one line after another. */
export const saidOf = (said: string) => said.split("\n").filter((line) => /picture|^And \d+ more file|^Nor could those of/.test(line));

/** The files of an earlier run that withOlder puts in the checkout, each with the text old. */
export const OLDER = ["old.png", "run.json"];

/** Puts pictures of an earlier run in the checkout, and gives that back. */
export function withOlder(checkout: string): string {
  mkdirSync(screensOf(checkout));
  for (const name of OLDER) writeFileSync(path.join(screensOf(checkout), name), "old");
  return checkout;
}

/** Notes that `checkout` is of the routine flaky-tests, as hive do does, whose report is in `home`. */
export function ofRoutine(home: string, checkout: string): void {
  const kept = path.join(home, "kept");
  mkdirSync(kept);
  noteRoutine(checkout, { name: "flaky-tests", kept });
}

/** Puts in `folder` a holder that names this process, which goes on while the test does. */
export function holdIn(folder: string): void {
  spawnSync("sh", ["-c", `echo "$0 $(LC_ALL=C TZ=UTC ps -o lstart= -p "$0")" > holder`, String(process.pid)], { cwd: folder });
}

/**
 * A just whose tests end with 7 before any has started, and note the name of
 * their checkout in the file "runs" of the home folder. Files there change that:
 * with "holds" they first wait for "go", with "passes" they pass, and with
 * "reports" they report a test that failed.
 */
export const FAILS = `${SAYS_VERSION}cat name >> "$HOME/runs"; echo >> "$HOME/runs"
[ ! -e "$HOME/holds" ] || until [ -e "$HOME/go" ]; do sleep 0.05; done
[ ! -e "$HOME/passes" ] || exit 0
[ ! -e "$HOME/reports" ] || echo "failed one" >> "$HIVE_TESTS_REPORT"
echo "this just is too old"
exit 7`;

export const put = (home: string, name: string) => writeFileSync(path.join(home, name), "");
export const take = (home: string, name: string) => rmSync(path.join(home, name));

/** The names of the checkouts whose tests began there with FAILS, in order. */
export const ranOn = (home: string) => linesIn(path.join(home, "runs"));

/** The names in one of the dispatcher's files of machines, in that home folder. */
export const namesOf = (home: string, file: "held" | "off") => linesIn(path.join(home, ".hive/dispatcher", file));

const linesIn = (file: string) => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : []);

export const WHY = "The tests failed on mini before any test started, and mini hasn't shown yet that it can run tests";
export const BACK = `${WHY}, so the run goes back in the queue.\n`;

/** What the dispatcher says in its terminal when it holds that machine. */
export const heldLine = (name: string) => `${name}: gets no more runs: 2 runs failed on it before any test started, and none has shown that it can run tests. Once it is put right, run hive machine on ${name}.\n`;

export const REASON = "2 runs failed on it before any test started";
export const UNABLE = `can't run the tests: ${REASON}`;

export const NO_TOKEN = "The dispatcher refuses this machine, whose token in ~/.hive/dispatcher/token is missing or wrong.";

export const NAME_TAKEN = "the dispatcher's own computer has this name, in its ~/.hive/name. Give this worker another, after the address.";

/** Names the dispatcher's own computer. */
export const nameThisMac = (name: string) => writeFileSync(path.join(process.env.HOME!, ".hive/name"), `${name}\n`);

/** Switches the dispatcher's own computer off, which the dispatcher reads within a second. */
export const switchOff = (home: string) => save(path.join(home, ".hive/dispatcher/off"), `${OWN}\n`);

/** Starts a run called `name`, and waits until it has gone back from mini. */
export async function goesBack(t: TestContext, name: string) {
  const run = startNamed(t, name);
  await until(`${name} goes back`, () => run.said().endsWith(BACK));
  return run;
}

/** Lets all of the runs end on that computer, in whichever order it gets them, and waits until they have. */
export async function finishAll(runs: Named[], home: string): Promise<void> {
  for (const { name } of runs) letEnd(home, name);
  for (const run of runs) await finish(run, home);
}

/** Waits for as long as mini normally takes to ask for another run, once it has looked at its tools. */
export const untilAsked = () => setTimeout(1500);

/** Has a worker called mini, on another computer whose just is FAILS, join the dispatcher. `set` changes that computer before. */
export async function joins(t: TestContext, { home, said }: Pick<Dispatching, "home" | "said">, set: (mini: Computer) => void = () => {}): Promise<Computer> {
  const mini = otherComputer(t, tokenOf(home));
  mini.put("just", FAILS);
  set(mini);
  startWorker(mini, portOf(home), "mini");
  await until("mini takes runs", () => said().includes(TAKES));
  return mini;
}

/** Waits until the dispatcher has mini as gone, once its worker was killed. One that was killed before it had asked for a run has no connection that breaks, and has gone only after the lease of 30 seconds. */
export const untilGone = (said: () => string) => until("mini has gone", () => ["The connection to the worker on mini broke.\n", "The worker on mini hasn't been heard from for 30 seconds.\n"].some((line) => said().includes(line)), 60);

/** Stops the dispatcher as Ctrl-C does, and waits until it has ended. */
export async function stop({ process: dispatcher }: Pick<Dispatching, "process">): Promise<void> {
  remember();
  const ended = once(dispatcher, "exit");
  process.kill(-dispatcher.pid!, "SIGINT");
  await ended;
}
