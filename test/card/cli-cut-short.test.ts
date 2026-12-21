// Starts hive: watch
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { END } from "../../src/factory/factory.ts";
import { isLocked, saveRun } from "../../src/card/run-file.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { clonedRepo, didOf, fakeGh, ghPull, newRun, until } from "../fake-claude.ts";
import { CLI, workingClaude } from "../fake-cli.ts";
import { remember } from "../leftovers.ts";

/** Each row is what a watch is at when Ctrl-C comes, before it has begun to follow its card: the command that it waits for, by its name and some of its words, and which of those it is. */
const CUT_SHORT: [at: string, command: "git" | "ps", words: string, nth: number][] = [
  ["finds the repo that it is in", "git", "--show-toplevel", 1],
  ["notes that it is the repo's watch", "ps", "-p", 1],
  ["lists the cards in its first look", "git", "worktree list", 2],
  ["reads the card's run in its first look", "git", "--git-path hive-run.json", 1],
  ["reads what the watch before it noted of the card", "git", "--git-path hive-run.json", 2],
  ["asks whether the card's own hive still runs", "ps", "-p", 2],
];
for (const [at, command, words, nth] of CUT_SHORT) {
  test(`a watch that is stopped just as it ${at} still stops the session that the watch before it left running`, async (t) => {
    const { started, ended } = workingClaude(t);
    fakeGh(t).set({ "card/a-card": ghPull({ mergeable: "CONFLICTING" }) });
    const { checkout } = clonedRepo(t);
    const { folder } = makeWorktree(checkout, "A card");
    saveRun({ ...newRun("A card", folder), handoffs: [{ step: "pr", text: "The link.", next: END, session: "main", answers: [] }] });
    const first = spawn(process.execPath, [CLI, "watch"], { cwd: checkout, stdio: "ignore", detached: true });
    await until("the session is at work", () => existsSync(started));
    remember();
    first.kill("SIGKILL");
    await once(first, "exit");
    assert.ok(isLocked(folder), "the session goes on");

    // Only the next watch has this one on its PATH. It interrupts the whole process group, itself too, as Ctrl-C in a terminal does.
    const bin = path.join(path.dirname(checkout), "bin");
    mkdirSync(bin);
    const cut = `case "$*" in *"${words}"*) echo >> "$0.calls"; [ $(wc -l < "$0.calls") -ne ${nth} ] || kill -INT 0 ;; esac`;
    writeFileSync(path.join(bin, command), `#!/bin/sh\n${cut}\nPATH="${process.env.PATH}" exec ${command} "$@"\n`, { mode: 0o755 });
    const next = spawn(process.execPath, [CLI, "watch"], { cwd: checkout, env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` }, stdio: "ignore", detached: true });
    const exited = await once(next, "exit", { signal: AbortSignal.timeout(10_000) });
    assert.deepEqual([existsSync(ended), isLocked(folder)], [true, false], "the session has been stopped");
    assert.deepEqual(exited, [130, null]);
    assert.equal(didOf(checkout).at(-1), "repo: The watch stopped");
  });
}
