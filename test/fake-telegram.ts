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

/** Who sends a message: a user, by their id, or an anonymous admin of a group, who sends it as the chat. */
export type Sender = number | "anonymous";

/** The id of Telegram's GroupAnonymousBot, which is the `from` of an anonymous admin's message. */
const ANONYMOUS = 1087968824;

/** How each ask fails: fetch throws an error that quotes the URL, Telegram refuses the token with a description that quotes it, or it rejects what it was asked. */
export type Fails = "throws" | "refuses" | "rejects" | null;

export interface FakeTelegram {
  /** What a hive is to have in its environment to ask the fake. It has the token too, unless the fake was given none. */
  env: Record<string, string>;
  /** Has a chat send the bot `text`, as the next update, sent by `sender`: a user's id, which is the chat's own by default, or "anonymous", as an anonymous admin of a group sends it, as the chat itself. */
  send: (chat: number, text: string, sender?: Sender) => void;
  /** Has a chat reply `text` to the message `message`, as the next update, sent by `sender`, as `send` has it. */
  reply: (chat: number, message: number, text: string, sender?: Sender) => void;
  /** Has a user in a chat press the button with `data` under the message `message`, as the next update: `sender`, which is the chat's own id by default. */
  press: (chat: number, message: number, data: string, sender?: number) => void;
  /** All that the fake was asked so far, but for getUpdates. */
  asked: () => Asked[];
  /** How many updates there are. */
  count: () => number;
  /** Has each ask from now on fail so, or none with null. */
  fail: (fails: Fails) => void;
  /** Has each message that it is asked to send from now on wait `ms` milliseconds before the fake answers, once it is in what the fake was asked. */
  slow: (ms: number) => void;
}

/** Makes the fake. `token` is what goes in HIVE_TELEGRAM_TOKEN, or null for none. A message that it was asked to send has the id that is its number among those, from 1. */
export function fakeTelegram(t: TestContext, { token = TOKEN as string | null, fails = null as Fails } = {}): FakeTelegram {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-telegram-")));
  t.after(() => rmSync(folder, { recursive: true }));
  const [log, updates, failing, slowness, module] = [path.join(folder, "asked.jsonl"), path.join(folder, "updates.jsonl"), path.join(folder, "fails"), path.join(folder, "slow"), path.join(folder, "telegram.mjs")];
  writeFileSync(updates, "");
  writeFileSync(failing, fails ?? "");
  writeFileSync(slowness, "0");
  writeFileSync(
    module,
    `import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { setTimeout } from "node:timers/promises";
const [log, updates, failing, slowness] = ${JSON.stringify([log, updates, failing, slowness])};
const read = () => readFileSync(updates, "utf8").split("\\n").filter(Boolean).map((line) => JSON.parse(line));
const sent = () => (existsSync(log) ? readFileSync(log, "utf8").split("\\n").filter((line) => line.includes('"method":"sendMessage"')).length : 0);
globalThis.fetch = async (url, { body, signal }) => {
  const [, token, method] = /^https:\\/\\/api\\.telegram\\.org\\/bot([^/]+)\\/(\\w+)$/.exec(String(url));
  const asked = JSON.parse(body);
  const fails = readFileSync(failing, "utf8");
  if (fails === "throws") throw new TypeError("fetch failed for " + url, { cause: new Error("getaddrinfo ENOTFOUND " + url) });
  if (fails === "refuses") return new Response(JSON.stringify({ ok: false, error_code: 401, description: "Unauthorized: " + url }), { status: 401 });
  if (fails === "rejects" && method !== "getUpdates") return new Response(JSON.stringify({ ok: false, error_code: 400, description: "Bad Request: chat not found" }), { status: 400 });
  if (method !== "getUpdates") {
    appendFileSync(log, JSON.stringify({ token, method, body: asked }) + "\\n");
    const result = method === "getMe" ? { id: 1, is_bot: true, username: "hive_test_bot" } : method === "sendMessage" ? { message_id: sent() } : true;
    if (method === "sendMessage") await setTimeout(Number(readFileSync(slowness, "utf8")));
    return Response.json({ ok: true, result });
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
  const add = (update: object) => appendFileSync(updates, `${JSON.stringify({ update_id: next++, ...update })}\n`);
  const chatOf = (chat: number) => ({ id: chat, type: chat < 0 ? "group" : "private" });
  const message = (chat: number, more: object = {}) => ({ message_id: 1000 + next, chat: chatOf(chat), ...more });
  /** Who a message is from: a user, or, for an anonymous admin, Telegram's GroupAnonymousBot, with the chat as its sender. */
  const fromOf = (chat: number, sender: Sender = chat) => (sender === "anonymous" ? { from: { id: ANONYMOUS, is_bot: true }, sender_chat: chatOf(chat) } : { from: { id: sender } });
  return {
    env: { NODE_OPTIONS: `--import=${pathToFileURL(module)}`, ...(token === null ? {} : { HIVE_TELEGRAM_TOKEN: token }) },
    send: (chat, text, sender) => add({ message: message(chat, { text, ...fromOf(chat, sender) }) }),
    reply: (chat, to, text, sender) => add({ message: message(chat, { text, ...fromOf(chat, sender), reply_to_message: message(chat, { message_id: to }) }) }),
    press: (chat, to, data, sender = chat) => add({ callback_query: { id: `press-${next}`, from: { id: sender }, message: message(chat, { message_id: to }), data } }),
    asked: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as Asked) : []),
    count: () => next - 100,
    fail: (fails) => writeFileSync(failing, fails ?? ""),
    slow: (ms) => writeFileSync(slowness, String(ms)),
  };
}
