// Starts hive: run, resume, answer
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileOf } from "../../src/git/git.ts";
import { API_KEY, answered, clonedRepo, event, fakeClaude, fakeKeychain, leaveSpace, setBilling } from "../fake-claude.ts";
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

test("a card whose run something other than hive changed doesn't go on with resume, which says so and starts no step", (t) => {
  const claude = fakeClaude(t, [answered("main", { status: "failed", handoff: "It can't be planned." }), asks]);
  const { checkout } = clonedRepo(t);
  const folder = `${checkout}-worktrees/a-card`;
  assert.equal(hive(checkout, "run", FACTORY, "A card").status, 1);
  const file = fileOf(folder);
  const forged = readFileSync(file, "utf8").replace('"card": "A card"', '"card": "Another card"');
  assert.match(forged, /Another card/);
  writeFileSync(file, forged);
  const { status, stderr } = hive(folder, "resume");
  assert.equal(status, 1);
  assert.ok(stderr.includes(`The run in ${file} was changed by something other than hive, so this card can't go on.`), stderr);
  assert.match(stderr, /delete .*\/\.hive\/saved-runs\/[0-9a-f]{64} and go on with the card\. Otherwise, start it again/);
  assert.equal(claude.calls().length, 1, "only the step before the change");
  assert.equal(readFileSync(file, "utf8"), forged);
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
