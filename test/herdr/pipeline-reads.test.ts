// Starts hive: none
// What pipeline-reads.ts reads of the events file and of the logs of repos in a temporary
// folder, for the tile Pipeline of hive-v3, and what it prints.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { readPipeline } from "../../herdr/mods/hive/pipeline-reads.ts";
import { clonedRepo } from "../fake-claude.ts";

const DAY = 24 * 60 * 60_000;
const NOW = Date.UTC(2026, 11, 23, 12);
const SCRIPT = path.join(import.meta.dirname, "../../herdr/mods/hive/pipeline-reads.ts");
const EVENTS = path.join(process.env.HOME!, ".hive/events.jsonl");

const at = (now: number, ago: number) => new Date(now - ago * DAY).toISOString();
/** A line of a log, so many days before `now`, and what is read of it in the repo. */
const line = (now: number, ago: number, more: object = {}) => ({ time: at(now, ago), card: "a", run: "1", step: "plan", event: "done", next: "build", seconds: 540, ...more });
const readOf = (repo: string, { time, step, event, seconds }: ReturnType<typeof line>) => ({ repo, time, step, event, seconds });
/** A line of the events file on a card that merged. */
const merged = (repo: string, more: object = {}) => ({ id: "1", time: at(NOW, 0.1), event: "merged", repo, card: "lab-12-a-card", title: "A card", summary: "Merged", ...more });
const textOf = (...lines: unknown[]) => lines.map((one) => `${JSON.stringify(one)}\n`).join("");
const logIn = (checkout: string) => path.join(checkout, ".git/hive-log.jsonl");
const repoOf = (t: TestContext) => clonedRepo(t, { space: false }).checkout;

/** The events file has this text for the test, or isn't there with null, and is gone after it. */
function events(t: TestContext, text: string | null): void {
  rmSync(EVENTS, { recursive: true, force: true });
  t.after(() => rmSync(EVENTS, { recursive: true, force: true }));
  if (text === null) return;
  mkdirSync(path.dirname(EVENTS), { recursive: true });
  writeFileSync(EVENTS, text);
}

test("the reader of Pipeline gives the lines of the last 7 days on the steps that ended in each repo's log, without those that can't be read, and says whose log it couldn't read", (t) => {
  events(t, null);
  const [api, web, fresh, broken] = [repoOf(t), repoOf(t), repoOf(t), repoOf(t)] as [string, string, string, string];
  const kept = [line(NOW, 6.9), line(NOW, 1, { step: "build", event: "crashed", seconds: 7 })];
  const skipped = [
    null,
    7,
    line(NOW, 7.1),
    line(NOW, 1, { time: undefined }),
    line(NOW, 1, { time: "yesterday" }),
    line(NOW, 1, { step: undefined }),
    line(NOW, 1, { event: undefined }),
    line(NOW, 1, { event: "started", seconds: undefined }),
    line(NOW, 1, { seconds: "540" }),
    line(NOW, 1, { step: "build/tests", event: "failed" }),
  ];
  writeFileSync(logIn(api), `{"time":"2026-12-2\n${textOf(kept[0], ...skipped, kept[1])}{"time":"20`);
  writeFileSync(logIn(web), textOf(line(NOW, 2)));
  mkdirSync(logIn(broken)); // Which no one can read as a file.
  const { merged, lines, unread } = readPipeline([api, broken, web, fresh], NOW);
  assert.deepEqual(lines, [...kept.map((one) => readOf(api, one)), readOf(web, line(NOW, 2))]);
  assert.deepEqual(merged, [], "there is no events file");
  assert.deepEqual(unread.map(({ repo }) => repo), [broken]);
  assert.match(unread[0]!.why, /^EISDIR: /);
});

test("the reader of Pipeline gives the cards of the given repos that merged, by their issue's name or their own, without the lines that can't be read", (t) => {
  const [api, web] = [repoOf(t), repoOf(t)];
  const factory = "/hive/factories/main";
  /** Each row is what a line has beside the rest, and what is read of it, or null when it is skipped. */
  const LINES: [more: object, read: object | null][] = [
    [{ issue: "https://linear.app/acme/issue/LAB-12/a-card", factory }, { name: "LAB-12", title: "A card", factory }],
    [{ issue: "https://github.com/issue/api/issues/34" }, { name: "#34", title: "A card" }],
    [{ issue: "https://example.com/34" }, { name: "lab-12-a-card", title: "A card" }],
    [{ issue: 5, factory: 6 }, { name: "lab-12-a-card", title: "A card" }],
    [{ title: undefined }, { name: "lab-12-a-card", title: "lab-12-a-card" }],
    [{ event: "started" }, null],
    [{ repo: "/elsewhere" }, null],
    [{ repo: undefined }, null],
    [{ time: undefined }, null],
    [{ time: "today" }, null],
    [{ card: undefined }, null],
  ];
  events(t, `${textOf(null, 7)}{"time":"2026\n${textOf(...LINES.map(([more], i) => merged(api, { pull: `https://github.com/acme/api/pull/${i}`, ...more })), merged(web))}{"id`);
  const time = at(NOW, 0.1);
  assert.deepEqual(readPipeline([api, web], NOW).merged, [
    ...LINES.flatMap(([, read]) => (read === null ? [] : [{ repo: api, time, ...read }])),
    { repo: web, time, name: "lab-12-a-card", title: "A card" },
  ]);
  assert.deepEqual(readPipeline([web], NOW).merged.map(({ repo }) => repo), [web]);
});

test("the reader of Pipeline gives a merge that the events file has several times once, as of its first line, and each merge of a card that was started again", (t) => {
  const [api, web] = [repoOf(t), repoOf(t)];
  const pull = (number: number) => ({ pull: `https://github.com/acme/api/pull/${number}` });
  /** Each row is a line, by its repo, how many days ago it was written and what else it has, and whether it counts. */
  const LINES: [what: string, repo: string, ago: number, more: object, counts: boolean][] = [
    ["merged yesterday", api, 1.1, { card: "kept", ...pull(1) }, true],
    ["merged today", api, 0.3, { card: "again", ...pull(2) }, true],
    ["the one of yesterday again", api, 0.2, { card: "kept", ...pull(1) }, false],
    ["the one of today again", api, 0.19, { card: "again", ...pull(2) }, false],
    ["and once more", api, 0.18, { card: "again", ...pull(2) }, false],
    ["another pull request of a card of that name", api, 0.17, { card: "again", ...pull(3) }, true],
    ["a card of that name in another repo", web, 0.16, { card: "again", ...pull(2) }, true],
    ["one with no link", api, 0.15, { card: "bare" }, true],
    ["that one again", api, 0.14, { card: "bare" }, false],
    ["another card with no link", api, 0.13, { card: "bare-too" }, true],
  ];
  events(t, textOf(...LINES.map(([, repo, ago, more]) => merged(repo, { time: at(NOW, ago), ...more }))));
  const read = readPipeline([api, web], NOW).merged.map(({ time }) => time);
  assert.deepEqual(LINES.filter(([, , ago]) => read.includes(at(NOW, ago))).map(([what]) => what), LINES.filter(([, , , , counts]) => counts).map(([what]) => what));
});

test("pipeline-reads.ts prints what it read of the repos that it is given, and fails with why when the events file can't be read", (t) => {
  const api = repoOf(t);
  const gone = path.join(api, "gone");
  const now = Date.now();
  events(t, textOf(merged(api)));
  const ended = line(now, 1);
  writeFileSync(logIn(api), textOf(ended, line(now, 8)));
  const { merged: cards, lines, unread } = JSON.parse(execFileSync(process.execPath, [SCRIPT, api, gone], { encoding: "utf8" }));
  assert.deepEqual(cards, [{ repo: api, time: at(NOW, 0.1), name: "lab-12-a-card", title: "A card" }]);
  assert.deepEqual(lines, [readOf(api, ended)]);
  assert.deepEqual(unread.map(({ repo }: { repo: string }) => repo), [gone]);

  rmSync(EVENTS);
  mkdirSync(EVENTS);
  const { status, stdout, stderr } = spawnSync(process.execPath, [SCRIPT, api], { encoding: "utf8" });
  assert.deepEqual([status, stdout], [1, ""]);
  assert.match(stderr, /^Error: EISDIR: /m);
});
