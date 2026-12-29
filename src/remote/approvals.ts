// The approvals that an AI app has asked for with approve_card and that the human
// has yet to confirm, each in a file of its own that only the user can read. hive
// remote makes the files, and the notifier, which is another process, sends each to
// the paired chat and removes it once it was answered or has lapsed.

import { randomUUID } from "node:crypto";
import { readdirSync, rmSync } from "node:fs";
import path from "node:path";
import type { Card } from "../card/overview.ts";
import { HiveError, saidBy } from "../error.ts";
import { hiveFolder, read, save } from "../files.ts";
import { remoteFile } from "./files.ts";

/** How long a request waits, in minutes. */
export const MINUTES = 15;

/** The most requests that wait at once. */
export const MOST = 10;

/** What an app asked to approve. */
export interface Approval {
  id: string;
  /** When it was asked, and when it lapses, in UTC. */
  asked: string;
  lapses: string;
  /** The name of the card's worktree, what the card is called in the message, which is its issue or else that name, its title, and the worktree. */
  card: string;
  label: string;
  title: string;
  worktree: string;
  /** The key of the gate that the card waits at, as Asks of overview.ts has it. */
  key: string;
  /** What the step before the gate handed on. */
  text: string;
  /** The links of its issue and its pull request, or null where it has none. */
  issue: string | null;
  pull: string | null;
}

const TEXTS = ["id", "asked", "lapses", "card", "label", "title", "worktree", "key", "text"] as const;

const fileOf = (id: string): string => path.join(remoteFile("approvals"), `${id}.json`);

/** Keeps a request that is asked now, and gives it back. */
export function keepApproval(what: Omit<Approval, "id" | "asked" | "lapses">): Approval {
  const now = Date.now();
  const approval: Approval = { id: randomUUID(), asked: new Date(now).toISOString(), lapses: new Date(now + MINUTES * 60_000).toISOString(), ...what };
  hiveFolder("remote", "approvals");
  save(fileOf(approval.id), `${JSON.stringify(approval)}\n`);
  return approval;
}

/** Each request that is kept, the oldest first, also one that has lapsed and that the notifier has yet to see to. Throws a HiveError when their folder or one of them can't be read. */
export function keptApprovals(): Approval[] {
  const folder = remoteFile("approvals");
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new HiveError(`${folder} can't be read: ${saidBy(error)}`);
  }
  const all = names.flatMap((name) => (name.endsWith(".json") ? (readApproval(name.slice(0, -".json".length)) ?? []) : []));
  return all.sort((a, b) => Date.parse(a.asked) - Date.parse(b.asked));
}

/** The request with that id, or null when there is none, or its file has no request in it. Throws a HiveError when the file is there and can't be read, since a request may wait in it. */
export function readApproval(id: string): Approval | null {
  const file = fileOf(id);
  let text: string | null;
  try {
    text = read(file);
  } catch (error) {
    throw new HiveError(`${file} can't be read: ${saidBy(error)}`);
  }
  if (text === null) return null;
  try {
    const found = JSON.parse(text) as Approval;
    const isLink = (link: unknown) => link === null || typeof link === "string";
    const isOne = TEXTS.every((name) => typeof found[name] === "string") && isLink(found.issue) && isLink(found.pull);
    return isOne && found.id === id && !Number.isNaN(Date.parse(found.asked)) && !Number.isNaN(Date.parse(found.lapses)) ? found : null;
  } catch {
    return null;
  }
}

/** Whether the request still waits for the human, and hasn't lapsed. */
export const isWaiting = ({ lapses }: Approval): boolean => Date.parse(lapses) > Date.now();

/** The requests that still wait for the human, the oldest first, given the `cards` as they stand now. One whose card is there and no longer at that gate, as when it was approved in Herdr, waits for nobody. Throws as keptApprovals does. */
export function waitingApprovals(cards: Pick<Card, "folder" | "asks">[]): Approval[] {
  const isAtGate = ({ worktree, key }: Approval) => {
    const card = cards.find(({ folder }) => folder === worktree);
    return card === undefined || card.asks?.key === key;
  };
  return keptApprovals().filter((approval) => isWaiting(approval) && isAtGate(approval));
}

/** Forgets the request with that id, once it was answered or has lapsed. */
export function removeApproval(id: string): void {
  rmSync(fileOf(id), { force: true });
}
