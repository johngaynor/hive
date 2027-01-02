// Which routines a repo is offered: those of the factory that its cards go through,
// which has them itself or gets them from the factory that it extends.
// Starts hive: do, run
import assert from "node:assert/strict";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { routinesHere } from "../../src/card/overview.ts";
import { listRoutines } from "../../src/cli/cards.ts";
import { expanded } from "../../src/factory/expand.ts";
import { FactoryError } from "../../src/factory/factory.ts";
import { fetchImport, readImports } from "../../src/factory/imports.ts";
import { readOwnRoutine } from "../../src/routine/routine.ts";
import { routinesOfFactory } from "../../src/routine/source.ts";
import { extending, importing, sharedDefault, strict, tempFolder, withImports, writeWorker } from "../factory/imports-shared.ts";
import { ROUTINES } from "../factory/shipped-shared.ts";
import { ROUTINE, answered, clonedRepo, commands, fakeClaude, inSpace } from "../fake-claude.ts";
import { FACTORY, asks } from "../fake-cli.ts";
import { addRoutine, hive, stateOf } from "./routine-shared.ts";

/** Puts the routines called `names` in the routines/ of the factory in `folder`. */
const holding = (...names: string[]) => (folder: string) => names.forEach((name) => addRoutine(path.join(folder, "routines"), name));
/** Has the prompt of the routine called `name` of the factory in `folder` be `prompt`. */
const prompting = (name: string, prompt: string) => (folder: string) => writeFileSync(path.join(folder, "routines", name, "stages/find.md"), prompt);

test("each folder with a factory.yaml in the routines/ of the factory that a factory extends is a routine, but for a link, and the commit is fetched once, and only when that is asked", (t) => {
  const { repo, sha, fetched, kept } = sharedDefault(t, (factory) => {
    holding("look", "find")(factory);
    mkdirSync(path.join(factory, "routines/notes"));
    writeFileSync(path.join(factory, "routines/notes/README.md"), "No routine.");
    symlinkSync("look", path.join(factory, "routines/linked"));
  });
  const ours = strict(path.join(tempFolder(t), "ours"), sha);
  const before = routinesOfFactory(ours, { fetch: false });
  assert.deepEqual([before.routines, before.unfetched, kept()], [[], true, []]);
  const folders = ["find", "look"].map((name) => path.join(fetched, sha, "factories/default/routines", name));
  const all = { routines: folders.map((folder) => ({ folder, from: { repo: "acme/parts", commit: sha } })), problem: null, unfetched: false };
  assert.deepEqual([routinesOfFactory(ours), kept()], [all, [sha]]);
  rmSync(repo, { recursive: true });
  assert.deepEqual([routinesOfFactory(ours), routinesOfFactory(ours, { fetch: false })], [all, all], "it is asked for no more");
  assert.deepEqual(folders.map((folder) => readOwnRoutine(folder).name), ["find", "look"], "with no automation.md");
});

test("an imported routine with a link in it can't be used, and one of the factory's own can", (t) => {
  const secret = path.join(tempFolder(t), "secret");
  writeFileSync(secret, "A key.");
  const linked = (name: string) => (factory: string) => {
    holding(name)(factory);
    const prompt = path.join(factory, "routines", name, "stages/find.md");
    rmSync(prompt);
    symlinkSync(secret, prompt);
  };
  const { sha } = sharedDefault(t, linked("look"));
  const ours = strict(path.join(tempFolder(t), "ours"), sha);
  linked("mine")(ours);
  const [look, mine] = routinesOfFactory(ours).routines.map(({ folder }) => folder);
  assert.throws(() => readOwnRoutine(look!), (error) => {
    assert.ok(error instanceof FactoryError, String(error));
    assert.deepEqual(error.problems, ["stages/find.md is a link, and hive takes only files"]);
    return true;
  });
  assert.equal(path.basename(mine!), "mine");
  assert.equal(readOwnRoutine(mine!).step.prompt, "A key.");
});

test("the list of hive do has an imported routine in one line each, also with a line break in its name or in what it does, and one that can't be used", (t) => {
  const { sha } = sharedDefault(t, (factory) => {
    const [good, bad] = ["a\nb", "c\nd"].map((name) => path.join(factory, "routines", name)) as [string, string];
    cpSync(ROUTINE, good, { recursive: true });
    const spec = path.join(good, "factory.yaml");
    writeFileSync(spec, readFileSync(spec, "utf8").replace(/^description: .*$/m, 'description: "One\\n  two   Looks real\\tor not"'));
    mkdirSync(bad);
    writeFileSync(path.join(bad, "factory.yaml"), "name: Broken\n");
  });
  const { routines } = routinesOfFactory(strict(path.join(tempFolder(t), "ours"), sha));
  const [, row, , unusable] = listRoutines(routines.map(({ folder }) => folder)).split("\n");
  assert.equal(row, "  a␊b   One␊  two   Looks real␉or not");
  assert.ok(unusable!.endsWith("/routines/c␊d can't be used:"), unusable);
});

test("a folder of the imported routines that is closed is why they can't be used, and not that they aren't fetched", (t) => {
  const { sha, fetched } = sharedDefault(t, holding("look"));
  const ours = strict(path.join(tempFolder(t), "ours"), sha);
  assert.equal(routinesOfFactory(ours).routines.length, 1);
  const shut = path.join(fetched, sha, "factories/default/routines");
  chmodSync(shut, 0o000);
  try {
    const { routines, problem, unfetched } = routinesOfFactory(ours);
    assert.deepEqual([routines, unfetched], [[], false]);
    assert.ok(problem!.startsWith(`The routines of the factory ours can't be read: imports/base.yaml: routines in factories/default of acme/parts at ${sha} can't be read: EACCES`), problem!);
  } finally {
    chmodSync(shut, 0o700); // So that it can be cleared away.
  }
});

const CARD = { title: "A title", text: "A text" };
/** Has claude keep what it is told, and answer with a report and a card, and gh list one merged pull request. Gives the folder with what claude was told, as `message`. */
const reporting = (t: TestContext) =>
  commands(t, {
    gh: `printf '%s' '${JSON.stringify([{ number: 12, title: "Fix it", mergedAt: "2026-12-13T10:00:00Z", body: "Fixed." }])}'`,
    claude: `cat > "$(dirname "$0")/message"; printf '%s' '${answered("s1", { report: "Found one.", card: CARD })}'`,
  });

for (const [name, { step, worker }] of Object.entries(ROUTINES)) {
  test(`hive do ${name} has its agent do its step from the commit that the import of the repo's factory names, and gives its report and its card`, (t) => {
    const folder = reporting(t);
    const { status, stdout, stderr } = hive(clonedRepo(t).checkout, "do", name);
    assert.deepEqual([status, stderr], [0, ""]);
    assert.ok(stdout.startsWith(`Running ${step}, with ${worker}. `), stdout);
    assert.match(stdout, new RegExp(`\n\nFound one\\.\n\nThe report is kept in .*/hive-reports/${name}-\\d[^/]*/report\\.md\n`));
    assert.ok(stdout.includes(`\nThe card to make, with the label Flow/research:\n\n${CARD.title}\n\n${CARD.text}\n`), stdout);
    assert.ok(readFileSync(path.join(folder, "message"), "utf8").includes(`The prompt of ${name}.`));
  });
}

/** Makes a factory in `folder` that extends factories/strict at the commit `second`, which extends factories/default at another. */
function outer(folder: string, second: string): string {
  strict(folder, second);
  writeFileSync(path.join(folder, "factory.yaml"), extending("base/strict"));
  return withImports(folder, { "base.yaml": importing(second, "strict", "foreman, reviewer", "factories/strict") });
}

/** A blueprint with all the steps of base/default inside its one step, whose worker shepherd is the factory's own. */
const AROUND = "blueprint: { worker: foreman, start: { to: ship }, stages: { ship: { extends: base/default, staffing: { foreman: shepherd }, to: end } } }\n";

type Shared = ReturnType<typeof sharedDefault>;
/** Each row is a factory, made in `folder`, whose import has the routines security and tidy, the routines that it has, by where each is from, as its folder and its commit, with null for its own. */
const OF_FACTORY: [what: string, make: (folder: string, shared: Shared) => Record<string, [factory: string, sha: string] | null>][] = [
  ["with a routine of its own beside an import that has one of its name", (folder, { sha }) => {
    holding("tidy")(strict(folder, sha));
    return { security: ["default", sha], tidy: null };
  }],
  ["that extends one that extends the source", (folder, { sha, commit }) => {
    outer(folder, commit((work) => strict(path.join(work, "factories/strict"), sha)));
    return { security: ["default", sha], tidy: ["default", sha] };
  }],
  ["that extends one with a routine of the name of one of the source", (folder, { sha, commit }) => {
    const second = commit((work) => holding("tidy")(strict(path.join(work, "factories/strict"), sha)));
    outer(folder, second);
    return { security: ["default", sha], tidy: ["strict", second] };
  }],
  ["that takes only a worker from the import", (folder, { sha }) => {
    cpSync(FACTORY, folder, { recursive: true });
    rmSync(path.join(folder, "workers/reviewer"), { recursive: true });
    withImports(folder, { "base.yaml": `source: acme/parts@${sha}\npath: factories/default\nworkers: { include: [reviewer] }\n` });
    return {};
  }],
  ["one of whose steps extends the blueprint of the import", (folder, { sha }) => {
    strict(folder, sha);
    writeFileSync(path.join(folder, "factory.yaml"), extending().replace(/^blueprint: .*\n/m, AROUND));
    writeWorker(folder, "shepherd", "description: Leads.", "You lead.");
    return {};
  }],
];
for (const [what, make] of OF_FACTORY) {
  test(`a factory ${what} has the routines of the factories whose blueprints it extends, the nearest of each name`, (t) => {
    const shared = sharedDefault(t, holding("security", "tidy"));
    const folder = path.join(tempFolder(t), "ours");
    const has = make(folder, shared);
    assert.notEqual(expanded(folder), folder, "it can be used, and takes something from the import");
    const routines = Object.entries(has).map(([name, from]) => from === null
      ? { folder: path.join(folder, "routines", name), from }
      : { folder: path.join(shared.fetched, from[1], "factories", from[0], "routines", name), from: { repo: "acme/parts", commit: from[1] } });
    assert.deepEqual(routinesOfFactory(folder), { routines, problem: null, unfetched: false });
  });
}

/** The space acme, with one repo, whose factory ours extends factories/default of acme/parts, which `change` changes. Nothing of that is fetched yet. */
function oursExtends(t: TestContext, change: (factory: string) => void) {
  const shared = sharedDefault(t, change, { ownHome: false });
  const gone = () => shared.kept().forEach((sha) => rmSync(path.join(shared.fetched, sha), { recursive: true, force: true }));
  t.after(gone); // The home is that of all the tests here.
  const { checkout } = clonedRepo(t, { space: false });
  const factory = strict(path.join(inSpace(t, checkout, { file: "factory: ours\n" }), "factories/ours"), shared.sha);
  return { ...shared, gone, checkout, factory };
}

/** What each routine in the list that hive do `printed` does, by name. */
const listedIn = (printed: string) => Object.fromEntries([...printed.matchAll(/^ {2}(\S+) +(.*)$/gm)].map(([, name, does]) => [name, does]));

for (const first of ["hive do", "hive do tidy"]) {
  test(`the panel says that the routines that a factory imports aren't fetched, and ${first} fetches them, after which the repo has each and no others, as the commit has it`, async (t) => {
    const { checkout, sha, kept, commitFactory } = oursExtends(t, holding("security", "tidy"));
    commitFactory(prompting("tidy", "A later prompt.\n"));
    const shown = () => routinesHere({ repo: checkout, repos: null, unread: [] });
    const before = await shown();
    assert.deepEqual([before.importUnfetched, before.can, kept()], [true, [], []]);

    const folder = reporting(t);
    const list = () => {
      const { status, stdout, stderr } = hive(checkout, "do");
      assert.deepEqual([status, stderr], [0, ""]);
      assert.deepEqual(listedIn(stdout), { security: "My own security", tidy: "My own tidy" });
    };
    const tidy = () => {
      const { status, stderr } = hive(checkout, "do", "tidy");
      assert.deepEqual([status, stderr], [0, ""]);
      assert.ok(readFileSync(path.join(folder, "message"), "utf8").includes("My prompt of tidy."));
    };
    const [one, other] = first === "hive do" ? [list, tidy] : [tidy, list];
    one();
    assert.deepEqual(kept(), [sha]);
    other();

    const after = await shown();
    assert.ok(!("importUnfetched" in after));
    assert.deepEqual(after.can.map(({ name, description }) => [name, description]), [["security", "My own security"], ["tidy", "My own tidy"]]);
  });
}

test("the panel says of each routine whether it is from the factory itself or from an import, with its repo, also in a space with several repos, has one of the factory's own that is in place of an imported one once, and has none for a repo in no space", async (t) => {
  const { checkout, factory } = oursExtends(t, holding("security", "tidy"));
  holding("tidy")(factory);
  fetchImport(readImports(factory).imports[0]!);
  const expected = [["security", { what: "import", repo: "acme/parts" }], ["tidy", { what: "factory" }]];
  const other = clonedRepo(t, { space: false }).checkout;
  const alone = await routinesHere({ repo: checkout, repos: null, unread: [] });
  assert.deepEqual(alone.can.map(({ name, from }) => [name, from]), expected);
  const both = await routinesHere({ repo: null, repos: [{ name: "api", folder: checkout }, { name: "web", folder: other }], unread: [] });
  assert.deepEqual(both.can.map(({ repo, name, from }) => [repo, name, from]), expected.map((one) => ["api", ...one]));
});

test("hive do does the factory's own routine in place of an imported one of its name", (t) => {
  const { checkout, factory } = oursExtends(t, holding("tidy"));
  holding("tidy")(factory);
  prompting("tidy", "The nearer prompt.\n")(factory);
  const folder = reporting(t);
  const { status, stderr } = hive(checkout, "do", "tidy");
  assert.deepEqual([status, stderr], [0, ""]);
  assert.ok(readFileSync(path.join(folder, "message"), "utf8").includes("The nearer prompt."));
});

/** Each row is what is wrong with an imported routine, what makes it so in its folder, and the problem. */
const UNUSABLE: [what: string, spoil: (routine: string) => void, problem: string][] = [
  ["a factory.yaml that can't be used", (routine) => writeFileSync(path.join(routine, "factory.yaml"), "name: Broken\n"), "factory.yaml: "],
  ["a link in its folder", (routine) => symlinkSync("find.md", path.join(routine, "stages/more.md")), "stages/more.md is a link, and hive takes only files\n"],
];
for (const [what, spoil, problem] of UNUSABLE) {
  test(`a card starts through a factory that imports a routine with ${what}, and hive do lists the others and says below them why that one can't be used, also when it is asked for that one`, (t) => {
    const { checkout, fetched, sha } = oursExtends(t, (factory) => {
      holding("security", "tidy")(factory);
      spoil(path.join(factory, "routines/security"));
    });
    const claude = fakeClaude(t, [asks]);
    const started = hive(checkout, "run", "Tidy the notes");
    assert.deepEqual([started.status, started.stderr], [0, ""]);

    const why = `${path.join(fetched, sha, "factories/default/routines/security")} can't be used:\n- ${problem}`;
    const { status, stdout, stderr } = hive(checkout, "do");
    assert.deepEqual([status, stderr], [0, ""]);
    assert.deepEqual(listedIn(stdout), { tidy: "My own tidy" });
    assert.ok(stdout.includes(`\n\n${why}`), stdout);

    const named = hive(checkout, "do", "security");
    assert.deepEqual([named.status, named.stdout, claude.calls().length], [1, "", 1], "only the card's agent ran");
    assert.ok(named.stderr.startsWith(why), named.stderr);
  });
}

/** Each row is why the routines of an import can't be read, what makes it so in the import's folder, and then once the factory is expanded, and how the problem goes on after the import file. */
const IMPORT_UNREAD: [what: string, change: (factory: string) => void, then: (shared: ReturnType<typeof oursExtends>) => void, why: (sha: string) => string][] = [
  ["are behind a link", (factory) => { renameSync(path.join(factory, "routines"), path.join(factory, "others")); symlinkSync("others", path.join(factory, "routines")); }, () => {}, () => "routines in factories/default is a link, and hive takes only files"],
  ["can't be fetched any more", () => {}, ({ gone, repo }) => { gone(); rmSync(repo, { recursive: true }); }, (sha) => `git couldn't fetch ${sha} of acme/parts: `],
];
for (const [what, change, then, why] of IMPORT_UNREAD) {
  test(`when the routines that a factory imports ${what}, hive do lists its own and says why below them, and with any name but that of one of these says only why, and starts nothing`, (t) => {
    const made = oursExtends(t, (factory) => {
      holding("security", "tidy")(factory);
      change(factory);
    });
    const { checkout, factory, sha } = made;
    holding("mine")(factory);
    expanded(factory);
    then(made);
    const folder = reporting(t);
    const problem = `The routines of the factory ours can't be read: imports/base.yaml: ${why(sha)}`;
    const { status, stdout, stderr } = hive(checkout, "do");
    assert.deepEqual([status, stderr], [0, ""]);
    assert.deepEqual(listedIn(stdout), { mine: "My own mine" });
    assert.ok(stdout.includes(`\n\n${problem}`), stdout);

    const before = stateOf(checkout);
    for (const name of ["security", "tidy"]) {
      const refused = hive(checkout, "do", name);
      assert.deepEqual([refused.status, refused.stdout], [1, ""]);
      assert.ok(refused.stderr.startsWith(`hive can't tell whether the repo's factory has a routine called ${name}:\n${problem}`), refused.stderr);
    }
    assert.deepEqual([stateOf(checkout), existsSync(path.join(folder, "message"))], [before, false]);

    const done = hive(checkout, "do", "mine");
    assert.deepEqual([done.status, done.stderr], [0, ""]);
    assert.ok(readFileSync(path.join(folder, "message"), "utf8").includes("My prompt of mine."));
  });
}
