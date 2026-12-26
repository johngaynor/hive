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
  /** Only on an ask that failed since `fail` named its method. */
  failed?: true;
}

/** Who sends a message: a user, by their id, or an anonymous admin of a group, who sends it as the chat. */
export type Sender = number | "anonymous";

/** The id of Telegram's GroupAnonymousBot, which is the `from` of an anonymous admin's message. */
const ANONYMOUS = 1087968824;

/** The id of the first thread that the fake makes. The next one has the next number. */
export const FIRST_THREAD = 7000;

/** The settings that the fake's bot starts with, which are all that it can be given: threads are off, and once they are on, its users can open them too. */
const NEW_BOT = { has_topics_enabled: false, allows_users_to_create_topics: true };

/** How each ask fails: fetch throws an error that quotes the URL, Telegram refuses the token with a description that quotes it, it rejects what it was asked, or it says to wait RETRY_AFTER seconds. */
export type Fails = "throws" | "refuses" | "rejects" | "waits" | null;

/** How long the fake says to wait when an ask "waits", in seconds. It is longer than what hive waits by itself. */
export const RETRY_AFTER = 7;

/** The methods that send a reply: with its Markdown, and as plain text. */
export const REPLIES = ["sendRichMessage", "sendMessage"];

/** What the methods for rich messages take, by the names on Telegram's page of its Bot API. The fake refuses anything else. */
const RICH = {
  sendRichMessage: ["chat_id", "message_thread_id", "rich_message"],
  sendRichMessageDraft: ["chat_id", "message_thread_id", "draft_id", "rich_message", "can_stop", "keep_on_stop"],
};

export interface FakeTelegram {
  /** What a hive is to have in its environment to ask the fake. It has the token too, unless the fake was given none. */
  env: Record<string, string>;
  /** Has a chat send the bot `text`, as the next update, sent by `sender`: a user's id, which is the chat's own by default, or "anonymous", as an anonymous admin of a group sends it, as the chat itself. */
  send: (chat: number, text: string, sender?: Sender) => void;
  /** Has a chat reply `text` to the message `message`, as the next update, sent by `sender`, as `send` has it. In a group it has a `message_thread_id` too, as Telegram gives a reply there one also when the group has no threads. */
  reply: (chat: number, message: number, text: string, sender?: Sender) => void;
  /** Has a private chat send the bot `text` in its thread `thread`, as the next update: a reply to the message `to`, or with none a plain message, which Telegram has as a reply to the thread's own start. No text, with null, is a message that has none, such as a photo. */
  sendIn: (chat: number, thread: number, text: string | null, to?: number) => void;
  /** Has a user in a chat press the button with `data` under the message `message`, as the next update: `sender`, which is the chat's own id by default. */
  press: (chat: number, message: number, data: string, sender?: number) => void;
  /** Has the user of a chat tap Stop under the draft `draft` in its thread `thread`, as the next update. As with Telegram, a hive gets it only when it asks for such updates. */
  stop: (chat: number, thread: number, draft: number) => void;
  /** All that the fake was asked so far, but for getUpdates, and for what failed since `fail` had it so. What the fake refuses since it doesn't know it is there too: a method, with a 404, as Telegram does, and a setting, with a 400. What Telegram does with a setting that it doesn't know hasn't been checked. */
  asked: () => Asked[];
  /** The same, with each ask that failed since `fail` named its method. */
  tried: () => Asked[];
  /** When each ask that `tried` gives came, in milliseconds since 1970, in the same order. */
  times: () => number[];
  /** How many updates there are. */
  count: () => number;
  /** Has each ask from now on fail so, or only those for `methods` when any is given, or none with null. */
  fail: (fails: Fails, ...methods: string[]) => void;
  /** Has each message that it is asked to send from now on wait `ms` milliseconds before the fake answers, once it is in what the fake was asked. */
  slow: (ms: number) => void;
  /** Has each ask for `method` from now on wait before the fake answers, or fails when `fail` named that method, once it is in what the fake was asked, until this is called with another one, or with null for none. */
  hold: (method: string | null) => void;
  /** Has getMe give each of these settings so from now on, or leave it out with null, whatever setMySettings is given. */
  pin: (settings: { [name in keyof typeof NEW_BOT]?: boolean | null }) => void;
}

/** Makes the fake. `token` is what goes in HIVE_TELEGRAM_TOKEN, or null for none. A message that it was asked to send has the id that is its number among those, from 1, and a thread the one that is its number from FIRST_THREAD. */
export function fakeTelegram(t: TestContext, { token = TOKEN as string | null, fails = null as Fails } = {}): FakeTelegram {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-telegram-")));
  t.after(() => rmSync(folder, { recursive: true }));
  const [log, updates, failing, slowness, held, settings, pinned, module] = [path.join(folder, "asked.jsonl"), path.join(folder, "updates.jsonl"), path.join(folder, "fails"), path.join(folder, "slow"), path.join(folder, "held"), path.join(folder, "settings.json"), path.join(folder, "pinned.json"), path.join(folder, "telegram.mjs")];
  writeFileSync(updates, "");
  writeFileSync(failing, fails ?? "");
  writeFileSync(slowness, "0");
  writeFileSync(held, "");
  writeFileSync(settings, JSON.stringify(NEW_BOT));
  writeFileSync(pinned, "{}");
  writeFileSync(
    module,
    `import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { setTimeout } from "node:timers/promises";
const [log, updates, failing, slowness, held, settings, pinned] = ${JSON.stringify([log, updates, failing, slowness, held, settings, pinned])};
const read = () => readFileSync(updates, "utf8").split("\\n").filter(Boolean).map((line) => JSON.parse(line));
const json = (file) => JSON.parse(readFileSync(file, "utf8"));
const refusal = (status, description, more = {}) => new Response(JSON.stringify({ ok: false, error_code: status, description, ...more }), { status });
const rich = ${JSON.stringify(RICH)};
const isRich = ({ rich_message: one, draft_id }, method) => Object.keys(one ?? {}).join() === "markdown" && typeof one.markdown === "string" && one.markdown !== "" && (method === "sendRichMessage" || (Number.isInteger(draft_id) && draft_id !== 0));
const done = (method) => (existsSync(log) ? readFileSync(log, "utf8").split("\\n").filter((line) => line.includes('"method":"' + method + '"') && !line.endsWith('"failed":true}')).length : 0);
globalThis.fetch = async (url, { body, signal }) => {
  const [, token, method] = /^https:\\/\\/api\\.telegram\\.org\\/bot([^/]+)\\/(\\w+)$/.exec(String(url));
  const asked = JSON.parse(body);
  const [how, ...only] = readFileSync(failing, "utf8").split(" ");
  const fails = only.length === 0 || only.includes(method) ? how : "";
  const answers = async () => { while (readFileSync(held, "utf8") === method) await setTimeout(20); };
  if (only.includes(method)) {
    appendFileSync(log, JSON.stringify({ at: Date.now(), token, method, body: asked, failed: true }) + "\\n");
    await answers();
  }
  if (fails === "throws") throw new TypeError("fetch failed for " + url, { cause: new Error("getaddrinfo ENOTFOUND " + url) });
  if (fails === "refuses") return refusal(401, "Unauthorized: " + url);
  if (fails === "rejects" && method !== "getUpdates") return refusal(400, "Bad Request: chat not found");
  if (fails === "waits" && method !== "getUpdates") return refusal(429, "Too Many Requests: retry after ${RETRY_AFTER}", { parameters: { retry_after: ${RETRY_AFTER} } });
  if (method !== "getUpdates") {
    const results = {
      getMe: () => ({ id: 1, is_bot: true, username: "hive_test_bot", ...Object.fromEntries(Object.entries({ ...json(settings), ...json(pinned) }).filter(([, value]) => value !== null)) }),
      setMySettings: () => (writeFileSync(settings, JSON.stringify({ ...json(settings), ...asked })), true),
      sendMessage: () => ({ message_id: done("sendMessage") + done("sendRichMessage") }),
      sendRichMessage: () => ({ message_id: done("sendMessage") + done("sendRichMessage") }),
      sendRichMessageDraft: () => true,
      createForumTopic: () => ({ message_thread_id: ${FIRST_THREAD} - 1 + done("createForumTopic"), name: asked.name }),
      editForumTopic: () => true,
      editMessageText: () => true,
      answerCallbackQuery: () => true,
      sendChatAction: () => true,
      setMyCommands: () => true,
      deleteMyCommands: () => true,
    };
    appendFileSync(log, JSON.stringify({ at: Date.now(), token, method, body: asked }) + "\\n");
    if (results[method] === undefined) return refusal(404, "Not Found");
    const unknown = method === "setMySettings" ? Object.keys(asked).find((name) => !(name in json(settings))) : undefined;
    if (unknown !== undefined) return refusal(400, "Bad Request: there is no setting " + unknown);
    if (method in rich && (Object.keys(asked).some((name) => !rich[method].includes(name)) || !isRich(asked, method))) return refusal(400, "Bad Request: that is no rich message");
    await answers();
    const result = results[method]();
    if (method === "sendMessage") await setTimeout(Number(readFileSync(slowness, "utf8")));
    return Response.json({ ok: true, result });
  }
  for (let tries = 0; tries < 40; tries++) {
    if (signal?.aborted) throw new DOMException("This operation was aborted", "AbortError");
    const waiting = read().filter(({ update_id }) => update_id >= asked.offset);
    const wanted = waiting.filter((update) => !("stopped_message_generation" in update) || asked.allowed_updates.includes("stopped_message_generation"));
    if (wanted.length > 0) return Response.json({ ok: true, result: wanted });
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
  const logged = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as Asked & { at: number }) : []);
  const tried = () => logged().map(({ at: _, ...asked }): Asked => asked);
  return {
    env: { NODE_OPTIONS: `--import=${pathToFileURL(module)}`, ...(token === null ? {} : { HIVE_TELEGRAM_TOKEN: token }) },
    send: (chat, text, sender) => add({ message: message(chat, { text, ...fromOf(chat, sender) }) }),
    reply: (chat, to, text, sender) => add({ message: message(chat, { text, ...fromOf(chat, sender), ...(chat < 0 && { message_thread_id: to }), reply_to_message: message(chat, { message_id: to }) }) }),
    sendIn: (chat, thread, text, to) => {
      const inThread = { message_thread_id: thread, is_topic_message: true };
      const start = { message_id: thread, forum_topic_created: { name: "A thread" } };
      add({ message: message(chat, { ...(text === null ? { photo: [] } : { text }), ...fromOf(chat), ...inThread, reply_to_message: message(chat, { ...inThread, ...(to === undefined ? start : { message_id: to }) }) }) });
    },
    press: (chat, to, data, sender = chat) => add({ callback_query: { id: `press-${next}`, from: { id: sender }, message: message(chat, { message_id: to }), data } }),
    stop: (chat, thread, draft) => add({ stopped_message_generation: { chat: chatOf(chat), message_thread_id: thread, draft_id: draft } }),
    asked: () => tried().filter(({ failed }) => failed !== true),
    tried,
    times: () => logged().map(({ at }) => at),
    count: () => next - 100,
    fail: (fails, ...methods) => writeFileSync(failing, fails === null ? "" : [fails, ...methods].join(" ")),
    slow: (ms) => writeFileSync(slowness, String(ms)),
    hold: (method) => writeFileSync(held, method ?? ""),
    pin: (settings) => writeFileSync(pinned, JSON.stringify(settings)),
  };
}
