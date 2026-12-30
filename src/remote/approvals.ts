// What an AI app has asked for with approve_card or start_card and the human has yet
// to confirm, each request in a file of its own that only the user can read. hive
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

/** The most requests that wait at once, of both tools together. */
export const MOST = 10;

/** What each request has. */
interface Asked {
  id: string;
  /** When it was asked, and when it lapses, in UTC. */
  asked: string;
  lapses: string;
}

/** What an app asked to approve. */
export interface Approval extends Asked {
  /** Not there, by which it is told from a Start. */
  tool?: undefined;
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

/** What an app asked to start. */
export interface Start extends Asked {
  tool: "start_card";
  /** The issue's name, such as LAB-123 or #12, its title and its link. */
  issue: string;
  title: string;
  link: string;
  /** The names of the space and of the repo there that the card would start in, and that repo's main folder. */
  space: string;
  repo: string;
  main: string;
}

/** What an app asked for that waits for the human. */
export type Request = Approval | Start;

/** The fields of each kind of request that are texts. */
const APPROVAL_TEXTS = ["card", "label", "title", "worktree", "key", "text"] satisfies (keyof Approval)[];
const START_TEXTS = ["issue", "title", "link", "space", "repo", "main"] satisfies (keyof Start)[];

const fileOf = (id: string): string => path.join(remoteFile("approvals"), `${id}.json`);

/** Keeps a request that is asked now, and gives back its id. */
export function keepRequest(what: Omit<Approval, keyof Asked> | Omit<Start, keyof Asked>): string {
  const now = Date.now();
  const id = randomUUID();
  hiveFolder("remote", "approvals");
  save(fileOf(id), `${JSON.stringify({ id, asked: new Date(now).toISOString(), lapses: new Date(now + MINUTES * 60_000).toISOString(), ...what })}\n`);
  return id;
}

/** Each request that is kept, the oldest first, also one that has lapsed and that the notifier has yet to see to. Throws a HiveError when their folder or one of them can't be read. */
export function keptRequests(): Request[] {
  const folder = remoteFile("approvals");
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new HiveError(`${folder} can't be read: ${saidBy(error)}`);
  }
  const all = names.flatMap((name) => (name.endsWith(".json") ? (readRequest(name.slice(0, -".json".length)) ?? []) : []));
  return all.sort((a, b) => Date.parse(a.asked) - Date.parse(b.asked));
}

/** The request with that id, or null when there is none, or its file has no request in it. Throws a HiveError when the file is there and can't be read, since a request may wait in it. */
export function readRequest(id: string): Request | null {
  const file = fileOf(id);
  let text: string | null;
  try {
    text = read(file);
  } catch (error) {
    throw new HiveError(`${file} can't be read: ${saidBy(error)}`);
  }
  if (text === null) return null;
  try {
    const found = JSON.parse(text) as Record<string, unknown>;
    const isDate = (date: unknown) => typeof date === "string" && !Number.isNaN(Date.parse(date));
    return found.id === id && isDate(found.asked) && isDate(found.lapses) && (isApproval(found) || isStart(found)) ? (found as unknown as Request) : null;
  } catch {
    return null;
  }
}

const hasTexts = (found: Record<string, unknown>, names: string[]) => names.every((name) => typeof found[name] === "string");

function isApproval(found: Record<string, unknown>): boolean {
  const isLink = (link: unknown) => link === null || typeof link === "string";
  return found.tool === undefined && hasTexts(found, APPROVAL_TEXTS) && isLink(found.issue) && isLink(found.pull);
}

const isStart = (found: Record<string, unknown>): boolean => found.tool === "start_card" && hasTexts(found, START_TEXTS);

/** Whether the request still waits for the human, and hasn't lapsed. */
export const isWaiting = ({ lapses }: Pick<Request, "lapses">): boolean => Date.parse(lapses) > Date.now();

/** The requests that still wait for the human, the oldest first, given the `cards` as they stand now. An approval whose card is there and no longer at that gate, as when it was approved in Herdr, waits for nobody. Throws as keptRequests does. */
export function waitingRequests(cards: Pick<Card, "folder" | "asks">[]): Request[] {
  const isAtGate = ({ worktree, key }: Approval) => {
    const card = cards.find(({ folder }) => folder === worktree);
    return card === undefined || card.asks?.key === key;
  };
  return keptRequests().filter((request) => isWaiting(request) && (request.tool === "start_card" || isAtGate(request)));
}

/** Forgets the request with that id, once it was answered or has lapsed. */
export function removeRequest(id: string): void {
  rmSync(fileOf(id), { force: true });
}
