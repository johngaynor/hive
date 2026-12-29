// What hive needs of a service that delivers what it tells the human, such as a
// chat on their phone. Each service is a file of its own beside this one, and
// index.ts lists them, as src/trackers/ does for the trackers.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { HiveError } from "../error.ts";

export interface Notifier {
  /** What it is called in a message, such as Telegram. */
  name: string;
  /** The environment variables that hold its token, the first of which hive reads. No agent's session, test, worker or chat is given them. */
  keys: string[];
  /** The macOS keychain item that holds its token when no variable does. */
  item: string;
  /** The most characters that a message can have, as a string's `length` counts them. */
  longest: number;
  /** Checks that the service takes the token, and gives back what the bot is called there. Throws a HiveError that says why when it doesn't. */
  check(token: string): Promise<string>;
  /** Sends `text` to the chat `chat`, and gives back the id of the message there. Throws a HiveError that says why when it can't, a Refused one when trying again won't help. */
  send(token: string, chat: string, text: string, options?: Sending): Promise<number>;
  /** Puts `text` and `buttons` in place of what the message `message` in `chat` had. Throws as send does. */
  edit(token: string, chat: string, message: number, text: string, buttons?: Button[][]): Promise<void>;
  /** Tells the service that the press `id` was taken, so that the button stops waiting. Throws as send does. */
  answerPress(token: string, id: string): Promise<void>;
  /** Waits for the updates from `offset` on, until there is one or the service ends the wait, or `signal` comes, and gives them back. Throws a HiveError that says why when they can't be read. */
  updates(token: string, offset: number, signal: AbortSignal): Promise<Update[]>;
  /** Opens a thread called `name` in the private chat `chat`, and gives back its id and its name, which is cut when it was too long. Throws as send does. A service that has no threads leaves it out. */
  openThread?(token: string, chat: string, name: string): Promise<{ thread: number; name: string }>;
  /** Calls the thread `thread` of the private chat `chat` `name` from now on, which is cut when it is too long. Throws as send does. A service that has no threads leaves it out. */
  renameThread?(token: string, chat: string, thread: number, name: string): Promise<void>;
  /** Switches threads on for the bot, and keeps its users from opening any, so that only hive does. Throws as send does, and also a HiveError that says which isn't so when the service doesn't say afterwards that both are. A service that has no threads leaves it out. */
  switchThreadsOn?(token: string): Promise<void>;
  /** Shows for a few seconds, in the thread `thread` of `chat`, that the bot is typing. Throws as send does. */
  showTyping?(token: string, chat: string, thread: number): Promise<void>;
  /** How it shows Markdown. A service that can't leaves it out. */
  rich?: Rich;
  /** Has the bot's menu in `chat`, and in no other chat, list `commands`, in their order. Throws as send does. A service that has no such menu leaves it out. */
  showCommands?(token: string, chat: string, commands: Command[]): Promise<void>;
  /** Takes away the menu that showCommands gave `chat`, also when it has none. Throws as send does. A service that has no such menu leaves it out. */
  hideCommands?(token: string, chat: string): Promise<void>;
}

/** How a service shows Markdown in the threads of a private chat. */
export interface Rich {
  /** The most characters that such a message can have, as a string's `length` counts them. */
  longest: number;
  /** The most blocks that it can have, such as paragraphs, list items and rows of a table. */
  blocks: number;
  /** Sends `markdown` to the thread `thread` of `chat`. Throws as `send` of the service does. */
  send(token: string, chat: string, thread: number, markdown: string): Promise<void>;
  /** Shows `markdown` in the thread for a while as what is being written, with a Stop, in place of what the last one with the same number `draft` showed. An update says when Stop is tapped, with that number. Throws as `send` of the service does. */
  draft(token: string, chat: string, thread: number, draft: number, markdown: string): Promise<void>;
}

/** A command that the bot takes, without the slash before it, and what it does. */
export interface Command {
  command: string;
  description: string;
}

/** How a message is sent: with no sound, with buttons under it, in rows, and in a thread of the chat, or in its main view with none. */
export interface Sending {
  silent?: boolean;
  buttons?: Button[][];
  thread?: number;
}

/** A button under a message: one that the bot is told of when it is pressed, with `data`, or one that opens `url`. */
export type Button = { text: string; data: string } | { text: string; url: string };

/** What someone sent the bot. */
export interface Update {
  /** Its number, which the next ask for updates goes on from. */
  id: number;
  /** The chat it came from, or null when it is no message in a chat. */
  chat: string | null;
  /** The user who sent it, or null when no one person did, as with a message that an anonymous admin of a group sends as the chat. */
  from: string | null;
  /** What it says, which is empty when it has no text. Never to be logged, since anyone can send the bot anything. */
  text: string;
  /** The thread of the chat that it was sent in, or null when it was sent in none, or is a press. */
  thread: number | null;
  /** The id of the message that it replies to, or null when it is no reply. */
  replyTo: number | null;
  /** The button that was pressed, or null when it is no press: the press's own id, what the button holds, and the id of the message that it is under, or null when the service doesn't say. */
  press: { id: string; data: string; message: number | null } | null;
  /** The number of the draft whose Stop was tapped, or null when none was. */
  stopped: number | null;
}

/** The service takes nothing more for `seconds` seconds. */
export class MustWait extends HiveError {
  readonly seconds: number;

  constructor(message: string, seconds: number) {
    super(message);
    this.seconds = seconds;
  }
}

/** A refusal that won't change when the same is asked again, such as of a message that the service can't take. */
export class Refused extends HiveError {}

/** A refusal of the token, which lasts until the human has saved another one. */
export class TokenRefused extends HiveError {}

/** How often the notifier looks for what is new to send, in milliseconds. */
export const LOOK = 500;

/** How long the notifier waits after the service couldn't be asked, before it tries again, in milliseconds. */
export const AGAIN = 5000;

/** The start of `text`, of at most `longest` characters as its `length` counts them, with no emoji or other character cut in half. */
export function cutTo(text: string, longest: number): string {
  if (text.length <= longest) return text;
  return text.slice(0, /[\uD800-\uDBFF]/.test(text[longest - 1]!) ? longest - 1 : longest); // Such a character has two halves, and this is a first one.
}

/** `text` with a full stop at its end, for another sentence to come after it. */
export const sentence = (text: string): string => text.replace(/\.?$/, ".");

/** How long the keychain has to answer, in milliseconds. */
const PATIENCE = 30_000;

/** The token of `notifier`, from its variable or else from the keychain. Throws a HiveError that says how to save one when there is none. */
export async function findToken(notifier: Notifier): Promise<string> {
  const [variable] = notifier.keys;
  const set = process.env[variable!]?.trim() ?? "";
  if (set !== "") return set;
  // Whatever goes wrong, there is no token to be had there, such as with no such item, or on a computer that isn't a Mac.
  const asked = promisify(execFile)("security", ["find-generic-password", "-s", notifier.item, "-w"], { timeout: PATIENCE });
  const found = await asked.then(({ stdout }) => stdout.trim(), () => "");
  if (found !== "") return found;
  throw new HiveError(`${variable} isn't set, and hive found no token in the macOS keychain either, in an item called ${notifier.item}. Make a bot with @BotFather in ${notifier.name}, then save its token in the keychain with this, which asks for it:\n  security add-generic-password -U -s ${notifier.item} -a "$USER" -w`);
}
