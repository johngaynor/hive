// What the tests of hive remote share: they start it in the tests' own home
// folder, or in another, and ask it over HTTP as an MCP client does.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { TestContext } from "node:test";
import { CLI } from "../dispatching.ts";
import { heard } from "../heard.ts";

/** How long an answer may take, in milliseconds, which is far more than any does. */
const PATIENCE = 60_000;

export const remoteFileIn = (home: string, name: string) => path.join(home, ".hive/remote", name);

export interface Remote {
  process: ChildProcess;
  home: string;
  url: string;
  token: string;
  said: () => string;
  /** Stops it as Ctrl-C does, and gives back what it ended with. */
  stop: () => Promise<number | null>;
}

/** Starts hive remote in `home`, on a free port, and waits until it answers there. With a `checkout` of hive, it is that hive's. */
export async function startRemote(t: TestContext, home = process.env.HOME!, checkout?: string): Promise<Remote> {
  const env = { ...process.env, HOME: home, HIVE_REMOTE_PORT: "0" };
  const running = spawn(process.execPath, [checkout === undefined ? CLI : "src/cli.ts", "remote"], { cwd: checkout ?? home, env, stdio: ["ignore", "pipe", "pipe"] });
  const { said, has } = heard("hive remote", running);
  const ended = once(running, "close").then(([code]) => code as number | null);
  t.after(async () => {
    running.kill("SIGKILL");
    await ended; // The next test in the file may start one in the same home folder.
  });
  await has("Ctrl-C", 30);
  const url = /http:\S+\/mcp/.exec(said())?.[0] ?? assert.fail(said());
  const token = existsSync(remoteFileIn(home, "token")) ? readFileSync(remoteFileIn(home, "token"), "utf8") : assert.fail("it made no token");
  return { process: running, home, url, token, said, stop: () => (running.kill("SIGINT"), ended) };
}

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

/** The result of a call of list_cards, once the text in it is seen to have the same as its structuredContent, when it has that. */
export async function listCards(remote: Remote, args: unknown = {}) {
  const { status, json } = await send(remote, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_cards", arguments: args } });
  assert.equal(status, 200);
  const { content, structuredContent, isError } = json.result as { content: { type: string; text: string }[]; structuredContent?: { cards: any[]; unread: any[] }; isError?: boolean };
  assert.deepEqual(content.map(({ type }) => type), ["text"]);
  if (structuredContent !== undefined) assert.deepEqual(JSON.parse(content[0]!.text), structuredContent);
  return { isError: isError === true, text: content[0]!.text, found: structuredContent ?? null };
}
