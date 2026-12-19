// A stand-in for Telegram's Bot API, in each hive that a test starts with its
// environment, so that the tests read no real bot's updates and send no message.

import { appendFileSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { pathToFileURL } from "node:url";

/** A token as BotFather gives one. */
export const TOKEN = "123456789:AAH-fake_TOKEN_for-the-tests_0123456789";

/** What the fake was asked: with which token, for which method, and with what. */
export interface Asked {
  token: string;
  method: string;
  body: Record<string, unknown>;
}

/** How each ask fails: fetch throws an error that quotes the URL, or Telegram refuses with a description that quotes it. */
export type Fails = "throws" | "refuses" | null;

export interface FakeTelegram {
  /** What a hive is to have in its environment to ask the fake. It has the token too, unless the fake was given none. */
  env: Record<string, string>;
  /** Has a chat send the bot `text`, as the next update. */
  send: (chat: number, text: string) => void;
  /** All that the fake was asked so far, but for getUpdates. */
  asked: () => Asked[];
  /** How many updates there are. */
  count: () => number;
}

/** Makes the fake. `token` is what goes in HIVE_TELEGRAM_TOKEN, or null for none. */
export function fakeTelegram(t: TestContext, { token = TOKEN as string | null, fails = null as Fails } = {}): FakeTelegram {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-telegram-")));
  t.after(() => rmSync(folder, { recursive: true }));
  const [log, updates, module] = [path.join(folder, "asked.jsonl"), path.join(folder, "updates.jsonl"), path.join(folder, "telegram.mjs")];
  writeFileSync(updates, "");
  writeFileSync(
    module,
    `import { appendFileSync, readFileSync } from "node:fs";
import { setTimeout } from "node:timers/promises";
const [log, updates, fails] = ${JSON.stringify([log, updates, fails])};
const read = () => readFileSync(updates, "utf8").split("\\n").filter(Boolean).map((line) => JSON.parse(line));
globalThis.fetch = async (url, { body, signal }) => {
  const [, token, method] = /^https:\\/\\/api\\.telegram\\.org\\/bot([^/]+)\\/(\\w+)$/.exec(String(url));
  const asked = JSON.parse(body);
  if (fails === "throws") throw new TypeError("fetch failed for " + url, { cause: new Error("getaddrinfo ENOTFOUND " + url) });
  if (fails === "refuses") return new Response(JSON.stringify({ ok: false, error_code: 401, description: "Unauthorized: " + url }), { status: 401 });
  if (method !== "getUpdates") {
    appendFileSync(log, JSON.stringify({ token, method, body: asked }) + "\\n");
    return Response.json({ ok: true, result: method === "getMe" ? { id: 1, is_bot: true, username: "hive_test_bot" } : { message_id: 1 } });
  }
  for (let tries = 0; tries < 40; tries++) {
    if (signal?.aborted) throw new DOMException("This operation was aborted", "AbortError");
    const waiting = read().filter(({ update_id }) => update_id >= asked.offset);
    if (waiting.length > 0) return Response.json({ ok: true, result: waiting });
    await setTimeout(50);
  }
  return Response.json({ ok: true, result: [] });
};
`,
  );
  let next = 100;
  return {
    env: { NODE_OPTIONS: `--import=${pathToFileURL(module)}`, ...(token === null ? {} : { HIVE_TELEGRAM_TOKEN: token }) },
    send: (chat, text) => appendFileSync(updates, `${JSON.stringify({ update_id: next++, message: { message_id: next, chat: { id: chat, type: "private" }, text } })}\n`),
    asked: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as Asked) : []),
    count: () => next - 100,
  };
}
