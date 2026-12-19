// Telegram, through its Bot API. The token is a part of every URL that it is
// asked at, so no error here passes on what fetch said, which can quote the URL,
// and what Telegram says has the token taken out.

import { HiveError } from "../error.ts";
import type { Notifier, Update } from "./notifier.ts";

const API = "https://api.telegram.org";

/** How long Telegram holds an ask for updates while there are none, in seconds. */
const WAIT = 50;

/** How long any other ask may take, in milliseconds. */
const PATIENCE = 30_000;

export const telegram: Notifier = {
  name: "Telegram",
  keys: ["HIVE_TELEGRAM_TOKEN"],
  item: "hive-telegram",

  async check(token) {
    const { username } = (await ask(token, "getMe", {})) as { username?: string };
    return username === undefined ? "bot" : `@${username}`;
  },

  async send(token, chat, text) {
    await ask(token, "sendMessage", { chat_id: /^-?\d+$/.test(chat) ? Number(chat) : chat, text });
  },

  async updates(token, offset, signal) {
    const result = await ask(token, "getUpdates", { offset, timeout: WAIT, allowed_updates: ["message"] }, signal);
    if (!Array.isArray(result)) return [];
    return (result as { update_id: number; message?: { chat?: { id?: number | string }; text?: string } }[]).map(({ update_id, message }) => ({
      id: update_id,
      chat: message?.chat?.id === undefined ? null : String(message.chat.id),
      text: message?.text ?? "",
    })) satisfies Update[];
  },
};

/** Asks Telegram for `method` with `params`, and gives back its result. Throws a HiveError that holds neither the token nor the URL, or the abort when `signal` came. */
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
  let answer: { ok?: boolean; result?: unknown; description?: unknown };
  try {
    answer = JSON.parse(text) as typeof answer;
  } catch {
    answer = {};
  }
  if (answer.ok === true) return answer.result;
  const why = typeof answer.description === "string" ? hidden(answer.description) : `HTTP ${status}`;
  if (status === 401) throw new HiveError(`Telegram refused the bot's token: ${why}. Make a new one with @BotFather, and save it in place of the old one.`);
  throw new HiveError(`Telegram couldn't do ${method}: ${why}`);
}
