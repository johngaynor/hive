// Starts hive: run, resume, answer
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileOf } from "../../src/git/git.ts";
import { API_KEY, answered, clonedRepo, event, fakeClaude, fakeKeychain, inSpace, leaveSpace, setBilling } from "../fake-claude.ts";
import { FACTORY, asks, hive, picksUp } from "../fake-cli.ts";
import type { Stopped } from "../fake-cli.ts";
import "../leftovers.ts";

/** Each row is a first step that doesn't get done: what happens, what claude prints, and how it exits. */
const STOPPED: Stopped[] = [
  ["its session gives no answer", "", 1],
  ["its step fails", answered("main", { status: "failed", handoff: "It can't be planned." }), 0],
];

for (const row of STOPPED) picksUp(row);

test("a card whose repo was taken out of its space goes on with resume and with an answer", (t) => {
  const claude = fakeClaude(t, [answered("main", { status: "failed", handoff: "It can't be planned." }), asks]);
  const { checkout } = clonedRepo(t);
  const folder = `${checkout}-worktrees/a-card`;
  assert.equal(hive(checkout, "run", FACTORY, "A card").status, 1);
  leaveSpace(checkout);
  for (const args of [["resume"], ["answer", "A number."]]) {
    const { status, stdout, stderr } = hive(folder, ...args);
    assert.equal(status, 0, stderr);
    assert.match(stdout, /^Running plan, [^]*Text or a number\?/);
  }
  assert.deepEqual(claude.calls().map(({ cwd }) => cwd), [folder, folder, folder]);
});

test("with .hive-design in a stopped card's worktree replaced by a link, hive resume fails, names the link, and copies no design to where it leads", (t) => {
  const claude = fakeClaude(t, [answered("main", { status: "failed", handoff: "It can't be planned." })]);
  const { checkout } = clonedRepo(t, { space: false });
  const link = "https://claude.ai/design/p/abc/artifact/prototypes";
  const space = inSpace(t, checkout, { file: `factory: default\ndesign:\n  prototypes: ${link}\n` });
  mkdirSync(path.join(space, "design/prototypes/project"), { recursive: true });
  writeFileSync(path.join(space, "design/prototypes/project/A.dc.html"), "<html>A</html>");
  writeFileSync(path.join(space, "design/saved.json"), JSON.stringify({ prototypes: { link, at: "2026-12-19T16:46:18.000Z" } }));
  const folder = `${checkout}-worktrees/a-card`;
  assert.equal(hive(checkout, "run", FACTORY, "A card").status, 1);
  const design = path.join(folder, ".hive-design");
  assert.ok(existsSync(path.join(design, "prototypes/project/A.dc.html")), "the worktree had its copy");

  const elsewhere = path.join(path.dirname(checkout), "elsewhere");
  mkdirSync(elsewhere);
  rmSync(design, { recursive: true });
  symlinkSync(elsewhere, design);
  const { status, stderr } = hive(folder, "resume");
  assert.equal(status, 1);
  assert.ok(stderr.includes(`.hive-design in ${folder} is a link, and hive follows no link there. Remove it.`), stderr);
  assert.deepEqual(readdirSync(elsewhere), []);
  assert.equal(claude.calls().length, 1, "no agent starts");
});

test("a card that stopped since the keychain had no Anthropic key goes on with resume once it has one, and hive prints, saves and logs it nowhere", (t) => {
  const claude = fakeClaude(t, [
    JSON.stringify({ type: "result", session_id: "main", is_error: true, result: `Refused ${API_KEY}.` }),
    event("assistant", { type: "text", text: `I was given ${API_KEY}.` }) + answered("main", { status: "needs-human", handoff: `Is ${API_KEY} yours?` }),
  ]);
  const { checkout } = clonedRepo(t);
  const folder = `${checkout}-worktrees/a-card`;
  setBilling(t, "api");
  const { status, stderr } = hive(checkout, "run", FACTORY, "A card");
  assert.equal(status, 1);
  assert.match(stderr, /hive-anthropic[^]*go on with resume/);
  assert.equal(claude.calls().length, 0);

  fakeKeychain(t, API_KEY);
  const [refused, asked] = [hive(folder, "resume"), hive(folder, "resume")];
  assert.deepEqual(claude.calls().map(({ billedTo }) => billedTo), [API_KEY, API_KEY]);
  const printed = [refused, asked].map(({ stdout, stderr }) => stdout + stderr).join("");
  const [run, log] = [fileOf(folder), path.join(checkout, ".git/hive-log.jsonl")].map((file) => readFileSync(file, "utf8")) as [string, string];
  for (const text of ["Refused <the key>.", "I was given <the key>.", "Is <the key> yours?"]) assert.ok(printed.includes(text), printed);
  assert.ok(run.includes("Is <the key> yours?"), run);
  assert.ok(log.includes("Refused <the key>."), log);
  assert.ok(!(printed + run + log).includes(API_KEY));
});
