import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { workingCount } from "../../herdr/mods/hive/pieces.js";

const HERDR = path.join(import.meta.dirname, "../../herdr");

const ASKING = { status: "Asking", asks: { key: "plan-1" } };
const APPROVE = { status: "Approve?", asks: { key: "pr-1" } };
const STUCK = { status: "Stuck", asks: null, resume: { key: "build-1" }, answer: { key: "build-1" } };
/** Each row has what was sent as the views give it: the text by its key, or null for a resume. */
const COUNTS: [what: string, cards: object[], sent: Record<string, string | null>, working: number][] = [
  ["no card", [], {}, 0],
  ["cards that aren't working", ["Stuck", "No PR", "Approve?", "See PR", "On PR", "Finished"].map((status) => ({ status, asks: null })), {}, 0],
  ["each card that is working", [{ status: "Working", asks: null }, { status: "Stuck", asks: null }, { status: "Working", asks: null }], {}, 2],
  ["a stuck card, whether or not it can be resumed,", [STUCK, { status: "Stuck", asks: null, resume: null, answer: null }, ASKING], {}, 0],
  ["a card whose answer is on its way", [ASKING, { status: "Asking", asks: { key: "plan-2" } }], { "plan-1": "yes" }, 1],
  ["a card whose approval is on its way", [APPROVE, ASKING], { "pr-1": "yes" }, 1],
  ["a stuck card whose resume is on its way", [STUCK, ASKING], { "build-1": null }, 1],
  ["a stuck card whose answer is on its way", [STUCK, ASKING], { "build-1": "Sort by date" }, 1],
];
for (const [what, cards, sent, working] of COUNTS) {
  test(`with ${what}, ${working} count as working`, () => assert.equal(workingCount(cards, sent), working));
}

test("bees.ts makes the bee that beats its wings, byte for byte as in the repo, and nothing else", async () => {
  const copy = mkdtempSync(path.join(tmpdir(), "hive-bees-"));
  try {
    const mod = path.join(copy, "herdr/mods/hive");
    mkdirSync(mod, { recursive: true });
    cpSync(path.join(HERDR, "../package.json"), path.join(copy, "package.json")); // It says that the script is a module.
    for (const name of ["bees.ts", "bee-up.svg", "bee-flat.svg"]) cpSync(path.join(HERDR, name), path.join(copy, "herdr", name));
    const files = () => readdirSync(copy, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => path.relative(mod, path.join(entry.parentPath, entry.name)));
    const before = new Set(files());
    await promisify(execFile)(process.execPath, [path.join(copy, "herdr/bees.ts")]);
    assert.deepEqual(files().filter((name) => !before.has(name)), ["bee-beat.gif"]);
    assert.ok(readFileSync(path.join(mod, "bee-beat.gif")).equals(readFileSync(path.join(HERDR, "mods/hive/bee-beat.gif"))), "it is as in the repo");
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
});
