import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { claim, hiveTabs, replaced, tabName, toClose } from "../herdr/mods/hive/closing.js";
import { idleOf } from "../herdr/mods/hive/idle.ts";

const GONE = "/code/api-worktrees/export";
const HERE = "/code/api-worktrees/sort";

/** A `hive: export` tab with one pane in the folder, whose foreground process is `pid`. */
const tab = (id: string, more: object = {}) => ({ id, name: tabName("export"), folders: [GONE], pids: [100], ...more });
/** A card as cards.ts gives it. */
const card = (more: object = {}) => ({ name: "export", folder: HERE, status: "Asking", pid: null, asks: { key: "q2" }, ...more });
const ANSWER = { folder: HERE, key: "q1" };

/** Each row is the tabs, the pids of the idle shells, the folders that are gone, the card as read, and the tabs that answered, and which tabs close. */
const CLOSES: [what: string, tabs: object[], idle: number[], gone: string[], cards: object[], answers: object, closes: string[]][] = [
  ["a tab in a folder that is gone, where nothing runs", [tab("t1")], [100], [GONE], [], {}, ["t1"]],
  ["a tab in a folder that is still there", [tab("t1")], [100], [], [], {}, []],
  ["a tab in a folder that is gone, where something runs", [tab("t1")], [], [GONE], [], {}, []],
  ["a tab with two panes, of which one runs something", [tab("t1", { folders: [GONE, GONE], pids: [100, 101] })], [100], [GONE], [], {}, []],
  ["a tab with two panes, of which one is in a folder that is there", [tab("t1", { folders: [GONE, HERE], pids: [100, 101] })], [100, 101], [GONE], [], {}, []],
  ["a tab whose foreground process isn't known", [tab("t1", { pids: [null] })], [100], [GONE], [], {}, []],
  ["a tab with no pane", [tab("t1", { folders: [], pids: [] })], [100], [GONE], [], {}, []],
  ["a tab with a pane whose folder isn't known", [tab("t1", { folders: [undefined] })], [100], [GONE], [], {}, []],
  ["the hive watch tab", [tab("t1", { name: "hive watch" })], [100], [GONE], [], {}, []],
  ["a tab of another name", [tab("t1", { name: "zsh" })], [100], [GONE], [], {}, []],
  ["a tab whose name has no space after the colon", [tab("t1", { name: "hive:export" })], [100], [GONE], [], {}, []],
  ["an answer's tab, once the card asks something else", [tab("t1", { folders: [HERE] })], [100], [], [card()], { t1: ANSWER }, ["t1"]],
  ["an answer's tab, once the card is on its pull request", [tab("t1", { folders: [HERE] })], [100], [], [card({ status: "On PR", asks: null })], { t1: ANSWER }, ["t1"]],
  ["an answer's tab, once the card needs you on its pull request", [tab("t1", { folders: [HERE] })], [100], [], [card({ status: "See PR", asks: null })], { t1: ANSWER }, ["t1"]],
  ["an answer's tab, while the card still asks the same", [tab("t1", { folders: [HERE] })], [100], [], [card({ asks: { key: "q1" } })], { t1: ANSWER }, []],
  ["an answer's tab, once the card is stuck", [tab("t1", { folders: [HERE] })], [100], [], [card({ status: "Stuck", asks: null })], { t1: ANSWER }, []],
  ["an answer's tab, while a hive runs the card", [tab("t1", { folders: [HERE] })], [100], [], [card({ status: "Working", pid: 7, asks: null })], { t1: ANSWER }, []],
  ["an answer's tab, where something runs", [tab("t1", { folders: [HERE] })], [], [], [card({ status: "On PR", asks: null })], { t1: ANSWER }, []],
  ["an answer's tab, once its card is no card of the repo", [tab("t1", { folders: [HERE] })], [100], [], [], { t1: ANSWER }, []],
  ["a tab that no answer opened, once its card has ended", [tab("t1", { folders: [HERE] })], [100], [], [card({ status: "On PR", asks: null })], {}, []],
  ["two tabs of the card, of which one is idle", [tab("t1"), tab("t2", { pids: [101] })], [100], [GONE], [], {}, ["t1"]],
];
for (const [what, tabs, idle, gone, cards, answers, closes] of CLOSES) {
  test(`${closes.length > 0 ? "closes" : "keeps"} ${what}`, () => {
    assert.deepEqual(toClose({ tabs, cards, idle: new Set(idle), gone: new Set(gone), answers }), closes);
  });
}

/** Each row is the tabs, the pids of the idle shells, and which tabs a new answer to the card replaces. */
const REPLACED: [what: string, tabs: object[], idle: number[], replaces: string[]][] = [
  ["an idle tab in its folder", [tab("t1", { folders: [HERE] })], [100], ["t1"]],
  ["two idle tabs in its folder", [tab("t1", { folders: [HERE] }), tab("t2", { folders: [HERE], pids: [101] })], [100, 101], ["t1", "t2"]],
  ["a tab where something runs", [tab("t1", { folders: [HERE] })], [], []],
  ["the idle tab of another card", [tab("t1", { folders: [HERE], name: tabName("sort") })], [100], []],
  ["an idle tab in another folder", [tab("t1", { folders: [GONE] })], [100], []],
  ["an idle tab of which one pane is in another folder", [tab("t1", { folders: [HERE, GONE], pids: [100, 101] })], [100, 101], []],
];
for (const [what, tabs, idle, replaces] of REPLACED) {
  test(`a new answer ${replaces.length > 0 ? "replaces" : "leaves"} ${what}`, () => {
    assert.deepEqual(replaced({ tabs, card: card(), idle: new Set(idle) }), replaces);
  });
}

test("the tabs of a space are those whose names start with hive:, with the folder and the process of each pane", () => {
  const space = { tabs: [{ id: "t1", name: "hive: export" }, { id: "t2", name: "hive watch" }, { id: "t3", name: "zsh" }, { id: "t4", name: "hive: sort" }, { id: "t5" }] };
  const panes = [
    { tab: "t1", terminal: "a", cwd: "/x" },
    { tab: "t1", terminal: "b", cwd: "/y" },
    { tab: "t2", terminal: "c", cwd: "/x" },
    { tab: "t4", terminal: "mini/d", cwd: "/z" },
    { tab: "t4", terminal: "e", cwd: "/z" },
  ];
  const terminals = [{ address: "a", foreground: { pid: 5 } }, { address: "b" }, { address: "mini/d", foreground: { pid: 6 } }, { address: "d", foreground: { pid: 8 } }];
  assert.deepEqual(hiveTabs(space, panes, terminals), [
    { id: "t1", name: "hive: export", folders: ["/x", "/y"], pids: [5, null] },
    { id: "t4", name: "hive: sort", folders: ["/z", "/z"], pids: [null, null] },
  ]);
});

test("the tab that an answer opened is the new one of its name, once it shows, and is forgotten once it is gone", () => {
  const wait = { name: tabName("export"), folder: HERE, key: "q1", before: ["t1"], at: 1000 };
  const tabs = [tab("t1"), tab("t2")];
  const none = { pending: [], tabs: {} };
  assert.deepEqual(claim({ pending: [wait], tabs: {} }, tabs, 2000, ["t1", "t2"]), { pending: [], tabs: { t2: ANSWER } });
  assert.deepEqual(claim({ pending: [wait], tabs: {} }, [tab("t1")], 2000, ["t1"]), { pending: [wait], tabs: {} }, "it doesn't show yet");
  assert.deepEqual(claim({ pending: [wait], tabs: {} }, [tab("t1")], 100_000, ["t1"]), none, "it never does");
  assert.deepEqual(claim({ pending: [], tabs: { t2: ANSWER, t9: ANSWER } }, tabs, 2000, ["t1", "t2"]), { pending: [], tabs: { t2: ANSWER } });
  assert.deepEqual(claim({ pending: [wait], tabs: { t2: ANSWER } }, tabs, 2000, ["t1", "t2"]), { pending: [wait], tabs: { t2: ANSWER } }, "a tab that is taken is not taken twice");
});

/** Each row is a process, started as `file` with `args`, and whether it is a shell with nothing under it. */
const PROCESSES: [what: string, file: string, args: string[], idle: boolean][] = [
  ["a shell waiting for input", "sh", [], true],
  ["a shell with a command running under it", "sh", ["-c", "sleep 30; true"], false],
  ["a command that is no shell", "sleep", ["30"], false],
];
for (const [what, file, args, idle] of PROCESSES) {
  test(`${what} is ${idle ? "" : "not "}an idle shell`, async (t) => {
    const process = spawn(file, args, { stdio: ["pipe", "ignore", "ignore"] });
    t.after(() => process.kill("SIGKILL"));
    await new Promise((resolve) => setTimeout(resolve, 200)); // For a shell to start its command.
    assert.deepEqual(idleOf([process.pid!], []).idle, idle ? [process.pid] : []);
  });
}

test("a process that has ended is not an idle shell, and nor is anything that is no pid", async () => {
  const ended = spawn("true");
  await once(ended, "close");
  assert.deepEqual(idleOf([ended.pid!, 0.5, -3], []).idle, []);
});

test("the folders that don't exist are the ones that idle.ts says are gone, as it prints them", (t) => {
  const here = mkdtempSync(path.join(tmpdir(), "hive-"));
  t.after(() => rmSync(here, { recursive: true }));
  const folders = [here, path.join(here, "removed"), "relative"];
  const out = execFileSync(process.execPath, [path.join(import.meta.dirname, "../herdr/mods/hive/idle.ts"), JSON.stringify({ pids: [], folders })], { encoding: "utf8" });
  assert.deepEqual(JSON.parse(out), { idle: [], gone: [path.join(here, "removed")] });
});
