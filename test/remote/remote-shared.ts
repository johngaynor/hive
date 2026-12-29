// What the tests of hive remote share: they start it in the tests' own home
// folder, or in another, and ask it over HTTP as an MCP client does. They also
// make the cards that it is asked about.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, readFileSync, renameSync } from "node:fs";
import path from "node:path";
import type { TestContext } from "node:test";
import { appendLine, logOf } from "../../src/card/log.ts";
import type { Entry } from "../../src/card/log.ts";
import { readRun, saveRun } from "../../src/card/run-file.ts";
import type { Handoff } from "../../src/card/run-types.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { CLI } from "../dispatching.ts";
import { clonedRepo, minutesAgo, newRun } from "../fake-claude.ts";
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

/** The result of a call of approve_card, as call gives it, with whichever token `remote` has. */
export const approveCard = (remote: Pick<Remote, "url" | "token">, args: unknown) => call<never>(remote, "approve_card", args);

/** The lines of the record in that home folder of what apps did. */
export function actsIn(home: string): any[] {
  const file = remoteFileIn(home, "acts.jsonl");
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").slice(0, -1).map((line) => JSON.parse(line)) : [];
}

/** The result of a call of get_card_log, as call gives it. */
export const getCardLog = (remote: Remote, args: unknown) => call<{ lines: any[] }>(remote, "get_card_log", args);

/** The result of a call of each tool that reads, in the order of tools/list, with arguments that it takes. */
export const callEach = async (remote: Remote) => [await listSpaces(remote), await listCards(remote), await getCard(remote, { card: "a-card" }), await getCardLog(remote, { card: "a-card" })];

/** What callEach gives where there are no spaces, and nothing that hive can't read. */
export const NONE = [
  { isError: false, text: '{"spaces":[]}', found: { spaces: [] } },
  { isError: false, text: '{"cards":[],"unread":[]}', found: { cards: [], unread: [] } },
  { isError: true, text: "No card has that issue or worktree name.", found: null },
  { isError: true, text: "No card has that issue or worktree name.", found: null },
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
