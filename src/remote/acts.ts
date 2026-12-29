// The record of what the tools of hive remote that act did, for the human to see
// afterwards what an app did: a line of JSON for each call, also for one that was
// refused, in a file that only the user can read. What came of an approval or a start
// that an app asked for has a line of its own, which the notifier writes. None of
// hive's own tokens is in it.

import { closeSync, writeFileSync } from "node:fs";
import { saidBy } from "../error.ts";
import { openOwn, writeOwn } from "../files.ts";
import type { Request } from "./approvals.ts";
import { remoteFile } from "./files.ts";
import { ToolFailed, cut, ownTokens, withoutTokens } from "./texts.ts";

/** Why a tool can't answer with what it is to give, though it did what it was asked. */
export class DoneAnyway extends ToolFailed {}

/** The line of one call, until it is written. */
export interface Act {
  /** Notes the name of the card's worktree, or of the issue that is to start, once that is found. */
  of: (card: string) => void;
  /** Notes the id of the request that the call made, so that the line says that it asked. */
  asks: (request: string) => void;
  /** Writes the line, which says that the call was refused when `why` says why, in the words of the answer, which has no token. It never throws, since what was done counts for more. */
  ends: (why: string | null) => void;
}

/** Begins the line of a call of `tool`, which was given `given`. The file is opened here, before the tool does anything, so that it does nothing that can't be written down: it throws a ToolFailed then. `says` is told why, and also when the line can't be written later on. */
export function actOf(tool: string, given: unknown, says: (text: string) => void): Act {
  const file = remoteFile("acts.jsonl");
  let opened: number;
  try {
    opened = openOwn(file, "a");
  } catch (error) {
    says(`hive remote can't write to ${file}, so ${tool} did nothing: ${saidBy(error)}`);
    throw new ToolFailed(`hive can't write down what ${tool} does, so it did nothing. What hive remote prints says why.`);
  }
  const asked = Object(given)[tool === "start_card" ? "issue" : "card"] as unknown;
  let card = typeof asked === "string" ? asked : null;
  let request: string | null = null;
  const ends = (why: string | null) => {
    try {
      const did = why !== null ? { did: "refused", why } : request !== null ? { did: "asked", request } : { did: "done" };
      const line = { time: new Date().toISOString(), tool, ...fit(card, given), ...did };
      writeFileSync(opened, `${JSON.stringify(line)}\n`); // In one write, since several calls may be at it at once.
    } catch (error) {
      says(`hive remote couldn't write to ${file} what ${tool} did: ${saidBy(error)}`);
    } finally {
      closeSync(opened);
    }
  };
  return { of: (name) => (card = name), asks: (id) => (request = id), ends };
}

/** What came of what approve_card or start_card asked for. When the human confirmed it, `why` says why hive didn't do it, or what failed once it had. */
export type Outcome = { did: "refused by you" | "lapsed" } | { did: "approved" | "started"; why?: string } | { did: "not approved" | "not started"; why: string };

/** Writes the line of what came of the request, where `card` is the issue of one to start a card. It never throws, and `says` is told when it can't be written, since what was done counts for more. While hive can't read one of its tokens, `card` and `why` are null, since that may be in them. */
export function noteOutcome(request: Request, outcome: Outcome, says: (text: string) => void): void {
  const file = remoteFile("acts.jsonl");
  const { id } = request;
  const [tool, card, what] = request.tool === "start_card" ? [request.tool, request.issue, "start"] : ["approve_card", request.card, "approval"];
  try {
    const tokens = tokensOrNull();
    const clean = (text: string) => (tokens === null ? null : cut(withoutTokens(text, tokens)));
    const line = { time: new Date().toISOString(), tool, card: clean(card), request: id, did: outcome.did, ...("why" in outcome && outcome.why !== undefined && { why: clean(outcome.why) }) };
    writeOwn(file, `${JSON.stringify(line)}\n`, "a"); // In one write, since hive remote may be at it too.
  } catch (error) {
    says(`The notifier couldn't write to ${file} what came of the ${what} of ${card}: ${saidBy(error)}`);
  }
}

/** The most characters of what was given that the record has, as JSON. That holds the longest text that answer_card takes, where JSON may write each character as six. */
const LONGEST_GIVEN = 30_000;

/** The card and what was given, as the record has them: with no token of hive's, and cut. Both are null while hive can't read one of its tokens, since that may be in them. */
function fit(card: string | null, given: unknown): { card: string | null; given: unknown } {
  const tokens = tokensOrNull();
  if (tokens === null) return { card: null, given: null };
  const text = withoutTokens(jsonOf(given), tokens.map((token) => JSON.stringify(token).slice(1, -1))); // As JSON writes a token.
  const short = cut(text, LONGEST_GIVEN);
  return { card: card === null ? null : cut(withoutTokens(card, tokens)), given: short === text ? JSON.parse(text) : short };
}

/** hive's own tokens, or null while it can't read one of them. */
function tokensOrNull(): string[] | null {
  try {
    return ownTokens();
  } catch (error) {
    if (error instanceof ToolFailed) return null;
    throw error;
  }
}

/** What was given, as JSON, or that it is nested too deeply for that. */
function jsonOf(given: unknown): string {
  try {
    return JSON.stringify(given ?? null);
  } catch (error) {
    if (error instanceof RangeError) return '"(nested too deeply to be written down)"';
    throw error;
  }
}
