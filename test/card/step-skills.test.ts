// Starts hive: none
import assert from "node:assert/strict";
import fs, { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { homedir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { moveRun } from "../../src/card/run-factory.ts";
import { readRun, saveRun } from "../../src/card/run-file.ts";
import type { Run } from "../../src/card/run-types.ts";
import { startCard } from "../../src/card/start.ts";
import { runStep } from "../../src/card/step.ts";
import { HiveError } from "../../src/error.ts";
import { expanded } from "../../src/factory/expand.ts";
import { readFactory } from "../../src/factory/factory.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { answered, clonedRepo, copyOfFactory, fakeClaude, newRun, ownSpaceFolder, setEnv } from "../fake-claude.ts";
import { sharedDefault, strict, tempFolder } from "../factory/imports-shared.ts";
import { toldAsAllowed } from "./step-shared.ts";

/** Files by their paths, each with a character for each of its bytes, so that a file needs to be no text in UTF-8. */
type Files = Record<string, string>;

/** Writes `files` in `folder`, with the folders that they are in. */
function put(folder: string, files: Files): void {
  for (const [file, bytes] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
    writeFileSync(path.join(folder, file), bytes, "latin1");
  }
}

/** Every file in `folder`, at any depth, hidden ones too. */
function filesAt(folder: string): Files {
  const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => !entry.isDirectory()).map((entry) => path.join(entry.parentPath, entry.name));
  return Object.fromEntries(files.map((file) => [path.relative(folder, file), readFileSync(file, "latin1")]));
}

/** A SKILL.md of the skill `name`, with `text` below its settings. */
const skill = (name: string, text = "Do it.") => `---\nname: ${name}\ndescription: Does it.\n---\n${text}\n`;

const SKILLS = path.join(homedir(), ".hive/skills");
/** What is in ~/.hive/skills. */
const kept = () => (existsSync(SKILLS) ? readdirSync(SKILLS).sort() : []);

/** The folder of skills that a claude with these arguments was given, or null when it was given none. */
function pluginIn(args: string[]): string | null {
  const [given, ...more] = args.filter((arg) => arg.startsWith("--plugin-dir"));
  assert.deepEqual(more, []);
  return given === undefined ? null : given.slice("--plugin-dir=".length);
}

/** Checks that `plugin` is a folder for the skills in `files` as Claude Code takes one, in the place that hive keeps it. */
function isPluginOf(plugin: string | null, files: Files): void {
  assert.ok(plugin !== null, "it is given a folder");
  assert.equal(path.dirname(path.dirname(plugin)), realpathSync(SKILLS));
  assert.match(path.relative(realpathSync(SKILLS), plugin), /^[0-9a-f]{64}\/factory$/);
  assert.deepEqual(filesAt(plugin), { ".claude-plugin/plugin.json": '{"name":"factory"}', ...files });
}

/** Checks that a claude with these arguments is told that a read outside `inside` is refused, and where the folder of skills that it was given is, or of none when it was given none. */
function isToldOfSkills(args: string[], inside: string): void {
  const prompt = toldAsAllowed(args);
  const plugin = pluginIn(args);
  assert.deepEqual(prompt.match(/^- A read outside .*$/gm), [`- A read outside ${inside}: go by what the repo has.`]);
  if (plugin === null) assert.doesNotMatch(prompt, /your skills/);
  else assert.ok(prompt.includes(`\n\nThe folder of your skills is \`${plugin}\`. You may read each file in it with the Read tool, such as one beside a \`SKILL.md\`, and change none. No command can read it.`), prompt);
}

const PLAN = answered("main", { status: "done", handoff: "The plan." });
const REVIEW = answered("review", { status: "done", handoff: "Met.", next: "qa" });

/** A copy of the test factory with `files` in it. */
function factoryWith(t: TestContext, files: Files): string {
  const own = copyOfFactory(t);
  put(own, files);
  return own;
}

/** What a factory expands to that takes its blueprint and its workers from the test factory with `files` in it. */
function importedWith(t: TestContext, files: Files): string {
  const { sha } = sharedDefault(t, (factory) => put(factory, files), { ownHome: false });
  return expanded(strict(path.join(tempFolder(t), "strict"), sha));
}

/** Each row is what is put in a factory, and the skills in the folder that the foreman is given at plan, and the reviewer at review, or null for no folder. The run goes through the folder that `make` gives for a factory with these files, which is what it expands to when the row has none. */
const GIVEN: [what: string, files: Files, plan: Files | null, review: Files | null, make?: (t: TestContext, files: Files) => string][] = [
  [
    "two skills for all and one of the foreman's own in the place of one of them",
    { "skills/code/tidy/SKILL.md": skill("tidy"), "skills/look/SKILL.md": skill("look"), "skills/look/.shown": "\u{ff}\0", "skills/look/more/deep/notes.md": "Look.\n", "workers/foreman/skills/tidy/SKILL.md": skill("tidy", "Do it well.") },
    { "skills/look/.shown": "\u{ff}\0", "skills/look/SKILL.md": skill("look"), "skills/look/more/deep/notes.md": "Look.\n", "skills/tidy/SKILL.md": skill("tidy", "Do it well.") },
    { "skills/look/.shown": "\u{ff}\0", "skills/look/SKILL.md": skill("look"), "skills/look/more/deep/notes.md": "Look.\n", "skills/tidy/SKILL.md": skill("tidy") },
  ],
  [
    "a skill for all and one of the foreman's own in its place that differs only in a file beside its SKILL.md",
    { "skills/tidy/SKILL.md": skill("tidy"), "skills/tidy/notes.md": "All.\n", "workers/foreman/skills/tidy/SKILL.md": skill("tidy"), "workers/foreman/skills/tidy/notes.md": "Own.\n" },
    { "skills/tidy/SKILL.md": skill("tidy"), "skills/tidy/notes.md": "Own.\n" },
    { "skills/tidy/SKILL.md": skill("tidy"), "skills/tidy/notes.md": "All.\n" },
  ],
  ["only a skill for all", { "skills/tidy/SKILL.md": skill("tidy", "All.") }, { "skills/tidy/SKILL.md": skill("tidy", "All.") }, { "skills/tidy/SKILL.md": skill("tidy", "All.") }],
  ["a skill of the reviewer alone", { "workers/reviewer/skills/look/SKILL.md": skill("look") }, null, { "skills/look/SKILL.md": skill("look") }],
  [
    "a skill for all and one of the reviewer's own, which come from an import,",
    { "skills/tidy/SKILL.md": skill("tidy"), "workers/reviewer/skills/code/look/SKILL.md": skill("look"), "workers/reviewer/skills/code/look/notes.md": "Look.\n" },
    null,
    { "skills/look/SKILL.md": skill("look"), "skills/look/notes.md": "Look.\n" },
    importedWith,
  ],
  ["a skill that came into its own folder, which the run still goes through,", { "skills/tidy/SKILL.md": skill("tidy") }, null, null, factoryWith],
];

for (const [what, files, plan, review, make = (t: TestContext, files: Files) => expanded(factoryWith(t, files))] of GIVEN) {
  test(`with ${what} in a factory, each step's session is given the skills of its worker and no others, and is told where it may read them`, async (t) => {
    const folder = make(t, files);
    const factory = readFactory(folder);
    const claude = fakeClaude(t, [PLAN, REVIEW]);
    const run: Run = { ...newRun("A card", claude.folder), factory: folder };
    await runStep(factory, factory.steps.plan!, run);
    await runStep(factory, factory.steps.review!, run);
    const [ofForeman, ofReviewer] = claude.calls().map(({ args }) => pluginIn(args)) as [string | null, string | null];
    for (const [plugin, expected] of [[ofForeman, plan], [ofReviewer, review]] as const) {
      if (expected === null) assert.equal(plugin, null);
      else isPluginOf(plugin, expected);
    }
    for (const { args } of claude.calls()) isToldOfSkills(args, pluginIn(args) === null ? "this folder" : "this folder and the folder of your skills");
    assert.equal(ofForeman === ofReviewer, isDeepStrictEqual(plan, review), "two workers share a folder only when their skills are the same");
  });
}

test("the agent of a card whose space has another repo is told that it may read that and its skills", async (t) => {
  const own = copyOfFactory(t);
  put(own, { "skills/beside/SKILL.md": skill("beside") });
  const folder = expanded(own);
  const factory = readFactory(folder);
  const { checkout } = clonedRepo(t);
  symlinkSync(clonedRepo(t, { space: false }).checkout, path.join(ownSpaceFolder(checkout), "repos/web"));
  const claude = fakeClaude(t, [PLAN, REVIEW]);
  const run: Run = { ...newRun("A card", checkout), factory: folder };
  await runStep(factory, factory.steps.plan!, run);
  await runStep(factory, factory.steps.review!, run);
  assert.equal(claude.calls().length, 2);
  for (const { args } of claude.calls()) isToldOfSkills(args, "this folder, the repos named below and the folder of your skills");
});

test("a session is given the folder of its skills by a path with no link in it, also when the home folder is a link", async (t) => {
  const home = realpathSync(tempFolder(t));
  mkdirSync(path.join(home, "real"));
  symlinkSync("real", path.join(home, "link"));
  setEnv(t, "HOME", path.join(home, "link"));
  const own = copyOfFactory(t);
  put(own, { "skills/tidy/SKILL.md": skill("tidy") });
  const folder = expanded(own);
  const factory = readFactory(folder);
  const claude = fakeClaude(t, [PLAN]);
  await runStep(factory, factory.steps.plan!, { ...newRun("A card", claude.folder), factory: folder });
  const plugin = pluginIn(claude.calls()[0]!.args)!;
  assert.equal(path.dirname(path.dirname(plugin)), path.join(home, "real/.hive/skills"));
  assert.ok(existsSync(path.join(plugin, "skills/tidy/SKILL.md")));
});

test("the folder of a worker's skills is made once, and nothing else is left beside it", async (t) => {
  const own = copyOfFactory(t);
  put(own, { "skills/once/SKILL.md": skill("once"), "skills/once/more/notes.md": "Once.\n" });
  const folder = expanded(own);
  const factory = readFactory(folder);
  const claude = fakeClaude(t, [PLAN]);
  const run: Run = { ...newRun("A card", claude.folder), factory: folder };
  const before = kept();
  await runStep(factory, factory.steps.plan!, run);
  const plugin = pluginIn(claude.calls()[0]!.args)!;
  assert.deepEqual(kept().filter((name) => !before.includes(name)), [path.basename(path.dirname(plugin))]);
  /** What changes when a file or a folder of it is written again, made anew or gets another file. */
  const stands = () => [".", ...readdirSync(plugin, { recursive: true, encoding: "utf8" }).sort()].map((name) => [name, statSync(path.join(plugin, name)).ino, statSync(path.join(plugin, name)).ctimeMs]);
  const once = stands();
  const all = kept();
  await runStep(factory, factory.steps.plan!, run);
  assert.equal(pluginIn(claude.calls()[1]!.args), plugin);
  assert.deepEqual(stands(), once);
  assert.deepEqual(kept(), all);
  assert.deepEqual(all.filter((name) => !/^[0-9a-f]{64}$/.test(name)), []);
});

test("a step whose worker's skills can't be written fails with why, starts no session and leaves no part of them, and works once they can", async (t) => {
  const own = copyOfFactory(t);
  put(own, { "skills/full/SKILL.md": skill("full"), "skills/full/notes.md": "Full.\n" });
  const folder = expanded(own);
  const factory = readFactory(folder);
  const claude = fakeClaude(t, [PLAN]);
  const step = () => runStep(factory, factory.steps.plan!, { ...newRun("A card", claude.folder), factory: folder });
  const before = kept();
  const write = fs.writeFileSync;
  let count = 0;
  const mocked = t.mock.method(fs, "writeFileSync", (...args: Parameters<typeof write>) => {
    if (String(args[0]).startsWith(`${SKILLS}/`) && ++count === 2) throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
    write(...args);
  });
  syncBuiltinESMExports(); // Or what imports it by its name keeps the real one.
  try {
    await assert.rejects(step, (error) => {
      assert.ok(error instanceof HiveError, String(error));
      assert.equal(error.message, "hive can't keep the skills of foreman in ~/.hive/skills: ENOSPC: no space left on device, write");
      return true;
    });
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(count, 2);
  assert.deepEqual(claude.calls(), []);
  assert.deepEqual(kept(), before);

  await step();
  isPluginOf(pluginIn(claude.calls()[0]!.args), { "skills/full/SKILL.md": skill("full"), "skills/full/notes.md": "Full.\n" });
});

/** Each row is what of an expanded factory can't be read, with the name of its one skill, which has a notes.md in a folder more, how that is brought about, and why, as the step says it. */
const UNREADABLE: [what: string, name: string, change: (folder: string) => void, why: (folder: string) => string][] = [
  ["the factory was deleted", "gone", (folder) => rmSync(folder, { recursive: true }), (folder) => `ENOENT: no such file or directory, scandir '${folder}'`],
  ["its SKILL.md is closed", "shut", (folder) => chmodSync(path.join(folder, "skills/shut/SKILL.md"), 0o000), (folder) => `EACCES: permission denied, open '${folder}/skills/shut/SKILL.md'`],
  ["a file beside its SKILL.md is closed", "beside", (folder) => chmodSync(path.join(folder, "skills/beside/more/notes.md"), 0o000), (folder) => `EACCES: permission denied, open '${folder}/skills/beside/more/notes.md'`],
  ["a folder in it is closed", "deep", (folder) => chmodSync(path.join(folder, "skills/deep/more"), 0o000), (folder) => `EACCES: permission denied, scandir '${folder}/skills/deep/more'`],
];
for (const [what, name, change, why] of UNREADABLE) {
  test(`a step whose worker has a skill that can't be read, since ${what}, fails with why and starts no session`, async (t) => {
    const own = copyOfFactory(t);
    put(own, { [`skills/${name}/SKILL.md`]: skill(name), [`skills/${name}/more/notes.md`]: "Notes.\n" });
    const folder = expanded(own);
    const factory = readFactory(folder);
    const claude = fakeClaude(t, [PLAN]);
    const before = kept();
    change(folder);
    t.after(() => { if (existsSync(path.join(folder, "skills", name, "more"))) chmodSync(path.join(folder, "skills", name, "more"), 0o700); }); // So that it can be cleared away.
    await assert.rejects(runStep(factory, factory.steps.plan!, { ...newRun("A card", claude.folder), factory: folder }), (error) => {
      assert.ok(error instanceof HiveError, String(error));
      assert.equal(error.message, `hive can't read the skills of foreman in ${folder}: ${why(folder)}`);
      return true;
    });
    assert.deepEqual(claude.calls(), []);
    assert.deepEqual(kept(), before);
  });
}

test("of the prompts that an older hive left among the skills of an expanded factory, and never checked as skills, none with something wrong in its folder reaches a session", async (t) => {
  const folder = path.join(homedir(), ".hive/expanded", "0".repeat(64)); // An older hive's, since this one moves such a prompt.
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  cpSync(copyOfFactory(t), folder, { recursive: true });
  put(folder, {
    "skills/look/SKILL.md": skill("look"),
    "skills/tidy/SKILL.md": skill("tidy").replace("---\n", "---\nhooks: {}\n"),
    "skills/ask/SKILL.md": skill("ask"),
    "skills/ask/more/SKILL.md": skill("more"),
    "workers/reviewer/skills/look/SKILL.md": skill("look").replace("---\n", "---\nallowed-tools: Bash\n"),
  });
  const factory = readFactory(folder);
  const claude = fakeClaude(t, [PLAN, REVIEW]);
  const run: Run = { ...newRun("A card", claude.folder), factory: folder };
  await runStep(factory, factory.steps.plan!, run);
  await runStep(factory, factory.steps.review!, run);
  const [ofForeman, ofReviewer] = claude.calls().map(({ args }) => pluginIn(args)) as [string | null, string | null];
  isPluginOf(ofForeman, { "skills/look/SKILL.md": skill("look") });
  assert.equal(ofReviewer, null);
});

test("a card keeps the skills that it started with when one is changed in the factory's own folder, and a card that starts after that gets the changed one", async (t) => {
  const own = copyOfFactory(t);
  const file = "skills/tidy/SKILL.md";
  put(own, { [file]: skill("tidy", "As it was.") });
  const { checkout } = clonedRepo(t);
  const claude = fakeClaude(t, [PLAN]);
  /** Starts a card called `card` and runs its step plan. */
  const planned = async (card: string) => {
    const { run, free } = startCard(checkout, own, { card, labels: [] }, true);
    t.after(free);
    const factory = moveRun(run);
    run.handoffs.push(await runStep(factory, factory.steps.plan!, run));
    return run;
  };
  const run = await planned("A card");
  put(own, { [file]: skill("tidy", "As it is.") });
  const factory = moveRun(run);
  await runStep(factory, factory.steps.build!, run);
  await planned("Another card");
  const [plan, build, later] = claude.calls().map(({ args }) => pluginIn(args)) as [string, string, string];
  isPluginOf(plan, { [file]: skill("tidy", "As it was.") });
  assert.equal(build, plan);
  isPluginOf(later, { [file]: skill("tidy", "As it is.") });
});

test("a card under way whose factory gets its first skill goes on through what that expands to, and its next step has the skill", async (t) => {
  const own = copyOfFactory(t);
  const { folder } = makeWorktree(clonedRepo(t).checkout, "A card");
  const claude = fakeClaude(t, [PLAN]);
  const saved: Run = { ...newRun("A card", folder), factory: own, handoffs: [{ step: "plan", text: "The plan.", next: "build", session: "main", answers: [] }] };
  saveRun(saved);
  put(own, { "skills/gained/SKILL.md": skill("gained") });
  const run = readRun(folder)!;
  const factory = moveRun(run);
  assert.notEqual(expanded(own), own);
  assert.deepEqual(readRun(folder), { ...saved, factory: expanded(own), from: own });
  await runStep(factory, factory.steps.build!, run);
  isPluginOf(pluginIn(claude.calls()[0]!.args), { "skills/gained/SKILL.md": skill("gained") });
});
