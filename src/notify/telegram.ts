// Telegram, through its Bot API. The token is a part of every URL that it is
// asked at, so no error here passes on what fetch said, which can quote the URL,
// and what Telegram says has the token taken out.

import { HiveError } from "../error.ts";
import { MustWait, Refused, TokenRefused, cutTo, sentence } from "./notifier.ts";
import type { Button, Notifier, Update } from "./notifier.ts";

const API = "https://api.telegram.org";

/** How long Telegram holds an ask for updates while there are none, in seconds. */
const WAIT = 50;

/** How long any other ask may take, in milliseconds. */
const PATIENCE = 30_000;

/** The most characters that a thread's name can have. */
const LONGEST_NAME = 128;

/** The bot's settings of threads, by their names in setMySettings and getMe: what each is to be, what is so then, and how the human has it so in @BotFather. */
const THREADS = [
  { name: "has_topics_enabled", to: true, so: "threads are on", by: "turn on Threaded Mode" },
  { name: "allows_users_to_create_topics", to: false, so: "only hive opens threads", by: "keep users from opening threads" },
];

export const telegram: Notifier = {
  name: "Telegram",
  keys: ["HIVE_TELEGRAM_TOKEN"],
  item: "hive-telegram",
  longest: 4096,

  async check(token) {
    const { username } = (await ask(token, "getMe", {})) as { username?: string };
    return username === undefined ? "bot" : `@${username}`;
  },

  async send(token, chat, text, { silent = false, buttons = [], thread } = {}) {
    const sent = (await ask(token, "sendMessage", {
      chat_id: chatId(chat),
      ...(thread !== undefined && { message_thread_id: thread }),
      text,
      link_preview_options: { is_disabled: true },
      ...(silent && { disable_notification: true }),
      ...(buttons.length > 0 && { reply_markup: keyboard(buttons) }),
    })) as { message_id?: number } | undefined;
    return sent?.message_id ?? 0;
  },

  async edit(token, chat, message, text, buttons = []) {
    await ask(token, "editMessageText", { chat_id: chatId(chat), message_id: message, text, link_preview_options: { is_disabled: true }, reply_markup: keyboard(buttons) });
  },

  async answerPress(token, id) {
    await ask(token, "answerCallbackQuery", { callback_query_id: id });
  },

  async updates(token, offset, signal) {
    const result = await ask(token, "getUpdates", { offset, timeout: WAIT, allowed_updates: ["message", "callback_query", "stopped_message_generation"] }, signal);
    if (!Array.isArray(result)) return [];
    return (result as Told[]).map(({ update_id, message, callback_query, stopped_message_generation: stop }) => {
      if (callback_query !== undefined) {
        const { id, data, from, message: under } = callback_query;
        return { id: update_id, chat: idOf(under?.chat?.id), from: idOf(from?.id), text: "", thread: null, replyTo: null, press: { id: String(id), data: data ?? "", message: under?.message_id ?? null }, stopped: null };
      }
      if (stop !== undefined) {
        // It names no user. A private chat has only one, whose id is the chat's own.
        const chat = idOf(stop.chat?.id);
        const from = chat !== null && /^\d+$/.test(chat) ? chat : null;
        return { id: update_id, chat, from, text: "", thread: stop.message_thread_id ?? null, replyTo: null, press: null, stopped: stop.draft_id ?? null };
      }
      // A message sent as a chat, as an anonymous admin's is, has a stand-in user as its `from`, so it is from no one person.
      const from = message?.sender_chat === undefined ? idOf(message?.from?.id) : null;
      // A reply in a group with no threads can have a message_thread_id too.
      const thread = message?.is_topic_message === true ? (message.message_thread_id ?? null) : null;
      const to = message?.reply_to_message;
      // Telegram has a plain message in a thread as a reply to the message that the thread starts with.
      const isPlain = thread !== null && (to?.message_id === thread || to?.forum_topic_created !== undefined);
      return { id: update_id, chat: idOf(message?.chat?.id), from, text: message?.text ?? "", thread, replyTo: isPlain ? null : (to?.message_id ?? null), press: null, stopped: null };
    }) satisfies Update[];
  },

  async openThread(token, chat, name) {
    const cut = cutTo(name, LONGEST_NAME);
    const made = (await ask(token, "createForumTopic", { chat_id: chatId(chat), name: cut }).catch((error: unknown) => {
      if (!(error instanceof Refused)) throw error;
      throw new Refused(`${sentence(error.message)} If threads are off for the bot, run this on the computer: hive notifier threads on`);
    })) as { message_thread_id?: number } | undefined;
    if (made?.message_thread_id === undefined) throw new HiveError("Telegram said that it did createForumTopic, but not which thread it made.");
    return { thread: made.message_thread_id, name: cut };
  },

  async renameThread(token, chat, thread, name) {
    await ask(token, "editForumTopic", { chat_id: chatId(chat), message_thread_id: thread, name: cutTo(name, LONGEST_NAME) });
  },

  async switchThreadsOn(token) {
    await ask(token, "setMySettings", Object.fromEntries(THREADS.map(({ name, to }) => [name, to]))).catch((error: unknown) => {
      if (!(error instanceof Refused)) throw error;
      throw new Refused(`${sentence(error.message)} So hive could neither switch threads on for the bot nor keep its users from opening any. ${byHand(THREADS)}`);
    });
    // Its answer above says only that Telegram took the change, so what is so now is read.
    const bot = ((await ask(token, "getMe", {})) ?? {}) as Record<string, unknown>;
    const wrong = THREADS.filter(({ name, to }) => bot[name] !== to);
    if (wrong.length === 0) return;
    throw new HiveError(`Telegram took the change, but its getMe doesn't say afterwards that ${wrong.map(({ name, so }) => `${so} (${name} is ${String(bot[name] ?? "missing")})`).join(" or that ")}. ${byHand(wrong)}`);
  },

  async showTyping(token, chat, thread) {
    await ask(token, "sendChatAction", { chat_id: chatId(chat), message_thread_id: thread, action: "typing" });
  },

  rich: {
    longest: 32_768,
    blocks: 500,

    async send(token, chat, thread, markdown) {
      await ask(token, "sendRichMessage", { chat_id: chatId(chat), message_thread_id: thread, rich_message: { markdown } });
    },

    async draft(token, chat, thread, draft, markdown) {
      await ask(token, "sendRichMessageDraft", { chat_id: chatId(chat), message_thread_id: thread, draft_id: draft, rich_message: { markdown }, can_stop: true, keep_on_stop: true });
    },
  },

  async showCommands(token, chat, commands) {
    await ask(token, "setMyCommands", { commands, scope: only(chat) });
  },

  async hideCommands(token, chat) {
    await ask(token, "deleteMyCommands", { scope: only(chat) });
  },
};

/** What Telegram tells of an update, as far as hive reads it. */
interface Told {
  update_id: number;
  message?: Message & { text?: string; reply_to_message?: Message };
  callback_query?: { id: string | number; data?: string; from?: User; message?: Message };
  /** Someone tapped Stop under a draft. */
  stopped_message_generation?: { chat?: { id?: number | string }; message_thread_id?: number; draft_id?: number };
}

interface Message {
  message_id?: number;
  chat?: { id?: number | string };
  /** Who sent it. */
  from?: User;
  /** The chat that it was sent as, as an anonymous admin of a group sends one. */
  sender_chat?: { id?: number | string };
  /** The thread that it is in, which Telegram calls a topic, when `is_topic_message` is true. */
  message_thread_id?: number;
  is_topic_message?: boolean;
  /** On the message that a thread starts with, which has no text. */
  forum_topic_created?: object;
}

interface User {
  id?: number | string;
}

const idOf = (id: number | string | undefined): string | null => (id === undefined ? null : String(id));
const chatId = (chat: string): number | string => (/^-?\d+$/.test(chat) ? Number(chat) : chat);

/** The chat `chat` alone, as what the bot's menu is for. */
const only = (chat: string) => ({ type: "chat", chat_id: chatId(chat) });

/** How the human has the settings `threads` as they are to be, without hive. Either may be so already, as once they have changed it there and Telegram still refuses hive's change, or when getMe is wrong. */
const byHand = (threads: typeof THREADS): string => `Change what isn't so yet for the bot in @BotFather: ${threads.map(({ by }) => by).join(", and ")}.`;

/** The buttons as Telegram has them under a message. */
function keyboard(buttons: Button[][]): { inline_keyboard: object[][] } {
  return { inline_keyboard: buttons.filter((row) => row.length > 0).map((row) => row.map((button) => ("url" in button ? { text: button.text, url: button.url } : { text: button.text, callback_data: button.data }))) };
}

/** Asks Telegram for `method` with `params`, and gives back its result. Throws a HiveError that holds neither the token nor the URL, a Refused one when asking again won't help, a TokenRefused one when it was the token, a MustWait one when Telegram says how long to wait, or the abort when `signal` came. */
async function ask(token: string, method: string, params: object, signal?: AbortSignal): Promise<unknown> {
  const hidden = (text: string) => text.replaceAll(token, "<the token>");
  let status: number;
  let text: string;
  try {
    const response = await fetch(`${API}/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(params),
      signal: AbortSignal.any([...(signal === undefined ? [] : [signal]), AbortSignal.timeout(signal === undefined ? PATIENCE : (WAIT + 30) * 1000)]),
    });
    status = response.status;
    text = await response.text();
  } catch (error) {
    if (signal?.aborted) throw new DOMException("It was stopped.", "AbortError");
    const code = (error as { cause?: { code?: unknown } }).cause?.code;
    throw new HiveError(`Telegram couldn't be reached for ${method}${typeof code === "string" && /^[A-Z_]+$/.test(code) ? `: ${code}` : ""}. Check that this computer is online.`);
  }
  let answer: { ok?: boolean; result?: unknown; description?: unknown; parameters?: { retry_after?: unknown } };
  try {
    answer = JSON.parse(text) as typeof answer;
  } catch {
    answer = {};
  }
  if (answer.ok === true) return answer.result;
  const why = typeof answer.description === "string" ? hidden(answer.description) : `HTTP ${status}`;
  if (status === 401) throw new TokenRefused(`Telegram refused the bot's token: ${why}. Make a new one with @BotFather, and save it in place of the old one.`);
  const seconds = answer.parameters?.retry_after;
  if (status === 429 && typeof seconds === "number" && seconds > 0) throw new MustWait(`Telegram couldn't do ${method}: ${why}`, seconds);
  // Too many asks, or trouble at Telegram's end, may pass. Anything else is about what was asked.
  if (status >= 400 && status < 500 && status !== 429) throw new Refused(`Telegram couldn't do ${method}: ${why}`);
  throw new HiveError(`Telegram couldn't do ${method}: ${why}`);
}
