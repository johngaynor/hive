// Starts hive: none
// What flow-log.ts reads of the logs of repos in a temporary folder, for the tile Flow
// of hive-v3, and what it prints.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { readLogs } from "../../herdr/mods/hive/flow-log.ts";
import { clonedRepo } from "../fake-claude.ts";

const DAY = 24 * 60 * 60_000;
const NOW = Date.UTC(2026, 11, 23, 12);

/** A line of a log, so many days before `now`. */
const line = (now: number, ago: number, card: string, more: object = {}) => ({ time: new Date(now - ago * DAY).toISOString(), card, run: "1", step: "plan", event: "done", next: "end", seconds: 540, ...more });
const textOf = (...lines: object[]) => lines.map((one) => `${JSON.stringify(one)}\n`).join("");
const logIn = (checkout: string) => path.join(checkout, ".git/hive-log.jsonl");

test("the reader of Flow gives the lines of the last 30 days on the cards of each repo, without those that can't be read, and says whose log it couldn't read", (t) => {
  const [api, web, fresh, broken] = ["api", "web", "fresh", "broken"].map((name) => ({ name, folder: clonedRepo(t, { space: false }).checkout, underWay: [`${name}-card`] })) as [Repo, Repo, Repo, Repo];
  const kept = [line(NOW, 29.9, "a"), line(NOW, 1, "b")];
  const { card: _, ...routines } = line(NOW, 1, "none", { step: "flaky-tests/tests" });
  const damaged = `{"time":"2026-12-2\nnull\n7\n${textOf(line(NOW, 1, "c", { time: "yesterday" }), line(NOW, 1, "c", { step: undefined }), line(NOW, 1, "c", { event: 1 }))}`;
  writeFileSync(logIn(api.folder), `${textOf(line(NOW, 30.1, "old"), kept[0]!)}${damaged}${textOf(routines, kept[1]!)}{"time":"20`);
  writeFileSync(logIn(web.folder), textOf(line(NOW, 2, "d")));
  mkdirSync(logIn(broken.folder)); // Which no one can read as a file.
  const { logs, unread } = readLogs([api, broken, web, fresh], NOW);
  assert.deepEqual(logs, [
    { entries: kept, underWay: ["api-card"] },
    { entries: [line(NOW, 2, "d")], underWay: ["web-card"] },
    { entries: [], underWay: ["fresh-card"] },
  ]);
  assert.deepEqual(unread.map(({ name }) => name), ["broken"]);
  assert.match(unread[0]!.why, /^EISDIR: /);
});

type Repo = { name: string; folder: string; underWay: string[] };

test("flow-log.ts prints the figures of each range, without the cards under way, and the repos whose log it couldn't read, with signs for control characters", (t) => {
  const { checkout } = clonedRepo(t, { space: false });
  const now = Date.now();
  writeFileSync(logIn(checkout), textOf(line(now, 20, "a"), line(now, 10, "b", { step: "pl\u001ban" }), line(now, 1, "c"), line(now, 1, "d")));
  const gone = path.join(checkout, "gone");
  const repos: Repo[] = [{ name: "api", folder: checkout, underWay: ["c"] }, { name: "gone", folder: gone, underWay: [] }];
  const { flows, unread } = JSON.parse(execFileSync(process.execPath, [path.join(import.meta.dirname, "../../herdr/mods/hive/flow-log.ts"), JSON.stringify(repos)], { encoding: "utf8" }));
  const times = { median: "9m", most: "9m", medianAt: 100, mostAt: 100 };
  const flow = (merged: number, ...names: string[]) => ({ merged, took: "0m", sentBack: 0, neededYou: 0, steps: names.map((name) => ({ name, ...times })), waits: { median: null, most: null, medianAt: null, mostAt: null } });
  assert.deepEqual(flows, { "7d": flow(1, "plan"), "14d": flow(2, "plan", "pl␛an"), "30d": flow(3, "plan", "pl␛an") });
  assert.deepEqual(unread.map(({ name }: { name: string }) => name), ["gone"]);
});
