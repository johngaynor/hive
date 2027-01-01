// Starts hive: expand, imports, show
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs, { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { homedir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { parse, stringify } from "yaml";
import { expanded, readForCards } from "../../src/factory/expand.ts";
import { FactoryError, readFactory, stagesIn } from "../../src/factory/factory.ts";
import type { Factory } from "../../src/factory/factory.ts";
import { fetchImport, readImports } from "../../src/factory/imports.ts";
import { skillsOf } from "../../src/factory/skills.ts";
import { readOwnRoutine } from "../../src/routine/routine.ts";
import { ROUTINE, copyOfFactory, flatten, setEnv, swap } from "../fake-claude.ts";
import { FACTORY, hive } from "../fake-cli.ts";
import { DESCRIBED, extending, importing, sharedDefault, sharedRepo, sharedRoutine, skillFile, skillWith, skillsWith, strict, tempFolder, withImports, withManifest, withSkills, writeWorker } from "./imports-shared.ts";
import { DEEP, NESTED, nested } from "./nested-shared.ts";
import { shippedRoutine } from "./shipped-shared.ts";

/** The folders in ~/.hive/expanded, those that a factory is being written into too. */
function kept(): string[] {
  const all = path.join(homedir(), ".hive/expanded");
  return existsSync(all) ? readdirSync(all, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map(({ name }) => name).sort() : [];
}

/** The files in `folder`, by their paths from it, in order. */
const filesIn = (folder: string) => readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => !entry.isDirectory()).map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name))).sort();

/** The factory `strict` in a folder of its own, which imports the test factory as `change` changes it. */
function strictOf(t: TestContext, change?: (factory: string) => void) {
  const shared = sharedDefault(t, change);
  return { ...shared, folder: strict(path.join(tempFolder(t), "strict"), shared.sha) };
}

const SLOT = '<slot name="additional_instructions"/>';
/** Has the worker called `name` of a factory declare the slot that the text of one that extends it fills, after its own text. */
const slotted = (name: string) => (factory: string) => appendFileSync(path.join(factory, "workers", name, "worker.md"), `\n${SLOT}\n`);

/** Puts `keys`, a line for each, at the top of the factory.yaml of a factory or a routine. */
const withKeys = (...keys: string[]) => (folder: string) => swap(folder, "factory.yaml", "repositories: []", ["repositories: []", ...keys].join("\n"));

test("a factory that takes its blueprint and workers from an import expands to a plain one, which reads as the imported one does, with its own name", (t) => {
  const { folder } = strictOf(t);
  const plain = expanded(folder);
  assert.match(plain, /\/\.hive\/expanded\/[0-9a-f]{64}$/);
  assert.equal(path.dirname(path.dirname(plain)), path.join(homedir(), ".hive"));
  assert.deepEqual(filesIn(plain), filesIn(FACTORY), "no imports, and no file but those that it needs");
  assert.doesNotMatch(filesIn(plain).map((file) => readFileSync(path.join(plain, file), "utf8")).join("\n"), /^\s*extends:/m);
  assert.deepEqual(readFactory(plain), { ...readFactory(FACTORY), name: "Strict" });
  assert.deepEqual(kept(), [path.basename(plain)], "the folder that it was written into is gone");
  assert.equal(expanded(plain), plain, "an expanded one is read as it is");
});

test("a factory keeps what is at the top of its own factory.yaml, and none of that comes from the import", (t) => {
  const { folder } = strictOf(t, (factory) => {
    swap(factory, "factory.yaml", "repositories: []", "description: Theirs.\nrepositories: [{ owner: theirs, name: web }]");
    swap(factory, "factory.yaml", 'model: ""', "model: sonnet");
  });
  const top = { schemaVersion: "0.2.0", name: "Strict", repositories: [{ owner: "acme", name: "api" }], workerDefaults: { harness: { type: "claude-code", model: "haiku" } } };
  writeFileSync(path.join(folder, "factory.yaml"), stringify({ ...top, blueprint: { extends: "base/default" } }));
  const plain = expanded(folder);
  const { blueprint, ...kept } = parse(readFileSync(path.join(plain, "factory.yaml"), "utf8"));
  assert.deepEqual(kept, top);
  assert.deepEqual(blueprint, parse(readFileSync(path.join(FACTORY, "factory.yaml"), "utf8")).blueprint);
  assert.deepEqual([readFactory(plain).repos, readFactory(plain).agents.reviewer!.model], [["acme/api"], "haiku"]);
});

test("x-pulls and x-uses don't come from an import that gives only workers, whether the blueprint is of another import or its own", (t) => {
  const { folder, sha, commit } = strictOf(t);
  const other = commit((work) => withKeys("x-pulls: 3", "x-uses: 2")(path.join(work, "factories/default")));
  const onlyWorkers = `source: acme/parts@${other}\npath: factories/default\nworkers: { include: [reviewer] }\n`;
  withImports(folder, { "base.yaml": importing(sha, "default", "foreman"), "other.yaml": onlyWorkers });
  const own = copyOfFactory(t);
  planPrompt(JSON.stringify(HOW))(own); // So that its factory.yaml is written anew, which no key may come into then.
  rmSync(path.join(own, "workers/reviewer"), { recursive: true });
  withImports(own, { "other.yaml": onlyWorkers });
  assert.deepEqual(tagged(expanded(own)), [], "its factory.yaml is written anew");
  for (const each of [folder, own]) assert.doesNotMatch(readFileSync(path.join(expanded(each), "factory.yaml"), "utf8"), /x-pulls|x-uses/);
});

test("a factory can take its blueprint and its workers from two imports", (t) => {
  const { folder, sha, commit } = strictOf(t);
  const other = commit((work) => writeWorker(path.join(work, "factories/default"), "reviewer", "workerRole: review", "Another."));
  withImports(folder, { "base.yaml": importing(sha, "default", "foreman"), "other.yaml": `source: acme/parts@${other}\npath: factories/default\nworkers: { include: [reviewer] }\n` });
  const { agents, steps } = readFactory(expanded(folder));
  const theirs = readFactory(FACTORY);
  assert.deepEqual(steps, theirs.steps);
  assert.deepEqual([agents.foreman, agents.reviewer!.prompt], [theirs.agents.foreman, "Another."]);
});

/** The text of the skill tidy as withSkills writes it, less the line break at its end. */
const TIDY = `---\nname: tidy\n${DESCRIBED}\n---\nTidy it.`;

/** Writes the automation called `name` of a factory or a routine, with `settings` at its top, or none of them when that is null. */
const automation = (name: string, settings: string | null) => (folder: string) => {
  mkdirSync(path.join(folder, "automations", name), { recursive: true });
  writeFileSync(path.join(folder, "automations", name, "automation.md"), `${settings === null ? "" : `---\n${settings}\n---\n`}Look for what broke.\n`);
};
const SCHEDULE = 'triggers: [{ provider: schedule, event: cron_fired, schedule: { cron: "0 3 * * *" } }]';

/** Makes each of the folders `at` of a factory or a routine, with a file in it, since git keeps no empty one. */
const overriding = (...at: string[]) => (folder: string) => {
  for (const each of at) {
    mkdirSync(path.join(folder, each), { recursive: true });
    writeFileSync(path.join(folder, each, "notes.md"), "");
  }
};
const overrides = (kind: string) => `it overrides an imported ${kind} in place, which hive can't read yet`;
/** The problem of the worker called `name` in workers/@<alias>/. */
const noOverride = (name: string, alias = "base"): [string] => [`workers/@${alias}/${name}: ${overrides("worker")}. Write workers/${name}/worker.md with extends: ${alias}/${name}`];

/** Each row is something in the shared factory that hive doesn't read. */
const UNUSED: [what: string, change: (factory: string) => void][] = [
  ["a skill of the shared factory", withSkills("skills/tidy")],
  ["a skill of the shared factory with a key that hive refuses", skillsWith(["skills/tidy"], "hooks: {}")],
  [
    "a skill with a key that hive refuses and a link, of a shared worker that isn't selected,",
    (factory) => { writeWorker(factory, "other", "description: Theirs.", "Theirs."); skillsWith(["workers/other/skills/tidy"], "hooks: {}")(factory); symlinkSync("nowhere", path.join(factory, "workers/other/skills/tidy/notes.md")); },
  ],
  ["an automation of the shared factory that is on", automation("nightly", SCHEDULE)],
  ["an automation of the shared factory with an unknown key", automation("nightly", `enabled: false\n${SCHEDULE}\nshift: night`)],
  ["an @more folder in the shared automations, runners, scorers and routers", overriding("automations/@more/nightly", "runners/@more/big", "scorers/@more/tidy", "routers/@more/cheap")],
  ["a link among the shared workers that leads to no worker", (factory) => symlinkSync("../stages", path.join(factory, "workers/notes"))],
  ["an imports of the shared factory with no import file in it", (factory) => void withImports(factory, { "notes.md": "" })],
];
for (const [what, change] of UNUSED) {
  test(`${what} is nothing that hive reads, so it is let be`, (t) => {
    const { folder } = strictOf(t, change);
    assert.deepEqual(filesIn(expanded(folder)), filesIn(FACTORY));
  });
}

/** Each row is a factory that can be used. */
const FACTORIES: [what: string, make: (t: TestContext) => string][] = [
  ["a factory that imports nothing", copyOfFactory],
  ["a factory that imports", (t) => strictOf(t).folder],
];
/** A copy of the test routine. */
function copyOfRoutine(t: TestContext): string {
  const folder = path.join(tempFolder(t), "own");
  cpSync(ROUTINE, folder, { recursive: true });
  return folder;
}
/** Each row is a routine that can be used, whose one step is find, and which has no automation. */
const ROUTINES: [what: string, make: (t: TestContext) => string][] = [
  ["a routine that imports nothing", copyOfRoutine],
  ["a routine that imports", (t) => sharedRoutine(t).folder],
];
/** Each of both, with how hive reads it. */
const OWNERS: [what: string, make: (t: TestContext) => string, read: (folder: string) => unknown][] = [
  ...FACTORIES.map(([what, make]): (typeof OWNERS)[number] => [what, make, expanded]),
  ...ROUTINES.map(([what, make]): (typeof OWNERS)[number] => [what, make, readOwnRoutine]),
];

const NIGHTLY = "automations/nightly/automation.md";
/** What is told of the automation called `name` for `what`. */
const notStarted = (what: string, name = "nightly") => `automations/${name}: ${what}, and hive starts an automation only by hand, with provider "hive" and event "do"`;
/** What is told of the automation called `name` with SCHEDULE. */
const isOn = (name: string) => notStarted('it has a trigger with provider "schedule" and event "cron_fired"', name);
const SCHEDULED = isOn("nightly");
const NO_SUCH_STAGE = 'its stage is "look", and the blueprint has no such stage';
const NEEDS_STAGE = "it has no stage, and hive starts an automation of a factory only at a stage";
const NO_STAGE = 'it has no stage, and it must be "find", the routine\'s one step';
const OTHER_STAGE = 'its stage is "look", and it must be "find", the routine\'s one step';
/** The trigger that hive do and Start in Herdr's view Routines stand for, and one of the spec's for a schedule. */
const DO = "{ provider: hive, event: do }";
const CRON = '{ provider: schedule, event: cron_fired, schedule: { cron: "0 6 * * 1" } }';
const NO_TRIGGERS = `${NIGHTLY}: must have required property 'triggers'`;

/** Closes `at` in a factory or a routine that has an automation, and gives it back, for the test to open again. */
const shutting = (at: string) => (folder: string) => {
  automation("nightly", `enabled: false\n${SCHEDULE}`)(folder);
  chmodSync(path.join(folder, at), 0o000);
  return path.join(folder, at);
};

/** Each row is what a factory has in its own automations, how it gets that, which gives what it closed, and the start of each problem, with none when it can be used. */
const AUTOMATIONS: [what: string, make: (folder: string) => string | void, ...starts: string[]][] = [
  ["an automation with no settings", automation("nightly", null), NO_TRIGGERS, notStarted("it has no trigger")],
  ["an automation with no enabled", automation("nightly", SCHEDULE), isOn("nightly")],
  ["an automation with enabled: true", automation("nightly", `enabled: true\n${SCHEDULE}`), isOn("nightly")],
  ["an automation that hive do starts", automation("nightly", `stage: build\ntriggers: [${DO}]`)],
  ["an automation with a schedule beside the right trigger", automation("nightly", `stage: build\ntriggers: [${DO}, ${CRON}]`), SCHEDULED],
  ["an automation with a stage and no triggers", automation("nightly", "stage: build"), NO_TRIGGERS, notStarted("it has no trigger")],
  ["an automation with an empty triggers", automation("nightly", "stage: build\ntriggers: []"), `${NIGHTLY} triggers: must NOT have fewer than 1 items`, notStarted("it has no trigger")],
  ["an automation with the right trigger, but not in a list", automation("nightly", `stage: build\ntriggers: ${DO}`), `${NIGHTLY} triggers: must be array`, notStarted("its triggers aren't a list")],
  ["an automation whose enabled is a text", automation("nightly", `enabled: "false"\n${SCHEDULE}`), `${NIGHTLY} enabled: must be boolean`, isOn("nightly")],
  ["two automations that are on and one that is off", (folder) => { for (const [name, settings] of [["weekly", SCHEDULE], ["off", `enabled: false\n${SCHEDULE}`], ["nightly", SCHEDULE]] as const) automation(name, settings)(folder); }, isOn("nightly"), isOn("weekly")],
  ["an automation with enabled: false", automation("nightly", `enabled: false\n${SCHEDULE}`)],
  ["an automation with enabled: false and an unknown key", automation("nightly", `enabled: false\n${SCHEDULE}\nshift: night`), `${NIGHTLY}: must NOT have additional properties: shift`],
  ["an automation with only enabled: false", automation("nightly", "enabled: false"), NO_TRIGGERS],
  ["an automations with no automation.md", (folder) => { mkdirSync(path.join(folder, "automations/nightly"), { recursive: true }); writeFileSync(path.join(folder, "automations/notes.md"), ""); }],
  ["an automation whose settings aren't YAML", automation("nightly", "enabled: [false"), `${NIGHTLY}: Flow sequence`],
  ["an automations that is closed", shutting("automations"), "automations: it can't be read: EACCES"],
  ["an automations that is a file", (folder) => writeFileSync(path.join(folder, "automations"), ""), "automations: it can't be read: ENOTDIR"],
  ["an automations that is a link to nothing", (folder) => symlinkSync("nowhere", path.join(folder, "automations")), "automations: it can't be read: ENOENT"],
  ["an automation.md that is a folder", (folder) => void mkdirSync(path.join(folder, NIGHTLY), { recursive: true }), `${NIGHTLY}: it can't be read: EISDIR`],
  ["an automation.md that is a link to nothing", (folder) => { mkdirSync(path.join(folder, "automations/nightly"), { recursive: true }); symlinkSync("nowhere", path.join(folder, NIGHTLY)); }, `${NIGHTLY}: it can't be read: ENOENT`],
  ["an automation whose folder is a link to nothing", (folder) => { mkdirSync(path.join(folder, "automations")); symlinkSync("nowhere", path.join(folder, "automations/nightly")); }, `${NIGHTLY}: it can't be read: ENOENT`],
  ["an automation.md that is closed", shutting(NIGHTLY), `${NIGHTLY}: it can't be read: EACCES`],
  ["an automation.md in a folder that is closed", shutting("automations/nightly"), `${NIGHTLY}: it can't be read: EACCES`],
];
for (const row of AUTOMATIONS) triedWith(...row);

/** Has a test for each of FACTORIES of a row of AUTOMATIONS, or of a table like it. */
function triedWith(...[what, make, ...starts]: (typeof AUTOMATIONS)[number]): void {
  for (const [owner, own] of FACTORIES) {
    test(`${owner} and has ${what} in its own folder ${starts.length === 0 ? "can" : "can't"} be used`, (t) => {
      const folder = own(t);
      const plain = expanded(folder); // So that one that imports has a record of what it expanded to, which must not let it through.
      const shut = make(folder);
      try {
        // A card under way reads its factory with the first, and a new one with the second.
        for (const read of [() => expanded(folder), () => readForCards(folder).plain]) {
          if (starts.length === 0) assert.equal(read(), plain, "the same as without them");
          else assert.deepEqual(problemsIn(read).map((problem, index) => problem.slice(0, starts[index]?.length)), starts);
        }
      } finally {
        if (typeof shut === "string") chmodSync(shut, 0o700); // So that it can be cleared away.
      }
    });
  }
}

/** Each row is a card's factory, the settings of its automation nightly, and either the step that hive do starts it at or what is told of its stage. */
const STAGES: [what: string, make: (t: TestContext) => string, settings: string, step: string | null, problem?: string][] = [
  ...FACTORIES.flatMap(([owner, own]): (typeof STAGES) => [
    [`${owner} and has an automation at a step`, own, `displayName: Nightly\nstage: build\ntriggers: [${DO}]`, "build"],
    [`${owner} and has an automation that names a worker and no stage`, own, `worker: foreman\ntriggers: [${DO}]`, null, NEEDS_STAGE],
    [`${owner} and has an automation at a stage that it hasn't`, own, `stage: look\ntriggers: [${DO}]`, null, NO_SUCH_STAGE],
  ]),
  ["a factory with an automation at a step with steps inside it", (t) => nested(copyOfFactory(t)), `stage: ship\ntriggers: [${DO}]`, "build"],
  ["a factory with an automation at a step inside another", (t) => nested(copyOfFactory(t)), `stage: check\ntriggers: [${DO}]`, "check"],
  ["a factory with an automation at a step whose own start goes by labels, at two depths,", (t) => nested(copyOfFactory(t), DEEP), `stage: ship\ntriggers: [${DO}]`, "plan"],
  ["a factory with an automation at a step inside one inside another", (t) => nested(copyOfFactory(t), DEEP), `stage: make\ntriggers: [${DO}]`, "walk"],
];
for (const [what, make, settings, step, problem] of STAGES) {
  test(`${what} ${problem === undefined ? `gives cards that start at ${step}` : "can't be used for cards"}`, (t) => {
    const folder = make(t);
    const { plain, factory, automations: none, imports } = readForCards(folder);
    assert.deepEqual(none, []);
    automation("nightly", settings)(folder);
    assert.equal(expanded(folder), plain, "a card under way goes on");
    if (problem !== undefined) return assert.deepEqual(problemsIn(() => readForCards(folder)), [`automations/nightly: ${problem}`]);
    const displayName = settings.startsWith("displayName") ? "Nightly" : "";
    assert.deepEqual(readForCards(folder), { plain, factory, automations: [{ name: "nightly", displayName, isOn: true, step, text: "Look for what broke.\n" }], imports });
  });
}

/** Has imports/base.yaml of a factory select automations too, as `selector` says. */
const taking = (selector: string) => (folder: string) => appendFileSync(path.join(folder, "imports/base.yaml"), `automations: ${selector}\n`);
const RIGHT_ONE = `stage: build\ntriggers: [${DO}]`;
const AT_BASE = "imports/base.yaml";
/** Each row is the automations that a factory imports: how the shared factory gets them, what the own folder has, and the names of the factory's automations or its problems, with <own> for that folder. What the own folder gets gives what it closed. */
const TAKEN: [what: string, shared: (factory: string) => void, local: (folder: string, sha: string) => string | void, gives: string[] | { problems: string[] }][] = [
  ["that its import file selects", automation("nightly", RIGHT_ONE), taking("{ include: [nightly] }"), ["nightly"]],
  ["that its import file selects, beside its own", automation("nightly", RIGHT_ONE), (folder) => { taking("{ include: [nightly] }")(folder); automation("early", RIGHT_ONE)(folder); }, ["early", "nightly"]],
  ["of which its import file excludes one", (factory) => { for (const name of ["nightly", "weekly"]) automation(name, RIGHT_ONE)(factory); }, taking("{ include: [nightly, weekly], exclude: [weekly] }"), ["nightly"]],
  ["that aren't selected, with a schedule", automation("nightly", SCHEDULE), () => {}, []],
  ["that its import doesn't have", automation("Nightly", RIGHT_ONE), taking("{ include: [nightly] }"), { problems: [`${AT_BASE}: it selects the automation nightly, and factories/default has no ${NIGHTLY}`] }],
  ["of which its import has only the folder", (factory) => overriding("automations/nightly")(factory), taking("{ include: [nightly] }"), { problems: [`${AT_BASE}: it selects the automation nightly, and factories/default has no ${NIGHTLY}`] }],
  ["of which its import has a folder in the place of the file", overriding(NIGHTLY), taking("{ include: [nightly] }"), { problems: [`${AT_BASE}: ${NIGHTLY}: it can't be read: EISDIR: illegal operation on a directory, read`] }],
  [
    "while its own are in a folder that is closed",
    automation("nightly", RIGHT_ONE),
    (folder) => { taking("{ include: [nightly] }")(folder); return shutting("automations")(folder); },
    { problems: ["automations: it can't be read: EACCES: permission denied, scandir '<own>/automations'"] },
  ],
  [
    "that are a link in its import",
    (factory) => { automation("nightly", RIGHT_ONE)(factory); renameSync(path.join(factory, "automations/nightly"), path.join(factory, "../nightly")); symlinkSync("../../nightly", path.join(factory, "automations/nightly")); },
    taking("{ include: [nightly] }"),
    { problems: [`${AT_BASE}: automations/nightly in factories/default is a link, and hive takes only files`] },
  ],
  ["of a name that it has itself", automation("nightly", RIGHT_ONE), (folder) => { taking("{ include: [nightly] }")(folder); automation("nightly", RIGHT_ONE)(folder); }, { problems: ["automations/nightly: the import base gives an automation of that name too"] }],
  ["of a name that it has itself in other capitals", automation("nightly", RIGHT_ONE), (folder) => { taking("{ include: [nightly] }")(folder); automation("Nightly", RIGHT_ONE)(folder); }, { problems: ["automations/Nightly: the import base gives an automation of that name too"] }],
  [
    "that two import files select",
    automation("nightly", RIGHT_ONE),
    (folder, sha) => { taking("{ include: [nightly] }")(folder); withImports(folder, { "other.yaml": `source: acme/parts@${sha}\npath: factories/default\nautomations: { include: [nightly] }\n` }); },
    { problems: [`imports/other.yaml: it selects the automation nightly, which ${AT_BASE} selects too`] },
  ],
  ["with a schedule", automation("nightly", SCHEDULE), taking("{ include: [nightly] }"), { problems: [`${AT_BASE}: ${SCHEDULED}`] }],
  ["with a stage that the factory hasn't", automation("nightly", `stage: look\ntriggers: [${DO}]`), taking("{ include: [nightly] }"), { problems: [`${AT_BASE}: automations/nightly: ${NO_SUCH_STAGE}`] }],
  ["with no stage", automation("nightly", `triggers: [${DO}]`), taking("{ include: [nightly] }"), { problems: [`${AT_BASE}: automations/nightly: ${NEEDS_STAGE}`] }],
  ["with a key that the spec hasn't", automation("nightly", `enabled: false\n${SCHEDULE}\nshift: night`), taking("{ include: [nightly] }"), { problems: [`${AT_BASE}: ${NIGHTLY}: must NOT have additional properties: shift`] }],
  [
    "in whose place the import has a step's prompt",
    (factory) => { automation("nightly", RIGHT_ONE)(factory); swap(factory, "factory.yaml", "prompt: { file: stages/plan.md }", `prompt: { file: ${NIGHTLY} }`); },
    taking("{ include: [nightly] }"),
    { problems: [`${AT_BASE}: it selects the automation nightly, and a step has its prompt where the expanded factory keeps that`] },
  ],
];
for (const [what, shared, local, gives] of TAKEN) {
  test(`a factory that imports automations ${what} ${Array.isArray(gives) ? "has those that it takes" : "can't be used for cards"}`, (t) => {
    const { folder, sha } = strictOf(t, shared);
    readForCards(folder); // Without them it can be used.
    const shut = local(folder, sha);
    try {
      // Twice, so that what is on record by then is read too.
      for (const time of ["first", "second"]) {
        if (!Array.isArray(gives)) assert.deepEqual(problemsIn(() => readForCards(folder)).map((problem) => problem.replace(folder, "<own>")), gives.problems, time);
        else assert.deepEqual(readForCards(folder).automations.map(({ name, step, text }) => [name, step, text]), gives.map((name) => [name, "build", "Look for what broke.\n"]), time);
      }
    } finally {
      if (typeof shut === "string") chmodSync(shut, 0o700); // So that it can be cleared away.
    }
  });
}

test("a factory whose imported automation is on record is refused once it gets one of that name itself", (t) => {
  const { folder } = strictOf(t, automation("nightly", RIGHT_ONE));
  taking("{ include: [nightly] }")(folder);
  readForCards(folder);
  automation("nightly", RIGHT_ONE)(folder);
  assert.deepEqual(problemsIn(() => readForCards(folder)), ["automations/nightly: the import base gives an automation of that name too"]);
});

test("a factory takes an automation that its import takes from another, and not a prompt that is in the place of one there", (t) => {
  const { sha: first, ...shared } = sharedDefault(t, (factory) => { automation("nightly", RIGHT_ONE)(factory); swap(factory, "factory.yaml", "prompt: { file: stages/plan.md }", "prompt: { file: automations/plan/automation.md }"); automation("plan", RIGHT_ONE)(factory); });
  const second = shared.commit((work) => taking("{ include: [nightly] }")(strict(path.join(work, "factories/strict"), first)));
  const folder = over(path.join(tempFolder(t), "outer"), second, "strict");
  const alone = readFileSync(path.join(folder, "imports/base.yaml"), "utf8");
  taking("{ include: [nightly] }")(folder);
  assert.deepEqual(readForCards(folder).automations.map(({ name, step }) => [name, step]), [["nightly", "build"]]);
  writeFileSync(path.join(folder, "imports/base.yaml"), alone);
  taking("{ include: [plan] }")(folder);
  assert.deepEqual(problemsIn(() => readForCards(folder)), [`${AT_BASE}: it selects the automation plan, and factories/strict has no automations/plan/automation.md`]);
});

test("a factory can't take the blueprint of an import that has an automation of the name of one that it selects, though the factory takes neither", (t) => {
  const { sha: first, ...shared } = sharedDefault(t, automation("nightly", RIGHT_ONE));
  const inner = (work: string) => path.join(work, "factories/strict");
  const right = shared.commit((work) => taking("{ include: [nightly] }")(strict(inner(work), first)));
  const wrong = shared.commit((work) => automation("nightly", RIGHT_ONE)(inner(work)));
  assert.deepEqual(readForCards(over(path.join(tempFolder(t), "outer"), right, "strict")).automations, []);
  assert.deepEqual(problemsIn(() => readForCards(over(path.join(tempFolder(t), "outer"), wrong, "strict"))), [`${AT_BASE}: acme/parts at ${wrong}: automations/nightly: the import base gives an automation of that name too`]);
});

test("what is wrong with the stage of an automation is told beside a key that only a routine has and what is wrong with an imported automation", (t) => {
  const { folder } = strictOf(t, automation("nightly", SCHEDULE));
  taking("{ include: [nightly] }")(folder);
  automation("early", `stage: look\ntriggers: [${DO}]`)(folder);
  swap(folder, "factory.yaml", "repositories: []", "repositories: []\nx-pulls: 5");
  assert.deepEqual(problemsIn(() => readForCards(folder)), ["factory.yaml: it has x-pulls, and only a routine has that key", `automations/early: ${NO_SUCH_STAGE}`, `${AT_BASE}: ${SCHEDULED}`]);
});

/** Each row is a routine's automation nightly, as the settings at its top, and what is told of it, with nothing when the routine can be used. */
const ROUTINE_AUTOMATIONS: [what: string, settings: string, ...problems: string[]][] = [
  ["that hive do starts", `displayName: Nightly\nstage: find\ntriggers: [${DO}]`],
  ["that is off, with any other stage and trigger", `enabled: false\nstage: look\n${SCHEDULE}`],
  ["that is off and has an unknown key", `enabled: false\n${SCHEDULE}\nshift: night`, `${NIGHTLY}: must NOT have additional properties: shift`],
  ["that has only enabled: false", "enabled: false", NO_TRIGGERS],
  ["that hive do starts, with an unknown key", `stage: find\ntriggers: [${DO}]\nshift: night`, `${NIGHTLY}: must NOT have additional properties: shift`],
  ["with a schedule", `stage: find\ntriggers: [${CRON}]`, SCHEDULED],
  ["with a schedule beside the right trigger", `stage: find\ntriggers: [${DO}, ${CRON}]`, SCHEDULED],
  [
    "with two wrong triggers",
    "stage: find\ntriggers: [{ provider: hive, event: merged }, { provider: 7 }]",
    `${NIGHTLY} triggers.1: must have required property 'event'`,
    `${NIGHTLY} triggers.1.provider: must be string`,
    notStarted('it has a trigger with provider "hive" and event "merged"'),
    notStarted("it has a trigger with provider 7 and no event"),
  ],
  ["with another provider's do", "stage: find\ntriggers: [{ provider: linear, event: do }]", notStarted('it has a trigger with provider "linear" and event "do"')],
  ["with a trigger that is right but for a space", 'stage: find\ntriggers: [{ provider: "hive ", event: do }]', notStarted('it has a trigger with provider "hive " and event "do"')],
  [
    "with a trigger whose event is blank",
    'stage: find\ntriggers: [{ provider: hive, event: " " }]',
    `${NIGHTLY} triggers.0.event: must match pattern "\\S"`,
    notStarted('it has a trigger with provider "hive" and event " "'),
  ],
  ["with a trigger that is only a text", "stage: find\ntriggers: [do]", `${NIGHTLY} triggers.0: must be object`, notStarted("it has a trigger with no provider and no event")],
  ["with no triggers", "stage: find", NO_TRIGGERS, notStarted("it has no trigger")],
  ["with an empty triggers", "stage: find\ntriggers: []", `${NIGHTLY} triggers: must NOT have fewer than 1 items`, notStarted("it has no trigger")],
  ["with the right trigger, but not in a list", `stage: find\ntriggers: ${DO}`, `${NIGHTLY} triggers: must be array`, notStarted("its triggers aren't a list")],
  ["with no stage", `triggers: [${DO}]`, `automations/nightly: ${NO_STAGE}`],
  ["with a stage that the routine hasn't", `stage: look\ntriggers: [${DO}]`, `automations/nightly: ${OTHER_STAGE}`],
  ["with a stage that is right but for a space", `stage: "find "\ntriggers: [${DO}]`, 'automations/nightly: its stage is "find ", and it must be "find", the routine\'s one step'],
  ["with a stage that is a number", `stage: 7\ntriggers: [${DO}]`, `${NIGHTLY} stage: must be string`],
  ["with a blank stage", `stage: " "\ntriggers: [${DO}]`, `${NIGHTLY} stage: must match pattern "\\S"`],
];
for (const [what, settings, ...problems] of ROUTINE_AUTOMATIONS) {
  for (const [owner, own] of ROUTINES) {
    test(`${owner} and has an automation ${what} ${problems.length === 0 ? "can" : "can't"} be used`, (t) => {
      const folder = own(t);
      const without = readOwnRoutine(folder);
      automation("nightly", settings)(folder);
      if (problems.length === 0) assert.deepEqual(readOwnRoutine(folder), without);
      else assert.deepEqual(problemsIn(() => readOwnRoutine(folder)), problems);
    });
  }
}

/** Writes `file` of a factory or a routine with `settings`, which are at its top when it is a .md. */
const withSettings = (file: string, settings: string) => (folder: string) => {
  mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
  writeFileSync(path.join(folder, file), file.endsWith(".md") ? `---\n${settings}\n---\nGrade it.\n` : `${settings}\n`);
};

const RUNNER = "platform: { linux: { dockerImage: ubuntu } }";
const TASK = "title: Tidy\nprompt: Tidy it.\nsuccessCriteria: It is tidy.";
const SCORER_FILE = "scorers/tone/scorer.md";
const SCORER = "name: Tone\nscopeMode: task\nlabels: [{ value: good, score: 1 }, { value: bad, score: 0 }]\npassingScore: 0.5";
const SUITE_FILE = "benchmarks/speed/suite.yaml";
const SUITE = "name: Speed\nscopeMode: task";
const TASK_FILE = "benchmarks/speed/tasks/tidy.yaml";
const COMMIT = "0a1b".repeat(10);
/** TASK with what a suite's task needs besides its schema. */
const WHOLE_TASK = `${TASK}\nstartingRepoRefs: [github.com:acme/api@${COMMIT}]`;
/** Each row is a scorer's or a suite's file, or one of a kind that hive only checks against its schema, settings that pass that, and a line with a key that the schema doesn't have. */
const CHECKED: [file: string, settings: string, unknown: string][] = [
  [SCORER_FILE, SCORER, "grade: high"],
  ["runners/big.yaml", RUNNER, "cpu: 4"],
  ["runners/big.yml", RUNNER, "cpu: 4"],
  ["webhooks/deploys.yaml", "secretName: DEPLOYS", "url: here"],
  ["webhooks/deploys.yml", "secretName: DEPLOYS", "url: here"],
  ["settings/house.yaml", "description: Ours.\nworkerDefaults: { model: opus }", "blueprint: none"],
  ["settings/house.yml", "description: Ours.\nworkerDefaults: { model: opus }", "blueprint: none"],
  [SUITE_FILE, SUITE, "seconds: 9"],
  [TASK_FILE, TASK, "seconds: 9"],
  ["benchmarks/speed/tasks/tidy.yml", TASK, "seconds: 9"],
  ["warp-factory-component-exports.yaml", 'schemaVersion: "0.2.0"', "parts: all"],
];
for (const [file, settings, unknown] of CHECKED) {
  for (const [owner, own, read] of OWNERS) {
    test(`${owner} can have a ${file} in its own folder, but not with a key that its schema doesn't have`, (t) => {
      const folder = own(t);
      const plain = expanded(folder);
      withSettings(file, settings)(folder);
      read(folder);
      // An expanded factory has its own scorers and suites, which are the only ones of these that hive reads. A task in a folder with no suite.yaml is in no suite.
      const isKept = [SCORER_FILE, SUITE_FILE].includes(file) && plain !== folder;
      if (isKept) assert.deepEqual(filesIn(expanded(folder)), [...filesIn(plain), file].sort());
      else assert.equal(expanded(folder), plain, "the same as without it");
      withSettings(file, `${settings}\n${unknown}`)(folder);
      assert.throws(() => read(folder), (error) => {
        assert.ok(error instanceof FactoryError, String(error));
        assert.deepEqual(error.problems, [`${file}: must NOT have additional properties: ${unknown.split(":")[0]}`]);
        return true;
      });
    });
  }
}

test("an expanded factory has its own scorers and scorerDefaults, and none of its import's", (t) => {
  const { folder } = strictOf(t, (factory) => {
    withSettings("scorers/theirs/scorer.md", `${SCORER.replace("Tone", "Theirs")}\nrunner: big`)(factory);
    withKeys("scorerDefaults: { model: opus, runner: big }")(factory);
  });
  assert.deepEqual(readForCards(folder).factory.scorers, []);
  withKeys("scorerDefaults: { model: haiku }")(folder);
  withSettings(SCORER_FILE, SCORER.replace("scopeMode: task", "stages: [plan]"))(folder);
  const { plain, factory } = readForCards(folder);
  assert.notEqual(plain, folder);
  const labels = [{ value: "good", score: 1 }, { value: "bad", score: 0 }];
  assert.deepEqual(factory.scorers, [{ name: "Tone", target: { stages: ["plan"] }, labels, passingScore: 0.5, samplingRate: 100, model: "haiku", rubric: "Grade it." }]);
  withSettings(SCORER_FILE, SCORER)(folder);
  assert.notEqual(expanded(folder), plain, "a change to a scorer counts, though the factory is on record");
  assert.deepEqual(readForCards(folder).factory.scorers[0]!.target, { scopeMode: "task" });
});

test("an expanded factory has its own suites with their tasks, and none of its import's", (t) => {
  const { folder } = strictOf(t, withSettings("benchmarks/theirs/suite.yaml", "name: Theirs\nscopeMode: task\ntasks: [nosuch]\ncorrectnessScorer: { runner: big }"));
  assert.deepEqual(readForCards(folder).factory.suites, []);
  withSettings(SUITE_FILE, `${SUITE}\ntasks: [tidy]\nx-hive: { stop-before: [plan] }`)(folder);
  withSettings(TASK_FILE, WHOLE_TASK)(folder);
  const { plain, factory } = readForCards(folder);
  assert.notEqual(plain, folder);
  const task = { slug: "tidy", title: "Tidy", prompt: "Tidy it.", successCriteria: "It is tidy.", tags: [], repo: { owner: "acme", repo: "api", commit: COMMIT }, card: "", run: "", merged: "", labels: [] };
  assert.deepEqual(factory.suites, [{ slug: "speed", name: "Speed", target: { scopeMode: "task" }, scorerModel: null, configurations: [], stopBefore: ["plan"], tasks: [task] }]);
  withSettings(TASK_FILE, `${WHOLE_TASK}\nx-hive: { card: LAB-1 }`)(folder);
  assert.deepEqual(readForCards(folder).factory.suites[0]!.tasks, [{ ...task, card: "LAB-1" }], "a change to a task counts, though the factory is on record");
});

/** Each row is the files of a suite that a factory is refused for, though their schemas pass them, and the problem. */
const WRONG_SUITES: [what: string, files: Record<string, string>, problem: string][] = [
  ["a suite that names a runner", { [SUITE_FILE]: `${SUITE}\ncorrectnessScorer: { runner: big }` }, "benchmarks/speed correctnessScorer: it names a runner, and hive runs every agent on this computer"],
  ["a suite whose task isn't there", { [SUITE_FILE]: `${SUITE}\ntasks: [nosuch]` }, "benchmarks/speed: its task nosuch has no file tasks/nosuch.yaml"],
  ["a file in a suite's tasks that the suite doesn't name", { [SUITE_FILE]: SUITE, "benchmarks/speed/tasks/more.yml": TASK }, "benchmarks/speed: tasks/more.yml isn't in its tasks"],
];
const writeAll = (files: Record<string, string>) => (folder: string) => Object.entries(files).forEach(([file, settings]) => withSettings(file, settings)(folder));
for (const [what, files, problem] of WRONG_SUITES) {
  for (const [owner, own] of ROUTINES) {
    test(`${owner} can have ${what}, and as a factory it is refused, also when it is on record`, (t) => {
      const folder = own(t);
      writeAll(files)(folder);
      const asFactory = () => problemsIn(() => readForCards(folder));
      assert.deepEqual(asFactory(), [problem]);
      readOwnRoutine(folder);
      assert.deepEqual(asFactory(), [problem]);
    });
  }
  for (const [owner, own] of FACTORIES) {
    test(`a card under way through ${owner} goes on with no suites when it has ${what}`, (t) => {
      const folder = own(t);
      const underWay = () => readFactory(expanded(folder, { anyForeman: true }), { anyForeman: true }).suites.map(({ name }) => name);
      withSettings(SUITE_FILE, SUITE)(folder);
      assert.deepEqual(underWay(), ["Speed"]);
      writeAll(files)(folder);
      assert.deepEqual(underWay(), []);
    });
  }
}

/** The settings of a scorer that its schema passes, and that breaks a rule of a factory's scorers and asks for what hive can't give. */
const WRONG_SCORER = `${SCORER.replace("scopeMode: task", "stages: [nosuch]")}\nrunner: big`;
for (const [owner, own] of ROUTINES) {
  test(`${owner} can have a scorer and a scorerDefaults that a factory can't, and as a factory it is refused, also when it is on record`, (t) => {
    const folder = own(t);
    withKeys("scorerDefaults: { runner: big }")(folder);
    withSettings(SCORER_FILE, WRONG_SCORER)(folder);
    const elsewhere = "it names a runner, and hive runs every agent on this computer";
    const problems = [`factory.yaml scorerDefaults: ${elsewhere}`, `scorers/tone: ${elsewhere}`];
    const asFactory = () => problemsIn(() => readForCards(folder));
    assert.deepEqual(asFactory(), problems);
    readOwnRoutine(folder);
    assert.deepEqual(asFactory(), problems);
  });
}

/** Each row is a file with settings that hive show refuses a factory for, the problem, and settings that it takes. */
const SHOWN_WITH: [what: string, file: string, wrong: string, problem: string, right: string][] = [
  ["a scorer of a step that it hasn't", SCORER_FILE, SCORER.replace("scopeMode: task", "stages: [nosuch]"), "scorers/tone: its stages has nosuch, which isn't a step", SCORER.replace("scopeMode: task", "stages: [plan]")],
  ["a suite with a task that isn't there", SUITE_FILE, `${SUITE}\ntasks: [nosuch]`, "benchmarks/speed: its task nosuch has no file tasks/nosuch.yaml", `${SUITE}\ntasks: []`],
];
for (const [what, file, wrong, problem, right] of SHOWN_WITH) {
  for (const [owner, own] of FACTORIES) {
    test(`hive show refuses ${owner} and has ${what}, and shows it as before once that is right`, (t) => {
      const folder = own(t);
      const show = () => { const { status, stdout, stderr } = hive(folder, "show", folder); return { status, stdout, stderr }; };
      const without = show();
      assert.equal(without.status, 0);
      withSettings(file, wrong)(folder);
      assert.deepEqual(show(), { status: 1, stdout: "", stderr: `${folder} can't be used:\n- ${problem}\n` });
      withSettings(file, right)(folder);
      assert.deepEqual(show(), without);
    });
  }
}

for (const [owner, own] of FACTORIES) {
  test(`a card under way through ${owner} goes on with no scorers when one asks for what hive can't give or breaks a rule`, (t) => {
    const folder = own(t);
    const underWay = () => readFactory(expanded(folder, { anyForeman: true }), { anyForeman: true }).scorers.map(({ name }) => name);
    withSettings(SCORER_FILE, SCORER)(folder);
    assert.deepEqual(underWay(), ["Tone"]);
    for (const settings of [`${SCORER}\nrunner: big`, SCORER.replace("scopeMode: task", "stages: [nosuch]")]) {
      withSettings(SCORER_FILE, settings)(folder);
      assert.deepEqual(underWay(), []);
    }
  });
}

/** Writes the scorer called `name` in the folder scorers/<slug> of a factory, with `more` in place of its scopeMode. */
const scorer = (slug: string, name: string, more = "scopeMode: task") => withSettings(`scorers/${slug}/scorer.md`, SCORER.replace("Tone", name).replace("scopeMode: task", more));
/** Has imports/base.yaml of a factory select scorers too, as `selector` says. */
const scoredBy = (selector: string) => (folder: string) => appendFileSync(path.join(folder, AT_BASE), `scorers: ${selector}\n`);
const TONE = scoredBy("{ include: [Tone] }");
/** Has imports/base.yaml of a factory select skills too, as `selector` says. */
const skilledBy = (selector: string) => (folder: string) => appendFileSync(path.join(folder, AT_BASE), `skills: ${selector}\n`);
const TAKES_TIDY = skilledBy("{ include: [tidy] }");
/** Has imports/base.yaml of a factory select the bundle all, which is to be of ALL_TIDY. */
const TAKES_ALL = (folder: string) => appendFileSync(path.join(folder, AT_BASE), "bundles: [all]\n");
/** Gives a shared factory a manifest whose bundle all has the skill tidy alone. */
const ALL_TIDY = (factory: string) => withManifest(factory, "{ all: { skills: [tidy] } }");
const NO_TIDY = `${AT_BASE}: it selects the skill tidy, and factories/default has no folder of that name with a SKILL.md in its skills/`;
const inTurn = (...changes: ((folder: string, sha: string) => void)[]) => (folder: string, sha = "") => { for (const change of changes) change(folder, sha); };
/** Makes a copy of the test factory in factories/other of the shared repo, as `change` changes it. */
const besideIt = (change: (factory: string) => void) => (factory: string) => { const other = path.join(factory, "../other"); cpSync(FACTORY, other, { recursive: true }); change(other); };
/** Has a factory take from that copy what `selects` says. */
const fromOther = (selects: string) => (folder: string, sha: string) => void withImports(folder, { "other.yaml": `source: acme/parts@${sha}\npath: factories/other\n${selects}\n` });
/** Gives a factory a blueprint of its own, whose one step is no step of the test factory, and only the foreman of its import. */
const oneStep = (folder: string, sha: string) => {
  writeFileSync(path.join(folder, "factory.yaml"), extending().replace("{ extends: base/default }", "{ worker: foreman, start: { to: only }, stages: { only: { worker: foreman, prompt: Do it., to: end } } }"));
  withImports(folder, { "base.yaml": importing(sha, "default", "foreman") });
};
/** Each row is the scorers that a factory imports: how the shared factory gets them, what the own folder has, and the name and the model of each scorer of the factory, with its folder in the expanded one, or its problems. */
const SCORED: [what: string, shared: (factory: string) => void, local: (folder: string, sha: string) => void, gives: [name: string, model: string, slug: string][] | { problems: string[] }][] = [
  ["that its import file selects by a name that isn't its folder's", scorer("kindness", "Tone of voice"), scoredBy("{ include: [Tone of voice] }"), [["Tone of voice", "", "kindness"]]],
  ["of which its import file excludes one", inTurn(scorer("tone", "Tone"), scorer("tests", "Tests")), scoredBy("{ include: [Tone, Tests], exclude: [Tests] }"), [["Tone", "", "tone"]]],
  ["beside its own", scorer("tone", "Tone"), inTurn(TONE, scorer("own", "Own")), [["Own", "", "own"], ["Tone", "", "tone"]]],
  ["beside its own of that name in other capitals", scorer("shared", "Tone"), inTurn(TONE, scorer("own", "tone")), [["Tone", "", "shared"], ["tone", "", "own"]]],
  ["with a model of their own and with none, beside a scorerDefaults", inTurn(scorer("tone", "Tone"), scorer("tests", "Tests", "scopeMode: task\nmodel: sonnet"), withKeys("scorerDefaults: { model: opus }")), inTurn(scoredBy("{ include: [Tone, Tests] }"), withKeys("scorerDefaults: { model: haiku }")), [["Tests", "sonnet", "tests"], ["Tone", "haiku", "tone"]]],
  ["whose folder is called as that of its own, in other capitals", scorer("tone", "Tone"), inTurn(TONE, scorer("Tone", "Own")), [["Own", "", "Tone"], ["Tone", "", "tone-2"]]],
  ["from two imports, in folders of one name", inTurn(scorer("tone", "Tone"), besideIt(scorer("tone", "Theirs"))), inTurn(TONE, fromOther("scorers: { include: [Theirs] }")), [["Tone", "", "tone"], ["Theirs", "", "tone-2"]]],
  ["whose names differ only in their capitals", inTurn(scorer("a", "Tone"), scorer("b", "tone")), scoredBy("{ include: [Tone, tone] }"), [["Tone", "", "a"], ["tone", "", "b"]]],
  ["whose folder is where a step has its prompt", inTurn(besideIt(scorer("tone", "Tone")), (factory) => { mkdirSync(path.join(factory, "scorers")); write("scorers/tone", "Plan it.\n")(factory); planIs("scorers/tone")(factory); }), fromOther("scorers: { include: [Tone] }"), [["Tone", "", "tone-2"]]],
  ["from an import of which it takes only that and settings", besideIt(inTurn(scorer("tone", "Tone"), withSettings("settings/house.yaml", "workerDefaults: { model: opus }"))), fromOther("settings: { include: [house] }\nscorers: { include: [Tone] }"), [["Tone", "", "tone"]]],
  ["beside one that isn't selected and can't be used", inTurn(scorer("tone", "Tone"), withSettings("scorers/bad/scorer.md", "labels: [good")), TONE, [["Tone", "", "tone"]]],
  ["while a step has its prompt in a file in the place of their folder", inTurn(besideIt(scorer("tone", "Tone")), (factory) => { write("scorers", "Plan it.\n")(factory); planIs("scorers")(factory); }), fromOther("scorers: { include: [Tone] }"), { problems: ["factory.yaml plan: its prompt scorers is where the expanded factory keeps a file of its own"] }],
  ["that its import doesn't have, with a file in the place of their folder", (factory) => write("scorers", "")(factory), TONE, { problems: [`${AT_BASE}: it selects the scorer Tone, and factories/default has no scorer of that name`] }],
  ["that its import has under another name, in a folder of that name", scorer("Tone", "Other"), TONE, { problems: [`${AT_BASE}: it selects the scorer Tone, and factories/default has no scorer of that name`] }],
  ["that its import doesn't have, beside one that can't be read", overriding("scorers/bad/scorer.md"), scoredBy("{ include: [Tone, Tests] }"), { problems: [...["Tone", "Tests"].map((name) => `${AT_BASE}: it selects the scorer ${name}, and factories/default has no scorer of that name`), `${AT_BASE}: scorers/bad/scorer.md: it can't be read: EISDIR: illegal operation on a directory, read`] }],
  ["of a name that its import has twice", inTurn(scorer("a", "Tone"), scorer("b", "Tone")), TONE, { problems: [`${AT_BASE}: it selects the scorer Tone, and factories/default has it in scorers/a and scorers/b`] }],
  ["of a name that it has itself", scorer("tone", "Tone"), inTurn(TONE, scorer("mine", "Tone")), { problems: [`scorers/mine: ${AT_BASE} selects a scorer of its name, Tone, too`] }],
  ["of a name that two import files select", inTurn(scorer("tone", "Tone"), besideIt(scorer("kindness", "Tone"))), inTurn(TONE, fromOther("scorers: { include: [Tone] }")), { problems: [`imports/other.yaml: it selects the scorer Tone, which ${AT_BASE} selects too`] }],
  ["beside one that is a link in its import", inTurn(scorer("tone", "Tone"), scorer("other", "Other"), (factory) => linked(factory, "scorers/other")), TONE, { problems: [`${AT_BASE}: scorers/other in factories/default is a link, and hive takes only files`] }],
  ["from a folder that is a link in its import, to one with no scorer in it", inTurn(overriding("scorers/tone"), (factory) => linked(factory, "scorers")), TONE, { problems: [`${AT_BASE}: scorers in factories/default is a link, and hive takes only files`] }],
  ["at a step that only its import has", scorer("tone", "Tone", "stages: [plan]"), inTurn(oneStep, TONE), { problems: [`${AT_BASE}: its scorer Tone: its stages has plan, which isn't a step`] }],
  ["of a worker that only its import has", scorer("tone", "Tone", "workers: [reviewer]"), inTurn(oneStep, TONE), { problems: [`${AT_BASE}: its scorer Tone: its workers has reviewer, and there is no agent reviewer in workers/`] }],
  ["with a runner, in a folder called as that of its own", scorer("tone", "Tone", "scopeMode: task\nrunner: big"), inTurn(TONE, scorer("tone", "Own")), { problems: [`${AT_BASE}: its scorer Tone: it names a runner, and hive runs every agent on this computer`] }],
  ["with a key that the spec hasn't", scorer("tone", "Tone", "scopeMode: task\ngrade: high"), TONE, { problems: [`${AT_BASE}: its scorer Tone: must NOT have additional properties: grade`] }],
  ["with a wrong value of a key", withSettings("scorers/tone/scorer.md", SCORER.replace("passingScore: 0.5", "passingScore: high")), TONE, { problems: [`${AT_BASE}: its scorer Tone passingScore: must be number`] }],
  ["with a runner, in a folder with a line break in its name", scorer("to\nne", "Tone", "scopeMode: task\nrunner: big"), TONE, { problems: [`${AT_BASE}: its scorer Tone: it names a runner, and hive runs every agent on this computer`] }],
  ["with a runner, in a folder with a carriage return at the end of its name", scorer("tone\r", "Tone", "scopeMode: task\nrunner: big"), TONE, { problems: [`${AT_BASE}: its scorer Tone: it names a runner, and hive runs every agent on this computer`] }],
  ["with a key that the spec hasn't, in a folder with a carriage return at the end of its name", scorer("tone\r", "Tone", "scopeMode: task\ngrade: high"), TONE, { problems: [`${AT_BASE}: its scorer Tone: must NOT have additional properties: grade`] }],
  ["from two imports, with a runner in that of the second", inTurn(scorer("tone", "Tone"), besideIt(scorer("theirs", "Theirs", "scopeMode: task\nrunner: big"))), inTurn(TONE, fromOther("scorers: { include: [Theirs] }")), { problems: ["imports/other.yaml: its scorer Theirs: it names a runner, and hive runs every agent on this computer"] }],
  ["beside its own at a step that isn't there", scorer("tone", "Tone"), inTurn(TONE, scorer("own", "Own", "stages: [nosuch]")), { problems: ["scorers/own: its stages has nosuch, which isn't a step"] }],
  ["that extend another", withSettings("scorers/tone/scorer.md", "name: Tone\nextends: more/tone"), TONE, { problems: [`${AT_BASE}: its scorer Tone: it extends a shared scorer, which hive can't read yet`] }],
];
for (const [what, shared, local, gives] of SCORED) {
  test(`a factory that imports scorers ${what} ${Array.isArray(gives) ? "has those that it takes" : "can't be used for cards"}`, (t) => {
    const { folder, sha } = strictOf(t, shared);
    assert.deepEqual(readForCards(folder).factory.scorers, []); // Without them it can be used.
    local(folder, sha);
    // Twice, so that what is on record by then is read too.
    for (const time of ["first", "second"]) {
      if (!Array.isArray(gives)) assert.deepEqual(problemsIn(() => readForCards(folder)), gives.problems, time);
      else {
        const { plain, factory } = readForCards(folder);
        assert.deepEqual(factory.scorers.map(({ name, model }) => [name, model]).sort(), gives.map(([name, model]) => [name, model]).sort(), time);
        const files = filesIn(plain).filter((file) => file.endsWith("/scorer.md"));
        assert.deepEqual(files.map((file) => [file, /^name: (.*)$/m.exec(readFileSync(path.join(plain, file), "utf8"))![1]]), gives.map(([name, , slug]) => [`scorers/${slug}/scorer.md`, name]).sort(), time);
      }
    }
  });
}

/** Each row is what an imported scorer has in place of its scopeMode, and what is wrong with it. */
const ON_RECORD: [what: string, more: string, problem: string][] = [
  ["breaks a rule", "stages: [nosuch]", ": its stages has nosuch, which isn't a step"],
  ["fails its schema", "scopeMode: task\ngrade: high", ": must NOT have additional properties: grade"],
];
for (const [what, more, problem] of ON_RECORD) {
  test(`a card under way goes on with no scorers when an imported one ${what}, and a new card is told of it by its import file, with neither the repo nor what was fetched there any more`, (t) => {
    const { folder, repo, sources } = strictOf(t, scorer("tone", "Tone", more));
    TONE(folder);
    assert.deepEqual(readFactory(expanded(folder, { anyForeman: true }), { anyForeman: true }).scorers, []);
    for (const gone of [repo, sources]) rmSync(gone, { recursive: true });
    assert.deepEqual(problemsIn(() => readForCards(folder)), [`${AT_BASE}: its scorer Tone${problem}`]);
  });
}

test("a factory takes a scorer that its import takes from another, and its import's own, unless the import has one of that name itself", (t) => {
  const { sha: first, ...shared } = sharedDefault(t, scorer("tone", "Tone"));
  const inner = (work: string) => path.join(work, "factories/strict");
  const right = shared.commit((work) => { TONE(strict(inner(work), first)); scorer("tone", "Own")(inner(work)); });
  const wrong = shared.commit((work) => scorer("mine", "Tone")(inner(work)));
  const outer = (sha: string, selector?: string) => {
    const folder = over(path.join(tempFolder(t), "outer"), sha, "strict");
    if (selector !== undefined) scoredBy(selector)(folder);
    return () => readForCards(folder).factory.scorers.map(({ name }) => name).sort();
  };
  assert.deepEqual(outer(right, "{ include: [Tone, Own] }")(), ["Own", "Tone"]);
  assert.deepEqual(outer(wrong)(), [], "it takes neither");
  assert.deepEqual(outer(wrong, "{ include: [Own] }")(), ["Own"]);
  assert.deepEqual(problemsIn(outer(wrong, "{ include: [Tone] }")), [`${AT_BASE}: acme/parts at ${wrong}: scorers/mine: ${AT_BASE} selects a scorer of its name, Tone, too`]);
});

/** Each row is what an import's own import file selects that isn't there, how it does so, how the factory selects the same from that import, the problem, and what the innermost factory has for it. */
const TOLD_ONCE: [what: string, inner: (folder: string) => void, outer: (folder: string) => void, problem: string, innermost?: (factory: string) => void][] = [
  ["a scorer", TONE, TONE, `${AT_BASE}: it selects the scorer Tone, and factories/default has no scorer of that name`],
  ["a skill", TAKES_TIDY, TAKES_TIDY, NO_TIDY],
  ["a bundle with a skill", TAKES_ALL, TAKES_TIDY, NO_TIDY, ALL_TIDY],
];
for (const [what, inner, outer, problem, innermost] of TOLD_ONCE) {
  test(`a factory can't use an import whose own import file selects ${what} that isn't there, and is told of it once`, (t) => {
    const { folder, first, second } = chainOf(t, inner, undefined, innermost);
    assert.notEqual(first, second);
    outer(folder);
    assert.deepEqual(problemsIn(() => readForCards(folder)), [`${AT_BASE}: acme/parts at ${second}: ${problem}`]);
  });
}

test("hive expand prints the folder that has the scorer and the skill that an import file selects, and the problem once it names a scorer that the import doesn't have", (t) => {
  const { folder } = strictOf(t, inTurn(scorer("tone", "Tone of voice"), scorer("a\nb\tc", "Tests"), withSkills("skills/code/tidy")));
  const alone = readFileSync(path.join(folder, AT_BASE), "utf8");
  scoredBy("{ include: [Tone of voice, Tests] }")(folder);
  TAKES_TIDY(folder);
  const { status, stdout, stderr } = hive(folder, "expand", folder);
  assert.deepEqual([status, stderr], [0, ""]);
  assert.match(stdout, /^  skills\/tidy\/SKILL\.md$/m);
  assert.match(stdout, /^  scorers\/tone\/scorer\.md$/m);
  assert.match(stdout, /^  scorers\/a␊b␉c\/scorer\.md$/m, "a line break in a shared name starts no line of its own");
  writeFileSync(path.join(folder, AT_BASE), alone);
  scoredBy("{ include: [tone] }")(folder);
  const wrong = hive(folder, "expand", folder);
  assert.deepEqual([wrong.status, wrong.stdout, wrong.stderr], [1, "", `${folder} can't be used:\n- ${AT_BASE}: it selects the scorer tone, and factories/default has no scorer of that name\n`]);
});

test("a routine with an automation that hive do starts and two with a wrong stage is told of both of those", (t) => {
  const folder = ROUTINES[0]![1](t);
  for (const [name, stage] of [["first", "stage: find\n"], ["second", "stage: look\n"], ["third", ""]] as const) automation(name, `${stage}triggers: [${DO}]`)(folder);
  assert.deepEqual(problemsIn(() => readOwnRoutine(folder)), [`automations/second: ${OTHER_STAGE}`, `automations/third: ${NO_STAGE}`]);
});

/** Each row is a folder that hive show and hive expand are given, the settings of its automation nightly, and the problem that both then have, with none when they print what they do without it. They can't tell a routine from a factory. */
const SHOWN: [what: string, make: (t: TestContext) => string, settings: string, problem?: string][] = [
  ...ROUTINES.map(([owner, own]): (typeof SHOWN)[number] => [`${owner} and has an automation that hive do starts`, own, `stage: find\ntriggers: [${DO}]`]),
  ["a routine that has an automation with a stage that it hasn't", ROUTINES[0]![1], `stage: look\ntriggers: [${DO}]`],
  ["a factory that has an automation that hive do starts", copyOfFactory, `stage: plan\ntriggers: [${DO}]`],
  ["a factory that has an automation with a schedule", copyOfFactory, SCHEDULE, SCHEDULED],
];
for (const [what, make, settings, problem] of SHOWN) {
  test(`hive show and hive expand ${problem === undefined ? "take" : "refuse"} the folder of ${what}`, (t) => {
    const folder = make(t);
    const commands = [["show", folder], ["show", folder, "--mermaid"], ["expand", folder]];
    const run = () => commands.map((command) => { const { status, stdout, stderr } = hive(folder, ...command); return { status, stdout, stderr }; });
    const without = run();
    assert.deepEqual(without.map(({ status, stderr }) => [status, stderr]), commands.map(() => [0, ""]));
    automation("nightly", settings)(folder);
    assert.deepEqual(run(), problem === undefined ? without : commands.map(() => ({ status: 1, stdout: "", stderr: `${folder} can't be used:\n- ${problem}\n` })));
  });
}

/** Writes a valid `file` of CHECKED in a factory, closes `at` there, and gives that back, for the test to open again. */
const closing = (file: string, at: string) => (folder: string) => {
  withSettings(file, CHECKED.find(([one]) => one === file)![1])(folder);
  chmodSync(path.join(folder, at), 0o000);
  return path.join(folder, at);
};

/** Each row is as one of AUTOMATIONS, for the files of CHECKED and their folders. */
const CHECKED_FOLDERS: typeof AUTOMATIONS = [
  ["a runner that isn't YAML", withSettings("runners/big.yaml", "platform: [linux"), "runners/big.yaml: Flow sequence"],
  ["a scorer whose settings aren't YAML", withSettings("scorers/tone/scorer.md", "labels: [good"), "scorers/tone/scorer.md: Flow sequence"],
  ["a runner that is closed", closing("runners/big.yaml", "runners/big.yaml"), "runners/big.yaml: it can't be read: EACCES"],
  ["a scorer.md that is a folder", (folder) => void mkdirSync(path.join(folder, "scorers/tone/scorer.md"), { recursive: true }), "scorers/tone/scorer.md: it can't be read: EISDIR"],
  ["a runners that is closed", closing("runners/big.yaml", "runners"), "runners: it can't be read: EACCES"],
  ["a scorers that is a file", (folder) => writeFileSync(path.join(folder, "scorers"), ""), "scorers: it can't be read: ENOTDIR"],
  ["a scorers that is a link to nothing", (folder) => symlinkSync("nowhere", path.join(folder, "scorers")), "scorers: it can't be read: ENOENT"],
  ["a scorers that is closed", closing(SCORER_FILE, "scorers"), "scorers: it can't be read: EACCES"],
  ["a scorer.md that is closed", closing(SCORER_FILE, SCORER_FILE), `${SCORER_FILE}: it can't be read: EACCES`],
  ["a scorer.md that is a link to nothing", (folder) => { mkdirSync(path.join(folder, "scorers/tone"), { recursive: true }); symlinkSync("nowhere", path.join(folder, SCORER_FILE)); }, `${SCORER_FILE}: it can't be read: ENOENT`],
  [
    "a scorer.md with no lines of ---",
    (folder) => { mkdirSync(path.join(folder, "scorers/tone"), { recursive: true }); writeFileSync(path.join(folder, SCORER_FILE), "Grade it.\n"); },
    ...["workers", "stages", "scopeMode"].map((key) => `${SCORER_FILE}: must have required property '${key}'`),
    `${SCORER_FILE}: must match exactly one schema in oneOf`,
    ...["labels", "passingScore", "name"].map((key) => `${SCORER_FILE}: must have required property '${key}'`),
  ],
  ["a README.md in its scorers", withSettings("scorers/README.md", "grade: high")],
  ["a scorer's folder with no scorer.md", withSettings("scorers/tone/notes.md", "grade: high")],
  ["a benchmarks that is a link to nothing", (folder) => symlinkSync("nowhere", path.join(folder, "benchmarks")), "benchmarks: it can't be read: ENOENT"],
  ["a suite whose tasks is closed", closing("benchmarks/speed/tasks/tidy.yaml", "benchmarks/speed/tasks"), "benchmarks/speed/tasks: it can't be read: EACCES"],
  ["a suite whose folder is closed", closing("benchmarks/speed/suite.yaml", "benchmarks/speed"), "benchmarks/speed/suite.yaml: it can't be read: EACCES", "benchmarks/speed/tasks: it can't be read: EACCES"],
  ["a benchmarks that is a file", (folder) => writeFileSync(path.join(folder, "benchmarks"), ""), "benchmarks: it can't be read: ENOTDIR"],
  ["a suite whose tasks is a file", (folder) => { withSettings(SUITE_FILE, SUITE)(folder); writeFileSync(path.join(folder, "benchmarks/speed/tasks"), ""); }, "benchmarks/speed/tasks: it can't be read: ENOTDIR"],
  [
    "a suite whose tasks is closed, which isn't told of each task",
    (folder) => { withSettings(SUITE_FILE, `${SUITE}\ntasks: [tidy]`)(folder); return closing(TASK_FILE, "benchmarks/speed/tasks")(folder); },
    "benchmarks/speed/tasks: it can't be read: EACCES",
  ],
  ["a task that is closed", (folder) => { withSettings(SUITE_FILE, `${SUITE}\ntasks: [tidy]`)(folder); return closing(TASK_FILE, TASK_FILE)(folder); }, `${TASK_FILE}: it can't be read: EACCES`],
  ["a README.md in its runners", withSettings("runners/README.md", "cpu: 4")],
  ["a README.md in its benchmarks", withSettings("benchmarks/README.md", "seconds: 9")],
  ["a suite.yml, which isn't a suite.yaml,", withSettings("benchmarks/speed/suite.yml", "seconds: 9")],
  ["a warp-factory-component-exports.yml, which isn't the .yaml,", withSettings("warp-factory-component-exports.yml", "parts: all")],
  ["a suite with no suite.yaml and no tasks", (folder) => void mkdirSync(path.join(folder, "benchmarks/speed"), { recursive: true })],
];
for (const row of CHECKED_FOLDERS) triedWith(...row);

for (const file of [NIGHTLY, "automations", "runners", "scorers", "scorers/notes.md", "scorers/@more/scorer.md", "benchmarks", "benchmarks/speed", "benchmarks/speed/tasks/plan.md"]) {
  test(`an expanded factory with a prompt of its import's in ${file} is read as it is, as when a card's sub-issues start with it`, (t) => {
    const { folder } = strictOf(t, (factory) => {
      mkdirSync(path.dirname(path.join(factory, file)), { recursive: true });
      writeFileSync(path.join(factory, file), "Plan it.\n");
      swap(factory, "factory.yaml", "prompt: { file: stages/plan.md }", `prompt: { file: ${file} }`);
    });
    const plain = expanded(folder);
    assert.equal(readFactory(plain).steps.plan!.prompt, "Plan it.");
    assert.equal(expanded(plain), plain);
  });
}

test("a factory that imports nothing is told of its automations beside what else is wrong with it", (t) => {
  const folder = copyOfFactory(t);
  withKeys("hooks: []")(folder);
  automation("nightly", SCHEDULE)(folder);
  assert.throws(() => expanded(folder), (error) => {
    assert.ok(error instanceof FactoryError, String(error));
    assert.deepEqual(error.problems, ["factory.yaml: it has hooks, which hive can't run yet", isOn("nightly")]);
    return true;
  });
});

/** Each row is a routine's step with steps inside it, as its worker, its other keys and its start, and what is told of it beside an automation with a schedule. */
const INSIDE_ROUTINE: [what: string, worker: string, keys: string, start: string, ...problems: string[]][] = [
  ["nothing else wrong", "other", "", "read"],
  ["an agent that isn't there", "two", "", "read", "factory.yaml look: there is no agent two in workers/"],
  // It isn't told to put a key on a step inside, or to give a step another worker, since a routine can have no step there.
  ...["gates: { ok: { prompt: OK?, outputs: A yes. } }", "x-model: opus", "x-tests: first", "x-push: false"].map((key): [string, string, string, string] => [key, "other", `, ${key}`, "read"]),
  ["the blueprint's worker", "finder", "", "read"],
  ["an x-label on its start", "other", "", "[{ stage: read, when: Always., x-label: Bug }]"],
  ["two edges on its start", "other", "", "[{ stage: read, when: Now. }, { stage: read, when: Later. }]"],
  // Such a key is wrong on any step, so it is told here too.
  ["a key that hive doesn't know", "other", ", x-mya: edit", "read", "factory.yaml look: it has x-mya, which hive doesn't know. On a step with steps inside it, hive reads no key of its own"],
  [
    "a key that hive doesn't know on its start",
    "other",
    "",
    "[{ stage: read, when: Always., x-lable: Bug }]",
    "factory.yaml look start: its edge to read has x-lable, which hive doesn't know. On an edge of a start inside a step, hive reads only x-label, flat or under x-hive",
  ],
];
/** The blueprint of a routine whose step look has read inside it, with look's worker, its other keys and its start. */
const looking = (worker: string, keys: string, start: string) => `blueprint: { worker: finder, start: { to: look }, stages: { look: { worker: ${worker}, to: end${keys}, start: { to: ${start} }, stages: { read: { worker: finder, prompt: Read., to: end } } } } }\n`;
for (const [what, worker, keys, start, ...problems] of INSIDE_ROUTINE) {
  test(`a routine that imports nothing, with an automation with a schedule and steps inside its step, which has ${what}, gets no advice on those steps`, (t) => {
    const folder = copyOfRoutine(t);
    writeWorker(folder, "other", "description: Helps.", "You help.");
    writeFileSync(path.join(folder, "factory.yaml"), `schemaVersion: "0.2.0"\nname: Own\nrepositories: []\nworkerDefaults: { model: opus }\n${looking(worker, keys, start)}`);
    automation("nightly", SCHEDULE)(folder);
    assert.throws(() => readOwnRoutine(folder), (error) => {
      assert.ok(error instanceof FactoryError, String(error));
      assert.deepEqual(error.problems, [...problems, SCHEDULED]);
      return true;
    });
  });
}

/** Gives a factory or a routine the blueprint that `yaml` is, in place of its own. */
const withBlueprint = (yaml: string) => (folder: string) => {
  const file = path.join(folder, "factory.yaml");
  writeFileSync(file, readFileSync(file, "utf8").replace(/^blueprint:[^]*/m, () => yaml));
};

/** The problems of the factory or routine that `read` reads, with none when it can be used. */
function problemsIn(read: () => unknown): string[] {
  try {
    read();
    return [];
  } catch (error) {
    assert.ok(error instanceof FactoryError, String(error));
    return error.problems;
  }
}

const ONE_STEP = "factory.yaml look: it has steps inside it, and hive runs only one step, with none inside it, in a routine";
const NOT_ON_OUTER = "factory.yaml look: it has steps inside it, so no agent runs at it: put its x-model on a step inside it";
const ofImport = (sha: string) => [`imports/base.yaml: the factory in routines/dead-code of acme/parts at ${sha} can't be used:`, `imports/base.yaml: ${NOT_ON_OUTER}`];
/** Each row is where the steps inside the step of a routine that imports are from, the blueprint of its import, and its own, with none when it extends that. Then come the problems of the routine, those of the same folder as a factory, and whether hive keeps what the routine expands to. */
const INSIDE_IMPORTING: [what: string, shared: string | null, own: string | null, routine: (sha: string) => string[], factory: (sha: string) => string[], isKept: boolean][] = [
  ["that come from its import", looking("other", "", "read"), null, () => [ONE_STEP], () => [], true],
  // Only as a factory is it told to put the key on a step inside.
  ["of its own, in a step with x-model, and takes only its worker from its import", null, looking("other", ", x-model: opus", "read"), () => [ONE_STEP], () => [NOT_ON_OUTER], true],
  ["from the blueprint that its step extends", null, "blueprint: { worker: finder, start: { to: look }, stages: { look: { extends: base/dead-code, staffing: { foreman: other }, to: end } } }\n", () => [ONE_STEP], () => [], true],
  // What a routine imports is read as a factory.
  ["that come from its import, in a step with x-model", looking("other", ", x-model: opus", "read"), null, ofImport, ofImport, false],
];
for (const [what, shared, own, routine, factory, isKept] of INSIDE_IMPORTING) {
  test(`a routine that has steps inside its step ${what} has the same problems each time that it is read, and a factory of the same files has a factory's`, (t) => {
    const helper = (routine: string) => writeWorker(routine, "other", "description: Helps.", "You help.");
    const { folder, sha } = sharedRoutine(t, (routine) => {
      helper(routine);
      if (shared !== null) withBlueprint(shared)(routine);
    });
    helper(folder);
    if (own !== null) withBlueprint(own)(folder);
    const all = path.join(homedir(), ".hive/expanded");
    const records = () => (existsSync(all) ? readdirSync(all).filter((name) => name.endsWith(".json")) : []);
    /** How many folders and records there are once `read` has read it, and its problems. */
    const after = (read: () => unknown) => ({ problems: problemsIn(read), folders: kept().length, records: records().length });
    const forget = () => { for (const name of records()) rmSync(path.join(all, name)); };
    const asRoutine = () => readOwnRoutine(folder);
    const asFactory = () => expanded(folder);
    const [first, onRecord] = [after(asRoutine), after(asRoutine)];
    forget();
    const noRecord = after(asRoutine);
    const factoryOnRecord = after(asFactory);
    forget();
    const factoryNoRecord = after(asFactory);
    const there = isKept ? 1 : 0;
    const refused = { problems: routine(sha), folders: there, records: there };
    const recorded = factory(sha).length > 0 ? 0 : there; // One that is refused gets no record.
    const ofFactory = { problems: factory(sha), folders: there, records: recorded };
    assert.deepEqual(
      { first, onRecord, noRecord, factoryOnRecord, factoryNoRecord },
      { first: refused, onRecord: refused, noRecord: refused, factoryOnRecord: { ...ofFactory, records: there + recorded }, factoryNoRecord: ofFactory }, // Each has a record of its own, since a routine is refused more.
    );
  });
}

/** Each row is what became of the record of what a factory expanded to. */
const DAMAGED: [what: string, damage: (record: string) => void][] = [
  ["is cut short", (record) => writeFileSync(record, readFileSync(record, "utf8").slice(0, 20))],
  ["is empty", (record) => writeFileSync(record, "")],
  ["names another folder that is there", (record) => writeFileSync(record, '"../sources"')],
  ["holds no text", (record) => writeFileSync(record, "{}")],
  ["is closed", (record) => chmodSync(record, 0o000)],
  ["is a folder", (record) => { rmSync(record); mkdirSync(record); }],
];
for (const [what, damage] of DAMAGED) {
  test(`a factory whose record in ~/.hive/expanded ${what} is expanded again, to the same folder`, (t) => {
    const { folder } = strictOf(t);
    const plain = expanded(folder);
    const [record, ...more] = readdirSync(path.dirname(plain)).filter((name) => name.endsWith(".json"));
    assert.deepEqual(more, []);
    damage(path.join(path.dirname(plain), record!));
    assert.equal(expanded(folder), plain);
    assert.deepEqual(kept(), what === "is a folder" ? [path.basename(plain), record].sort() : [path.basename(plain)]);
  });
}

/** The record of the factory in `folder`, which cards go through and which has no skill of its own, beside the expanded `plain`: by the factory's own files and `records`, what the records of an older hive went by. It is named as this hive names one, or hive would never look at it, whatever its own records go by. */
function olderRecord(folder: string, records: string, plain: string): string {
  const files = createHash("sha256");
  for (const name of filesIn(folder)) {
    const bytes = readFileSync(path.join(folder, name));
    files.update(`${name}\0${bytes.length}\0`).update(bytes);
  }
  return path.join(path.dirname(plain), `${createHash("sha256").update(`${records} with servers\0${files.digest("hex")}`).digest("hex")}.json`);
}

test("the record of an older hive that these tests write is named as hive names its own, by another number", (t) => {
  const { folder } = strictOf(t);
  const plain = expanded(folder);
  const numbered = Array.from({ length: 1000 }, (_, records) => path.basename(olderRecord(folder, `${records}`, plain)));
  const [record, ...more] = readdirSync(path.dirname(plain)).filter((name) => name !== path.basename(plain));
  assert.deepEqual([numbered.includes(record!), more], [true, []], record);
});

/** Gives the harness of an import's workerDefaults another end. */
const harnessEnd = (end: string) => (factory: string) => swap(factory, "factory.yaml", 'model: "" }', end);

/** Each row is something in an import that an older hive let through and that doesn't go into the expanded factory, so that hive made the same one of an import without it: what the records of that hive went by, how the import gets it, and the problem. */
const LET_THROUGH: [what: string, records: string, change: (factory: string) => void, problem: string][] = [
  ["names a runner in workerDefaults", "1", harnessEnd('model: "" }\n  runner: big'), "factory.yaml workerDefaults: it names a runner, and hive runs every agent on this computer"],
  ["has harness.auth in workerDefaults", "3", harnessEnd('model: "", auth: { source: environment } }'), "factory.yaml workerDefaults: its harness has auth, which hive can't carry out yet"],
  ["has a wrong declaration in a worker that isn't selected", "4", (factory) => writeWorker(factory, "other", "description: Theirs.", "<slot/>"), "workers/other/worker.md: its tag <slot/> has no name"],
  ["has an x- key at its top that hive doesn't know", "12", withKeys("x-other: 1"), "factory.yaml: it has x-other, which hive doesn't know. At the top, hive reads only x-pulls and x-uses, flat or under x-hive, and only in a routine"],
  ["has x-may in workerDefaults", "14",harnessEnd('model: "" }\n  x-may: read'), "factory.yaml workerDefaults: it has x-may, which does nothing there. hive reads it only on a step, and not in a routine"],
  ["names a router as the model in workerDefaults", "17", harnessEnd("model: router:base/cheap }"), "factory.yaml workerDefaults: its model is a router, which hive can't read yet"],
  ["has a worker that isn't selected and requires a repo that the import doesn't have", "23",(factory) => writeWorker(factory, "other", "requiredRepos: [{ owner: acme, name: web }]", "Theirs."), "workers/other: its requiredRepos has acme/web, which the factory's repositories doesn't have"],
  ["has a worker that isn't selected and whose worker.md has no ---", "25", (factory) => { writeWorker(factory, "other", "", ""); writeFileSync(path.join(factory, "workers/other/worker.md"), "Theirs.\n"); }, "workers/other/worker.md: it must start with a line of --- and have a second one that ends its settings"],
  ["has a key under x-hive in workerDefaults", "26", harnessEnd('model: "" }\n  x-hive: { may: read }'), "factory.yaml workerDefaults: its x-hive has may, which hive doesn't know there"],
  ["overrides a worker in place", "30", overriding("workers/@more/reviewer"), ...noOverride("reviewer", "more")],
];

for (const [what, records, change, problem] of LET_THROUGH) {
  test(`a factory that an older hive expanded, whose import ${what}, is refused all the same`, (t) => {
    const { folder, commit } = strictOf(t);
    const plain = expanded(folder); // What the row adds doesn't go into it, so an older hive made the same one of an import with it.
    const sha = commit((work) => change(path.join(work, "factories/default")));
    strict(folder, sha);
    writeFileSync(olderRecord(folder, records, plain), JSON.stringify(path.basename(plain)));
    assert.throws(() => expanded(folder), (error) => {
      assert.ok(error instanceof FactoryError, String(error));
      assert.deepEqual(error.problems, [`imports/base.yaml: the factory in factories/default of acme/parts at ${sha} can't be used:`, `imports/base.yaml: ${problem}`]);
      return true;
    });
  });
}

test("a factory expands to the same folder again with neither the repo nor its fetched copy there, and to another when a prompt differs", (t) => {
  const { folder, repo, sources, commit, sha } = strictOf(t);
  const plain = expanded(folder);
  const other = commit((work) => writeFileSync(path.join(work, "factories/default/stages/plan.md"), "Plan it."));
  const differs = expanded(strict(path.join(tempFolder(t), "strict"), other));
  assert.notEqual(differs, plain);
  assert.equal(readFactory(differs).steps.plan!.prompt, "Plan it.");
  const twin = strict(path.join(tempFolder(t), "twin"), sha);
  writeFileSync(path.join(twin, "factory.yaml"), `# The same, but for this line.\n${extending()}`);
  assert.equal(expanded(twin), plain, "factories that expand to the same files share a folder");

  rmSync(repo, { recursive: true });
  rmSync(sources, { recursive: true });
  assert.equal(expanded(folder), plain);
  assert.equal(expanded(twin), plain);
  rmSync(plain, { recursive: true });
  assert.throws(() => expanded(folder), /imports\/base\.yaml: git couldn't fetch /, "with its folder gone too, it is made anew or not at all");
});

/** Gives back what `work` does, with `before` and `after` called around each read of a file by hive, given its path. */
function whileReading<T>(t: TestContext, { before, after }: { before?: (file: unknown) => void; after?: (file: unknown) => void }, work: () => T): T {
  const read = fs.readFileSync;
  const mocked = t.mock.method(fs, "readFileSync", (...args: Parameters<typeof read>) => {
    before?.(args[0]);
    const was = read(...args);
    after?.(args[0]);
    return was;
  });
  syncBuiltinESMExports(); // Or what imports it by its name keeps the real one.
  try {
    return work();
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
}

test("an import file that is deleted just before hive reads it is a problem of the factory, and isn't passed over", (t) => {
  const { folder } = strictOf(t);
  const file = path.join(folder, "imports/base.yaml");
  const before = (read: unknown) => read === file && rmSync(file, { force: true });
  assert.throws(() => whileReading(t, { before }, () => expanded(folder)), (error) => {
    assert.ok(error instanceof FactoryError, String(error));
    assert.deepEqual(error.problems, ["imports/base.yaml: it can't be read: it was just deleted"]);
    return true;
  });
});

/** Each row is a file of a factory that is saved anew just after hive has read it, given the SHA of a commit whose plan is "Plan it.", and what the factory has once that counts. */
const SAVED: [file: string, text: (sha: string) => string, has: (folder: string) => unknown, gives: unknown][] = [
  ["factory.yaml", () => extending().replace("Strict", "Stricter"), (folder) => readFactory(folder).name, "Stricter"],
  ["imports/base.yaml", (sha) => importing(sha), (folder) => readFactory(folder).steps.plan!.prompt, "Plan it."],
  ["workers/auditor/worker.md", () => "---\n---\nAudit it twice.", (folder) => readFactory(folder).agents.auditor!.prompt, "Audit it twice."],
  ["skills/tidy/SKILL.md", () => `${TIDY} Twice.`, (folder) => readFileSync(path.join(folder, "skills/tidy/SKILL.md"), "utf8"), `${TIDY} Twice.`],
];
for (const [file, text, has, gives] of SAVED) {
  test(`a factory whose ${file} is saved while hive expands it is expanded with that the next time`, (t) => {
    const { folder, commit } = strictOf(t);
    writeWorker(folder, "auditor", "description: Audits.", "Audit it.");
    withSkills("skills/tidy")(folder);
    const sha = commit((work) => writeFileSync(path.join(work, IN, "stages/plan.md"), "Plan it."));
    let saved = false;
    const after = (read: unknown) => {
      if (saved || read !== path.join(folder, file)) return;
      saved = true;
      writeFileSync(path.join(folder, file), text(sha));
    };
    const before = whileReading(t, { after }, () => expanded(folder));
    assert.ok(saved);
    assert.notDeepEqual(has(before), gives);
    assert.deepEqual(has(expanded(folder)), gives);
  });
}

test("a factory with no import file and no extends isn't expanded, and nothing is made in ~/.hive", (t) => {
  setEnv(t, "HOME", tempFolder(t));
  const folder = copyOfFactory(t);
  withImports(folder, { "notes.md": "Not an import." });
  assert.equal(expanded(folder), folder);
  assert.equal(existsSync(path.join(homedir(), ".hive")), false);
});

/** Each row is the settings that a local reviewer has beside its `extends`, those that the shared one gets in place of its own, and what differs in the reviewer that comes of it. */
const MERGED: [what: string, local: string, shared: string | null, gives: object][] = [
  ["a description", "description: Ours.", null, { description: "Ours." }],
  ["a model, over the shared one's harness", "model: haiku", "description: Theirs.\nworkerRole: review\nharness: { type: claude-code, model: opus }", { description: "Theirs.", model: "haiku" }],
  ["a harness, over the shared one's model", "harness: { model: haiku }", "description: Theirs.\nworkerRole: review\nmodel: opus", { description: "Theirs.", model: "haiku" }],
];
for (const [what, local, shared, gives] of MERGED) {
  test(`a local worker that extends the shared one of its name and has ${what} of its own keeps the rest, with its text in the shared one's slot`, (t) => {
    const { folder } = strictOf(t, (factory) => {
      if (shared !== null) writeWorker(factory, "reviewer", shared, "Theirs.");
      slotted("reviewer")(factory);
    });
    writeWorker(folder, "reviewer", `extends: base/reviewer\n${local}`, "Be strict.");
    const { agents, steps } = readFactory(expanded(folder));
    const before = shared === null ? readFactory(FACTORY).agents.reviewer! : { name: "reviewer", role: "review", prompt: "Theirs.", effort: "", secrets: [], mcpServers: {} };
    assert.deepEqual(agents.reviewer, { ...before, ...gives, prompt: `${before.prompt}\n\nBe strict.` });
    assert.equal(steps.review!.agent, "reviewer");
  });
}

const NPM = 'mcpServers: { npm: { command: npm-mcp, env: { TOKEN: "{{NPM_TOKEN}}" } } }';
/** Has the workerDefaults of a factory that extends have the secret NPM_TOKEN. */
const withSecret = (folder: string) => swap(folder, "factory.yaml", "workerDefaults: {", "workerDefaults: { secrets: [NPM_TOKEN],");
/** What the workers of a factory with that secret come to when its reviewer clears it and has the MCP server that uses it. */
const COMES_TO = ["workers/reviewer: its MCP server npm uses the secret NPM_TOKEN, which the worker doesn't have", "workers/foreman: no MCP server of it uses its secret NPM_TOKEN"];
/**
 * Each row is a factory with the secret NPM_TOKEN in its workerDefaults, whose own
 * reviewer has an MCP server that uses it: the other settings of that reviewer, the
 * problems, what else is changed in the factory, and the settings of the shared
 * reviewer, where these don't only clear the secrets. What a worker comes to is
 * told only where that is known, so in the first two alone.
 */
const SECRETS_OF: [what: string, own: string, problems: string[], change?: (folder: string) => void, shared?: string][] = [
  ["a worker that extends a shared one which clears the secrets", "extends: base/reviewer", COMES_TO],
  ["a worker that clears its secrets and extends a shared one with a secret that no server uses", "extends: base/reviewer\nsecrets: []", COMES_TO, undefined, "secrets: [OTHER]"],
  ["a worker that extends one which its import doesn't select", "extends: base/other", [`workers/reviewer: it extends base/other, and ${AT_BASE} doesn't select the worker other`]],
  ["a worker of a shared one's name that doesn't extend it", "secrets: []", [`workers/reviewer: ${AT_BASE} selects a worker of that name too`]],
  ["a worker that its schema refuses", "extends: base/reviewer\nshift: night", ["workers/reviewer/worker.md: must NOT have additional properties: shift"]],
  ["an override of a worker in place", "extends: base/reviewer", noOverride("foreman"), overriding("workers/@base/foreman")],
  ["a factory.yaml that its schema refuses", "extends: base/reviewer", ["factory.yaml: must NOT have additional properties: shift"], withKeys("shift: night")],
  ["an extends at its top that names nothing", "extends: base/reviewer", [`factory.yaml: it extends base/none, and ${AT_BASE} doesn't select the settings none`], withKeys("extends: base/none")],
  [
    "an import file with a problem",
    "extends: base/reviewer",
    ['imports/more.yaml: its source names "main", and hive fetches only a commit by its 40-character SHA, as in owner/repo@<sha>'],
    (folder) => void withImports(folder, { "more.yaml": importing("main") }),
  ],
];
for (const [what, own, problems, change, shared = "secrets: []"] of SECRETS_OF) {
  test(`a factory with a secret in workerDefaults, an MCP server of a worker that uses it, and ${what} is told what a worker comes to only where that is known`, (t) => {
    const { folder } = strictOf(t, (factory) => writeWorker(factory, "reviewer", `workerRole: review\n${shared}`, "Theirs."));
    withSecret(folder);
    writeWorker(folder, "reviewer", `${own}\n${NPM}`, "");
    change?.(folder);
    assert.deepEqual(problemsIn(() => expanded(folder)), problems);
  });
}

test("a factory can use an import that itself extends another and has a secret that no server uses", (t) => {
  const { folder } = chainOf(t, withSecret);
  assert.deepEqual(problemsIn(() => expanded(folder)), []);
});

/** An MCP server and the secret that it uses, as a level of a factory has them. */
const SERVED = { mcpServers: { docs: { command: "docs-mcp", env: { TOKEN: "{{DOCS_TOKEN}}" } } }, secrets: ["DOCS_TOKEN"] };
const SERVED_LINES = Object.entries(SERVED).map(([key, value]) => `${key}: ${JSON.stringify(value)}`);
/** Each row is where a shared routine has SERVED, how it gets that, where what is told of it is, whether the one that imports it gets the server, and what is changed in that one. */
const SERVED_BY: [where: string, put: (shared: string) => void, at: string, isTaken: boolean, own?: (folder: string) => void][] = [
  ["of the worker that an import gives", (shared) => swap(shared, "workers/finder/worker.md", "---\n", `---\n${SERVED_LINES.join("\n")}\n`), "workers/finder", true],
  ["in the workerDefaults of a settings block", (shared) => block(`workerDefaults: ${JSON.stringify({ model: "opus", ...SERVED })}`)(shared), "settings strict workerDefaults", true, (folder) => { topped(folder, FROM_BLOCK); selecting(folder); }],
  ["at the top of an import", withKeys(...SERVED_LINES), "factory.yaml", false],
  ["in the workerDefaults of an import", (shared) => swap(shared, "factory.yaml", "workerDefaults:\n", `workerDefaults:\n${SERVED_LINES.map((line) => `  ${line}\n`).join("")}`), "factory.yaml workerDefaults", false],
];
for (const [where, put, at, isTaken, own] of SERVED_BY) {
  test(`a factory ${isTaken ? "takes" : "can be used and doesn't get"} the MCP server ${where}, and a routine of the same files is refused for it, also right after the factory was expanded`, (t) => {
    const { folder, sha } = sharedRoutine(t, (shared) => {
      put(shared);
      if (isTaken) swap(shared, "factory.yaml", "to: end", "to: end\n      x-mcp: [docs]");
    });
    own?.(folder);
    const refusals = ["mcpServers", "secrets"].map((key) => `${BASE}: ${at}: it has ${key}, which hive can't give an agent yet`);
    const problems = [...(own === undefined ? [`${BASE}: the factory in routines/dead-code of acme/parts at ${sha} can't be used:`] : []), ...refusals];
    const asRoutine = () => problemsIn(() => readOwnRoutine(folder));
    assert.deepEqual(asRoutine(), problems);
    for (const when of ["the first time", "from its record"]) {
      const { agents, steps } = readFactory(expanded(folder));
      const { mcpServers, secrets } = agents.finder!;
      assert.deepEqual([{ mcpServers, secrets }, steps.find!.mcp], isTaken ? [SERVED, ["docs"]] : [{ mcpServers: {}, secrets: [] }, []], when);
      assert.deepEqual(asRoutine(), problems, `after the factory ${when}`);
    }
  });
}

/** Gives a factory the repo acme/web, and a reviewer that requires it. */
const requiringWeb = (factory: string) => {
  swap(factory, "factory.yaml", "repositories: []", "repositories: [{ owner: acme, name: web }]");
  writeWorker(factory, "reviewer", "workerRole: review\nrequiredRepos: [{ owner: acme, name: web }]", "Review it.");
};

test("a factory that has the repo which a worker of its import requires can take that worker", (t) => {
  const { folder } = strictOf(t, requiringWeb);
  swap(folder, "factory.yaml", "repositories: []", "repositories: [{ owner: acme, name: api }, { owner: acme, name: web }]");
  const plain = expanded(folder);
  assert.deepEqual(readFactory(plain).repos, ["acme/api", "acme/web"]);
  assert.match(readFileSync(path.join(plain, "workers/reviewer/worker.md"), "utf8"), /^requiredRepos:/m);
});

test("a local worker that extends a shared one under another name is a worker by itself, and one that extends nothing comes as it is", (t) => {
  const { folder, sha } = strictOf(t, slotted("reviewer"));
  writeWorker(folder, "auditor", "extends: base/reviewer", "Audit it.");
  writeWorker(folder, "helper", "description: Helps.", "Help.");
  withImports(folder, { "base.yaml": importing(sha, "default", "foreman, reviewer, reviewer") });
  const { agents, steps } = readFactory(expanded(folder));
  const { reviewer, foreman } = readFactory(FACTORY).agents;
  assert.deepEqual(agents, { auditor: { ...reviewer, name: "auditor", prompt: `${reviewer!.prompt}\n\nAudit it.` }, foreman, helper: { name: "helper", description: "Helps.", prompt: "Help.", model: "", effort: "", role: "custom", secrets: [], mcpServers: {} }, reviewer });
  assert.ok(Object.values(steps).every(({ agent }) => agent !== "auditor"));
});

test("a factory with a blueprint of its own can take only workers, from a repo with no path, and one that is excluded isn't selected", (t) => {
  const { commit } = sharedDefault(t);
  const sha = commit((work) => {
    for (const name of readdirSync(path.join(work, "factories/default"))) renameSync(path.join(work, "factories/default", name), path.join(work, name));
  });
  const folder = copyOfFactory(t);
  rmSync(path.join(folder, "workers/foreman"), { recursive: true });
  writeFileSync(path.join(folder, "stages/plan.md"), "Our plan.");
  withImports(folder, { "base.yml": `source: acme/parts@${sha}\nworkers: { include: [foreman, reviewer], exclude: [reviewer] }\n` });
  const plain = expanded(folder);
  const theirs = readFactory(FACTORY);
  assert.deepEqual(readFactory(plain), { ...theirs, steps: { ...theirs.steps, plan: { ...theirs.steps.plan, prompt: "Our plan." } } });
  assert.equal(existsSync(path.join(plain, "imports")), false);

  // Each is one of the factory's own files, which what it was expanded to before doesn't have.
  writeFileSync(path.join(folder, "stages/plan.md"), "Our next plan.");
  assert.equal(readFactory(expanded(folder)).steps.plan!.prompt, "Our next plan.");
  writeWorker(folder, "reviewer", "workerRole: review", "Be strict.");
  assert.equal(readFactory(expanded(folder)).agents.reviewer!.prompt, "Be strict.");
});

test("a stage's own keys of hive's come as the import has them", (t) => {
  const { folder } = strictOf(t, (factory) => {
    const file = path.join(flatten(factory), "factory.yaml");
    writeFileSync(file, readFileSync(file, "utf8").replace(/(\n {4}plan:\n[^]*?x-model: )opus/, "$1sonnet"));
  });
  const plain = expanded(folder);
  const { plan } = parse(readFileSync(path.join(plain, "factory.yaml"), "utf8")).blueprint.stages;
  assert.equal(plan["x-model"], "sonnet");
  assert.equal(plan.gates["approve-plan"]["x-label"], "Flow/approve-plan");
  assert.deepEqual([readFactory(plain).steps.plan!.model, readFactory(plain).steps.plan!.gates[0]!.label], ["sonnet", "Flow/approve-plan"]);
});

/** Each row is a worker as `staffing` names it, and its plain name. */
const STAFFED: [what: string, written: string, plain: string][] = [
  ["a worker of its own", "strict-reviewer", "strict-reviewer"],
  ["a worker of an import, by the import's alias", "base/foreman", "foreman"],
  ["a worker of an import, by its plain name", "foreman", "foreman"],
];
for (const [what, written, plain] of STAFFED) {
  test(`a factory can give a step of the blueprint that it extends to ${what}`, (t) => {
    const { folder } = strictOf(t);
    writeWorker(folder, "strict-reviewer", "workerRole: review", "Be strict.");
    staffing(`review: ${written}`)(folder);
    const made = expanded(folder);
    const { blueprint: theirs } = parse(readFileSync(path.join(FACTORY, "factory.yaml"), "utf8"));
    theirs.stages.review.worker = plain;
    assert.deepEqual(parse(readFileSync(path.join(made, "factory.yaml"), "utf8")).blueprint, theirs);
    assert.equal(readFactory(made).steps.review!.agent, plain);
  });
}

/** Takes `may` out of the x-hive of each stage of a factory but the one called `keep`, or only the blueprint's worker could have a stage whose `may` is edit or change. */
const withoutMay = (keep?: string) => (factory: string) => {
  const file = path.join(factory, "factory.yaml");
  const text = readFileSync(file, "utf8").replace(/^ {4}(\w+):.*\n(?: {6}.*\n)+/gm, (stage, name) => (name === keep ? stage : stage.replace(/^ {8}may:.*\n/m, "")));
  writeFileSync(file, text);
};

/** Has the worker `name` that the factory imports from `base` come with another `role`, through one of its own that extends it. */
function recast(folder: string, name: string, role: string): void {
  writeWorker(folder, name, `extends: base/${name}\nworkerRole: ${role}`, "");
}

/** Each row is what a factory has beside its `extends`, the blueprint's worker that it then has, the worker of each stage whose worker isn't that one, what is changed in the import first, and the workers that the factory then selects, where the shared foreman isn't one of them. */
const REPLACED: [what: string, changes: object, main: string, others: Record<string, string>, shared?: (factory: string) => void, selects?: string][] = [
  ["the blueprint's own worker", { workers: { foreman: "lead" } }, "lead", { review: "reviewer" }, undefined, "reviewer"],
  ["another worker, by the alias of an import", { workers: { reviewer: "base/foreman" } }, "foreman", {}],
  ["a worker that staffing gave a stage to", { staffing: { review: "foreman" }, workers: { foreman: "lead" } }, "lead", {}],
  [
    "a worker that staffing took a stage from",
    { staffing: { plan: "reviewer" }, workers: { foreman: "lead" } },
    "lead",
    { plan: "reviewer", review: "reviewer" },
    (factory) => {
      const file = path.join(factory, "factory.yaml");
      writeFileSync(file, readFileSync(file, "utf8").replace(/(\n {4}plan:\n[^]*?) {8}may: change\n/, "$1")); // Or only the blueprint's worker could have the stage.
    },
  ],
  [
    "the worker that staffing made the blueprint's own",
    { staffing: { foreman: "reviewer" }, workers: { reviewer: "lead" } },
    "lead",
    { research: "foreman", fast: "foreman", plan: "foreman", build: "foreman", qa: "foreman", pr: "foreman" },
    withoutMay(),
  ],
  [
    "the worker that was the blueprint's own before staffing",
    { staffing: { foreman: "lead" }, workers: { foreman: "reviewer" } },
    "lead",
    { research: "reviewer", fast: "reviewer", plan: "reviewer", build: "reviewer", review: "reviewer", qa: "reviewer", pr: "reviewer" },
    withoutMay(),
  ],
  ["each of two workers by the other", { workers: { foreman: "reviewer", reviewer: "foreman" } }, "reviewer", { review: "foreman" }],
];
for (const [what, changes, main, others, shared, selects] of REPLACED) {
  test(`a factory whose workers replace ${what} expands to one with its workers so changed, and nothing else`, (t) => {
    const { folder, sha } = strictOf(t, shared);
    writeWorker(folder, "lead", "description: Leads.", "Lead.");
    const before = parse(readFileSync(path.join(expanded(folder), "factory.yaml"), "utf8")).blueprint;
    if (main === "lead") writeWorker(folder, "lead", "description: Leads.\nworkerRole: foreman", "Lead.");
    if (main === "reviewer") recast(folder, "reviewer", "foreman");
    if (selects !== undefined) withImports(folder, { "base.yaml": importing(sha, "default", selects) });
    else if (main !== "foreman") recast(folder, "foreman", "custom");
    writeFileSync(path.join(folder, "factory.yaml"), stringify({ ...parse(extending()), blueprint: { extends: "base/default", ...changes } }));
    const plain = expanded(folder);
    before.worker = main;
    for (const [stage, was] of Object.entries<Record<string, unknown>>(before.stages)) was.worker = others[stage] ?? main;
    assert.deepEqual(parse(readFileSync(path.join(plain, "factory.yaml"), "utf8")).blueprint, before);
    const { mainAgent, steps } = readFactory(plain);
    assert.equal(mainAgent, main);
    for (const [stage, { agent }] of Object.entries(steps)) assert.equal(agent, others[stage] ?? main, stage);
  });
}

/** The gates of a blueprint's stages as factory.yaml has them, by the stage and then the gate, with no entry for a stage that has none. */
type Gates = Record<string, Record<string, Record<string, string | object>>>;

/** The one gate of the test factory, approve-plan of plan. */
const APPROVE = { prompt: "Approve the plan, or say what to change.", outputs: "Approved, or what to change.", when: "The card has the label approve-plan of the group Flow.", "x-label": "Flow/approve-plan" };
const { when: _when, "x-label": _label, ...ASKS_ALL } = APPROVE;
const SIGN_OFF = { prompt: "Sign it off.", outputs: "Signed off, or not." };

/** Each row is the gateOverrides of a factory, the gates that it then has, and what is changed in the import first. */
const GATES: [what: string, overrides: object, gates: Gates, shared?: (factory: string) => void][] = [
  ["an empty when", { plan: { "approve-plan": { when: "" } } }, { plan: { "approve-plan": ASKS_ALL } }],
  ["a when of only spaces", { plan: { "approve-plan": { when: "  " } } }, { plan: { "approve-plan": ASKS_ALL } }],
  ["a when with text", { plan: { "approve-plan": { when: "It is large." } } }, { plan: { "approve-plan": { ...APPROVE, when: "It is large." } } }],
  ["a prompt", { plan: { "approve-plan": { prompt: "Well?" } } }, { plan: { "approve-plan": { ...APPROVE, prompt: "Well?" } } }],
  ["an outputs", { plan: { "approve-plan": { outputs: "Yes or no." } } }, { plan: { "approve-plan": { ...APPROVE, outputs: "Yes or no." } } }],
  ["null for a stage's only gate", { plan: { "approve-plan": null } }, {}],
  ["an empty when for a gate with another tool's settings", { plan: { "approve-plan": { when: "" } } }, { plan: { "approve-plan": { ...ASKS_ALL, "x-warp": { team: "ours" } } } }, (factory) => swap(factory, "factory.yaml", "x-label: Flow/approve-plan }", "x-label: Flow/approve-plan, x-warp: { team: ours } }")],
  ["an empty when for a gate whose label is all that its x-hive has", { plan: { "approve-plan": { when: "" } } }, { plan: { "approve-plan": ASKS_ALL } }, (factory) => swap(factory, "factory.yaml", "x-label: Flow/approve-plan }", "x-hive: { label: Flow/approve-plan } }")],
  [
    "an empty when for one of two stages that share their gates by an anchor",
    { plan: { "approve-plan": { when: "" } } },
    { plan: { "approve-plan": ASKS_ALL }, build: { "approve-plan": APPROVE } },
    (factory) => {
      swap(factory, "factory.yaml", "      gates:  ", "      gates: &asks  ");
      swap(factory, "factory.yaml", "prompt: { file: stages/build.md }", "prompt: { file: stages/build.md }\n      gates: *asks");
    },
  ],
  [
    "an empty when for one of two gates that share their x-hive by an anchor",
    { plan: { "approve-plan": { when: "" } } },
    { plan: { "approve-plan": ASKS_ALL }, build: { "sign-off": { ...SIGN_OFF, "x-hive": { label: "Flow/approve-plan" } } } },
    (factory) => {
      swap(factory, "factory.yaml", "x-label: Flow/approve-plan }", "x-hive: &ours { label: Flow/approve-plan } }");
      swap(factory, "factory.yaml", "prompt: { file: stages/build.md }", `prompt: { file: stages/build.md }\n      gates: { sign-off: { prompt: ${SIGN_OFF.prompt}, outputs: "${SIGN_OFF.outputs}", x-hive: *ours } }`);
    },
  ],
  ["a new gate with a when beside the one there is", { plan: { "sign-off": { ...SIGN_OFF, when: "It is large." } } }, { plan: { "approve-plan": APPROVE, "sign-off": { ...SIGN_OFF, when: "It is large." } } }],
  ["a new gate with an empty when for a stage with none", { review: { "sign-off": { ...SIGN_OFF, when: "" } } }, { plan: { "approve-plan": APPROVE }, review: { "sign-off": SIGN_OFF } }],
];
for (const [what, gateOverrides, gates, shared] of GATES) {
  test(`a factory whose gateOverrides have ${what} expands to one with its gates so changed, and nothing else`, (t) => {
    const { folder } = strictOf(t, (factory) => { flatten(factory); shared?.(factory); });
    const before = parse(readFileSync(path.join(expanded(folder), "factory.yaml"), "utf8")).blueprint;
    writeFileSync(path.join(folder, "factory.yaml"), stringify({ ...parse(extending()), blueprint: { extends: "base/default", gateOverrides } }));
    const plain = expanded(folder);
    const { blueprint } = parse(readFileSync(path.join(plain, "factory.yaml"), "utf8"));
    for (const [stage, was] of Object.entries<Record<string, unknown>>(before.stages)) {
      delete was.gates;
      if (gates[stage] !== undefined) was.gates = gates[stage];
    }
    assert.deepEqual(blueprint, before);
    for (const [stage, { gates: read }] of Object.entries(readFactory(plain).steps)) {
      assert.deepEqual(read, Object.entries(gates[stage] ?? {}).map(([name, { prompt, outputs, when, "x-label": flat, "x-hive": ours }]) => {
        const label = flat ?? (ours as { label?: string } | undefined)?.label;
        return { name, prompt, outputs, ...(when === undefined ? {} : { when }), ...(label === undefined ? {} : { label }) };
      }));
    }
  });
}

const EXTRA = '<slot name="extra" description="More."/>';
const HOW = '<slot name="how">\n<default>\nWrite it well.\n</default>\n</slot>';
const LINK = '<choice name="link" default="alone">\n<when value="alone">\nPut nothing before it.\n</when>\n<when value="closes">\nPut `Closes` before it.\n</when>\n</choice>';

/** Puts `text` in the place of a stage's prompt file in a factory, for each of `texts`. */
const prompted = (texts: Record<string, string>) => (factory: string) => {
  for (const [stage, text] of Object.entries(texts)) writeFileSync(path.join(factory, `stages/${stage}.md`), text);
};
/** Gives plan the prompt that `yaml` is in a factory.yaml. */
const planPrompt = (yaml: string) => (factory: string) => swap(factory, "factory.yaml", "prompt: { file: stages/plan.md }", `prompt: ${yaml}`);
/** Finds a line that starts with a tag that declares a parameter. */
const TAGGED = /^\s*<\/?(slot|choice|when|default)\b/m;
/** The files of the expanded factory in `folder`, and each prompt in its factory.yaml, that still have a tag. */
function tagged(folder: string): string[] {
  const stages = stagesIn(parse(readFileSync(path.join(folder, "factory.yaml"), "utf8")).blueprint);
  const inline = stages.filter(({ stage: { prompt } }) => typeof prompt === "string" && TAGGED.test(prompt)).map(({ name }) => name);
  return [...filesIn(folder).filter((file) => TAGGED.test(readFileSync(path.join(folder, file), "utf8"))), ...inline];
}

/** Each row is what is in the shared factory, the params of the one that extends it, and the prompts of the steps that differ from the test factory's then. */
const FILLED: [what: string, shared: (factory: string) => void, params: object | undefined, prompts: Record<string, string>][] = [
  ["a string for a slot with a default", prompted({ plan: `One.\n${HOW}\nTwo.` }), { plan: { how: "Write it in British English." } }, { plan: "One.\nWrite it in British English.\nTwo." }],
  ["a text for a slot with none", prompted({ plan: `One.\n\n${EXTRA}\n\nTwo.` }), { plan: { extra: { text: "More." } } }, { plan: "One.\n\nMore.\n\nTwo." }],
  ["a value for a choice", prompted({ pr: `One.\n${LINK}\nTwo.` }), { pr: { link: "closes" } }, { pr: "One.\nPut `Closes` before it.\nTwo." }],
  ["a text for a choice, also one that is a value of it", prompted({ pr: `One.\n${LINK}\nTwo.` }), { pr: { link: { text: "closes" } } }, { pr: "One.\ncloses\nTwo." }],
  ["an empty text for a slot and for a choice", prompted({ plan: `One.\n\n${HOW}\n\nTwo.\n\n${LINK}\n\nThree.` }), { plan: { how: { text: "" }, link: { text: "" } } }, { plan: "One.\n\nTwo.\n\nThree." }],
  ["nothing at all", prompted({ plan: `One.\n${HOW}\n${LINK}\n${EXTRA}\nTwo.` }), undefined, { plan: "One.\nWrite it well.\nPut nothing before it.\nTwo." }],
  ["one parameter of three", prompted({ plan: `One.\n${HOW}\n${LINK}\n${EXTRA}\nTwo.`, pr: HOW }), { plan: { extra: "More." } }, { plan: "One.\nWrite it well.\nPut nothing before it.\nMore.\nTwo.", pr: "Write it well." }],
  ["a text of several lines for an indented tag", prompted({ plan: `- One.\n${HOW.replace(/^/gm, "  ")}\n- Two.` }), { plan: { how: "First.\n\n  - Second.\n\n" } }, { plan: "- One.\n  First.\n\n    - Second.\n- Two." }],
  ["a text of several lines for a prompt with line ends of Windows", prompted({ plan: `One.\n${HOW}\nTwo.`.replaceAll("\n", "\r\n") }), { plan: { how: "First.\nSecond." } }, { plan: "One.\r\nFirst.\r\nSecond.\r\nTwo." }],
  ["a slot of a prompt in factory.yaml", planPrompt(JSON.stringify(`One.\n${HOW}`)), { plan: { how: "Ours." } }, { plan: "One.\nOurs." }],
  ["nothing for a prompt in factory.yaml", planPrompt(JSON.stringify(`One.\n${HOW}`)), undefined, { plan: "One.\nWrite it well." }],
  ["nothing for a prompt in factory.yaml that is only a slot with no default", planPrompt(JSON.stringify(EXTRA)), undefined, { plan: "" }],
  [
    "nothing for such a prompt, beside steps whose prompts are where hive would put the empty one",
    (factory) => {
      planPrompt(JSON.stringify(EXTRA))(factory);
      for (const [stage, file] of [["build", "Empty.md"], ["qa", "empty-2.md/qa.md"]] as const) {
        swap(factory, "factory.yaml", `prompt: { file: stages/${stage}.md }`, `prompt: { file: ${file} }`);
        mkdirSync(path.dirname(path.join(factory, file)), { recursive: true });
        writeFileSync(path.join(factory, file), `Do ${stage}.`);
      }
    },
    undefined,
    { plan: "", build: "Do build.", qa: "Do qa." },
  ],
  [
    "a slot of one of two steps that share a file",
    (factory) => { planPrompt("{ file: ./stages/pr.md }")(factory); prompted({ pr: `One.\n${HOW}` })(factory); },
    { plan: { how: "Ours." } },
    { plan: "One.\nOurs.", pr: "One.\nWrite it well." },
  ],
  [
    "a slot of each of two steps that share a file",
    (factory) => { planPrompt("{ file: stages/pr.md }")(factory); prompted({ pr: `One.\n${HOW}` })(factory); },
    { plan: { how: "Ours." }, pr: { how: "Theirs." } },
    { plan: "One.\nOurs.", pr: "One.\nTheirs." },
  ],
];
for (const [what, shared, params, prompts] of FILLED) {
  test(`a factory whose params give ${what} expands to one with its prompts so filled, and no tag in them`, (t) => {
    const { folder } = strictOf(t, shared);
    writeFileSync(path.join(folder, "factory.yaml"), stringify({ ...parse(extending()), blueprint: { extends: "base/default", ...(params && { params }) } }));
    const plain = expanded(folder);
    const { steps } = readFactory(FACTORY);
    for (const [stage, prompt] of Object.entries(prompts)) steps[stage]!.prompt = prompt;
    assert.deepEqual(readFactory(plain).steps, steps);
    assert.deepEqual(tagged(plain), []);
    assert.doesNotMatch(readFileSync(path.join(plain, "factory.yaml"), "utf8"), /\bparams:/);
  });
}

test("a factory with a blueprint of its own that imports only workers expands to one with no tag in its prompts", (t) => {
  const { folder, sha } = strictOf(t);
  ownBlueprint((own) => {
    prompted({ plan: `One.\n${HOW}` })(own);
    swapped("prompt: { file: stages/pr.md }", `prompt: ${JSON.stringify(`Two.\n${LINK}`)}`)(own);
    swapped("prompt: { file: stages/qa.md }", `prompt: ${JSON.stringify(EXTRA)}`)(own);
  })(folder, sha);
  const plain = expanded(folder);
  assert.deepEqual(tagged(plain), []);
  const { plan, pr, qa } = readFactory(plain).steps;
  assert.deepEqual([plan!.prompt, pr!.prompt, qa!.prompt], ["One.\nWrite it well.", "Two.\nPut nothing before it.", ""]);
});

/** A stage as a factory.yaml has it. */
type Stage = Record<string, unknown> & { stages: Stages };
type Stages = Record<string, Stage>;

/** Has `change` change the blueprint in the factory.yaml of a factory. One object that it puts in two places is there once, with a YAML alias to it. */
const reshaped = (change: (blueprint: Stage) => void) => (factory: string) => {
  const file = path.join(factory, "factory.yaml");
  const spec = parse(readFileSync(file, "utf8"));
  change(spec.blueprint);
  writeFileSync(file, stringify(spec));
};

/** Makes the factory of nested, whose ship has build and check inside it, with each prompt in a file. */
function nestedInFiles(folder: string): void {
  nested(folder, NESTED.replace(/prompt: (\w+) it\./g, (_, verb: string) => `prompt: { file: stages/${verb.toLowerCase()}.md }`));
  mkdirSync(path.join(folder, "stages"));
  prompted({ triage: "Triage it.", build: "Build it.", check: "Check it.", release: "Release it." })(folder);
}

/** A factory that extends the one of nestedInFiles, as `change` changes that, with all of its workers and a worker strict of its own. `theirs` is the shared one, once it is fetched. */
function overNested(t: TestContext, change: (factory: string) => void = () => {}) {
  const { folder, sha } = strictOf(t, (factory) => {
    nestedInFiles(factory);
    change(factory);
  });
  withImports(folder, { "base.yaml": importing(sha, "default", "lead, shipper, checker, tester") });
  writeWorker(folder, "strict", "workerRole: review", "Be strict.");
  return { folder, sha, theirs: importedAt(sha) };
}

/** Each row is what a factory has beside its `extends`, what then differs in the shared blueprint, the prompts of the steps that differ, and what is changed in the import first. */
const INNER: [what: string, changes: object, differs: (stages: Stages) => void, prompts: Record<string, string>, shared?: (factory: string) => void][] = [
  ["staffing of a step inside another", { staffing: { check: "strict" } }, ({ ship }) => { ship!.stages.check!.worker = "strict"; }, {}],
  ["staffing of a step with steps inside it", { staffing: { ship: "strict" } }, ({ ship }) => { ship!.worker = "strict"; }, {}],
  ["workers for both", { workers: { shipper: "strict", checker: "tester" } }, ({ ship }) => { ship!.worker = "strict"; ship!.stages.check!.worker = "tester"; }, {}],
  ["staffing of both a step and one inside it", { staffing: { ship: "strict", check: "tester" } }, ({ ship }) => { ship!.worker = "strict"; ship!.stages.check!.worker = "tester"; }, {}],
  ["gateOverrides", { gateOverrides: { check: { "sign-off": SIGN_OFF } } }, ({ ship }) => { ship!.stages.check!.gates = { "sign-off": SIGN_OFF }; }, {}],
  ["params", { params: { check: { how: "Ours." } } }, () => {}, { check: "Ours." }, prompted({ check: HOW })],
  [
    "params, whose file a step outside has too",
    { params: { check: { how: "Ours." } } },
    ({ ship }) => { ship!.stages.check!.prompt = "Ours.\n"; },
    { check: "Ours.", release: "Write it well." },
    (factory) => { swap(factory, "factory.yaml", "stages/release.md", "stages/check.md"); prompted({ check: HOW })(factory); },
  ],
  [
    "nothing, and an inner prompt that is only a slot with no default",
    {},
    ({ ship }) => { ship!.stages.check!.prompt = { file: "empty.md" }; },
    { check: "" },
    (factory) => swap(factory, "factory.yaml", "{ file: stages/check.md }", JSON.stringify(EXTRA)),
  ],
  [
    "all but workers, for one of two inner steps that are one by an alias",
    { staffing: { check: "strict" }, gateOverrides: { check: { "sign-off": SIGN_OFF } }, params: { check: { how: "Ours." } } },
    ({ ship }) => { ship!.stages.check = { ...ship!.stages.check!, worker: "strict", gates: { "sign-off": SIGN_OFF }, prompt: "Ours.\n" }; },
    { check: "Ours.", again: "Write it well." },
    (factory) => { reshaped(({ stages: { ship } }) => { ship!.stages.again = ship!.stages.check!; })(factory); prompted({ check: HOW })(factory); },
  ],
  [
    "all of them, for a step two levels down",
    { staffing: { check: "tester" }, workers: { tester: "strict" }, gateOverrides: { check: { "sign-off": SIGN_OFF } }, params: { check: { how: "Ours." } } },
    ({ ship }) => {
      ship!.stages.verify!.worker = "strict";
      Object.assign(ship!.stages.verify!.stages.check!, { worker: "strict", gates: { "sign-off": SIGN_OFF } });
    },
    { check: "Ours." },
    (factory) => {
      reshaped(({ stages: { ship } }) => {
        const { build, check } = ship!.stages;
        ship!.stages = { build: { ...build!, to: "verify" }, verify: { worker: "tester", start: { to: "check" }, stages: { check: { ...check!, to: "end" } }, to: "end" } as unknown as Stage };
      })(factory);
      prompted({ check: HOW })(factory);
    },
  ],
];
for (const [what, changes, differs, prompts, shared] of INNER) {
  test(`a factory that extends one with steps inside a step reaches those by ${what}, and changes nothing else`, (t) => {
    const { folder, theirs } = overNested(t, shared);
    writeFileSync(path.join(folder, "factory.yaml"), stringify({ ...parse(extending()), blueprint: { extends: "base/default", ...changes } }));
    const plain = expanded(folder);
    const { blueprint } = parse(stringify(parse(readFileSync(path.join(theirs, "factory.yaml"), "utf8")), { aliasDuplicateObjects: false }));
    differs(blueprint.stages);
    assert.deepEqual(parse(readFileSync(path.join(plain, "factory.yaml"), "utf8")).blueprint, blueprint);
    const promptsIn = (factory: string) => Object.fromEntries(Object.values(readFactory(factory).steps).map(({ name, prompt }) => [name, prompt]));
    assert.deepEqual(promptsIn(plain), { ...promptsIn(theirs), ...prompts });
    assert.deepEqual(tagged(plain), []);
  });
}

/** Makes a factory in `folder`, or changes the one there, with the YAML `blueprint`, `files` by their paths, and `workers`, of which `lead` is a foreman. */
function madeOf(folder: string, blueprint: string, files: Record<string, string>, workers: string[]): void {
  mkdirSync(folder, { recursive: true });
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
    writeFileSync(path.join(folder, file), text);
  }
  for (const worker of workers) writeWorker(folder, worker, `description: Works.${worker === "lead" ? "\nworkerRole: foreman" : ""}`, `You are the ${worker}.`);
  writeFileSync(path.join(folder, "factory.yaml"), extending().replace(/^blueprint.*$/m, () => blueprint));
}

/** A shared blueprint of two steps that only read, with the start that `start` is and the file of read's prompt. */
const checks = (start = "read", file = "stages/read.md") =>
  `blueprint: { worker: auditor, start: { to: ${start} }, stages: { read: { worker: auditor, prompt: { file: ${file} }, to: count }, count: { worker: counter, prompt: { file: stages/count.md }, to: end } } }`;
/** Makes a factory of `checks` in `folder`. */
function checksFactory(folder: string): void {
  madeOf(folder, checks(), { "stages/read.md": "Read it.", "stages/count.md": "Count it." }, ["auditor", "counter"]);
}

/** A blueprint of triage, then `stages`, whose first is `first` and whose last goes to release. */
const around = (stages: string, first = "checks") =>
  `blueprint: { worker: lead, start: { to: triage }, stages: { triage: { worker: lead, prompt: { file: stages/triage.md }, to: "${first}" }, ${stages}, release: { worker: lead, prompt: Release it., to: end } } }`;
const CHECKS_STEP = "checks: { extends: base/checks, to: release }";

/**
 * A factory of `blueprint`, with `files` beside its stages/triage.md, whose
 * import `base` is of factories/checks of the repo, a factory of `checks`.
 * `change` changes the repo's factories/ first, given the commit before that. A
 * folder there that is named in `also` is imported too, under its own name, with
 * the workers that it has there.
 */
function stepOf(t: TestContext, blueprint: string, { files = {}, change, also = {}, from = "checks", workers = "auditor, counter" }: Steps = {}): string {
  const { commit } = sharedRepo(t);
  const first = commit((work) => checksFactory(path.join(work, "factories/checks")));
  const sha = change === undefined ? first : commit((work) => change(path.join(work, "factories"), first));
  const folder = path.join(tempFolder(t), "outer");
  madeOf(folder, blueprint, { "stages/triage.md": "Triage it.", ...files }, ["lead", "shipper"]);
  const more = Object.entries(also).map(([name, its]) => [`${name}.yaml`, importing(sha, name, its, `factories/${name}`)]);
  return withImports(folder, { "base.yaml": importing(sha, from, workers, `factories/${from}`), ...Object.fromEntries(more) });
}
interface Steps {
  files?: Record<string, string>;
  change?: (factories: string, first: string) => void;
  also?: Record<string, string>;
  /** The folder in factories/ that `base` is of, when that isn't checks. */
  from?: string;
  /** The workers that `base` selects, when they aren't those of checks. */
  workers?: string;
  /** The file of the expanded factory that the import's prompt of read is in, where the test checks that. */
  readIn?: string;
}

type Seen = [step: string, agent: string, prompt: string, next: string];
const TRIAGE: Seen = ["triage", "lead", "Triage it.", "read"];
const READ: Seen = ["read", "auditor", "Read it.", "count"];
const COUNT: Seen = ["count", "counter", "Count it.", "release"];
const RELEASE: Seen = ["release", "lead", "Release it.", "end"];
/** Has the factory in factories/`name` import that of factories/checks at `first`. */
const importsChecks = (factories: string, name: string, first: string) => withImports(path.join(factories, name), { "more.yaml": importing(first, "checks", "auditor, counter", "factories/checks") });

/** Each row is a factory with a step that extends, and the steps that it then has. */
const STEPPED: [what: string, blueprint: string, more: Steps, steps: Seen[]][] = [
  ["inside a step of its own", around("ship: { worker: shipper, start: { to: checks }, stages: { checks: { extends: base/checks, to: end } }, to: release }", "ship"), {}, [TRIAGE, READ, COUNT, RELEASE]],
  [
    "beside another and a step of its own, whose prompts are all in files of one path",
    around("mine: { worker: lead, prompt: { file: stages/read.md }, to: checks }, checks: { extends: base/checks, to: again }, again: { extends: peeks/peeks, to: release }", "mine"),
    {
      files: { "stages/read.md": "Read mine." },
      change: (factories) => madeOf(path.join(factories, "peeks"), "blueprint: { worker: peeker, start: { to: peek }, stages: { peek: { worker: peeker, prompt: { file: stages/read.md }, to: end } } }", { "stages/read.md": "Peek." }, ["peeker"]),
      also: { peeks: "peeker" },
    },
    [["triage", "lead", "Triage it.", "mine"], ["mine", "lead", "Read mine.", "read"], READ, ["count", "counter", "Count it.", "peek"], ["peek", "peeker", "Peek.", "release"], RELEASE],
  ],
  [
    "beside one of its own whose prompt is where hive would put the import's, in other capitals",
    around(`mine: { worker: lead, prompt: { file: Extended/1/stages/read.md }, to: checks }, ${CHECKS_STEP}`, "mine"),
    { files: { "Extended/1/stages/read.md": "Read mine." }, readIn: "extended-2/1/stages/read.md" }, // Named, since on Linux the two would be two files in any case.
    [["triage", "lead", "Triage it.", "mine"], ["mine", "lead", "Read mine.", "read"], READ, COUNT, RELEASE],
  ],
  [
    "called .., beside one of its own whose prompt has the path of the import's",
    around('mine: { worker: lead, prompt: { file: stages/read.md }, to: ".." }, "..": { extends: base/checks, to: release }', "mine"),
    { files: { "stages/read.md": "Read mine." }, readIn: "extended/1/stages/read.md" },
    [["triage", "lead", "Triage it.", "mine"], ["mine", "lead", "Read mine.", "read"], READ, COUNT, RELEASE],
  ],
  [
    "and an import whose prompt declares a parameter",
    around(CHECKS_STEP),
    { change: (factories) => writeFileSync(path.join(factories, "checks/stages/read.md"), `One.\n${HOW}`) },
    [TRIAGE, ["read", "auditor", "One.\nWrite it well.", "count"], COUNT, RELEASE],
  ],
  [
    "and an import whose prompt is where a blueprint's could not be",
    around(CHECKS_STEP),
    { change: (factories) => madeOf(path.join(factories, "checks"), checks("read", "imports/read.md"), { "imports/read.md": "Read there." }, []) },
    [TRIAGE, ["read", "auditor", "Read there.", "count"], COUNT, RELEASE],
  ],
  [
    "and an import whose start goes by a label",
    around(CHECKS_STEP),
    { change: (factories) => madeOf(path.join(factories, "checks"), checks("[{ stage: count, when: Fast., x-label: Flow/fast }, { stage: read, when: Any other. }]"), {}, []) },
    [["triage", "lead", "Triage it.", "count by Flow/fast, read"], READ, COUNT, RELEASE],
  ],
  [
    "and an import whose blueprint extends",
    around("checks: { extends: base/strict, to: release }"),
    {
      change: (factories, first) => {
        madeOf(path.join(factories, "strict"), "blueprint: { extends: more/checks }", {}, []);
        importsChecks(factories, "strict", first);
      },
      from: "strict",
    },
    [TRIAGE, READ, COUNT, RELEASE],
  ],
  [
    "and an import with a step that extends",
    around("checks: { extends: base/both, to: release }"),
    {
      change: (factories, first) => {
        madeOf(path.join(factories, "both"), "blueprint: { worker: tester, start: { to: inner }, stages: { inner: { extends: more/checks, to: test }, test: { worker: tester, prompt: { file: stages/read.md }, to: end } } }", { "stages/read.md": `Test it.\n${HOW}` }, ["tester"]);
        importsChecks(factories, "both", first);
      },
      from: "both",
      workers: "auditor, counter, tester",
    },
    [TRIAGE, READ, ["count", "counter", "Count it.", "test"], ["test", "tester", "Test it.\nWrite it well.", "release"], RELEASE],
  ],
];
for (const [what, blueprint, more, steps] of STEPPED) {
  test(`a factory can have a step that extends ${what}, and each step has its own prompt`, (t) => {
    const folder = stepOf(t, blueprint, more);
    const plain = expanded(folder);
    const read = Object.values(readFactory(plain).steps).map(({ name, agent, prompt, next }): Seen => [
      name,
      agent,
      prompt,
      next.flatMap(({ step, labelled = [] }) => [...labelled.map((way) => `${way.step} by ${way.labels.join()}`), step]).join(", "),
    ]);
    assert.deepEqual(read, steps);
    if (more.readIn !== undefined) assert.equal(readFileSync(path.join(plain, more.readIn), "utf8"), "Read it.");
    assert.deepEqual(tagged(plain), []);
    assert.doesNotMatch(readFileSync(path.join(plain, "factory.yaml"), "utf8"), /\bextends:/);
  });
}

test("hive expand prints a factory whose step extends with the import's worker, start and steps in that step, and hive show lists them between its own", (t) => {
  const folder = stepOf(t, around("checks: { extends: base/checks, inputs: The change., to: release }"), { change: (factories) => withKeys("x-pulls: 3")(path.join(factories, "checks")) });
  const { status, stdout, stderr } = hive(folder, "expand", folder);
  assert.deepEqual([status, stderr], [0, ""]);
  const [files, printed] = [stdout.slice(0, stdout.indexOf("\n\n")), stdout.slice(stdout.indexOf("\n\n") + 2)];
  const names = ["extended/1/stages/count.md", "extended/1/stages/read.md", "factory.yaml", "stages/triage.md", ...["auditor", "counter", "lead", "shipper"].map((name) => `workers/${name}/worker.md`)];
  assert.deepEqual(files.split("\n").slice(1), names.map((name) => `  ${name}`));
  const { blueprint: expected } = parse(around(`checks: { inputs: The change., to: release, ${checks("read", "extended/1/stages/read.md").replace("stages/count.md", "extended/1/stages/count.md").replace(/^blueprint: \{ | \}$/g, "")} }`));
  assert.deepEqual(parse(printed), { ...parse(extending()), blueprint: expected });
  const shown = hive(folder, "show", folder);
  assert.deepEqual([shown.status, shown.stderr], [0, ""]);
  assert.deepEqual(shown.stdout.split("\n").filter((line) => /^\w+ \(/.test(line)), [
    "triage (lead, the main agent)",
    "read (auditor, carries on its session within checks)",
    "count (counter, a fresh session)",
    "release (lead, the main agent)",
  ]);
});

/** A blueprint whose step `checks` extends base/checks with `keys` beside that, or with `isInside`, the same in a step ship. A step before it and one after it that extends peeks/peeks have the worker auditor too. */
const changing = (keys: object, isInside: boolean) => {
  const step = (to: string) => `checks: ${JSON.stringify({ extends: "base/checks", ...keys, to })}`;
  const checking = isInside ? `ship: { worker: shipper, start: { to: checks }, stages: { ${step("end")} }, to: again }` : step("again");
  return around(`mine: { worker: auditor, prompt: Mine., to: ${isInside ? "ship" : "checks"} }, ${checking}, again: { extends: peeks/peeks, to: release }`, "mine");
};
/** Each row is what a step that extends has beside that, what then differs in that step once it is expanded, the prompts that differ, and whether the step is inside another. */
const CHANGED: [what: string, keys: object, differs: (checks: Stage) => void, prompts: Record<string, string>, isInside?: boolean][] = [
  ["staffing", { staffing: { read: "counter" } }, ({ stages }) => { stages.read!.worker = "counter"; }, {}],
  ["staffing.foreman", { staffing: { foreman: "shipper" } }, (checks) => { checks.worker = "shipper"; }, {}],
  ["workers", { workers: { auditor: "base/counter" } }, (checks) => { checks.worker = "counter"; checks.stages.read!.worker = "counter"; }, {}],
  ["gateOverrides", { gateOverrides: { count: { "sign-off": SIGN_OFF } } }, ({ stages }) => { stages.count!.gates = { "sign-off": SIGN_OFF }; }, {}],
  ["params", { params: { read: { how: "Ours." } } }, () => {}, { read: "One.\nOurs." }],
  [
    "all four",
    { staffing: { read: "counter" }, workers: { counter: "shipper" }, gateOverrides: { count: { "sign-off": SIGN_OFF } }, params: { read: { how: "Ours." } } },
    ({ stages }) => { Object.assign(stages.read!, { worker: "shipper" }); Object.assign(stages.count!, { worker: "shipper", gates: { "sign-off": SIGN_OFF } }); },
    { read: "One.\nOurs." },
    true,
  ],
];
for (const [what, keys, differs, prompts, isInside = false] of CHANGED) {
  test(`a step${isInside ? " inside another" : ""} that extends can change what it brings with ${what}, and nothing else changes`, (t) => {
    const folder = stepOf(t, changing({}, isInside), {
      change: (factories) => {
        writeFileSync(path.join(factories, "checks/stages/read.md"), `One.\n${HOW}`);
        madeOf(path.join(factories, "peeks"), "blueprint: { worker: auditor, start: { to: peek }, stages: { peek: { worker: auditor, prompt: Peek., to: glance }, glance: { worker: peeker, prompt: Glance., to: end } } }", {}, ["auditor", "peeker"]);
      },
      also: { peeks: "peeker" },
    });
    const read = () => {
      const plain = expanded(folder);
      const { blueprint } = parse(readFileSync(path.join(plain, "factory.yaml"), "utf8")) as { blueprint: Stage };
      return { plain, blueprint, prompts: Object.fromEntries(Object.values(readFactory(plain).steps).map(({ name, prompt }) => [name, prompt])) };
    };
    const before = read();
    differs((isInside ? before.blueprint.stages.ship! : before.blueprint).stages.checks!);
    madeOf(folder, changing(keys, isInside), {}, []);
    const after = read();
    assert.deepEqual(after.blueprint, before.blueprint);
    assert.deepEqual(after.prompts, { ...before.prompts, ...prompts });
    assert.deepEqual(tagged(after.plain), []);
  });
}

test("hive show lists the steps of a shared blueprint that change files between a factory's own, once staffing.foreman gives the step that extends it a worker of its own", (t) => {
  const { sha } = sharedDefault(t);
  const folder = path.join(tempFolder(t), "outer");
  const blueprint = `blueprint:
  worker: foreman               # the one imported from base
  start: { to: triage }
  stages:
    triage: { worker: foreman, prompt: { file: stages/triage.md }, to: ship }
    ship:
      extends: base/default
      staffing: { foreman: shepherd }
      to: release
    release: { worker: foreman, prompt: { file: stages/release.md }, to: end }`;
  madeOf(folder, blueprint, { "stages/triage.md": "Triage it.", "stages/release.md": "Release it." }, ["shepherd"]);
  withImports(folder, { "base.yaml": importing(sha) });
  const { status, stdout, stderr } = hive(folder, "show", folder);
  assert.deepEqual([status, stderr], [0, ""]);
  assert.deepEqual(stdout.split("\n").filter((line) => /^\w+ \(/.test(line)), [
    ...["triage", "research", "fast", "plan", "build"].map((name) => `${name} (foreman, the main agent)`),
    "review (reviewer, a fresh session)",
    ...["qa", "pr", "release"].map((name) => `${name} (foreman, the main agent)`),
  ]);
  assert.match(stdout.split("\n\n").find((step) => step.startsWith("pr ("))!, /^ {2}then release: /m);
});

/** Has the reviewer of a factory be one with `text`. */
const reviewing = (text: string) => (factory: string) => writeWorker(factory, "reviewer", "workerRole: review", text);

/** Each row is what is in the shared reviewer, the params and the text of the one that extends it, and the prompt that this one then has. */
const WORKER_FILLED: [what: string, shared: string, params: object | undefined, text: string, prompt: string][] = [
  ["a string for a slot", `One.\n${HOW}\nTwo.`, { how: "Write it in British English." }, "", "One.\nWrite it in British English.\nTwo."],
  ["a text for a slot", `One.\n\n${EXTRA}\n\nTwo.`, { extra: { text: "More." } }, "", "One.\n\nMore.\n\nTwo."],
  ["a value for a choice", `One.\n${LINK}\nTwo.`, { link: "closes" }, "", "One.\nPut `Closes` before it.\nTwo."],
  ["a text for a choice", `One.\n${LINK}\nTwo.`, { link: { text: "closes" } }, "", "One.\ncloses\nTwo."],
  ["nothing at all", `One.\n${HOW}\n${LINK}\n${SLOT}\nTwo.`, undefined, "", "One.\nWrite it well.\nPut nothing before it.\nTwo."],
  ["nothing for additional_instructions, which has a default", `One.\n\n${HOW.replace("how", "additional_instructions")}`, undefined, "", "One.\n\nWrite it well."],
  ["additional_instructions, with no text of its own", `One.\n\n${SLOT}\n\nTwo.`, { additional_instructions: "Be kind." }, "", "One.\n\nBe kind.\n\nTwo."],
  ["nothing, and has a text of its own", `One.\n\n${SLOT}\n\nTwo.`, undefined, "Be strict.\n\nBe quick.", "One.\n\nBe strict.\n\nBe quick.\n\nTwo."],
  ["additional_instructions and a slot, and has a text of its own", `One.\n${HOW}\n\n${SLOT}\n\nTwo.`, { how: "Ours.", additional_instructions: "Be kind." }, "Be strict.", "One.\nOurs.\n\nBe strict.\n\nTwo."],
  ["nothing for a choice additional_instructions, and has a text of its own", `One.\n${LINK.replace("link", "additional_instructions")}\nTwo.`, undefined, "Be strict.", "One.\nBe strict.\nTwo."],
];
for (const [what, shared, params, text, prompt] of WORKER_FILLED) {
  test(`a worker that extends a shared one and whose params give ${what} has its prompt so filled, and no tag or params`, (t) => {
    const { folder } = strictOf(t, reviewing(shared));
    writeWorker(folder, "reviewer", stringify({ extends: "base/reviewer", ...(params && { params }) }).trimEnd(), text);
    const plain = expanded(folder);
    assert.equal(readFactory(plain).agents.reviewer!.prompt, prompt);
    assert.equal(readFileSync(path.join(plain, "workers/reviewer/worker.md"), "utf8"), `---\nworkerRole: review\n---\n${prompt}\n`);
  });
}

/** Each row is something that an older hive made otherwise of the same files: what its records went by, the shared factory, the change to the one that extends it, the file that differs, and what that hive had in it, given what it has now, or null when it had no such file. */
const OLDER: [what: string, records: string, shared: (factory: string) => void, local: (folder: string) => void, file: string, old: (now: string) => string | null][] = [
  ["the tags left in its prompts", "6", prompted({ plan: HOW }), () => {}, "stages/plan.md", () => HOW],
  ["a worker's own text after the shared one's", "7", reviewing(`One.\n\n${SLOT}\n\nTwo.`), (folder) => writeWorker(folder, "reviewer", "extends: base/reviewer", "Be strict."), "workers/reviewer/worker.md", () => `---\nworkerRole: review\n---\nOne.\n\n${SLOT}\n\nTwo.\n\nBe strict.\n`],
  ["no x-pulls of its import's", "8", withKeys("x-pulls: 3"), () => {}, "factory.yaml", (now) => now.replace("x-pulls: 3\n", "")],
  ["a prompt of its import's where a skill would be", "38", (factory) => planIn("skills/tidy/SKILL.md")(factory), () => {}, "factory.yaml", (now) => now.replace("extended/skills/tidy/SKILL.md", "skills/tidy/SKILL.md")],
  ["no skill of a worker of its import's", "39", withSkills("workers/reviewer/skills/tidy"), () => {}, "workers/reviewer/skills/tidy/SKILL.md", () => null],
];
for (const [what, records, shared, local, file, was] of OLDER) {
  test(`a factory that an older hive expanded with ${what} is expanded anew`, (t) => {
    const { folder } = strictOf(t, shared);
    local(folder);
    const plain = expanded(folder);
    const old = path.join(path.dirname(plain), "0".repeat(64));
    cpSync(plain, old, { recursive: true });
    const now = readFileSync(path.join(plain, file), "utf8");
    const before = was(now);
    assert.notEqual(before, now);
    if (before === null) rmSync(path.join(old, file));
    else writeFileSync(path.join(old, file), before);
    for (const name of readdirSync(path.dirname(plain))) if (name.endsWith(".json")) rmSync(path.join(path.dirname(plain), name));
    writeFileSync(olderRecord(folder, records, plain), JSON.stringify(path.basename(old)));
    assert.equal(expanded(folder), plain);
    assert.deepEqual(tagged(plain), []);
  });
}

/** What is wrong with a factory: `shared` changes the folder that it imports, and `local` its own, given the commit. `local` gives back a folder that it closed, for the test to open again. `skip` is as TWO_NAMES_ARE_ONE has it. */
interface Wrong {
  shared?: (factory: string) => void;
  local?: (folder: string, sha: string) => string | void;
  problems: (sha: string, folder: string) => string[];
  skip?: string | false;
}

const BASE = "imports/base.yaml";
const IN = "factories/default";
/** The problems of the factory that the import of `sha` is of, when that one imports or extends something itself. */
const inner = (sha: string, ...problems: string[]) => problems.map((problem) => `${BASE}: acme/parts at ${sha}: ${problem}`);
const isLink = (file: string) => [`${BASE}: ${file} in ${IN} is a link, and hive takes only files`];

/** Puts a link in the place of `file` of the factory in `folder`, to the same thing outside it. */
function linked(folder: string, file: string): void {
  const [from, to] = [path.join(folder, file), path.join(folder, "..", `outside-${path.basename(file)}`)];
  renameSync(from, to);
  symlinkSync(to, from);
}

const write = (file: string, text: string) => (folder: string) => writeFileSync(path.join(folder, file), text);
/** Has the SKILL.md in the folder `at` of a factory be a link to its folder `to`. */
const skillLinkedTo = (at: string, to: string) => (folder: string): void => {
  mkdirSync(path.join(folder, at), { recursive: true });
  symlinkSync(path.relative(at, to), path.join(folder, at, "SKILL.md"));
};
const blueprint = (from: string, more = "") => write("factory.yaml", extending(from).replace(/ }\n$/, `${more} }\n`));
/** Has the factory extend the shared blueprint with `gives` as its staffing. */
const staffing = (gives: string) => blueprint("base/default", `, staffing: { ${gives} }`);
/** Has the factory extend the shared blueprint with `replaces` as its workers, and `more` beside that. */
const replacing = (replaces: string, more = "") => blueprint("base/default", `${more}, workers: { ${replaces} }`);
const imports = (blueprints: string, workers?: string) => (folder: string, sha: string) => void withImports(folder, { "base.yaml": importing(sha, blueprints, workers) });
const reviewer = (settings: string) => (folder: string) => writeWorker(folder, "reviewer", settings, "Be strict.");
const swapped = (from: string, to: string) => (folder: string) => swap(folder, "factory.yaml", from, to);
/** Puts a folder in the place of `file`, with a file in it, since git keeps no empty one. */
const asFolder = (file: string) => (folder: string) => {
  rmSync(path.join(folder, file));
  mkdirSync(path.join(folder, file));
  writeFileSync(path.join(folder, file, "notes.md"), "");
};
const IS_FOLDER = "can't be read: EISDIR: illegal operation on a directory, read";
/** Gives the factory the test factory's blueprint and prompts as its own, less what `change` changes, and has it import only the workers. */
const ownBlueprint = (change: (folder: string) => void) => (folder: string, sha: string) => {
  cpSync(FACTORY, folder, { recursive: true });
  rmSync(path.join(folder, "workers"), { recursive: true });
  withImports(folder, { "base.yaml": `source: acme/parts@${sha}\npath: ${IN}\nworkers: { include: [foreman, reviewer] }\n` });
  change(folder);
};
/** Gives the factory a reviewer of its own that extends the shared one, and then has `change` change that worker's folder. */
const ownReviewer = (change: (worker: string) => string | void) => (folder: string) => {
  reviewer("extends: base/reviewer")(folder);
  return change(path.join(folder, "workers/reviewer"));
};
/** Puts a file in the place of the factory's workers, if it has any. */
const workersIsFile = (folder: string) => {
  rmSync(path.join(folder, "workers"), { recursive: true, force: true });
  writeFileSync(path.join(folder, "workers"), "");
};
const NOT_A_FOLDER = "workers: it can't be read: ENOTDIR: not a directory, scandir";
const UNREAD = "workers/reviewer/worker.md: it can't be read:";
/** The folder that the import of `sha` is fetched into. */
const importedAt = (sha: string, at = IN) => path.join(homedir(), ".hive/sources/exact/github.com/acme/parts", sha, at);
/** Fetches what the factory imports, and then closes `file` of the shared factory there, which is in the folder `at` of the repo, as far as `mode` says. */
const closedOnceFetched = (file: string, mode = 0o000, at = IN) => (folder: string, sha: string) => {
  fetchImport(readImports(folder).imports[0]!);
  const shut = path.join(importedAt(sha, at), file);
  chmodSync(shut, mode);
  return shut;
};
const inPlace = (prompt: string) => [`factory.yaml plan: its prompt ${prompt} is where the expanded factory keeps a file of its own`];
const planIs = (prompt: string) => swapped("prompt: { file: stages/plan.md }", `prompt: { file: ${prompt} }`);
const NOT_THERE = "it has x-may, which does nothing there. hive reads it only on a step, and not in a routine";

/** Gives the factory a blueprint whose step wrap has plan inside it, with its prompt in stages/plan.md, and `more` beside plan. */
const wrapped = (more = "") => (folder: string) =>
  writeFileSync(path.join(folder, "factory.yaml"), `${extending().replace(/^blueprint.*\n/m, "")}blueprint: { worker: foreman, start: { to: wrap }, stages: { wrap: { worker: reviewer, start: { to: plan }, stages: { plan: { worker: foreman, prompt: { file: stages/plan.md }, to: end }${more} }, to: end } } }\n`);

/** Gives the factory a blueprint of `worker` with `stages`, which starts at look. */
const stepping = (stages: string, worker = "foreman") => write("factory.yaml", extending().replace(/^blueprint.*$/m, () => `blueprint: { worker: ${worker}, start: { to: look }, stages: { ${stages} } }`));

/** The folder of the reviewer's skills in a factory. */
const ITS_SKILLS = "workers/reviewer/skills";
/** Gives the reviewer of a factory the skill tidy some folders down, with a file in a folder beside its SKILL.md, and has a file in no skill beside that. */
const withNotes = (folder: string) => {
  withSkills(`${ITS_SKILLS}/code/tidy`)(folder);
  mkdirSync(path.join(folder, ITS_SKILLS, "code/tidy/refs"));
  write(`${ITS_SKILLS}/code/tidy/refs/notes.md`, "Tidy with care.\n")(folder);
  write(`${ITS_SKILLS}/README.md`, "In no skill.\n")(folder);
};

/** Whether the disk takes a name in any case, as a Mac's does. */
const ANY_CASE = existsSync(import.meta.filename.toUpperCase());
/** Why a test is skipped whose factory needs two folders with names that differ only in their capitals, or false where it can have them. */
const TWO_NAMES_ARE_ONE = ANY_CASE && "this disk takes the two names for one";
/** Each row is a factory with a prompt file that has the name of the folder of another step's prompt, in other capitals, and the two steps with their prompts. */
const PROMPTS_APART: [what: string, make: (t: TestContext) => string, prompts: Record<string, string>][] = [
  [
    "whose import's blueprint",
    (t) => strictOf(t, (factory) => {
      write("Docs", "Plan it.\n")(factory);
      mkdirSync(path.join(factory, "docs"));
      write("docs/build.md", "Build it.\n")(factory);
      planIs("Docs")(factory);
      swapped("prompt: { file: stages/build.md }", "prompt: { file: docs/build.md }")(factory);
    }).folder,
    { plan: "Plan it.", build: "Build it." },
  ],
  [
    "with a step that extends a blueprint which",
    (t) => stepOf(t, around(CHECKS_STEP), { change: (factories) => madeOf(path.join(factories, "checks"), checks("read", "Stages"), { Stages: "Read it." }, []) }),
    { read: "Read it.", count: "Count it." },
  ],
];
for (const [what, make, prompts] of PROMPTS_APART) {
  test(`a factory ${what} has a prompt file called as another prompt's folder, in other capitals, can be used where a disk tells the two apart`, { skip: TWO_NAMES_ARE_ONE }, (t) => {
    const { steps } = readFactory(expanded(make(t)));
    assert.deepEqual(Object.fromEntries(Object.keys(prompts).map((name) => [name, steps[name]!.prompt])), prompts);
  });
}

const WRONG: [what: string, wrong: Wrong][] = [
  // What hive checks of the import, in the order of the card's table.
  ["selects a blueprint with no path", { local: (folder, sha) => void withImports(folder, { "base.yaml": importing(sha).replace(/^path.*\n/m, "") }), problems: () => [`${BASE}: it selects a blueprint and has no path, and hive takes a blueprint by the name of its folder`] }],
  ["selects a blueprint with the repo's root as path", { local: (folder, sha) => void withImports(folder, { "base.yaml": importing(sha).replace(/^path.*$/m, "path: ./") }), problems: () => [`${BASE}: it selects a blueprint and has no path, and hive takes a blueprint by the name of its folder`] }],
  ["imports a folder with no factory.yaml", { shared: (factory) => rmSync(path.join(factory, "factory.yaml")), problems: (sha) => [`${BASE}: acme/parts at ${sha} has no factory.yaml in ${IN}`] }],
  ["imports workers from a repo with no factory.yaml at its root", { local: (folder, sha) => { cpSync(FACTORY, folder, { recursive: true }); rmSync(path.join(folder, "workers"), { recursive: true }); withImports(folder, { "base.yaml": `source: acme/parts@${sha}\nworkers: { include: [foreman, reviewer] }\n` }); }, problems: (sha) => [`${BASE}: acme/parts at ${sha} has no factory.yaml in the root`] }],
  [
    "imports a factory that can't be used",
    {
      shared: swapped("to: build\n", "to: nowhere\n      x-web: maybe\n"),
      problems: (sha) => [`${BASE}: the factory in ${IN} of acme/parts at ${sha} can't be used:`, `${BASE}: factory.yaml plan: it goes to nowhere, which isn't a step`, `${BASE}: factory.yaml plan: its x-web must be true or false`],
    },
  ],
  ["imports a factory with a wrong declaration in a prompt", { shared: write("stages/plan.md", "<slot/>"), problems: (sha) => [`${BASE}: the factory in ${IN} of acme/parts at ${sha} can't be used:`, `${BASE}: stages/plan.md: its tag <slot/> has no name`] }],
  [
    "has hooks and imports a factory with an import file with a problem",
    {
      shared: (factory) => void withImports(factory, { "more.yaml": importing("main") }),
      local: write("factory.yaml", `${extending()}hooks: []\n`),
      problems: (sha) => ["factory.yaml: it has hooks, which hive can't run yet", ...inner(sha, 'imports/more.yaml: its source names "main", and hive fetches only a commit by its 40-character SHA, as in owner/repo@<sha>')],
    },
  ],
  ...["imports/more.yaml", "imports"].map((file): [string, Wrong] => [`imports a factory whose ${file} is a link`, { shared: (factory) => { withImports(factory, { "more.yaml": importing("main") }); linked(factory, file); }, problems: () => isLink(file) }]),
  ["imports a factory with a file in the place of imports", { shared: write("imports", ""), problems: (sha) => inner(sha, `imports: it can't be read: ENOTDIR: not a directory, scandir '${importedAt(sha)}/imports'`) }],
  ["imports a factory with a folder in the place of an import file", { shared: (factory) => { withImports(factory, { "more.yaml": "" }); asFolder("imports/more.yaml")(factory); }, problems: (sha) => inner(sha, `imports/more.yaml: it ${IS_FOLDER}`) }],
  [
    "imports a factory whose imports is closed once it is fetched",
    {
      shared: (factory) => void withImports(factory, { "more.yaml": importing("main") }),
      local: closedOnceFetched("imports"),
      problems: (sha) => [`${BASE}: the factory in ${IN} of acme/parts at ${sha} can't be read: EACCES: permission denied, scandir '${importedAt(sha)}/imports'`],
    },
  ],
  [
    "imports a factory with an import file that is closed once it is fetched",
    {
      shared: (factory) => void withImports(factory, { "more.yaml": importing("main") }),
      local: closedOnceFetched("imports/more.yaml"),
      problems: (sha) => inner(sha, `imports/more.yaml: it can't be read: EACCES: permission denied, open '${importedAt(sha)}/imports/more.yaml'`),
    },
  ],
  ...([["a scorer", TONE], ["an automation", taking("{ include: [nightly] }")], ["a skill", TAKES_TIDY]] as const).map(([what, select]): [string, Wrong] => [
    // What more.yaml selects can't be told, so neither can whether the import has it.
    `selects ${what} of an import that has none, and that has an import file with a problem`,
    {
      shared: (factory) => { withImports(factory, { "more.yaml": `source: acme/parts@main\nscorers: { include: [Tone] }\nautomations: { include: [nightly] }\nskills: { include: [tidy] }\n` }); overriding("scorers/bad/scorer.md")(factory); },
      local: select,
      problems: (sha) => inner(sha, 'imports/more.yaml: its source names "main", and hive fetches only a commit by its 40-character SHA, as in owner/repo@<sha>'),
    },
  ]),
  ...([
    ["a scorer", TONE, "scorer Tone", "scorer of that name"],
    ["an automation", taking("{ include: [nightly] }"), "automation nightly", "automations/nightly/automation.md"],
    ["a skill", TAKES_TIDY, "skill tidy", "folder of that name with a SKILL.md in its skills/"],
  ] as const).map(([what, select, called, missing]): [string, Wrong] => [
    `selects ${what} of an import that has none, and that can't be used for something else than its import files`,
    {
      shared: swapped("name: Default\n", "name: Default\nextends: more/settings\n"),
      local: select,
      problems: (sha) => [...inner(sha, "factory.yaml: it extends more/settings, and there is no imports/more.yaml"), `${BASE}: it selects the ${called}, and ${IN} has no ${missing}`],
    },
  ]),
  // Where hive can't see whether the import has the skill, it says why.
  ...([
    ["whose skills is closed once it is fetched", withSkills("skills/tidy"), "skills", 0o000, "skills"],
    ["whose skills can only be listed once it is fetched", withSkills("skills/tidy"), "skills", 0o400, "skills/tidy"],
    ["that has it in a folder that is closed once it is fetched", withSkills("skills/code/tidy"), "skills/code", 0o000, "skills/code"],
  ] as const).map(([what, shared, file, mode, at]): [string, Wrong] => [
    `selects a skill of an import ${what}`,
    {
      shared,
      local: (folder, sha) => { TAKES_TIDY(folder); return closedOnceFetched(file, mode)(folder, sha); },
      problems: (sha) => [NO_TIDY, `${BASE}: ${at}: it can't be read: EACCES: permission denied, scandir '${importedAt(sha)}/${at}'`],
    },
  ]),
  ["selects a skill of an import with a file in the place of its skills", { shared: write("skills", ""), local: TAKES_TIDY, problems: (sha) => [NO_TIDY, `${BASE}: skills: it can't be read: ENOTDIR: not a directory, scandir '${importedAt(sha)}/skills'`] }],
  ...([["whose skills is a link", "skills"], ["that has it in a folder that is a link", "skills/code"], ["in which its folder is a link", "skills/code/tidy"]] as const).map(([what, link]): [string, Wrong] => [
    `selects a skill of an import ${what}`,
    { shared: (factory) => { withSkills("skills/code/tidy")(factory); linked(factory, link); }, local: TAKES_TIDY, problems: () => [NO_TIDY, `${BASE}: ${link}: it is a link`] },
  ]),
  [
    "selects two skills that its import doesn't have, which has a link to a file and one to nothing beside a skill with a link in it",
    {
      shared: (factory) => { withSkills("skills/ask")(factory); for (const [to, at] of [["ask/SKILL.md", "README.md"], ["nowhere", "gone"], ["SKILL.md", "ask/same.md"]] as const) symlinkSync(to, path.join(factory, "skills", at)); },
      local: skilledBy("{ include: [tidy, look] }"),
      problems: () => [NO_TIDY, NO_TIDY.replace("tidy", "look"), ...["README.md", "gone"].map((at) => `${BASE}: skills/${at}: it is a link`)],
    },
  ],
  ["selects a skill that its import has in other capitals", { shared: withSkills("skills/Tidy"), local: TAKES_TIDY, problems: () => [NO_TIDY] }],
  ["selects a skill that only a worker of its import has", { shared: withSkills("workers/foreman/skills/tidy"), local: TAKES_TIDY, problems: () => [NO_TIDY] }],
  ["selects a skill that its import has in a folder of another name", { shared: skillWith("skills/code", "name: tidy", DESCRIBED), local: TAKES_TIDY, problems: () => [NO_TIDY] }],
  ["selects a skill by a name that leads out of its import's skills to a SKILL.md", { shared: withSkills("."), local: skilledBy("{ include: [..] }"), problems: () => [NO_TIDY.replace("tidy", "..")] }],
  [
    "selects a skill of the name of one that it has itself, in a folder whose SKILL.md is a link to a folder, which makes it no skill",
    { shared: withSkills("skills/tidy"), local: inTurn(TAKES_TIDY, withSkills("skills/web/tidy"), skillLinkedTo("skills/web", "imports")), problems: () => [`skills/web/tidy: ${BASE} selects a skill of that name too`] },
  ],
  // What is wrong with a skill that it finds.
  ...([
    ["with hooks", skillsWith(["skills/tidy"], "hooks: {}"), () => [`skills/tidy/SKILL.md: ${RUNS_HOOKS}`]],
    ["whose SKILL.md is a link", (factory) => { withSkills("skills/tidy")(factory); linked(factory, "skills/tidy/SKILL.md"); }, () => ["skills/tidy/SKILL.md: it is a link"]],
    ["whose SKILL.md is a link to a folder", skillLinkedTo("skills/tidy", "stages"), () => ["skills/tidy/SKILL.md: it is a link"]],
    ["with a link in its folder", (factory) => { withSkills("skills/tidy")(factory); write("skills/tidy/notes.md", "Tidy with care.\n")(factory); linked(factory, "skills/tidy/notes.md"); }, () => ["skills/tidy/notes.md: it is a link"]],
    ["with another inside it", withSkills("skills/tidy", "skills/tidy/more/look"), () => ["skills/tidy/more/look/SKILL.md: it is inside the skill skills/tidy"]],
    ["of which there are two", withSkills("skills/a/tidy", "skills/b/tidy"), () => ["skills/a/tidy and skills/b/tidy: two skills have the name tidy"]],
    ["that is only inside another", withSkills("skills/web", "skills/web/more/tidy"), () => ["skills/web/more/tidy/SKILL.md: it is inside the skill skills/web"]],
  ] as [string, (factory: string) => void, () => string[]][]).map(([what, shared, problems]): [string, Wrong] => [
    `selects a skill of its import ${what}`,
    { shared, local: TAKES_TIDY, problems: () => problems().map((problem) => `${BASE}: ${problem}`) },
  ]),
  ...([["SKILL.md", "open"], ["refs/notes.md", "open"], ["refs", "scandir"]] as const).map(([file, call]): [string, Wrong] => [
    `selects a skill of its import whose ${file} is closed once it is fetched`,
    {
      shared: (factory) => { withSkills("skills/tidy")(factory); mkdirSync(path.join(factory, "skills/tidy/refs")); write("skills/tidy/refs/notes.md", "Tidy with care.\n")(factory); },
      local: (folder, sha) => { TAKES_TIDY(folder); return closedOnceFetched(`skills/tidy/${file}`)(folder, sha); },
      problems: (sha) => [`${BASE}: skills/tidy/${file}: it can't be read: EACCES: permission denied, ${call} '${importedAt(sha)}/skills/tidy/${file}'`],
    },
  ]),
  ...([["is closed", "scorers", 0o000, "scandir", "scorers"], ["can only be listed", "scorers", 0o400, "lstat", "scorers/tone"]] as const).map(([what, file, mode, call, at]): [string, Wrong] => [
    `selects a scorer of an import whose scorers ${what} once it is fetched`,
    {
      shared: scorer("tone", "Tone"),
      local: (folder, sha) => { TONE(folder); return closedOnceFetched(file, mode)(folder, sha); },
      problems: (sha) => [`${BASE}: the factory in ${IN} of acme/parts at ${sha} can't be read: EACCES: permission denied, ${call} '${importedAt(sha)}/${at}'`],
    },
  ]),
  [
    "selects a scorer whose scorer.md is closed once it is fetched",
    {
      shared: scorer("tone", "Tone"),
      local: (folder, sha) => { TONE(folder); return closedOnceFetched(SCORER_FILE)(folder, sha); },
      problems: (sha) => [`${BASE}: it selects the scorer Tone, and ${IN} has no scorer of that name`, `${BASE}: ${SCORER_FILE}: it can't be read: EACCES: permission denied, open '${importedAt(sha)}/${SCORER_FILE}'`],
    },
  ],
  ["imports a factory whose blueprint extends what isn't there", { shared: blueprint("more/default"), problems: (sha) => inner(sha, "factory.yaml blueprint: it extends more/default, and there is no imports/more.yaml") }],
  [
    "imports a factory that names one that is no worker as its blueprint's own, and whose blueprint extends what isn't there",
    {
      shared: blueprint("more/default", ", staffing: { foreman: strict }"),
      problems: (sha) => inner(sha, "factory.yaml blueprint: it extends more/default, and there is no imports/more.yaml", "factory.yaml blueprint: its staffing gives foreman to strict, and there is no worker strict"),
    },
  ],
  ["imports a factory that extends settings", { shared: swapped("name: Default\n", "name: Default\nextends: more/settings\n"), problems: (sha) => inner(sha, "factory.yaml: it extends more/settings, and there is no imports/more.yaml") }],
  ["imports a factory with a step that extends", { shared: (factory) => { swapped("    research:\n      worker: foreman\n", "    research:\n      extends: more/default\n")(factory); swapped("      prompt: { file: stages/research.md }\n", "")(factory); }, problems: (sha) => inner(sha, "factory.yaml research: it extends more/default, and there is no imports/more.yaml") }],
  ["imports a factory with a worker that extends one that isn't there", { shared: reviewer("extends: more/reviewer"), problems: (sha) => inner(sha, "workers/reviewer: it extends more/reviewer, and there is no imports/more.yaml") }],
  ["selects a blueprint of another name", { local: imports("default, strict"), problems: () => [`${BASE}: it selects the blueprint strict, and ${IN} gives only default`] }],
  ["selects a worker that isn't there", { local: imports("default", "foreman, reviewer, auditor"), problems: () => [`${BASE}: it selects the worker auditor, and ${IN} has no workers/auditor/worker.md`] }],
  [
    "selects a worker whose folder, which has a skill too, has its name in other capitals",
    {
      shared: (factory) => { writeWorker(factory, "Auditor", "description: Theirs.", "Theirs."); withSkills("workers/Auditor/skills/tidy")(factory); },
      local: imports("default", "foreman, reviewer, auditor"),
      problems: () => [`${BASE}: it selects the worker auditor, and ${IN} has no workers/auditor/worker.md`],
    },
  ],
  ...["factory.yaml", "stages/plan.md", "stages", "workers/reviewer/worker.md", "workers/reviewer", "workers"].map((file): [string, Wrong] => [`imports a factory whose ${file} is a link`, { shared: (factory) => linked(factory, file), problems: () => isLink(file) }]),
  ["imports a factory with a link in a worker that it doesn't select", { shared: (factory) => { writeWorker(factory, "other", "description: Theirs.", "Theirs."); linked(factory, "workers/other/worker.md"); }, problems: () => isLink("workers/other/worker.md") }],
  ["selects a worker that is a link to nothing", { shared: (factory) => symlinkSync("nowhere", path.join(factory, "workers/auditor")), local: imports("default", "foreman, reviewer, auditor"), problems: () => isLink("workers/auditor") }],
  ["imports a factory with a folder in the place of a prompt", { shared: asFolder("stages/plan.md"), problems: (sha) => [`${BASE}: the factory in ${IN} of acme/parts at ${sha} can't be used:`, `${BASE}: factory.yaml plan: its prompt stages/plan.md ${IS_FOLDER}`] }],
  ["imports a factory with a folder in the place of a worker.md", { shared: asFolder("workers/reviewer/worker.md"), problems: (sha) => [`${BASE}: the factory in ${IN} of acme/parts at ${sha} can't be used:`, `${BASE}: workers/reviewer/worker.md: it ${IS_FOLDER}`] }],
  ["imports a factory with a folder in the place of its factory.yaml", { shared: asFolder("factory.yaml"), problems: (sha) => [`${BASE}: the factory in ${IN} of acme/parts at ${sha} can't be used:`, `${BASE}: factory.yaml: it ${IS_FOLDER}`] }],
  ["imports a factory with a worker.md whose settings aren't YAML", { shared: reviewer("description: 'Theirs"), problems: (sha) => [`${BASE}: the factory in ${IN} of acme/parts at ${sha} can't be used:`, `${BASE}: workers/reviewer/worker.md: Missing closing 'quote at line 2, column 1:`] }],
  ["imports a factory with a file in the place of workers", { shared: workersIsFile, problems: (sha) => [`${BASE}: the factory in ${IN} of acme/parts at ${sha} can't be used:`, `${BASE}: ${NOT_A_FOLDER} '${importedAt(sha)}/workers'`] }],
  ["imports a factory with a link to nothing in its workers", { shared: (factory) => symlinkSync("nowhere", path.join(factory, "workers/other")), problems: () => isLink("workers/other") }],
  ["imports a factory with a worker in a workers/@more", { shared: overriding("workers/@more/reviewer"), problems: (sha) => [`${BASE}: the factory in ${IN} of acme/parts at ${sha} can't be used:`, ...noOverride("reviewer", "more").map((problem) => `${BASE}: ${problem}`)] }],
  ["imports a factory whose workers/@more is a link to a folder", { shared: (factory) => { overriding("workers/@more/reviewer")(factory); linked(factory, "workers/@more"); }, problems: () => isLink("workers/@more") }],
  ["imports a factory whose workers/@more is a link to a file", { shared: (factory) => { write("workers/@more", "")(factory); linked(factory, "workers/@more"); }, problems: () => isLink("workers/@more") }],
  ["imports a factory with a link to a folder in a workers/@more", { shared: (factory) => { overriding("workers/@more/reviewer")(factory); linked(factory, "workers/@more/reviewer"); }, problems: () => isLink("workers/@more/reviewer") }],
  ["imports a factory with a link to a file in a workers/@more", { shared: (factory) => { overriding("workers/@more")(factory); linked(factory, "workers/@more/notes.md"); }, problems: () => isLink("workers/@more/notes.md") }],
  [
    "imports a factory with a worker.md that is a link in a workers/@more that can't be listed once it is fetched",
    {
      shared: (factory) => { overriding("workers/@more")(factory); write("workers/@more/worker.md", "Theirs.\n")(factory); linked(factory, "workers/@more/worker.md"); },
      local: closedOnceFetched("workers/@more", 0o300),
      problems: () => isLink("workers/@more/worker.md"),
    },
  ],
  [
    "imports a factory with a workers/@more that can't be listed once it is fetched",
    {
      shared: overriding("workers/@more"),
      local: closedOnceFetched("workers/@more", 0o300),
      problems: (sha) => [`${BASE}: the factory in ${IN} of acme/parts at ${sha} can't be used:`, `${BASE}: workers/@more: it can't be read: EACCES: permission denied, scandir '${importedAt(sha)}/workers/@more'`],
    },
  ],
  ...([["is closed", 0o000, "worker.md"], ["can only be listed", 0o400, "notes.md"]] as const).map(([what, mode, first]): [string, Wrong] => [
    `imports a factory whose workers/@more ${what} once it is fetched`,
    {
      shared: overriding("workers/@more"),
      local: closedOnceFetched("workers/@more", mode),
      problems: (sha) => [`${BASE}: the factory in ${IN} of acme/parts at ${sha} can't be read: EACCES: permission denied, lstat '${importedAt(sha)}/workers/@more/${first}'`],
    },
  ]),
  ["imports a factory with a link to nothing in a workers/@more", { shared: (factory) => { overriding("workers/@more")(factory); symlinkSync("nowhere", path.join(factory, "workers/@more/reviewer")); }, problems: () => isLink("workers/@more/reviewer") }],
  // Its own files, none of which is passed over for the shared one.
  ["has a file in the place of workers", { local: workersIsFile, problems: (_, folder) => [`${NOT_A_FOLDER} '${folder}/workers'`] }],
  ["has a worker in a folder that is closed", { local: ownReviewer((worker) => { chmodSync(worker, 0o000); return worker; }), problems: (_, folder) => [`${UNREAD} EACCES: permission denied, open '${folder}/workers/reviewer/worker.md'`] }],
  ["has a worker.md that is closed", { local: ownReviewer((worker) => chmodSync(path.join(worker, "worker.md"), 0o000)), problems: (_, folder) => [`${UNREAD} EACCES: permission denied, open '${folder}/workers/reviewer/worker.md'`] }],
  ["has a worker.md that is a folder", { local: ownReviewer(asFolder("worker.md")), problems: () => [`workers/reviewer/worker.md: it ${IS_FOLDER}`] }],
  ["has a worker.md that is a link to nothing", { local: ownReviewer((worker) => { rmSync(path.join(worker, "worker.md")); symlinkSync("nowhere", path.join(worker, "worker.md")); }), problems: (_, folder) => [`${UNREAD} ENOENT: no such file or directory, open '${folder}/workers/reviewer/worker.md'`] }],
  ["has a worker.md whose settings aren't YAML", { local: reviewer("extends: 'base/reviewer"), problems: () => ["workers/reviewer/worker.md: Missing closing 'quote at line 2, column 1:"] }],
  ["selects a worker from two imports", { local: (folder, sha) => void withImports(folder, { "other.yaml": importing(sha, "default", "reviewer") }), problems: () => [`imports/other.yaml: it selects the worker reviewer, which ${BASE} selects too`] }],
  [
    "selects a worker from two imports, once in other capitals",
    {
      local: (folder, sha) => void withImports(folder, { "other.yaml": importing(sha, "default", "Reviewer") }),
      problems: () => [`imports/other.yaml: it selects the worker Reviewer, which ${BASE} selects too`, `imports/other.yaml: it selects the worker Reviewer, and ${IN} has no workers/Reviewer/worker.md`],
    },
  ],
  [
    "selects a worker from one import twice, once in other capitals",
    {
      local: imports("default", "foreman, reviewer, Reviewer"),
      problems: () => [`${BASE}: it selects the workers reviewer and Reviewer, which are one on a Mac`, `${BASE}: it selects the worker Reviewer, and ${IN} has no workers/Reviewer/worker.md`],
    },
  ],
  // Neither name of each pair is there, which is told as well. A Mac takes the first three pairs for one name each, and the last, with a dotless i, for two.
  ...([["masse", "ma\u{DF}e", true], ["masse", "ma\u{1E9E}e", true], ["r\u{E9}viseur", "re\u{301}viseur", true], ["sinif", "s\u{131}n\u{131}f", false]] as const).map(([one, other, same]): [string, Wrong] => [
    `selects ${one} and ${other}, ${same ? "one name" : "two names"} on a Mac, neither of which is there,`,
    {
      local: imports("default", `foreman, reviewer, ${one}, ${other}`),
      problems: () => [...(same ? [`${BASE}: it selects the workers ${one} and ${other}, which are one on a Mac`] : []), ...[one, other].map((name) => `${BASE}: it selects the worker ${name}, and ${IN} has no workers/${name}/worker.md`)],
    },
  ]),
  // The last has U+017F, a long s, which a Mac takes for an s.
  ...["Reviewer", "REVIEWER", "reviewer\u{17F}"].map((name): [string, Wrong] => [
    `has a worker ${name} beside a selected one of that name but for its letters' case`,
    { local: (folder, sha) => { if (name.endsWith("\u{17F}")) imports("default", "foreman, reviewer, reviewers")(folder, sha); writeWorker(folder, name, "description: Ours.", "Ours."); }, problems: () => [`workers/${name}: ${BASE} selects a worker of that name too`, ...(name.endsWith("\u{17F}") ? [`${BASE}: it selects the worker reviewers, and ${IN} has no workers/reviewers/worker.md`] : [])] },
  ]),
  ["has a worker of a selected one's name in other capitals that extends it", { shared: slotted("reviewer"), local: (folder) => writeWorker(folder, "Reviewer", "extends: base/reviewer", "Ours."), problems: () => [`workers/Reviewer: ${BASE} selects a worker of that name too`] }],
  ["has a worker of a selected one's name", { local: reviewer("description: Ours."), problems: () => [`workers/reviewer: ${BASE} selects a worker of that name too`] }],
  ["has a worker of a selected one's name that extends another", { shared: slotted("foreman"), local: reviewer("extends: base/foreman"), problems: () => [`workers/reviewer: ${BASE} selects a worker of that name too`] }],
  // What it extends.
  ["extends a blueprint of no import", { local: blueprint("default"), problems: () => ['factory.yaml blueprint: it extends "default", which must be as in <import>/<blueprint>'] }],
  ["extends a blueprint by its source", { local: blueprint("{ source: acme/parts, name: default }"), problems: () => ['factory.yaml blueprint: it extends {"source":"acme/parts","name":"default"}, which must be as in <import>/<blueprint>'] }],
  ["extends a blueprint of an import that isn't there", { local: blueprint("more/default"), problems: () => ["factory.yaml blueprint: it extends more/default, and there is no imports/more.yaml"] }],
  ["extends a blueprint with no import file at all", { local: (folder) => rmSync(path.join(folder, "imports"), { recursive: true }), problems: () => ["factory.yaml blueprint: it extends base/default, and there is no imports/base.yaml"] }],
  ["extends a blueprint that the import doesn't select", { local: blueprint("base/small"), problems: () => [`factory.yaml blueprint: it extends base/small, and ${BASE} doesn't select the blueprint small`] }],
  ["has a worker that extends one of no import", { local: reviewer("extends: reviewer"), problems: () => ['workers/reviewer: it extends "reviewer", which must be as in <import>/<worker>'] }],
  ["has a worker that extends one of an import that isn't there", { local: reviewer("extends: more/reviewer"), problems: () => ["workers/reviewer: it extends more/reviewer, and there is no imports/more.yaml"] }],
  ["has a worker that extends one that the import doesn't select", { local: reviewer("extends: base/auditor"), problems: () => [`workers/reviewer: it extends base/auditor, and ${BASE} doesn't select the worker auditor`] }],
  // Whom it gives the steps of the shared blueprint to.
  ["gives a step that the import doesn't have to a worker", { local: staffing("audit: foreman"), problems: () => ["factory.yaml blueprint: its staffing names the stage audit, which base/default doesn't have"] }],
  ["gives a step to no worker", { local: staffing("review: strict"), problems: () => ["factory.yaml blueprint: its staffing gives review to strict, and there is no worker strict"] }],
  ["gives a step to a worker of an import that isn't there", { local: staffing("review: other/strict"), problems: () => ["factory.yaml blueprint: its staffing gives review to other/strict, and there is no imports/other.yaml"] }],
  ["gives a step to a worker that the import doesn't select", { local: staffing("review: base/strict"), problems: () => [`factory.yaml blueprint: its staffing gives review to base/strict, and ${BASE} doesn't select the worker strict`] }],
  [
    "gives a step that the import doesn't have to no worker",
    {
      local: staffing("audit: strict"),
      problems: () => ["factory.yaml blueprint: its staffing gives audit to strict, and there is no worker strict", "factory.yaml blueprint: its staffing names the stage audit, which base/default doesn't have"],
    },
  ],
  [
    "gives a step that changes files to another worker than the blueprint's",
    {
      shared: flatten,
      local: (folder) => { writeWorker(folder, "strict", "description: Ours.", "Ours."); staffing("build: strict")(folder); },
      problems: () => ["factory.yaml build: its x-may can only be read for a step of strict, since only foreman, the blueprint's worker, may change files"],
    },
  ],
  ["names one that is no worker as the blueprint's own", { local: staffing("foreman: strict"), problems: () => ["factory.yaml blueprint: its staffing gives foreman to strict, and there is no worker strict"] }],
  ["makes a worker that the import doesn't select the blueprint's own", { local: staffing("foreman: base/strict"), problems: () => [`factory.yaml blueprint: its staffing gives foreman to base/strict, and ${BASE} doesn't select the worker strict`] }],
  [
    "makes another worker the blueprint's own, and leaves the steps that change files with the one before",
    {
      shared: flatten,
      local: (folder) => { recast(folder, "foreman", "custom"); recast(folder, "reviewer", "foreman"); staffing("foreman: reviewer")(folder); },
      problems: () => ["research", "fast", "plan", "build", "qa", "pr"].map((stage) => `factory.yaml ${stage}: its x-may can only be read for a step of foreman, since only reviewer, the blueprint's worker, may change files`),
    },
  ],
  ["gives a step to a number", { local: staffing("review: 1"), problems: () => ["factory.yaml blueprint.staffing.review: must be string"] }],
  [
    "gives steps to workers that may be in an import file with a problem",
    {
      local: (folder) => { withImports(folder, { "base.yaml": importing("main") }); replacing("reviewer: base/strict, foreman: strict", ", staffing: { review: base/strict, plan: strict }")(folder); },
      problems: () => [`${BASE}: its source names "main", and hive fetches only a commit by its 40-character SHA, as in owner/repo@<sha>`],
    },
  ],
  [
    "gives steps to workers that may be in an imports that is closed",
    {
      local: (folder) => {
        replacing("reviewer: base/strict, foreman: strict", ", staffing: { review: base/strict, plan: strict }")(folder);
        chmodSync(path.join(folder, "imports"), 0o000);
        return path.join(folder, "imports");
      },
      problems: (_, folder) => [`imports: it can't be read: EACCES: permission denied, scandir '${folder}/imports'`],
    },
  ],
  ["gives a step to a worker that may be in a workers that can't be read", { local: (folder) => { workersIsFile(folder); staffing("review: strict")(folder); }, problems: (_, folder) => [`${NOT_A_FOLDER} '${folder}/workers'`] }],
  ["has workers that put in one that may be in a workers that can't be read", { local: (folder) => { workersIsFile(folder); replacing("reviewer: strict")(folder); }, problems: (_, folder) => [`${NOT_A_FOLDER} '${folder}/workers'`] }],
  [
    "gives steps to a worker whose worker.md can't be read",
    {
      local: (folder) => { writeWorker(folder, "strict", "description: Ours.", "Ours."); asFolder("workers/strict/worker.md")(folder); replacing("foreman: strict", ", staffing: { review: strict }")(folder); },
      problems: () => [`workers/strict/worker.md: it ${IS_FOLDER}`],
    },
  ],
  // Whom it puts in the place of the shared blueprint's workers.
  ...([
    ["replace one that no stage has", "auditor: foreman", ["blueprint: its workers names auditor, which no stage of base/default has as its worker"]],
    ["replace one that staffing took the only stage from", "reviewer: foreman", ["blueprint: its workers names reviewer, which no stage of base/default has as its worker"], ", staffing: { review: foreman }"],
    ["replace one that isn't there, which staffing gives a stage to", "strict: foreman", [`blueprint: its staffing gives review to base/strict, and ${BASE} doesn't select the worker strict`], ", staffing: { review: base/strict }"],
    ["replace one of the spec's own", "warp/acme/reviewer: foreman", ["blueprint: its workers names warp/acme/reviewer, and hive has none of the spec's own parts"]],
    ["put in one that isn't there", "reviewer: strict", ["blueprint: its workers puts strict in the place of reviewer, and there is no worker strict"]],
    ["put in one of an import that isn't there", "reviewer: other/strict", ["blueprint: its workers puts other/strict in the place of reviewer, and there is no imports/other.yaml"]],
    ["put in one that the import doesn't select", "reviewer: base/strict", [`blueprint: its workers puts base/strict in the place of reviewer, and ${BASE} doesn't select the worker strict`]],
    ["put in a number", "reviewer: 1", ["blueprint.workers.reviewer: must be string"]],
    ["put in one at a version", "reviewer: strict@1", [String.raw`blueprint.workers.reviewer: must match pattern "^[^/@\\\r\n]+(/[^/@\\\r\n]+)?$"`]],
  ] as [string, string, string[], string?][]).map(([what, replaces, problems, more]): [string, Wrong] => [`has workers that ${what}`, { local: replacing(replaces, more), problems: () => problems.map((problem) => `factory.yaml ${problem}`) }]),
  // The fetch and the import file, whose own problem is all that is said.
  ["has an import file with a problem", { local: (folder) => void withImports(folder, { "base.yaml": importing("main") }), problems: () => [`${BASE}: its source names "main", and hive fetches only a commit by its 40-character SHA, as in owner/repo@<sha>`] }],
  ["imports a folder that isn't in the repo", { local: (folder, sha) => void withImports(folder, { "base.yaml": importing(sha).replace(IN, "more/default") }), problems: (sha) => [`${BASE}: acme/parts at ${sha} has no folder more/default`] }],
  // A step that extends, and what it changes of what that brings.
  ...([
    ["staffing that names a stage that the import doesn't have", "staffing: { audit: foreman }", ["its staffing names the stage audit, which base/default doesn't have"]],
    ["workers that replace one that no stage has", "workers: { auditor: foreman }", ["its workers names auditor, which no stage of base/default has as its worker"]],
    ["workers that replace one of the spec's own", "workers: { warp/acme/reviewer: foreman }", ["its workers names warp/acme/reviewer, and hive has none of the spec's own parts"]],
    ["workers that put in one that isn't there", "workers: { reviewer: strict }", ["its workers puts strict in the place of reviewer, and there is no worker strict"]],
    ["gateOverrides that name a stage that the import doesn't have", "gateOverrides: { audit: { sign-off: null } }", ["its gateOverrides names the stage audit, which base/default doesn't have"]],
    ["gateOverrides that remove a gate that isn't there", "gateOverrides: { review: { sign-off: null } }", ["its gateOverrides removes the gate sign-off of review, which base/default doesn't have"]],
    ["gateOverrides that add a gate with no prompt", "gateOverrides: { review: { sign-off: { outputs: Signed. } } }", ["its gateOverrides adds the gate sign-off to review with no prompt"]],
    ["params that name a stage that the import doesn't have", "params: { audit: { how: Ours. } }", ["its params names the stage audit, which base/default doesn't have"]],
    ["params that name what the prompt doesn't declare", "params: { plan: { how: Ours. } }", ["its params names how of plan, which stages/plan.md of base/default doesn't declare"]],
    ["params that give a choice what it doesn't have", "params: { pr: { link: shut } }", ["its params gives link of pr the value shut, and it has only alone and closes"]],
  ] as [string, string, string[]][]).map(([what, keys, problems]): [string, Wrong] => [
    `has a step that extends with ${what}`,
    { shared: prompted({ pr: LINK }), local: stepping(`look: { extends: base/default, ${keys}, to: end }`), problems: () => problems.map((problem) => `factory.yaml look: ${problem}`) },
  ]),
  [
    "has a step that extends with staffing that gives two stages to no worker, and an import that can't be used",
    {
      local: (folder, sha) => { stepping("look: { extends: base/default, staffing: { foreman: strict, review: strict }, to: end }")(folder); imports("default", "foreman, reviewer, auditor")(folder, sha); },
      problems: () => [...["foreman", "review"].map((stage) => `factory.yaml look: its staffing gives ${stage} to strict, and there is no worker strict`), `${BASE}: it selects the worker auditor, and ${IN} has no workers/auditor/worker.md`],
    },
  ],
  [
    "has a step inside another that extends with workers that put in one at a version",
    {
      local: stepping("look: { worker: reviewer, start: { to: deep }, stages: { deep: { extends: base/default, workers: { reviewer: strict@1 }, to: end } }, to: end }"),
      problems: () => [String.raw`factory.yaml blueprint.stages.look.stages.deep.workers.reviewer: must match pattern "^[^/@\\\r\n]+(/[^/@\\\r\n]+)?$"`],
    },
  ],
  ...([
    ["default", 'it extends "default", which must be as in <import>/<blueprint>'],
    ["{ source: acme/parts, name: default }", 'it extends {"source":"acme/parts","name":"default"}, which must be as in <import>/<blueprint>'],
    ["more/default", "it extends more/default, and there is no imports/more.yaml"],
    ["base/small", `it extends base/small, and ${BASE} doesn't select the blueprint small`],
    ["warp/default", "it extends warp/default, and hive has none of the spec's own parts"],
    ["team/default", "it extends team/default, and hive has none of the spec's own parts"],
  ] as const).map(([from, why]): [string, Wrong] => [`has a step that extends ${from}`, { local: stepping(`look: { extends: ${from}, to: end }`), problems: () => [`factory.yaml look: ${why}`] }]),
  [
    "has a step that extends, with no import file at all",
    {
      local: (folder) => { stepping("look: { extends: base/default, to: end }")(folder); rmSync(path.join(folder, "imports"), { recursive: true }); },
      problems: () => ["factory.yaml look: it extends base/default, and there is no imports/base.yaml"],
    },
  ],
  [
    "has a step that extends one of an import file with a problem",
    {
      local: (folder) => { stepping("look: { extends: base/default, to: end }")(folder); withImports(folder, { "base.yaml": importing("main") }); },
      problems: () => [`${BASE}: its source names "main", and hive fetches only a commit by its 40-character SHA, as in owner/repo@<sha>`],
    },
  ],
  [
    "has a step that extends one that may be in an imports that is closed",
    {
      local: (folder) => {
        stepping("look: { extends: base/default, to: end }")(folder);
        chmodSync(path.join(folder, "imports"), 0o000);
        return path.join(folder, "imports");
      },
      problems: (_, folder) => [`imports: it can't be read: EACCES: permission denied, scandir '${folder}/imports'`],
    },
  ],
  [
    "has a step that extends one of a factory that can't be used",
    {
      shared: write("stages/plan.md", "<slot/>"),
      local: stepping("look: { extends: base/default, to: end }"),
      problems: (sha) => [`${BASE}: the factory in ${IN} of acme/parts at ${sha} can't be used:`, `${BASE}: stages/plan.md: its tag <slot/> has no name`],
    },
  ],
  [
    "has two steps inside a step that extend nothing of an import, and hooks",
    {
      local: (folder) => { stepping("look: { worker: reviewer, start: { to: a~b }, stages: { a~b: { extends: base, to: c.d }, c.d: { extends: 1, to: end } }, to: end }")(folder); appendFileSync(path.join(folder, "factory.yaml"), "hooks: []\n"); },
      problems: () => ["factory.yaml: it has hooks, which hive can't run yet", 'factory.yaml a~b: it extends "base", which must be as in <import>/<blueprint>', "factory.yaml c.d: it extends 1, which must be as in <import>/<blueprint>"],
    },
  ],
  [
    "has two steps that extend the same blueprint",
    {
      shared: checksFactory,
      local: (folder, sha) => { stepping("look: { extends: base/default, to: again }, again: { extends: base/default, to: end }")(folder); imports("default", "foreman, auditor, counter")(folder, sha); },
      problems: () => ["read", "count"].map((name) => `factory.yaml ${name}: more than one step has this name, and each needs one of its own, also inside a step`),
    },
  ],
  [
    "has a step of its own with the name of one in the blueprint that another step extends",
    {
      shared: checksFactory,
      local: (folder, sha) => { stepping("look: { extends: base/default, to: count }, count: { worker: foreman, prompt: Count., to: end }")(folder); imports("default", "foreman, auditor, counter")(folder, sha); },
      problems: () => ["factory.yaml count: more than one step has this name, and each needs one of its own, also inside a step"],
    },
  ],
  [
    "has a step that extends a blueprint with its own worker",
    { local: stepping("look: { extends: base/default, to: end }"), problems: () => ["factory.yaml look: its worker is foreman, the blueprint's own, which can't be the worker of a step with steps inside it"] },
  ],
  [
    "has a step that extends a blueprint whose steps change files",
    {
      shared: flatten,
      local: (folder) => { recast(folder, "foreman", "custom"); recast(folder, "reviewer", "foreman"); stepping("look: { extends: base/default, to: end }", "reviewer")(folder); },
      problems: () => ["research", "fast", "plan", "build", "qa", "pr"].map((stage) => `factory.yaml ${stage}: its x-may can only be read for a step of foreman, since only reviewer, the blueprint's worker, may change files`),
    },
  ],
  ...["warp/default", "warp/default@1", "team/default"].map((from): [string, Wrong] => [`extends ${from}`, { local: blueprint(from), problems: () => [`factory.yaml blueprint: it extends ${from}, and hive has none of the spec's own parts`] }]),
  ["has a worker that extends one of the spec's own", { local: reviewer("extends: warp/roster/reviewer@1"), problems: () => ["workers/reviewer: it extends warp/roster/reviewer@1, and hive has none of the spec's own parts"] }],
  ["has x-may beside the extends of its blueprint", { local: blueprint("base/default", ", x-may: read"), problems: () => [`factory.yaml blueprint: ${NOT_THERE}`] }],
  ["has x-may beside the extends of a worker", { shared: slotted("reviewer"), local: reviewer("extends: base/reviewer\nx-may: read"), problems: () => [`workers/reviewer: ${NOT_THERE}`] }],
  ...["true", "null", "[pulls]"].map((value): [string, Wrong] => [
    `has x-hive: ${value} at its top, over an import with x-hive.pulls`,
    { shared: withKeys("x-hive: { pulls: 3 }"), local: withKeys(`x-hive: ${value}`), problems: () => ["factory.yaml: its x-hive must be a mapping"] },
  ]),
  [
    "imports a factory that has x-may beside the extends of its blueprint",
    {
      shared: blueprint("more/default", ", x-may: read"),
      problems: (sha) => inner(sha, `factory.yaml blueprint: ${NOT_THERE}`, "factory.yaml blueprint: it extends more/default, and there is no imports/more.yaml"),
    },
  ],
  // What its params can't fill, in a shared factory whose plan declares `how`, whose pr has a prompt in factory.yaml that declares `link`, and whose build declares nothing.
  ...([
    ["name a stage that the import doesn't have", "{ deploy: { how: Ours. } }", ["blueprint: its params names the stage deploy, which base/default doesn't have"]],
    ["name what a prompt file doesn't declare", "{ build: { commit_style: Ours. } }", ["blueprint: its params names commit_style of build, which stages/build.md of base/default doesn't declare"]],
    ["name what a prompt in factory.yaml doesn't declare", "{ pr: { commit_style: Ours. } }", ["blueprint: its params names commit_style of pr, which the prompt of pr in base/default doesn't declare"]],
    ["give a choice a value that it doesn't have", "{ pr: { link: shut } }", ["blueprint: its params gives link of pr the value shut, and it has only alone and closes"]],
    ["give a slot a string with a tag", String.raw`{ plan: { how: "Ours.\n  <slot name='more'/>" } }`, ["blueprint: its params gives how of plan a text with the line <slot name='more'/>, which is a declaration tag"]],
    ["give a choice a text with a tag that isn't whole", '{ pr: { link: { text: "<slot" } } }', ["blueprint: its params gives link of pr a text with the line <slot, which is a declaration tag"]],
    ["give a number", "{ plan: { how: 1 } }", ["blueprint.params.plan.how: must be string", "blueprint.params.plan.how: must be object", "blueprint.params.plan.how: must match exactly one schema in oneOf", "blueprint.params.plan.how: must be equal to constant"]],
    ["leave no text in a prompt in factory.yaml", '{ pr: { link: { text: "" } } }', ["must NOT have fewer than 1 characters", String.raw`must match pattern "\S"`, "must be object", "must match exactly one schema in oneOf"].map((why) => `blueprint.stages.pr.prompt: ${why}`)],
    ["have two problems, beside one of gateOverrides", "{ deploy: {}, plan: { constructor: Ours. } }, gateOverrides: { audit: {} }", ["blueprint: its gateOverrides names the stage audit, which base/default doesn't have", "blueprint: its params names the stage deploy, which base/default doesn't have", "blueprint: its params names constructor of plan, which stages/plan.md of base/default doesn't declare"]],
  ] as const).map(([what, params, problems]): [string, Wrong] => [
    `has params that ${what}`,
    {
      shared: (factory) => {
        prompted({ plan: HOW })(factory);
        swapped("prompt: { file: stages/pr.md }", `prompt: ${JSON.stringify(LINK)}`)(factory);
      },
      local: blueprint("base/default", `, params: ${params}`),
      problems: () => problems.map((problem) => `factory.yaml ${problem}`),
    },
  ]),
  // What its gateOverrides can't change. Every object of JavaScript seems to have a constructor.
  ...([
    ["name a stage that the import doesn't have", "{ audit: { sign-off: null } }", ["blueprint: its gateOverrides names the stage audit, which base/default doesn't have"]],
    ["name a stage constructor", "{ constructor: {} }", ["blueprint: its gateOverrides names the stage constructor, which base/default doesn't have"]],
    ["remove a gate that the stage doesn't have", "{ review: { sign-off: null } }", ["blueprint: its gateOverrides removes the gate sign-off of review, which base/default doesn't have"]],
    ["remove a gate constructor", "{ plan: { constructor: null } }", ["blueprint: its gateOverrides removes the gate constructor of plan, which base/default doesn't have"]],
    ["add a gate with no prompt", "{ review: { sign-off: { outputs: Signed off. } } }", ["blueprint: its gateOverrides adds the gate sign-off to review with no prompt"]],
    ["add a gate with no outputs", "{ review: { sign-off: { prompt: Sign it off. } } }", ["blueprint: its gateOverrides adds the gate sign-off to review with no outputs"]],
    ["add a gate with neither", "{ review: { sign-off: {} } }", ["prompt", "outputs"].map((key) => `blueprint: its gateOverrides adds the gate sign-off to review with no ${key}`)],
    ["set an x-label", "{ plan: { approve-plan: { x-label: Flow/ask } } }", ["blueprint.gateOverrides.plan.approve-plan: must NOT have additional properties: x-label"]],
    ["give a gate as text", "{ review: { sign-off: Sign it off. } }", ["blueprint.gateOverrides.review.sign-off: must be object,null"]],
  ] as const).map(([what, overrides, problems]): [string, Wrong] => [`has gateOverrides that ${what}`, { local: blueprint("base/default", `, gateOverrides: ${overrides}`), problems: () => problems.map((problem) => `factory.yaml ${problem}`) }]),
  // What a worker that extends can't fill, in a shared reviewer that declares `how` and `link`, and in the last two rows additional_instructions too.
  ...([
    ["has a text and no slot to fill with it", "strict-reviewer", "", "Be strict.", ["it has text of its own, and base/reviewer declares no additional_instructions for it to fill"]],
    ["has params that name what the shared one doesn't declare", "reviewer", "{ tone: Kind. }", "", ["its params names tone, which base/reviewer doesn't declare"]],
    ["has params that give a choice a value that it doesn't have", "reviewer", "{ link: shut }", "", ["its params gives link the value shut, and it has only alone and closes"]],
    ["has params that give a slot a text with a tag", "reviewer", String.raw`{ how: "Ours.\n<slot name='x'/>" }`, "", ["its params gives how a text with the line <slot name='x'/>, which is a declaration tag"]],
    ["has two problems", "reviewer", "{ tone: Kind. }", "Be strict.", ["its params names tone, which base/reviewer doesn't declare", "it has text of its own, and base/reviewer declares no additional_instructions for it to fill"]],
    ["has a text with a tag", "reviewer", "", 'Be strict.\n\n  <slot name="x"/>', ['its own text has the line <slot name="x"/>, which is a declaration tag'], SLOT],
    ["has params that give a tag to what its own text fills", "reviewer", '{ additional_instructions: "<slot" }', "Be strict.", ["its params gives additional_instructions a text with the line <slot, which is a declaration tag"], SLOT],
  ] as [string, string, string, string, string[], string?][]).map(([what, name, params, text, problems, more = ""]): [string, Wrong] => [
    `has a worker that extends a shared one and ${what}`,
    {
      shared: reviewing(`${HOW}\n${LINK}\n${more}`),
      local: (folder) => writeWorker(folder, name, `extends: base/reviewer${params && `\nparams: ${params}`}`, text),
      problems: () => problems.map((problem) => `workers/${name}: ${problem}`),
    },
  ]),
  [
    "has a worker whose params give a slot an empty text",
    {
      shared: reviewing(HOW),
      local: (folder) => writeWorker(folder, "reviewer", 'extends: base/reviewer\nparams: { how: { text: "" } }', ""),
      problems: () => [": must be string", ".text: must NOT have fewer than 1 characters", String.raw`.text: must match pattern "\S"`, ": must match exactly one schema in oneOf"].map((why) => `workers/reviewer/worker.md params.how${why}`),
    },
  ],
  // With no shared worker to read, only what is wrong with the import is said.
  [
    "has a worker that extends one of an import file with a problem",
    {
      local: (folder) => { withImports(folder, { "base.yaml": importing("main") }); reviewer("extends: base/reviewer")(folder); },
      problems: () => [`${BASE}: its source names "main", and hive fetches only a commit by its 40-character SHA, as in owner/repo@<sha>`],
    },
  ],
  [
    "has a worker that extends one that may be in an imports that is closed",
    {
      local: (folder) => {
        reviewer("extends: base/reviewer")(folder);
        chmodSync(path.join(folder, "imports"), 0o000);
        return path.join(folder, "imports");
      },
      problems: (_, folder) => [`imports: it can't be read: EACCES: permission denied, scandir '${folder}/imports'`],
    },
  ],
  [
    "has a worker that extends one of a factory that can't be used",
    {
      shared: write("stages/plan.md", "<slot/>"),
      local: reviewer("extends: base/reviewer"),
      problems: (sha) => [`${BASE}: the factory in ${IN} of acme/parts at ${sha} can't be used:`, `${BASE}: stages/plan.md: its tag <slot/> has no name`],
    },
  ],
  // The result, which hive's own rules are checked on.
  [
    "puts its own foreman in the place of the shared one, and still selects that",
    {
      local: (folder) => { writeWorker(folder, "lead", "workerRole: foreman", "Lead."); replacing("foreman: lead")(folder); },
      problems: () => ["factory.yaml: it has 2 foremen, foreman and lead, and can have only one"],
    },
  ],
  ["doesn't select a worker that a step needs", { local: imports("default", "foreman"), problems: () => ["factory.yaml review: there is no agent reviewer in workers/"] }],
  ...["workers/reviewer/worker.md", "factory.yaml"].map((file): [string, Wrong] => [`imports a prompt that is ${file}`, { shared: planIs(file), problems: () => inPlace(file) }]),
  ...["Workers/other/worker.md", "worker\u{17F}/other/worker.md"].map((file): [string, Wrong] => [
    `imports a prompt that is ${file}, which a Mac takes for a worker.md`,
    {
      shared: (factory) => {
        mkdirSync(path.join(factory, path.dirname(file)), { recursive: true }); // On a Mac, that is a folder in workers.
        writeFileSync(path.join(factory, file), "---\ndescription: Theirs.\n---\nTheirs.\n");
        planIs(file)(factory);
      },
      problems: () => inPlace(file),
    },
  ]),
  ["imports a prompt that is a scorer.md", { shared: (factory) => { withSettings(SCORER_FILE, SCORER)(factory); planIs(SCORER_FILE)(factory); }, problems: () => inPlace(SCORER_FILE) }],
  [
    "imports a prompt in a folder called scorer.md",
    { shared: (factory) => { withSettings(`${SCORER_FILE}/plan.md`, "")(factory); planIs(`${SCORER_FILE}/plan.md`)(factory); }, problems: () => inPlace(`${SCORER_FILE}/plan.md`) },
  ],
  ...[SUITE_FILE, TASK_FILE, "benchmarks/speed/tasks/tidy.yml", `${SUITE_FILE}/plan.md`, `${TASK_FILE}/plan.md`].map((file): [string, Wrong] => [
    `imports a prompt that is ${file}`,
    { shared: (factory) => { withSettings(file, "Plan it.")(factory); planIs(file)(factory); }, problems: () => inPlace(file) },
  ]),
  ...([
    ["benchmarks", "a suite", withSettings(SUITE_FILE, SUITE)],
    ["benchmarks/speed/tasks", "a suite with a task", (folder) => { withSettings(SUITE_FILE, `${SUITE}\ntasks: [tidy]`)(folder); withSettings(TASK_FILE, WHOLE_TASK)(folder); }],
    ["scorers", "a scorer", withSettings(SCORER_FILE, SCORER)],
    ["Scorers", "a scorer", withSettings(SCORER_FILE, SCORER)],
    ["scorers/tone", "a scorer of that name", withSettings(SCORER_FILE, SCORER)],
    ["workers/helper", "a worker of that name", (folder) => writeWorker(folder, "helper", "description: Helps.", "You help.")],
    ["workers/helper", "a skill in a folder of that name with no worker.md", withSkills("workers/helper/skills/tidy")],
  ] as [string, string, (folder: string) => void][]).map(([file, what, local]): [string, Wrong] => [
    `has ${what} and imports a prompt that is a file called ${file}`,
    { shared: (factory) => { mkdirSync(path.dirname(path.join(factory, file)), { recursive: true }); write(file, "Plan it.\n")(factory); planIs(file)(factory); }, local, problems: () => inPlace(file) },
  ]),
  [
    "has a scorer with a runner and imports a worker that isn't there",
    {
      local: (folder, sha) => { withSettings(SCORER_FILE, `${SCORER}\nrunner: big`)(folder); imports("default", "foreman, reviewer, auditor")(folder, sha); },
      problems: (sha) => ["scorers/tone: it names a runner, and hive runs every agent on this computer", `${BASE}: it selects the worker auditor, and ${IN} has no workers/auditor/worker.md`],
    },
  ],
  ["has a prompt of its own that is an import file",{ local: ownBlueprint(planIs(BASE)), problems: () => inPlace(BASE) }],
  ["has a prompt of its own that is a folder", { local: ownBlueprint(asFolder("stages/plan.md")), problems: () => [`factory.yaml plan: its prompt stages/plan.md ${IS_FOLDER}`] }],
  ["has a prompt of its own that isn't there", { local: ownBlueprint((folder) => rmSync(path.join(folder, "stages/plan.md"))), problems: () => ["factory.yaml plan: its prompt stages/plan.md doesn't exist"] }],
  ["has a prompt of its own in its skills that isn't there", { local: ownBlueprint(planIs("skills/plan.md")), problems: () => ["factory.yaml plan: its prompt skills/plan.md doesn't exist"] }],
  [
    "has a prompt of its own with a wrong declaration in the SKILL.md of a skill",
    { local: ownBlueprint((folder) => planIn("skills/tidy/SKILL.md", `${TIDY}\n<slot/>\n`)(folder)), problems: () => ["skills/tidy/SKILL.md: its tag <slot/> has no name"] },
  ],
  // Where the expanded factory would have a file, or the folder, of a skill that is some folders down in its own.
  ...["skills/tidy/SKILL.md", "skills/tidy", "Skills/tidy/SKILL.md"].map((file): [string, Wrong] => [
    `has a prompt of its own that isn't there, ${file}, and a skill tidy that is in another folder`,
    { local: ownBlueprint((folder) => { withSkills("skills/code/tidy")(folder); planIs(file)(folder); }), problems: () => [`factory.yaml plan: its prompt ${file} doesn't exist`] },
  ]),
  [
    "has a prompt of its own that isn't there, where the skill that it selects goes",
    { shared: withSkills("skills/tidy"), local: ownBlueprint((folder) => { TAKES_TIDY(folder); planIs("skills/tidy/SKILL.md")(folder); }), problems: () => ["factory.yaml plan: its prompt skills/tidy/SKILL.md doesn't exist"] },
  ],
  [
    "has a prompt of its own that isn't there, where the SKILL.md that is another step's prompt would go",
    { local: ownBlueprint((folder) => { planIn("skills/tidy/SKILL.md", TIDY)(folder); swapped("stages/qa.md", "extended/skills/tidy/SKILL.md")(folder); }), problems: () => ["factory.yaml qa: its prompt extended/skills/tidy/SKILL.md doesn't exist"] },
  ],
  [
    "has a prompt of its own with a wrong declaration that is called as a file of a skill that is in another folder",
    {
      local: ownBlueprint((folder) => { withSkills("workers/foreman/skills/code/tidy")(folder); write("workers/foreman/skills/code/tidy/notes.md", "Notes.")(folder); planIn("workers/foreman/skills/tidy/notes.md", "<slot/>\n")(folder); }),
      problems: () => ["workers/foreman/skills/tidy/notes.md: its tag <slot/> has no name"],
    },
  ],
  // The skills of a worker that it selects.
  ...([
    ["a skill some folders down with hooks", skillsWith([`${ITS_SKILLS}/code/tidy`], "hooks: {}"), `${ITS_SKILLS}/code/tidy/SKILL.md: it has hooks, which would run commands outside the sandbox`],
    ["two skills of one name", withSkills(`${ITS_SKILLS}/a/tidy`, `${ITS_SKILLS}/b/tidy`), `${ITS_SKILLS}/a/tidy and ${ITS_SKILLS}/b/tidy: two skills have the name tidy`],
  ] as [string, (factory: string) => void, string][]).map(([what, shared, problem]): [string, Wrong] => [`selects a worker with ${what}`, { shared, problems: () => [`${BASE}: ${problem}`] }]),
  [
    "selects a worker with two skills of one name, one of them in a folder of its name in other capitals with no worker.md",
    {
      shared: withSkills(`${ITS_SKILLS}/code/tidy`, "workers/Reviewer/skills/tidy"),
      problems: () => [`${BASE}: workers/Reviewer/skills/tidy and ${ITS_SKILLS}/code/tidy: two skills have the name tidy`],
      skip: TWO_NAMES_ARE_ONE,
    },
  ],
  [
    "selects a worker with a skill with hooks, which one of its own takes the place of",
    { shared: skillsWith([`${ITS_SKILLS}/tidy`], "hooks: {}"), local: withSkills(`${ITS_SKILLS}/tidy`), problems: () => [`${BASE}: ${ITS_SKILLS}/tidy/SKILL.md: ${RUNS_HOOKS}`] },
  ],
  ...([["", "scandir"], ["/code/tidy/SKILL.md", "open"], ["/code/tidy/refs", "scandir"], ["/code/tidy/refs/notes.md", "open"]] as const).map(([at, call]): [string, Wrong] => [
    `selects a worker whose skills${at} is closed once it is fetched`,
    {
      shared: withNotes,
      local: closedOnceFetched(`${ITS_SKILLS}${at}`),
      problems: (sha) => [`${BASE}: ${ITS_SKILLS}${at}: it can't be read: EACCES: permission denied, ${call} '${importedAt(sha)}/${ITS_SKILLS}${at}'`],
    },
  ]),
  [
    "selects a worker with a file in the place of its skills",
    { shared: write(ITS_SKILLS, ""), problems: (sha) => [`${BASE}: ${ITS_SKILLS}: it can't be read: ENOTDIR: not a directory, scandir '${importedAt(sha)}/${ITS_SKILLS}'`] },
  ],
  [
    "selects a worker with a link in a skill that is in a folder of its name in other capitals with no worker.md",
    {
      shared: (factory) => { withSkills("workers/Reviewer/skills/tidy")(factory); symlinkSync("nowhere", path.join(factory, "workers/Reviewer/skills/tidy/notes.md")); },
      problems: () => isLink(`workers/${ANY_CASE ? "reviewer" : "Reviewer"}/skills/tidy/notes.md`),
    },
  ],
  ...["", "/code", "/code/tidy", "/code/tidy/SKILL.md", "/code/tidy/refs/notes.md", "/README.md"].map((at): [string, Wrong] => [
    `selects a worker whose skills${at} is a link`,
    { shared: (factory) => { withNotes(factory); linked(factory, `${ITS_SKILLS}${at}`); }, problems: () => isLink(`${ITS_SKILLS}${at}`) },
  ]),
  [
    "selects a worker with a link in its skills to a folder that has a link too, and one to nothing in a skill",
    {
      shared: (factory) => {
        withNotes(factory);
        for (const at of ["more/again", `${ITS_SKILLS}/code/tidy/gone`]) { mkdirSync(path.dirname(path.join(factory, at)), { recursive: true }); symlinkSync("nowhere", path.join(factory, at)); }
        symlinkSync("../../../more", path.join(factory, ITS_SKILLS, "more"));
      },
      problems: () => [...isLink(`${ITS_SKILLS}/code/tidy/gone`), ...isLink(`${ITS_SKILLS}/more`)],
    },
  ],
  [
    "has a prompt of its own that isn't there and is called as the skill of a worker that it selects",
    { shared: withSkills(`${ITS_SKILLS}/code/tidy`), local: ownBlueprint(planIs(`${ITS_SKILLS}/tidy/SKILL.md`)), problems: () => [`factory.yaml plan: its prompt ${ITS_SKILLS}/tidy/SKILL.md doesn't exist`] },
  ],
  // Steps inside a step.
  ...([
    // To a folder, which would be a problem of its own if hive followed the link.
    ["whose prompt is a link", (factory) => { wrapped()(factory); asFolder("stages/plan.md")(factory); linked(factory, "stages/plan.md"); }, "stages/plan.md"],
    ["whose prompt is in a folder that is a link", (factory) => { wrapped()(factory); linked(factory, "stages"); }, "stages"],
    ["at two levels, the lower with a prompt that is a link", (factory) => { wrapped(", more: { worker: other, start: { to: deep }, stages: { deep: { worker: foreman, prompt: { file: stages/pr.md }, to: end } }, to: end }")(factory); linked(factory, "stages/pr.md"); }, "stages/pr.md"],
    ["one of which extends, whose prompt is a link", (factory) => { wrapped(", more: { extends: base/default, to: end }")(factory); linked(factory, "stages/plan.md"); }, "stages/plan.md"],
  ] as [string, (factory: string) => void, string][]).map(([what, shared, link]): [string, Wrong] => [`imports a factory with steps inside a step ${what}`, { shared, problems: () => isLink(link) }]),
  [
    "imports only the workers of a factory with steps inside a step whose prompt is a link",
    { shared: (factory) => { wrapped()(factory); linked(factory, "stages/plan.md"); }, local: ownBlueprint(() => {}), problems: () => isLink("stages/plan.md") },
  ],
  [
    "imports a factory with a router as the x-model of a step inside a step",
    {
      shared: (factory) => { wrapped()(factory); swapped("prompt: { file: stages/plan.md }", "prompt: { file: stages/plan.md }, x-model: router:base/cheap")(factory); },
      problems: (sha) => [`${BASE}: the factory in ${IN} of acme/parts at ${sha} can't be used:`, `${BASE}: factory.yaml plan: its x-model is a router, which hive can't read yet`],
    },
  ],
  [
    "has params for a step with steps inside it",
    { shared: wrapped(), local: blueprint("base/default", ", params: { wrap: { how: Ours. } }"), problems: () => ["factory.yaml blueprint: its params names how of wrap, and wrap of base/default has no prompt"] },
  ],
  [
    "has gateOverrides that add a gate to a step with steps inside it",
    {
      shared: wrapped(),
      local: blueprint("base/default", ", gateOverrides: { wrap: { sign-off: { prompt: Sign it off., outputs: Signed off. } } }"),
      problems: () => ["factory.yaml wrap: it has steps inside it, so no agent runs at it: put its gates on a step inside it"],
    },
  ],
  [
    "imports workers and has two steps of one name, each with a prompt file of its own, one of them inside a step",
    {
      local: ownBlueprint((folder) => { wrapped()(folder); swapped("stages: { wrap:", "stages: { plan: { worker: foreman, prompt: { file: stages/pr.md }, to: end }, wrap:")(folder); }),
      problems: () => ["factory.yaml plan: more than one step has this name, and each needs one of its own, also inside a step"],
    },
  ],
  // Each worker is held to the repos of the factory that takes it, though the import has the one that it requires.
  ...([["takes a worker that requires", () => {}], ["has a worker that extends one which requires", (folder) => writeWorker(folder, "reviewer", "extends: base/reviewer\ndescription: Ours.", "")]] as [string, (folder: string) => void][]).map(([what, local]): [string, Wrong] => [
    `${what} a repo that only the import has`,
    { shared: requiringWeb, local, problems: () => ["workers/reviewer: its requiredRepos has acme/web, which the factory's repositories doesn't have"] },
  ]),
  // Two of them at once, each listed.
  ["has hooks and selects a worker that isn't there", { local: (folder, sha) => { write("factory.yaml", `${extending()}hooks: []\n`)(folder); imports("default", "foreman, reviewer, auditor")(folder, sha); }, problems: () => ["factory.yaml: it has hooks, which hive can't run yet", `${BASE}: it selects the worker auditor, and ${IN} has no workers/auditor/worker.md`] }],
];

for (const [what, { shared, local, problems, skip = false }] of WRONG) {
  test(`a factory that ${what} can't be used, and says so for its own folder`, { skip }, (t) => {
    const { folder, sha } = strictOf(t, shared);
    const shut = local?.(folder, sha);
    try {
      assert.throws(() => expanded(folder), (error) => {
        assert.ok(error instanceof FactoryError, String(error));
        const all = problems(sha, folder);
        assert.deepEqual(error.problems, all);
        assert.ok(error.message.startsWith(`${folder} can't be used:\n- `), error.message);
        const cause = all.find((problem) => !problem.endsWith(`the factory in ${IN} of acme/parts at ${sha} can't be used:`))!;
        assert.equal(error.inOneLine, `${folder} can't be used: ${cause.replace(/:$/, "")}`);
        return true;
      });
    } finally {
      if (typeof shut === "string") chmodSync(shut, 0o700); // So that it can be cleared away.
    }
    assert.deepEqual(kept(), []);
  });
}

/** Writes the settings block called `name` in `folder`, of an import. */
const block = (yaml: string, name = "strict") => (folder: string) => {
  mkdirSync(path.join(folder, "settings"), { recursive: true });
  writeFileSync(path.join(folder, "settings", `${name}.yaml`), `${yaml}\n`);
};
/** Writes several settings blocks, by their names. */
const blocks = (all: Record<string, string>) => (folder: string) => { for (const [name, yaml] of Object.entries(all)) block(yaml, name)(folder); };
/** Has the factory or routine in `folder` have `top` at the top of its factory.yaml in place of its own workerDefaults. */
const topped = (folder: string, top: object) => {
  const { workerDefaults: _, blueprint, ...rest } = parse(readFileSync(path.join(folder, "factory.yaml"), "utf8"));
  writeFileSync(path.join(folder, "factory.yaml"), stringify({ ...rest, ...top, blueprint }));
};
/** Has imports/base.yaml of the factory or routine in `folder` select the settings `names` too. */
const selecting = (folder: string, names = "strict") => appendFileSync(path.join(folder, BASE), `settings: { include: [${names}] }\n`);

const HIGH = { harness: { type: "claude-code", model: "opus", reasoningLevel: "high" } };
const HIGH_BLOCK = `workerDefaults: ${JSON.stringify(HIGH)}`;
/** A block with other workerDefaults, and with what hive refuses in one that is extended. */
const OTHER_BLOCK = "hooks: []\nworkerDefaults: { model: haiku }";
const FROM_BLOCK = { extends: "base/strict" };
const HAIKU = { model: "haiku" };
const HAIKU_BLOCK = `workerDefaults: ${JSON.stringify(HAIKU)}`;
const FROM_TWO = { extends: ["base/strict", "base/late"] };
const LET_BE = { harness: { ...HIGH.harness, auth: null }, runner: null, secrets: [] };

/** Each row is a factory or a routine that imports, how it is made with its import changed, the folder of that import, one with a blueprint of its own that is like the import's, and how hive reads its agents. */
const EXTENDERS: [owner: string, make: (t: TestContext, change: (shared: string) => void) => { folder: string; sha: string }, at: string, own: string, agents: (folder: string) => Factory["agents"][string][]][] = [
  ["a factory", strictOf, IN, FACTORY, (folder) => Object.values(readFactory(expanded(folder)).agents)],
  ["a routine", sharedRoutine, "routines/dead-code", ROUTINE, (folder) => [readOwnRoutine(folder).agent]],
];

/** Each row is what a factory or a routine has at the top of its factory.yaml, how its import gets the block, the workerDefaults that it then has, what else is changed in its own folder, and the settings that its import selects, where that isn't only strict. */
const SETTLED_BY: [what: string, top: object, shared: (folder: string) => void, gives: object, local?: (folder: string, sha: string, own: string) => void, selects?: string][] = [
  ["that extends a settings block has its workerDefaults", FROM_BLOCK, block(HIGH_BLOCK), HIGH],
  ["that extends a settings block and has workerDefaults of its own keeps those whole", { ...FROM_BLOCK, workerDefaults: { model: "haiku" } }, block(HIGH_BLOCK), { model: "haiku" }],
  ["that extends a list of one settings block has its workerDefaults", { extends: ["base/strict"] }, block(HIGH_BLOCK), HIGH],
  [
    "with a blueprint of its own can extend a settings block of a repo with no factory.yaml",
    FROM_BLOCK,
    (folder) => block(HIGH_BLOCK)(path.join(folder, "../..")),
    HIGH,
    (folder, sha, own) => {
      cpSync(own, folder, { recursive: true });
      withImports(folder, { "base.yaml": `source: acme/parts@${sha}\n` });
    },
  ],
  [
    "that extends a settings block has nothing against what hive leaves alone there",
    FROM_BLOCK,
    block(stringify({ description: "Ours.", integrations: [{ type: "linear" }], scorerDefaults: { model: "router:base/cheap", runner: "big" }, "x-may": "read", secrets: [], networkPolicy: null, workerDefaults: LET_BE })),
    LET_BE,
  ],
  ["whose import selects a settings block with hooks that nothing extends can be used", { workerDefaults: { model: "haiku" } }, block(`hooks: []\n${HIGH_BLOCK}`), { model: "haiku" }],
  [
    "that extends one of the two settings blocks that its import selects reads nothing of the other",
    FROM_BLOCK,
    (folder) => { block(HIGH_BLOCK)(folder); block(OTHER_BLOCK, "loose")(folder); },
    HIGH,
    undefined,
    "strict, loose",
  ],
  [
    "that extends a settings block reads nothing of the one of that name that another import selects",
    FROM_BLOCK,
    (folder) => { block(HIGH_BLOCK)(folder); block(OTHER_BLOCK)(path.join(folder, "../..")); },
    HIGH,
    (folder, sha) => void withImports(folder, { "other.yaml": `source: acme/parts@${sha}\nsettings: { include: [strict] }\n` }),
  ],
  [
    "that extends a settings block with none of its own takes the workerDefaults of the last block that this one extends",
    FROM_BLOCK,
    blocks({ strict: "extends: [first, second]", first: HAIKU_BLOCK, second: HIGH_BLOCK }),
    HIGH,
  ],
  ["that extends a settings block takes its workerDefaults over those of the block that it extends", FROM_BLOCK, blocks({ strict: `extends: first\n${HIGH_BLOCK}`, first: HAIKU_BLOCK }), HIGH],
  [
    "that extends two settings blocks takes the workerDefaults of the later one, which come from the block that it extends",
    FROM_TWO,
    blocks({ strict: `extends: first\n${HAIKU_BLOCK}`, late: "extends: first", first: HIGH_BLOCK }),
    HIGH,
    undefined,
    "strict, late",
  ],
  ["that extends two settings blocks and has workerDefaults of its own keeps those", { ...FROM_TWO, workerDefaults: { model: "sonnet" } }, blocks({ strict: HIGH_BLOCK, late: HAIKU_BLOCK }), { model: "sonnet" }, undefined, "strict, late"],
  ["that extends two settings blocks takes the workerDefaults of the first when the later one has none", FROM_TWO, blocks({ strict: HIGH_BLOCK, late: "description: Ours." }), HIGH, undefined, "strict, late"],
  [
    "that extends settings blocks of two imports goes by the order of its list",
    { extends: ["other/strict", "base/strict"] },
    (folder) => { block(HIGH_BLOCK)(folder); block(HAIKU_BLOCK)(path.join(folder, "../..")); },
    HIGH,
    (folder, sha) => void withImports(folder, { "other.yaml": `source: acme/parts@${sha}\nsettings: { include: [strict] }\n` }),
  ],
];

for (const [owner, make, , own, agents] of EXTENDERS) {
  for (const [what, top, shared, gives, local, selects] of SETTLED_BY) {
    test(`${owner} ${what}`, (t) => {
      const { folder, sha } = make(t, shared);
      local?.(folder, sha, own);
      topped(folder, top);
      selecting(folder, selects);
      const { extends: from, workerDefaults } = parse(readFileSync(path.join(expanded(folder), "factory.yaml"), "utf8"));
      assert.deepEqual([from, workerDefaults], [undefined, gives]);
      const [model, effort] = "model" in gives ? [gives.model, ""] : ["opus", "high"];
      for (const agent of agents(folder)) assert.deepEqual([agent.model, agent.effort], [model, effort], agent.name);
    });
  }
}

test("a factory can extend an import that itself extends a settings block, whose workerDefaults don't come along", (t) => {
  const { folder, sha, commitFactory } = strictOf(t, block(HIGH_BLOCK));
  const outer = commitFactory((factory) => {
    withImports(factory, { "more.yaml": `source: acme/parts@${sha}\npath: ${IN}\nsettings: { include: [strict] }\n` });
    topped(factory, { extends: "more/strict" });
  });
  strict(folder, outer);
  assert.deepEqual(readFactory(expanded(folder)), { ...readFactory(FACTORY), name: "Strict" });
});

test("a routine that extends a settings block and a blueprint has the block's workerDefaults, and its own x-hive with what comes with the blueprint", (t) => {
  const { folder } = sharedRoutine(t, (shared) => { block(HIGH_BLOCK)(shared); topped(shared, { workerDefaults: HIGH, "x-hive": { pulls: 5 } }); });
  topped(folder, { ...FROM_BLOCK, "x-hive": { uses: 3 } });
  selecting(folder);
  const { extends: from, workerDefaults, "x-hive": ours } = parse(readFileSync(path.join(expanded(folder), "factory.yaml"), "utf8"));
  assert.deepEqual([from, workerDefaults, ours], [undefined, HIGH, { uses: 3, pulls: 5 }]);
});

test("hive expand prints a factory that extends a settings block with the block's workerDefaults and no extends", (t) => {
  const { folder } = strictOf(t, block(HIGH_BLOCK));
  topped(folder, FROM_BLOCK);
  selecting(folder);
  const { status, stdout, stderr } = hive(folder, "expand", folder);
  assert.deepEqual([status, stderr], [0, ""]);
  const { blueprint, ...top } = parse(stdout.slice(stdout.indexOf("\n\n")));
  assert.deepEqual(top, { schemaVersion: "0.2.0", name: "Strict", repositories: [], workerDefaults: HIGH });
  assert.deepEqual(blueprint, parse(readFileSync(path.join(FACTORY, "factory.yaml"), "utf8")).blueprint);
});

const BLOCK = `${BASE}: settings strict`;
const NO_HOOKS = "it has hooks, which hive can't run yet";
const notGiven = (key: string) => `it has ${key}, which hive can't give an agent yet`;

/** Each row is what is wrong with the settings that a factory or a routine extends: how its import gets the block, the problems, by the commit and the import's folder, and where they differ from a plain `extends: base/strict`, what is at the top of its factory.yaml and the settings that its import selects, with none when that is null. */
const SETTINGS_WRONG: [what: string, shared: (folder: string) => void, problems: (sha: string, at: string) => string[], top?: object, selects?: string | null][] = [
  ["extends a settings block that its import doesn't select", block(HIGH_BLOCK), () => [`factory.yaml: it extends base/strict, and ${BASE} doesn't select the settings strict`], FROM_BLOCK, null],
  ["extends a settings block of an import that isn't there", block(HIGH_BLOCK), () => ["factory.yaml: it extends other/strict, and there is no imports/other.yaml"], { extends: "other/strict" }],
  ["extends settings by a plain name", block(HIGH_BLOCK), () => ['factory.yaml: it extends "strict", which must be as in <import>/<settings>'], { extends: "strict" }],
  ["extends settings by a list of one plain name", block(HIGH_BLOCK), () => ['factory.yaml: it extends "strict", which must be as in <import>/<settings>'], { extends: ["strict"] }],
  [
    "extends two settings by a list with nothing right in it",
    block(HIGH_BLOCK),
    () => ['factory.yaml: it extends "strict", which must be as in <import>/<settings>', `factory.yaml: it extends base/late, and ${BASE} doesn't select the settings late`],
    { extends: ["strict", "base/late"] },
  ],
  ["extends a settings block that isn't there", () => {}, (sha) => [`${BASE}: acme/parts at ${sha} has no settings/strict.yaml`]],
  ["selects a settings block that isn't there and extends none", () => {}, (sha) => [`${BASE}: acme/parts at ${sha} has no settings/strict.yaml`], { workerDefaults: HIGH }],
  ["extends a settings block that is there only in other capitals", block(HIGH_BLOCK, "Strict"), (sha) => [`${BASE}: acme/parts at ${sha} has no settings/strict.yaml`]],
  ["extends a settings block that isn't there, of an import with no factory.yaml", (folder) => rmSync(path.join(folder, "factory.yaml")), (sha, at) => [`${BASE}: acme/parts at ${sha} has no settings/strict.yaml`, `${BASE}: acme/parts at ${sha} has no factory.yaml in ${at}`]],
  ...["settings/strict.yaml", "settings"].map((file): (typeof SETTINGS_WRONG)[number] => [`extends settings whose ${file} is a link`, (folder) => { block(HIGH_BLOCK)(folder); linked(folder, file); }, (_, at) => [`${BASE}: ${file} in ${at} is a link, and hive takes only files`]]),
  ["extends a settings block that is a folder", (folder) => { block(HIGH_BLOCK)(folder); asFolder("settings/strict.yaml")(folder); }, () => [`${BLOCK}: it ${IS_FOLDER}`]],
  ["extends a settings block of an import with a plain file in the place of settings", write("settings", ""), (sha) => [`${BASE}: acme/parts at ${sha} has no settings/strict.yaml`]],
  ["extends a settings block that isn't YAML",block("description: 'Ours"), () => [`${BLOCK}: Missing closing 'quote at line 2, column 1:`]],
  ["extends a settings block that fails the schema", block("workerDefaults: { model: opus, effort: high }\nmodel: opus"), () => [`${BLOCK}: must NOT have additional properties: model`, `${BLOCK} workerDefaults: must NOT have additional properties: effort`]],
  ["extends a settings block that extends one of another source", block(`extends: { source: acme/more, name: base }\n${HIGH_BLOCK}`), () => [`${BLOCK}: it extends a block of another source, which hive can't read yet`]],
  ["extends a settings block that extends a list of both kinds", block(`extends: [parent, { source: acme/more, name: parent }]\n${HIGH_BLOCK}`), (sha) => [`${BLOCK}: it extends a block of another source, which hive can't read yet`, `${BASE}: acme/parts at ${sha} has no settings/parent.yaml`]],
  ["extends a settings block that extends one with hooks", blocks({ strict: `extends: parent\n${HIGH_BLOCK}`, parent: `hooks: []\n${HIGH_BLOCK}` }), () => [`${BASE}: settings parent: ${NO_HOOKS}`]],
  [
    "extends two settings blocks that both extend one with hooks",
    blocks({ strict: `extends: parent\n${HIGH_BLOCK}`, late: "extends: parent", parent: "hooks: []" }),
    () => [`${BASE}: settings parent: ${NO_HOOKS}`],
    FROM_TWO,
    "strict, late",
  ],
  ["extends a settings block that extends one that isn't there", block(`extends: parent\n${HIGH_BLOCK}`), (sha) => [`${BASE}: acme/parts at ${sha} has no settings/parent.yaml`]],
  [
    "extends a settings block that extends one that is a link",
    (folder) => { blocks({ strict: `extends: parent\n${HIGH_BLOCK}`, parent: HIGH_BLOCK })(folder); linked(folder, "settings/parent.yaml"); },
    (_, at) => [`${BASE}: settings/parent.yaml in ${at} is a link, and hive takes only files`],
  ],
  [
    "extends a settings block that extends one by a path",
    block(`extends: ../strict\n${HIGH_BLOCK}`),
    () => ['must match pattern "^[^/\\\\:*?\\[\\]\\s]+$"', "must be object", "must match a schema in anyOf", "must be array", "must match exactly one schema in oneOf"].map((problem) => `${BLOCK} extends: ${problem}`),
  ],
  ["extends a settings block that extends itself", block(`extends: strict\n${HIGH_BLOCK}`), () => [`${BLOCK}: it extends itself`]],
  ["extends a settings block that extends itself through another", blocks({ strict: `extends: b\n${HIGH_BLOCK}`, b: "extends: strict" }), () => [`${BLOCK}: it extends itself, through b`]],
  ["extends a settings block that extends itself through two others", blocks({ strict: `extends: b\n${HIGH_BLOCK}`, b: "extends: c", c: "extends: strict" }), () => [`${BLOCK}: it extends itself, through b and c`]],
  ["extends a settings block that leads to a circle", blocks({ strict: `extends: a\n${HIGH_BLOCK}`, a: "extends: b", b: "extends: a" }), () => [`${BASE}: settings a: it extends itself, through b`]],
  ["extends both settings blocks of a circle", blocks({ strict: `extends: late\n${HIGH_BLOCK}`, late: "extends: strict" }), () => [`${BLOCK}: it extends itself, through late`], FROM_TWO, "late, strict"],
  ["extends a settings block and has no workerDefaults, and nor has the block", block("description: Ours."), () => ["factory.yaml: neither it nor the settings that it extends has workerDefaults"]],
  [
    "extends a settings block with what hive can't carry out at its top",
    block('hooks: []\nmcpServers: { docs: { url: "https://example.com" } }\nsecrets: [NPM_TOKEN]\ncloudProviders: { aws: { roleArn: "arn:aws:iam::1:role/one" } }\nnetworkPolicy: {}\nagentDefaults: { model: opus }'),
    () => [
      NO_HOOKS,
      "it has a networkPolicy, which hive can't carry out yet",
      ...["mcpServers", "secrets"].map(notGiven),
      "it has cloudProviders, which hive gives no agent, since hive issues no identity for a cloud to trust",
      "agentDefaults is the spec's old name for workerDefaults, and hive reads only workerDefaults",
    ].map((problem) => `${BLOCK}: ${problem}`),
  ],
  [
    "extends a settings block with what hive can't carry out in its workerDefaults",
    block('workerDefaults:\n  hooks: []\n  runner: big\n  x-may: read\n  x-hive: { may: read }\n  harness: { type: claude-code, model: router:base/cheap, reasoningLevel: ultra, auth: { source: environment } }'),
    () => [
      NO_HOOKS,
      "its harness has auth, which hive can't carry out yet",
      "it names a runner, and hive runs every agent on this computer",
      "its model is a router, which hive can't read yet",
      NOT_THERE,
      "its x-hive has may, which hive doesn't know there",
      'its reasoningLevel is "ultra", and hive can only give low, medium, high, xhigh or max',
    ].map((problem) => `${BLOCK} workerDefaults: ${problem}`),
  ],
  ["extends a settings block with hooks, and has workerDefaults of its own", block(`hooks: []\n${HIGH_BLOCK}`), () => [`${BLOCK}: ${NO_HOOKS}`], { ...FROM_BLOCK, workerDefaults: HIGH }],
];

for (const [owner, make, at, , agents] of EXTENDERS) {
  for (const [what, shared, problems, top = FROM_BLOCK, selects = "strict"] of SETTINGS_WRONG) {
    test(`${owner} that ${what} can't be used`, (t) => {
      const { folder, sha } = make(t, shared);
      topped(folder, top);
      if (selects !== null) selecting(folder, selects);
      assert.deepEqual(problemsIn(() => agents(folder)), problems(sha, at));
      assert.deepEqual(kept(), []);
    });
  }
}

for (const [key, value] of [["mcpServers", '{ docs: { url: "https://example.com" } }'], ["secrets", "[NPM_TOKEN]"]] as const) {
  test(`a factory that an older hive expanded, which extends a settings block with ${key} at its top, is refused all the same`, (t) => {
    const { folder, sha, commit } = strictOf(t, block(HIGH_BLOCK));
    topped(folder, FROM_BLOCK);
    selecting(folder);
    const plain = expanded(folder); // What is at the top of the block doesn't go into it, so the older hive made the same one of a block with it.
    swap(folder, BASE, sha, commit((work) => block(`${key}: ${value}\n${HIGH_BLOCK}`)(path.join(work, IN))));
    writeFileSync(olderRecord(folder, "41", plain), JSON.stringify(path.basename(plain)));
    assert.deepEqual(problemsIn(() => expanded(folder)), [`${BLOCK}: ${notGiven(key)}`]);
  });
}

/** Each row is what is closed in the fetched folder of an import that selects the settings strict and loose, by its path from there, the mode that it then has, and the problems, by that folder, the commit and the import's folder in the repo. */
const SETTINGS_CLOSED: [what: string, shut: string, mode: number, problems: (root: string, sha: string, at: string) => string[]][] = [
  ["a settings that is closed", "settings", 0o000, (root) => ["strict", "loose"].map((name) => `${BASE}: settings ${name}: it can't be read: EACCES: permission denied, lstat '${root}/settings/${name}.yaml'`)],
  ["a settings that can be entered and not listed", "settings", 0o111, (root) => ["strict", "loose"].map((name) => `${BASE}: settings ${name}: it can't be read: EACCES: permission denied, scandir '${root}/settings'`)],
  ["a settings block that is closed", "settings/strict.yaml", 0o000, (root) => [`${BLOCK}: it can't be read: EACCES: permission denied, open '${root}/settings/strict.yaml'`]],
  [
    "a folder that is closed",
    ".",
    0o000,
    (root, sha, at) => [
      ...["strict", "loose"].map((name) => `${BASE}: settings ${name}: it can't be read: EACCES: permission denied, lstat '${root}/settings'`),
      `${BASE}: the factory in ${at} of acme/parts at ${sha} can't be read: EACCES: permission denied, lstat '${root}/factory.yaml'`,
    ],
  ],
];

for (const [owner, make, at, , agents] of EXTENDERS) {
  for (const [what, shut, mode, problems] of SETTINGS_CLOSED) {
    test(`${owner} that extends a settings block of an import with ${what} can't be used`, (t) => {
      const { folder, sha } = make(t, (shared) => { block(HIGH_BLOCK)(shared); block(OTHER_BLOCK, "loose")(shared); });
      topped(folder, FROM_BLOCK);
      selecting(folder, "strict, loose");
      fetchImport(readImports(folder).imports[0]!);
      const root = path.join(homedir(), ".hive/sources/exact/github.com/acme/parts", sha, at);
      chmodSync(path.join(root, shut), mode);
      try {
        assert.deepEqual(problemsIn(() => agents(folder)), problems(root, sha, at));
      } finally {
        chmodSync(path.join(root, shut), 0o700);
      }
    });
  }
}

const noSkill = (...at: string[]) => at.map((each) => `${each}: hive gives no agent a skill yet in a routine`);
/** What is told of a skill's `name`, as it is shown, that breaks the rules for one. */
const badName = (name: string) => `its name ${name} is no skill's name, which has 1 to 64 of a-z, 0-9 and -, with no - first, last or twice in a row`;
/** What is told of a skill's `key`, such as its name, that YAML reads as `value`, a number or the like. */
const notText = (key: string, value: string) => `YAML reads its ${key} as ${value}, and not as text: put it in quotes`;
const LETS_TOOLS = "it has allowed-tools, which would let the agent use tools that hive doesn't allow";
const RUNS_HOOKS = "it has hooks, which would run commands outside the sandbox";
/** A name for a skill that is as long as one can be. */
const LONGEST = "a".repeat(64);
/** Closes the folder `at`, once it is made with a folder in it, as far as `mode` says, and gives it back. */
const closingMade = (at: string, mode: number) => (folder: string) => {
  overriding(`${at}/reviewer`)(folder);
  chmodSync(path.join(folder, at), mode);
  return path.join(folder, at);
};
/** Puts a link to nothing at `at`, in a folder that is made for it. */
const leadingNowhere = (at: string) => (folder: string) => {
  mkdirSync(path.dirname(path.join(folder, at)), { recursive: true });
  symlinkSync("nowhere", path.join(folder, at));
};

/** Each row is skills with nothing wrong in them that are put in the folder of a factory, and where each is in what that expands to. */
const SKILLED: [what: string, change: (folder: string) => void, files: string[]][] = [
  ["a skill", withSkills("skills/tidy"), ["skills/tidy/SKILL.md"]],
  ["a skill of a worker", withSkills("workers/foreman/skills/tidy"), ["workers/foreman/skills/tidy/SKILL.md"]],
  ["a skill of a worker in a folder of its name in other capitals", withSkills("workers/Reviewer/skills/tidy"), ["workers/reviewer/skills/tidy/SKILL.md"]],
  ["a skill some folders down", withSkills("skills/code/web/tidy"), ["skills/tidy/SKILL.md"]],
  ["two skills and one of a worker", withSkills("workers/foreman/skills/look", "skills/tidy", "skills/look"), ["skills/look/SKILL.md", "skills/tidy/SKILL.md", "workers/foreman/skills/look/SKILL.md"]],
  [
    "a skill with the longest name and description, and with each key that hive takes",
    skillWith(`skills/${LONGEST}`, `name: ${LONGEST}`, `description: ${"é".repeat(1023)}🐝`, "license: MIT", "compatibility: Any.", "metadata: { author: us }"),
    [`skills/${LONGEST}/SKILL.md`],
  ],
  ...["404", "true"].map((name): (typeof SKILLED)[number] => [`a skill called ${name} in quotes, as its folder is`, skillWith(`skills/${name}`, `name: "${name}"`, DESCRIBED), [`skills/${name}/SKILL.md`]]),
  ["a skill beside a link back to its skills", (folder) => { withSkills("skills/tidy")(folder); symlinkSync(".", path.join(folder, "skills/again")); }, ["skills/tidy/SKILL.md"]],
];
for (const [what, change, files] of SKILLED) {
  for (const [which, make] of [["imports nothing", copyOfFactory], ["imports", (t: TestContext) => strictOf(t).folder]] as const) {
    test(`a factory that ${which} and has ${what} can be used, and is expanded with what it has`, (t) => {
      const folder = make(t);
      const before = expanded(folder); // So that a record of it is there, which must not hide what is put in it after that.
      change(folder);
      const plain = expanded(folder);
      assert.deepEqual(readFactory(plain), readFactory(before));
      assert.deepEqual(filesIn(plain).filter((file) => file.endsWith("/SKILL.md")), files);
    });
  }
}

/** Whether a file is in the skills of a factory or of a worker of it, by its path from the factory's folder, also for a Mac. */
const IN_SKILLS = /^(workers\/[^/]+\/)?skills(\/|$)/i;
/** The files of the factory in `folder` that are in such skills, by their paths, each with its bytes. */
const skillsIn = (folder: string) => Object.fromEntries(filesIn(folder).filter((file) => IN_SKILLS.test(file)).map((file) => [file, readFileSync(path.join(folder, file)).toString("latin1")]));

for (const [which, make] of [["imports nothing", copyOfFactory], ["imports", (t: TestContext) => strictOf(t).folder]] as const) {
  test(`a factory that ${which} is expanded with every file of each skill, at the path that the spec has for it, which hive expand lists, and into another folder when a byte of one differs`, (t) => {
    const folder = make(t);
    withSkills("skills/code/tidy")(folder);
    skillsWith(["workers/foreman/skills/tidy"], "license: MIT")(folder);
    const own = path.join(folder, "skills/code/tidy");
    const notes = path.join(own, "references/deep/notes.md");
    mkdirSync(path.dirname(notes), { recursive: true });
    writeFileSync(notes, "Tidy with care.\n");
    writeFileSync(path.join(own, ".shown"), Buffer.from([0xff, 0x00, 0x0a])); // No text in UTF-8.
    writeFileSync(path.join(folder, "skills/code/README.md"), "In no skill.\n");
    const [text, license] = [TIDY, TIDY.replace("\n---\nTidy", "\nlicense: MIT\n---\nTidy")].map((each) => `${each}\n`);
    const files = { "skills/tidy/.shown": "\u{ff}\0\n", "skills/tidy/SKILL.md": text, "skills/tidy/references/deep/notes.md": "Tidy with care.\n", "workers/foreman/skills/tidy/SKILL.md": license };
    const plain = expanded(folder);
    assert.deepEqual(skillsIn(plain), files);

    const { status, stdout, stderr } = hive(folder, "expand", folder);
    assert.deepEqual([status, stderr], [0, ""]);
    const printed = stdout.slice(0, stdout.indexOf("\n\n")).split("\n");
    assert.equal(printed[0], `${folder} expands to ${plain}, with these files:`);
    assert.deepEqual(printed.map((line) => line.trim()).filter((line) => IN_SKILLS.test(line)), Object.keys(files));

    writeFileSync(notes, "Tidy with cure.\n");
    const other = expanded(folder);
    assert.notEqual(other, plain);
    assert.deepEqual(skillsIn(other), { ...files, "skills/tidy/references/deep/notes.md": "Tidy with cure.\n" });
    writeFileSync(notes, "Tidy with care.\n");
    assert.equal(expanded(folder), plain);
  });
}

/** Each row is what is put in the folder of a factory beside the files that hive reads, and the problems that this gives, none when it can still be used as if that weren't there. `change` gives back a folder that it closed, for the test to open again. `skip` is as TWO_NAMES_ARE_ONE has it. */
const BESIDE: [what: string, change: (folder: string) => string | void, problems: (folder: string) => string[], skip?: string | false][] = [
  ["a skill and an automation that is on", (folder) => { withSkills("skills/tidy")(folder); automation("nightly", SCHEDULE)(folder); }, () => [isOn("nightly")]],
  // Each has its own SKILL.md, in skills/tidy, and what is told of that file.
  ...([
    ["no frontmatter", skillFile("skills/tidy", "Tidy it.\n"), "it has no frontmatter"],
    ["a list as its frontmatter", skillWith("skills/tidy", "- name: tidy"), "it has no frontmatter"],
    ["an empty frontmatter", skillWith("skills/tidy"), "it has no name", "it has no description"],
    ["a frontmatter that isn't YAML", skillWith("skills/tidy", "name: tidy", "description: 'Tidies."), "Missing closing 'quote at line 4, column 1:"],
    ["no name", skillWith("skills/tidy", DESCRIBED), "it has no name"],
    ["a name of null", skillWith("skills/tidy", "name: null", DESCRIBED), "it has no name"],
    ["a name that is a number", skillWith("skills/tidy", "name: 7", DESCRIBED), notText("name", "7")],
    ["a name that is a list with itself in it", skillWith("skills/tidy", "name: &a [*a]", DESCRIBED), "YAML doesn't read its name as text"],
    ["a name that is a mapping", skillWith("skills/tidy", "name: { first: tidy }", DESCRIBED), "YAML doesn't read its name as text"],
    ["a name that is a date, as its tag says", skillWith("skills/tidy", "name: !!timestamp 2026-12-23", DESCRIBED), "YAML doesn't read its name as text"],
    ["the name of another folder", skillWith("skills/tidy", "name: look", DESCRIBED), 'its name "look" is not its folder\'s, "tidy"'],
    ["a name that is neither right nor its folder's", skillWith("skills/tidy", "name: Look", DESCRIBED), badName('"Look"'), 'its name "Look" is not its folder\'s, "tidy"'],
    ["no description", skillWith("skills/tidy", "name: tidy"), "it has no description"],
    ["an empty description", skillWith("skills/tidy", "name: tidy", 'description: ""'), "it has no description"],
    ["a blank description", skillWith("skills/tidy", "name: tidy", 'description: " "'), "it has no description"],
    ["a description of null", skillWith("skills/tidy", "name: tidy", "description:"), "it has no description"],
    ["a description that is a number", skillWith("skills/tidy", "name: tidy", "description: 2024"), notText("description", "2024")],
    ["a description that is a list", skillWith("skills/tidy", "name: tidy", "description: [Tidies.]"), "YAML doesn't read its description as text"],
    ["a description of 1025 characters", skillWith("skills/tidy", "name: tidy", `description: ${"a".repeat(1025)}`), "its description has 1025 characters, and a skill's has at most 1024"],
    ["allowed-tools", skillsWith(["skills/tidy"], "allowed-tools: Bash"), LETS_TOOLS],
    ["an allowed-tools of null", skillsWith(["skills/tidy"], "allowed-tools:"), LETS_TOOLS],
    ["hooks", skillsWith(["skills/tidy"], "hooks: { PreToolUse: [] }"), RUNS_HOOKS],
    ["context", skillsWith(["skills/tidy"], "context: fork"), "it has context, which would start a subagent"],
    ["agent", skillsWith(["skills/tidy"], "agent: Explore"), "it has agent, which would start a subagent"],
    ["a key that hive doesn't know", skillsWith(["skills/tidy"], "model: opus"), "it has model, which hive takes in no skill"],
    [
      "all kinds of problem in its frontmatter",
      skillWith("skills/tidy", "shift: night", "hooks: {}", 'description: ""', "name: Look"),
      badName('"Look"'), 'its name "Look" is not its folder\'s, "tidy"', "it has no description", "it has shift, which hive takes in no skill", RUNS_HOOKS,
    ],
  ] as [what: string, change: (folder: string) => void, ...problems: string[]][]).map(([what, change, ...problems]): (typeof BESIDE)[number] => [
    `a skill with ${what}`,
    change,
    () => problems.map((problem) => `skills/tidy/SKILL.md: ${problem}`),
  ]),
  ...["Tidy", "-tidy", "tidy-", "ti--dy", `${LONGEST}a`].map((name): (typeof BESIDE)[number] => [
    `a skill called ${name}, as its folder is`,
    withSkills(`skills/${name}`),
    () => [`skills/${name}/SKILL.md: ${badName(`"${name}"`)}`],
  ]),
  // Each is a name that a skill can have, and that YAML reads as something else than text when it isn't in quotes.
  ...["404", "true"].map((name): (typeof BESIDE)[number] => [`a skill called ${name} with no quotes, as its folder is`, withSkills(`skills/${name}`), () => [`skills/${name}/SKILL.md: ${notText("name", name)}`]]),
  [
    "a skill whose SKILL.md is closed",
    (folder) => { withSkills("skills/tidy")(folder); chmodSync(path.join(folder, "skills/tidy/SKILL.md"), 0o000); },
    (folder) => [`skills/tidy/SKILL.md: it can't be read: EACCES: permission denied, open '${folder}/skills/tidy/SKILL.md'`],
  ],
  [
    "a skill some folders down with a closed file beside its SKILL.md",
    (folder) => { withSkills("skills/code/tidy")(folder); mkdirSync(path.join(folder, "skills/code/tidy/references")); write("skills/code/tidy/references/notes.md", "")(folder); chmodSync(path.join(folder, "skills/code/tidy/references/notes.md"), 0o000); },
    (folder) => [`skills/code/tidy/references/notes.md: it can't be read: EACCES: permission denied, open '${folder}/skills/code/tidy/references/notes.md'`],
  ],
  [
    "a SKILL.md with hooks right in its skills, beside a skill",
    (folder) => { skillsWith(["skills"], "hooks: {}")(folder); withSkills("skills/tidy")(folder); },
    () => ["skills/SKILL.md: a skill is a folder in skills/"],
  ],
  [
    "a SKILL.md with hooks right in the skills of a worker",
    skillsWith(["workers/foreman/skills"], "hooks: {}"),
    () => ["workers/foreman/skills/SKILL.md: a skill is a folder in workers/foreman/skills/"],
  ],
  [
    "skills inside a skill, each with the nearest one around it",
    (folder) => { withSkills("skills/tidy", "skills/tidy/more/look")(folder); skillWith("skills/tidy/more/look/tidy", "name: tidy")(folder); },
    () => [
      "skills/tidy/more/look/SKILL.md: it is inside the skill skills/tidy",
      "skills/tidy/more/look/tidy/SKILL.md: it is inside the skill skills/tidy/more/look",
      "skills/tidy/more/look/tidy/SKILL.md: it has no description",
    ],
  ],
  [
    "three skills of one name, one of them in a folder of the same name as another's, and one of that name of a worker",
    (folder) => { withSkills("skills/a/tidy", "skills/b/tidy", "skills/more/look", "workers/foreman/skills/tidy")(folder); skillWith("skills/look", "name: tidy", DESCRIBED)(folder); },
    () => [
      'skills/look/SKILL.md: its name "tidy" is not its folder\'s, "look"',
      "skills/a/tidy and skills/b/tidy: two skills have the name tidy",
      "skills/a/tidy and skills/look: two skills have the name tidy",
    ],
  ],
  [
    "a skill with hooks and four skills of one name of a worker, two of them in folders of its name in other capitals with no worker.md",
    (folder) => { skillsWith(["skills/look"], "hooks: {}")(folder); withSkills(`${ITS_SKILLS}/code/tidy`, `${ITS_SKILLS}/more/tidy`, "workers/Reviewer/skills/tidy", "workers/REVIEWER/skills/tidy")(folder); },
    () => [
      `skills/look/SKILL.md: ${RUNS_HOOKS}`,
      `${ITS_SKILLS}/code/tidy and ${ITS_SKILLS}/more/tidy: two skills have the name tidy`,
      "workers/REVIEWER/skills/tidy and workers/Reviewer/skills/tidy: two skills have the name tidy",
      `workers/REVIEWER/skills/tidy and ${ITS_SKILLS}/code/tidy: two skills have the name tidy`,
    ],
    TWO_NAMES_ARE_ONE,
  ],
  [
    "two skills of one name that is no skill's name",
    withSkills("skills/a/Tidy", "skills/b/Tidy"),
    () => ["skills/a/Tidy", "skills/b/Tidy"].map((at) => `${at}/SKILL.md: ${badName('"Tidy"')}`),
  ],
  [
    "a skill that is a link to a folder elsewhere, with problems, links to a file, to nothing and to another skill, a closed file and a closed folder, of its own",
    (folder) => {
      skillWith("more/tidy", "hooks: {}")(folder);
      withSkills("more/look")(folder);
      for (const [to, at] of [["SKILL.md", "same.md"], ["nowhere", "gone"], ["../look", "look"]] as const) symlinkSync(to, path.join(folder, "more/tidy", at));
      writeFileSync(path.join(folder, "more/tidy/notes.md"), "", { mode: 0o000 });
      const shut = path.join(folder, "more/tidy/refs");
      mkdirSync(shut, { mode: 0o000 });
      mkdirSync(path.join(folder, "skills"));
      symlinkSync("../more/tidy", path.join(folder, "skills/tidy"));
      return shut;
    },
    (folder) => ["skills/tidy: it is a link", `skills/tidy/refs: it can't be read: EACCES: permission denied, scandir '${folder}/skills/tidy/refs'`],
  ],
  [
    "a skill with hooks of a worker whose own folder is a link, which is no problem",
    (folder) => { skillsWith(["more/other/skills/tidy"], "hooks: {}")(folder); mkdirSync(path.join(folder, "workers"), { recursive: true }); symlinkSync("../more/other", path.join(folder, "workers/other")); },
    () => [`workers/other/skills/tidy/SKILL.md: ${RUNS_HOOKS}`],
  ],
  [
    "a skill with hooks of a worker in a workers that is a link, which is no problem",
    (folder) => { skillsWith(["workers/other/skills/tidy"], "hooks: {}")(folder); renameSync(path.join(folder, "workers"), path.join(folder, "more")); symlinkSync("more", path.join(folder, "workers")); },
    () => [`workers/other/skills/tidy/SKILL.md: ${RUNS_HOOKS}`],
  ],
  [
    "a SKILL.md right in its skills that is a link",
    (folder) => { mkdirSync(path.join(folder, "skills")); symlinkSync("nowhere", path.join(folder, "skills/SKILL.md")); },
    () => ["skills/SKILL.md: a skill is a folder in skills/"],
  ],
  [
    "a link on the way to a skill with hooks",
    (folder) => { skillsWith(["more/web/tidy"], "hooks: {}")(folder); mkdirSync(path.join(folder, "skills")); symlinkSync("../more", path.join(folder, "skills/code")); },
    () => ["skills/code: it is a link"],
  ],
  [
    "a skills that is a link to a folder that has a skill with hooks",
    (folder) => { skillsWith(["more/tidy"], "hooks: {}")(folder); symlinkSync("more", path.join(folder, "skills")); },
    () => ["skills: it is a link"],
  ],
  [
    "a skills that is a link to the folder of a skill, with hooks, and links to nothing and to another skill, of its own",
    (folder) => { skillsWith(["more/tidy"], "hooks: {}")(folder); withSkills("more/look")(folder); for (const [to, at] of [["nowhere", "more/tidy/gone"], ["../look", "more/tidy/look"], ["more/tidy", "skills"]] as const) symlinkSync(to, path.join(folder, at)); },
    () => ["skills: it is a link"],
  ],
  ["a link to a folder with no skill in its skills", (folder) => { for (const each of ["more", "skills"]) mkdirSync(path.join(folder, each)); symlinkSync("../more", path.join(folder, "skills/notes")); }, () => []],
  [
    "a link to a closed folder in its skills",
    (folder) => { const shut = path.join(folder, "more"); for (const each of ["more", "skills"]) mkdirSync(path.join(folder, each)); chmodSync(shut, 0o000); symlinkSync("../more", path.join(folder, "skills/notes")); return shut; },
    (folder) => [`skills/notes: it can't be read: EACCES: permission denied, scandir '${folder}/skills/notes'`],
  ],
  ["a link to a file in its skills", (folder) => { mkdirSync(path.join(folder, "skills")); write("notes.md", "")(folder); symlinkSync("../notes.md", path.join(folder, "skills/README.md")); }, () => []],
  [
    "a SKILL.md that is a link to a folder with no skill",
    (folder) => { for (const each of ["more", "skills/tidy"]) mkdirSync(path.join(folder, each), { recursive: true }); symlinkSync("../../more", path.join(folder, "skills/tidy/SKILL.md")); },
    () => [],
  ],
  [
    "a skill with links in its folder, to a file, to nothing and to another skill",
    (folder) => { withSkills("skills/tidy", "more/look")(folder); write("skills/tidy/notes.md", "")(folder); mkdirSync(path.join(folder, "skills/tidy/more/deep"), { recursive: true }); for (const [to, at] of [["../../notes.md", "more/deep/file"], ["nowhere", "more/nothing"], ["../../more/look", "look"]] as const) symlinkSync(to, path.join(folder, "skills/tidy", at)); },
    () => ["look", "more/deep/file", "more/nothing"].map((at) => `skills/tidy/${at}: it is a link`),
  ],
  [
    "a skill and hooks",
    (folder) => { withSkills("skills/tidy")(folder); appendFileSync(path.join(folder, "factory.yaml"), "\nhooks: []\n"); },
    () => ["factory.yaml: it has hooks, which hive can't run yet"],
  ],
  ["an empty skills", (folder) => void mkdirSync(path.join(folder, "skills")), () => []],
  ["a skills with no SKILL.md in it", (folder) => { mkdirSync(path.join(folder, "skills/tidy"), { recursive: true }); writeFileSync(path.join(folder, "skills/tidy/notes.md"), ""); }, () => []],
  ["a file in the place of skills", write("skills", ""), (folder) => [`skills: it can't be read: ENOTDIR: not a directory, scandir '${folder}/skills'`]],
  ["a skills that is a link to nothing", (folder) => symlinkSync("nowhere", path.join(folder, "skills")), (folder) => [`skills: it can't be read: ENOENT: no such file or directory, scandir '${folder}/skills'`]],
  ["a link to nothing in its skills", (folder) => { mkdirSync(path.join(folder, "skills")); symlinkSync("nowhere", path.join(folder, "skills/tidy")); }, (folder) => [`skills/tidy: it can't be read: ENOENT: no such file or directory, stat '${folder}/skills/tidy'`]],
  [
    "a closed skills of a worker",
    (folder) => { const shut = path.join(folder, "workers/foreman/skills"); mkdirSync(shut, { recursive: true }); chmodSync(shut, 0o000); return shut; },
    (folder) => [`workers/foreman/skills: it can't be read: EACCES: permission denied, scandir '${folder}/workers/foreman/skills'`],
  ],
  [
    "a closed folder in its skills",
    (folder) => { const shut = path.join(folder, "skills/tidy"); mkdirSync(shut, { recursive: true }); chmodSync(shut, 0o000); return shut; },
    (folder) => [`skills/tidy: it can't be read: EACCES: permission denied, scandir '${folder}/skills/tidy'`],
  ],
  ["a SKILL.md that is a link to nothing", (folder) => { mkdirSync(path.join(folder, "skills/tidy"), { recursive: true }); symlinkSync("nowhere", path.join(folder, "skills/tidy/SKILL.md")); }, () => ["skills/tidy/SKILL.md: it is a link"]],
  ["a skill in a folder called SKILL.md, which is none itself", withSkills("skills/SKILL.md"), () => [`skills/SKILL.md/SKILL.md: ${badName('"SKILL.md"')}`]],
  [
    "a skill of a worker whose worker.md can't be read",
    (folder) => { withSkills("workers/other/skills/tidy")(folder); mkdirSync(path.join(folder, "workers/other/worker.md")); },
    () => [`workers/other/worker.md: it ${IS_FOLDER}`],
  ],
  ["two workers and a file in a workers/@base", (folder) => { overriding("workers/@base/reviewer", "workers/@base/foreman")(folder); write("workers/@base/notes.md", "")(folder); }, () => [...noOverride("foreman"), ...noOverride("reviewer")]],
  ["a worker in a workers/@base, beside a folder in the place of its worker.md", overriding("workers/@base/reviewer", "workers/@base/worker.md"), () => [`workers/@base/worker.md: it ${IS_FOLDER}`, ...noOverride("reviewer")]],
  ["a file called @notes in its workers", (folder) => { mkdirSync(path.join(folder, "workers"), { recursive: true }); write("workers/@notes", "")(folder); }, () => []],
  ["a closed workers/@base", closingMade("workers/@base", 0o000), (folder) => [`workers/@base/worker.md: it can't be read: EACCES: permission denied, open '${folder}/workers/@base/worker.md'`]],
  ["a workers/@base that can't be listed", closingMade("workers/@base", 0o300), (folder) => [`workers/@base: it can't be read: EACCES: permission denied, scandir '${folder}/workers/@base'`]],
  ["a workers/@base that can only be listed", closingMade("workers/@base", 0o400), (folder) => [`workers/@base/worker.md: it can't be read: EACCES: permission denied, open '${folder}/workers/@base/worker.md'`]],
  ["a workers/@base that is a link to nothing", leadingNowhere("workers/@base"), (folder) => [`workers/@base/worker.md: it can't be read: ENOENT: no such file or directory, open '${folder}/workers/@base/worker.md'`]],
  // A workers/@base/skills is where the skills of a worker called @base would be too.
  ...["reviewer", "skills"].map((name): (typeof BESIDE)[number] => [
    `a link to nothing called ${name} in a workers/@base`,
    leadingNowhere(`workers/@base/${name}`),
    (folder) => [`workers/@base/${name}: it can't be read: ENOENT: no such file or directory, stat '${folder}/workers/@base/${name}'`],
  ]),
  ["a closed workers/@base/skills", closingMade("workers/@base/skills", 0o000), () => noOverride("skills")],
  ["an automation that is off in an automations/@base", automation("@base/nightly", `enabled: false\n${SCHEDULE}`), () => [`automations/@base/nightly: ${overrides("automation")}`]],
  ...["runner", "scorer", "router"].map((kind): (typeof BESIDE)[number] => [
    `a folder and a file in a ${kind}s/@base`,
    (folder) => { overriding(`${kind}s/@base/other`)(folder); write(`${kind}s/@base/another.yaml`, "")(folder); },
    () => [`${kind}s/@base/another.yaml: ${overrides(kind)}`, `${kind}s/@base/other: ${overrides(kind)}`],
  ]),
  ["a runner of its own and a file called @notes in its runners", (folder) => { overriding("runners/own")(folder); write("runners/@notes", "")(folder); }, () => []],
  // The second name of each pair is that of a runner's file too.
  ...["runners/@base", "runners/@base.yaml"].flatMap((at): typeof BESIDE => [
    [`a ${at} that is a link to nothing`, leadingNowhere(at), (folder) => [`${at}: it can't be read: ENOENT: no such file or directory, stat '${folder}/${at}'`]],
    [`a closed ${at}`, closingMade(at, 0o000), (folder) => [`${at}: it can't be read: EACCES: permission denied, scandir '${folder}/${at}'`]],
  ]),
  ["a folder in a runners/@base.yaml", overriding("runners/@base.yaml/big"), () => [`runners/@base.yaml/big: ${overrides("runner")}`]],
  ["a file called @big.yaml in its runners that breaks the schema", withSettings("runners/@big.yaml", `${RUNNER}\ncpu: 4`), () => ["runners/@big.yaml: must NOT have additional properties: cpu"]],
  ["a closed scorers/@base", closingMade("scorers/@base", 0o000), (folder) => [`scorers/@base: it can't be read: EACCES: permission denied, scandir '${folder}/scorers/@base'`]],
  ["a closed automations/@base", closingMade("automations/@base", 0o000), (folder) => [`automations/@base: it can't be read: EACCES: permission denied, scandir '${folder}/automations/@base'`]],
  ...["runners", "routers"].map((all): (typeof BESIDE)[number] => [`a file in the place of ${all}`, write(all, ""), (folder) => [`${all}: it can't be read: ENOTDIR: not a directory, scandir '${folder}/${all}'`]]),
];
for (const [what, change, problems, skip = false] of BESIDE) {
  for (const [which, make] of [["imports nothing", copyOfFactory], ["imports", (t: TestContext) => strictOf(t).folder]] as const) {
    test(`a factory that ${which} and has ${what} ${problems("").length > 0 ? "can't be used" : "can be used"}`, { skip }, (t) => {
      const folder = make(t);
      const plain = expanded(folder); // So that a record of it is there, which must not hide what is put in it after that.
      const shut = change(folder);
      const wrong = problems(folder);
      try {
        const read = () => readFactory(expanded(folder)); // As hive show reads it, since one that imports nothing is told of its workers only by readFactory.
        if (wrong.length === 0) {
          read();
          assert.equal(expanded(folder), plain);
        } else {
          assert.throws(read, (error) => {
            assert.ok(error instanceof FactoryError, String(error));
            assert.deepEqual(error.problems, wrong);
            return true;
          });
        }
      } finally {
        if (typeof shut === "string") chmodSync(shut, 0o700); // So that it can be cleared away.
      }
    });
  }
}

// Not a row of BESIDE, since a factory that extends a blueprint has no steps of its own.
test("a factory that imports nothing and has a step's prompt in a SKILL.md of its own is told of another step whose prompt isn't there", (t) => {
  const folder = copyOfFactory(t);
  withSkills("skills/tidy")(folder);
  planIs("skills/tidy/SKILL.md")(folder);
  rmSync(path.join(folder, "stages/pr.md"));
  assert.throws(() => expanded(folder), (error) => {
    assert.ok(error instanceof FactoryError, String(error));
    assert.deepEqual(error.problems, ["factory.yaml pr: its prompt stages/pr.md doesn't exist"]);
    return true;
  });
});

test("a factory that imports nothing and has a skill is still told what is wrong with a step for having steps inside it, which a routine isn't", (t) => {
  const folder = nested(path.join(tempFolder(t), "nested"), NESTED.replace("worker: shipper\n", "worker: shipper\n      x-model: opus\n"));
  withSkills("skills/tidy")(folder);
  assert.throws(() => expanded(folder), (error) => {
    assert.ok(error instanceof FactoryError, String(error));
    assert.deepEqual(error.problems, ["factory.yaml ship: it has steps inside it, so no agent runs at it: put its x-model on a step inside it"]);
    return true;
  });
});

test("a routine with a skill can't be used, whether it imports something or not, and one whose import has a skill can", (t) => {
  const { folder } = sharedRoutine(t, withSkills("skills/tidy", "workers/finder/skills/look"));
  assert.equal(readOwnRoutine(folder).name, "my-dead-code");
  const own = path.join(tempFolder(t), "dead-code");
  cpSync(ROUTINE, own, { recursive: true });
  for (const each of [folder, own]) {
    withSkills("skills/tidy")(each);
    skillsWith(["workers/finder/skills/look"], "allowed-tools: Bash")(each);
    assert.throws(() => readOwnRoutine(each), (error) => {
      assert.ok(error instanceof FactoryError, String(error));
      assert.deepEqual(error.problems, [...noSkill("skills/tidy", "workers/finder/skills/look"), `workers/finder/skills/look/SKILL.md: ${LETS_TOOLS}`]);
      return true;
    });
  }
});

test("a routine whose skills have nothing wrong in them can't be used either, also once its folder was expanded as a factory's", (t) => {
  const { folder } = sharedRoutine(t);
  const own = path.join(tempFolder(t), "dead-code");
  cpSync(ROUTINE, own, { recursive: true });
  for (const each of [folder, own]) {
    withSkills("skills/tidy", "workers/finder/skills/look")(each);
    assert.notEqual(expanded(each), each); // As hive expand does, so that a record of its files is there.
    assert.throws(() => readOwnRoutine(each), (error) => {
      assert.ok(error instanceof FactoryError, String(error));
      assert.deepEqual(error.problems, noSkill("skills/tidy", "workers/finder/skills/look"));
      return true;
    });
  }
});

test("a worker's own skill stands in place of the factory-wide one of its name for that worker alone, also with a key that hive refuses", (t) => {
  const folder = copyOfFactory(t);
  const has = (worker: string) => skillsOf(folder, worker).skills.map(({ name, at }) => [name, at]);
  assert.deepEqual(has("foreman"), [], "with no skills");
  withSkills("skills/tidy", "skills/code/look", "workers/foreman/skills/ask")(folder);
  skillWith("workers/foreman/skills/web", "name: tidy", DESCRIBED, "hooks: {}")(folder); // In a folder of another name, since a set goes by the name in the frontmatter.
  assert.deepEqual(has("foreman"), [["ask", "workers/foreman/skills/ask"], ["look", "skills/code/look"], ["tidy", "workers/foreman/skills/web"]]);
  for (const worker of ["reviewer", "imported"]) assert.deepEqual(has(worker), [["look", "skills/code/look"], ["tidy", "skills/tidy"]], worker);
});

/** A factory of strictOf, whose import `shared` changes, once `local` has changed it too. */
const selectingFrom = (shared: (factory: string) => void, local: (folder: string, sha: string) => void = TAKES_TIDY) => (t: TestContext): string => {
  const { folder, sha } = strictOf(t, shared);
  local(folder, sha);
  return folder;
};
/** The same for a factory of chainOf: `innermost` changes the test factory, and `change` the one that the factory extends. */
const selectingOver = (innermost: (factory: string) => void, change: (factory: string) => void, local: (folder: string) => void = TAKES_TIDY) => (t: TestContext): string => {
  const { folder } = chainOf(t, change, undefined, innermost);
  local(folder);
  return folder;
};
/** The text of the skill tidy with a key more, to tell it from another by. */
const LICENSED = TIDY.replace("\n---\nTidy", "\nlicense: MIT\n---\nTidy");
/** Each row is a factory that selects the skill tidy, the files of the skills that it comes to, and what then closes a file or a folder of its import, given the commit, and gives that back. */
const SELECTED_SKILLS: [what: string, make: (t: TestContext) => string, files: Record<string, string>, closing?: (folder: string, sha: string) => string][] = [
  [
    "with a hidden file and one some folders down",
    selectingFrom((factory) => {
      withSkills("skills/tidy")(factory);
      mkdirSync(path.join(factory, "skills/tidy/references/deep"), { recursive: true });
      write("skills/tidy/references/deep/notes.md", "Tidy with care.\n")(factory);
      writeFileSync(path.join(factory, "skills/tidy/.shown"), Buffer.from([0xff, 0x00, 0x0a])); // No text in UTF-8.
    }),
    { "skills/tidy/.shown": "\u{ff}\0\n", "skills/tidy/SKILL.md": `${TIDY}\n`, "skills/tidy/references/deep/notes.md": "Tidy with care.\n" },
  ],
  ["that its import has some folders down", selectingFrom((factory) => { withSkills("skills/code/tidy")(factory); write("skills/code/README.md", "In no skill.\n")(factory); }), { "skills/tidy/SKILL.md": `${TIDY}\n` }],
  ["beside one of its own", selectingFrom(withSkills("skills/tidy"), inTurn(TAKES_TIDY, withSkills("skills/look"))), { "skills/look/SKILL.md": `${TIDY.replace("name: tidy", "name: look")}\n`, "skills/tidy/SKILL.md": `${TIDY}\n` }],
  [
    "of an import of which it takes only that and settings",
    selectingFrom(besideIt(inTurn(withSkills("skills/tidy"), withSettings("settings/house.yaml", "workerDefaults: { model: opus }"))), fromOther("settings: { include: [house] }\nskills: { include: [tidy] }")),
    { "skills/tidy/SKILL.md": `${TIDY}\n` },
  ],
  ["beside one that isn't selected and that hive would refuse", selectingFrom(inTurn(withSkills("skills/tidy"), skillsWith(["skills/look"], "hooks: {}"))), { "skills/tidy/SKILL.md": `${TIDY}\n` }],
  ["beside a SKILL.md right in its import's skills", selectingFrom(withSkills("skills", "skills/tidy")), { "skills/tidy/SKILL.md": `${TIDY}\n` }],
  ["beside a link in no skill's folder", selectingFrom((factory) => { withSkills("skills/tidy")(factory); symlinkSync("tidy/SKILL.md", path.join(factory, "skills/README.md")); }), { "skills/tidy/SKILL.md": `${TIDY}\n` }],
  ["beside a folder that is closed", selectingFrom(withSkills("skills/tidy", "skills/shut/look")), { "skills/tidy/SKILL.md": `${TIDY}\n` }, closedOnceFetched("skills/shut")],
  ["beside a folder of its own of that name whose SKILL.md is a link to a folder", selectingFrom(withSkills("skills/tidy"), inTurn(TAKES_TIDY, skillLinkedTo("skills/tidy", "imports"))), { "skills/tidy/SKILL.md": `${TIDY}\n` }],
  ["beside one of that name inside another that isn't selected", selectingFrom(inTurn(withSkills("skills/a", "skills/a/more/tidy"), skillsWith(["skills/tidy"], "license: MIT"))), { "skills/tidy/SKILL.md": `${LICENSED}\n` }],
  ["of the own folder of an import that imports something itself", selectingOver(() => {}, withSkills("skills/tidy")), { "skills/tidy/SKILL.md": `${TIDY}\n` }],
  [
    "that its import selects from another, beside one of the import's own",
    selectingOver(withSkills("skills/tidy"), inTurn(TAKES_TIDY, withSkills("skills/look")), skilledBy("{ include: [tidy, look] }")),
    { "skills/look/SKILL.md": `${TIDY.replace("name: tidy", "name: look")}\n`, "skills/tidy/SKILL.md": `${TIDY}\n` },
  ],
  ["that a bundle brings its import", selectingOver(inTurn(withSkills("skills/tidy"), ALL_TIDY), TAKES_ALL), { "skills/tidy/SKILL.md": `${TIDY}\n` }],
  [
    "that its import selects from another, where the import has one of that name inside another",
    selectingOver(skillsWith(["skills/tidy"], "license: MIT"), inTurn(TAKES_TIDY, withSkills("skills/web", "skills/web/more/tidy"))),
    { "skills/tidy/SKILL.md": `${LICENSED}\n` },
  ],
  // Such a skills counts as one with no skill, so the name isn't there twice.
  [
    "that its import selects from another, where the import's own skills is a link",
    selectingOver(skillsWith(["skills/tidy"], "license: MIT"), inTurn(TAKES_TIDY, withSkills("skills/tidy"), (factory) => linked(factory, "skills"))),
    { "skills/tidy/SKILL.md": `${LICENSED}\n` },
  ],
  [
    "that its import selects from another, where the import's own skills is closed",
    selectingOver(skillsWith(["skills/tidy"], "license: MIT"), inTurn(TAKES_TIDY, withSkills("skills/look"))),
    { "skills/tidy/SKILL.md": `${LICENSED}\n` },
    closedOnceFetched("skills", 0o000, "factories/strict"),
  ],
];
for (const [what, make, files, closing] of SELECTED_SKILLS) {
  test(`a factory that selects a skill ${what} is expanded with every file of it, and each worker has it`, (t) => {
    const folder = make(t);
    const names = [...new Set(Object.keys(files).map((file) => file.split("/")[1]!))];
    const shut = closing?.(folder, readImports(folder).imports[0]!.commit);
    try {
      // Twice, so that what is on record by then is read too.
      for (const time of ["first", "second"]) {
        const plain = expanded(folder);
        assert.deepEqual(skillsIn(plain), files, time);
        for (const worker of ["foreman", "reviewer"]) assert.deepEqual(skillsOf(plain, worker), { skills: names.map((name) => ({ name, at: `skills/${name}` })), problems: [] }, `${worker}, ${time}`);
      }
    } finally {
      if (shut !== undefined) chmodSync(shut, 0o700); // So that it can be cleared away.
    }
  });
}

/** Has the factory strict of a chain extend settings of an import that it doesn't have, so that it can't be used, and why. */
const NO_MORE = swapped("name: Strict\n", "name: Strict\nextends: more/settings\n");
const HAS_NO_MORE = "factory.yaml: it extends more/settings, and there is no imports/more.yaml";
/** Gives a factory the skill tidy only inside another. */
const INNER_TIDY = withSkills("skills/web", "skills/web/more/tidy");
/** Gives a factory a link in its skills that is in no skill's folder. */
const STRAY_LINK = (factory: string) => { withSkills("skills/web")(factory); symlinkSync("web/SKILL.md", path.join(factory, "skills/README.md")); };
const notInStrict = (name: string) => `${BASE}: it selects the skill ${name}, and factories/strict has no folder of that name with a SKILL.md in its skills/`;
/** Each row is an import that imports something itself, what it changes in its own folder, the skill that the factory selects of it, and the factory's problems, given the commit of the import and that of the one that it imports, which has the skills tidy and look, and a bundle all with tidy. */
const SELECTED_OVER: [what: string, change: (factory: string) => void, name: string, problems: (sha: string, first: string) => string[]][] = [
  ["neither it nor what it imports has", () => {}, "ask", () => [notInStrict("ask")]],
  ["neither it nor what it imports has, while it selects another", TAKES_TIDY, "ask", () => [notInStrict("ask")]],
  ["neither it nor what it imports has, while it selects a bundle", TAKES_ALL, "ask", () => [notInStrict("ask")]],
  ["neither it nor what it imports has, while it has a link in no skill's folder", inTurn(TAKES_TIDY, STRAY_LINK), "ask", () => [notInStrict("ask"), `${BASE}: skills/README.md: it is a link`]],
  ["it selects itself, while it has a link in no skill's folder and can't be used", inTurn(TAKES_TIDY, STRAY_LINK, NO_MORE), "tidy", (sha) => inner(sha, HAS_NO_MORE)],
  ["it doesn't have, while it selects another and can't be used", inTurn(TAKES_TIDY, NO_MORE), "ask", (sha) => [...inner(sha, HAS_NO_MORE), notInStrict("ask")]],
  ["it doesn't have, while it selects a bundle with another and can't be used", inTurn(TAKES_ALL, NO_MORE), "ask", (sha) => [...inner(sha, HAS_NO_MORE), notInStrict("ask")]],
  // The one inside another isn't the one that is selected then, or may not be, so what is wrong with it isn't told.
  ["it has only inside another, while it selects that name and can't be used", inTurn(TAKES_TIDY, INNER_TIDY, NO_MORE), "tidy", (sha) => inner(sha, HAS_NO_MORE)],
  ["it has only inside another, while it selects a bundle with that name and can't be used", inTurn(TAKES_ALL, INNER_TIDY, NO_MORE), "tidy", (sha) => inner(sha, HAS_NO_MORE)],
  [
    "it has only inside another, while it selects a bundle that isn't there",
    inTurn(INNER_TIDY, (factory) => appendFileSync(path.join(factory, AT_BASE), "bundles: [none]\n")), "tidy",
    (sha, first) => inner(sha, `${BASE}: the manifest of acme/parts at ${first} has no bundle none`),
  ],
  [
    "it has only inside another, while an import file of it has a problem",
    inTurn(INNER_TIDY, (factory) => void withImports(factory, { "more.yaml": importing("main") })), "tidy",
    (sha) => inner(sha, 'imports/more.yaml: its source names "main", and hive fetches only a commit by its 40-character SHA, as in owner/repo@<sha>'),
  ],
  [
    "it has only inside another, while it selects another and can't be used",
    inTurn(skilledBy("{ include: [look] }"), INNER_TIDY, NO_MORE), "tidy",
    (sha) => [...inner(sha, HAS_NO_MORE), `${BASE}: skills/web/more/tidy/SKILL.md: it is inside the skill skills/web`],
  ],
];
for (const [what, change, name, problems] of SELECTED_OVER) {
  test(`a factory that selects a skill of an import that imports something, which ${what}, can't be used, and is told only what is so`, (t) => {
    const { folder, second, first } = chainOf(t, change, undefined, inTurn(withSkills("skills/tidy", "skills/look"), ALL_TIDY));
    skilledBy(`{ include: [${name}] }`)(folder);
    assert.deepEqual(problemsIn(() => expanded(folder)), problems(second, first));
  });
}

const TAKES_BOTH = skilledBy("{ include: [tidy, look] }");
const HAS_ASK = withSkills("skills/ask");
/** An import that was expanded: the folder of that, the commit of the import, and that of the one that it imports itself. */
type Before = { plain: string; second: string; first: string };
/** What happens to an import once it is expanded, and how, which gives back what it closed. */
type Since = [what: string, change: (before: Before) => string[]];
const closes = (at: string) => { chmodSync(at, 0o000); return [at]; };
const shut = (at: string): Since => [`${at} is closed there`, ({ plain }) => closes(path.join(plain, at))];
const nowLink = (at: string): Since => [`${at} is a link there`, ({ plain }) => { linked(plain, at); return []; }];
/** Then what the bundles of the import bring can't be told. */
const unfetched = ({ first }: Before) => rmSync(importedAt(first, ""), { recursive: true });
const NOW_UNFETCHED: Since = ["what the import imports is fetched no more", (before) => { unfetched(before); return []; }];
const SHUT_UNFETCHED: Since = [`skills is closed there and ${NOW_UNFETCHED[0]}`, (before) => { unfetched(before); return closes(path.join(before.plain, "skills")); }];
const closedAt = (folder: string, at: string, how = "scandir") => `${at}: it can't be read: EACCES: permission denied, ${how} '${folder}/${at}'`;
const shutIn = (...where: Parameters<typeof closedAt>) => [`${BASE}: ${where[0]}: ${closedAt(...where)}`];
/** Each row is an import that imports something itself, what it changes in its own folder, what happens once it is expanded, the skills that the factory then selects of it, and the factory's problems. With none, the factory has these skills. The one that it imports has the skills tidy and look, and a bundle all with tidy. */
const CHANGED_OVER: [what: string, change: (factory: string) => void, since: Since, names: string[], problems: (before: Before) => string[]][] = [
  ["selects itself", TAKES_TIDY, shut("skills"), ["tidy"], ({ plain }) => shutIn(plain, "skills")],
  ["selects itself, beside one of that name inside another of its own", inTurn(TAKES_TIDY, INNER_TIDY), shut("skills"), ["tidy"], ({ plain }) => shutIn(plain, "skills")],
  ["selects itself, beside another", TAKES_BOTH, shut("skills/look"), ["tidy"], () => []],
  ["selects itself, with one that it doesn't have", TAKES_TIDY, shut("skills"), ["tidy", "ask"], ({ plain }) => [notInStrict("ask"), ...shutIn(plain, "skills")]],
  ["selects itself", TAKES_TIDY, shut("skills/tidy/SKILL.md"), ["tidy"], ({ plain }) => shutIn(plain, "skills/tidy/SKILL.md", "open")],
  ["selects itself", TAKES_TIDY, nowLink("skills"), ["tidy"], ({ plain }) => [`${BASE}: ${plain}: skills: it is a link`]],
  ["doesn't have, and selects another", TAKES_TIDY, shut("skills"), ["ask"], () => [notInStrict("ask")]],
  ...[shut("skills"), shut("skills/tidy"), SHUT_UNFETCHED].map((since): (typeof CHANGED_OVER)[number] => [
    "gets by a bundle, beside one of that name inside another of its own", inTurn(TAKES_ALL, INNER_TIDY), since, ["tidy"], ({ plain }) => shutIn(plain, since[0].startsWith("skills/tidy") ? "skills/tidy" : "skills"),
  ]),
  ["gets by a bundle, beside one of that name inside another of its own", inTurn(TAKES_ALL, INNER_TIDY), nowLink("skills/tidy"), ["tidy"], ({ plain }) => [`${BASE}: ${plain}: skills/tidy: it is a link`]],
  [
    "gets by a bundle, beside one of that name inside another of its own", inTurn(TAKES_ALL, INNER_TIDY),
    ["skills/tidy is gone there", ({ plain }) => { rmSync(path.join(plain, "skills/tidy"), { recursive: true }); return []; }], ["tidy"],
    ({ plain }) => [`${BASE}: ${plain}: skills/tidy/SKILL.md: it isn't there`],
  ],
  ...[shut("skills"), shut("skills/tidy")].flatMap((since): (typeof CHANGED_OVER)[number][] => [
    ["doesn't have, and selects a bundle", TAKES_ALL, since, ["ask"], () => [notInStrict("ask")]],
    ["has only inside another of its own, and selects a bundle", inTurn(TAKES_ALL, withSkills("skills/web", "skills/web/more/ask")), since, ["ask"], () => [`${BASE}: skills/web/more/ask/SKILL.md: it is inside the skill skills/web`]],
  ]),
  ...[shut("skills"), shut("skills/tidy"), SHUT_UNFETCHED].map((since): (typeof CHANGED_OVER)[number] => ["has itself, and selects a bundle", inTurn(TAKES_ALL, HAS_ASK), since, ["ask"], () => []]),
  ["gets by a bundle, with one that it has itself", inTurn(TAKES_ALL, HAS_ASK), NOW_UNFETCHED, ["ask", "tidy"], () => []],
  [
    "has in a folder of its own, and selects a bundle", inTurn(TAKES_ALL, withSkills("skills/more/ask")),
    ["skills is closed there and so is that folder", ({ plain, second }) => [path.join(plain, "skills"), path.join(importedAt(second, "factories/strict"), "skills/more")].flatMap(closes)], ["ask"],
    ({ second }) => [notInStrict("ask"), `${BASE}: ${closedAt(importedAt(second, "factories/strict"), "skills/more")}`],
  ],
];
for (const [what, change, [since, changed], names, problems] of CHANGED_OVER) {
  const isTold = problems({ plain: "", second: "", first: "" }).length > 0;
  test(`a factory that selects ${names.join(" and ")}, a skill that its import ${what}, ${isTold ? "is told only what is so" : "is expanded with it"} when that import was expanded and ${since}`, (t) => {
    const { folder, first, second } = chainOf(t, change, undefined, inTurn(withSkills("skills/tidy", "skills/look"), ALL_TIDY));
    expanded(folder); // So that its import is expanded.
    const plain = kept().map((each) => path.join(homedir(), ".hive/expanded", each)).find((each) => existsSync(path.join(each, "skills")))!;
    skilledBy(`{ include: [${names.join(", ")}] }`)(folder);
    const closed = changed({ plain, second, first });
    try {
      assert.deepEqual(problemsIn(() => expanded(folder)), problems({ plain, second, first }));
      if (!isTold) assert.deepEqual(skillsIn(expanded(folder)), Object.fromEntries(names.map((name) => [`skills/${name}/SKILL.md`, `${TIDY.replace("name: tidy", `name: ${name}`)}\n`])));
    } finally {
      for (const at of closed) chmodSync(at, 0o700); // So that it can be cleared away.
    }
  });
}

test("a worker's own skill stands in place of a selected one of its name, for that worker alone", (t) => {
  const folder = selectingFrom(withSkills("skills/tidy"))(t);
  skillsWith(["workers/foreman/skills/tidy"], "license: MIT")(folder);
  const plain = expanded(folder);
  assert.deepEqual(skillsIn(plain), { "skills/tidy/SKILL.md": `${TIDY}\n`, "workers/foreman/skills/tidy/SKILL.md": `${LICENSED}\n` });
  const [foreman, reviewer] = ["foreman", "reviewer"].map((worker) => skillsOf(plain, worker).skills);
  assert.deepEqual([foreman, reviewer], [[{ name: "tidy", at: "workers/foreman/skills/tidy" }], [{ name: "tidy", at: "skills/tidy" }]]);
});

test("an import with a skill of its own that has the name of one that a bundle brings it can't be used, also when it was expanded without that skill before", (t) => {
  const { folder, second, commit } = chainOf(t, TAKES_ALL, undefined, inTurn(withSkills("skills/tidy"), ALL_TIDY));
  expanded(folder); // So that a record of the import is there, which goes by the import's files.
  const wrong = commit((work) => withSkills("skills/code/tidy")(path.join(work, "factories/strict")));
  over(folder, wrong, "strict");
  const refused = [`${BASE}: acme/parts at ${wrong}: skills/code/tidy: ${BASE} selects a skill of that name too`];
  assert.deepEqual(problemsIn(() => expanded(folder)), refused);
  over(folder, second, "strict");
  assert.deepEqual(problemsIn(() => expanded(folder)), [], "without it, it still can");
});

test("a routine that a bundle of its import brings a skill can't be used, also once its folder was expanded as a factory's", (t) => {
  const { folder, sha } = sharedRoutine(t, inTurn(withSkills("skills/tidy"), ALL_TIDY));
  assert.equal(readOwnRoutine(folder).name, "my-dead-code");
  withImports(folder, { "base.yaml": `${importing(sha, "dead-code", "finder", "routines/dead-code")}bundles: [all]\n` });
  const refused = [`${BASE}: its bundle all has skills, and hive gives no agent a skill yet in a routine`];
  assert.deepEqual(problemsIn(() => readOwnRoutine(folder)), refused);
  assert.deepEqual(Object.keys(skillsIn(expanded(folder))), ["skills/tidy/SKILL.md"], "as hive expand has it");
  assert.deepEqual(problemsIn(() => readOwnRoutine(folder)), refused, "with a record of it");
});

test("a routine whose expanded folder is closed is told of that as a factory is", (t) => {
  const { folder } = sharedRoutine(t);
  readOwnRoutine(folder);
  const plain = expanded(folder);
  chmodSync(plain, 0o000);
  try {
    const problems = problemsIn(() => readOwnRoutine(folder));
    assert.equal(problems[0], `factory.yaml: it can't be read: EACCES: permission denied, open '${plain}/factory.yaml'`);
    assert.deepEqual(problems, problemsIn(() => expanded(folder)));
  } finally {
    chmodSync(plain, 0o700); // So that it can be cleared away.
  }
});

test("a factory with a prompt in the SKILL.md of its own skill keeps that skill, also once another that imports the same files was expanded", (t) => {
  const { sha, commit } = sharedDefault(t);
  const make = (folder: string) => ownBlueprint((own) => { withSkills("skills/tidy")(own); planIs("skills/tidy/SKILL.md")(own); })(folder, sha);
  const second = commit((work) => make(path.join(work, "factories/strict")));
  const outer = expanded(over(path.join(tempFolder(t), "outer"), second, "strict"));
  assert.deepEqual(Object.keys(skillsIn(outer)), [], "it doesn't come with the import");
  const own = path.join(tempFolder(t), "strict");
  make(own);
  assert.deepEqual(Object.keys(skillsIn(expanded(own))), ["skills/tidy/SKILL.md"]);
});

test("a worker's set has no skill that has no right name, is a link or behind one, is inside another or is the second of its name", (t) => {
  const folder = copyOfFactory(t);
  withSkills("skills/a/tidy", "skills/b/tidy", "skills/a/tidy/inner", "skills/Upper", "skills/linked", "more/elsewhere", "far/web/behind", "skills")(folder);
  symlinkSync("../far", path.join(folder, "skills/far"));
  skillWith("skills/other", "name: look", DESCRIBED)(folder);
  skillWith("skills/nameless", DESCRIBED)(folder);
  skillFile("skills/bare", "Tidy it.\n")(folder);
  symlinkSync("../more/elsewhere", path.join(folder, "skills/elsewhere"));
  renameSync(path.join(folder, "skills/linked/SKILL.md"), path.join(folder, "skills/linked/other.md"));
  symlinkSync("other.md", path.join(folder, "skills/linked/SKILL.md"));
  assert.deepEqual(skillsOf(folder, "foreman").skills, [{ name: "look", at: "skills/other" }, { name: "tidy", at: "skills/a/tidy" }]);
});

test("a routine that overrides an imported worker or automation in place can't be used, whether it imports something or not", (t) => {
  const { folder } = sharedRoutine(t);
  const own = path.join(tempFolder(t), "dead-code");
  cpSync(ROUTINE, own, { recursive: true });
  for (const each of [folder, own]) {
    for (const [at, problems] of [["workers/@base/finder", noOverride("finder")], ["automations/@base/nightly", [`automations/@base/nightly: ${overrides("automation")}`]]] as const) {
      assert.equal(readOwnRoutine(each).name, path.basename(each));
      overriding(at)(each);
      assert.throws(() => readOwnRoutine(each), (error) => {
        assert.ok(error instanceof FactoryError, String(error));
        assert.deepEqual(error.problems, problems);
        return true;
      });
      rmSync(path.join(each, path.dirname(at)), { recursive: true });
    }
  }
});

/** Each row is a key on the step of a routine that imports nothing, which does nothing in a routine, and what is told of it beside a problem with the routine's skills, automations or runners. */
const BESIDE_SKILLS: [key: string, told: string[]][] = [
  ["x-tests: false", ["factory.yaml find: its x-tests can only be first, not false"]],
  ["x-services: none", []],
];
for (const [key, told] of BESIDE_SKILLS) {
  test(`a routine with ${key} on its step isn't told that the key does nothing while it has a skill, a skills that can't be read, an automation with a schedule or a runner that breaks its schema, and is with an automation that hive do starts`, (t) => {
    const own = path.join(tempFolder(t), "dead-code");
    cpSync(ROUTINE, own, { recursive: true });
    swap(own, "factory.yaml", "to: end", `to: end\n      ${key}`);
    const problems = (): string[] => {
      try {
        readOwnRoutine(own);
      } catch (error) {
        assert.ok(error instanceof FactoryError, String(error));
        return error.problems;
      }
      return [];
    };
    const doesNothing = `factory.yaml find: it has ${key.split(":")[0]}, which does nothing in a routine`;
    assert.deepEqual(problems(), [doesNothing, ...told], "with no skill");
    withSkills("skills/tidy")(own);
    assert.deepEqual(problems(), [...told, ...noSkill("skills/tidy")]);
    rmSync(path.join(own, "skills"), { recursive: true });
    writeFileSync(path.join(own, "skills"), "");
    assert.deepEqual(problems(), [...told, `skills: it can't be read: ENOTDIR: not a directory, scandir '${own}/skills'`]);
    rmSync(path.join(own, "skills"));
    automation("nightly", SCHEDULE)(own);
    assert.deepEqual(problems(), [...told, SCHEDULED]);
    automation("nightly", `stage: find\ntriggers: [${DO}]`)(own);
    assert.deepEqual(problems(), [doesNothing, ...told], "with an automation that hides nothing");
    rmSync(path.join(own, "automations"), { recursive: true });
    withSettings("runners/big.yaml", `${RUNNER}\ncpu: 4`)(own);
    assert.deepEqual(problems(), [...told, "runners/big.yaml: must NOT have additional properties: cpu"]);
  });
}

/** Writes `text` in `file` of a factory, with the folders that it is in, and has the prompt of plan be that file. */
const planIn = (file: string, text = "Plan it.") => (folder: string) => {
  mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
  write(file, text)(folder);
  planIs(file)(folder);
};
/** Each row is a factory with a prompt that is where a skill would be, the step that has it with that prompt, the file that it is in once the factory is expanded, and the files of skills there. */
const AMONG_SKILLS: [what: string, make: (t: TestContext) => string, step: string, prompt: string, file: string, skills: string[]][] = [
  [
    "imports nothing and has a prompt in a SKILL.md of its own",
    (t) => { const folder = copyOfFactory(t); withSkills("skills/code/tidy")(folder); planIs("skills/code/tidy/SKILL.md")(folder); return folder; },
    "plan", TIDY, "extended/skills/code/tidy/SKILL.md", ["skills/tidy/SKILL.md"],
  ],
  [
    "takes a prompt from a SKILL.md of an import",
    (t) => strictOf(t, (factory) => { withSkills("skills/tidy")(factory); planIs("skills/tidy/SKILL.md")(factory); }).folder,
    "plan", TIDY, "extended/skills/tidy/SKILL.md", [],
  ],
  [
    "takes a prompt from an import that is where a skill of its own is",
    (t) => { const { folder } = strictOf(t, planIn("skills/tidy/SKILL.md")); withSkills("skills/tidy")(folder); return folder; },
    "plan", "Plan it.", "extended/skills/tidy/SKILL.md", ["skills/tidy/SKILL.md"],
  ],
  [
    "takes a prompt and a skill from one SKILL.md of an import",
    (t) => { const { folder } = strictOf(t, (factory) => { withSkills("skills/tidy")(factory); planIs("skills/tidy/SKILL.md")(factory); }); TAKES_TIDY(folder); return folder; },
    "plan", TIDY, "extended/skills/tidy/SKILL.md", ["skills/tidy/SKILL.md"],
  ],
  ["takes a prompt from a file called skills of an import", (t) => { const { folder } = strictOf(t, planIn("skills")); withSkills("skills/tidy")(folder); return folder; }, "plan", "Plan it.", "extended/skills", ["skills/tidy/SKILL.md"]],
  [
    "takes a prompt from the skills of a worker of an import, which that worker has as a skill too,",
    (t) => strictOf(t, planIn("workers/foreman/skills/tidy/SKILL.md", TIDY)).folder,
    "plan", TIDY, "extended/workers/foreman/skills/tidy/SKILL.md", ["workers/foreman/skills/tidy/SKILL.md"],
  ],
  ["takes a prompt from the skills of an import in other capitals, which a Mac takes for the same", (t) => strictOf(t, planIn("Skills/tidy/SKILL.md", TIDY)).folder, "plan", TIDY, "extended/Skills/tidy/SKILL.md", []],
  [
    "takes a prompt from a file called as a skill of an import, whose folder only starts as skills does",
    (t) => strictOf(t, planIn("skills-of-old/tidy/SKILL.md")).folder,
    "plan", "Plan it.", "skills-of-old/tidy/SKILL.md", [],
  ],
  [
    "has a step that extends, whose prompts are in extended, and a prompt in its own skills",
    (t) => stepOf(t, around(`mine: { worker: lead, prompt: { file: skills/mine.md }, to: checks }, ${CHECKS_STEP}`, "mine"), { files: { "skills/mine.md": "Read mine." } }),
    "mine", "Read mine.", "extended-2/skills/mine.md", [],
  ],
];
for (const [what, make, step, prompt, file, skills] of AMONG_SKILLS) {
  test(`a factory that ${what} is expanded with that prompt where no worker takes it for a skill`, (t) => {
    const plain = expanded(make(t));
    const { steps } = readFactory(plain);
    assert.equal(steps[step]!.prompt, prompt);
    assert.equal(readFileSync(path.join(plain, file), "utf8").trim(), prompt);
    const { blueprint } = parse(readFileSync(path.join(plain, "factory.yaml"), "utf8"));
    assert.deepEqual(blueprint.stages[step].prompt, { file });
    assert.deepEqual(Object.keys(skillsIn(plain)), skills);
    if (steps.read !== undefined) assert.equal(readFileSync(path.join(plain, "extended/1/stages/read.md"), "utf8"), "Read it.");
  });
}

test("a factory that an older hive expanded with a step's prompt among the skills, which is no skill, is read as it is, as for a sub-issue's card", (t) => {
  const folder = path.join(homedir(), ".hive/expanded", "1".repeat(64)); // Made by hand, since this hive puts such a prompt elsewhere.
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  cpSync(copyOfFactory(t), folder, { recursive: true });
  planIn("skills/tidy/SKILL.md")(folder);
  assert.equal(expanded(folder), folder);
  const { plain } = readForCards(folder);
  assert.equal(plain, folder);
  assert.equal(readFactory(plain).steps.plan!.prompt, "Plan it.");
});

/** Each row is something in a factory that is changed just before hive reads `file` there, which it has listed by then: with `to`, a link is put in its place, which leads to what was there, to an empty folder or to nothing, and with none, it is deleted. */
const CHANGED_MEANWHILE: [at: string, file: string, to?: "where it was moved to" | "an empty folder" | "nothing"][] = [
  ...["skills", "skills/code", "skills/code/tidy", "skills/code/tidy/refs", "skills/code/tidy/refs/notes.md"].map((at): (typeof CHANGED_MEANWHILE)[number] => [at, "skills/code/tidy/refs/notes.md", "where it was moved to"]),
  ["workers/foreman/skills", "workers/foreman/skills/tidy/notes.md", "where it was moved to"],
  ["skills/code/tidy/SKILL.md", "skills/code/tidy/SKILL.md", "where it was moved to"],
  // Then the file that hive reads isn't there any more, but nothing was deleted.
  ["skills/code/tidy/refs", "skills/code/tidy/refs/notes.md", "an empty folder"],
  ["skills/code/tidy/refs/notes.md", "skills/code/tidy/refs/notes.md", "nothing"],
  ["skills/code", "skills/code/tidy/SKILL.md", "an empty folder"],
  ["skills/code/tidy/SKILL.md", "skills/code/tidy/SKILL.md", "nothing"],
  ["skills/code/tidy/refs/notes.md", "skills/code/tidy/refs/notes.md"],
  ["skills/code/tidy/SKILL.md", "skills/code/tidy/SKILL.md"],
];
for (const [at, file, to] of CHANGED_MEANWHILE) {
  test(`a factory with skills can't be used, and is expanded to nothing, when ${at} ${to === undefined ? "is deleted" : `becomes a link to ${to}`} just before hive reads ${file}`, (t) => {
    const folder = copyOfFactory(t);
    withSkills("skills/code/tidy", "workers/foreman/skills/tidy")(folder);
    mkdirSync(path.join(folder, "skills/code/tidy/refs"));
    for (const notes of ["skills/code/tidy/refs/notes.md", "workers/foreman/skills/tidy/notes.md"]) writeFileSync(path.join(folder, notes), "Tidy with care.\n");
    const all = kept();
    let changed = false;
    const before = (read: unknown) => {
      if (changed || read !== path.join(folder, file)) return;
      changed = true;
      const away = path.join(folder, "away");
      renameSync(path.join(folder, at), away);
      if (to === "an empty folder") mkdirSync(path.join(folder, to));
      if (to !== undefined) symlinkSync(to === "where it was moved to" ? away : path.join(folder, to), path.join(folder, at));
    };
    assert.throws(() => whileReading(t, { before }, () => expanded(folder)), (error) => {
      assert.ok(error instanceof FactoryError, String(error));
      assert.deepEqual(error.problems, [`${at}: ${to === undefined ? "it can't be read: it was just deleted" : "it is a link"}`]);
      return true;
    });
    assert.ok(changed);
    assert.deepEqual(kept(), all);
  });
}

// Not a row of WRONG, since what git says at the end can differ from one fetch to the next.
test("a commit that an imported factory imports and that can't be fetched is the one problem, after the chain that leads to it", (t) => {
  const missing = "0".repeat(40);
  const { folder, sha } = strictOf(t, (factory) => void withImports(factory, { "more.yaml": `source: acme/parts@${missing}\n` }));
  assert.throws(() => expanded(folder), (error) => {
    assert.ok(error instanceof FactoryError, String(error));
    const [problem = "", ...more] = error.problems;
    const [start] = inner(sha, `imports/more.yaml: git couldn't fetch ${missing} of acme/parts: `) as [string];
    assert.equal(problem.slice(0, start.length), start);
    assert.match(problem.slice(start.length), /^\S.*$/, "one line of git's");
    assert.deepEqual(more, []);
    return true;
  });
  assert.deepEqual(kept(), []);
});

/** Makes a factory in `folder` that extends the blueprint `name` of the repo's factories/<name> at `sha`, and selects `workers` there. */
function over(folder: string, sha: string, name: string, workers = "foreman, reviewer"): string {
  strict(folder, sha);
  blueprint(`base/${name}`)(folder);
  return withImports(folder, { "base.yaml": importing(sha, name, workers, `factories/${name}`) });
}

/** A factory `outer` that extends factories/strict of the repo and selects `workers` there, which itself extends the test factory, and which `change` changes. `innermost` changes the test factory. `first` is the commit of the test factory, and `second` that of strict. */
function chainOf(t: TestContext, change: (factory: string) => void = () => {}, workers?: string, innermost?: (factory: string) => void) {
  const { sha: first, ...shared } = sharedDefault(t, innermost);
  const second = shared.commit((work) => change(strict(path.join(work, "factories/strict"), first)));
  return { ...shared, first, second, folder: over(path.join(tempFolder(t), "outer"), second, "strict", workers) };
}

/** Puts plan of the test factory's blueprint inside a step wrap, in its place, with each edge to plan leading to that. */
function planWrapped(blueprint: Stage): void {
  type Edges = { to: string | { stage: string }[] };
  const { plan, ...others } = blueprint.stages;
  for (const { to } of [blueprint.start, ...Object.values(others)] as Edges[]) {
    if (typeof to !== "string") for (const edge of to) if (edge.stage === "plan") edge.stage = "wrap";
  }
  const wrap = { worker: "reviewer", start: { to: "plan" }, stages: { plan: { ...plan!, to: "end" } }, to: plan!.to } as unknown as Stage;
  blueprint.stages = Object.fromEntries(Object.entries(blueprint.stages).map(([name, stage]) => (name === "plan" ? ["wrap", wrap] : [name, stage])));
}

/** Each row is what an imported factory uses to change the one that it extends itself, the workers that the outer factory selects, what then differs from the test factory, and what is changed in the innermost factory first. */
const CHAINS: [what: string, change: (factory: string) => void, workers: string, differs: (theirs: Factory) => void, innermost?: (factory: string) => void][] = [
  ["blueprint.extends", () => {}, "foreman, reviewer", () => {}],
  // A card goes from step to step as in the test factory, and only plan knows of the outer step, which steps doesn't have.
  [
    "the blueprint of one with a step inside a step",
    () => {},
    "foreman, reviewer",
    ({ steps }) => { steps.plan!.within = [{ name: "wrap", worker: "reviewer" }]; steps.plan!.next = [{ step: "build", leaves: ["wrap"] }]; },
    reshaped(planWrapped),
  ],
  ["blueprint.extends, with an automation that is on in both", automation("nightly", SCHEDULE), "foreman, reviewer", () => {}, automation("nightly", SCHEDULE)],
  ["blueprint.extends, with a runner that breaks its schema in both", withSettings("runners/big.yaml", "cpu: 4"), "foreman, reviewer", () => {}, withSettings("runners/big.yaml", "cpu: 4")],
  ["a worker that extends", reviewer("extends: base/reviewer"), "foreman, reviewer", ({ agents }) => { agents.reviewer!.prompt += "\n\nBe strict."; }, slotted("reviewer")],
  [
    "staffing",
    (factory) => { writeWorker(factory, "auditor", "workerRole: review", "Audit it."); staffing("review: auditor")(factory); },
    "foreman, auditor",
    (theirs) => {
      delete theirs.agents.reviewer;
      theirs.agents.auditor = { name: "auditor", description: "", prompt: "Audit it.", model: "", effort: "", role: "review", secrets: [], mcpServers: {} };
      theirs.steps.review!.agent = "auditor";
    },
  ],
  [
    "staffing.foreman",
    (factory) => { writeWorker(factory, "lead", "description: Leads.\nworkerRole: foreman", "Lead."); recast(factory, "foreman", "custom"); staffing("foreman: lead, build: lead")(factory); },
    "foreman, reviewer, lead",
    (theirs) => {
      theirs.agents.lead = { name: "lead", description: "Leads.", prompt: "Lead.", model: "", effort: "", role: "foreman", secrets: [], mcpServers: {} };
      theirs.agents.foreman!.role = "custom";
      theirs.mainAgent = "lead";
      for (const step of Object.values(theirs.steps)) if (step.name !== "build") step.may = "read"; // As a step with no x-may is, unless it is of the blueprint's worker.
      theirs.steps.build!.agent = "lead";
    },
    withoutMay("build"),
  ],
  [
    "workers",
    // It has two foremen itself, and only one of them is selected.
    (factory) => { writeWorker(factory, "lead", "description: Leads.\nworkerRole: foreman", "Lead."); replacing("foreman: lead")(factory); },
    "lead, reviewer",
    (theirs) => {
      delete theirs.agents.foreman;
      theirs.agents.lead = { name: "lead", description: "Leads.", prompt: "Lead.", model: "", effort: "", role: "foreman", secrets: [], mcpServers: {} };
      theirs.mainAgent = "lead";
      for (const step of Object.values(theirs.steps)) if (step.agent === "foreman") step.agent = "lead";
    },
  ],
  [
    "gateOverrides",
    blueprint("base/default", ', gateOverrides: { plan: { approve-plan: { when: "" } } }'),
    "foreman, reviewer",
    ({ steps }) => { steps.plan!.gates = [{ name: "approve-plan", prompt: ASKS_ALL.prompt, outputs: ASKS_ALL.outputs }]; },
  ],
  ["params", blueprint("base/default", ", params: { plan: { how: Ours. } }"), "foreman, reviewer", ({ steps }) => { steps.plan!.prompt = "Ours."; }, prompted({ plan: HOW })],
  ["blueprint.extends, where both have skills", withSkills("skills/tidy", "workers/foreman/skills/look"), "foreman, reviewer", () => {}, withSkills("skills/tidy", "workers/reviewer/skills/look")],
];
for (const [what, change, workers, differs, innermost] of CHAINS) {
  test(`a factory can extend an import that itself imports and uses ${what}`, (t) => {
    const { folder } = chainOf(t, change, workers, innermost);
    const plain = expanded(folder);
    const theirs = { ...readFactory(FACTORY), name: "Strict" };
    differs(theirs);
    assert.deepEqual(readFactory(plain), theirs);
    assert.ok(filesIn(plain).every((file) => !file.startsWith("imports")));
    assert.doesNotMatch(readFileSync(path.join(plain, "factory.yaml"), "utf8"), /\b(extends|staffing|workers|gateOverrides|params):/);
  });
}

/** Puts the skill `name` in `level`, that of a factory or of a worker of it, with `whose` in its frontmatter, and each of `beside` as a file beside its SKILL.md. */
const skillOf = (level: string, name: string, whose: string, ...beside: string[]) => (folder: string) => {
  skillsWith([`${level}/${name}`], `license: ${whose}`)(folder);
  for (const file of beside) write(`${level}/${name}/${file}`, `${whose}.\n`)(folder);
};
/** The SKILL.md that skillOf writes. */
const textOf = (name: string, whose: string) => `---\nname: ${name}\n${DESCRIBED}\nlicense: ${whose}\n---\nTidy it.\n`;
/** A factory `strict` whose import is changed as `shared` says, and which is then changed itself as `own` says. */
const importingWith = (shared: (factory: string) => void, own: (folder: string) => void = () => {}) => (t: TestContext) => {
  const { folder } = strictOf(t, shared);
  own(folder);
  return folder;
};

/** Each row is a factory that takes a worker with skills from an import, every file of skills in what it expands to, by its path there, and where each skill is that a worker of it has. */
const IMPORTED_SKILLS: [what: string, make: (t: TestContext) => string, files: Record<string, string>, sets: Record<string, string[]>, skip?: string | false][] = [
  [
    "selects a worker with a skill some folders down, which has files beside its SKILL.md, and with a file in no skill",
    importingWith(inTurn(withNotes, (factory) => writeFileSync(path.join(factory, ITS_SKILLS, "code/tidy/.shown"), Buffer.from([0xff, 0x00, 0x0a])))), // No text in UTF-8.
    { [`${ITS_SKILLS}/tidy/.shown`]: "\u{ff}\0\n", [`${ITS_SKILLS}/tidy/SKILL.md`]: `${TIDY}\n`, [`${ITS_SKILLS}/tidy/refs/notes.md`]: "Tidy with care.\n" },
    { foreman: [], reviewer: [`${ITS_SKILLS}/tidy`] },
  ],
  [
    "selects a worker that has a skill in a folder of its name in other capitals with no worker.md",
    importingWith(skillOf("workers/Reviewer/skills", "tidy", "Theirs")),
    { [`${ITS_SKILLS}/tidy/SKILL.md`]: textOf("tidy", "Theirs") },
    { foreman: [], reviewer: [`${ITS_SKILLS}/tidy`] },
  ],
  [
    "selects a worker with skills in two folders, one of them called as it is in other capitals with no worker.md, in its import and in its own folder,",
    importingWith(
      inTurn(skillOf("workers/Reviewer/skills", "look", "Theirs"), skillOf(ITS_SKILLS, "tidy", "Theirs")),
      inTurn(skillOf("workers/Reviewer/skills", "ask", "Ours"), skillOf(ITS_SKILLS, "plan", "Ours")),
    ),
    {
      [`${ITS_SKILLS}/ask/SKILL.md`]: textOf("ask", "Ours"),
      [`${ITS_SKILLS}/look/SKILL.md`]: textOf("look", "Theirs"),
      [`${ITS_SKILLS}/plan/SKILL.md`]: textOf("plan", "Ours"),
      [`${ITS_SKILLS}/tidy/SKILL.md`]: textOf("tidy", "Theirs"),
    },
    { foreman: [], reviewer: ["ask", "look", "plan", "tidy"].map((name) => `${ITS_SKILLS}/${name}`) },
  ],
  [
    "selects a worker, and not the other one that its import has of that name in other capitals, each with a skill",
    importingWith(inTurn((factory) => writeWorker(factory, "Reviewer", "description: Other.", "Other."), skillOf(ITS_SKILLS, "tidy", "Theirs"), skillOf("workers/Reviewer/skills", "look", "Other"))),
    { [`${ITS_SKILLS}/tidy/SKILL.md`]: textOf("tidy", "Theirs") },
    { foreman: [], reviewer: [`${ITS_SKILLS}/tidy`] },
    TWO_NAMES_ARE_ONE,
  ],
  [
    "selects a worker that its import takes from another, where both of these have a skill for all, which reaches no worker of it,",
    (t) => chainOf(t, skillOf("skills", "ask", "Middle"), undefined, inTurn(skillOf("skills", "look", "Innermost"), skillOf(ITS_SKILLS, "tidy", "Innermost"))).folder,
    { [`${ITS_SKILLS}/tidy/SKILL.md`]: textOf("tidy", "Innermost") },
    { foreman: [], reviewer: [`${ITS_SKILLS}/tidy`] },
  ],
  [
    "selects a worker that its import takes from another, with skills of its own in both",
    (t) => chainOf(t, inTurn(skillOf(ITS_SKILLS, "tidy", "Middle"), skillOf(ITS_SKILLS, "ask", "Middle")), undefined, inTurn(skillOf(ITS_SKILLS, "tidy", "Innermost", "notes.md"), skillOf(ITS_SKILLS, "look", "Innermost", "notes.md"))).folder,
    {
      [`${ITS_SKILLS}/ask/SKILL.md`]: textOf("ask", "Middle"),
      [`${ITS_SKILLS}/look/SKILL.md`]: textOf("look", "Innermost"),
      [`${ITS_SKILLS}/look/notes.md`]: "Innermost.\n",
      [`${ITS_SKILLS}/tidy/SKILL.md`]: textOf("tidy", "Middle"),
    },
    { foreman: [], reviewer: ["ask", "look", "tidy"].map((name) => `${ITS_SKILLS}/${name}`) },
  ],
  [
    "selects a worker that its import takes from another, where the import has a skill for it in a folder in other capitals",
    (t) => chainOf(t, skillOf("workers/Reviewer/skills", "tidy", "Middle"), undefined, skillOf(ITS_SKILLS, "tidy", "Innermost", "notes.md")).folder,
    { [`${ITS_SKILLS}/tidy/SKILL.md`]: textOf("tidy", "Middle") },
    { foreman: [], reviewer: [`${ITS_SKILLS}/tidy`] },
  ],
  [
    "has a worker that extends a shared one of its name, with a skill more and one in place of a shared one",
    importingWith(
      inTurn(skillOf(ITS_SKILLS, "tidy", "Theirs", "notes.md"), skillOf(ITS_SKILLS, "ask", "Theirs")),
      inTurn((folder) => writeWorker(folder, "reviewer", "extends: base/reviewer", ""), skillOf(ITS_SKILLS, "look", "Ours"), skillOf(ITS_SKILLS, "tidy", "Ours")),
    ),
    { [`${ITS_SKILLS}/ask/SKILL.md`]: textOf("ask", "Theirs"), [`${ITS_SKILLS}/look/SKILL.md`]: textOf("look", "Ours"), [`${ITS_SKILLS}/tidy/SKILL.md`]: textOf("tidy", "Ours") },
    { foreman: [], reviewer: ["ask", "look", "tidy"].map((name) => `${ITS_SKILLS}/${name}`) },
  ],
  [
    "has a worker of another name that extends a shared one, with a skill in place of a shared one",
    importingWith(
      inTurn(skillOf(ITS_SKILLS, "tidy", "Theirs"), skillOf(ITS_SKILLS, "ask", "Theirs", "notes.md")),
      inTurn((folder) => writeWorker(folder, "strict-reviewer", "extends: base/reviewer", ""), skillOf("workers/strict-reviewer/skills", "tidy", "Ours")),
    ),
    {
      [`${ITS_SKILLS}/ask/SKILL.md`]: textOf("ask", "Theirs"),
      [`${ITS_SKILLS}/ask/notes.md`]: "Theirs.\n",
      [`${ITS_SKILLS}/tidy/SKILL.md`]: textOf("tidy", "Theirs"),
      "workers/strict-reviewer/skills/ask/SKILL.md": textOf("ask", "Theirs"),
      "workers/strict-reviewer/skills/ask/notes.md": "Theirs.\n",
      "workers/strict-reviewer/skills/tidy/SKILL.md": textOf("tidy", "Ours"),
    },
    { foreman: [], reviewer: ["ask", "tidy"].map((name) => `${ITS_SKILLS}/${name}`), "strict-reviewer": ["ask", "tidy"].map((name) => `workers/strict-reviewer/skills/${name}`) },
  ],
  ...["reviewer", "Reviewer"].map((name): (typeof IMPORTED_SKILLS)[number] => [
    `has a skill in the place of one of a worker that it selects, in a folder ${name} with no worker.md`,
    importingWith(inTurn(skillOf(ITS_SKILLS, "tidy", "Theirs", "notes.md"), skillOf(ITS_SKILLS, "ask", "Theirs")), skillOf(`workers/${name}/skills`, "tidy", "Ours")),
    { [`${ITS_SKILLS}/ask/SKILL.md`]: textOf("ask", "Theirs"), [`${ITS_SKILLS}/tidy/SKILL.md`]: textOf("tidy", "Ours") },
    { foreman: [], reviewer: ["ask", "tidy"].map((skill) => `${ITS_SKILLS}/${skill}`) },
  ]),
  [
    "has a skill for a worker that it selects and that has none, in a folder in other capitals",
    importingWith(() => {}, skillOf("workers/Reviewer/skills", "tidy", "Ours")),
    { [`${ITS_SKILLS}/tidy/SKILL.md`]: textOf("tidy", "Ours") },
    { foreman: [], reviewer: [`${ITS_SKILLS}/tidy`] },
  ],
  [
    "has a skill for all of the name of one of a worker that it selects",
    importingWith(skillOf(ITS_SKILLS, "tidy", "Theirs"), skillOf("skills", "tidy", "Ours")),
    { "skills/tidy/SKILL.md": textOf("tidy", "Ours"), [`${ITS_SKILLS}/tidy/SKILL.md`]: textOf("tidy", "Theirs") },
    { foreman: ["skills/tidy"], reviewer: [`${ITS_SKILLS}/tidy`] },
  ],
  [
    "has a worker that extends a shared one, and another of that name in other capitals, each with a skill",
    importingWith(
      skillOf(ITS_SKILLS, "tidy", "Theirs"),
      inTurn((folder) => writeWorker(folder, "auditor", "extends: base/reviewer", ""), (folder) => writeWorker(folder, "Auditor", "description: Ours.", "Ours."), skillOf("workers/auditor/skills", "ask", "Ours"), skillOf("workers/Auditor/skills", "tidy", "Ours")),
    ),
    {
      "workers/Auditor/skills/tidy/SKILL.md": textOf("tidy", "Ours"),
      "workers/auditor/skills/ask/SKILL.md": textOf("ask", "Ours"),
      "workers/auditor/skills/tidy/SKILL.md": textOf("tidy", "Theirs"),
      [`${ITS_SKILLS}/tidy/SKILL.md`]: textOf("tidy", "Theirs"),
    },
    { foreman: [], reviewer: [`${ITS_SKILLS}/tidy`], Auditor: ["workers/Auditor/skills/tidy"], auditor: ["workers/auditor/skills/ask", "workers/auditor/skills/tidy"] },
    TWO_NAMES_ARE_ONE,
  ],
];
for (const [what, make, files, sets, skip = false] of IMPORTED_SKILLS) {
  test(`a factory that ${what} is expanded with the skills that each of its workers is to have`, { skip }, (t) => {
    const folder = make(t);
    const plain = expanded(folder);
    assert.deepEqual(skillsIn(plain), files);
    assert.deepEqual(Object.fromEntries(Object.keys(readFactory(plain).agents).map((name) => [name, skillsOf(plain, name).skills.map(({ at }) => at)])), sets);
    assert.equal(expanded(folder), plain, "by its record");
  });
}

// Then its own files are the same with that skill as without it, as an import is read.
for (const level of ["skills", ITS_SKILLS]) {
  test(`a factory whose one skill, in ${level}, is a step's prompt too has it for its own cards, also when an import of it was expanded first`, (t) => {
    const { folder, second } = chainOf(
      t,
      (factory) => {
        for (const name of ["factory.yaml", "stages"]) cpSync(path.join(FACTORY, name), path.join(factory, name), { recursive: true });
        planIn(`${level}/tidy/SKILL.md`, TIDY)(factory);
      },
      undefined,
      skillOf(ITS_SKILLS, "tidy", "Innermost", "notes.md"),
    );
    expanded(folder);
    const own = path.join(tempFolder(t), "own");
    cpSync(path.join(importedAt(second), "../strict"), own, { recursive: true });
    const theirs = { [`${ITS_SKILLS}/tidy/SKILL.md`]: textOf("tidy", "Innermost"), [`${ITS_SKILLS}/tidy/notes.md`]: "Innermost.\n" };
    assert.deepEqual(skillsIn(expanded(own)), { ...(level === ITS_SKILLS ? {} : theirs), [`${level}/tidy/SKILL.md`]: TIDY });
  });
}

/** Each row is where something is wrong with a skill of a worker that an import takes from another, or has more skills for, what makes a factory that takes workers of that import, with its problems, and how many expanded factories there are by then, none of them of that factory. */
const WRONG_IN_CHAIN: [where: string, make: (t: TestContext) => { folder: string; problems: string[] }, folders: number][] = [
  [
    "in the one that the import takes it from, after the chain that leads there, also when the factory doesn't select that worker",
    (t) => {
      const { folder, second } = chainOf(t, undefined, "foreman", skillsWith([`${ITS_SKILLS}/tidy`], "hooks: {}"));
      return { folder, problems: inner(second, `${BASE}: ${ITS_SKILLS}/tidy/SKILL.md: ${RUNS_HOOKS}`) };
    },
    0,
  ],
  [
    "in the import's own folder",
    (t) => ({ folder: chainOf(t, skillsWith([`${ITS_SKILLS}/tidy`], "hooks: {}")).folder, problems: [`${BASE}: ${ITS_SKILLS}/tidy/SKILL.md: ${RUNS_HOOKS}`] }),
    1, // That of the import, whose own skills aren't read for that.
  ],
  [
    "in what the import was expanded into, where a file of it is closed by the time that another factory takes that",
    (t) => {
      const { folder, second } = chainOf(t, undefined, undefined, skillOf(ITS_SKILLS, "tidy", "Innermost", "notes.md"));
      const closed = path.join(expanded(folder), ITS_SKILLS, "tidy/notes.md"); // In the import's folder too, since the two come to the same files.
      chmodSync(closed, 0o000);
      const another = over(path.join(tempFolder(t), "another"), second, "strict");
      swap(another, "factory.yaml", "name: Strict", "name: Another"); // So that it has no record itself, and its import is read from the one that it has.
      return { folder: another, problems: [`${BASE}: ${ITS_SKILLS}/tidy/notes.md: it can't be read: EACCES: permission denied, open '${closed}'`] };
    },
    1,
  ],
];
for (const [where, make, folders] of WRONG_IN_CHAIN) {
  test(`something wrong with a skill of a worker of an import that itself imports is told when it is ${where}`, (t) => {
    const { folder, problems } = make(t);
    assert.deepEqual(problemsIn(() => expanded(folder)), problems);
    assert.equal(kept().length, folders);
  });
}

test("a factory with two foremen can be imported, also from its record, and is refused as a card's own, with the record of that import and without it", (t) => {
  const twoForemen = (factory: string) => { writeWorker(factory, "lead", "workerRole: foreman", "Lead."); replacing("foreman: lead")(factory); };
  const { folder, first, second } = chainOf(t, twoForemen, "lead, reviewer");
  const plain = expanded(folder);
  const another = over(path.join(tempFolder(t), "another"), second, "strict", "lead, reviewer");
  swap(another, "factory.yaml", "name: Strict", "name: Another"); // So that it has no record itself, and its import is read from the one that it has.
  assert.deepEqual(readFactory(expanded(another)), { ...readFactory(plain), name: "Another" });

  const own = strict(path.join(tempFolder(t), "strict"), first);
  twoForemen(own);
  const refused = () => assert.throws(() => expanded(own), (error) => {
    assert.ok(error instanceof FactoryError, String(error));
    assert.deepEqual(error.problems, ["factory.yaml: it has 2 foremen, foreman and lead, and can have only one"]);
    return true;
  });
  refused();
  const all = path.dirname(plain);
  const folders = kept();
  for (const name of readdirSync(all).filter((name) => name.endsWith(".json"))) rmSync(path.join(all, name));
  refused();
  assert.deepEqual(kept(), folders, "it came to the folder that was kept for the import");
});

/** Each row is which of the values of a routine's keys count, the keys at the top of the imported factory and of the outer one, and those that the outer one expands to. The innermost has x-pulls: 3, x-uses: 2 and another tool's x-warp. */
const KEYS: [what: string, middle: string[], outer: string[], gives: object][] = [
  ["the innermost factory's", [], [], { "x-pulls": 3, "x-uses": 2 }],
  ["the imported factory's own before the innermost one's", ["x-uses: 5"], [], { "x-pulls": 3, "x-uses": 5 }],
  ["its own before both", ["x-uses: 5"], ["x-uses: 7"], { "x-pulls": 3, "x-uses": 7 }],
  ["the imported factory's own under x-hive", ["x-hive: { uses: 5 }"], [], { "x-pulls": 3, "x-hive": { uses: 5 } }],
  ["its own flat one before one under x-hive", ["x-hive: { uses: 5 }"], ["x-uses: 7"], { "x-pulls": 3, "x-uses": 7 }],
  ["one from its own x-hive and one from the imported factory's", ["x-hive: { pulls: 4, uses: 5 }"], ["x-hive: { uses: 7 }"], { "x-hive": { pulls: 4, uses: 7 } }],
];
for (const [what, middle, outer, gives] of KEYS) {
  test(`x-pulls and x-uses, and no other key at the top, come with a blueprint through a chain: ${what}`, (t) => {
    const { folder } = chainOf(t, withKeys(...middle), undefined, withKeys("x-pulls: 3", "x-uses: 2", "x-warp: { team: ours }"));
    withKeys(...outer)(folder);
    const { blueprint: _, ...top } = parse(readFileSync(path.join(expanded(folder), "factory.yaml"), "utf8"));
    assert.deepEqual(top, { schemaVersion: "0.2.0", name: "Strict", repositories: [], workerDefaults: { harness: { type: "claude-code", model: "" } }, ...gives });
  });
}

/** Each row is where a key that only a routine has is, the factory with it there, and the key. */
const NOT_FOR_CARDS: [where: string, make: (t: TestContext) => string, key: string][] = [
  ...["x-pulls: 3", "x-uses: 2", "x-test-runs: 2"].map((line): (typeof NOT_FOR_CARDS)[number] => [
    "at its own top",
    (t) => {
      const folder = copyOfFactory(t);
      withKeys(line)(folder);
      return folder;
    },
    line.split(":")[0]!,
  ]),
  ["at the top of the import whose blueprint it extends", (t) => strictOf(t, withKeys("x-pulls: 3")).folder, "x-pulls"],
  [
    "at its own top",
    (t) => {
      const folder = copyOfFactory(t);
      withKeys("x-hive: { pulls: 3 }")(folder);
      return folder;
    },
    "x-hive.pulls",
  ],
  ["at the top of the import whose blueprint it extends", (t) => strictOf(t, withKeys("x-hive: { uses: 3 }")).folder, "x-hive.uses"],
];
for (const [where, make, key] of NOT_FOR_CARDS) {
  test(`a factory with ${key} ${where} can't be used for cards, and says so for its own folder`, (t) => {
    const folder = make(t);
    assert.throws(() => readForCards(folder), (error) => {
      assert.ok(error instanceof FactoryError, String(error));
      assert.deepEqual(error.problems, [`factory.yaml: it has ${key}, and only a routine has that key`]);
      assert.ok(error.message.startsWith(`${folder} can't be used:\n- `), error.message);
      return true;
    });
  });
}

/** Each row is a routine that hive ships with a key that only a routine has. */
for (const [name, key] of [["lessons", "x-pulls"], ["test-analysis", "x-uses"]] as const) {
  test(`hive show prints the step of the routine ${name}, which has ${key}`, (t) => {
    const folder = shippedRoutine(name);
    const { status, stdout, stderr } = hive(tempFolder(t), "show", folder);
    assert.deepEqual([status, stderr], [0, ""]);
    assert.ok(stdout.includes(`\nStarts at ${readOwnRoutine(folder).step.name}\n`), stdout);
  });
}

/** Each row is how the plan of a factory with a blueprint of its own declares a parameter, and the name of that. */
const OWN_DECLARED: [what: string, change: (factory: string) => void, name: string][] = [
  ["in a file", prompted({ plan: HOW }), "how"],
  ["in a prompt in factory.yaml that is only a slot with no default", planPrompt(JSON.stringify(EXTRA)), "extra"],
];
for (const [what, change, name] of OWN_DECLARED) {
  test(`a factory can fill a parameter ${what} of an import with a blueprint of its own that imports its workers`, (t) => {
    const { sha: first, commit } = sharedDefault(t);
    const second = commit((work) => {
      const its = path.join(work, "factories/strict");
      ownBlueprint(change)(strict(its, first), first);
    });
    const folder = over(path.join(tempFolder(t), "outer"), second, "strict");
    blueprint("base/strict", `, params: { plan: { ${name}: Ours. } }`)(folder);
    assert.equal(readFactory(expanded(folder)).steps.plan!.prompt, "Ours.");
  });
}

/** Each row is whose parameter it is, what changes the test factory first, how the import extends that, how the outer factory would fill the parameter, and the problem. */
const SETTLED: [what: string, innermost: (factory: string) => void, change: (factory: string) => void, local: (folder: string) => void, problem: string][] = [
  [
    "an import's own step, beside one that extends",
    checksFactory,
    (factory) => {
      swap(factory, BASE, "foreman, reviewer", "foreman, reviewer, auditor, counter");
      madeOf(factory, "blueprint: { worker: foreman, start: { to: plan }, stages: { plan: { worker: foreman, prompt: { file: stages/plan.md }, to: look }, look: { extends: base/default, to: end } } }", { "stages/plan.md": HOW }, []);
    },
    blueprint("base/strict", ", params: { plan: { how: Ours. } }"),
    "factory.yaml blueprint: its params names how of plan, which stages/plan.md of base/strict doesn't declare",
  ],
  ["the blueprint that its import extends", prompted({ plan: HOW }), () => {}, blueprint("base/strict", ", params: { plan: { how: Ours. } }"), "factory.yaml blueprint: its params names how of plan, which stages/plan.md of base/strict doesn't declare"],
  ["the worker that its import extends", slotted("reviewer"), reviewer("extends: base/reviewer"), reviewer("extends: base/reviewer"), "workers/reviewer: it has text of its own, and base/reviewer declares no additional_instructions for it to fill"],
];
for (const [what, innermost, change, local, problem] of SETTLED) {
  test(`a factory can't fill a parameter of ${what}, since the import has settled it`, (t) => {
    const { folder } = chainOf(t, change, undefined, innermost);
    local(folder);
    assert.throws(() => expanded(folder), (error) => {
      assert.ok(error instanceof FactoryError, String(error));
      assert.deepEqual(error.problems, [problem]);
      return true;
    });
  });
}

test("a factory can fill a parameter of a worker that its import only imports", (t) => {
  const { folder } = chainOf(t, undefined, undefined, slotted("reviewer"));
  reviewer("extends: base/reviewer")(folder);
  assert.equal(readFactory(expanded(folder)).agents.reviewer!.prompt, `${readFactory(FACTORY).agents.reviewer!.prompt}\n\nBe strict.`);
});

test("a chain can be three deep, with a worker that comes all the way through it, and no workerDefaults of a factory within", (t) => {
  const { commit, second } = chainOf(t, (factory) => {
    writeWorker(factory, "reviewer", "extends: base/reviewer", "Be strict.");
    swap(factory, "factory.yaml", 'model: ""', "model: haiku");
  }, undefined, slotted("reviewer"));
  const third = commit((work) => {
    const team = over(path.join(work, "factories/team"), second, "strict");
    writeWorker(team, "auditor", "extends: base/reviewer\ndescription: Audits.", "");
    blueprint("base/strict", ", staffing: { review: auditor }")(team);
  });
  const { agents, steps } = readFactory(expanded(over(path.join(tempFolder(t), "outer"), third, "team", "foreman, reviewer, auditor")));
  const { foreman, reviewer: theirs } = readFactory(FACTORY).agents;
  const strictest = { ...theirs!, prompt: `${theirs!.prompt}\n\nBe strict.` };
  assert.deepEqual(agents, { auditor: { ...strictest, name: "auditor", description: "Audits." }, foreman, reviewer: strictest });
  assert.deepEqual([steps.review!.agent, steps.plan!.agent], ["auditor", "foreman"]);
});

test("a worker in a workers/@more of the innermost factory of a chain is a problem, after the chain that leads to it", (t) => {
  const { folder, first, second } = chainOf(t, undefined, undefined, overriding("workers/@more/reviewer"));
  assert.throws(() => expanded(folder), (error) => {
    assert.ok(error instanceof FactoryError, String(error));
    assert.deepEqual(error.problems, inner(second, `${BASE}: the factory in ${IN} of acme/parts at ${first} can't be used:`, ...noOverride("reviewer", "more").map((problem) => `${BASE}: ${problem}`)));
    return true;
  });
});

test("a chain expands with no network once its commits are fetched, an inner factory only once, and the whole again with none of them there", (t) => {
  const { folder, repo, sources, fetched, first, second } = chainOf(t);
  const plain = expanded(folder);
  rmSync(repo, { recursive: true });
  rmSync(path.dirname(plain), { recursive: true });
  assert.equal(expanded(folder), plain, "by what is fetched");

  rmSync(path.join(fetched, first), { recursive: true });
  const other = over(path.join(tempFolder(t), "other"), second, "strict");
  swap(other, "factory.yaml", "name: Strict", "name: Other");
  assert.equal(readFactory(expanded(other)).name, "Other", "by the record of the inner factory, whose own import is gone");

  rmSync(sources, { recursive: true });
  assert.equal(expanded(folder), plain, "by its own record");
});

test("with fetch false, an import of an import isn't fetched either, and is the problem", (t) => {
  const { folder, first, second, kept: fetched } = chainOf(t);
  fetchImport(readImports(folder).imports[0]!);
  assert.throws(() => expanded(folder, { fetch: false }), (error) => {
    assert.ok(error instanceof FactoryError, String(error));
    assert.deepEqual(error.problems, inner(second, `${BASE}: ${first} of acme/parts isn't fetched yet`));
    return true;
  });
  assert.deepEqual(fetched(), [second]);
});

test("a chain that comes back to a factory that it has been through names each on the way, and hive fetches nothing more for it", (t) => {
  const { folder, sha, sources, kept: fetched } = strictOf(t);
  const [zero, one, two] = ["0", "1", "2"].map((digit) => digit.repeat(40)) as [string, string, string];
  const from = (source: string, at: string) => `source: ${source}\npath: ${at}\nblueprints: { include: [${path.basename(at)}] }\n`;
  // Written by hand, since no real commit can name its own SHA.
  const write = (repo: string, commit: string, at: string, files: Record<string, string>) => {
    const factory = path.join(sources, "exact/github.com/acme", repo, commit, at);
    mkdirSync(factory, { recursive: true });
    writeFileSync(path.join(factory, "factory.yaml"), extending(`next/${path.basename(Object.values(files)[0]!.match(/^path: (.*?)\/?$/m)![1]!)}`));
    withImports(factory, files);
  };
  write("zero", zero, "factories/z", { "next.yaml": from(`acme/one@${one}`, "factories/a") });
  write("one", one, "factories/a", { "next.yaml": from(`acme/two@${two}`, "factories/b") });
  write("two", two, "factories/b", { "next.yaml": from(`Acme/One@${one}`, "factories/a/"), "aside.yaml": importing(sha) });
  withImports(folder, { "base.yaml": from(`acme/zero@${zero}`, "factories/z") });
  blueprint("base/z")(folder);
  assert.throws(() => expanded(folder), (error) => {
    assert.ok(error instanceof FactoryError, String(error));
    const chain = `acme/zero at ${zero}, its folder factories/z, then acme/one at ${one}, its folder factories/a, then acme/two at ${two}, its folder factories/b, then Acme/One at ${one}, its folder factories/a/`;
    assert.deepEqual(error.problems, [`${BASE}: acme/zero at ${zero}: imports/next.yaml: acme/one at ${one}: imports/next.yaml: acme/two at ${two}: imports/next.yaml: it comes back to a factory that it has already been through: ${chain}`]);
    return true;
  });
  assert.deepEqual(fetched(), [], "nor the import beside the one that comes back");
  // Nor one that selects by a bundle, whose names can't be told then, so none of them is told as one that it doesn't select.
  const staffed = extending("aside/default").replace(/ }\n$/, ", staffing: { plan: aside/foreman, build: foreman } }\n");
  write("two", two, "factories/b", { "next.yaml": from(`Acme/One@${one}`, "factories/a/"), "aside.yaml": `source: acme/parts@${sha}\npath: ${IN}\nbundles: [default]\n` });
  writeFileSync(path.join(sources, "exact/github.com/acme/two", two, "factories/b/factory.yaml"), staffed);
  assert.throws(() => expanded(folder), (error) => {
    assert.ok(error instanceof FactoryError, String(error));
    assert.equal(error.problems.length, 1, error.message);
    assert.match(error.problems[0]!, /imports\/next\.yaml: it comes back to a factory/);
    return true;
  });
  assert.deepEqual(fetched(), []);
});

test("a ~/.hive/expanded that can't be written, and a fetched folder that can't be read, are problems of the factory", (t) => {
  const { folder, sha, fetched } = strictOf(t);
  const all = path.join(homedir(), ".hive/expanded");
  mkdirSync(path.dirname(all));
  writeFileSync(all, "Mine.");
  const saying = (start: string) => (error: unknown) => error instanceof FactoryError && error.problems.length === 1 && error.problems[0]!.startsWith(start) && error.message.startsWith(folder);
  assert.throws(() => expanded(folder), saying("hive can't keep the expanded factory in ~/.hive/expanded: E"));
  assert.equal(readFileSync(all, "utf8"), "Mine.");
  const shut = path.join(fetched, sha, IN);
  chmodSync(shut, 0o000);
  try {
    assert.throws(() => expanded(folder), saying(`${BASE}: the factory in ${IN} of acme/parts at ${sha} can't be read: EACCES`));
  } finally {
    chmodSync(shut, 0o700); // So that it can be cleared away.
  }
});

test("hive expand prints the folder, the files and the factory.yaml that a card gets, and hive show what it prints for that folder", (t) => {
  const { folder } = strictOf(t);
  const { status, stdout, stderr } = hive(folder, "expand", folder);
  assert.equal(stderr, "");
  assert.equal(status, 0);
  const plain = expanded(folder);
  const files = ["factory.yaml", ...["build", "fast", "plan", "pr", "qa", "research", "review"].map((name) => `stages/${name}.md`), "workers/foreman/worker.md", "workers/reviewer/worker.md"];
  assert.equal(stdout, `${folder} expands to ${plain}, with these files:\n${files.map((file) => `  ${file}\n`).join("")}\n${readFileSync(path.join(plain, "factory.yaml"), "utf8")}`);
  for (const flags of [[], ["--mermaid"]]) {
    const [own, its] = [hive(folder, "show", folder, ...flags), hive(folder, "show", plain, ...flags)];
    assert.deepEqual([own.status, own.stderr, own.stdout], [0, "", its.stdout]);
  }
});

test("hive expand prints the routines that a factory has, each with where it comes from, between the files and the factory.yaml, or below the line that it extends nothing", (t) => {
  const { folder, sha } = strictOf(t, (factory) => { for (const name of ["a\nb", "tidy"]) cpSync(ROUTINE, path.join(factory, "routines", name), { recursive: true }); });
  cpSync(ROUTINE, path.join(folder, "routines/dead-code"), { recursive: true });
  const { status, stdout, stderr } = hive(folder, "expand", folder);
  assert.deepEqual([status, stderr], [0, ""]);
  const [files, routines, printed] = stdout.split("\n\n");
  assert.match(files!, / expands to [^\n]*, with these files:\n {2}factory\.yaml\n/);
  assert.doesNotMatch(files!, /routines/, "they are no part of it");
  assert.equal(routines, `Its routines:\n  a␊b         from acme/parts at ${sha}\n  dead-code   from the factory itself\n  tidy        from acme/parts at ${sha}`);
  assert.equal(parse(printed!).name, "Strict");

  const plain = copyOfFactory(t);
  cpSync(ROUTINE, path.join(plain, "routines/tidy"), { recursive: true });
  assert.equal(hive(folder, "expand", plain).stdout, `${plain} extends nothing, so hive reads it as it is.\n\nIts routines:\n  tidy   from the factory itself\n`);
});

/** Each row is a key that changes who does the steps, the worker that it names, with its settings, the change, the worker that hive expand then prints for the blueprint, that of each stage whose worker isn't that one, and what is changed in the import first. */
const PRINTED: [key: string, name: string, settings: string, change: (folder: string) => void, main: string, others: Record<string, string>, shared?: (factory: string) => void][] = [
  ["staffing", "strict-reviewer", "extends: base/reviewer", staffing("review: strict-reviewer"), "foreman", { review: "strict-reviewer" }],
  [
    "staffing.foreman",
    "lead",
    "description: Leads.\nworkerRole: foreman",
    (folder) => { recast(folder, "foreman", "custom"); staffing("foreman: lead, build: lead")(folder); },
    "lead",
    { research: "foreman", fast: "foreman", plan: "foreman", review: "reviewer", qa: "foreman", pr: "foreman" },
    withoutMay("build"),
  ],
  ["workers", "lead", "description: Leads.\nworkerRole: foreman", (folder) => { recast(folder, "foreman", "custom"); replacing("foreman: lead")(folder); }, "lead", { review: "reviewer" }],
];
for (const [key, name, settings, change, main, others, shared] of PRINTED) {
  test(`hive expand prints the worker that ${key} names in each of its places, and neither extends nor ${key}`, (t) => {
    const { folder } = strictOf(t, (factory) => {
      slotted("reviewer")(factory);
      shared?.(factory);
    });
    writeWorker(folder, name, settings, "Ours.");
    change(folder);
    const { status, stdout, stderr } = hive(folder, "expand", folder);
    assert.deepEqual([status, stderr], [0, ""]);
    const printed = stdout.slice(stdout.indexOf("\n\n") + 2);
    const { worker, stages } = parse(printed).blueprint;
    assert.equal(worker, main);
    for (const [stage, { worker: its }] of Object.entries<{ worker: string }>(stages)) assert.equal(its, others[stage] ?? main, stage);
    assert.doesNotMatch(printed, /\b(extends|staffing|workers):/);
  });
}

/** Each row is a factory with steps inside a step, how it is made in the folder of overNested, and the worker that check, an inner step, then has. */
const PRINTED_INSIDE: [what: string, make: (folder: string, sha: string) => void, check: string][] = [
  ["extends a blueprint with steps inside a step and gives one of those to its own worker", staffing("check: strict"), "strict"],
  [
    "has steps inside a step of its own and imports its workers",
    (folder, sha) => {
      nestedInFiles(folder);
      rmSync(path.join(folder, "workers"), { recursive: true });
      writeWorker(folder, "strict", "workerRole: review", "Be strict.");
      withImports(folder, { "base.yaml": `source: acme/parts@${sha}\npath: ${IN}\nworkers: { include: [lead, shipper, checker, tester] }\n` });
    },
    "checker",
  ],
];
for (const [what, make, check] of PRINTED_INSIDE) {
  test(`hive expand prints a factory that ${what} with those steps in place, and the prompt file of each`, (t) => {
    const { folder, sha } = overNested(t);
    make(folder, sha);
    const { status, stdout, stderr } = hive(folder, "expand", folder);
    assert.deepEqual([status, stderr], [0, ""]);
    const [files, printed] = [stdout.slice(0, stdout.indexOf("\n\n")), stdout.slice(stdout.indexOf("\n\n") + 2)];
    const names = ["factory.yaml", ...["build", "check", "release", "triage"].map((name) => `stages/${name}.md`), ...["checker", "lead", "shipper", "strict", "tester"].map((name) => `workers/${name}/worker.md`)];
    assert.deepEqual(files.split("\n").slice(1), names.map((name) => `  ${name}`));
    const { blueprint } = parse(NESTED);
    blueprint.stages.ship.stages.check.worker = check;
    for (const [name, stage] of Object.entries<Stage>({ ...blueprint.stages, ...blueprint.stages.ship.stages })) if (name !== "ship") stage.prompt = { file: `stages/${name}.md` };
    assert.deepEqual(parse(printed).blueprint, blueprint);
  });
}

test("hive expand prints a gate as the factory's gateOverrides change it, and neither that key nor extends", (t) => {
  const { folder } = strictOf(t);
  blueprint("base/default", ', gateOverrides: { plan: { approve-plan: { when: "" } } }')(folder);
  const { status, stdout, stderr } = hive(folder, "expand", folder);
  assert.deepEqual([status, stderr], [0, ""]);
  const printed = stdout.slice(stdout.indexOf("\n\n") + 2);
  assert.deepEqual(parse(printed).blueprint.stages.plan.gates, { "approve-plan": ASKS_ALL });
  assert.doesNotMatch(printed, /extends|gateOverrides/);
});

test("hive expand prints each of hive's keys as the import has it, flat or under x-hive", (t) => {
  const { folder } = strictOf(t, (factory) => swap(flatten(factory), "factory.yaml", "x-may: edit ", "x-hive: { may: edit } "));
  const { status, stdout, stderr } = hive(folder, "expand", folder);
  assert.deepEqual([status, stderr], [0, ""]);
  const { research } = parse(stdout.slice(stdout.indexOf("\n\n") + 2)).blueprint.stages;
  assert.deepEqual([research["x-hive"], research["x-may"], research["x-web"]], [{ may: "edit" }, undefined, true]);
  assert.equal(readFactory(expanded(folder)).steps.research!.may, "edit");
});

test("hive expand prints the folder whose prompt has the sentence that params gives a slot, and the problem once the slot has another name", (t) => {
  const { folder } = strictOf(t, prompted({ plan: `Plan it.\n\n${EXTRA.replace("extra", "additional_instructions")}\n` }));
  const params = (name: string) => blueprint("base/default", `, params: { plan: { ${name}: { text: Write the Plan in British English. } } }`)(folder);
  params("additional_instructions");
  const { status, stdout, stderr } = hive(folder, "expand", folder);
  assert.deepEqual([status, stderr], [0, ""]);
  const [, plain] = / expands to (.*), with these files:\n/.exec(stdout)!;
  assert.equal(readFileSync(path.join(plain!, "stages/plan.md"), "utf8"), "Plan it.\n\nWrite the Plan in British English.\n");
  assert.doesNotMatch(stdout, /extends:|params:/);
  params("more_instructions");
  const wrong = hive(folder, "expand", folder);
  assert.deepEqual([wrong.status, wrong.stdout, wrong.stderr], [1, "", `${folder} can't be used:\n- factory.yaml blueprint: its params names more_instructions of plan, which stages/plan.md of base/default doesn't declare\n`]);
});

test("hive expand prints the folder whose worker has its own text between two paragraphs of the shared one, and the problem with the import at the commit before the slot", (t) => {
  const { folder, sha: before, commitFactory } = strictOf(t, reviewing("One.\n\nTwo."));
  strict(folder, commitFactory(reviewing(`One.\n\n${SLOT}\n\nTwo.`)));
  writeWorker(folder, "strict-reviewer", "extends: base/reviewer", "Be strict.");
  const { status, stdout, stderr } = hive(folder, "expand", folder);
  assert.deepEqual([status, stderr], [0, ""]);
  const [, plain] = / expands to (.*), with these files:\n/.exec(stdout)!;
  assert.equal(readFileSync(path.join(plain!, "workers/strict-reviewer/worker.md"), "utf8"), "---\nworkerRole: review\n---\nOne.\n\nBe strict.\n\nTwo.\n");
  withImports(folder, { "base.yaml": importing(before) });
  const wrong = hive(folder, "expand", folder);
  assert.deepEqual([wrong.status, wrong.stdout, wrong.stderr], [1, "", `${folder} can't be used:\n- workers/strict-reviewer: it has text of its own, and base/reviewer declares no additional_instructions for it to fill\n`]);
});

test("hive expand prints one plain factory for a chain, with the reviewer that the inner factory gives review to", (t) => {
  const { folder } = chainOf(t, (factory) => {
    writeWorker(factory, "strict-reviewer", "extends: base/reviewer", "Be strict.");
    staffing("review: strict-reviewer")(factory);
  }, "foreman, strict-reviewer", slotted("reviewer"));
  const { status, stdout, stderr } = hive(folder, "expand", folder);
  assert.deepEqual([status, stderr], [0, ""]);
  const [files, printed] = [stdout.slice(0, stdout.indexOf("\n\n")), stdout.slice(stdout.indexOf("\n\n") + 2)];
  assert.match(files, /^ {2}workers\/strict-reviewer\/worker\.md$/m);
  assert.doesNotMatch(files, /^ {2}imports/m);
  assert.equal(parse(printed).blueprint.stages.review.worker, "strict-reviewer");
  assert.doesNotMatch(printed, /\b(extends|staffing):/);
});

test("hive expand and hive imports print for a routine what they print for a factory, and the routine that hive reads has its own name, its import's x-pulls, the step without the gate that it takes out, and its own worker on that", (t) => {
  const { folder, sha, fetched } = sharedRoutine(t, (routine) => {
    slotted("finder")(routine);
    withKeys("x-pulls: 3")(routine);
    automation("nightly", `stage: find\ntriggers: [${DO}]`)(routine); // It doesn't come with the blueprint.
    swap(routine, "factory.yaml", "to: end", "gates: { ok: { prompt: OK?, outputs: A yes. } }\n      to: end");
  });
  writeWorker(folder, "my-finder", "extends: base/finder\ndescription: Finds less.\nworkerRole: custom", "Leave out the tests.");
  recast(folder, "finder", "custom");
  writeWorker(folder, "lead", "description: Leads.\nworkerRole: foreman", "You lead.");
  blueprint("base/dead-code", ", staffing: { find: my-finder }, workers: { finder: lead }, gateOverrides: { find: { ok: null } }")(folder);
  const { status, stdout, stderr } = hive(folder, "expand", folder);
  assert.deepEqual([status, stderr], [0, ""]);
  const plain = expanded(folder);
  assert.equal(path.dirname(plain), path.join(homedir(), ".hive/expanded"));
  const files = ["factory.yaml", "stages/find.md", ...["finder", "lead", "my-finder"].map((name) => `workers/${name}/worker.md`)];
  const printed = readFileSync(path.join(plain, "factory.yaml"), "utf8");
  assert.equal(stdout, `${folder} expands to ${plain}, with these files:\n${files.map((file) => `  ${file}\n`).join("")}\n${printed}`);
  assert.match(printed, /^x-pulls: 3\nblueprint:$/m, "above the blueprint, which can be long");
  const { find } = parse(readFileSync(path.join(ROUTINE, "factory.yaml"), "utf8")).blueprint.stages;
  assert.deepEqual(parse(printed).blueprint, { worker: "lead", start: { to: "find" }, stages: { find: { ...find, worker: "my-finder" } } });
  const imports = hive(folder, "imports", folder);
  assert.deepEqual([imports.status, imports.stdout, imports.stderr], [0, `${BASE}: acme/parts at ${sha}, its folder routines/dead-code, in ${fetched}/${sha}\n`, ""]);

  const { name, step, agent, pulls } = readOwnRoutine(folder);
  assert.deepEqual([name, pulls, step.gates, step.model, step.card, step.subagents], ["my-dead-code", 3, [], "opus", "Flow/research", true]);
  assert.deepEqual([agent.name, agent.description], ["my-finder", "Finds less."]);
  assert.ok(agent.prompt.startsWith("You find what a repo no longer uses") && agent.prompt.endsWith("\nLeave out the tests."), agent.prompt);
});

test("hive expand says that a factory extends nothing, also of one with x-pulls, which no card goes through, and prints the problems of one that it can't read, also when it isn't there", (t) => {
  const { folder, sha } = strictOf(t);
  const notForCards = copyOfFactory(t);
  withKeys("x-pulls: 3")(notForCards);
  for (const plain of [FACTORY, notForCards]) {
    const none = hive(folder, "expand", plain);
    assert.deepEqual([none.status, none.stdout, none.stderr], [0, `${plain} extends nothing, so hive reads it as it is.\n`, ""]);
  }
  withImports(folder, { "base.yaml": importing(sha, "default", "foreman, auditor") });
  const wrong = hive(folder, "expand", folder);
  assert.deepEqual([wrong.status, wrong.stdout, wrong.stderr], [1, "", `${folder} can't be used:\n- ${BASE}: it selects the worker auditor, and ${IN} has no workers/auditor/worker.md\n`]);
  const gone = hive(folder, "expand", "gone");
  assert.deepEqual([gone.status, gone.stdout, gone.stderr], [1, "", "gone can't be used:\n- factory.yaml: there isn't one in gone\n"]);
});
