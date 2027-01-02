// Starts hive: none
// What merges.ts prints of the events file, for the comb of the tile Needs you and the strip
// of hours under it: the merges of the last 24 hours. The script gets a home folder of the
// test's own, so that no events file but that one is read or changed.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const SCRIPT = path.join(import.meta.dirname, "../../herdr/mods/hive/merges.ts");
const [API, WEB, OTHER] = ["/code/api", "/code/web", "/code/other"];

test("merges.ts prints each merge of the last 24 hours in the given repos once, as of its first line, with the card's worktree, and fails with why when the events file can't be read", (t) => {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-merges-")));
  t.after(() => rmSync(home, { recursive: true }));
  const events = path.join(home, ".hive/events.jsonl");
  /** What merges.ts does when it is given these folders. */
  const run = (...folders: string[]) => spawnSync(process.execPath, [SCRIPT, ...folders], { encoding: "utf8", env: { ...process.env, HOME: home } });
  assert.deepEqual(JSON.parse(run(API).stdout), [], "there is no events file");

  const now = Date.now();
  /** Each row is a line, by its repo, how long ago it was written, its card and what else it has, and whether it is printed. */
  const LINES: [what: string, repo: string, ago: number, card: string, more: object, isPrinted: boolean][] = [
    ["over a day ago", API, 24 * HOUR + MINUTE, "old", {}, false],
    ["some minutes under a day ago", API, 24 * HOUR - 10 * MINUTE, "last", {}, true],
    ["a second line on the merge of over a day ago", API, HOUR, "old", {}, false],
    ["just now", WEB, 0, "new", {}, true],
    ["another one on that merge", WEB, 0, "new", {}, false],
    ["in a repo that isn't asked for", OTHER, HOUR, "other", {}, false],
    ["a card that started", API, HOUR, "started", { event: "started" }, false],
    ["with no worktree", API, HOUR, "bare", { worktree: undefined }, true],
    ["with a worktree that is no text", API, HOUR, "odd", { worktree: 7 }, true],
    ["with no time", API, HOUR, "untimed", { time: undefined }, false],
    ["a line with one on that merge", API, HOUR, "untimed", {}, true],
    ["with a time that is none", API, HOUR, "mistimed", { time: "today" }, false],
    ["a line with one on that merge too", API, HOUR, "mistimed", {}, true],
    ["with no card", API, HOUR, "none", { card: undefined }, false],
    ["with no repo", API, HOUR, "nowhere", { repo: undefined }, false],
    ["another pull request of a card of that name", API, HOUR, "last", { pull: "https://github.com/acme/api/pull/again" }, true],
    ["a card of that name in another repo", WEB, HOUR, "last", {}, true],
    ["with no pull request", API, HOUR, "unlinked", { pull: undefined }, true],
    ["that one again", API, HOUR, "unlinked", { pull: undefined }, false],
    ["another card with no pull request", API, HOUR, "unlinked-too", { pull: undefined }, true],
  ];
  const lines = LINES.map(([, repo, ago, card, more]) => ({ time: new Date(now - ago).toISOString(), event: "merged", repo, card, worktree: `${repo}-worktrees/${card}`, pull: `https://github.com/acme/api/pull/${card}`, ...more }));
  mkdirSync(path.dirname(events), { recursive: true });
  writeFileSync(events, `null\n7\n${lines.map((line) => `${JSON.stringify(line)}\n`).join("")}{"time":"20`);
  assert.deepEqual(JSON.parse(run(API, WEB).stdout), LINES.flatMap(([, repo, , , , isPrinted], i) => {
    const { time, worktree } = lines[i]!;
    return isPrinted ? [{ repo, time, ...(typeof worktree === "string" && { worktree }) }] : [];
  }));

  rmSync(events);
  mkdirSync(events);
  const { status, stdout, stderr } = run(API);
  assert.deepEqual([status, stdout], [1, ""]);
  assert.match(stderr, /^Error: EISDIR: /m);
});
