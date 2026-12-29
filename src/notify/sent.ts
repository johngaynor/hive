// The messages that the notifier has sent to the paired chat and that have buttons or
// take a reply, as it keeps them, so that a press finds what its message is about.

import { readFileSync } from "node:fs";
import { HiveError } from "../error.ts";
import { save } from "../files.ts";
import { notifierFile } from "../runner/reach.ts";
import type { Sent } from "./cards.ts";
import type { Button, Notifier } from "./notifier.ts";

/** How long a message's buttons and replies are kept, in days, as long as the events file keeps its lines. */
const KEPT_DAYS = 8;
const DAY = 24 * 60 * 60 * 1000;

/** The messages sent, and the number of the next. */
interface AllSent {
  next: number;
  sent: Sent[];
}

export function readSent(): AllSent {
  try {
    const all = JSON.parse(readFileSync(notifierFile("sent"), "utf8")) as AllSent;
    if (Number.isInteger(all.next) && Array.isArray(all.sent)) return all;
  } catch {
    // None was sent yet, or what was kept can't be read, so a press of an old button finds nothing.
  }
  return { next: 1, sent: [] };
}

export function saveSent(all: AllSent): void {
  save(notifierFile("sent"), `${JSON.stringify(all)}\n`);
}

/**
 * Takes the number of the next message that is kept, and saves the one after
 * it as the next, at once, with no wait in between. The events, the approvals
 * that an app asks for and the updates are seen to side by side, so one message
 * may be sent while another is, and each has to have a number of its own before
 * it waits for Telegram: a press finds its message by that number alone.
 */
export function reserve(): number {
  const all = readSent();
  saveSent({ ...all, next: all.next + 1 });
  return all.next;
}

/** Keeps `sent` with the messages sent, whose number `reserve` gave, and forgets those older than KEPT_DAYS. */
export function keep(sent: Sent): void {
  // Read again, since another message may have been kept, or a tap that merged may have marked one, while this one was sent.
  const all = readSent();
  saveSent({ next: Math.max(all.next, sent.n + 1), sent: [...all.sent.filter(({ at }) => at > sent.at - KEPT_DAYS * DAY), sent] });
}

/** Puts `text` and `buttons` in place of what the message `sent` had. When it can't, the notifier says why, and goes on. */
export async function editSent(service: Notifier, token: string, sent: Sent, text: string, buttons: Button[][], on: { says: (text: string) => void }): Promise<void> {
  try {
    await service.edit(token, sent.chat, sent.message, text.slice(0, 4096), buttons);
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    on.says(error.message);
  }
}
