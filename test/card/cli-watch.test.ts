// Starts hive: run, watch, watching
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { END } from "../../src/factory/factory.ts";
import { readDid } from "../../src/card/log.ts";
import { git } from "../../src/git/git.ts";
import { isLocked, lockRun, readRun, saveRun } from "../../src/card/run-file.ts";
import { lockWatch, readLook, watchOf } from "../../src/watch/file.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { clonedRepo, didOf, fakeClaude, fakeGh, ghPull, inSpace, newRun, ownSpaceFolder, setEnv, swap, until } from "../fake-claude.ts";
import { CLI, FACTORY, STOPS, asks, hive } from "../fake-cli.ts";
import { remember } from "../leftovers.ts";

test("the watch lists every card, those that need you first, and goes on when the folder it was started in goes", async (t) => {
  fakeClaude(t, [asks]);
  const gh = fakeGh(t);
  gh.tell([{ number: 12, title: "Three" }]);
  setEnv(t, "LINEAR_API_KEY", undefined);
  const { checkout, commitToOrigin } = clonedRepo(t);
  const [one, three, four] = ["one", "three", "four"].map((name) => path.join(`${checkout}-worktrees`, name)) as [string, string, string];
  for (const card of ["One", "Two", "Three", "Four", "Zero"]) hive(checkout, "run", FACTORY, card);
  const zero = path.join(`${checkout}-worktrees`, "zero");
  saveRun({ ...readRun(zero)!, handoffs: [{ step: "plan", text: "No.", next: null, session: "main", answers: [] }] });
  saveRun({ ...readRun(three)!, card: "#12 Three\n\nLink: https://github.com/acme/api/issues/12" });
  saveRun({ ...readRun(four)!, card: "LAB-4 Four\n\nLink: https://linear.app/acme/issue/LAB-4" });
  const { folder: cut } = makeWorktree(checkout, "Zz"); // As one whose start was cut off.
  commitToOrigin();
  const free = lockRun(one)!;
  gh.set({
    "card/two": ghPull({ state: "MERGED", createdAt: "2025-12-13T10:00:00Z" }), // By an earlier card of the same name.
    "card/three": ghPull({ state: "MERGED", headRefOid: git(three, "rev-parse", "HEAD") }),
    "card/four": ghPull({ state: "MERGED", headRefOid: git(four, "rev-parse", "HEAD") }),
  });

  const watching = spawn(process.execPath, [CLI, "watch"], { cwd: three, stdio: ["ignore", "pipe", "inherit"] });
  let printed = "";
  for await (const text of watching.stdout) {
    printed += text;
    if (printed.includes("In hand:\n- one")) break;
  }
  free();
  assert.match(printed, /\nthree has merged, so its worktree and branch are gone, and #12 is closed: https:\/\/gh\.test\/1\n/);
  assert.match(printed, /\nfour has merged, so its worktree and branch are gone: https:\/\/gh\.test\/1\nhive couldn't close LAB-4, so close it yourself: https:\/\/linear\.app\/acme\/issue\/LAB-4\nLINEAR_API_KEY isn't set[^]*\nhive started nothing that LAB-4 blocks\. Once it is closed, start that with hive run\.\n/);
  assert.ok(printed.includes(`\n${checkout} has the latest main.\n`), printed);
  const two = `- two: plan asks you: Text or a number?\n  cd "${checkout}-worktrees/two"\n  node ${CLI} resume\n`;
  assert.match(printed.slice(printed.indexOf("Needs you:")), /^Needs you:\n- two: [^]*\nIn hand:\n- one: plan is running, since \d\d:\d\d\n$/);
  const failed = `- zero: plan failed: No.\n  cd "${zero}"\n  node ${CLI} resume\n  node ${CLI} answer "<what to change>"\n`;
  const unstarted = `- zz: its start was cut off, and it has no run. Clear it away to start the card again\n  cd "${checkout}"\n  git worktree remove --force --force "${cut}"\n  git branch -D card/zz\n`;
  assert.ok(printed.includes(`Needs you:\n${two}${failed}${unstarted}In hand:`), printed);
  assert.equal(existsSync(three), false);
});

/** Each row is what the repo's hive.yaml says, whether a watch runs for the repo, the factory that the repo's space names and whether that is the space's own, whether the space has a second repo, and whether that factory is for acme/api and the repo is acme/web, or null when the repo is in no space, and what hive watching then prints, with the repo's folder for `<repo>`, the space's for `<space>`, the name of its link in the space for `<name>`, and `…` at the end for more that isn't told here. */
const WATCHING: [yaml: string, runs: boolean, space: { name: string; own: boolean; two?: true; elsewhere?: true } | null, says: string][] = [
  ["issues: LAB\n", true, { name: "default", own: false, two: true }, "A hive watch runs for <repo>, and starts each issue in Todo of the Linear team LAB that has the labels Space/acme and Repo/<name> and that nothing blocks, while claude can be started, through hive's factory default.\n"],
  ["issues: LAB\n", true, { name: "default", own: false }, "A hive watch runs for <repo>, and starts each issue in Todo of the Linear team LAB that has the label Space/acme and that nothing blocks, while claude can be started, through hive's factory default.\n"],
  ["issues: LAB\n", true, { name: "small", own: true }, "A hive watch runs for <repo>, and starts each issue in Todo of the Linear team LAB that has the label Space/acme and that nothing blocks, while claude can be started, through the space acme's factory small.\n"],
  ["issues: LAB\n", true, { name: "small", own: true, elsewhere: true }, "A hive watch runs for <repo>, but starts none of the issues in Todo of the Linear team LAB:\n<space>/factories/small is for acme/api, not for acme/web\n"],
  ["issues: LAB\n", true, null, "A hive watch runs for <repo>, but starts none of the issues in Todo of the Linear team LAB:\n<repo> is in no space, so hive can't tell which factory its cards go through. To make a space for it, with a name of your choice:\n  hive space new <name> --repo \"<repo>\"\n…"],
  ["issues: github\n", true, null, "A hive watch runs for <repo>, but starts no issue by its status, since its hive.yaml names no Linear team in issues. Start a card with hive run.\n"],
  ["issues: LAB\n", false, null, "No hive watch runs for <repo>, so nothing starts an issue in Todo. Start a card with hive run.\n"],
];
for (const [yaml, runs, space, says] of WATCHING) {
  test(`hive watching says so when ${runs ? "a watch runs" : "no watch runs"}, hive.yaml has ${yaml.trim()} and the repo is in ${space === null ? "no space" : `a space ${space.two ? "of two repos " : ""}that names ${space.own ? "its own" : "hive's"} factory ${space.name}${space.elsewhere ? ", which is for another repo" : ""}`}`, (t) => {
    const { checkout, commitToOrigin } = clonedRepo(t, { space: false });
    commitToOrigin("hive.yaml", yaml);
    const file = space === null ? "" : `factory: ${space.name}\n`;
    const folder = space === null ? "" : inSpace(t, checkout, { file, factories: space.own ? [space.name] : [] });
    if (space?.elsewhere) {
      swap(path.join(folder, "factories", space.name), "factory.yaml", "repositories: []", "repositories: [{ owner: acme, name: api }]");
      git(checkout, "remote", "add", "upstream", "https://github.com/acme/web.git");
    }
    if (space?.two) inSpace(t, clonedRepo(t, { space: false }).checkout, { file }); // The same space, which still has no default of its own.
    if (runs) t.after(lockWatch(checkout)!);
    const { status, stdout, stderr } = hive(checkout, "watching");
    assert.equal(stderr, "");
    const expected = says.replaceAll("<repo>", checkout).replaceAll("<space>", folder).replaceAll("Repo/<name>", `Repo/${path.basename(path.dirname(checkout))}`); // The other <name> is in what hive prints.
    if (expected.endsWith("…")) assert.equal(stdout.slice(0, expected.length - 1), expected.slice(0, -1));
    else assert.equal(stdout, expected);
    assert.equal(status, 0);
  });
}

test("hive watch from the folder of a space with one repo watches that repo, as from its main folder", async (t) => {
  fakeGh(t);
  setEnv(t, "LINEAR_API_KEY", undefined);
  const { checkout } = clonedRepo(t);
  const watching = spawn(process.execPath, [CLI, "watch"], { cwd: ownSpaceFolder(checkout), stdio: ["ignore", "pipe", "ignore"] });
  const exited = once(watching, "exit");
  let printed = "";
  watching.stdout.on("data", (text) => (printed += text));
  await until("the watch has started", () => printed.includes("\n"));
  assert.ok(printed.startsWith(`Watching every card of ${checkout}, once a minute.`), printed);
  assert.notEqual(watchOf(checkout), null, "the watch is the repo's");
  watching.kill("SIGINT");
  await exited;
});

for (const [how, stop] of STOPS) test(`a watch that is stopped by ${how} waits for its sessions to end, so that the next one never runs a second beside them`, async (t) => {
  const { PATH } = process.env;
  const claude = fakeClaude(t, [asks]);
  const [started, ended] = [path.join(claude.folder, "started"), path.join(claude.folder, "ended")];
  // This claude goes on until it is stopped, and takes a moment over it.
  writeFileSync(path.join(claude.folder, "claude"), `#!/bin/sh\ntrap 'sleep 0.5; touch "${ended}"; exit 1' INT\ntouch "${started}"\nwhile :; do sleep 0.1; done\n`);
  // The fetch at the end of the watch's look waits for the session to end, so that this fetch is the git the stop always lands on.
  const slow = `case "$*" in *" fetch "*" origin main") until [ -e "${ended}" ]; do sleep 0.1; done;; esac`;
  writeFileSync(path.join(claude.folder, "git"), `#!/bin/sh\nif [ -n "$SLOW_GIT" ]; then ${slow}; fi\nPATH="${PATH}" exec git "$@"\n`, { mode: 0o755 });
  fakeGh(t).set({ "card/a-card": ghPull({ mergeable: "CONFLICTING" }) });
  const { checkout } = clonedRepo(t);
  const { folder } = makeWorktree(checkout, "A card");
  saveRun({ ...newRun("A card", folder), handoffs: [{ step: "pr", text: "The link.", next: END, session: "main", answers: [] }] });

  const watching = spawn(process.execPath, [CLI, "watch"], { cwd: checkout, env: { ...process.env, SLOW_GIT: "yes" }, stdio: ["ignore", "pipe", "ignore"], detached: true });
  let printed = "";
  watching.stdout.on("data", (text) => (printed += text));
  await until("the session runs", () => existsSync(started));
  remember();
  stop(watching.pid!);
  // A stop that misses the session leaves the watch waiting for it, so this fails in time.
  const [code] = await once(watching, "exit", { signal: AbortSignal.timeout(10_000) });
  assert.ok(existsSync(ended));
  assert.equal(code, 130);
  assert.doesNotMatch(printed, /went wrong|Couldn't/, "stopping it is no fault to tell of");
  assert.equal(isLocked(folder), false);
  assert.deepEqual(didOf(checkout), ["repo: The watch started", "a-card: Sent back to pr, since #1 conflicts with main", "repo: The watch stopped"]);
  assert.equal(readLook(checkout), null, "a look that was cut short doesn't count");
  assert.ok(Date.parse(readDid(checkout).at(-1)!.time) >= Math.floor(statSync(ended).mtimeMs), "it has stopped once its sessions have");
});
