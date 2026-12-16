// Runs hive for the tests of its command line, as a person does, with the agents
// and the commands that more than one of their files uses.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { MOST_TIMES } from "../src/run.ts";
import { answered, clonedRepo, fakeClaude } from "./fake-claude.ts";

export const CLI = path.join(import.meta.dirname, "../src/cli.ts");
export const FACTORY = path.join(import.meta.dirname, "../factories/default");

export const asks = answered("main", { status: "needs-human", handoff: "Text or a number?" });

/** Runs hive in `cwd`, as a person would. */
export function hive(cwd: string, ...args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: "utf8" });
}

export const STOP = path.join(import.meta.dirname, "../herdr/mods/hive/stop.ts");

/** A claude that is at work until `finish`, and then asks. It notes the marks of a chat that it has in its environment, and when it is interrupted. */
export function workingClaude(t: TestContext) {
  const claude = fakeClaude(t, [asks]);
  const [answers, go, started, ended] = ["answers", "go", "started", "ended"].map((name) => path.join(claude.folder, name)) as [string, string, string, string];
  renameSync(path.join(claude.folder, "claude"), answers);
  // It ends too once the test has, which takes the folder away.
  const script = `trap 'sleep 0.5; touch "${ended}"; exit 1' INT\necho "\${HIVE_CHAT-unset} \${HIVE_OUTPUT-unset}" > "${started}"\nwhile [ -d "${claude.folder}" ] && [ ! -e "${go}" ]; do sleep 0.05; done\nexec "${answers}" "$@"`;
  writeFileSync(path.join(claude.folder, "claude"), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  return { started, ended, finish: () => writeFileSync(go, "") };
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
