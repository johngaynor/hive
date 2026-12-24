// Starts hive: resume, watch
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { END } from "../../src/factory/factory.ts";
import { isLocked, saveRun } from "../../src/card/run-file.ts";
import { watchOf } from "../../src/watch/file.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { answered, clonedHive, clonedRepo, commands, didOf, fakeClaude, fakeGh, ghPull, newRun, until } from "../fake-claude.ts";
import { CLI, STOPS, hive } from "../fake-cli.ts";
import { remember } from "../leftovers.ts";

/** Starts the watch of the hive that is in `checkout`, over that same repo unless `repo` is another one's main folder. `printed` is all that it has printed so far, and `complained` what went to its stderr. */
function watchItself(checkout: string, repo = checkout) {
  const watching = spawn(process.execPath, [path.join(checkout, "src/cli.ts"), "watch"], { cwd: repo, stdio: ["ignore", "pipe", "pipe"], detached: true });
  let [printed, complained] = ["", ""];
  watching.stdout.setEncoding("utf8").on("data", (text) => (printed += text));
  watching.stderr.setEncoding("utf8").on("data", (text) => (complained += text));
  /** The exit code, once it has ended and all it printed is here. */
  const ended = async () => (await once(watching, "close", { signal: AbortSignal.timeout(10_000) }))[0] as number | null;
  return { pid: watching.pid!, printed: () => printed, complained: () => complained, ended };
}

const STARTS = "Watching every card of ";

/** Each row is the repo that a watch is over, whether that is hive's own, and what the watch notes of the merge that changes hive. */
const OVER: [repo: string, own: boolean, notes: string[]][] = [
  ["hive's own repo", true, ["Has the latest main"]],
  ["another repo", false, []],
];

for (const [repo, own, notes] of OVER) {
  test(`a watch over ${repo} starts itself again when a merge changes hive, and reads what only the new code can`, async (t) => {
    fakeGh(t).set({ "card/a-card": ghPull() });
    const { checkout: hives, commitToOrigin } = clonedHive(t);
    const checkout = own ? hives : clonedRepo(t).checkout;
    const { folder } = makeWorktree(checkout, "A card");
    const factory = path.join(hives, "test/fixture/factory");
    saveRun({ ...newRun("A card", folder), factory, handoffs: [{ step: "pr", text: "The link.", next: END, session: "main", answers: [] }] });
    const [schema, spec] = ["schemas/ofs-0.2.0/factory.schema.json", "test/fixture/factory/factory.yaml"];
    commitToOrigin("src/new.ts", "");
    commitToOrigin(schema, readFileSync(path.join(hives, schema), "utf8").replace('"properties": {', '"properties": { "color": {},'));
    commitToOrigin(spec, `color: blue\n${readFileSync(path.join(hives, spec), "utf8")}`);
    // The watch pulls only the repo that it is over. So that of another repo has hive's checkout pulled in the middle of its first look, since the next one comes a minute later.
    if (!own) commands(t, { gh: `case "$*" in "pr view "*) git -C "${hives}" pull --quiet --ff-only ;; esac\nPATH="${process.env.PATH}" exec gh "$@"` });

    const { pid, printed, ended } = watchItself(hives, checkout);
    const again = () => printed().split(STARTS)[2] ?? "";
    await until("the watch has started again and looked at the card", () => again().includes("- a-card: "));
    assert.match(again(), /\n- a-card: ready to merge, /);
    assert.ok(printed().includes("\nhive itself has changed, so the watch starts again.\n"), printed());
    assert.equal(watchOf(checkout)?.pid, pid);
    assert.deepEqual(didOf(checkout), ["The watch started", ...notes, "hive itself has changed, so the watch starts again", "The watch stopped", "The watch started"].map((text) => `repo: ${text}`));
    remember();
    process.kill(pid, "SIGINT");
    assert.equal(await ended(), 130);
  });
}

/**
 * A watch over hive's own repo that has started itself again, since a merge has
 * changed hive, with the session of a-card, the first of `cards`, at work since
 * before that. The pull request of any other comes to conflict by that merge. A
 * session goes on until `finish` is given its card's name, and takes a moment to
 * end when it is interrupted. `times` is how many of a card's have started or
 * were interrupted.
 */
async function startedAgain(t: TestContext, ...cards: string[]) {
  const claude = fakeClaude(t, [answered("main", { status: "done", handoff: "Fixed.", next: END })]);
  const answers = path.join(claude.folder, "answers");
  renameSync(path.join(claude.folder, "claude"), answers);
  const of = `${claude.folder}/$(basename "$PWD")`;
  writeFileSync(path.join(claude.folder, "claude"), `#!/bin/sh\ntrap 'sleep 0.5; echo >> "${of}.ended"; exit 1' INT\necho >> "${of}.started"\nwhile [ -d "${claude.folder}" ] && [ ! -e "${of}.done" ]; do sleep 0.1; done\nexec "${answers}" "$@"\n`, { mode: 0o755 });
  const times = (card: string, what: "started" | "ended") => {
    const file = path.join(claude.folder, `${card}.${what}`);
    return existsSync(file) ? readFileSync(file, "utf8").length : 0;
  };
  const { checkout, commitToOrigin } = clonedHive(t);
  const made = cards.map((card) => makeWorktree(checkout, card));
  for (const [i, { folder }] of made.entries()) saveRun({ ...newRun(cards[i]!, folder), handoffs: [{ step: "pr", text: "The link.", next: END, session: "main", answers: [] }] });
  const [before, after] = [1, made.length].map((conflicts) => {
    fakeGh(t).set(Object.fromEntries(made.map(({ branch }, i) => [branch, ghPull({ url: `https://gh.test/${i + 1}`, ...(i < conflicts && { mergeable: "CONFLICTING" }) })])));
    return process.env.PATH;
  });
  commands(t, { gh: `PATH="${before}"\n[ ! -e "${checkout}/src/new.ts" ] || PATH="${after}"\nexec gh "$@"` });
  commitToOrigin("src/new.ts", "");
  const watching = watchItself(checkout);
  await until("the watch has started again", () => didOf(checkout).filter((did) => did === "repo: The watch started").length === 2);
  await until("the first session is at work", () => times("a-card", "started") === 1);
  return { ...watching, checkout, times, folders: made.map(({ folder }) => folder), finish: (name: string) => writeFileSync(path.join(claude.folder, `${name}.done`), "") };
}

/** What the watch of startedAgain has done by the time that it has started again. */
const AGAIN = ["The watch started", "Sent back to pr, since #1 conflicts with main", "Has the latest main", "hive itself has changed, so the watch starts again", "The watch stopped", "The watch started"].map((text) => `${text.startsWith("Sent") ? "a-card" : "repo"}: ${text}`);

test("a watch whose own code has changed starts again at once, and its session runs on until the new one tells what it said", async (t) => {
  const { pid, checkout, folders, finish, times, printed, ended } = await startedAgain(t, "A card");
  assert.deepEqual(didOf(checkout), AGAIN);
  assert.equal(watchOf(checkout)!.pid, pid);
  await until("the new watch lists the card", () => (printed().split(STARTS)[2] ?? "").includes("\nIn hand:\n- a-card: pr is running, ")); // What it printed may be read here only after its line in the log.
  assert.ok(isLocked(folders[0]!), "the session is still at work");
  assert.equal(printed().split("\nhive itself has changed, so the watch starts again.\n").length, 2);
  assert.doesNotMatch(printed(), /restarting|waits for .*to start again/);

  finish("a-card");
  await until("the new watch lists the card as it stands then", () => printed().includes("\n- a-card: its pull request still conflicts with main"));
  assert.deepEqual(didOf(checkout), [...AGAIN, "a-card: pr is done"]);
  assert.equal(printed().split("## a-card: pr\n\nFixed.\n").length, 2, "what the session said is printed once");
  assert.equal(times("a-card", "started"), 1, "no second session started beside it");
  remember();
  process.kill(-pid, "SIGINT");
  assert.equal(await ended(), 130);
});

test("a card that comes to conflict as hive changes is sent back at once, however long another card's session runs", async (t) => {
  const { pid, checkout, folders, times, printed, ended } = await startedAgain(t, "A card", "Other");
  await until("the other card's session runs", () => times("other", "started") === 1);
  assert.ok(didOf(checkout).slice(AGAIN.length).includes("other: Sent back to pr, since #2 conflicts with main"), "the new watch did it");
  assert.ok(printed().split("\nIn hand:\n").length - 1 <= 2, "in its first look, after the one of the watch before");
  assert.deepEqual([times("a-card", "started"), times("a-card", "ended"), isLocked(folders[0]!)], [1, 0, true]);
  remember();
  process.kill(-pid, "SIGINT");
  assert.equal(await ended(), 130);
});

for (const [how, stop] of STOPS) {
  test(`a watch that has started itself again and is stopped by ${how} stops the sessions from before that too, and none that hive resume runs`, async (t) => {
    const { pid, checkout, folders, times, ended } = await startedAgain(t, "A card", "Other");
    const { folder: mine } = makeWorktree(checkout, "Mine");
    saveRun(newRun("Mine", mine));
    spawn(process.execPath, [CLI, "resume"], { cwd: mine, stdio: "ignore", detached: true });
    await until("all three sessions run", () => ["a-card", "other", "mine"].every((card) => times(card, "started") === 1));
    remember();
    stop(pid);
    assert.equal(await ended(), 130);
    assert.deepEqual(["a-card", "other", "mine"].map((card) => [times(card, "started"), times(card, "ended")]), [[1, 1], [1, 1], [1, 0]]);
    assert.deepEqual([...folders, mine].map(isLocked), [false, false, true]);
    assert.equal(didOf(checkout).at(-1), "repo: The watch stopped");
    assert.equal(watchOf(checkout), null);
  });
}

test("a watch that can't start again, since the new hive is broken, ends with the reason and leaves no lock", async (t) => {
  fakeGh(t);
  const { checkout, commitToOrigin } = clonedHive(t);
  commitToOrigin("src/cli.ts", "const = 1;\n");
  const { complained, ended } = watchItself(checkout);
  assert.notEqual(await ended(), 0);
  assert.match(complained(), /SyntaxError/);
  assert.equal(watchOf(checkout), null);
  assert.equal(existsSync(path.join(checkout, ".git/hive-watch.lock")), false);
});

test("a second watch on the same repo says that one is running already, until that one stops", async (t) => {
  fakeGh(t);
  const { checkout } = clonedRepo(t);
  const { folder } = makeWorktree(checkout, "A card");
  const watching = spawn(process.execPath, [CLI, "watch"], { cwd: checkout, stdio: ["ignore", "pipe", "inherit"] });
  await once(watching.stdout, "data");
  assert.equal(watchOf(checkout)?.pid, watching.pid);

  const { status, stdout, stderr } = hive(folder, "watch");
  assert.equal(status, 1);
  assert.equal(stdout, "");
  assert.equal(stderr, `A hive watch is running already for ${checkout}, and one sees to every card. To run it here instead, stop that one first.\n`);

  watching.kill("SIGINT");
  await once(watching, "exit");
  assert.equal(watchOf(checkout), null);
  assert.equal(existsSync(path.join(checkout, ".git/hive-watch.lock")), false);
});
