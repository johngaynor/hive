// Starts hive: none
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { importersIn } from "../src/runner/changed.ts";

/** A file at the root of src/, which holds hive's shared utilities. */
const ROOT = /^src\/[^/]+\.ts$/;

/** A file in a folder of src/, which builds on the root. */
const IN_FOLDER = /^src\/[^/]+\/.+/;

test("no file at the root of src/ but src/cli.ts imports from a folder of src/", () => {
  const { importers } = importersIn(path.join(import.meta.dirname, ".."));
  const upward: string[] = [];
  for (const [imported, by] of importers) {
    if (!IN_FOLDER.test(imported)) continue;
    for (const file of by) {
      if (ROOT.test(file) && file !== "src/cli.ts") upward.push(`${file} imports ${imported}`);
    }
  }
  assert.deepEqual(upward.sort(), [], `The root of src/ imports only from itself, but:\n${upward.join("\n")}`);
});

test("no import cycle is left between the files of src/", () => {
  const { importers } = importersIn(path.join(import.meta.dirname, ".."));
  const cycles = cyclesIn(importers).map((cycle) => cycle.join(" → "));
  assert.deepEqual(cycles, [], `Each file of src/ imports only what doesn't import it back, directly or through other files, but:\n${cycles.join("\n")}`);
});

test("only the hook of the chats and chat-looks.ts, which only that hook imports, import the agents' guard, and nothing of hive imports that hook, since Claude Code starts both hooks by their paths", () => {
  const { importers } = importersIn(path.join(import.meta.dirname, ".."));
  const by = (file: string) => [...(importers.get(file) ?? [])].filter((importer) => !importer.startsWith("test/")).sort();
  assert.deepEqual(by("src/agent/guard.ts"), ["src/agent/chat-guard.ts", "src/agent/chat-looks.ts"]);
  assert.deepEqual(by("src/agent/chat-looks.ts"), ["src/agent/chat-guard.ts"]);
  assert.deepEqual(by("src/agent/chat-guard.ts"), []);
});

/** The comment on a line, when it is one of its own or comes after code. A line of a comment over several starts with a *. */
const COMMENT = /^\s*(?:\/\/|\/\*|\*).*|\s\/\/\s.*/;

test("no file of src/ imports from herdr/, types included, or has a path into herdr/mods outside its comments", () => {
  const hive = path.join(import.meta.dirname, "..");
  const found: string[] = [];
  for (const [imported, by] of importersIn(hive).importers) {
    if (!imported.startsWith("herdr/")) continue;
    for (const file of by) if (file.startsWith("src/")) found.push(`${file} imports ${imported}`);
  }
  for (const name of readdirSync(path.join(hive, "src"), { recursive: true, encoding: "utf8" })) {
    if (!name.endsWith(".ts")) continue;
    for (const [i, line] of readFileSync(path.join(hive, "src", name), "utf8").split("\n").entries()) {
      if (line.replace(COMMENT, "").includes("herdr/mods")) found.push(`src/${name}:${i + 1} has ${line.trim()}`);
    }
  }
  assert.deepEqual(found.sort(), [], `hive's engine doesn't depend on the panel, whose scripts call src/, but:\n${found.join("\n")}`);
});

/** A start of git, as in execFileSync("git", …) and promisify(execFile)("git", …). */
const STARTS_GIT = /\b(?:execFile|execFileSync|spawn|spawnSync)\)?\(\s*["'`]git["'`]/;

test("only src/git/git.ts starts git in src/, since it keeps git from running the repo's hooks and commands", () => {
  const src = path.join(import.meta.dirname, "..", "src");
  const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".ts"));
  assert.deepEqual(files.filter((file) => STARTS_GIT.test(readFileSync(path.join(src, file), "utf8"))), [path.join("git", "git.ts")]);
});

/**
 * One cycle of imports for each group of files that import each other, through
 * src/, herdr/ and test/, that holds a file of src/. Each is the paths in the
 * order that they import, from the group's first path by sort order, back to it.
 */
function cyclesIn(importers: Map<string, Set<string>>): string[][] {
  const imports = new Map<string, string[]>();
  for (const [imported, by] of importers) {
    for (const file of by) imports.set(file, [...(imports.get(file) ?? []), imported]);
  }
  for (const list of imports.values()) list.sort();
  return groupsOf(imports)
    .filter((group) => group.some((file) => file.startsWith("src/")))
    .map((group) => cycleThrough(imports, new Set(group), group.sort()[0]!))
    .sort((one, other) => one[0]!.localeCompare(other[0]!));
}

/** The groups of more than one file in which each reaches each other by `imports`, by Tarjan's algorithm. */
function groupsOf(imports: Map<string, string[]>): string[][] {
  const order = new Map<string, number>();
  const lowest = new Map<string, number>();
  const stack: string[] = [];
  const stacked = new Set<string>();
  const groups: string[][] = [];
  const visit = (file: string): void => {
    order.set(file, order.size);
    lowest.set(file, order.get(file)!);
    stack.push(file);
    stacked.add(file);
    for (const next of imports.get(file) ?? []) {
      if (!order.has(next)) {
        visit(next);
        lowest.set(file, Math.min(lowest.get(file)!, lowest.get(next)!));
      } else if (stacked.has(next)) lowest.set(file, Math.min(lowest.get(file)!, order.get(next)!));
    }
    if (lowest.get(file) !== order.get(file)) return;
    const group: string[] = [];
    for (let top = stack.pop()!; ; top = stack.pop()!) {
      stacked.delete(top);
      group.push(top);
      if (top === file) break;
    }
    if (group.length > 1) groups.push(group);
  };
  for (const file of [...imports.keys()].sort()) if (!order.has(file)) visit(file);
  return groups;
}

/** The shortest cycle from `start` back to it through the files of `group`, as `start`, what it imports, and so on, ending with `start`. */
function cycleThrough(imports: Map<string, string[]>, group: Set<string>, start: string): string[] {
  const from = new Map<string, string>();
  for (let at = 0, next = [start]; at < next.length; at++) {
    for (const imported of imports.get(next[at]!) ?? []) {
      if (!group.has(imported)) continue;
      if (imported === start) {
        const cycle = [start];
        for (let file: string | undefined = next[at]; file !== undefined && file !== start; file = from.get(file)) cycle.splice(1, 0, file);
        return [...cycle, start];
      }
      if (from.has(imported)) continue;
      from.set(imported, next[at]!);
      next.push(imported);
    }
  }
  return [start, start];
}
