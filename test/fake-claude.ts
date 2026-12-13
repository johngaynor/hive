// Stand-ins for claude and gh, so that the tests start no real session and ask GitHub nothing.

import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { git } from "../src/store.ts";
import type { Run } from "../src/store.ts";

/** What one call to claude was given. */
interface Call {
  args: string[];
  message: string;
  cwd: string;
}

/**
 * Puts a claude first on the PATH that prints the next of `outputs` each time
 * it is called, or the last once they run out. `folder` is a checkout to work
 * in, and `calls` is what each call was given.
 */
export function fakeClaude(t: TestContext, outputs: string[], code = 0): { folder: string; calls: () => Call[] } {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
  execFileSync("git", ["init", "--quiet"], { cwd: folder });
  const log = path.join(folder, "calls.jsonl");
  const calls = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line) as Call) : []);
  writeFileSync(
    path.join(folder, "claude"),
    `#!${process.execPath}
const fs = require("node:fs");
const [log, outputs] = ${JSON.stringify([log, outputs])};
const before = fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\\n").length : 0;
fs.appendFileSync(log, JSON.stringify({ args: process.argv.slice(2), message: fs.readFileSync(0, "utf8"), cwd: process.cwd() }) + "\\n");
process.stdout.write(outputs[Math.min(before, outputs.length - 1)]);
process.exitCode = ${code};
`,
  );
  chmodSync(path.join(folder, "claude"), 0o755);
  const before = process.env.PATH;
  process.env.PATH = `${folder}${path.delimiter}${before}`;
  t.after(() => {
    process.env.PATH = before;
    rmSync(folder, { recursive: true });
  });
  return { folder, calls };
}

/**
 * Puts a gh first on the PATH that knows the pull requests that `set` was last
 * given, by branch, as `gh pr view --json` prints them. A string in place of
 * one is an error for gh to fail with.
 */
export function fakeGh(t: TestContext): { set: (pulls: Record<string, object | string>) => void } {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
  const file = path.join(folder, "pulls.json");
  const set = (pulls: Record<string, object | string>) => writeFileSync(file, JSON.stringify(pulls));
  set({});
  writeFileSync(
    path.join(folder, "gh"),
    `#!${process.execPath}
const [pr, view, branch] = process.argv.slice(2);
if (pr !== "pr" || view !== "view") throw new Error("this gh can only view a pull request");
const pull = JSON.parse(require("node:fs").readFileSync(${JSON.stringify(file)}, "utf8"))[branch] ?? \`no pull requests found for branch "\${branch}"\`;
if (typeof pull === "string") {
  console.error(pull);
  process.exitCode = 1;
} else console.log(JSON.stringify(pull));
`,
  );
  chmodSync(path.join(folder, "gh"), 0o755);
  const before = process.env.PATH;
  process.env.PATH = `${folder}${path.delimiter}${before}`;
  t.after(() => {
    process.env.PATH = before;
    rmSync(folder, { recursive: true });
  });
  return { set };
}

/** An open pull request that is ready to merge, as `gh pr view --json` prints it, changed by `change`. */
export function ghPull(change: object = {}): object {
  const check = { name: "tests", workflowName: "Tests", startedAt: "2026-12-13T10:00:00Z", status: "COMPLETED", conclusion: "SUCCESS" };
  return { url: "https://gh.test/1", state: "OPEN", baseRefName: "main", headRefOid: "c1", mergeable: "MERGEABLE", statusCheckRollup: [check], ...change };
}

/**
 * A checkout on main, cloned from an origin that is a folder too.
 * `commitToOrigin` puts a commit on origin's main that the checkout hasn't
 * seen, and gives back its hash.
 */
export function clonedRepo(t: TestContext): { origin: string; checkout: string; commitToOrigin: () => string } {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
  t.after(() => rmSync(folder, { recursive: true }));
  const origin = path.join(folder, "origin.git");
  const checkout = path.join(folder, "repo");
  const other = path.join(folder, "other");
  const commit = () => {
    const settings = ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false"];
    git(other, ...settings, "commit", "--quiet", "--allow-empty", "--message=A commit");
    return git(other, "rev-parse", "HEAD");
  };
  git(folder, "init", "--quiet", "--initial-branch=main", other);
  commit();
  git(folder, "clone", "--quiet", "--bare", other, origin);
  git(folder, "clone", "--quiet", origin, checkout);
  const commitToOrigin = () => {
    const hash = commit();
    git(other, "push", "--quiet", origin, "main");
    return hash;
  };
  return { origin, checkout, commitToOrigin };
}

/** What claude prints when the session `session` ends with `answer`. */
export function answered(session: string, answer: { status: "done" | "needs-human" | "failed"; handoff: string; next?: string }): string {
  return JSON.stringify({ session_id: session, result: "", structured_output: answer });
}

/** A run that nothing has happened in yet. */
export function newRun(card: string, folder: string): Run {
  return { factory: path.join(import.meta.dirname, "../factories/default"), card, folder, handoffs: [] };
}
