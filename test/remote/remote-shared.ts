// What the tests of hive remote share: they start it in the tests' own home
// folder, or in another, and ask it over HTTP as an MCP client does. They also
// make the cards that it is asked about.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { appendLine, logOf } from "../../src/card/log.ts";
import type { Entry } from "../../src/card/log.ts";
import { lockRun, readRun, saveRun } from "../../src/card/run-file.ts";
import type { Handoff, Run } from "../../src/card/run-types.ts";
import type { runIn } from "../../src/card/stop-way.ts";
import { hiveFolder } from "../../src/files.ts";
import { git } from "../../src/git/git.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { serve } from "../../src/remote/serve.ts";
import { CLI } from "../dispatching.ts";
import { clonedRepo, minutesAgo, modeOf, newRun, swap } from "../fake-claude.ts";
import { heard } from "../heard.ts";

/** A repo in no space but those that the test puts it in, and the name of its link there. */
export function aRepo(t: TestContext): { checkout: string; link: string } {
  const { checkout } = clonedRepo(t, { space: false });
  return { checkout, link: path.basename(path.dirname(checkout)) };
}

/** Moves the repo in `checkout` to a folder with a space in its name, which only a folder that hive knows is hidden whole by. */
export function spaced(checkout: string): string {
  const folder = path.join(path.dirname(checkout), "the repo");
  renameSync(checkout, folder);
  return folder;
}

/** How long an answer may take, in milliseconds, which is far more than any does. */
const PATIENCE = 60_000;

export const remoteFileIn = (home: string, name: string) => path.join(home, ".hive/remote", name);

export interface Remote {
  process: ChildProcess;
  home: string;
  url: string;
  token: string;
  /** Its token for tools that act. */
  act: string;
  said: () => string;
  /** Stops it as Ctrl-C in its terminal does, which reaches all of its process group, and gives back what it ended with. */
  stop: () => Promise<number | null>;
}

/** Starts hive remote in `home`, on a free port, and waits until it answers there. With a `checkout` of hive, it is that hive's. */
export async function startRemote(t: TestContext, home = process.env.HOME!, checkout?: string): Promise<Remote> {
  const env = { ...process.env, HOME: home, HIVE_REMOTE_PORT: "0" };
  const running = spawn(process.execPath, [checkout === undefined ? CLI : "src/cli.ts", "remote"], { cwd: checkout ?? home, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
  const { said, has } = heard("hive remote", running);
  const ended = once(running, "close").then(([code]) => code as number | null);
  t.after(async () => {
    running.kill("SIGKILL");
    await ended; // The next test in the file may start one in the same home folder.
  });
  await has("Ctrl-C", 30);
  const url = /http:\S+\/mcp/.exec(said())?.[0] ?? assert.fail(said());
  const [token, act] = ["token", "act-token"].map((name) => (existsSync(remoteFileIn(home, name)) ? readFileSync(remoteFileIn(home, name), "utf8") : assert.fail(`it made no ${name}`))) as [string, string];
  return { process: running, home, url, token, act, said, stop: () => (process.kill(-running.pid!, "SIGINT"), ended) };
}

/** The same hive remote, asked with its act token. */
export const acting = <Asked extends Pick<Remote, "act">>(remote: Asked): Asked & { token: string } => ({ ...remote, token: remote.act });

/** Sends `body` to a hive remote, with its token unless `headers` says otherwise, where null leaves a header out. A body that is no text is sent as JSON. */
export async function send({ url, token }: Pick<Remote, "url" | "token">, body: unknown, { headers = {}, method = "POST" }: { headers?: Record<string, string | null>; method?: string } = {}) {
  const all = { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream", ...headers };
  const response = await fetch(url, {
    method,
    headers: Object.fromEntries(Object.entries(all).flatMap(([name, value]) => (value === null ? [] : [[name, value]]))),
    ...(method === "GET" ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
    signal: AbortSignal.timeout(PATIENCE),
  });
  const text = await response.text();
  return { status: response.status, headers: response.headers, text, json: text === "" ? null : (JSON.parse(text) as any) };
}

/** The result of a call of the tool `name`, once the text in it is seen to have the same as its structuredContent, when it has that. */
async function call<Found>(remote: Pick<Remote, "url" | "token">, name: string, args: unknown) {
  const { status, json } = await send(remote, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  assert.equal(status, 200);
  const { content, structuredContent, isError } = json.result as { content: { type: string; text: string }[]; structuredContent?: Found; isError?: boolean };
  assert.deepEqual(content.map(({ type }) => type), ["text"]);
  if (structuredContent !== undefined) assert.deepEqual(JSON.parse(content[0]!.text), structuredContent);
  return { isError: isError === true, text: content[0]!.text, found: structuredContent ?? null };
}

/** The result of a call of list_cards, as call gives it. */
export const listCards = (remote: Remote, args: unknown = {}) => call<{ cards: any[]; unread: any[] }>(remote, "list_cards", args);

/** The result of a call of list_spaces, as call gives it. */
export const listSpaces = (remote: Remote, args: unknown = {}) => call<{ spaces: { name: string; why: string | null; repos: { name: string; why: string | null }[] }[] }>(remote, "list_spaces", args);

/** The result of a call of get_card, as call gives it. */
export const getCard = (remote: Pick<Remote, "url" | "token">, args: unknown) => call<any>(remote, "get_card", args);

/** The result of a call of stop_card, as call gives it, with whichever token `remote` has. */
export const stopCard = (remote: Pick<Remote, "url" | "token">, args: unknown) => call<any>(remote, "stop_card", args);

/** The result of a call of answer_card, as call gives it, with whichever token `remote` has. */
export const answerCard = (remote: Pick<Remote, "url" | "token">, args: unknown) => call<any>(remote, "answer_card", args);

/** The result of a call of resume_card, as call gives it, with whichever token `remote` has. */
export const resumeCard = (remote: Pick<Remote, "url" | "token">, args: unknown) => call<any>(remote, "resume_card", args);

/** What a test of the tools that act asks: a hive remote, or a server of the test's own. */
export type Asked = Pick<Remote, "url" | "token" | "act" | "home">;

/** The result of a call of approve_card, as call gives it, with whichever token `remote` has. */
export const approveCard = (remote: Pick<Remote, "url" | "token">, args: unknown) => call<never>(remote, "approve_card", args);

/** The result of a call of start_card, as call gives it, with whichever token `remote` has. */
export const startCard = (remote: Pick<Remote, "url" | "token">, args: unknown) => call<never>(remote, "start_card", args);

/** Has the space's own factory small be for the repo acme/`name` alone. */
export const smallIsFor = (space: string, name: string) => swap(path.join(space, "factories/small"), "factory.yaml", "repositories: []", `repositories: [{ owner: acme, name: ${name} }]`);

/** Has the repo in `checkout` be acme/`name` on GitHub. */
export const onGitHub = (checkout: string, name: string) => void git(checkout, "remote", "add", "upstream", `https://github.com/acme/${name}.git`);

/** The lines of the record in that home folder of what apps did. */
export function actsIn(home: string): any[] {
  const file = remoteFileIn(home, "acts.jsonl");
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").slice(0, -1).map((line) => JSON.parse(line)) : [];
}

/** Each tool that acts on a card by itself, by its name. */
const ACTS = { stop_card: stopCard, answer_card: answerCard, resume_card: resumeCard };

/** The result of a call of `tool` with the act token, or with the one that `remote` has when `token` says so, once it is seen that the answer has nothing that it is to leave out, nor any of `pids`, and that the call added one line to the record, which only the user can read. Gives that line too, without its time. */
export async function acted(remote: Asked, tool: keyof typeof ACTS, args: unknown, { token = "act", pids = [] }: { token?: "act" | "first" | undefined; pids?: number[] | undefined } = {}) {
  const before = actsIn(remote.home).length;
  const start = Date.now();
  const answer = await ACTS[tool](token === "act" ? acting(remote) : remote, args);
  for (const hidden of [homedir(), tmpdir(), remote.home, remote.token, remote.act, "hive stop", "hive answer", "hive resume", ...pids.map(String)]) assert.ok(!answer.text.includes(hidden), `${hidden} is in ${answer.text}`);
  assert.doesNotMatch(answer.text, /\bkill\b|\/repo\b/);
  const lines = actsIn(remote.home);
  assert.equal(lines.length, before + 1, "it added one line");
  assert.equal(modeOf(remoteFileIn(remote.home, "acts.jsonl")), 0o600);
  const { time, ...line } = lines.at(-1);
  assert.equal(new Date(time).toISOString(), time, "it is in UTC");
  assert.ok(Date.parse(time) >= start && Date.parse(time) <= Date.now(), time);
  return { ...answer, line };
}

/** What get_card gives as stands of the card. */
export const standsOf = async (remote: Asked, card: string): Promise<string> => (await getCard(remote, { card })).found.stands;

/** A server of the test's own, for which `runs` is what a command does that a tool has run in a card's worktree. Also what it was told that an answer doesn't say, and what it had run. */
export async function servedWith(t: TestContext, runs: typeof runIn): Promise<{ remote: Asked; told: string[]; ran: unknown[] }> {
  const [told, ran]: [string[], unknown[]] = [[], []];
  hiveFolder("remote");
  const [token, act] = ["a".repeat(64), "b".repeat(64)];
  const { server, end } = serve({ read: token, act }, (text) => told.push(text), async (...asked) => {
    ran.push(asked);
    return runs(...asked);
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  t.after(end);
  return { remote: { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`, token, act, home: homedir() }, told, ran };
}

/** Has a folder in the place of the dispatcher's token until the test ends, which can't be read as a file. */
export function spoilToken(t: TestContext): void {
  const token = path.join(homedir(), ".hive/dispatcher/token");
  mkdirSync(token, { recursive: true });
  t.after(() => rmSync(token, { recursive: true, force: true }));
}

/** Has this process work on the card in `folder`, and gives back what ends that. */
export function works(t: TestContext, folder: string): () => void {
  const free = lockRun(folder) ?? assert.fail("it is locked already");
  t.after(free);
  return free;
}

/** Adds to the run that is saved in `folder`. */
export const change = (folder: string, more: Partial<Run>) => saveRun({ ...readRun(folder)!, ...more });

/** Has the card's factory not be there, so that it can't be read. */
export const loseFactory = (folder: string) => change(folder, { factory: path.join(folder, "gone") });

/** The result of a call of get_card_log, as call gives it. */
export const getCardLog = (remote: Remote, args: unknown) => call<{ lines: any[] }>(remote, "get_card_log", args);

/** The result of a call of get_card_handoffs, as call gives it. */
export const getCardHandoffs = (remote: Remote, args: unknown) => call<{ handoffs: any[]; of: number }>(remote, "get_card_handoffs", args);

/** The result of a call of get_fleet, as call gives it. */
export const getFleet = (remote: Remote, args: unknown = {}) => call<any>(remote, "get_fleet", args);

/** What get_fleet gives where no dispatcher runs and none ever did. */
export const NO_FLEET = { dispatcher_runs: false, machines: [], level: "off", level_until: null, refused: null, did: [] };

/** The result of a call of list_routines, as call gives it. */
export const listRoutines = (remote: Remote, args: unknown = {}) => call<{ routines: any[]; unread: any[] }>(remote, "list_routines", args);

/** The result of a call of get_rent_usage, as call gives it. */
export const getRentUsage = (remote: Pick<Remote, "url" | "token">, args: unknown = {}) => call<any>(remote, "get_rent_usage", args);

/** Whether a service runs, and since when, as list_services gives it. */
interface Runs {
  runs: boolean;
  since: string | null;
}

/** What list_services gives. */
interface Services {
  dispatcher: Runs;
  notifier: Runs & { paired: boolean };
  remote: Runs;
  watches: (Runs & { space: string; repo: string })[];
  unread: { space: string; repo: string | null; why: string }[];
}

/** The result of a call of list_services, as call gives it. */
export const listServices = (remote: Remote, args: unknown = {}) => call<Services>(remote, "list_services", args);

/** What listServices gives, with `<since>` in place of since when hive remote runs, which is another time in each test, once that is seen to be a time in UTC. */
async function servicesAtAnyTime(remote: Remote): ReturnType<typeof listServices> {
  const answer = await listServices(remote);
  if (answer.found === null) return answer;
  const since = answer.found.remote.since ?? assert.fail("hive remote runs, as it answers");
  assert.equal(new Date(since).toISOString(), since, "it is in UTC");
  const text = answer.text.replace(since, "<since>");
  return { ...answer, text, found: JSON.parse(text) as Services };
}

/** The result of a call of get_aws_bill, as call gives it. */
export const getAwsBill = (remote: Remote, args: unknown = {}) => call<any>(remote, "get_aws_bill", args);

/** A run of the tests, as list_test_runs gives it. */
interface TestRun {
  id: number;
  checkout: string | null;
  areas: string[];
  shard: string | null;
  status: string;
  machine: string | null;
  started: string | null;
}

/** The result of a call of list_test_runs, as call gives it. */
export const listTestRuns = (remote: Remote, args: unknown = {}) => call<{ dispatcher_runs: boolean; runs: TestRun[] }>(remote, "list_test_runs", args);

/** The result of a call of each tool that reads but get_fleet, get_rent_usage and get_aws_bill, the last of which would run whatever aws is on the PATH, in the order of tools/list, with arguments that it takes. All but the last, list_test_runs, read the spaces. */
export const callEach = async (remote: Remote) => [await listSpaces(remote), await listCards(remote), await getCard(remote, { card: "a-card" }), await getCardLog(remote, { card: "a-card" }), await getCardHandoffs(remote, { card: "a-card" }), await listRoutines(remote), await servicesAtAnyTime(remote), await listTestRuns(remote)];

const NO_SERVICES = { dispatcher: { runs: false, since: null }, notifier: { runs: false, since: null, paired: false }, remote: { runs: true, since: "<since>" }, watches: [], unread: [] };

/** What callEach gives where there are no spaces, and nothing that hive can't read. */
export const NONE = [
  { isError: false, text: '{"spaces":[]}', found: { spaces: [] } },
  { isError: false, text: '{"cards":[],"unread":[]}', found: { cards: [], unread: [] } },
  { isError: true, text: "No card has that issue or worktree name.", found: null },
  { isError: true, text: "No card has that issue or worktree name.", found: null },
  { isError: true, text: "No card has that issue or worktree name.", found: null },
  { isError: false, text: '{"routines":[],"unread":[]}', found: { routines: [], unread: [] } },
  { isError: false, text: JSON.stringify(NO_SERVICES), found: NO_SERVICES },
  { isError: false, text: '{"dispatcher_runs":false,"runs":[]}', found: { dispatcher_runs: false, runs: [] } },
];

export const handedOff = (step: string, text: string, next: string | null): Handoff => ({ step, text, next, session: "main", answers: [] });

/** A card in the repo of `checkout`, whose worktree is named after `name`, with those hand-offs. Gives back its worktree. */
export function newCard(checkout: string, name: string, text = name, handoffs: Handoff[] = []): string {
  const { folder } = makeWorktree(checkout, name);
  saveRun({ ...newRun(text, folder), handoffs });
  return folder;
}

/** Adds a line to the log on how a step of the card in `folder` ended. */
export const logs = (folder: string, step: string, event: Entry["event"], more: Partial<Entry> = {}) =>
  appendLine(logOf(folder), { time: minutesAgo(1).toISOString(), card: path.basename(folder), run: readRun(folder)!.started, step, event, session: "main", ...more });

/** Has `folder` not be opened until the test ends. It is to be called before the repo is made, since what is set first runs first, and the repo's folder couldn't be removed otherwise. */
export function shutter(t: TestContext): (folder: string) => void {
  const shut: string[] = [];
  t.after(() => shut.forEach((folder) => chmodSync(folder, 0o700)));
  return (folder) => (shut.push(folder), chmodSync(folder, 0o000));
}
