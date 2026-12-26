// Starts hive: imports
import assert from "node:assert/strict";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { expanded } from "../../src/factory/expand.ts";
import { FactoryError, readFactory } from "../../src/factory/factory.ts";
import { fetchImport, readImports, withBundles } from "../../src/factory/imports.ts";
import type { Import } from "../../src/factory/imports.ts";
import { skillsOf } from "../../src/factory/skills.ts";
import { readOwnRoutine } from "../../src/routine/routine.ts";
import { copyOfFactory, setEnv, swap, waitLess } from "../fake-claude.ts";
import { hive } from "../fake-cli.ts";
import { sharedDefault, sharedRepo, sharedRoutine, skillsWith, strict, tempFolder, withImports, withManifest, withSkills, writeWorker } from "./imports-shared.ts";

const SHA = "131a6e04ef01c287967a0470a55a9cf48b05b907";
const RIGHT = `source: acme/parts@${SHA}\n`;
const ONLY_A_COMMIT = "and hive fetches only a commit by its 40-character SHA, as in owner/repo@<sha>";

/** Each row is the import files of a factory, and the problems that they give. */
const WRONG: [what: string, files: Record<string, string>, problems: string[]][] = [
  ["that isn't YAML", { "base.yaml": "source: 'acme" }, ["imports/base.yaml: Missing closing 'quote at line 1, column 14:"]],
  ["with nothing in it", { "base.yaml": "" }, ["imports/base.yaml: must have required property 'source'"]],
  ["with a key that the spec doesn't have", { "base.yaml": `${RIGHT}branch: main\n` }, ["imports/base.yaml: must NOT have additional properties: branch"]],
  ...["warp", "team"].map((alias): [string, Record<string, string>, string[]] => [`called ${alias}`, { [`${alias}.yaml`]: RIGHT }, [`imports/${alias}.yaml: an import can't be named warp or team`]]),
  ["with a space in its name", { "my base.yml": RIGHT }, ["imports/my base.yml: the name of an import can't have a space in it"]],
  ["that is there with both endings", { "base.yml": RIGHT, "base.yaml": RIGHT }, ["imports/base.yml: imports/base.yaml is the same import"]],
  ["with no ref", { "base.yaml": "source: acme/parts" }, [`imports/base.yaml: its source names no commit, ${ONLY_A_COMMIT}`]],
  ["with no ref in a mapping", { "base.yaml": "source: { owner: acme, repo: parts }" }, [`imports/base.yaml: its source names no commit, ${ONLY_A_COMMIT}`]],
  ["with ref: null", { "base.yaml": "source: { owner: acme, repo: parts, ref: null }" }, [`imports/base.yaml: its source names no commit, ${ONLY_A_COMMIT}`]],
  ["with a tag", { "base.yaml": "source: acme/parts@v1.2.0" }, [`imports/base.yaml: its source names "v1.2.0", ${ONLY_A_COMMIT}`]],
  ["with a branch in a mapping", { "base.yaml": "source: { owner: acme, repo: parts, ref: main }" }, [`imports/base.yaml: its source names "main", ${ONLY_A_COMMIT}`]],
  ["with a short SHA", { "base.yaml": "source: acme/parts@131a6e0" }, [`imports/base.yaml: its source names "131a6e0", ${ONLY_A_COMMIT}`]],
  ["with a SHA in capitals", { "base.yaml": `source: acme/parts@${SHA.toUpperCase()}` }, [`imports/base.yaml: its source names "${SHA.toUpperCase()}", ${ONLY_A_COMMIT}`]],
  ["on another host", { "base.yaml": `source: gitlab.com:acme/group/parts@${SHA}` }, ["imports/base.yaml: its source is on gitlab.com, and hive can only fetch from github.com"]],
  ["with a codeForge", { "base.yaml": `source: { owner: acme, repo: parts, ref: ${SHA}, codeForge: github }` }, ["imports/base.yaml: its source names a codeForge, which hive can't read yet"]],
  ...["runners", "routers"].map((kind): [string, Record<string, string>, string[]] => [`with ${kind}`, { "base.yaml": `${RIGHT}${kind}: { include: [one] }\n` }, [`imports/base.yaml: it selects ${kind}, which hive can't read yet`]]),
  ...([["code/tidy", "a path"], ["/tidy", "a path"], ["code-*", "a glob"], ["**/tidy", "a glob"], ["t?dy", "a glob"], ["[a-z]idy", "a glob"]] as const).map(([entry, what]): [string, Record<string, string>, string[]] => [
    `that names ${entry} among its skills`,
    { "base.yaml": `${RIGHT}skills: { include: [tidy, "${entry}"] }\n` },
    [`imports/base.yaml: its skills names ${entry}, ${what}, which hive can't read yet`],
  ]),
  [
    "that also excludes a path and a glob from its skills",
    { "base.yaml": `${RIGHT}skills: { include: [code/tidy, tidy, code/tidy], exclude: ["code-*", code/tidy] }\n` },
    ["imports/base.yaml: its skills names code/tidy, a path, which hive can't read yet", "imports/base.yaml: its skills names code-*, a glob, which hive can't read yet"],
  ],
  ["with a skill whose name isn't text beside a path", { "base.yaml": `${RIGHT}skills: { include: [code/tidy, 7] }\n` }, ["imports/base.yaml skills.include.1: must be string"]],
  ["with .. in its owner", { "base.yaml": `source: a/../../../x/parts@${SHA}` }, ['imports/base.yaml: its source names "a/../../../x/parts", which can\'t be a repo of github.com']],
  ["with an owner in an owner", { "base.yaml": `source: { owner: acme/group, repo: parts, ref: ${SHA} }` }, ['imports/base.yaml: its source names "acme/group/parts", which can\'t be a repo of github.com']],
  ["with .. as its repo", { "base.yaml": `source: acme/..@${SHA}` }, ['imports/base.yaml: its source names "acme/..", which can\'t be a repo of github.com']],
  ["with two things wrong", { "base.yaml": "source: gitlab.com:acme/parts@main" }, ["imports/base.yaml: its source is on gitlab.com, and hive can only fetch from github.com", `imports/base.yaml: its source names "main", ${ONLY_A_COMMIT}`]],
];

for (const [what, files, problems] of WRONG) {
  test(`an import file ${what} is a problem`, (t) => {
    assert.deepEqual(readImports(withImports(tempFolder(t), files)).problems, problems);
  });
}

/** Takes from the user what `mode` leaves out for a file or folder, and gives it back, for the test to open again. */
function closed(file: string, mode = 0o000): string {
  chmodSync(file, mode);
  return file;
}

/** Each row is something of a factory's folder that can't be read, how it is made there, which gives what it closed by its mode, and the start of its problem. */
const UNREADABLE: [what: string, make: (folder: string) => string | void, start: string][] = [
  ["a factory's folder that is closed", (folder) => closed(folder), "imports: it can't be read: EACCES"],
  ["a factory's folder that can be listed but not opened", (folder) => closed(withImports(folder, { "base.yaml": RIGHT }), 0o600), "imports: it can't be read: EACCES"],
  ["an imports that is closed", (folder) => closed(path.join(withImports(folder, {}), "imports")), "imports: it can't be read: EACCES"],
  ["an import file that is closed", (folder) => closed(path.join(withImports(folder, { "base.yaml": RIGHT }), "imports/base.yaml")), "imports/base.yaml: it can't be read: EACCES"],
  ["an import file that is a folder", (folder) => mkdirSync(path.join(folder, "imports/base.yaml"), { recursive: true }), "imports/base.yaml: it can't be read: EISDIR"],
  ["an import file that is a link to nothing", (folder) => symlinkSync("nowhere", path.join(withImports(folder, {}), "imports/base.yaml")), "imports/base.yaml: it can't be read: ENOENT"],
  ["an imports that is a file", (folder) => writeFileSync(path.join(folder, "imports"), ""), "imports: it can't be read: ENOTDIR"],
  ["an imports that is a link to nothing", (folder) => symlinkSync("nowhere", path.join(folder, "imports")), "imports: it can't be read: ENOENT"],
];

for (const [what, make, start] of UNREADABLE) {
  test(`${what} is a problem`, (t) => {
    const folder = tempFolder(t);
    const shut = make(folder);
    try {
      const { imports, problems } = readImports(folder);
      assert.deepEqual(imports, []);
      assert.deepEqual(problems.map((problem) => problem.slice(0, start.length)), [start]);
      // As hive factories needs it, to go on with the other factories.
      assert.throws(() => expanded(folder), (error) => error instanceof FactoryError && error.problems.includes(problems[0]!));
    } finally {
      if (typeof shut === "string") chmodSync(shut, 0o700); // So that it can be cleared away.
    }
  });
}

test("each way to write a source gives its import, in the order of the aliases", (t) => {
  const folder = withImports(tempFolder(t), {
    "base-2.yaml": `source: { owner: acme, repo: parts, ref: ${SHA}, codeForge: null }\npath: shared/one\n`,
    "base.yaml": `${RIGHT}blueprints: { include: [default] }\nworkers: { include: [foreman, reviewer, foreman], exclude: [reviewer] }\nsettings: { include: [strict, loose], exclude: [loose] }\nautomations: { include: [nightly, weekly], exclude: [weekly] }\nscorers: { include: [Tone of voice, Tests ran], exclude: [Tests ran] }\nskills: { include: [tidy, look, tidy], exclude: [look] }\n`,
    "with-host.yml": `source: "github.com : acme/parts.x@${SHA}"\n`,
    "notes.md": "Not an import.",
  });
  const from = { host: "github.com", owner: "acme", repo: "parts", commit: SHA, blueprints: [], workers: [], settings: [], automations: [], scorers: [], skills: [] };
  assert.deepEqual(readImports(folder), {
    imports: [
      { alias: "base", file: "imports/base.yaml", ...from, blueprints: ["default"], workers: ["foreman"], settings: ["strict"], automations: ["nightly"], scorers: ["Tone of voice"], skills: ["tidy"] },
      { alias: "base-2", file: "imports/base-2.yaml", ...from, path: "shared/one" },
      { alias: "with-host", file: "imports/with-host.yml", ...from, repo: "parts.x" },
    ],
    problems: [],
  });
});

/** Reads a routine as Herdr's view Routines does, with no fetch. */
const readUnfetched = (folder: string) => readOwnRoutine(folder, { fetch: false });
const NOT_FETCHED = `imports/base.yaml: ${SHA} of acme/parts isn't fetched yet`;
const NO_COMMIT = `imports/base.yaml: its source names no commit, ${ONLY_A_COMMIT}`;

/** Each row is a reader, what it reads a copy of, that copy's import file and what else is wrong with its spec, and the problems. */
const REFUSED: [what: string, read: (folder: string) => unknown, from: "factory" | "routine", text: string, spec: string, problems: string[]][] = [
  ["a factory with a wrong import", expanded, "factory", "source: acme/parts", "", [NO_COMMIT]],
  ["a factory with a wrong import and hooks", expanded, "factory", "source: acme/parts", "hooks: []\n", ["factory.yaml: it has hooks, which hive can't run yet", NO_COMMIT]],
  ["a routine with an import that isn't fetched, read without a fetch,", readUnfetched, "routine", RIGHT, "", [NOT_FETCHED]],
  ["a routine with an import by a bundle that isn't fetched, read without a fetch,", readUnfetched, "routine", `${RIGHT}bundles: [default]\n`, "", [NOT_FETCHED]],
  ["a routine with a wrong import", readUnfetched, "routine", "source: acme/parts", "", [NO_COMMIT]],
  ...["automations", "scorers"].map((kind): (typeof REFUSED)[number] => [`a routine with an import that selects ${kind}`, readUnfetched, "routine", `${RIGHT}${kind}: { include: [one] }\n`, "", [`imports/base.yaml: it selects ${kind}, which hive can't read yet`]]),
  ["a routine with an import that selects skills, one of them by a path,", readUnfetched, "routine", `${RIGHT}skills: { include: [tidy, code/look] }\n`, "", ["imports/base.yaml: it selects skills, and hive gives no agent a skill yet in a routine"]],
  ["a routine with such an import and a key that the spec doesn't have", readUnfetched, "routine", RIGHT, "more: true\n", ["factory.yaml: must NOT have additional properties: more", NOT_FETCHED]],
];

for (const [what, read, from, text, spec, problems] of REFUSED) {
  test(`${what} is refused`, (t) => {
    let folder = from === "factory" ? copyOfFactory(t) : tempFolder(t);
    if (from === "routine") {
      folder = path.join(folder, "lessons");
      cpSync(path.join(import.meta.dirname, "../../routines/lessons"), folder, { recursive: true });
    }
    read(folder); // Without the import, it can be used.
    const file = path.join(folder, "factory.yaml");
    writeFileSync(file, `${readFileSync(file, "utf8").trimEnd()}\n${spec}`);
    withImports(folder, { "base.yaml": text });
    assert.throws(() => read(folder), (error) => {
      assert.ok(error instanceof FactoryError, String(error));
      assert.deepEqual(error.problems, problems);
      return true;
    });
  });
}

/** Has the step of the routine in `folder` end as in `rest`. */
const ending = (rest: string) => (folder: string) => swap(folder, "factory.yaml", "to: end", rest);

/** Puts `key` at the top of the factory.yaml of the routine in `folder`. */
const topped = (key: string) => (folder: string) => swap(folder, "factory.yaml", "repositories: []", `repositories: []\n${key}`);

/** Gives the worker called `name` of the factory or routine in `folder` the skill tidy, with the lines `more` in its frontmatter. */
const skilled = (name: string, ...more: string[]) => (folder: string) => {
  const at = path.join(folder, "workers", name, "skills/tidy");
  mkdirSync(at, { recursive: true });
  writeFileSync(path.join(at, "SKILL.md"), ["---", "name: tidy", "description: Tidies.", ...more, "---", "Tidy it.", ""].join("\n"));
};

/** Each row is what is wrong with a routine that extends an import, what makes it so in the import or in the routine's own folder, and the problem. */
const FROM_IMPORT: [what: string, change: { shared?: (routine: string) => void; own?: (folder: string) => void }, problem: string][] = [
  ["two steps from its import", { shared: ending("to: tell\n    tell: { worker: finder, prompt: Tell., to: end }") }, "factory.yaml: it has 2 steps, and hive runs only one in a routine"],
  ["a gate from its import", { shared: ending("to: end\n      gates: { ok: { prompt: OK?, outputs: A yes. } }") }, "factory.yaml find: it has a gate, and no one is asked anything in a routine"],
  ["x-web from its import", { shared: ending("to: end\n      x-web: true") }, "factory.yaml find: it has x-web, and a routine's agent can't use the web"],
  ["x-may from its import", { shared: ending("to: end\n      x-may: read") }, "factory.yaml find: it has x-may, and what a routine's agent may do is fixed"],
  ["x-mcp from its import", { shared: ending("to: end\n      x-mcp: [docs]") }, "factory.yaml find: it has x-mcp, which does nothing in a routine"],
  ["x-services from its import", { shared: ending("to: end\n      x-services: none") }, "factory.yaml find: it has x-services, which does nothing in a routine"],
  [
    "x-label on an edge of the start from its import",
    { shared: (routine) => swap(routine, "factory.yaml", "to: find", "to: [{ stage: find, when: Labelled., x-label: Flow/find }, { stage: find, when: Any other. }]") },
    "factory.yaml start: its edge to find has x-label, which does nothing in a routine",
  ],
  ["a blueprint that its import doesn't select", { own: (folder) => swap(folder, "factory.yaml", "base/dead-code", "base/other") }, "factory.yaml blueprint: it extends base/other, and imports/base.yaml doesn't select the blueprint other"],
  ["a worker that extends one that its import doesn't select", { own: (folder) => writeWorker(folder, "mine", "extends: base/other", "") }, "workers/mine: it extends base/other, and imports/base.yaml doesn't select the worker other"],
  ["an x-pulls of its own that hive can't take", { own: topped("x-pulls: 0") }, "factory.yaml: its x-pulls must be a whole number from 1 to 1000"],
  ["an x-pulls of its own with no value, over a good one from its import", { shared: topped("x-pulls: 3"), own: topped("x-pulls:") }, "factory.yaml: its x-pulls must be a whole number from 1 to 1000"],
  ["an x-pulls from its import that hive can't take", { shared: topped("x-pulls: 1001") }, "factory.yaml: its x-pulls must be a whole number from 1 to 1000"],
  ["an x-uses from its import that hive can't take", { shared: topped("x-uses: 366") }, "factory.yaml: its x-uses must be a whole number from 1 to 365"],
  ["a skill with hooks of the worker from its import", { shared: skilled("finder", "hooks: {}") }, "imports/base.yaml: workers/finder/skills/tidy/SKILL.md: it has hooks, which would run commands outside the sandbox"],
  ["x-test-runs from its import", { shared: topped("x-test-runs: 2") }, "factory.yaml: x-test-runs is gone, and the prompt of its step says how many runs of the tests to make"],
];

for (const [what, { shared, own }, problem] of FROM_IMPORT) {
  test(`a routine that extends an import, with ${what}, is refused under its own folder`, (t) => {
    const { folder } = sharedRoutine(t, shared);
    own?.(folder);
    assert.throws(() => readOwnRoutine(folder), (error) => {
      assert.ok(error instanceof FactoryError, String(error));
      assert.equal(error.message, `${folder} can't be used:\n- ${problem}`);
      return true;
    });
  });
}

test("a routine with a good x-pulls and x-uses of its own can be used, though those of its import are out of range", (t) => {
  const { folder } = sharedRoutine(t, topped("x-pulls: 1001\nx-uses: 366"));
  topped("x-pulls: 5\nx-uses: 7")(folder);
  const { pulls, uses } = readOwnRoutine(folder);
  assert.deepEqual([pulls, uses], [5, 7]);
});

test("a routine can be used whose worker from its import has a skill with nothing wrong in it", (t) => {
  const { folder } = sharedRoutine(t, skilled("finder"));
  assert.equal(readOwnRoutine(folder).step.name, "find");
});

test("a factory is told nothing of a runner in its import's folder that breaks its schema", (t) => {
  const { sha } = sharedDefault(t, (factory) => {
    mkdirSync(path.join(factory, "runners"));
    writeFileSync(path.join(factory, "runners/big.yaml"), "cpu: 4\n");
  });
  const { agents } = readFactory(expanded(strict(path.join(tempFolder(t), "strict"), sha)));
  assert.deepEqual(Object.keys(agents).sort(), ["foreman", "reviewer"]);
});

/** An import file that selects from the factory in factories/default of acme/parts at `sha` by `selects`. */
const bundling = (sha: string, selects = "bundles: [default]", at = "factories/default") => `source: acme/parts@${sha}\npath: ${at}\n${selects}\n`;
const DEFAULT_BUNDLE = "{ default: { blueprints: [default], workers: [foreman, reviewer] } }";

test("a factory that imports by a bundle reads as the one that lists the bundle's parts, and once expanded needs neither the repo nor what was fetched", (t) => {
  const { repo, sha, sources } = sharedDefault(t, (factory) => { withManifest(factory, DEFAULT_BUNDLE); skilled("reviewer")(factory); });
  const listing = expanded(strict(path.join(tempFolder(t), "strict"), sha));
  const folder = withImports(strict(path.join(tempFolder(t), "strict"), sha), { "base.yaml": bundling(sha) });
  const plain = expanded(folder);
  assert.equal(plain, listing);
  assert.deepEqual(Object.keys(readFactory(plain).agents).sort(), ["foreman", "reviewer"]);
  assert.equal(readFileSync(path.join(plain, "workers/reviewer/skills/tidy/SKILL.md"), "utf8"), "---\nname: tidy\ndescription: Tidies.\n---\nTidy it.\n");
  for (const gone of [repo, sources]) rmSync(gone, { recursive: true });
  assert.equal(expanded(folder, { fetch: false }), plain);
});

test("a routine that imports by a bundle reads as the one that lists its blueprint and worker", (t) => {
  const { folder, sha } = sharedRoutine(t, (routine) => withManifest(routine, "{ all: { blueprints: [dead-code], workers: [finder] } }"));
  const listing = readOwnRoutine(folder);
  withImports(folder, { "base.yaml": bundling(sha, "bundles: [all]", "routines/dead-code") });
  assert.deepEqual(readOwnRoutine(folder), listing);
});

const TWO_BUNDLES = "{ default: { blueprints: [default], workers: [foreman, reviewer] }, more: { workers: [reviewer, auditor] }, models: { settings: [strict, loose] }, skilled: { workers: [auditor], skills: [tidy, look] } }";

/** Each row is what an import file selects by from TWO_BUNDLES, and the blueprints, workers, settings and skills that this comes to. */
const COMBINED: [what: string, selects: string, comes: [blueprints: string[], workers: string[], settings: string[], skills: string[]]][] = [
  ["a bundle alone", "bundles: [default]", [["default"], ["foreman", "reviewer"], [], []]],
  ["a bundle and an include", "bundles: [default]\nworkers: { include: [auditor, foreman] }", [["default"], ["foreman", "reviewer", "auditor"], [], []]],
  ["a bundle and an exclude", "bundles: [default]\nworkers: { include: [auditor, tester], exclude: [reviewer, tester] }", [["default"], ["foreman", "auditor"], [], []]],
  ["two bundles that share a name", "bundles: [more, default]", [["default"], ["reviewer", "auditor", "foreman"], [], []]],
  ["a bundle of settings", "bundles: [models]\nsettings: { include: [docs], exclude: [loose] }", [[], [], ["strict", "docs"], []]],
  ["a bundle with skills", "bundles: [skilled]", [[], ["auditor"], [], ["tidy", "look"]]],
  ["a bundle with skills and an include", "bundles: [skilled]\nskills: { include: [ask, tidy] }", [[], ["auditor"], [], ["tidy", "look", "ask"]]],
  ["a bundle with skills and an exclude", "bundles: [skilled]\nskills: { include: [ask, plan], exclude: [look, plan] }", [[], ["auditor"], [], ["tidy", "ask"]]],
];
for (const [what, selects, comes] of COMBINED) {
  test(`an import that selects by ${what} selects all that these name, less what is excluded`, (t) => {
    const { sha } = sharedDefault(t, (factory) => withManifest(factory, TWO_BUNDLES));
    const { imports, problems } = withBundles(readImports(withImports(tempFolder(t), { "base.yaml": bundling(sha, selects) })));
    assert.deepEqual(problems, []);
    assert.deepEqual(imports.map(({ blueprints, workers, settings, skills }) => [blueprints, workers, settings, skills]), [comes]);
  });
}

const MANIFEST = "warp-factory-component-exports.yaml";
const manifestText = (text: string) => (factory: string) => writeFileSync(path.join(factory, MANIFEST), text);
const manifestOf = (bundles: string) => (factory: string) => withManifest(factory, bundles);

/** Each row is what is wrong with an import that has bundles, what makes it so in the shared factory, the problems after `imports/base.yaml: `, by the commit, and what the import selects by where that isn't only the bundle default. */
const BUNDLES_WRONG: [what: string, shared: (factory: string) => void, problems: (repo: string) => string[], selects?: string][] = [
  ["has no manifest in its folder", (factory) => withManifest(path.dirname(factory), DEFAULT_BUNDLE), (repo) => [`${repo} has no ${MANIFEST}, and it selects the bundle default`]],
  ["has no manifest and selects two bundles", () => {}, (repo) => [`${repo} has no ${MANIFEST}, and it selects the bundles default and strict`], "bundles: [default, strict]"],
  ["has the manifest under a name in other capitals", (factory) => writeFileSync(path.join(factory, MANIFEST.toUpperCase()), ""), (repo) => [`${repo} has no ${MANIFEST}, and it selects the bundle default`]],
  ["selects a bundle that isn't there", manifestOf("{ other: {} }"), (repo) => [`the manifest of ${repo} has no bundle default`]],
  ["selects a bundle that only JavaScript would find", manifestOf(DEFAULT_BUNDLE), (repo) => [`the manifest of ${repo} has no bundle toString`], "bundles: [toString]"],
  ["selects a bundle of a manifest with none", manifestText('schemaVersion: "0.2.0"\n'), (repo) => [`the manifest of ${repo} has no bundle default`]],
  ["has a manifest that fails its schema", manifestOf("{ default: all }"), (repo) => [`the manifest of ${repo}: ${MANIFEST} bundles.default: must be object`]],
  ["has a manifest that isn't YAML", manifestText("bundles: 'all"), (repo) => [`the manifest of ${repo}: ${MANIFEST}: Missing closing 'quote at line 1, column 14:`]],
  ["has a manifest that is a link", (factory) => symlinkSync("factory.yaml", path.join(factory, MANIFEST)), () => [`${MANIFEST} in factories/default is a link, and hive takes only files`]],
  ["has a manifest that is a folder", (factory) => { mkdirSync(path.join(factory, MANIFEST)); writeFileSync(path.join(factory, MANIFEST, "notes.md"), ""); }, (repo) => [`the manifest of ${repo}: ${MANIFEST}: it can't be read: EISDIR: illegal operation on a directory, read`]],
  ...["runners", "automations", "scorers", "routers"].map((kind): [string, (factory: string) => void, () => string[]] => [`selects a bundle with ${kind}`, manifestOf(`{ default: { blueprints: [default], ${kind}: [one] } }`), () => [`its bundle default has ${kind}, which hive can't read yet`]]),
  ["selects a bundle with two such kinds", manifestOf("{ default: { routers: [one], runners: [big] } }"), () => ["runners", "routers"].map((kind) => `its bundle default has ${kind}, which hive can't read yet`)],
  [
    "selects a bundle with a skill by a path and one by a glob",
    manifestOf('{ default: { blueprints: [default], skills: [code/tidy, tidy, "code-*"] }, other: { skills: [web/look] } }'),
    () => ["code/tidy, a path", "code-*, a glob"].map((entry) => `its bundle default names the skill ${entry}, which hive can't read yet`),
  ],
  ["selects a bundle with a skill that isn't there", manifestOf("{ default: { blueprints: [default], workers: [foreman, reviewer], skills: [tidy] } }"), () => ["it selects the skill tidy, and factories/default has no folder of that name with a SKILL.md in its skills/"]],
  ["selects a bundle with a blueprint that isn't there", manifestOf("{ default: { blueprints: [default, strict], workers: [foreman, reviewer] } }"), () => ["it selects the blueprint strict, and factories/default gives only default"]],
  ["selects a bundle with a worker that isn't there", manifestOf("{ default: { blueprints: [default], workers: [foreman, reviewer, auditor] } }"), () => ["it selects the worker auditor, and factories/default has no workers/auditor/worker.md"]],
  ["selects a bundle with a settings block that isn't there", manifestOf("{ default: { blueprints: [default], workers: [foreman, reviewer], settings: [strict] } }"), (repo) => [`${repo} has no settings/strict.yaml`]],
  [
    "selects a bundle whose names have line breaks and a tab, which could pass for lines of hive's own,",
    manifestOf('{ default: { blueprints: [default, "a\\n- b"], workers: [foreman, reviewer, "c\\r\\nd"], settings: ["e\\tf"] } }'),
    (repo) => [`${repo} has no settings/e␉f.yaml`, "it selects the blueprint a␊- b, and factories/default gives only default", "it selects the worker c\r␊d, and factories/default has no workers/c\r␊d/worker.md"],
  ],
];
for (const [what, shared, problems, selects] of BUNDLES_WRONG) {
  test(`an import that ${what} is refused`, (t) => {
    const { sha } = sharedDefault(t, shared);
    const folder = withImports(strict(path.join(tempFolder(t), "strict"), sha), { "base.yaml": bundling(sha, selects) });
    assert.throws(() => expanded(folder), (error) => {
      assert.ok(error instanceof FactoryError, String(error));
      assert.deepEqual(error.problems, problems(`acme/parts at ${sha}`).map((problem) => `imports/base.yaml: ${problem}`));
      return true;
    });
  });
}

/** Each row is why a factory can't have the skill tidy that its import selects, by what the import does so, what makes it so in the shared factory and in the factory itself, given the commit, and the problem. `has` is whether it has another tidy, with a license, once the import excludes that one. */
const SETTLED: [why: string, by: "bundles" | "skills", shared: (factory: string) => void, own: (folder: string, sha: string) => void, problem: string, has: boolean][] = [
  ["its import doesn't have", "skills", () => {}, () => {}, "imports/base.yaml: it selects the skill tidy, and factories/default has no folder of that name with a SKILL.md in its skills/", false],
  ["it has one of itself", "skills", withSkills("skills/tidy"), skillsWith(["skills/code/tidy"], "license: MIT"), "skills/code/tidy: imports/base.yaml selects a skill of that name too", true],
  [
    "a bundle brings and it has one of itself", "bundles",
    (factory) => { withSkills("skills/tidy")(factory); withManifest(factory, "{ all: { skills: [tidy] } }"); },
    skillsWith(["skills/code/tidy"], "license: MIT"), "skills/code/tidy: imports/base.yaml selects a skill of that name too", true,
  ],
  [
    "another import selects too", "skills",
    (factory) => { const other = path.join(factory, "../other"); cpSync(factory, other, { recursive: true }); skillsWith(["skills/tidy"], "license: MIT")(other); withSkills("skills/tidy")(factory); },
    (folder, sha) => { withImports(folder, { "other.yaml": bundling(sha, "skills: { include: [tidy] }", "factories/other") }); }, "imports/other.yaml: it selects the skill tidy, which imports/base.yaml selects too", true,
  ],
];
for (const [why, by, shared, own, problem, has] of SETTLED) {
  test(`a factory whose import selects a skill that ${why} is refused, and can be used once the import excludes it`, (t) => {
    const { sha } = sharedDefault(t, shared);
    const folder = strict(path.join(tempFolder(t), "strict"), sha);
    own(folder, sha);
    const selecting = (selects: string) => withImports(folder, { "base.yaml": bundling(sha, `blueprints: { include: [default] }\nworkers: { include: [foreman, reviewer] }\n${by === "bundles" ? "bundles: [all]\n" : ""}${selects}`) });
    selecting(by === "bundles" ? "" : "skills: { include: [tidy] }");
    assert.throws(() => expanded(folder), (error) => {
      assert.ok(error instanceof FactoryError, String(error));
      assert.deepEqual(error.problems, [problem]);
      return true;
    });
    selecting("skills: { include: [tidy], exclude: [tidy] }");
    const plain = expanded(folder);
    assert.deepEqual(skillsOf(plain, "foreman"), { skills: has ? [{ name: "tidy", at: "skills/tidy" }] : [], problems: [] });
    if (has) assert.match(readFileSync(path.join(plain, "skills/tidy/SKILL.md"), "utf8"), /^license: MIT$/m, "the other one");
  });
}

/** Each row is an import of a factory whose manifest has what hive can't read or take where the import doesn't lead. */
const LET_BE: [what: string, shared: (factory: string) => void, selects: string][] = [
  ["a bundle of runners in a manifest that the import doesn't use", manifestOf("{ big: { runners: [big] } }"), "blueprints: { include: [default] }\nworkers: { include: [foreman, reviewer] }"],
  ["a manifest that fails its schema and that the import doesn't use", manifestOf("all"), "blueprints: { include: [default] }\nworkers: { include: [foreman, reviewer] }"],
  ["a bundle of runners beside the one that the import selects", manifestOf(DEFAULT_BUNDLE.replace(/ }$/, ", big: { runners: [big] } }")), "bundles: [default]"],
  ["an empty list of runners in the bundle that the import selects", manifestOf(DEFAULT_BUNDLE.replace("] } }", "], runners: [] } }")), "bundles: [default]"],
];
for (const [what, shared, selects] of LET_BE) {
  test(`${what} keeps no factory from being read`, (t) => {
    const { sha } = sharedDefault(t, shared);
    const folder = withImports(strict(path.join(tempFolder(t), "strict"), sha), { "base.yaml": bundling(sha, selects) });
    assert.deepEqual(Object.keys(readFactory(expanded(folder)).agents).sort(), ["foreman", "reviewer"]);
  });
}

/** The repo of sharedRepo, with a few files. `old` is a commit of it that is the tip of no branch, and `tip` is the one after it. */
function fakeGithub(t: TestContext) {
  const shared = sharedRepo(t);
  const old = shared.commit((work) => {
    writeFileSync(path.join(work, "README.md"), "Old.");
    mkdirSync(path.join(work, "shared"));
    writeFileSync(path.join(work, "shared/one.md"), "One.");
    symlinkSync("shared", path.join(work, "link"));
  });
  const tip = shared.commit((work) => {
    writeFileSync(path.join(work, "README.md"), "Tip.");
    writeFileSync(path.join(work, "new.md"), "New.");
  });
  return { ...shared, old, tip };
}

const importOf = (commit: string, folder?: string): Import => ({ alias: "base", file: "imports/base.yaml", host: "github.com", owner: "acme", repo: "parts", commit, blueprints: [], workers: [], settings: [], automations: [], scorers: [], skills: [], ...(folder === undefined ? {} : { path: folder }) });

test("a fetch keeps the files of its commit, which no branch ends at, and the next one needs no repo", (t) => {
  const { repo, old, fetched, kept } = fakeGithub(t);
  const folder = path.join(fetched, old);
  assert.deepEqual(fetchImport(importOf(old)), { folder });
  assert.deepEqual(readdirSync(folder).sort(), ["README.md", "link", "shared"], "with no .git, and no file of the tip");
  assert.equal(readFileSync(path.join(folder, "README.md"), "utf8"), "Old.");
  assert.equal(readFileSync(path.join(folder, "shared/one.md"), "utf8"), "One.");
  assert.deepEqual(kept(), [old], "the folder that it was fetched into is gone");
  rmSync(repo, { recursive: true });
  assert.deepEqual(fetchImport(importOf(old)), { folder });
});

test("what an older hive fetched, which git's settings may have changed, isn't used, and is let be", (t) => {
  const { old, sources } = fakeGithub(t);
  const older = path.join(sources, "github.com/acme/parts", old);
  mkdirSync(older, { recursive: true });
  writeFileSync(path.join(older, "README.md"), "Old.\r\n");
  const fetched = fetchImport(importOf(old));
  assert.ok("folder" in fetched);
  assert.equal(readFileSync(path.join(fetched.folder, "README.md"), "utf8"), "Old.");
  assert.equal(readFileSync(path.join(older, "README.md"), "utf8"), "Old.\r\n");
});

test("a fetch that git fails is a problem, and leaves no folder", (t) => {
  const { kept } = fakeGithub(t);
  const result = fetchImport(importOf(SHA));
  assert.ok("problem" in result);
  const start = `imports/base.yaml: git couldn't fetch ${SHA} of acme/parts: `;
  assert.equal(result.problem.slice(0, start.length), start);
  assert.match(result.problem.slice(start.length), /^\S.*$/, "one line of git's");
  assert.deepEqual(kept(), []);
});

/** Has git run a script of `lines` in place of asking github.com for a repo, with each of `config` as a setting of the user's. */
function answering(t: TestContext, lines: string[], config: Record<string, string> = {}): void {
  const script = path.join(tempFolder(t), "answer.sh");
  writeFileSync(script, ["#!/bin/sh", ...lines, ""].join("\n"));
  chmodSync(script, 0o755);
  settings(t, { [`url.ext::${script} .insteadOf`]: "https://github.com/", "protocol.ext.allow": "always", ...config });
}

/** Has each of `config` be a setting of the user's git, and no other that a test has set. */
function settings(t: TestContext, config: Record<string, string>): void {
  setEnv(t, "GIT_CONFIG_COUNT", String(Object.keys(config).length));
  Object.entries(config).forEach(([key, value], index) => {
    setEnv(t, `GIT_CONFIG_KEY_${index}`, key);
    setEnv(t, `GIT_CONFIG_VALUE_${index}`, value);
  });
}

/** Each row is how many times GitHub gives no answer before it does, and what the fetch gives then, or null when that is the commit's folder. */
const STALLS: [times: number, problem: string | null][] = [
  [1, null],
  [3, "it gave no answer in 1 second, the last of 3 tries"],
];
for (const [times, problem] of STALLS) {
  test(`a fetch that GitHub gives no answer to ${times} time${times === 1 ? "" : "s"} ${problem === null ? "is tried again" : "is a problem"}`, (t) => {
    const { repo, tip, fetched, kept } = fakeGithub(t);
    waitLess(t);
    const calls = path.join(tempFolder(t), "calls");
    // As fickleOrigin has it, a hang doesn't hold the test's own stderr open.
    answering(t, [`echo >> '${calls}'`, `[ $(wc -l < '${calls}') -gt ${times} ] || exec sleep 3 2>/dev/null`, `exec git upload-pack '${repo}'`]);
    const start = Date.now();
    assert.deepEqual(fetchImport(importOf(tip)), problem === null ? { folder: path.join(fetched, tip) } : { problem: `imports/base.yaml: git couldn't fetch ${tip} of acme/parts: ${problem}` });
    assert.ok(Date.now() - start < times * 3000, "no try is waited for to its end");
    assert.equal(readFileSync(calls, "utf8").length, Math.min(times + 1, 3));
    assert.deepEqual(kept(), problem === null ? [tip] : []);
  });
}

/** Each row is a way that the user has git ask for a sign-in, which it takes before it asks in the terminal, given the program that asks. */
const ASKS: [what: string, env: (asker: string) => Record<string, string>, config: (asker: string) => Record<string, string>][] = [
  ["GIT_ASKPASS", (asker) => ({ GIT_ASKPASS: asker }), () => ({})],
  ["SSH_ASKPASS", (asker) => ({ SSH_ASKPASS: asker }), () => ({})],
  ["core.askPass", () => ({}), (asker) => ({ "core.askPass": asker })],
];
for (const [what, env, config] of ASKS) {
  test(`a fetch asks for no sign-in, not with ${what} set and not in the terminal`, (t) => {
    fakeGithub(t);
    const folder = tempFolder(t);
    const [asker, asked, said, told] = ["asker.sh", "asked", "said", "told"].map((name) => path.join(folder, name)) as [string, string, string, string];
    writeFileSync(asker, `#!/bin/sh\ntouch '${asked}'\necho someone\n`);
    chmodSync(asker, 0o755);
    for (const name of ["GIT_ASKPASS", "SSH_ASKPASS"]) setEnv(t, name, env(asker)[name]);
    // What git does itself when a repo needs a sign-in, but for a host that no one has one for.
    answering(t, [`echo "GCM_INTERACTIVE=$GCM_INTERACTIVE" >'${told}'`, `printf 'protocol=https\\nhost=example.test\\n\\n' | git credential fill >/dev/null 2>'${said}'`, "exit 1"], { "credential.helper": "", ...config(asker) });
    assert.ok("problem" in fetchImport(importOf(SHA)));
    assert.equal(existsSync(asked), false);
    assert.match(readFileSync(said, "utf8"), /terminal prompts disabled/);
    assert.equal(readFileSync(told, "utf8"), "GCM_INTERACTIVE=never\n", "the credential helper that goes by it opens no window either");
  });
}

/** Each row is a way that a checkout changes the bytes of a file: what the repo's .gitattributes says of the file, the user's settings, and the file as the commit has it, with how it is in the worktree that it is committed from when that differs. */
const CHANGED: [what: string, attributes: string, config: Record<string, string>, text: string, work?: Buffer][] = [
  ["a filter of the user's, such as git-lfs, which can ask another host", "filter=mine", { "filter.mine.smudge": "echo Filtered", "filter.mine.required": "true" }, "As it is.\n"], // Not filter=lfs: a git-lfs that is installed, as in CI, would then act on the commit that the test makes.
  ["core.autocrlf", "", { "core.autocrlf": "true" }, "As it is.\n"],
  ["eol", "text eol=crlf", {}, "As it is.\n"],
  ["the old crlf", "crlf", { "core.eol": "crlf" }, "As it is.\n"],
  ["ident", "ident", {}, "$Id$\n"],
  ["working-tree-encoding", "text working-tree-encoding=UTF-16LE", {}, "As it is.\n", Buffer.from("As it is.\n", "utf16le")],
];
for (const [what, attributes, config, text, work] of CHANGED) {
  test(`a fetch gives a file as the commit has it, whatever ${what} would make of it`, (t) => {
    const { repo, commit, fetched } = sharedRepo(t);
    const sha = commit((folder) => {
      writeFileSync(path.join(folder, ".gitattributes"), `one.md ${attributes}\n`);
      writeFileSync(path.join(folder, "one.md"), work ?? text);
    });
    settings(t, { [`url.${path.dirname(path.dirname(repo))}/.insteadOf`]: "https://github.com/", ...config });
    assert.deepEqual(fetchImport(importOf(sha)), { folder: path.join(fetched, sha) });
    assert.equal(readFileSync(path.join(fetched, sha, "one.md"), "utf8"), text);
  });
}

for (const [what, where] of [["~/.hive/sources", () => ""], ["the repo's folder", () => "exact/github.com/acme/parts"], ["the commit's folder", (commit: string) => `exact/github.com/acme/parts/${commit}`]] as const) {
  test(`a file in the place of ${what} is a problem of its own, not one of git's`, (t) => {
    const { old } = fakeGithub(t);
    const inTheWay = path.join(process.env.HOME!, ".hive/sources", where(old));
    mkdirSync(path.dirname(inTheWay), { recursive: true });
    writeFileSync(inTheWay, "Mine.");
    const result = fetchImport(importOf(old));
    assert.ok("problem" in result);
    assert.match(result.problem, /^imports\/base\.yaml: hive can't keep acme\/parts in ~\/\.hive\/sources: E[A-Z]+: /);
    assert.equal(readFileSync(inTheWay, "utf8"), "Mine.");
    if (where(old).endsWith(old)) assert.deepEqual(readdirSync(path.dirname(inTheWay)), [old], "the folder that it was fetched into is gone");
  });
}

for (const [what, folder] of [["isn't there", "none"], ["is a file", "shared/one.md"], ["is a link", "link"], ["goes through a file", "README.md/one"]] as const) {
  test(`an import whose path ${what} is a problem, also once its commit is fetched`, (t) => {
    const { old } = fakeGithub(t);
    const problem = `imports/base.yaml: acme/parts at ${old} has no folder ${folder}`;
    for (let times = 1; times <= 2; times++) assert.deepEqual(fetchImport(importOf(old, folder)), { problem });
  });
}

test("hive imports fetches each import and prints where it is, in the order of the aliases", (t) => {
  const { old, tip, fetched, kept } = fakeGithub(t);
  const folder = withImports(tempFolder(t), { "base-2.yaml": `source: acme/parts@${tip}\npath: shared\nsettings: { include: [strict, loose, docs], exclude: [loose] }\n`, "base.yml": `source: acme/parts@${old}\n` });
  const { status, stdout, stderr } = hive(folder, "imports", folder);
  assert.equal(stderr, "");
  assert.equal(stdout, `imports/base.yml: acme/parts at ${old}, in ${fetched}/${old}\nimports/base-2.yaml: acme/parts at ${tip}, its folder shared, with the settings strict and docs, in ${fetched}/${tip}\n`);
  assert.equal(status, 0);
  assert.deepEqual(kept(), [old, tip].sort());
});

test("hive imports follows what an imported factory imports, at any depth, each right after the import whose factory names it", (t) => {
  const { commit, old, tip, fetched, kept } = fakeGithub(t);
  // None of these folders has a factory.yaml, which the command doesn't read.
  const strict = commit((work) => withImports(path.join(work, "strict"), { "more.yaml": `source: acme/parts@${old}\npath: shared/\n` }));
  const team = commit((work) => withImports(work, { "aside.yaml": `source: acme/parts@${tip}\n`, "a-strict.yml": `source: acme/parts@${strict}\npath: strict\n` }));
  const folder = withImports(tempFolder(t), { "base.yaml": `source: acme/parts@${team}\n`, "other.yaml": `source: acme/parts@${tip}\npath: shared\n` });
  const { status, stdout, stderr } = hive(folder, "imports", folder);
  assert.equal(stderr, "");
  assert.deepEqual(stdout.split("\n"), [
    `imports/base.yaml: acme/parts at ${team}, in ${fetched}/${team}`,
    `imports/base.yaml: acme/parts at ${team}: imports/a-strict.yml: acme/parts at ${strict}, its folder strict, in ${fetched}/${strict}`,
    `imports/base.yaml: acme/parts at ${team}: imports/a-strict.yml: acme/parts at ${strict}: imports/more.yaml: acme/parts at ${old}, its folder shared/, in ${fetched}/${old}`,
    `imports/base.yaml: acme/parts at ${team}: imports/aside.yaml: acme/parts at ${tip}, in ${fetched}/${tip}`,
    `imports/other.yaml: acme/parts at ${tip}, its folder shared, in ${fetched}/${tip}`,
    "",
  ]);
  assert.equal(status, 0);
  assert.deepEqual(kept(), [old, tip, strict, team].sort());
});

/** Each row is what an import file selects, what its line then says of the bundles and the settings, and whether hive imports follows the import files in its folder, which is `at`, or team, and whose manifest has `bundles`. With `linked`, one of these files is a link. */
const SELECTING: [what: string, selects: string, said: string, follows: boolean, folder?: { at?: string; linked?: boolean; bundles?: string }][] = [
  ["only settings", "settings: { include: [strict] }\n", ", with the settings strict", false],
  ["settings and a worker", "settings: { include: [strict] }\nworkers: { include: [reviewer] }\n", ", with the settings strict", true],
  ["settings and a blueprint", "settings: { include: [strict] }\nblueprints: { include: [team] }\n", ", with the settings strict", true],
  ["settings and a skill", "settings: { include: [strict] }\nskills: { include: [tidy] }\n", ", with the settings strict", true],
  ["only settings that it takes out again", "settings: { include: [strict], exclude: [strict] }\n", "", true],
  ["only settings, one of these files a link", "settings: { include: [strict] }\n", ", with the settings strict", false, { linked: true }],
  ["only settings, with line breaks and a tab in a name", 'settings: { include: ["strict\\nhive\\r\\nsays\\tso", docs] }\n', ", with the settings strict␊hive␍␊says␉so and docs", false],
  ["a worker, with a line break in its path", "workers: { include: [reviewer] }\n", "", true, { at: "team\nhive says so" }],
  ["a bundle of a blueprint and workers", "bundles: [default]\n", ", with the bundle default, which brings the blueprint default and the workers foreman and reviewer", true, { bundles: DEFAULT_BUNDLE }],
  [
    "a bundle of a blueprint, workers and a skill",
    "bundles: [default]\n",
    ", with the bundle default, which brings the blueprint default, the workers foreman and reviewer and the skill tidy",
    true,
    { bundles: DEFAULT_BUNDLE.replace("] } }", "], skills: [tidy] } }") },
  ],
  ["a bundle of only settings", "bundles: [models]\n", ", with the bundle models, with the settings strict and loose", false, { bundles: TWO_BUNDLES }],
  [
    "two bundles and a worker of its own, less one of the bundles' workers",
    "bundles: [more, models]\nworkers: { include: [tester], exclude: [auditor] }\n",
    ", with the bundles more and models, which bring the worker reviewer, with the settings strict and loose",
    true,
    { bundles: TWO_BUNDLES },
  ],
  ["a bundle of a worker with a line break in its name", "bundles: [default]\n", ", with the bundle default, which brings the worker foreman␊hive says so", true, { bundles: '{ default: { workers: ["foreman\\nhive says so"] } }' }],
];
for (const [what, selects, said, follows, { at = "team", linked = false, bundles } = {}] of SELECTING) {
  test(`hive imports ${follows ? "follows" : "doesn't follow"} the import files in the folder of an import that selects ${what}`, (t) => {
    const { commit, old, fetched, kept } = fakeGithub(t);
    const team = commit((work) => {
      withImports(path.join(work, at), { "more.yaml": `source: acme/parts@${old}\n` });
      if (bundles !== undefined) withManifest(path.join(work, at), bundles);
      if (linked) symlinkSync("more.yaml", path.join(work, at, "imports/linked.yaml"));
    });
    const folder = withImports(tempFolder(t), { "base.yaml": `source: acme/parts@${team}\npath: ${JSON.stringify(at)}\n${selects}` });
    const { status, stdout, stderr } = hive(folder, "imports", folder);
    const outer = `imports/base.yaml: acme/parts at ${team}, its folder ${at.replace("\n", "␊")}${said}, in ${fetched}/${team}\n`;
    const inner = `imports/base.yaml: acme/parts at ${team}: imports/more.yaml: acme/parts at ${old}, in ${fetched}/${old}\n`;
    assert.deepEqual([status, stdout, stderr], [0, follows ? outer + inner : outer, ""]);
    assert.deepEqual(kept(), (follows ? [old, team] : [team]).sort());
  });
}

/** Each row is what is a link in the user's own factory, by its path from there. It leads to the same path in another folder. */
const OWN_LINKS: [what: string, link: string][] = [
  ["an import file", "imports/base.yaml"],
  ["an imports", "imports"],
];
for (const [what, link] of OWN_LINKS) {
  test(`hive imports follows ${what} that is a link in the folder that it is given`, (t) => {
    const { old, fetched, kept } = fakeGithub(t);
    const elsewhere = withImports(tempFolder(t), { "base.yaml": `source: acme/parts@${old}\n` });
    const folder = tempFolder(t);
    mkdirSync(path.dirname(path.join(folder, link)), { recursive: true });
    symlinkSync(path.join(elsewhere, link), path.join(folder, link));
    const { status, stdout, stderr } = hive(folder, "imports", folder);
    assert.deepEqual([status, stdout, stderr], [0, `imports/base.yaml: acme/parts at ${old}, in ${fetched}/${old}\n`, ""]);
    assert.deepEqual(kept(), [old]);
  });
}

/** What a row of INNER makes: the outer import file, the commits of acme/parts that are fetched on the way, the problems, and what it closed, by its mode, for the test to open again. */
interface Inner {
  base: string;
  fetched: string[];
  problems: string[];
  shut?: string;
}

const [ZERO, ONE] = ["0", "1"].map((digit) => digit.repeat(40)) as [string, string];

/** Writes the import files of the factory in `at` of acme's `repo` at `commit` right where hive keeps what it fetched, since no real commit can name its own SHA, and gives back the factory's folder. */
const asFetched = (sources: string, repo: string, commit: string, at: string, files: Record<string, string>) => withImports(path.join(sources, "exact/github.com/acme", repo, commit, at), files);

/** Each row is what is wrong with the import files of a factory that is imported, which also has `aside`, a right import file that hive then must not fetch. */
const INNER: [what: string, make: (github: ReturnType<typeof fakeGithub>, aside: string) => Inner][] = [
  [
    "an import file with a problem",
    ({ commit }, aside) => {
      const sha = commit((work) => withImports(path.join(work, "strict"), { "aside.yaml": aside, "more.yaml": "source: acme/parts@main\n" }));
      return { base: `source: acme/parts@${sha}\npath: strict\n`, fetched: [sha], problems: [`imports/base.yaml: acme/parts at ${sha}: imports/more.yaml: its source names "main", ${ONLY_A_COMMIT}`] };
    },
  ],
  [
    "an import file that is a link, two factories in",
    ({ commit }, aside) => {
      const linked = commit((work) => symlinkSync("../../README.md", path.join(withImports(path.join(work, "strict"), { "aside.yaml": aside }), "imports/more.yaml")));
      const sha = commit((work) => withImports(work, { "next.yaml": `source: acme/parts@${linked}\npath: strict\n` }));
      return { base: `source: acme/parts@${sha}\n`, fetched: [linked, sha], problems: [`imports/base.yaml: acme/parts at ${sha}: imports/next.yaml: imports/more.yaml in strict is a link, and hive takes only files`] };
    },
  ],
  [
    "an imports that is a link",
    ({ commit }, aside) => {
      const sha = commit((work) => {
        withImports(path.join(work, "elsewhere"), { "aside.yaml": aside });
        mkdirSync(path.join(work, "strict"));
        symlinkSync("../elsewhere/imports", path.join(work, "strict/imports"));
      });
      return { base: `source: acme/parts@${sha}\npath: strict\n`, fetched: [sha], problems: ["imports/base.yaml: imports in strict is a link, and hive takes only files"] };
    },
  ],
  [
    "an import that comes back to a factory of the chain",
    ({ sources }, aside) => {
      asFetched(sources, "zero", ZERO, "a", { "next.yaml": `source: acme/one@${ONE}\n` });
      asFetched(sources, "one", ONE, "", { "aside.yaml": aside, "next.yaml": `source: Acme/Zero@${ZERO}\npath: a/\n` });
      const chain = `acme/zero at ${ZERO}, its folder a, then acme/one at ${ONE}, then Acme/Zero at ${ZERO}, its folder a/`;
      return { base: `source: acme/zero@${ZERO}\npath: a\n`, fetched: [], problems: [`imports/base.yaml: acme/zero at ${ZERO}: imports/next.yaml: acme/one at ${ONE}: imports/next.yaml: it comes back to a factory that it has already been through: ${chain}`] };
    },
  ],
  [
    "an imports that is closed once it is fetched",
    ({ sources }, aside) => {
      const shut = closed(path.join(asFetched(sources, "zero", ZERO, "", { "aside.yaml": aside }), "imports"));
      return { base: `source: acme/zero@${ZERO}\n`, fetched: [], problems: [`imports/base.yaml: the factory in the root of acme/zero at ${ZERO} can't be read: EACCES: permission denied, scandir '${shut}'`], shut };
    },
  ],
  [
    "a folder that is closed once it is fetched, when it selects by a bundle",
    ({ sources }, aside) => {
      const shut = closed(asFetched(sources, "zero", ZERO, "a", { "aside.yaml": aside }));
      return { base: `source: acme/zero@${ZERO}\npath: a\nbundles: [default]\n`, fetched: [], problems: [`imports/base.yaml: the manifest of acme/zero at ${ZERO}: ${MANIFEST}: it can't be read: EACCES: permission denied, scandir '${shut}'`], shut };
    },
  ],
  [
    "a line break in its manifest that would start a problem of its own",
    ({ commit }, aside) => {
      const sha = commit((work) => withManifest(withImports(work, { "aside.yaml": aside }), '{ default: { "x\\n- imports/more.yaml: it is gone": [] } }'));
      return { base: `source: acme/parts@${sha}\nbundles: [default]\n`, fetched: [sha], problems: [`imports/base.yaml: the manifest of acme/parts at ${sha}: ${MANIFEST} bundles.default: must NOT have additional properties: x␊- imports/more.yaml: it is gone`] };
    },
  ],
];
for (const [what, make] of INNER) {
  test(`hive imports refuses an imported factory with ${what}, fetches none of its imports, and goes on with the import beside it`, (t) => {
    const github = fakeGithub(t);
    const { base, fetched, problems, shut } = make(github, `source: acme/parts@${github.tip}\n`);
    try {
      const folder = withImports(tempFolder(t), { "base.yaml": base, "other.yaml": `source: acme/parts@${github.old}\n` });
      const { status, stdout, stderr } = hive(folder, "imports", folder);
      assert.deepEqual([status, stdout, stderr], [1, "", `${folder}'s imports can't be used:\n${problems.map((problem) => `- ${problem}\n`).join("")}`]);
      assert.deepEqual(github.kept(), [...fetched, github.old].sort());
    } finally {
      if (shut !== undefined) chmodSync(shut, 0o700); // So that it can be cleared away.
    }
  });
}

test("hive imports says that a folder with no import files imports nothing, and that one isn't there or can't be read", (t) => {
  const folder = tempFolder(t);
  const none = hive(folder, "imports", folder);
  assert.deepEqual([none.status, none.stdout, none.stderr], [0, `${folder} imports nothing.\n`, ""]);
  const gone = hive(folder, "imports", "gone");
  assert.deepEqual([gone.status, gone.stdout, gone.stderr], [1, "", "There is no folder gone.\n"]);
  symlinkSync("loop", path.join(folder, "loop")); // Unlike a folder that its mode closes, not even root can read it.
  const loop = hive(folder, "imports", "loop");
  assert.deepEqual([loop.status, loop.stdout], [1, ""]);
  assert.match(loop.stderr, /^loop can't be read: ELOOP: .*\n$/, "one line, with no stack trace");
});

test("hive imports prints the problems of the files and fetches nothing, or else those of the fetches", (t) => {
  const { old, tip, kept } = fakeGithub(t);
  const folder = withImports(tempFolder(t), { "base.yaml": `source: acme/parts@${old}\n`, "wrong.yaml": "source: acme/parts@main\n" });
  const wrong = hive(folder, "imports", folder);
  const said = `${folder}'s imports can't be used:\n- imports/wrong.yaml: its source names "main", ${ONLY_A_COMMIT}\n`;
  assert.deepEqual([wrong.status, wrong.stdout, wrong.stderr], [1, "", said]);
  assert.deepEqual(kept(), []);
  writeFileSync(path.join(folder, "imports/wrong.yaml"), `source: acme/parts@${tip}\npath: none\n`);
  withImports(folder, { "without.yaml": `source: acme/parts@${tip}\nbundles: [all]\n` });
  const unfetched = hive(folder, "imports", folder);
  const both = [`imports/without.yaml: acme/parts at ${tip} has no ${MANIFEST}, and it selects the bundle all`, `imports/wrong.yaml: acme/parts at ${tip} has no folder none`];
  assert.deepEqual([unfetched.status, unfetched.stdout, unfetched.stderr], [1, "", `${folder}'s imports can't be used:\n${both.map((problem) => `- ${problem}\n`).join("")}`]);
});
