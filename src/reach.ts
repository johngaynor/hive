// How hive test and a worker reach the dispatcher of this computer: where its
// files are, how to ask it something, and the lines that tell of a run.
//
// Its token lets whoever has it run any code here. So it is only ever read from
// its file and sent to the dispatcher, and is in no argument, environment or
// output.

import { existsSync, readFileSync } from "node:fs";
import { request } from "node:http";
import type { ClientRequest } from "node:http";
import { homedir } from "node:os";
import path from "node:path";
import { heldSince, isHeld } from "./store.ts";

/** The dispatcher and all that reach it are on this computer. */
export const HOST = "127.0.0.1";

/** What is so while the dispatcher's lock is held. */
export const DISPATCHING = "a dispatcher is running on this computer";

/** One of the dispatcher's files, which are in a folder of their own. */
export function dispatcherFile(name: "lock" | "token" | "port" | "runs.db"): string {
  return path.join(homedir(), ".hive", "dispatcher", name);
}

/** The process of the dispatcher that runs on this computer, and since when, or null when none does. */
export function dispatcherOf(): { pid: number; since: Date } | null {
  return heldSince(dispatcherFile("lock"), DISPATCHING);
}

/** What it takes to reach a dispatcher. */
export interface Dispatcher {
  port: number;
  token: string;
}

/** The dispatcher that runs on this computer, or null when none does, or it can't take a run yet. */
export function dispatcherHere(): Dispatcher | null {
  const file = dispatcherFile("port");
  if (!existsSync(file) || !isHeld(dispatcherFile("lock"), DISPATCHING)) return null;
  try {
    return { port: Number(readFileSync(file, "utf8")), token: readFileSync(dispatcherFile("token"), "utf8") };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return null; // It has just ended.
  }
}

/**
 * Begins a request to the dispatcher. It isn't a fetch, which gives up on an answer that is silent for 5 minutes, as slow tests can be.
 * When the connection breaks or `signal` stops it, whoever waits for the answer or reads it gets the error.
 */
export function ask({ port, token }: Dispatcher, method: "GET" | "POST", route: string, query: Record<string, string>, signal?: AbortSignal): ClientRequest {
  const made = request({ host: HOST, port, method, path: `${route}?${new URLSearchParams(query)}`, headers: { authorization: `Bearer ${token}` }, agent: false, signal });
  made.on("error", () => {}); // Once the answer has begun, no one else here listens for it, and a version of node that gives one then would end this process.
  return made;
}

/**
 * What is told of a run, a line of JSON at a time. The dispatcher says whether it
 * waits or runs. The worker tells the rest: what the tests print, in base64 so
 * that each byte stays as it is, and how the run ended, as its exit code or as
 * why there is none.
 */
export type Line = { waiting: true } | { running: true } | { out: string } | { err: string } | { code: number } | { failed: string };

export function asText(line: Line): string {
  return `${JSON.stringify(line)}\n`;
}

/** The lines in what `from` sends, as they come. It throws when the connection breaks. */
export async function* linesFrom(from: AsyncIterable<Buffer>): AsyncGenerator<Line> {
  let part = "";
  for await (const chunk of from) {
    const lines = (part + chunk.toString("latin1")).split("\n"); // Each byte is a character of its own, so that none is cut in two.
    part = lines.pop()!;
    for (const line of lines) yield JSON.parse(Buffer.from(line, "latin1").toString()) as Line;
  }
}
