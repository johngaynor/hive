// Runs hive for the tests of its command line, as a person does, with the agents
// and the commands that more than one of their files uses.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { END } from "../src/factory/factory.ts";
import { MOST_TIMES } from "../src/card/position.ts";
import { isLocked, runnerOf, saveRun } from "../src/card/run-file.ts";
import type { Run, Slice } from "../src/card/run-types.ts";
import { makeWorktree, worktreesOf } from "../src/git/worktree.ts";
import { FACTORY, answered, clonedRepo, fakeClaude, fakeGhIssues, newRun, until } from "./fake-claude.ts";
import type { Told } from "./fake-claude.ts";
import { remember } from "./leftovers.ts";

export const CLI = path.join(import.meta.dirname, "../src/cli.ts");
export { FACTORY };

export const asks = answered("main", { status: "needs-human", handoff: "Text or a number?" });

/** Runs hive in `cwd`, as a person would. */
export function hive(cwd: string, ...args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: "utf8" });
}

export const STOP = path.join(import.meta.dirname, "../herdr/mods/hive/stop.ts");

/** A claude that is at work until `finish`, and then asks, or gives the next of `outputs`. It notes the marks of a chat that it has in its environment, and when it is interrupted. It ends half a second after that, or once `linger` was called, only after what that gives back was called too. One in a folder that doesn't end in `at` answers at once. `calls` is what each call was given that has answered. */
export function workingClaude(t: TestContext, outputs = [asks], at = "") {
  const claude = fakeClaude(t, outputs);
  const [answers, go, started, ended, lingers] = ["answers", "go", "started", "ended", "lingers"].map((name) => path.join(claude.folder, name)) as [string, string, string, string, string];
  renameSync(path.join(claude.folder, "claude"), answers);
  // It ends too once the test has, which takes the folder away.
  const script = `case "$(pwd -P)" in *"${at}") ;; *) exec "${answers}" "$@" ;; esac\ntrap 'sleep 0.5; while [ -e "${lingers}" ]; do sleep 0.05; done; touch "${ended}"; exit 1' INT\necho "\${HIVE_CHAT-unset} \${HIVE_OUTPUT-unset}" > "${started}"\nwhile [ -d "${claude.folder}" ] && [ ! -e "${go}" ]; do sleep 0.05; done\nexec "${answers}" "$@"`;
  writeFileSync(path.join(claude.folder, "claude"), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  const linger = () => (writeFileSync(lingers, ""), () => rmSync(lingers));
  return { started, ended, finish: () => writeFileSync(go, ""), linger, calls: claude.calls };
}

/** A first step that doesn't get done: what happens, what claude prints, and how it exits. */
export type Stopped = [what: string, output: string, code: number];

/** Tests a card whose first step doesn't get done. These tests are among the slowest, so two files share them. */
export function picksUp([what, output, code]: Stopped): void {
  test(`when ${what}, a card says where to go to pick it up, and that works each time`, (t) => {
    const claude = fakeClaude(t, [output], code);
    const { checkout } = clonedRepo(t);
    const { status, stderr } = hive(checkout, "run", FACTORY, "A card");
    assert.equal(status, 1);
    const ways = `  node ${CLI} resume\n  node ${CLI} answer "<what to change>"\n`;
    assert.ok(stderr.endsWith(`:\n  cd "${checkout}-worktrees/a-card"\n${ways}`), stderr);
    for (let times = 1; times <= MOST_TIMES; times++) {
      const before = claude.calls().length;
      const resumed = hive(`${checkout}-worktrees/a-card`, "resume");
      assert.ok(claude.calls().length > before, `resume ${times} starts a session`);
      assert.ok(resumed.stderr.endsWith(`:\n${ways}`), resumed.stderr);
    }
    const before = claude.calls().length;
    hive(`${checkout}-worktrees/a-card`, "answer", "Do it differently");
    assert.match(claude.calls()[before]?.message ?? "no session starts", /Do it differently/);
  });
}

/**
 * A card from an issue that its first step breaks down into two, the second of
 * which `needs` the first. It does so `times` times, and any agent after that
 * asks. Set what gh answers, in turn, as `gh.answers`.
 */
export function twoSlices(t: TestContext, { needs = [1], times = 1 }: { needs?: number[]; times?: number } = {}) {
  const link = (number: number) => `https://github.com/acme/api/issues/${number}`;
  const made = ({ number, title }: Told) => JSON.stringify({ data: { createIssue: { issue: { id: `id-${number}`, number, title, url: link(number), state: "OPEN" } } } });
  const [orders, csv, filters] = [{ number: 12, title: "Export orders" }, { number: 13, title: "Download a CSV" }, { number: 14, title: "Keep the filters" }];
  const slices = [{ title: csv.title, text: "A button.", needs: [] }, { title: filters.title, text: "The ones on screen.", needs }];
  const slicing = answered("main", { status: "done", handoff: "It is more than one slice.", slices });
  const claude = fakeClaude(t, [...Array<string>(times).fill(slicing), asks]);
  const { checkout } = clonedRepo(t);
  let calls = () => [] as object[];
  const gh = { set answers(answers: (string | Error)[]) { calls = fakeGhIssues(t, answers).calls; }, calls: () => calls() };
  const folderOf = (name: string) => path.join(`${checkout}-worktrees`, name);
  return { gh, claude, checkout, folder: folderOf("12-export-orders"), folderOf, orders, csv, filters, slices, slicing, link, made };
}

/** Waits until the card in `folder`, which hive has started apart from itself, has stopped, so that the test leaves none running. */
export async function stops(folder: string): Promise<void> {
  assert.ok(existsSync(folder), `hive hasn't started ${path.basename(folder)}`);
  const runner = runnerOf(folder);
  if (runner !== null) remember(runner);
  await until(`the card in ${folder} has stopped`, () => !isLocked(folder));
}

/** The names of the cards that have a worktree. */
export const cardsIn = (checkout: string) => worktreesOf(checkout).worktrees.map(({ folder }) => path.basename(folder)).sort();

/**
 * As twoSlices, with the card where a watch that started it was stopped, just
 * before its sub-issues were made, or with as much of `slices` done as they
 * say. Any agent asks from there on. A watch's `gh.answers` begin with that it
 * has no pull request.
 */
export function leftSliced(t: TestContext, needs?: number[], done: Partial<Slice>[] = []) {
  const two = twoSlices(t, { ...(needs === undefined ? {} : { needs }), times: 0 });
  const { link } = two;
  const slices = two.slices.map((slice, i) => ({ ...slice, ...done[i] }));
  const card = `#12 Export orders\n\nLink: ${link(12)}`;
  const { folder } = makeWorktree(two.checkout, card);
  saveRun({ ...newRun(card, folder), issue: link(12), byWatch: true, handoffs: [{ step: "plan", text: "It is more than one slice.", next: END, slices, session: "main", answers: [] }] });
  return { ...two, noPull: new Error("no pull requests found for branch") };
}

/** What waits for an answer that has it break the card down. */
export const QUESTION: Run["handoffs"] = [{ step: "plan", text: "Two?", next: null, needsHuman: true, session: "main", answers: [] }];

export const STOPS: [how: string, stop: (pid: number) => void][] = [
  ["Ctrl-C in its terminal", (pid) => process.kill(-pid, "SIGINT")], // It reaches the session and that git too.
  ["the panel's Stop, which is given only its pid", (pid) => assert.equal(spawnSync(process.execPath, [STOP, String(pid)]).status, 0)],
];
