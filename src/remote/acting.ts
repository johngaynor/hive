// What the tools of hive remote that act on a card share: what each is given, the
// card as it stands once hive's command has run in its worktree, and how a text says
// how it stands. What such a command prints names folders, commands and processes, so
// none of that is given.

import type { runIn } from "../card/stop-way.ts";
import { DoneAnyway } from "./acts.ts";
import { noCard, wholeOf } from "./card.ts";
import type { WholeCard } from "./card.ts";
import { readCards } from "./cards.ts";
import type { FoundCard } from "./cards.ts";
import { ToolFailed } from "./texts.ts";

/** What a tool that acts on a card is given. */
export interface Acting {
  /** Is told the name of the card's worktree, once the card is found. */
  of: (card: string) => void;
  /** Is told what an answer can't say. */
  says: (text: string) => void;
  /** Runs hive's command in the card's worktree, as runIn does. */
  run: typeof runIn;
}

/** The card in `folder`, read anew. It is found by that, since another card may have its issue or its name by now. Throws a ToolFailed when it is gone. */
export function again(folder: string): { one: FoundCard; whole: WholeCard } {
  const read = readCards();
  const one = read.found.find(({ card }) => card.folder === folder);
  if (one === undefined) throw noCard(read);
  return { one, whole: wholeOf(one, read.hidden) };
}

/** Has `says` told how `command` ended in `folder`, and what it printed, unless it ended well. */
export function tellEnd({ ok, said, isLate }: Awaited<ReturnType<typeof runIn>>, command: string, folder: string, says: Acting["says"]): void {
  if (!ok) says(`${command} ${isLate ? "took longer than 2 minutes, so hive remote ended it," : "ended with an error"} in ${folder}: ${said}`);
}

/** Says `text`, and why the card in `folder` can't be given, which is the `error` that again threw once `command` had run there. `says` is told that where an answer can't have it. */
export function cantGive(text: string, error: unknown, folder: string, command: string, says: Acting["says"]): DoneAnyway {
  if (error instanceof ToolFailed) return new DoneAnyway(`${text} ${error.message}`);
  says(`hive remote couldn't read the card in ${folder} once it had run ${command}: ${String(error)}`);
  return new DoneAnyway(`${text} What hive remote prints says why.`);
}

/** The text, and how the card stands now. */
export function withNow(text: string, { status, step }: WholeCard): string {
  return `${text} It is now ${status}${step === null ? "" : `: ${step}`}.`;
}
