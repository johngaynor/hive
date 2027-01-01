// Gives the tests the repo that hive's own factories, factories/default and
// factories/docs, import, and that routines/source.yaml has its routines in, and
// the made-up one that the own factory of a test's space extends, so that no test
// asks GitHub for them. It calls no test(), since test/count.ts loads it only once, and it
// doesn't import fake-claude.ts, which calls it.

import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { MANIFEST, readImports } from "../../src/factory/imports.ts";
import { readSource } from "../../src/routine/source.ts";

/** The settings that each scorer in hive-factories has the same. */
const GRADES = `labels:
  - value: good
    score: 1
    description: Every point of the rubric holds.
  - value: gaps
    score: 0.5
    description: Exactly one point of the rubric fails.
  - value: poor
    score: 0
    description: Two or more points of the rubric fail.
passingScore: 0.8
samplingRate: 100`;

/**
 * Each factory that hive ships, whose blueprint and bundle in hive-factories have
 * its name too, with the name there of each worker of the test factory, the
 * settings of each skill of a worker there, by its folder's path from the
 * factory's, those of each automation there, by its name, and those of each scorer
 * there, by its folder's name. The automations and the scorers are written out here,
 * and not taken from the import files, so that an import file that selects one by a
 * wrong name fails the tests. No import file names the skills, since a worker brings
 * its own.
 */
const SHIPPED: Record<string, { workers: Record<string, string>; skills: Record<string, string>; automations: Record<string, string>; scorers: Record<string, string> }> = {
  default: {
    workers: { foreman: "foreman", reviewer: "reviewer" },
    skills: {
      "workers/foreman/skills/pr-sent-back":
        "name: pr-sent-back\ndescription: What to do when hive's watch sends the card back to the pr step, for a conflict with the default branch, a failed check or the human's review that asks for changes. Load it first on such a run of the pr step, also on the run after the review step has checked the fix.",
    },
    automations: { "update-readme": "displayName: Update README\nstage: plan\ntriggers:\n  - provider: hive\n    event: do" },
    scorers: {
      "plan-quality": `name: Plan quality\ndescription: Whether the build step can follow the plan with nothing left to guess.\nstages: [plan]\n${GRADES}`,
      "build-meets-the-card": `name: Build meets the card\ndescription: Whether the commits of the build step do what the card asks, shown by tests that passed.\nstages: [build]\n${GRADES}`,
      "card-done-right": `name: Card done right\ndescription: Whether the card, once it is through, did what it asked and nothing more.\nscopeMode: task\n${GRADES}`,
    },
  },
  docs: { workers: { foreman: "writer", reviewer: "editor" }, skills: {}, automations: {}, scorers: {} },
};

/**
 * Each routine in hive-factories that routines/source.yaml leads to, by name, in the
 * order that hive do lists them, with the name there of its step and of its worker,
 * what it does, whether the step lets its agent start subagents, and what `x-hive`
 * has at the top, if anything. They are written out here, since no test reads
 * hive-factories.
 */
export const ROUTINES: Record<string, { step: string; worker: string; description: string; subagents?: true; top?: string }> = {
  "dead-code": {
    step: "find",
    worker: "finder",
    description: "Finds the code, tests, files and dependencies that nothing in the repo uses, on the latest commit of the default branch, and gives one card that lists them to check and clean up",
    subagents: true,
  },
  "doc-promises": {
    step: "map",
    worker: "mapper",
    description: "Maps every promise in the repo's README and docs to the test that shows it, on the latest commit of the default branch, and gives one card that lists each promise that no test shows, those where the doc says more than the code first",
    subagents: true,
  },
  "flaky-tests": {
    step: "judge",
    worker: "judge",
    description: "Runs the repo's tests many times on the latest commit of the default branch, and gives one card that lists each test that passes in some runs and fails in others",
  },
  guard: {
    step: "check",
    worker: "checker",
    description: "Reads what keeps hive's agents in bounds, on the latest commit of the default branch, and gives one card that lists each promise of docs/what-an-agent-can-do.md that doesn't hold",
  },
  lessons: {
    step: "read",
    worker: "reader",
    description: "Reads the repo's last 100 merged pull requests for the faults that keep coming back, and gives one card that proposes a line for REVIEW.md or a CLAUDE.md for each one seen on 3 or more",
    top: "{ pulls: 100 }",
  },
  promises: {
    step: "verify",
    worker: "verifier",
    description: "Reads what the repo's README.md promises, on the latest commit of the default branch, and gives one card that lists each promise that the code breaks or that no test shows",
  },
  security: {
    step: "audit",
    worker: "auditor",
    description: "Looks through the repo for security vulnerabilities on the latest commit of the default branch, and gives one card that lists each with how it could be used and how bad it is",
  },
  "test-analysis": {
    step: "analyse",
    worker: "analyst",
    description: "Runs the repo's tests 3 times at once on the latest commit of the default branch, reads its last 30 days of runs, and gives one card that says where the runs lose time, such as a long tail, a slow start, idle processors, a slow test file, a slow machine or a long wait in line",
    top: "{ uses: 30 }",
  },
};

/** The folder of the stand-in for the routine `name` of hive-factories, in `home`, that of the test unless it is given. Some tests have a home of their own, so it is asked for where it is used. */
export function shippedRoutine(name: string, home = homedir()): string {
  const read = readSource();
  if ("problems" in read) throw new Error(read.problems.join("\n"));
  const { host, owner, repo, commit, path: at } = read.source;
  return path.join(home, ".hive/sources/exact", host, owner, repo, commit, at, name);
}

/** Where hive keeps what the one import of hive's own folder `own`, such as factories/docs, gives, once it has fetched that, in `home`. */
function importOf(home: string, own: string): string {
  const { imports, problems } = readImports(path.join(import.meta.dirname, "../..", own));
  if (imports.length !== 1) throw new Error(`${own} has to have one import: ${problems.join(", ")}`);
  const { host, owner, repo, commit, path: at } = imports[0]!;
  return path.join(home, ".hive/sources/exact", host, owner, repo, commit, at!);
}

/** Writes the export manifest in `folder` with one bundle, of the blueprint `name` and `workers`, which has its name too. */
function writeManifest(folder: string, name: string, workers: string[]): void {
  writeFileSync(path.join(folder, MANIFEST), `schemaVersion: "0.2.0"\nbundles:\n  ${name}:\n    blueprints: [${name}]\n    workers: [${workers.join(", ")}]\n`);
}

/** The commit of the made-up repo acme/parts that has the factory that a space's own default extends. fetchShipped puts that factory where hive keeps it, so hive has no need to fetch it. No repo has the commit, so a fetch of it fails, as hive tries one after unfetchShipped. */
export const PARTS_COMMIT = "cafe".repeat(10);

/** Writes the space's own factory default in `space`, which takes its blueprint and its workers from the factory of acme/parts at PARTS_COMMIT. */
export function writeOwnDefault(space: string): void {
  const factory = path.join(space, "factories/default");
  mkdirSync(path.join(factory, "imports"), { recursive: true });
  writeFileSync(path.join(factory, "factory.yaml"), 'schemaVersion: "0.2.0"\nname: Default\nrepositories: []\nworkerDefaults: { harness: { type: claude-code, model: "" } }\nblueprint: { extends: base/default }\n');
  writeFileSync(path.join(factory, "imports/base.yaml"), `source: acme/parts@${PARTS_COMMIT}\npath: factories/default\nblueprints: { include: [default] }\nworkers: { include: [foreman, reviewer] }\n`);
}

/**
 * Puts hive's routines, what hive's own factories import and the factory that
 * writeOwnDefault extends in `home`, where hive keeps what it has fetched, at the
 * commit that routines/source.yaml and the import files name, so only once for each
 * home. The last is a plain copy of the test factory. Each that hive's own import is
 * a copy of it too, with its workers renamed as SHIPPED says, and with the skills,
 * the automations and the scorers there, each with a line of text. One whose folder
 * in factories/ is gone is left out. Each routine is a copy of the test routine, with
 * its step, its worker, its description and hive's own keys as ROUTINES says, and
 * with a line for its prompt and one for its worker that have the routine's name.
 * Each of these but the plain copy has the export manifest that it has in
 * hive-factories, with one bundle.
 */
export function fetchShipped(home: string): void {
  cpSync(path.join(import.meta.dirname, "../fixture/factory"), path.join(home, ".hive/sources/exact/github.com/acme/parts", PARTS_COMMIT, "factories/default"), { recursive: true });
  for (const [name, { step, worker, description, subagents, top }] of Object.entries(ROUTINES)) {
    const routine = shippedRoutine(name, home);
    cpSync(path.join(import.meta.dirname, "../fixture/routine"), routine, { recursive: true });
    const spec = path.join(routine, "factory.yaml");
    let text = readFileSync(spec, "utf8").replace(/\bfind\b/g, step).replace(/\bfinder\b/g, worker).replace(/^description: .*$/m, `description: ${description}`);
    if (subagents === undefined) text = text.replace(/^ +subagents: true\n/m, "");
    if (top !== undefined) text = text.replace(/^repositories:/m, `x-hive: ${top}\n$&`);
    writeFileSync(spec, text);
    rmSync(path.join(routine, "stages/find.md"));
    writeFileSync(path.join(routine, "stages", `${step}.md`), `The prompt of ${name}.\n`);
    if (worker !== "finder") renameSync(path.join(routine, "workers/finder"), path.join(routine, "workers", worker));
    writeFileSync(path.join(routine, "workers", worker, "worker.md"), `---\ndescription: Does ${name}.\nworkerRole: foreman\n---\nThe worker of ${name}.\n`);
    writeManifest(routine, name, [worker]);
  }
  for (const [name, { workers, skills, automations, scorers }] of Object.entries(SHIPPED)) {
    if (!existsSync(path.join(import.meta.dirname, "../../factories", name))) continue;
    const factory = importOf(home, `factories/${name}`);
    cpSync(path.join(import.meta.dirname, "../fixture/factory"), factory, { recursive: true });
    const spec = path.join(factory, "factory.yaml");
    for (const [from, to] of Object.entries(workers)) {
      if (from === to) continue;
      renameSync(path.join(factory, "workers", from), path.join(factory, "workers", to));
      writeFileSync(spec, readFileSync(spec, "utf8").replace(new RegExp(`\\bworker: ${from}\\b`, "g"), `worker: ${to}`));
    }
    for (const [skill, settings] of Object.entries(skills)) {
      mkdirSync(path.join(factory, skill), { recursive: true });
      writeFileSync(path.join(factory, skill, "SKILL.md"), `---\n${settings}\n---\nThe text of ${path.basename(skill)}.\n`);
    }
    for (const [automation, settings] of Object.entries(automations)) {
      mkdirSync(path.join(factory, "automations", automation), { recursive: true });
      writeFileSync(path.join(factory, "automations", automation, "automation.md"), `---\n${settings}\n---\nThe text of ${automation}.\n`);
    }
    for (const [scorer, settings] of Object.entries(scorers)) {
      mkdirSync(path.join(factory, "scorers", scorer), { recursive: true });
      writeFileSync(path.join(factory, "scorers", scorer, "scorer.md"), `---\n${settings}\n---\nThe rubric of ${scorer}.\n`);
    }
    writeManifest(factory, name, Object.values(workers));
  }
}

/** Has hive find neither what fetchShipped put in the home folder nor what it expanded of that, as on a computer that has fetched nothing yet, until the test calls what this gives back, or ends. */
export function unfetchShipped(t: TestContext): () => void {
  const [sources, expanded] = ["sources", "expanded"].map((name) => path.join(homedir(), ".hive", name)) as [string, string];
  const away = `${sources}.away`;
  renameSync(sources, away);
  rmSync(expanded, { recursive: true, force: true });
  const fetchAgain = () => {
    if (!existsSync(away)) return;
    rmSync(sources, { recursive: true, force: true }); // A fetch that failed may have made it.
    renameSync(away, sources);
  };
  t.after(fetchAgain);
  return fetchAgain;
}
