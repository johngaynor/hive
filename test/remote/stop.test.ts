// The tool stop_card of hive remote, and the record of its calls.
// Starts hive: remote, run, stop
// Each test here has spaces in the tests' own home folder, which go when it ends,
// and starts a hive remote there, but for the one that gives the server a hive stop
// of its own, and the one on tokens, whose computer has a dispatcher.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { END } from "../../src/factory/factory.ts";
import { holdOf, isLocked, lockRun, readRun, runnerOf, saveRun } from "../../src/card/run-file.ts";
import type { Run } from "../../src/card/run-types.ts";
import { hiveFolder } from "../../src/files.ts";
import { fileOf } from "../../src/git/git.ts";
import { serve } from "../../src/remote/serve.ts";
import { CLI, otherComputer, test, until } from "../dispatching.ts";
import { FACTORY, inSpace, modeOf, takenOver } from "../fake-claude.ts";
import { workingClaude } from "../fake-cli.ts";
import { remember } from "../leftovers.ts";
import { aRepo, acting, getCard, handedOff, newCard, remoteFileIn, startRemote, stopCard } from "./remote-shared.ts";
import type { Remote } from "./remote-shared.ts";

/** What a test asks: a hive remote, or a server of the test's own. */
type Asked = Pick<Remote, "url" | "token" | "act" | "home">;

/** The lines of the record in that home folder. */
function actsIn(home: string): any[] {
  const file = remoteFileIn(home, "acts.jsonl");
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").slice(0, -1).map((line) => JSON.parse(line)) : [];
}

/** The result of a call of stop_card with the act token, or with the one that `remote` has when `token` says so, once it is seen that the answer has nothing that it is to leave out, nor any of `pids`, and that the call added one line to the record, which only the user can read. Gives that line too, without its time. */
async function stop(remote: Asked, args: unknown, { token = "act", pids = [] }: { token?: "act" | "first"; pids?: number[] } = {}) {
  const before = actsIn(remote.home).length;
  const start = Date.now();
  const answer = await stopCard(token === "act" ? acting(remote) : remote, args);
  for (const hidden of [homedir(), tmpdir(), remote.home, remote.token, remote.act, "hive stop", ...pids.map(String)]) assert.ok(!answer.text.includes(hidden), `${hidden} is in ${answer.text}`);
  assert.doesNotMatch(answer.text, /\bkill\b|\/repo\b/);
  const lines = actsIn(remote.home);
  assert.equal(lines.length, before + 1, "it added one line");
  assert.equal(modeOf(remoteFileIn(remote.home, "acts.jsonl")), 0o600);
  const { time, ...line } = lines.at(-1);
  assert.equal(new Date(time).toISOString(), time, "it is in UTC");
  assert.ok(Date.parse(time) >= start && Date.parse(time) <= Date.now(), time);
  return { ...answer, line };
}

/** Starts a card of `text` with hive run, as in a terminal, and gives back its worktree, called `name`, once its agent is at work. */
async function workingCard(t: TestContext, checkout: string, started: string, name: string, text = name): Promise<string> {
  const running = spawn(process.execPath, [CLI, "run", FACTORY, text], { cwd: checkout, stdio: "ignore", detached: true });
  t.after(() => {
    try {
      process.kill(-running.pid!, "SIGKILL");
    } catch {} // It has ended.
  });
  await until("the agent is at work", () => existsSync(started), 30);
  remember();
  return path.join(`${checkout}-worktrees`, name);
}

const standsOf = async (remote: Asked, card: string): Promise<string> => (await getCard(remote, { card })).found.stands;

test("stop_card stops a card that works, as hive stop does, and gives it as get_card then does, and with the first token it stops nothing", async (t) => {
  const { started, ended } = workingClaude(t);
  const { checkout } = aRepo(t);
  inSpace(t, checkout, { name: "acme" });
  const remote = await startRemote(t);
  const folder = await workingCard(t, checkout, started, "a-card");
  const pids = [runnerOf(folder)!, remote.process.pid!];
  const given = { card: "a-card", stands: await standsOf(remote, "a-card") };

  const refused = await stop(remote, given, { token: "first", pids });
  const why = "stop_card needs the act token.";
  assert.deepEqual(refused, { isError: true, text: why, found: null, line: { tool: "stop_card", card: "a-card", given, did: "refused", why } });
  assert.deepEqual([holdOf(folder).isOn(), isLocked(folder), existsSync(ended)], [false, true, false], "it works still");

  const { isError, found, line } = await stop(remote, given, { pids });
  assert.deepEqual([isError, found.status, found.step], [false, "Stuck", "plan"]);
  assert.deepEqual([holdOf(folder).by(), isLocked(folder), existsSync(ended)], ["app", false, true], "its hive and its agent have ended, and an app stopped it");
  assert.deepEqual(line, { tool: "stop_card", card: "a-card", given, did: "done" });
  assert.deepEqual((await getCard(remote, { card: "a-card" })).found, found);
});

test("stop_card hides a path and a token in the card's title, and cuts it", async (t) => {
  const { started } = workingClaude(t);
  const { checkout } = aRepo(t);
  inSpace(t, checkout, { name: "acme" });
  const remote = await startRemote(t);
  const [before, long] = ["LAB-12 Have it look at all of the orders of this year", "x".repeat(5000)];
  const text = (folder: string, token: string) => `${before} in ${folder} by ${token} ${long}`;
  await workingCard(t, checkout, started, "", `${text(`${checkout}/src`, remote.act)}\n\nLink: https://linear.app/acme/issue/LAB-12`);
  const { found } = await stop(remote, { card: "lab-12", stands: await standsOf(remote, "lab-12") });
  const title = text("<path>", "<token>").replace("LAB-12 ", "");
  assert.deepEqual([found.status, found.title], ["Stuck", `${title.slice(0, 4000)} … (cut, ${title.length.toLocaleString("en-US")} characters in all)`]);
});

/** Has this process work on the card in `folder`, and gives back what ends that. */
function works(t: TestContext, folder: string): () => void {
  const free = lockRun(folder) ?? assert.fail("it is locked already");
  t.after(free);
  return free;
}

const change = (folder: string, more: Partial<Run>) => saveRun({ ...readRun(folder)!, ...more });
const ASKS = { handoffs: [{ ...handedOff("plan", "Which?", null), needsHuman: true }] };
const TO_BUILD = { handoffs: [handedOff("plan", "The plan.", "build")] };
const AT_END = { handoffs: [handedOff("build", "Built.", END)] };
/** The same hand-off, with the note that the watch puts on it as it sends the card back. */
const SENT_BACK = { handoffs: [{ ...AT_END.handoffs[0]!, note: { problem: "a check failed", commit: "0".repeat(40), text: "A check failed." } }] };

const MOVED = "Not stopped: the card is no longer working where it was.";
const THEIRS = "Not stopped: the human has the card's step, so there is nothing to stop.";
const NO_STEP = "Not stopped: hive can't tell which step the card is on, so it can't tell whether the card is where it was.";
const NO_RUN = "Not stopped: hive can't read the card's run, so it can't tell whether the card is where it was.";
const NONE = "No card has that issue or worktree name.";
const NO_STANDS = "stop_card needs stands as text: what get_card gave as stands of the card.";
const NO_CARD = "stop_card needs card as text: an issue such as LAB-123 or #12, or the name of a card's worktree.";

/** Has the card's factory not be there, so that it can't be read. */
const loseFactory = (folder: string) => change(folder, { factory: path.join(folder, "gone") });
/** Changes the text of the card's run, but not what it says, as something other than hive. */
const touchRun = (folder: string) => writeFileSync(fileOf(folder), `${readFileSync(fileOf(folder), "utf8")}\n`);

/** Each row is a card that isn't to be stopped: what makes it as get_card is asked, what happens to it then, and what is said. */
const REFUSED: [what: string, make: (folder: string, t: TestContext) => (() => void) | void, move: (folder: string, free: () => void) => void, says: string][] = [
  ["that asks something by now", (folder, t) => works(t, folder), (folder, free) => (change(folder, ASKS), free()), `${MOVED} It is now Asking: plan.`],
  ["that works again after a hand-off", (folder, t) => works(t, folder), (folder) => change(folder, TO_BUILD), `${MOVED} It is now Working: build.`],
  ["that has ended", (folder, t) => works(t, folder), (folder, free) => (change(folder, { handoffs: [handedOff("pr", "Opened.", END)] }), free()), `${MOVED} It is now On PR.`],
  ["whose step the human has by now", (folder, t) => (change(folder, TO_BUILD), works(t, folder)), (folder) => change(folder, { taken: [takenOver(0)] }), `${THEIRS} It is now Working: build.`],
  ["whose step the human had already", (folder, t) => (change(folder, TO_BUILD), works(t, folder), change(folder, { taken: [takenOver(0)] })), () => {}, `${THEIRS} It is now Working: build.`],
  ["that doesn't work", () => {}, () => {}, `${MOVED} It is now Stuck: plan.`],
  ["whose step the human has by now, and whose factory can't be read", (folder, t) => (change(folder, TO_BUILD), works(t, folder)), (folder) => (change(folder, { taken: [takenOver(0)] }), loseFactory(folder)), `${THEIRS} It is now Working.`],
  ["whose run can't be read", (folder, t) => (writeFileSync(fileOf(folder), "{"), works(t, folder)), () => {}, `${NO_RUN} It is now Working.`],
  ["whose run can't be read by now", (folder, t) => works(t, folder), (folder) => writeFileSync(fileOf(folder), "{"), `${NO_RUN} It is now Working.`],
  ["whose run something other than hive has changed by now", (folder, t) => works(t, folder), touchRun, `${NO_STEP} It is now Working.`],
  ["whose factory can't be read by now", (folder, t) => works(t, folder), loseFactory, `${NO_STEP} It is now Working.`],
  ["that worked on no step, at its end, and that the watch has sent back since", (folder, t) => (change(folder, AT_END), works(t, folder)), (folder) => change(folder, SENT_BACK), `${MOVED} It is now Working: build.`],
  ["whose factory can be read again, and that has handed off since", (folder, t) => (loseFactory(folder), works(t, folder)), (folder) => change(folder, { ...TO_BUILD, factory: FACTORY }), `${MOVED} It is now Working: build.`],
  [
    "whose factory can be read again, and that the watch has sent back since",
    (folder, t) => (change(folder, AT_END), loseFactory(folder), works(t, folder)),
    (folder) => change(folder, { ...SENT_BACK, factory: FACTORY }),
    `${MOVED} It is now Working: build.`,
  ],
  [
    "whose factory can be read again, and whose gate the human has approved since",
    (folder, t) => (change(folder, { ...TO_BUILD, labels: ["Flow/approve-plan"] }), loseFactory(folder), works(t, folder)),
    (folder) => change(folder, { handoffs: [{ ...TO_BUILD.handoffs[0]!, answers: ["approve"] }], factory: FACTORY }),
    `${MOVED} It is now Working: build.`,
  ],
];

/** Each row is what stop_card is given that it can't take, what it says, and the card that the record names. */
const ARGUMENTS: [given: unknown, says: string, card?: string][] = [
  [{ card: "another", stands: "0" }, NONE, "another"],
  [{}, NO_CARD],
  [undefined, NO_CARD],
  [{ stands: "0" }, NO_CARD],
  [{ card: 12, stands: "0" }, NO_CARD],
  [{ card: "a-card" }, NO_STANDS, "a-card"],
  [{ card: "a-card", stands: null }, NO_STANDS, "a-card"],
  [{ card: "a-card", stands: "0", force: true }, "stop_card takes only card and stands, and was given force.", "a-card"],
  [["a-card"], "stop_card takes only card and stands, and was given some that are no JSON object."],
];

test("stop_card changes nothing and says why and how the card stands when it isn't to stop it, and the record has each such call", async (t) => {
  const { checkout } = aRepo(t);
  inSpace(t, checkout, { name: "acme" });
  const remote = await startRemote(t);
  const refused = async (args: unknown, card: string | null, why: string, what: string) => {
    const line = { tool: "stop_card", card, given: args ?? null, did: "refused", why };
    assert.deepEqual(await stop(remote, args, { pids: [process.pid] }), { isError: true, text: why, found: null, line }, what);
  };
  for (const [given, says, card = null] of ARGUMENTS) await refused(given, card, says, JSON.stringify(given));

  const wrong = newCard(checkout, "Wrong stands");
  works(t, wrong);
  await refused({ card: "wrong-stands", stands: "0".repeat(16) }, "wrong-stands", `${MOVED} It is now Working: plan.`, "another stands");
  assert.deepEqual([holdOf(wrong).isOn(), isLocked(wrong)], [false, true]);

  for (const [i, [what, make, move, says]] of REFUSED.entries()) {
    const card = `card-${i}`;
    const folder = newCard(checkout, `Card ${i}`);
    const free = make(folder, t) ?? (() => {});
    const stands = await standsOf(remote, card);
    move(folder, free);
    const before = [isLocked(folder), readFileSync(fileOf(folder), "utf8")];
    await refused({ card, stands }, card, says, `a card ${what}`);
    assert.deepEqual([isLocked(folder), readFileSync(fileOf(folder), "utf8"), holdOf(folder).isOn()], [...before, false], `a card ${what}`);
  }
});

test("the record has none of hive's tokens, has what is long cut, and names nothing that was given while hive can't read a token", async (t) => {
  const workers = "1".repeat(64);
  const own = "2".repeat(64);
  const { home } = otherComputer(t, workers);
  writeFileSync(path.join(home, ".hive/dispatcher/own-token"), own);
  const remote = await startRemote(t, home);
  for (const token of [remote.token, remote.act, workers, own]) {
    const named = await stop(remote, { [token]: [{ [`a ${token}`]: token }] });
    assert.deepEqual([named.line.card, named.line.given], [null, { "<token>": [{ "a <token>": "<token>" }] }]);
    const held = await stop(remote, { card: token, stands: `${token}.` });
    assert.deepEqual([held.line.card, held.line.given, held.line.why], ["<token>", { card: "<token>", stands: "<token>." }, NONE]);
    assert.ok(!readFileSync(remoteFileIn(home, "acts.jsonl"), "utf8").includes(token));
  }

  const long = JSON.stringify({ card: "a", stands: "x".repeat(5000) });
  assert.equal((await stop(remote, JSON.parse(long))).line.given, `${long.slice(0, 4000)} … (cut, ${long.length.toLocaleString("en-US")} characters in all)`);

  rmSync(path.join(home, ".hive/dispatcher/token"));
  mkdirSync(path.join(home, ".hive/dispatcher/token")); // Which can't be read as a file.
  const { line } = await stop(remote, { card: workers, stands: "0" });
  assert.deepEqual(line, { tool: "stop_card", card: null, given: null, did: "refused", why: "hive can't read one of its own tokens, so it can't keep it out of an answer." });
});

test("hive remote that is stopped with Ctrl-C while it stops a card answers and writes that down first", async (t) => {
  const { started, linger } = workingClaude(t);
  const letEnd = linger();
  const { checkout } = aRepo(t);
  inSpace(t, checkout, { name: "acme" });
  const remote = await startRemote(t);
  const folder = await workingCard(t, checkout, started, "a-card");
  const stopping = stop(remote, { card: "a-card", stands: await standsOf(remote, "a-card") });
  stopping.catch(() => {}); // What fails before it is awaited is what there is to say.
  await until("hive stop is at work", () => holdOf(folder).isOn(), 30);
  const stopped = remote.stop();
  await until("hive remote takes no more requests", () => fetch(remote.url).then(() => false, () => true), 30);
  letEnd();
  const { text, found, line } = await stopping;
  assert.deepEqual([found?.status, line.did], ["Stuck", "done"], text);
  assert.equal(await stopped, 130);
});

test("stop_card stops nothing while its record can't be written, and says so", async (t) => {
  const { checkout } = aRepo(t);
  inSpace(t, checkout, { name: "acme" });
  const file = remoteFileIn(homedir(), "acts.jsonl");
  rmSync(file, { force: true });
  mkdirSync(file, { recursive: true });
  t.after(() => rmSync(file, { recursive: true }));
  const remote = await startRemote(t);
  const folder = newCard(checkout, "A card");
  works(t, folder);
  const { isError, text } = await stopCard(acting(remote), { card: "a-card", stands: await standsOf(remote, "a-card") });
  assert.deepEqual([isError, text], [true, "hive can't write down what stop_card does, so it did nothing. What hive remote prints says why."]);
  assert.deepEqual([holdOf(folder).isOn(), isLocked(folder)], [false, true]);
  await until("it says why", () => remote.said().includes("EISDIR"));
});

const LEFT = "The card was stopped, but hive can't give how it stands now.";
const NO_TOKEN = "hive can't read one of its own tokens, so it can't keep it out of an answer.";

/** Has a folder in the place of the dispatcher's token until the test ends, which can't be read as a file. */
function spoilToken(t: TestContext): void {
  const token = path.join(homedir(), ".hive/dispatcher/token");
  mkdirSync(token, { recursive: true });
  t.after(() => rmSync(token, { recursive: true, force: true }));
}

/** A server of the test's own, for which `stops` is what hive stop does. Also what it was told that an answer doesn't say, and what it had run. */
async function servedWith(t: TestContext, stops: () => { ok: boolean; said: string }): Promise<{ remote: Asked; told: string[]; ran: unknown[] }> {
  const [told, ran]: [string[], unknown[]] = [[], []];
  hiveFolder("remote");
  const [token, act] = ["a".repeat(64), "b".repeat(64)];
  const { server, end } = serve({ read: token, act }, (text) => told.push(text), async (...asked) => {
    ran.push(asked);
    return stops();
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  t.after(end);
  return { remote: { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`, token, act, home: homedir() }, told, ran };
}

/** Each row is a card at work of which hive can't read all, what makes it so before the app asks how it stands, and what happens to it after that. */
const HALF_READ: [what: string, make: (folder: string) => void, move: (folder: string) => void][] = [
  ["whose run something other than hive changed", touchRun, () => {}],
  ["whose factory can't be read", loseFactory, () => {}],
  ["whose factory can be read again since", loseFactory, (folder) => change(folder, { factory: FACTORY })],
];
for (const [what, make, move] of HALF_READ) {
  test(`stop_card stops a card that works, ${what}`, async (t) => {
    const { checkout } = aRepo(t);
    inSpace(t, checkout, { name: "acme" });
    const folder = newCard(checkout, "A card");
    change(folder, TO_BUILD);
    make(folder);
    const free = works(t, folder);
    const { remote, ran } = await servedWith(t, () => (holdOf(folder).put("app"), free(), { ok: true, said: "" }));
    const { found: before } = await getCard(remote, { card: "a-card" });
    assert.deepEqual([before.status, before.step], ["Working", null]);
    move(folder);

    const given = { card: "a-card", stands: before.stands };
    const { isError, text, found, line } = await stop(remote, given);
    assert.deepEqual([isError, found?.status], [false, "Stuck"], text);
    assert.deepEqual(ran, [[folder, ["node", CLI, "stop"], "app"]]);
    assert.deepEqual(line, { tool: "stop_card", card: "a-card", given, did: "done" });
  });
}

/** Each row is how hive stop ends, whether that is well, what has happened to the card by then, what is answered, or the status of the card that is given, and what the record says that the call did. */
const ENDS: [how: string, ok: boolean, happens: (folder: string, free: () => void, t: TestContext) => void, says: string, did: "done" | "refused"][] = [
  ["well", true, (folder, free) => (holdOf(folder).put(), free()), "Stuck", "done"],
  ["well, with the card gone", true, (folder, free) => (free(), rmSync(folder, { recursive: true })), `${LEFT} ${NONE}`, "done"],
  [
    "well, with a token that can't be read",
    true,
    (folder, free, t) => {
      free();
      spoilToken(t);
    },
    `${LEFT} ${NO_TOKEN}`,
    "done",
  ],
  ["with an error, as the human has the step", false, (folder) => change(folder, { taken: [takenOver(0)] }), `${THEIRS} It is now Working: build.`, "refused"],
  ["with an error, as GitHub may still merge the pull request of the card that it stopped", false, (folder, free) => (holdOf(folder).put(), free()), "Stuck", "done"],
  ["with an error, as the agent hasn't ended", false, (folder) => holdOf(folder).put(), "The card was told to stop, but it hasn't ended yet. It is now Working: build.", "done"],
  ["with an error, as the agent hasn't ended, with a factory that can't be read", false, (folder) => (holdOf(folder).put(), loseFactory(folder)), "The card was told to stop, but it hasn't ended yet. It is now Working.", "done"],
  ["with an error, and the card works on, with a factory that can't be read", false, loseFactory, `${NO_STEP} It is now Working.`, "refused"],
  [
    "with an error, once it had told the card to stop, with a token that can't be read",
    false,
    (folder, _, t) => {
      holdOf(folder).put();
      spoilToken(t);
    },
    `The card was told to stop, but hive can't give how it stands now. ${NO_TOKEN}`,
    "done",
  ],
  ["with an error, as the card asks by then", false, (folder, free) => (change(folder, ASKS), free()), `${MOVED} It is now Asking: plan.`, "refused"],
  ["with an error, and the card works on", false, () => {}, "Not stopped: hive couldn't stop the card. What hive remote prints says why. It is now Working: build.", "refused"],
  ["with an error, with the card gone", false, (folder, free) => (free(), rmSync(folder, { recursive: true })), NONE, "refused"],
];
for (const [how, ok, happens, says, did] of ENDS) {
  test(`stop_card says what became of the card when hive stop ends ${how}`, async (t) => {
    const { checkout } = aRepo(t);
    inSpace(t, checkout, { name: "acme" });
    const folder = newCard(checkout, "A card");
    change(folder, TO_BUILD);
    const free = works(t, folder);
    const printed = `Wait until it does, or stop it with:\n  kill ${process.pid}\nin ${folder}`;
    const { remote, told, ran } = await servedWith(t, () => {
      happens(folder, free, t);
      return { ok, said: printed };
    });
    const given = { card: "a-card", stands: await standsOf(remote, "a-card") };

    const { isError, text, found, line } = await stop(remote, given, { pids: [process.pid] });
    assert.deepEqual(ran, [[folder, ["node", CLI, "stop"], "app"]]);
    if (says === "Stuck") assert.deepEqual([isError, found.status, found.step], [false, "Stuck", "build"]);
    else assert.deepEqual([isError, text], [true, says]);
    const known = says.endsWith(NO_TOKEN) ? { card: null, given: null } : { card: "a-card", given };
    assert.deepEqual(line, { tool: "stop_card", ...known, did, ...(did === "refused" && { why: says }) });
    assert.equal(told.some((text) => text.includes(printed)), !ok, "what hive stop printed with an error is only told here");
  });
}
