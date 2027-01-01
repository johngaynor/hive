// Expands a factory that takes its blueprint, the steps inside one of its steps,
// workers, or the workerDefaults of settings blocks, from what it imports into a
// plain one, in a folder of its own in ~/.hive/expanded, which readFactory reads
// as it reads any. One with skills of its own is expanded too, also when it imports
// nothing, so that a card keeps those that it started with. Such a folder is named by
// the hash of its files, so it never changes, and a card that started with it stays
// with it. Beside the folders is a record for each factory that was expanded, by the
// hash of the factory's own files, of the folder that came of it. Since an import
// names its commit by its SHA, the same files always give the same folder, so what was
// expanded once needs neither the repo nor the fetched copy again. An import can be of
// a factory that imports and extends itself. That one is expanded first, in the same
// way, into a folder and with a record of its own. All of this goes for a routine too,
// which is written as a factory is. What only a routine may not have, readRoutine
// refuses in what it expands to, but for a skill, and what only a factory that cards go
// through may not have, readForCards does. An automation that breaks its schema or is
// on with another trigger than hive's own, a skill with something wrong in it, or any
// in a routine, a file such as a scorer or a runner that breaks its schema, or an
// override in place of an import's automation, runner, scorer or router, in the own
// folder of a factory or a routine is refused here, since readFactory reads imports
// too, where all of these are let be. Only two kinds of an import's skills are not:
// those of a worker that an import file selects, and the factory-wide ones that one
// selects, each by the name of its folder. These come into what the factory expands to,
// and are held to the same checks. There one of the factory's own of the same name
// takes the place of each that comes with a worker, while it must have no factory-wide
// one with the name of one that it selects.
// An override of a worker readWorkers refuses, in an import too. An automation that is
// on may only have hive's own trigger, which stands for a start by hand. In a routine
// it has to name the one step, and nothing in hive starts by reading it. In a factory
// that cards go through it has to name a stage, and hive do starts a card there with
// its text. Such a factory can also take automations from its imports, and those are
// put in what it expands to, where readForCards checks them. It goes by the names that
// the import files select, since any other file under automations/ there is a prompt.
// It can take scorers from its imports too, each by the name in its settings. Those are
// in what it expands to beside its own, where readFactory reads and checks them all
// alike.

import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { stringify } from "yaml";
import { hiveFolder, writeOwn } from "../files.ts";
import { inOneLine } from "../plain.ts";
import { FactoryError, LABEL, LEADS, OURS, ROUTINE_KEYS, SPEC, isAlias, nameOf, notYet, notYetAtTop, notYetOfScorers, notYetOfSuites, overridesInPlace, readFactory, readScorers, readSpec, readSuites, readWorkers, settingOf, splitTop, stagesIn, stepAt, wrongEffort } from "./factory.ts";
import type { Factory, Setting, Worker } from "./factory.ts";
import { MANIFEST, fetchImport, folderOf, importLinks, isBundled, isOnlySettings, leadTo, linkProblems, linkTo, linksIn, listed, loopsOf, readImports, unreadable, whereOf, withBundles } from "./imports.ts";
import type { Import } from "./imports.ts";
import { filledWith, readParameters, tagIn } from "./parameters.ts";
import type { Given, Piece } from "./parameters.ts";
import { isMissing, isThere, namesIn, readFile } from "./read.ts";
import type { Reader } from "./read.ts";
import { mapping, readYaml } from "./schema.ts";
import { settledProblems } from "./servers.ts";
import { filesOfSkills, foldersOfSkills, sameName, sharedSkills } from "./skills.ts";
import type { Skill } from "./skills.ts";

/** The folder in ~/.hive that the expanded factories are in. */
const EXPANDED = "expanded";

/** What the records go by. It has to change with what hive makes of the same files, or refuses in them, so that no record of an older hive is taken for this one's. */
const RECORDS = "42";

/** The folder of an expanded factory for the prompts that hive moves, as withSteps and withPromptsApart do, unless another of its prompts is in a folder of that name. */
const MOVED_PROMPTS = "extended";

/** The parameter of a shared worker that the own text of a worker that extends it fills. */
const OWN_TEXT = "additional_instructions";

/** The key of `staffing` that names the blueprint's own worker. Every other is a stage, and the schema lets no stage have this name. */
const FOREMAN = "foreman";

/** The `extends` of a step, and the keys beside it that change what that brings. */
const EXTENDS_KEYS = ["extends", "staffing", "workers", "gateOverrides", "params"];

/** The one trigger that an automation can have. The spec has none for a start by hand and leaves the names to the runtime, so it is hive's own, for hive do and for Start in Herdr's Routines tab. */
const OWN_TRIGGER = { provider: "hive", event: "do" };

/** An automation of a factory that cards go through, its own or one that it takes from an import. */
export interface Automation {
  /** The name of its folder, which hive do is given. */
  name: string;
  /** What to call it for a person, or empty when it doesn't say. */
  displayName: string;
  isOn: boolean;
  /** The step that a card of it starts at: the stage that it names, or where the start inside that leads a card with no labels. It is null only for one that is off and names no stage of the blueprint. */
  step: string | null;
  /** The Markdown below its settings, as it is written. */
  text: string;
}

/** The files of a factory, or of a folder that hive makes of one, by their paths from its folder. */
export type Files = Map<string, Buffer>;

/** Skills, by the folder that they are in in what a factory expands to, `skills` or `workers/<name>/skills`, each with every file of them by its path from there, such as tidy/SKILL.md. */
type Skills = Map<string, Files>;

/** The skills as they are in the own folder of a factory or an import, by the folder there that they are in, with every file of them as Skills has it. */
type ReadSkills = Map<string, { files: Files; skills: Skill[] }>;

/** What readFactory is told of the factory that it reads. */
interface Reading {
  ofRoutine: boolean;
  anyForeman: boolean;
  /** Only for an import, whose scorers and suites are let be. */
  ofImport?: boolean;
  /** Whether `mcpServers` and `secrets` aren't refused, also in what it imports. They are only for a routine, whose agent hive gives neither. */
  withServers: boolean;
}

/** A factory as its own files have it. */
interface Own {
  folder: string;
  spec: Record<string, unknown>;
  workers: Worker[];
  /** Each of its files that settles what it expands to, with the bytes that the rest here was made of. */
  files: Files;
  /** The skills in its own folder, as atWorkers has them. */
  skills: Skills;
}

/** What an import gives, once it is checked. */
interface Shared {
  /** The folder that the blueprint and its prompts are from: the one that the import was expanded into when its blueprint, or a step of it, extends another, or else the import's own, where the prompts still declare their parameters. */
  root: string;
  blueprint: Record<string, unknown>;
  /** Those of ROUTINE_KEYS that are at the top of the factory.yaml that the blueprint is from, flat or under OURS, as they are written there, with their values, which only readRoutine checks. */
  keys: Map<string, Setting>;
  workers: Map<string, Worker>;
  /** Each worker.md, as it was read for `workers`, from the import's own folder or the one that it was expanded into. */
  files: Files;
  /** The automation.md of each automation that the import selects, by its path. */
  automations: Files;
  /** Each scorer that the import selects, by its name: the folder in scorers/ that it is in there, and its scorer.md. */
  scorers: Map<string, { slug: string; bytes: Buffer }>;
  /** Every file of the factory-wide skills that the import selects, by its path from skills/, such as tidy/SKILL.md. */
  factoryWide: Files;
  /** The skills of each worker that the import selects, as the import would give them to that worker itself, with no files for one that has none. */
  skills: Skills;
  /** What each of the import's settings blocks that is extended comes to, by its name, and undefined for one that comes to none. */
  workerDefaults: Map<string, unknown>;
}

/** A blueprint with the files that its prompts are in, by their paths from its factory's folder. */
interface Prompted {
  blueprint: Record<string, unknown>;
  prompts: Files;
}

/** Each worker of a factory's own that extends a shared one, by its name: the worker.md that comes of the two, and the skills of the shared one, as Skills has those of one folder. */
type Merging = Map<string, { file: Buffer; skills: Files }>;

/** What a blueprint or a step that extends changes of the blueprint that it extends. */
interface Changes {
  /** How a problem with them starts, before its colon: `factory.yaml` and then `blueprint`, or the step's name. */
  where: string;
  /** The plain name of the worker that each stage gets, and for FOREMAN the one of the blueprint itself. */
  staffing: Map<string, string>;
  /** The plain name of the worker that takes the place of each. */
  workers: Map<string, string>;
  /** As they are written, as `params` are. */
  gateOverrides: unknown;
  params: unknown;
}

/** What an `extends`, or a name as `<alias>/<name>`, names: a part that an import selects, or why it names none. It is null when its import file has a problem, or `imports` can't be read, which is told already, or when the import's bundles aren't taken. */
type Extended = { from: Import; name: string } | { problem: string } | null;

/**
 * The folder to read the factory or routine in `folder` from: `folder` itself for one that
 * imports and extends nothing and has no skill, or else the one that it was expanded into,
 * once readFactory has read that with no problem. It fetches each import that isn't
 * fetched yet, or with `fetch` false, has that as a problem, and expands each that
 * imports or extends something itself first, in the same way. It throws a
 * FactoryError for `folder` that lists every problem. For one that imports and
 * extends nothing and has no skill, it does so only when something is wrong with its
 * automations, its files of ONLY_CHECKED or its `skills`, a scorer or a file of a suite
 * can't be read or breaks its schema, or overrideProblems finds something,
 * with what readFactory finds beside that, and otherwise leaves any problem to
 * readFactory, or to readRoutine for a routine. `ofRoutine` is as for readFactory,
 * for what is told beside those, and of what `folder` expands to, and has each skill
 * as a problem. What it imports
 * is read as a factory all the same, but for what is wrong with its foreman, and
 * with the secrets and the MCP servers that each worker comes to and what the steps
 * name of these, which only `folder` itself is told, and with `anyForeman`, as for
 * readFactory, not even that. With `ofRoutine`, what it imports is refused too for
 * having `mcpServers` or `secrets`, since hive gives neither to a routine's agent.
 * What stage an automation names isn't looked at, and neither is what is in one
 * that an import gives: for a routine, stageProblems tells the first, and for a
 * factory that cards go through, readForCards tells both.
 */
export function expanded(folder: string, { fetch = true, ofRoutine = false, anyForeman = false }: { fetch?: boolean; ofRoutine?: boolean; anyForeman?: boolean } = {}): string {
  return expandedAfter(folder, [], fetch, { ofRoutine, anyForeman, withServers: !ofRoutine }).plain;
}

/**
 * Reads the factory in `folder` for cards to go through, from `plain`, the
 * folder that `expanded` gives for it, with its automations by name. It throws a
 * FactoryError for `folder` as `expanded` and readFactory do, when one of
 * ROUTINE_KEYS is at the top of the factory.yaml, its own or from the import whose
 * blueprint it extends, and when something is wrong with an automation. When
 * `folder` is an expanded one already, it is that of a card under way, whose
 * sub-issue starts through it, so what is wrong with its foreman, its scorers or
 * its suites is left out, and it is given no automations. `imports` are its import
 * files as `plain` was made from them, since one can change while another is fetched.
 * With `fetch` false, an import that isn't fetched yet is a problem, as for `expanded`.
 */
export function readForCards(folder: string, { fetch = true }: { fetch?: boolean } = {}): { plain: string; factory: Factory; automations: Automation[]; imports: Import[] } {
  const { plain, imports } = expandedAfter(folder, [], fetch, { ofRoutine: false, anyForeman: false, withServers: true });
  const factory = readFactory(plain, { anyForeman: isExpanded(folder) });
  const spec = mapping(readSpec(plain).data) ?? {};
  const { automations, problems: ofAutomations } = isExpanded(folder) ? { automations: [], problems: [] } : readAutomations(folder, plain, spec.blueprint, imports);
  const problems = [...ROUTINE_KEYS.flatMap((key) => settingOf(spec, key)?.as ?? []).map((as) => `${SPEC}: it has ${as}, and only a routine has that key`), ...ofAutomations];
  if (problems.length > 0) throw new FactoryError(folder, problems);
  return { plain, factory, automations, imports };
}

/**
 * The automations of the factory in `folder`, by name, and what is wrong with
 * them: its own, and those that its import files, `imports`, select, which are in `plain`, the
 * folder that it was expanded into. Each that is on has to name a stage of
 * `blueprint`, that of `plain`, which is told only of one with nothing else wrong.
 * What is wrong with an import's has the import file before it.
 */
function readAutomations(folder: string, plain: string, blueprint: unknown, imports: Import[]): { automations: Automation[]; problems: string[] } {
  const automations: Automation[] = [];
  const read = (root: string, file: string): string[] => {
    const { data, problems, text } = readSettings(root, file, "automation.schema.json");
    if (data === undefined) return problems;
    const at = path.dirname(file);
    const settings = mapping(data) ?? {};
    const isOn = settings.enabled !== false;
    const { stage, displayName } = settings;
    const step = typeof stage === "string" ? stepAt(blueprint, stage) : null;
    const wrong = [...problems, ...(isOn ? triggerProblems(settings) : []).map((problem) => `${at}: ${problem}`)];
    if (wrong.length > 0) return wrong;
    if (isOn && stage === undefined) return [`${at}: it has no stage, and hive starts an automation of a factory only at a stage`];
    if (isOn && step === null) return [`${at}: its stage is ${JSON.stringify(stage)}, and the blueprint has no such stage`];
    automations.push({ name: path.basename(at), displayName: typeof displayName === "string" ? displayName : "", isOn, step, text });
    return [];
  };
  const problems = [
    ...problemsAt(folder, AUTOMATIONS, (file) => read(folder, file)),
    ...imports.flatMap((one) => one.automations.flatMap((name) => read(plain, automationFile(name)).map((problem) => `${one.file}: ${problem}`))),
  ];
  return { automations: automations.sort((one, other) => (one.name < other.name ? -1 : 1)), problems };
}

/** Does what `expanded` says for the factory in `folder`, which the imports of `chain` led to, from the outermost on. `reading` is what readFactory is told of it. Gives back the folder as `plain`, with the import files that it went by. */
function expandedAfter(folder: string, chain: Import[], fetch: boolean, reading: Reading): { plain: string; imports: Import[] } {
  // Each file is read once, and the record goes by what that gave. With a second read for the record, a file that is saved in between would have what the old one expanded to on record as the new one's.
  const files: Files = new Map();
  const reader = keeping(folder, files);
  const { data, problems: ofSpec } = readSpec(folder, reader);
  const { workers: found, problems: ofWorkers } = readWorkers(folder, reader);
  const workers = found ?? [];
  const spec = mapping(data) ?? {};
  const blueprint = mapping(spec.blueprint);
  const extendsBlueprint = blueprint !== null && Object.hasOwn(blueprint, "extends");
  const stepsThatExtend = stagesIn(blueprint).filter(({ stage }) => Object.hasOwn(stage, "extends"));
  const extendsSettings = Object.hasOwn(spec, "extends");
  const extendsWorker = ({ settings }: Worker) => Object.hasOwn(mapping(settings) ?? {}, "extends");
  const ofFiles = readImports(folder, reader, reading.ofRoutine);
  // The own automations of an import, its scorers, its files of ONLY_CHECKED and its skills are let be, and so is what it overrides in place but for a worker, since of these only an automation, a scorer or a factory-wide skill that is selected, and a skill of a worker that is, come from it. readForCards checks the first, readFactory the second, and readTheirs the skills, once the import is expanded. So what an import itself is expanded to has none of its own skills, and only those that its imports give it: the factory-wide ones that its import files select, and those of the workers that they select. An expanded factory has none of its own but its scorers, suites and skills, which are checked already, and what is in the place of the others there is a prompt, or an automation that is checked with the factory that selects it. Among its skills there can be a prompt too when an older hive expanded it, and pluginOf looks at what is wrong with that.
  const isOwn = chain.length === 0 && !isExpanded(folder);
  // With `reader`, so that they are in the expanded factory and count in its record. That goes for a routine too.
  const { scorers, problems: ofScorers } = isOwn ? readScorers(folder, reader) : { scorers: [], problems: [] };
  const { suites, problems: ofSuites } = isOwn ? readSuites(folder, reader) : { suites: [], problems: [] };
  const { skills, problems: ofSkills } = isOwn ? readOwnSkills(folder, ofWorkers, { ofRoutine: reading.ofRoutine, reader }) : { skills: new Map(), problems: [] };
  /** Its own skills as atWorkers has them, with those of the workers that `imports` select. */
  const skillsFor = (imports: Import[]) => atWorkers(skills, [...workers.map(({ name }) => name), ...imports.flatMap((one) => one.workers)]);
  const unused = isOwn ? unusedProblems(folder, [...ofScorers, ...ofSuites], ofSkills) : [];
  // Before what is on record is taken, since that doesn't go by the factory's own automations.
  const twice = ownAndGiven(folder, ofFiles.imports);
  // Also of an import, though its skills are let be otherwise, since what it expands to has room for only one of a name.
  const ownSkills = ofFiles.imports.some((one) => one.skills.length > 0 || isBundled(one)) ? foldersOfSkills(folder, !isOwn) : [];
  if (ofFiles.imports.length === 0 && ofFiles.problems.length === 0 && !extendsSettings && !extendsBlueprint && stepsThatExtend.length === 0 && !workers.some(extendsWorker)) {
    const wrong = [...unused, ...skillsFor([]).problems];
    if (wrong.length > 0) throw new FactoryError(folder, [...new Set([...problemsOf(folder, reading), ...wrong])]); // Both can tell what is wrong with a scorer.md or a suite's files.
    if (skills.size === 0) return { plain: folder, imports: [] };
  }

  const prompts = readPrompts(folder, extendsBlueprint ? {} : (blueprint ?? {}), { reader });
  const loops = loopsOf(ofFiles.imports, chain);
  // Before the bundles of an import are taken, since that needs what is fetched, and what is on record needs none of it. Only files with nothing wrong are ever put on record, so what is checked below can't be wrong for them either.
  const record = recordOf(files, reading, skills.size > 0, ownSkills);
  const known = [ofSpec, ofWorkers, prompts.problems, ofFiles.problems, unused, twice, loops].some((each) => each.length > 0) ? null : folderIn(record);
  // What a routine imports is read as a factory, and has the same record as a routine of the same files. Only the former can have a factory-wide skill, here one that a bundle brings. The routine can have those of a worker that an import file selects, which are in workers/ there. When it can't be told whether there is a skills, since the folder is closed, it is expanded again, which says so.
  if (known !== null && !(reading.ofRoutine && isThere(path.join(known, "skills")))) return { plain: checked(known, folder, reading, ofFiles.imports), imports: ofFiles.imports };

  const read = loops.length > 0 ? ofFiles : withBundles(ofFiles, fetch, reading.ofRoutine); // Nothing more is fetched for a chain that has no end.
  const settings = extendsSettings ? followSettings(spec.extends, read) : [];
  const taken = extendsBlueprint ? follow(blueprint.extends, "blueprint", read) : null;
  const changesOf = (written: Record<string, unknown>, name: string, at: string) => readChanges(written, { where: `${SPEC} ${name}`, at: `${SPEC} ${at}` }, ofSpec, found, read);
  const changing = extendsBlueprint ? changesOf(blueprint, "blueprint", "blueprint") : null;
  const steps = stepsThatExtend.map(({ name, at, stage }) => ({ name, at, extended: follow(stage.extends, "blueprint", read), ...changesOf(stage, name, `blueprint.${at}`) }));
  const extending = new Map(workers.filter(extendsWorker).map((worker) => [worker.name, follow((worker.settings as { extends?: unknown }).extends, "worker", read)]));
  const ofTwoPlaces = takenTwice(read.imports, workers, extending);
  const placed = skillsFor(read.imports);
  const problems = [
    ...steps.reduce((left, { at, extended }) => without(left, `${SPEC} blueprint.${at}.extends`, extended), without(settings.reduce((left, extended) => without(left, `${SPEC} extends`, extended), ofSpec), `${SPEC} blueprint.extends`, taken)),
    ...[...extending].reduce((left, [name, extended]) => without(left, `workers/${name}/worker.md extends`, extended), ofWorkers),
    ...notYet(data, workers, { follows: true, withServers: reading.withServers }),
    ...(isOwn && !reading.ofRoutine && !reading.anyForeman ? [...notYetOfScorers(data, scorers), ...notYetOfSuites(suites)] : []),
    ...prompts.problems,
    ...settings.flatMap((extended) => (extended !== null && "problem" in extended ? [`${SPEC}: ${extended.problem}`] : [])),
    ...(taken !== null && "problem" in taken ? [`${SPEC} blueprint: ${taken.problem}`] : []),
    ...steps.flatMap(({ name, extended }) => (extended !== null && "problem" in extended ? [`${SPEC} ${name}: ${extended.problem}`] : [])),
    ...(changing?.problems ?? []),
    ...steps.flatMap((step) => step.problems),
    ...[...extending].flatMap(([name, extended]) => (extended !== null && "problem" in extended ? [`workers/${name}: ${extended.problem}`] : [])),
    ...read.problems,
    ...loops,
    ...ofTwoPlaces,
    ...selectedTwice(read.imports, "automations").problems,
    ...selectedTwice(read.imports, "scorers").problems,
    ...selectedTwice(read.imports, "skills").problems,
    ...twice,
    ...ownScorersGiven(scorers, read.imports),
    ...ownSkillsGiven(ownSkills, read.imports),
    ...unused,
    ...placed.problems,
  ];
  if (loops.length > 0) throw new FactoryError(folder, problems); // Before anything more is fetched for a chain that has no end.

  const own: Own = { folder, spec, workers, files, skills: placed.skills };
  const shared = new Map<Import, Shared>();
  for (const one of read.imports) {
    const blocks = settings.flatMap((extended) => (extended !== null && "from" in extended && extended.from === one ? [extended.name] : []));
    const found = readShared(one, blocks, chain, fetch, reading.withServers);
    if ("problems" in found) problems.push(...found.problems);
    else shared.set(one, found);
  }
  /** The import that `extended` is a part of, with the name of that part, or undefined when what is wrong with either is told already. */
  const sharedBy = (extended: Extended): { theirs: Shared; name: string } | undefined => {
    if (extended === null || "problem" in extended) return undefined;
    const theirs = shared.get(extended.from);
    return theirs === undefined ? undefined : { theirs, name: `${extended.from.alias}/${extended.name}` };
  };
  const whole = sharedBy(taken);
  let changed: Prompted | null = null;
  if (whole !== undefined && changing !== null) {
    const made = withChanges(whole.theirs, whole.name, changing.changes);
    problems.push(...made.problems);
    changed = made;
  }
  if (!extendsBlueprint && blueprint !== null) {
    const brought = steps.map(({ extended, changes }) => {
      const its = sharedBy(extended);
      return its === undefined ? undefined : { root: its.theirs.root, ...withChanges(its.theirs, its.name, changes, { apart: true }) };
    });
    problems.push(...brought.flatMap((its) => its?.problems ?? []));
    changed = withSteps(folder, withParams(folder, { blueprint, prompts: prompts.files }), brought);
  }
  if (changed !== null) changed = withPromptsApart(folder, changed);
  const promptFiles = [...(changed?.prompts.keys() ?? [])].map(folded);
  for (const one of read.imports) {
    for (const file of one.automations.map(automationFile)) {
      // One of the two would take the other's place. A prompt can also be where the automation needs a folder.
      if (promptFiles.some((prompt) => `${folded(file)}/`.startsWith(`${prompt}/`))) problems.push(`${one.file}: it selects the automation ${path.basename(path.dirname(file))}, and a step has its prompt where the expanded factory keeps that`);
    }
  }
  const merging: Merging = new Map();
  /** The settings of each worker of the plain factory, first its own and then those that its imports bring. */
  const settingsOf = new Map(workers.map(({ name, settings }) => [name, settings]));
  for (const worker of workers) {
    const extended = extending.get(worker.name);
    if (extended == null || "problem" in extended) continue;
    const theirs = shared.get(extended.from);
    const its = theirs?.workers.get(extended.name);
    if (theirs === undefined || its === undefined) continue; // What is wrong with the import is told already.
    const filled = withOwn(its, worker, `${extended.from.alias}/${extended.name}`);
    problems.push(...filled.problems);
    const made = combined(its, worker);
    settingsOf.set(worker.name, made);
    merging.set(worker.name, { file: merged(made, filled.prompt), skills: theirs.skills.get(skillsAt(extended.name))! });
  }
  const fromSettings = settings.map((extended) => (extended === null || "problem" in extended ? undefined : shared.get(extended.from)?.workerDefaults.get(extended.name)));
  const workerDefaults = Object.hasOwn(spec, "workerDefaults") ? spec.workerDefaults : fromSettings.findLast((given) => given != null); // The spec doesn't say how several blocks combine, so that a later one's take the place of an earlier one's is hive's own reading.
  // readFactory finds this in the plain factory, but with a problem above, such as a prompt that can't be read, there is none. So it is told here too, where nothing keeps what each worker comes to from being known.
  const isKnown = [ofSpec, ofWorkers, read.problems, ofTwoPlaces].every((each) => each.length === 0) && [...settings, ...extending.values()].every((extended) => extended !== null && "from" in extended) && read.imports.every((one) => shared.has(one));
  if (isKnown && !reading.anyForeman) {
    for (const [one, theirs] of shared) for (const name of one.workers) if (!settingsOf.has(name)) settingsOf.set(name, theirs.workers.get(name)?.settings);
    problems.push(...[...settingsOf].flatMap(([name, worker]) => settledProblems(`workers/${name}`, { top: spec, defaults: workerDefaults, worker })));
  }
  if (problems.length > 0) throw new FactoryError(folder, problems);

  // With no problem, each `extends` names what an import selects, each import is read, and `staffing`, `workers` and `params` name only what is there.
  if (workerDefaults === undefined) throw new FactoryError(folder, [`${SPEC}: neither it nor the settings that it extends has workerDefaults`]);
  const plain = result(own, workerDefaults, changed, whole?.theirs.keys ?? new Map(), merging, shared);
  addScorers(plain, shared);
  const inTheWay = promptsInTheWay(folder, changed?.blueprint ?? {}, plain);
  if (inTheWay.length > 0) throw new FactoryError(folder, inTheWay);
  try {
    return { plain: keep(plain, folder, record, reading, read.imports), imports: ofFiles.imports };
  } catch (error) {
    if (!isOfFiles(error)) throw error;
    throw new FactoryError(folder, [`hive can't keep the expanded factory in ~/.hive/${EXPANDED}: ${error.message}`]);
  }
}

/**
 * What is wrong with the automations of the factory or routine in `folder`: what
 * breaks the spec's schema in the settings of each, on or off, and then, for one
 * that is on, what `wrongWith` gives for its settings, after the automation's name.
 * The spec has one on unless its `enabled` is false. One that can't be read, or
 * whose settings aren't YAML, has only that problem.
 */
function checkAutomations(folder: string, wrongWith: (settings: Record<string, unknown>) => string[]): string[] {
  return problemsAt(folder, AUTOMATIONS, (file) => {
    const { data, problems } = readSettings(folder, file, "automation.schema.json");
    const settings = mapping(data) ?? {};
    if (data === undefined || settings.enabled === false) return problems;
    return [...problems, ...wrongWith(settings).map((problem) => `${path.dirname(file)}: ${problem}`)];
  });
}

/** Where the automations of a factory or a routine are, as problemsAt has it. */
const AUTOMATIONS = "automations/*/automation.md";

/** The file of the automation called `name`, by its path from the factory's folder. */
const automationFile = (name: string) => AUTOMATIONS.replace("*", () => name);

/** What is wrong with the triggers of an automation that is on, by its settings: each but hive's own is, since hive starts no work by itself, and so is having none. */
function triggerProblems({ triggers }: Record<string, unknown>): string[] {
  // Each value is told as JSON, so that a number, or a text with a space at its end, isn't told as the text that it looks like.
  const named = (key: string, value: unknown) => (value == null ? `no ${key}` : `${key} ${JSON.stringify(value)}`);
  const refused = (what: string) => `${what}, and hive starts an automation only by hand, with ${named("provider", OWN_TRIGGER.provider)} and ${named("event", OWN_TRIGGER.event)}`;
  if (triggers == null || (Array.isArray(triggers) && triggers.length === 0)) return [refused("it has no trigger")];
  if (!Array.isArray(triggers)) return [refused("its triggers aren't a list")];
  return triggers
    .map((trigger) => mapping(trigger) ?? {})
    .filter(({ provider, event }) => provider !== OWN_TRIGGER.provider || event !== OWN_TRIGGER.event)
    .map(({ provider, event }) => refused(`it has a trigger with ${named("provider", provider)} and ${named("event", event)}`));
}

/** A problem for each automation in the own folder of the factory in `folder` with the name of one that `imports`, those of the factory, select. */
function ownAndGiven(folder: string, imports: Import[]): string[] {
  const own = imports.some(({ automations }) => automations.length > 0) ? namesIn(path.join(folder, "automations")) : [];
  if ("why" in own) return []; // It is told already of the factory that cards go through, and what an import has there is let be.
  return own.filter((name) => isThere(path.join(folder, automationFile(name)))).flatMap((name) => {
    const from = imports.find(({ automations }) => automations.some((other) => folded(other) === folded(name)));
    return from === undefined ? [] : [`automations/${name}: the import ${from.alias} gives an automation of that name too`];
  });
}

/** A problem for each of `scorers`, the own ones of a factory, with the name of one that `imports`, those of the factory, select. */
function ownScorersGiven(scorers: { slug: string; settings: unknown }[], imports: Import[]): string[] {
  return scorers.flatMap(({ slug, settings }) => {
    const name = mapping(settings)?.name;
    const from = imports.find((one) => one.scorers.some((other) => other === name));
    return from === undefined ? [] : [`scorers/${slug}: ${from.file} selects a scorer of its name, ${name}, too`];
  });
}

/** A problem for each of `folders`, those of the own factory-wide skills of a factory, with the name of one that `imports`, those of the factory, select. */
function ownSkillsGiven(folders: string[], imports: Import[]): string[] {
  return folders.flatMap((at) => {
    const from = imports.find(({ skills }) => skills.includes(path.basename(at)));
    return from === undefined ? [] : [`${at}: ${from.file} selects a skill of that name too`];
  });
}

/** What is wrong with the stages that the automations of the routine in `folder` name, whose one step is `step`: each that is on has to name that one. `folder` is the routine's own, since an expanded one has no automations. */
export function stageProblems(folder: string, step: string): string[] {
  return checkAutomations(folder, ({ stage }) => (stage === step ? [] : [`${stage == null ? "it has no stage" : `its stage is ${JSON.stringify(stage)}`}, and it must be ${JSON.stringify(step)}, the routine's one step`]));
}

/** Where the files are that hive carries nothing out of and only checks, as problemsAt has it, and the spec's schema for each. The spec has routers/ too, and no schema for it. Those of a suite are read by readSuites too, with the same words for these problems, and are here for a folder in benchmarks/ that has tasks and no suite.yaml. */
const ONLY_CHECKED: [at: string, schema: string][] = [
  ["runners/*.yaml", "runner.schema.json"],
  ["webhooks/*.yaml", "webhook.schema.json"],
  ["settings/*.yaml", "settings.schema.json"],
  ["benchmarks/*/suite.yaml", "benchmark-suite.schema.json"],
  ["benchmarks/*/tasks/*.yaml", "benchmark-task.schema.json"],
  [MANIFEST, "component-exports.schema.json"],
];

/** What breaks the spec's schemas in the files of ONLY_CHECKED that the factory or routine in `folder` has. Each file is checked by itself. */
function checkedProblems(folder: string): string[] {
  return ONLY_CHECKED.flatMap(([at, schema]) => problemsAt(folder, at, (file) => readSettings(folder, file, schema).problems));
}

/**
 * What `check` finds in each file at `at` of the factory in `folder`, and a problem
 * for each folder on the way that is there and can't be listed. In `at`, `*` is any
 * name, and `*.yaml` any that ends in .yaml or .yml. `check` is given the file's path
 * from `folder`, also of one that may not be there, as in a folder with another file.
 * It leaves an `@<alias>` of OVERRIDDEN to overrideProblems, whose own `at` ends in
 * `*`, unless that is a file, such as a runner's called `@big.yaml`.
 */
function problemsAt(folder: string, at: string, check: (file: string) => string[]): string[] {
  const from = (above: string[], [part, ...rest]: string[]): string[] => {
    if (part === undefined) return check(above.join("/"));
    if (!part.startsWith("*")) return from([...above, part], rest);
    const all = path.join(folder, ...above);
    let names: string[];
    try {
      names = readdirSync(all).sort();
    } catch (error) {
      return isMissing(all, error) ? [] : [`${above.join("/")}: it can't be read: ${(error as Error).message}`];
    }
    const isLeft = (name: string) => !at.endsWith("/*") && isAlias(name) && Object.hasOwn(OVERRIDDEN, above.join("/")) && !isFile(path.join(all, name));
    return names.filter((name) => (part === "*" || /.\.ya?ml$/s.test(name)) && !isLeft(name)).flatMap((name) => from([...above, name], rest));
  };
  return from([], at.split("/"));
}

/**
 * The settings in `file` of the factory in `folder`, which are at its top when it is
 * a .md, and what is wrong with them by `schema`, with the `text` below them, which
 * only a .md has. `data` is undefined when there is no such file, or it can't be read
 * or isn't YAML. It reads with no Reader that keeps the file, or it would go into the
 * expanded factory.
 */
function readSettings(folder: string, file: string, schema: string): { data: unknown; problems: string[]; text: string } {
  const bytes = readFile(path.join(folder, file));
  if (bytes === null) return { data: undefined, problems: [], text: "" };
  if ("why" in bytes) return { data: undefined, problems: [`${file}: it can't be read: ${bytes.why}`], text: "" };
  const whole = bytes.toString();
  const { top, prompt } = file.endsWith(".md") ? (splitTop(whole) ?? { top: "", prompt: "" }) : { top: whole, prompt: "" };
  return { ...readYaml(top, file, schema), text: prompt }; // With no settings, the schema says what is missing.
}

/** The folders that OFS has for overrides of an import's parts beside workers/, which readWorkers checks, with what each holds. */
const OVERRIDDEN: Record<string, string> = { automations: "automation", runners: "runner", scorers: "scorer", routers: "router" };

/** A problem for each thing in a folder called `@<alias>` in one of OVERRIDDEN of the factory or routine in `folder`, and for each of these folders that can't be read. */
function overrideProblems(folder: string): string[] {
  return Object.entries(OVERRIDDEN).flatMap(([all, kind]) =>
    problemsAt(folder, `${all}/*`, (at) => {
      if (!isAlias(path.basename(at))) return [];
      const parts = namesIn(path.join(folder, at));
      return "why" in parts ? [`${at}: it can't be read: ${parts.why}`] : parts.map((name) => overridesInPlace(`${at}/${name}`, kind));
    }),
  );
}

/** What is wrong with what an import may have wrong, and the factory or routine in `folder` may not in its own folder, each once, since a folder that can't be read may be looked into more than once, as benchmarks/ is for its two kinds. `ofGraders` is what readScorers and readSuites find wrong, and `ofSkills` what readOwnSkills does, which are told with these also for a routine. */
function unusedProblems(folder: string, ofGraders: string[], ofSkills: string[]): string[] {
  return [...new Set([...checkAutomations(folder, triggerProblems), ...ofGraders, ...checkedProblems(folder), ...overrideProblems(folder), ...ofSkills])];
}

/** Whether `folder` is one that hive expanded a factory into, as a card is saved with and its sub-issues start with. */
export function isExpanded(folder: string): boolean {
  return path.dirname(path.resolve(folder)) === path.join(homedir(), ".hive", EXPANDED);
}

/** What readFactory finds wrong with the factory in `folder`, or with the routine in it, when it is told `reading`. */
function problemsOf(folder: string, reading: Reading): string[] {
  try {
    readFactory(folder, reading);
    return [];
  } catch (error) {
    if (error instanceof FactoryError) return error.problems;
    throw error;
  }
}

/** The folder of the skills of the worker called `name`, by its path from the factory's. */
const skillsAt = (name: string) => `workers/${name}/skills`;

/**
 * The skills in the own folder of the factory in `folder`, by the folders in it that
 * have any, and what is wrong with them, as filesOfSkills gives both for each level,
 * but for a `skills` that can't be read of a worker whose worker.md can't be read
 * either. With `ofRoutine`, each skill is a problem: in the spec it reaches a worker
 * just by being there, and hive gives the agent of a routine none. `ofWorkers` is what
 * readWorkers finds wrong. A workers/@<alias> has no skills, since a `skills` there is
 * in the place of an override of a worker of that name, which readWorkers tells. One of
 * a worker that isn't there is read too, since an import can bring that worker.
 */
function readOwnSkills(folder: string, ofWorkers: string[], how: { ofRoutine: boolean; reader: Reader }): { skills: ReadSkills; problems: string[] } {
  let workers: string[] = [];
  try {
    workers = readdirSync(path.join(folder, "workers")).filter((name) => !isAlias(name)).sort();
  } catch {
    // There are none, or readWorkers tells why they can't be read.
  }
  const skills: ReadSkills = new Map();
  /** Reads those in the folder `at`, and gives what is wrong with them. */
  const read = (at: string): string[] => {
    const { files, skills: its, problems } = filesOfSkills(folder, at, how);
    if (files.size > 0) skills.set(at, { files, skills: its });
    return problems;
  };
  const problems = read("skills");
  for (const name of workers) {
    const isTold = ofWorkers.some((problem) => problem.startsWith(`workers/${name}/worker.md: it can't be read:`)); // Most likely for the same reason, such as a closed folder.
    problems.push(...read(skillsAt(name)).filter((problem) => !isTold || !problem.startsWith(`${skillsAt(name)}: it can't be read:`)));
  }
  return { skills, problems };
}

/**
 * The skills of `read`, each folder's where the worker that it is for has its own, and a
 * problem for each skill with the name of one before it that is for the same worker, as
 * readSkills has for two in one folder. `workers` are the names of the workers that the
 * factory has or takes. A worker's folder can be there with no worker.md, beside the
 * worker's own on a disk that tells capitals apart. Then it is for the worker whose name
 * is the same by `folded`. The folder of a worker that isn't there stays where it is.
 */
function atWorkers(read: ReadSkills, workers: string[]): { skills: Skills; problems: string[] } {
  const known = workers.map(skillsAt).sort(); // A disk can list them in any order.
  const skills: Skills = new Map();
  /** The first skill that goes to each place. */
  const first = new Map<string, Skill>();
  const problems: string[] = [];
  for (const [from, { files, skills: its }] of read) {
    const to = known.includes(from) ? from : (known.find((other) => folded(other) === folded(from)) ?? from);
    for (const skill of its) {
      const place = `${to}/${skill.name}`;
      const before = first.get(place);
      if (before === undefined) first.set(place, skill);
      else problems.push(sameName(before, skill));
    }
    skills.set(to, new Map([...(skills.get(to) ?? []), ...files]));
  }
  return { skills, problems };
}

/**
 * `given`, the skills that some workers have from an import, with `own`, those of the
 * factory that takes these workers, over them: one of `own` takes the place of the given
 * one of its name for that worker, with every file of it. `given` stays as it is.
 */
function withOwnSkills(given: Skills, own: Skills): Skills {
  const skills: Skills = new Map(given);
  const nameIn = (file: string) => file.split("/")[0]!;
  for (const [at, files] of own) {
    const names = new Set([...files.keys()].map(nameIn));
    skills.set(at, new Map([...[...(skills.get(at) ?? [])].filter(([file]) => !names.has(nameIn(file))), ...files]));
  }
  return skills;
}

/** Reads as readFile does, and keeps the bytes of each file in `files`, by its path from `folder`, so that none is read again. */
function keeping(folder: string, files: Files): Reader {
  return (file) => {
    const name = path.relative(folder, file);
    const bytes = files.get(name) ?? readFile(file);
    if (bytes !== null && !("why" in bytes)) files.set(name, bytes);
    return bytes;
  };
}

/** The paths of the files in `folder`, that of an expanded factory or one in it, in order. */
export function filesIn(folder: string): string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name)))
    .sort();
}

type Part = { from: Import; name: string };

/** What `written`, the `extends` at the top of factory.yaml, names among the factory's imports, in its order. It is one settings block, or a list of them. */
function followSettings(written: unknown, read: ReturnType<typeof readImports>): Extended[] {
  const all = Array.isArray(written) && written.length > 0 ? [...new Set(written)] : [written]; // The schema refuses one that is listed twice, and what is wrong with that one is told once.
  return all.map((one) => follow(one, "settings", read));
}

/** What `written`, the `extends` of a blueprint, a step or a worker, or a settings block that the factory extends, names among the factory's imports. */
function follow(written: unknown, kind: Kind, read: ReturnType<typeof readImports>): Extended {
  if (typeof written === "string" && /^(warp|team)\//.test(written)) return { problem: `it extends ${written}, and hive has none of the spec's own parts` };
  const named = typeof written === "string" ? inImport(written, kind, read) : undefined;
  if (named === undefined) return { problem: `it extends ${JSON.stringify(written)}, which must be as in <import>/<${kind}>` };
  return named !== null && "problem" in named ? { problem: `it extends ${written}, and ${named.problem}` } : named;
}

/** The list of an Import that has the names of each kind of part, by what problems call one. */
const SELECTED = { blueprint: "blueprints", worker: "workers", settings: "settings" } as const;

type Kind = keyof typeof SELECTED;

/** The part that `written` names as `<alias>/<name>`, or the end of a problem that says why there is none. It is null when the import file has a problem, or `imports` can't be read, which is told already, or when the import's bundles aren't taken, as in a chain that has no end, and undefined when `written` isn't in that form. */
function inImport(written: string, kind: Kind, { imports, problems }: ReturnType<typeof readImports>): Extended | undefined {
  const [, alias, name] = /^([^/]+)\/([^/]+)$/.exec(written) ?? [];
  if (alias === undefined || name === undefined) return undefined;
  const from = imports.find((one) => one.alias === alias);
  if (from === undefined) {
    const isTold = ["imports: ", `imports/${alias}.yaml: `, `imports/${alias}.yml: `].some((file) => problems.some((problem) => problem.startsWith(file)));
    return isTold ? null : { problem: `there is no imports/${alias}.yaml` };
  }
  if (!from[SELECTED[kind]].includes(name)) return isBundled(from) ? null : { problem: `${from.file} doesn't select the ${kind} ${name}` };
  return { from, name };
}

/**
 * What `written`, a blueprint or a step that extends, changes of what it extends,
 * and what is wrong with that before the import is read. `where` is as in Changes,
 * `at` is where it is in factory.yaml as a problem of the schema starts with that,
 * such as `factory.yaml blueprint.stages.ship`, and the rest is as readReplacing
 * has it.
 */
function readChanges(written: Record<string, unknown>, { where, at }: { where: string; at: string }, ofSpec: string[], workers: Worker[] | null, read: ReturnType<typeof readImports>): { changes: Changes; problems: string[] } {
  const staffing = readStaffing(written.staffing, where, workers, read);
  const replacing = readReplacing(written.workers, { where, at }, ofSpec, workers, read);
  const { gateOverrides, params } = written;
  return { changes: { where, staffing: staffing.given, workers: replacing.given, gateOverrides, params }, problems: [...staffing.problems, ...replacing.problems] };
}

/**
 * What `written`, the `staffing` of a blueprint or a step that extends, says.
 * `where` is as in Changes. `workers` are the factory's own, or null when
 * `workers/` can't be read.
 *
 * - `foreman`, for the blueprint's own worker, is read as a stage is.
 * - A stage whose worker is blank or no text is passed over, since the schema's
 *   problem says that.
 * - Each stage that is left is in `given`, with the plain name of its worker, also
 *   when no such worker is found, so that `workers` can name that one with no
 *   second problem. One that isn't found gets a problem, unless workerNamed gives
 *   null for it.
 * - Stage names aren't checked here, so one that the shared blueprint doesn't
 *   have, or that the schema refuses, is in `given` too.
 */
function readStaffing(written: unknown, where: string, workers: Worker[] | null, read: ReturnType<typeof readImports>): { given: Map<string, string>; problems: string[] } {
  const given = new Map<string, string>();
  const problems: string[] = [];
  for (const [stage, worker] of Object.entries(mapping(written) ?? {})) {
    if (typeof worker !== "string" || worker.trim() === "") continue;
    const named = workerNamed(worker, workers, read);
    given.set(stage, plainName(worker));
    if (named !== null && "problem" in named) problems.push(`${where}: its staffing gives ${stage} to ${worker}, and ${named.problem}`);
  }
  return { given, problems };
}

/**
 * What `written`, the `workers` of a blueprint or a step that extends, says: in
 * `given`, the plain name of the worker that takes the place of each that it
 * names. `where` and `at` are as in readChanges, `ofSpec` is what the schema finds
 * wrong with factory.yaml, and `workers` are as readStaffing has them.
 *
 * - One of the spec's own always gets a problem, and isn't in `given`.
 * - Any other whose new worker the schema refuses is passed over, since that is
 *   told already.
 * - A new worker that isn't found gets a problem, unless workerNamed gives null
 *   for it, and is in `given` all the same.
 * - Whether the shared blueprint has the worker that is replaced, withReplaced
 *   checks.
 */
function readReplacing(written: unknown, { where, at }: { where: string; at: string }, ofSpec: string[], workers: Worker[] | null, read: ReturnType<typeof readImports>): { given: Map<string, string>; problems: string[] } {
  const given = new Map<string, string>();
  const problems: string[] = [];
  for (const [name, other] of Object.entries(mapping(written) ?? {})) {
    if (name.startsWith("warp/")) {
      problems.push(`${where}: its workers names ${name}, and hive has none of the spec's own parts`);
      continue;
    }
    if (typeof other !== "string" || ofSpec.some((problem) => problem.startsWith(`${at}.workers.${name}:`))) continue;
    const named = workerNamed(other, workers, read);
    given.set(name, plainName(other));
    if (named !== null && "problem" in named) problems.push(`${where}: its workers puts ${other} in the place of ${name}, and ${named.problem}`);
  }
  return { given, problems };
}

/** The name of a worker that is written as `<alias>/<name>` or by that name, without the alias. */
function plainName(written: string): string {
  return written.slice(written.lastIndexOf("/") + 1);
}

/** The plain name of the worker that `written` names, as `<alias>/<name>` or by that name, or the end of a problem that says why there is none. It is null when none is found and that may be for a problem that is told already: for `<alias>/<name>`, one of that import file or an `imports` that can't be read, and for a plain name, one of any import file, or an `imports` or a `workers/` that can't be read. */
function workerNamed(written: string, workers: Worker[] | null, read: ReturnType<typeof readImports>): { name: string } | { problem: string } | null {
  const named = inImport(written, "worker", read);
  if (named !== undefined) return named;
  if (workers?.some(({ name }) => name === written) || read.imports.some((one) => one.workers.includes(written))) return { name: written };
  return workers === null || read.problems.length > 0 || read.imports.some(isBundled) ? null : { problem: `there is no worker ${written}` };
}

/** The schema's `problems` less those at `where`, an `extends`, when `extended` says in one line what is wrong with that. */
function without(problems: string[], where: string, extended: Extended): string[] {
  if (extended === null || !("problem" in extended)) return problems;
  return problems.filter((problem) => !problem.startsWith(`${where}:`) && !problem.startsWith(`${where}.`));
}

/**
 * `name`, of a file or folder, in a form that is the same for names that differ
 * only in their capitals or in how an accent is written, which a Mac's file
 * system takes for one. JavaScript has no Unicode case folding, which that goes
 * by, so this comes close to it: the long s is an s, and ß in either case is ss,
 * but the dotless i is no i, though the two have the same capital. hive goes by
 * it everywhere, so that a factory is the same on any computer.
 */
function folded(name: string): string {
  const parts = name.normalize("NFD").split("\u{131}"); // The dotless i.
  return parts.map((part) => part.toLowerCase().toUpperCase().toLowerCase()).join("\u{131}").normalize("NFD"); // Lowercase first, since the capital ß is its own capital, and ß has SS.
}

/** The first import that selects each part of `kind`, by the part's folded name, or for a scorer, whose name is that of no file, and a skill, whose name can have no capitals, by the name as it is, and a problem for each that is selected once more. */
function selectedTwice(imports: Import[], kind: "workers" | "automations" | "scorers" | "skills"): { from: Map<string, Part>; problems: string[] } {
  const problems: string[] = [];
  const from = new Map<string, Part>();
  for (const one of imports) {
    for (const name of one[kind]) {
      const key = kind === "scorers" || kind === "skills" ? name : folded(name);
      const first = from.get(key);
      if (first === undefined) from.set(key, { from: one, name });
      else if (first.from === one) problems.push(`${one.file}: it selects the ${kind} ${first.name} and ${name}, which are one on a Mac`);
      else problems.push(`${one.file}: it selects the ${kind.slice(0, -1)} ${name}, which ${first.from.file} selects too`);
    }
  }
  return { from, problems };
}

/** What is wrong with a worker that comes from two places: from two imports, or from an import and the factory itself, whose worker of that name doesn't extend it. */
function takenTwice(imports: Import[], workers: Worker[], extending: Map<string, Extended>): string[] {
  const { from, problems } = selectedTwice(imports, "workers");
  for (const { name, settings } of workers) {
    const selects = from.get(folded(name))?.from;
    if (selects === undefined || mapping(settings) === null) continue; // With no settings to read, whether it extends that one can't be told, and why is told already.
    const extended = extending.get(name);
    if (extended === null || (extended !== undefined && "problem" in extended)) continue; // What is wrong with its extends is told already.
    if (extended?.from !== selects || extended.name !== name) problems.push(`workers/${name}: ${selects.file} selects a worker of that name too`);
  }
  return problems;
}

/**
 * Fetches the import, unless `fetch` is false, and reads the settings blocks that
 * it selects, as readBlocks does with `blocks`, and the factory in its folder, as
 * readTheirs does, or gives all that is wrong with these. An import that selects
 * only settings, as isOnlySettings has it, needs no factory there, and one that is
 * there isn't read. `withServers` is as in Reading.
 */
function readShared(one: Import, blocks: string[], chain: Import[], fetch: boolean, withServers: boolean): Shared | { problems: string[] } {
  const at = folderOf(one);
  if (one.blueprints.length > 0 && at === ".") return { problems: [`${one.file}: it selects a blueprint and has no path, and hive takes a blueprint by the name of its folder`] };
  const fetched = fetchImport(one, fetch);
  if ("problem" in fetched) return { problems: [fetched.problem] };
  const root = path.join(fetched.folder, at);
  const { workerDefaults, problems } = readBlocks(one, root, blocks, withServers);
  try {
    const theirs = isOnlySettings(one) ? { root, blueprint: {}, keys: new Map(), workers: new Map(), files: new Map(), automations: new Map(), scorers: new Map(), factoryWide: new Map(), skills: new Map() } : readTheirs(one, root, chain, fetch, withServers);
    if ("problems" in theirs) return { problems: [...problems, ...theirs.problems] };
    return problems.length > 0 ? { problems } : { ...theirs, workerDefaults };
  } catch (error) {
    if (!isOfFiles(error)) throw error;
    return { problems: [...problems, unreadable(one, error)] };
  }
}

/**
 * The `workerDefaults` that each of `blocks`, the settings blocks of the import
 * that the factory extends, comes to, by its name, and all that is wrong with
 * these, with the blocks that they extend in turn and with those that the import
 * selects. `root` is the import's folder. Such a value is the block's own, or else
 * that of the last block it extends that comes to one, and undefined with neither.
 * Each block that the import selects has to be there and be no link, but one that
 * `blocks` doesn't lead to isn't read, so that what it holds keeps no factory from
 * being read. `withServers` is as in Reading.
 */
function readBlocks(one: Import, root: string, blocks: string[], withServers: boolean): { workerDefaults: Map<string, unknown>; problems: string[] } {
  const links = new Set<string>();
  const problems: string[] = [];
  const workerDefaults = new Map<string, unknown>();
  /** Reads the block called `name`, which the blocks of `way` led to, from the outermost on, and then each that it extends, and gives what it comes to. Each is read only once, so that its problems are told once. */
  const settle = (name: string, way: string[]): unknown => {
    const from = way.indexOf(name);
    if (from !== -1) {
      const through = way.slice(from + 1);
      problems.push(`${one.file}: settings ${name}: it extends itself${through.length === 0 ? "" : `, through ${listed(through)}`}`);
      return undefined;
    }
    if (workerDefaults.has(name)) return workerDefaults.get(name);
    const block = isBlock(one, root, name, links, problems) ? readBlock(one, root, name, withServers) : { parents: [], problems: [] };
    problems.push(...block.problems);
    let gives: unknown;
    for (const parent of block.parents) gives = settle(parent, [...way, name]) ?? gives;
    gives = block.workerDefaults ?? gives;
    workerDefaults.set(name, gives);
    return gives;
  };
  for (const name of blocks) settle(name, []);
  for (const name of one.settings) if (!workerDefaults.has(name)) isBlock(one, root, name, links, problems);
  return { workerDefaults, problems: [...linkProblems(one, links), ...problems] };
}

/** Whether the settings block called `name` is in `root`, the folder of the import, and is no link. Otherwise it adds the link to `links`, or what is wrong to `problems`. */
function isBlock(one: Import, root: string, name: string, links: Set<string>, problems: string[]): boolean {
  const file = `settings/${name}.yaml`;
  try {
    const link = linkTo(root, file);
    if (link !== null) {
      links.add(link);
      return false;
    }
    const all = path.join(root, "settings");
    // By the names in the folder, since a Mac finds a file by its name in other capitals too.
    if (isFolder(all) && readdirSync(all).includes(`${name}.yaml`)) return true;
    problems.push(`${one.file}: ${one.owner}/${one.repo} at ${one.commit} has no ${file}`);
  } catch (error) {
    // The folder of the import or its settings was closed since it was fetched.
    if (!isOfFiles(error)) throw error;
    problems.push(`${one.file}: settings ${name}: it can't be read: ${error.message}`);
  }
  return false;
}

/** Reads the settings block called `name`, which isBlock has found in `root`: its own `workerDefaults`, the names of the blocks of the same source that it extends, and what is wrong with it. When the schema refuses its `extends`, it names none, since such a name could lead out of `settings/`. `withServers` is as in Reading, and goes only for the `workerDefaults`: what else is at the top of a block gives no worker anything, so MCP servers and secrets there are always refused. */
function readBlock(one: Import, root: string, name: string, withServers: boolean): { workerDefaults?: unknown; parents: string[]; problems: string[] } {
  const where = `${one.file}: settings ${name}`;
  const bytes = readFile(path.join(root, `settings/${name}.yaml`));
  if (bytes === null || "why" in bytes) return { parents: [], problems: [`${where}: it can't be read: ${bytes === null ? "it was just deleted" : bytes.why}`] };
  const { data, problems: ofSchema } = readYaml(bytes.toString(), where, "settings.schema.json");
  const read = mapping(data) ?? {};
  const parents = Array.isArray(read.extends) ? read.extends : [read.extends];
  const isRefused = ofSchema.some((problem) => problem.startsWith(`${where} extends:`) || problem.startsWith(`${where} extends.`));
  const problems = [
    ...ofSchema,
    ...notYetAtTop(read, where, { atTop: false, inDefaults: withServers }),
    ...wrongEffort(mapping(read.workerDefaults)?.harness, `${where} workerDefaults`),
    ...(parents.some((parent) => mapping(parent) !== null) ? [`${where}: it extends a block of another source, which hive can't read yet`] : []),
  ];
  return { workerDefaults: read.workerDefaults, parents: isRefused ? [] : parents.filter((parent) => typeof parent === "string"), problems };
}

/**
 * Reads the factory in `root`, the folder of the import, or gives all that is
 * wrong with that. One that imports or extends something itself is expanded first,
 * with `one` added to `chain`, the imports that led to the factory that has `one`,
 * and what is read is what that gave. No file is read before it is seen to be no
 * link, since one in a shared repo could lead to a file of the user's. That goes
 * for all that readFactory and the expanding read there, also what the import
 * doesn't select. Of the skills there, only the factory-wide ones that it selects and
 * those of the workers that it selects are read, so a link in any other skill is let
 * be. `withServers` is as in Reading.
 */
function readTheirs(one: Import, root: string, chain: Import[], fetch: boolean, withServers: boolean): Omit<Shared, "workerDefaults"> | { problems: string[] } {
  const { file, blueprints } = one;
  const where = whereOf(one);
  const repo = `${one.owner}/${one.repo} at ${one.commit}`;
  const wrong = (...why: string[]) => ({ problems: why.map((each) => `${file}: ${each}`) });
  const areLinks = (links: Set<string>) => ({ problems: linkProblems(one, links) });
  const specLink = linkTo(root, SPEC);
  if (specLink !== null) return areLinks(new Set([specLink]));
  if (!isThere(path.join(root, SPEC))) return wrong(`${repo} has no ${SPEC} in ${where}`);
  const written = mapping(readSpec(root).data) ?? {}; // What is wrong with it, readFactory says below.
  const itsBlueprint = mapping(written.blueprint) ?? {};

  const links = new Set(importLinks(root));
  /** The folders in workers/ that can have skills of a worker that is selected: its own, and each with no worker.md that atWorkers takes for that. */
  let withSkills: string[] = [];
  const workersLink = linkTo(root, "workers");
  if (workersLink !== null) links.add(workersLink);
  else {
    const there = isFolder(path.join(root, "workers")) ? readdirSync(path.join(root, "workers")) : [];
    // A link to something with no worker.md in it is nothing that is read, unless it is in the place of a worker that the import selects, or of a folder of overrides. readWorkers looks at each thing in such a folder, so a link there or in its place is refused whatever it leads to, which can differ from one computer to the next.
    const read = there.flatMap((name): string[] => {
      const at = `workers/${name}`;
      if (!isAlias(name)) return isThere(path.join(root, at, "worker.md")) ? [`${at}/worker.md`] : [];
      if (linkTo(root, at) !== null) return [at];
      const inside = namesIn(path.join(root, at));
      return "why" in inside ? [`${at}/worker.md`] : inside.map((each) => `${at}/${each}`); // readWorkers reads that one also in a folder that can't be listed, and tells why it can't be.
    });
    for (const each of [...read, ...one.workers.map((name) => `workers/${name}/worker.md`)]) {
      const link = linkTo(root, each);
      if (link !== null) links.add(link);
    }
    const isFor = (name: string) => one.workers.includes(name) || (!isThere(path.join(root, `workers/${name}/worker.md`)) && one.workers.some((other) => folded(other) === folded(name)));
    withSkills = there.filter((name) => !isAlias(name) && isFor(name)).sort();
    for (const link of withSkills.flatMap((name) => linksIn(root, skillsAt(name)))) links.add(link);
  }
  for (const each of [...promptsOf(root, itsBlueprint).map((prompt) => prompt.file), ...one.automations.map(automationFile)]) {
    const link = linkTo(root, each);
    if (link !== null) links.add(link);
  }
  if (one.scorers.length > 0) {
    // Each is read to find those of the names that are selected.
    const scorersLink = linkTo(root, "scorers");
    const there = scorersLink === null && isFolder(path.join(root, "scorers")) ? readdirSync(path.join(root, "scorers")) : [];
    const read = there.filter((name) => !isAlias(name)).map((name) => `scorers/${name}/scorer.md`).filter((file) => isThere(path.join(root, file)));
    for (const link of [scorersLink, ...read.map((file) => linkTo(root, file))]) if (link !== null) links.add(link);
  }
  if (links.size > 0) return areLinks(links);

  const its = readImports(root);
  const parts = [written, itsBlueprint, ...stagesIn(itsBlueprint).map(({ stage }) => stage), ...(readWorkers(root).workers ?? []).map(({ settings }) => mapping(settings) ?? {})];
  const isPlain = its.imports.length === 0 && its.problems.length === 0 && !parts.some((part) => Object.hasOwn(part, "extends"));
  let from = root;
  let itsProblems: string[] = [];
  const reading: Reading = { ofRoutine: false, anyForeman: true, ofImport: true, withServers };
  try {
    if (!isPlain) from = expandedAfter(root, [...chain, one], fetch, reading).plain;
    readFactory(from, reading); // Of one that isn't plain, this reads what it was expanded into, one that only extends settings too.
  } catch (error) {
    if (!(error instanceof FactoryError)) throw error;
    itsProblems = error.problems;
  }
  const unusable = itsProblems.length === 0 ? [] : isPlain ? wrong(`the factory in ${where} of ${repo} ${LEADS}`, ...itsProblems).problems : itsProblems.map((problem) => `${leadTo(one)}${problem}`);

  const files: Files = new Map();
  const reader = keeping(from, files);
  const { workers: found } = readWorkers(from, reader);
  const workers = found ?? [];
  const areKnown = found !== null && (isPlain || unusable.length === 0); // Those that a factory imports itself are there only once it is expanded.
  const named = path.basename(folderOf(one));
  const automations: Files = new Map();
  const ofAutomations = one.automations.flatMap((name) => {
    const at = automationFile(name);
    // One that the import's own import files select is only in what it expands to, where any other file of such a path is a prompt.
    const isGiven = its.imports.some((other) => other.automations.includes(name));
    if (isGiven && !areKnown) return [];
    const bytes = isGiven ? readFile(path.join(from, at)) : listsName(path.join(root, "automations"), name) ? readFile(path.join(root, at)) : null;
    if (bytes === null && its.problems.length > 0) return []; // An import file of the import's that can't be used may select it, and why it can't be is told already.
    if (bytes === null) return [`it selects the automation ${name}, and ${where} has no ${at}`];
    if ("why" in bytes) return [`${at}: it can't be read: ${bytes.why}`];
    automations.set(at, bytes);
    return [];
  });
  const { scorers, problems: ofScorers } = selectedScorers(one, root, from, its, areKnown);
  const { files: factoryWide, problems: ofFactoryWide } = factoryWideSkills(one, root, from, its);
  const { skills, problems: ofSkills } = selectedSkills(one.workers.filter((name) => !areKnown || workers.some((worker) => worker.name === name)), withSkills, root, from);
  const problems = [
    ...unusable,
    ...wrong(
      ...blueprints.filter((name) => name !== named).map((name) => `it selects the blueprint ${name}, and ${where} gives only ${named}`),
      ...one.workers.filter((name) => areKnown && !workers.some((worker) => worker.name === name)).map((name) => `it selects the worker ${name}, and ${where} has no workers/${name}/worker.md`),
      ...ofAutomations,
      ...ofScorers,
      ...ofFactoryWide,
      ...ofSkills,
    ).problems,
  ];
  if (problems.length > 0) return { problems };
  // A blueprint of its own in which no step extends is the same once expanded, but for the parameters of its prompts, which are then settled, and which the factory that extends it may fill.
  const extendsOne = [itsBlueprint, ...stagesIn(itsBlueprint).map(({ stage }) => stage)].some((part) => Object.hasOwn(part, "extends"));
  const spec = extendsOne ? (mapping(readSpec(from).data) ?? {}) : written;
  const keys = new Map(ROUTINE_KEYS.flatMap((key): [string, Setting][] => {
    const setting = settingOf(spec, key);
    return setting === undefined ? [] : [[key, setting]];
  }));
  return { root: extendsOne ? from : root, blueprint: mapping(spec.blueprint) ?? {}, keys, workers: new Map(workers.map((worker) => [worker.name, worker])), files, automations, scorers, factoryWide, skills };
}

/**
 * Each scorer that `one` selects, by its name, as Shared has it, and what is wrong
 * with finding them, each as the end of a problem of `one`. `root` is the import's
 * folder, where no scorer.md is a link, and `from` the folder that it was expanded
 * into, or `root` too when it wasn't. One that the import's own import files, which
 * `its` has, select is only in `from`, which has no others, and is passed over unless
 * `areKnown`, since the import has problems then that are told already. So is one
 * that isn't in `root` when an import file there has a problem, since that one may
 * select it. The import's own have no other check here than that none has the name of
 * one that these select. When a scorer isn't there, each scorer.md whose name can't be
 * told is a problem too.
 */
function selectedScorers(one: Import, root: string, from: string, its: ReturnType<typeof readImports>, areKnown: boolean): { scorers: Shared["scorers"]; problems: string[] } {
  const scorers: Shared["scorers"] = new Map();
  if (one.scorers.length === 0) return { scorers, problems: [] };
  const where = whereOf(one);
  const read = (folder: string) => {
    const files: Files = new Map();
    return readScorers(folder, keeping(folder, files)).scorers.map(({ slug, settings, problems }) => ({ slug, name: mapping(settings)?.name, bytes: files.get(`scorers/${slug}/scorer.md`), problems }));
  };
  const own = read(root);
  const given = from === root ? [] : read(from);
  let isMissing = false;
  const problems = one.scorers.flatMap((name): string[] => {
    const giver = its.imports.find((other) => other.scorers.includes(name));
    if (giver !== undefined && !areKnown) return [];
    const ofOwn = own.filter((scorer) => scorer.name === name);
    if (giver !== undefined && ofOwn.length > 0) return ofOwn.map(({ slug }) => `${one.owner}/${one.repo} at ${one.commit}: scorers/${slug}: ${giver.file} selects a scorer of its name, ${name}, too`);
    const found = giver === undefined ? ofOwn : given.filter((scorer) => scorer.name === name);
    if (found.length > 1) return [`it selects the scorer ${name}, and ${where} has it in ${listed(found.map(({ slug }) => `scorers/${slug}`))}`];
    const [{ slug, bytes } = { slug: "", bytes: undefined }] = found;
    if (bytes === undefined) {
      if (its.problems.length > 0) return [];
      isMissing = true;
      return [`it selects the scorer ${name}, and ${where} has no scorer of that name`];
    }
    scorers.set(name, { slug, bytes });
    return [];
  });
  const nameless = isMissing ? own.filter(({ name }) => typeof name !== "string").flatMap((scorer) => scorer.problems) : [];
  return { scorers, problems: [...problems, ...nameless] };
}

/**
 * Every file of the factory-wide skills that `one` selects, as Shared has them, and what
 * is wrong with finding them and with the skills, each as the end of a problem of `one`.
 * `root`, `from` and `its` are as for selectedScorers. One that the import's own import
 * files select is only in `from`, right in its `skills`, which has none of the import's own.
 * So one that `from` lacks is looked for in `root`, but not when these import files
 * are seen to select it, since another of its name in `root`, such as one inside another
 * skill, would be taken for it. `from` lacks such a one in two states. Either the import
 * couldn't be expanded, so that `from` is `root`, and why is told with the import. Or
 * `from` isn't as hive made it any more, which is told here. When these import files
 * can't be listed, one has a problem, or what the bundles of one bring can't be told by
 * now, not all that they select is seen, and of such a file not even what it names itself.
 * Any skill may then be one that they select, so none is looked for in `root` in the first
 * state, nor one that something in `from` can hide while `root` has none of its name that
 * is inside no other. An import that has such a one and is given another of its name can't
 * be expanded. When `root` lacks one, each thing there that can have hidden it is a
 * problem too.
 */
function factoryWideSkills(one: Import, root: string, from: string, its: ReturnType<typeof readImports>): { files: Files; problems: string[] } {
  if (one.skills.length === 0) return { files: new Map(), problems: [] };
  const { imports: givers, problems: untaken } = withBundles(its, false); // Nothing more is fetched, since the import was expanded without that, or couldn't be.
  const given = from === root ? null : sharedSkills(from, one.skills);
  /** What can hide the skill called `name` in `from`. */
  const hiding = (name: string) => (given?.unseen ?? []).filter(({ at }) => at === "skills" || at === `skills/${name}`);
  const ofRoot = foldersOfSkills(root, true).map((at) => path.basename(at));
  const lacking = given?.missing ?? one.skills;
  const ofGivers = lacking.filter((name) => {
    if (givers.some((other) => other.skills.includes(name))) return true;
    return untaken.length > 0 && (given === null || (hiding(name).length > 0 && !ofRoot.includes(name)));
  });
  const own = sharedSkills(root, lacking.filter((name) => !ofGivers.includes(name)));
  const missing = own.missing.map((name) => `it selects the skill ${name}, and ${whereOf(one)} has no folder of that name with a SKILL.md in its skills/`);
  const unseen = missing.length === 0 ? [] : own.unseen.map(({ problem }) => problem);
  // The import was expanded with nothing wrong in these skills, so whatever is wrong in `from` came later, and only there.
  const changed = given === null ? [] : [...ofGivers.flatMap((name) => (hiding(name).length === 0 ? [`skills/${name}/SKILL.md: it isn't there`] : hiding(name).map(({ problem }) => problem))), ...given.problems];
  return { files: new Map([...(given?.files ?? []), ...own.files]), problems: [...new Set([...missing, ...unseen, ...own.problems, ...changed.map((problem) => `${from}: ${problem}`)])] };
}

/**
 * The skills of each of `workers`, which an import selects, as Shared has them, and what
 * is wrong with them, each by its path in `root`, the import's folder, as the end of a
 * problem of that import. `folders` are those in workers/ there that can have some,
 * where nothing is a link. `from` is the folder that the import was expanded into, or
 * `root` too when it wasn't. It has the skills that the import's own import files give
 * its workers, and none that is only in `root`, which goes over these.
 */
function selectedSkills(workers: string[], folders: string[], root: string, from: string): { skills: Skills; problems: string[] } {
  const problems: string[] = [];
  const read = (folder: string, name: string) => {
    const its = filesOfSkills(folder, skillsAt(name), { ofRoutine: false, reader: readFile });
    problems.push(...its.problems);
    return its;
  };
  const given: Skills = new Map(workers.map((name) => [skillsAt(name), from === root ? new Map() : read(from, name).files]));
  const own = atWorkers(new Map(folders.filter((folder) => workers.some((name) => folded(name) === folded(folder))).map((folder) => [skillsAt(folder), read(root, folder)])), workers);
  return { skills: withOwnSkills(given, own.skills), problems: [...problems, ...own.problems] };
}

/** Whether `folder` is a folder that has `name` in it, in those very capitals, since a Mac finds a file by its name in others too. */
function listsName(folder: string, name: string): boolean {
  return isFolder(folder) && readdirSync(folder).includes(name);
}

/** Each stage of `blueprint`, at any depth, whose prompt is in a file, with that file as promptFile has it. */
function promptsOf(root: string, blueprint: Record<string, unknown>): { stage: string; written: string; file: string }[] {
  return stagesIn(blueprint).flatMap(({ name, stage }) => {
    const prompt = promptFile(root, stage);
    return prompt === null ? [] : [{ stage: name, ...prompt }];
  });
}

/** The file that the prompt of `stage` is in, as it is written and by its path from `root`, or null when it is in none. So it is for one outside `root`, for readFactory to refuse. */
function promptFile(root: string, stage: Record<string, unknown>): { written: string; file: string } | null {
  const written = mapping(stage.prompt)?.file;
  if (typeof written !== "string") return null;
  const file = path.relative(path.resolve(root), path.resolve(root, written));
  return file === "" || file === ".." || file.startsWith("../") ? null : { written, file };
}

/**
 * `scope`, a blueprint or a stage, with each stage in it, at any depth, as `change`
 * gives it. `change` gets a stage before those inside it, and gives back the stage
 * itself to leave it as it is. `scope` stays as it is, and each stage that changes
 * is made anew, with those around it, since two stages can share one object, as an
 * alias in its YAML has them do. When nothing changes, `scope` itself is given back.
 */
function withStages(scope: Record<string, unknown>, change: (name: string, stage: Record<string, unknown>) => Record<string, unknown>): Record<string, unknown> {
  let isChanged = false;
  const stages = Object.entries(mapping(scope.stages) ?? {}).map(([name, read]) => {
    const stage = mapping(read);
    if (stage === null) return [name, read];
    const made = withStages(change(name, stage), change);
    if (made !== stage) isChanged = true;
    return [name, made];
  });
  return isChanged ? { ...scope, stages: Object.fromEntries(stages) } : scope;
}

/** The paths in an expanded factory, as `folded` gives them, that only files of hive's own may have. A prompt there would be a worker, a scorer, a suite or a task that no one selected, or an import. hive reads no scorer in a folder called `@<alias>`, and one whose scorer.md is a folder can't be read, nor can a file of a suite's that is one. */
const HIVES_PLACES = /^(factory\.yaml|imports\/.*|workers\/[^/]+\/worker\.md|(scorers\/[^/@][^/]*\/scorer\.md|benchmarks\/[^/]+\/(suite\.yaml|tasks\/[^/]+\.ya?ml))(\/.*)?)$/s;

/** Whether `file`, a path in an expanded factory, is `skills` or in it, or the same for the skills of a worker, also for a Mac. Only a skill of the factory's own, or one that it takes from an import, may be there, since any other SKILL.md in it would reach the workers too. */
const isAmongSkills = (file: string) => /^(workers\/[^/]+\/)?skills(\/|$)/s.test(folded(file));

/** Reads the files that the prompts of `blueprint` are in, with `reader`, for the expanded factory to have at the same paths from its folder as they have from `root`, or with `apart`, in a folder where it has nothing else. One that isn't there is left out, for readFactory to refuse. */
function readPrompts(root: string, blueprint: Record<string, unknown>, { reader = readFile, apart = false }: { reader?: Reader; apart?: boolean } = {}): { files: Files; problems: string[] } {
  const files: Files = new Map();
  const problems: string[] = [];
  for (const { stage, written, file } of promptsOf(root, blueprint)) {
    const its = `${SPEC} ${stage}: its prompt ${written}`;
    if (!apart && HIVES_PLACES.test(folded(file))) {
      problems.push(`${its} is where the expanded factory keeps a file of its own`);
      continue;
    }
    const bytes = reader(path.join(root, file));
    if (bytes === null) continue;
    if ("why" in bytes) problems.push(`${its} can't be read: ${bytes.why}`);
    else files.set(file, bytes);
  }
  return { files, problems };
}

/** A problem for each step of `blueprint`, that of the expanded factory with `files`, whose prompt is a file where a worker.md, a scorer.md, a file of a suite or one of a skill of these needs a folder, such as an import's prompt called `scorers` beside a scorer of the factory's own. The prompt of another step is let be, since that is no file of hive's. `root` is as for promptsOf. */
function promptsInTheWay(root: string, blueprint: Record<string, unknown>, files: Files): string[] {
  const names = [...files.keys()].map(folded).filter((name) => HIVES_PLACES.test(name) || isAmongSkills(name)); // readPrompts lets no prompt be in one of the first, and withPromptsApart leaves one among the skills only when it can't be read as a prompt.
  return promptsOf(root, blueprint)
    .filter(({ file }) => names.some((name) => name.startsWith(`${folded(file)}/`)))
    .map(({ stage, written }) => `${SPEC} ${stage}: its prompt ${written} is where the expanded factory keeps a file of its own`);
}

/**
 * The blueprint of `shared` and its prompts, changed as `changes`, those of the
 * blueprint or the step that extends it as `name`, say, and what is wrong with
 * them. With no `params`, each parameter of a prompt gets its default. `apart` is as
 * for readPrompts. `shared` stays as it is.
 */
function withChanges(shared: Shared, name: string, { where, staffing, workers, gateOverrides, params }: Changes, { apart = false }: { apart?: boolean } = {}): Prompted & { problems: string[] } {
  const staffed = withStaffing(shared.blueprint, staffing, name, where);
  const replaced = withReplaced(staffed.blueprint, workers, name, where);
  const gated = withGates(replaced.blueprint, gateOverrides, name, where);
  const its = readPrompts(shared.root, gated.blueprint, { apart });
  const filled = withParams(shared.root, { blueprint: gated.blueprint, prompts: its.files }, { params, name, where });
  return { ...filled, problems: [...staffed.problems, ...replaced.problems, ...gated.problems, ...its.problems, ...filled.problems] };
}

/**
 * `blueprint`, an import's, with the workers of its stages, at any depth, and for
 * `foreman` its own, changed as `given`, from the staffing of what extends it as
 * `name`, says, and a problem for each stage of `given` that it doesn't have.
 * `where` is as in Changes. A stage that `given` doesn't name keeps its worker.
 * `blueprint` stays as it is, as withStages has it.
 */
function withStaffing(blueprint: Record<string, unknown>, given: Map<string, string>, name: string, where: string): { blueprint: Record<string, unknown>; problems: string[] } {
  const names = new Set(stagesIn(blueprint).map((one) => one.name));
  const unmet = [...given.keys()].filter((stage) => stage !== FOREMAN && !names.has(stage));
  const staffed = withStages(blueprint, (stage, its) => (given.has(stage) ? { ...its, worker: given.get(stage) } : its));
  return {
    blueprint: { ...staffed, worker: given.get(FOREMAN) ?? blueprint.worker },
    problems: unmet.map((stage) => `${where}: its staffing names the stage ${stage}, which ${name} doesn't have`),
  };
}

/**
 * `blueprint`, an import's once its staffing is changed, with each worker that
 * `given` names replaced by the one that it gives, in every stage, at any depth, and
 * as the blueprint's own. `given` is from the `workers` of what extends it as
 * `name`, and `where` is as in Changes. There is a problem for each worker that is
 * in none of those places. All go by the worker that was there before, so two can
 * take each other's place. `blueprint` stays as it is, as withStages has it.
 */
function withReplaced(blueprint: Record<string, unknown>, given: Map<string, string>, name: string, where: string): { blueprint: Record<string, unknown>; problems: string[] } {
  const unmet = new Set(given.keys());
  const replaced = (part: Record<string, unknown>): Record<string, unknown> => {
    const worker = typeof part.worker === "string" ? given.get(part.worker) : undefined;
    if (worker === undefined) return part;
    unmet.delete(part.worker as string);
    return { ...part, worker };
  };
  const changed = withStages(replaced(blueprint), (_, stage) => replaced(stage));
  return { blueprint: changed, problems: [...unmet].map((worker) => `${where}: its workers names ${worker}, which no stage of ${name} has as its worker`) };
}

/**
 * `blueprint`, an import's, with the gates of its stages, at any depth, changed as
 * `overrides`, the gateOverrides of what extends it as `name`, says, and what is
 * wrong with those. `where` is as in Changes. A value that the schema refuses is
 * passed over, since that is told already, and a gate on a stage with others inside
 * it is left for readFactory to refuse. `blueprint` stays as it is, as withStages
 * has it.
 */
function withGates(blueprint: Record<string, unknown>, overrides: unknown, name: string, where: string): { blueprint: Record<string, unknown>; problems: string[] } {
  const problems: string[] = [];
  const wrong = (why: string) => problems.push(`${where}: its gateOverrides ${why}`);
  const stages = new Map(stagesIn(blueprint).map((one) => [one.name, one.stage]));
  const overridden = new Map<string, Record<string, unknown>>();
  for (const [stage, changes] of Object.entries(mapping(overrides) ?? {})) {
    const its = stages.get(stage);
    if (its === undefined) {
      wrong(`names the stage ${stage}, which ${name} doesn't have`);
      continue;
    }
    const changed = { ...its };
    const gates = new Map(Object.entries(mapping(changed.gates) ?? {}));
    for (const [gate, change] of Object.entries(mapping(changes) ?? {})) {
      if (change === null) {
        if (!gates.delete(gate)) wrong(`removes the gate ${gate} of ${stage}, which ${name} doesn't have`);
        continue;
      }
      const written = mapping(change);
      if (written === null) continue;
      if (!gates.has(gate)) for (const key of ["prompt", "outputs"]) if (!Object.hasOwn(written, key)) wrong(`adds the gate ${gate} to ${stage} with no ${key}`);
      const made: Record<string, unknown> = { ...mapping(gates.get(gate)), ...written };
      // An empty `when` has the gate ask every card, which its label would keep it from.
      if (typeof written.when === "string" && written.when.trim() === "") {
        delete made.when;
        delete made[LABEL];
        const ours = mapping(made[OURS]);
        if (ours !== null && Object.hasOwn(ours, nameOf(LABEL))) {
          const { [nameOf(LABEL)]: _, ...rest } = ours; // A new mapping, since another gate can share this one.
          if (Object.keys(rest).length > 0) made[OURS] = rest;
          else delete made[OURS];
        }
      }
      gates.set(gate, made);
    }
    if (gates.size > 0) changed.gates = Object.fromEntries(gates);
    else delete changed.gates;
    overridden.set(stage, changed);
  }
  return { blueprint: withStages(blueprint, (stage, its) => overridden.get(stage) ?? its), problems };
}

/**
 * `from`, the own blueprint of the factory in `root` and its prompts, with each
 * step that extends, at any depth, made one with the worker, the start and the
 * steps of the import's blueprint inside it. `brought` has, for each such step in
 * the order of stagesIn, that blueprint and its prompts, as withChanges gives them,
 * and the `root` that the paths of these go from, or undefined when what is wrong
 * with the import is told already, and such a step stays as it is. It goes by the
 * step's place and not its name, since two can have one name, which only
 * readFactory refuses. Every other key of the step stays, such as its `to`, but for
 * EXTENDS_KEYS.
 *
 * - The import's prompts go in a folder for that step alone, by its place among
 *   those that extend, since a step's name or an alias can be `..`. So none takes
 *   the place of another, or of one of the factory's own.
 * - `from` stays as it is, as withStages has it.
 */
function withSteps(root: string, from: Prompted, brought: ((Prompted & { root: string }) | undefined)[]): Prompted {
  const prompts: Files = new Map(from.prompts);
  const all = freeName(MOVED_PROMPTS, promptsOf(root, from.blueprint).map(({ file }) => file));
  let count = 0;
  // withStages goes on to the steps that come from the import, and none of those extends, since `brought` has them expanded.
  const blueprint = withStages(from.blueprint, (_, step) => {
    if (!Object.hasOwn(step, "extends")) return step;
    const its = brought[count];
    count += 1;
    if (its === undefined) return step;
    const folder = `${all}/${count}`;
    for (const [file, bytes] of its.prompts) prompts.set(`${folder}/${file}`, bytes);
    const { worker, start, stages } = withStages(its.blueprint, (_, stage) => {
      const prompt = promptFile(its.root, stage);
      return prompt === null ? stage : { ...stage, prompt: { ...mapping(stage.prompt), file: `${folder}/${prompt.file}` } };
    });
    const own = Object.fromEntries(Object.entries(step).filter(([key]) => !EXTENDS_KEYS.includes(key)));
    return { worker, start, stages, ...own };
  });
  return { blueprint, prompts };
}

/**
 * `from`, the blueprint of an expanded factory and its prompts, with each prompt that
 * isAmongSkills finds where a skill would be at the same path in a folder that has
 * nothing else. So no worker takes one for a skill, and a SKILL.md can be both a skill
 * and a prompt.
 *
 * - One that `from` doesn't have, or that has a wrong declaration, stays where it is,
 *   for readFactory to refuse by the path that its author gave it.
 * - `from` stays as it is, as withStages has it, and is given back itself when no
 *   prompt of it moves.
 */
function withPromptsApart(root: string, from: Prompted): Prompted {
  const moving = [...from.prompts].filter(([file, bytes]) => isAmongSkills(file) && readParameters(bytes.toString()).problems.length === 0).map(([file]) => file);
  if (moving.length === 0) return from;
  const folder = freeName(MOVED_PROMPTS, promptsOf(root, from.blueprint).map(({ file }) => file)); // Also of one that isn't there, or it would be read as the one that moves to its place.
  const moved = (file: string) => (moving.includes(file) ? `${folder}/${file}` : file);
  const blueprint = withStages(from.blueprint, (_, stage) => {
    const file = promptFile(root, stage)?.file;
    return file === undefined || moved(file) === file ? stage : { ...stage, prompt: { ...mapping(stage.prompt), file: moved(file) } };
  });
  return { blueprint, prompts: new Map([...from.prompts].map(([file, bytes]) => [moved(file), bytes])) };
}

/** `name`, of a file or folder right in some folder of a factory, such as its own, or that with a number when one of `files`, by their paths from there, has it or is in a folder of that name, also on a Mac. */
function freeName(name: string, files: string[]): string {
  const taken = new Set(files.map((file) => folded(file.split("/")[0]!)));
  const { name: base, ext } = path.parse(name);
  let free = name;
  for (let next = 2; taken.has(folded(free)); next++) free = `${base}-${next}${ext}`;
  return free;
}

/** What `written`, in the `params` of a blueprint or a worker, gives a parameter, or null for what is no text or a blank string, which the schema refuses. */
function givenBy(written: unknown): Given | null {
  if (typeof written === "string") return written.trim() === "" ? null : written;
  const text = mapping(written)?.text;
  return typeof text === "string" ? { text } : null;
}

/** What `written`, the `params` of a worker or those of one stage, gives each parameter, by its name, without what givenBy has as null. */
function valuesOf(written: unknown): Map<string, Given> {
  return new Map(Object.entries(mapping(written) ?? {}).flatMap(([parameter, value]): [string, Given][] => {
    const gives = givenBy(value);
    return gives === null ? [] : [[parameter, gives]];
  }));
}

/** What is wrong with `values`, given to the prompt that `pieces` make, each as the end of a problem that starts with `its params`. `of` comes after the name of a parameter, and `undeclared` says why there is none of that name. */
function misgiven(pieces: Piece[], values: Map<string, Given>, of: string, undeclared: string): string[] {
  return [...values].flatMap(([parameter, value]) => {
    const piece = pieces.find((one) => typeof one !== "string" && one.name === parameter) as Exclude<Piece, string> | undefined;
    if (piece === undefined) return [`names ${parameter}${of}, ${undeclared}`];
    if (piece.kind === "choice" && typeof value === "string") {
      return piece.arms.has(value) ? [] : [`gives ${parameter}${of} the value ${value}, and it has only ${listed([...piece.arms.keys()])}`];
    }
    const tag = tagIn(typeof value === "string" ? value : value.text);
    return tag === undefined ? [] : [`gives ${parameter}${of} a text with the line ${tag}, which is a declaration tag`]; // readFactory would read it as one.
  });
}

/**
 * The blueprint of `from`, an import's once its gates are changed, and its
 * prompts, whose paths go from `root`, with each parameter that these declare, at
 * any depth, filled as `params`, those of what extends it as `name`, says, or else
 * with its default. `where` is as in Changes. So no prompt declares any after that.
 * It gives what is wrong with `params` too, and with a problem, nothing is filled.
 *
 * - A value that the schema refuses is passed over, since that is told already.
 * - So is a prompt file that `from` doesn't have, and a prompt with a wrong
 *   declaration, which stays as it is, for readFactory to refuse.
 * - A prompt in a file stays in that file. When another stage has the same file, a
 *   stage that `params` fills gets its prompt in the blueprint itself, so that the
 *   other one keeps its own.
 * - A prompt in the blueprint that has no text by its defaults alone goes to an
 *   empty file, since the schema refuses an empty one there. One that `params`
 *   leaves with no text stays there, for the schema to refuse.
 * - A stage's file is that of the stage itself and not of its name, since a
 *   factory's own blueprint can have two of one name, which only readFactory refuses.
 * - `from` stays as it is, as withStages has it. Its blueprint is given back itself
 *   when nothing in it changes.
 */
function withParams(root: string, from: Prompted, { params, name, where }: { params?: unknown; name: string; where: string } = { name: "", where: "" }): Prompted & { problems: string[] } {
  const problems: string[] = [];
  const wrong = (why: string) => problems.push(`${where}: its params ${why}`);
  const stages = new Map(stagesIn(from.blueprint).map((one) => [one.name, one.stage]));
  const files = promptsOf(root, from.blueprint).map(({ file }) => file);
  const fileOf = (stage: Record<string, unknown>): string | undefined => promptFile(root, stage)?.file;
  /** The parts of the stage's prompt, or null when it can't be read, or has a wrong declaration. */
  const piecesOf = (stage: Record<string, unknown>): Piece[] | null => {
    const { prompt } = stage;
    const text = typeof prompt === "string" ? prompt : from.prompts.get(fileOf(stage) ?? "")?.toString();
    if (text === undefined) return null;
    const read = readParameters(text);
    return read.problems.length > 0 ? null : read.pieces;
  };

  const given = new Map<string, Map<string, Given>>();
  for (const [stage, written] of Object.entries(mapping(params) ?? {})) {
    const its = stages.get(stage);
    if (its === undefined) {
      wrong(`names the stage ${stage}, which ${name} doesn't have`);
      continue;
    }
    const values = valuesOf(written);
    given.set(stage, values);
    const file = fileOf(its);
    const hasNone = its.prompt === undefined;
    const pieces = hasNone ? [] : piecesOf(its);
    if (pieces === null) continue;
    const undeclared = hasNone ? `and ${stage} of ${name} has no prompt` : `which ${file === undefined ? `the prompt of ${stage} in` : `${file} of`} ${name} doesn't declare`;
    misgiven(pieces, values, ` of ${stage}`, undeclared).forEach(wrong);
  }
  if (problems.length > 0) return { ...from, problems };

  const prompts: Files = new Map();
  const empty = freeName("empty.md", files);
  const blueprint = withStages(from.blueprint, (name, stage) => {
    const file = fileOf(stage);
    const pieces = piecesOf(stage);
    const values = given.get(name) ?? new Map<string, Given>();
    const filled = pieces?.some((piece) => typeof piece !== "string") ? filledWith(pieces, values) : null;
    const isShared = file !== undefined && files.filter((other) => folded(other) === folded(file)).length > 1; // One of them is its own.
    if (filled !== null && (file === undefined || (isShared && values.size > 0))) {
      const isEmpty = filled.trim() === "" && values.size === 0;
      if (isEmpty) prompts.set(empty, Buffer.from(""));
      return { ...stage, prompt: isEmpty ? { file: empty } : filled };
    }
    const bytes = file === undefined ? undefined : filled === null ? from.prompts.get(file) : Buffer.from(filled);
    if (file !== undefined && bytes !== undefined) prompts.set(file, bytes);
    return stage;
  });
  return { blueprint, prompts, problems };
}

/**
 * The prompt of `shared`, a worker that an import gives as `name`, with each
 * parameter that it declares filled as `local`, the worker that extends it, says,
 * or else with its default. The own text of `local` fills additional_instructions,
 * also when `params` does. So the prompt declares none after that. It gives what is
 * wrong with `params` and that text too, and with a problem, the prompt is empty.
 * The declarations of `shared` are right, since readFactory has read its factory.
 */
function withOwn(shared: Worker, local: Worker, name: string): { prompt: string; problems: string[] } {
  const { pieces } = readParameters(shared.prompt);
  const values = valuesOf(mapping(local.settings)?.params);
  const problems = misgiven(pieces, values, "", `which ${name} doesn't declare`).map((why) => `its params ${why}`);
  if (local.prompt !== "") {
    const tag = tagIn(local.prompt);
    if (!pieces.some((piece) => typeof piece !== "string" && piece.name === OWN_TEXT)) problems.push(`it has text of its own, and ${name} declares no ${OWN_TEXT} for it to fill`);
    else if (tag !== undefined) problems.push(`its own text has the line ${tag}, which is a declaration tag`);
    values.set(OWN_TEXT, { text: local.prompt });
  }
  if (problems.length > 0) return { prompt: "", problems: problems.map((problem) => `workers/${local.name}: ${problem}`) };
  return { prompt: filledWith(pieces, values).trim(), problems };
}

/** The files of the plain factory that `own` expands to, with `workerDefaults`, its own or those that the settings blocks it extends come to, `changed` as its blueprint and prompts, whether they are its own or an import's, or null when it has no blueprint, `keys` the ROUTINE_KEYS of the import whose blueprint it extends, of which its own take the place, whichever of the two is flat or under OURS, and `merging` its own workers that extend a shared one. Among the skills there are only those that it takes from the imports, factory-wide ones and those that its workers bring, with those of `own` over them, and a prompt that withPromptsApart left there. */
function result(own: Own, workerDefaults: unknown, changed: Prompted | null, keys: Map<string, Setting>, merging: Merging, shared: Map<Import, Shared>): Files {
  const files: Files = new Map([...own.files].filter(([name]) => !/^imports\//i.test(name) && !isAmongSkills(name))); // Its skills are in own.files too, by the paths that they were read from.
  const blueprint = changed?.blueprint ?? own.spec.blueprint;
  // Its own factory.yaml stays as it is written when nothing in it changes.
  if (blueprint !== own.spec.blueprint || Object.hasOwn(own.spec, "extends")) {
    const theirs = [...keys].filter(([key]) => settingOf(own.spec, key) === undefined);
    const added = theirs.filter(([key, { as }]) => as === key).map(([key, { value }]): [string, unknown] => [key, value]);
    const under = Object.fromEntries(theirs.filter(([key, { as }]) => as !== key).map(([key, { value }]) => [nameOf(key), value]));
    if (Object.keys(under).length > 0 && !Object.hasOwn(own.spec, OURS)) added.push([OURS, under]);
    const top = Object.entries(own.spec).flatMap(([key, value]): [string, unknown][] => {
      if (key === "extends") return Object.hasOwn(own.spec, "workerDefaults") ? [] : [["workerDefaults", workerDefaults]];
      if (key === "blueprint") return [...added, [key, blueprint]]; // Above the blueprint, which can be long.
      const ours = key === OURS ? mapping(value) : null; // One of its own that is no mapping stays, for readFactory to refuse.
      return [[key, ours === null ? value : { ...ours, ...under }]];
    });
    files.set(SPEC, Buffer.from(stringify(Object.fromEntries(top), { lineWidth: 0, aliasDuplicateObjects: false })));
  }
  for (const [name, bytes] of changed?.prompts ?? []) files.set(name, bytes);

  const local = own.workers.map(({ name }) => name);
  const given: Skills = new Map([["skills", new Map([...shared.values()].flatMap(({ factoryWide }) => [...factoryWide]))]]);
  for (const [{ workers }, { files: theirs, automations, skills }] of shared) {
    for (const [file, bytes] of automations) files.set(file, bytes);
    for (const name of workers.filter((name) => !local.includes(name))) {
      files.set(`workers/${name}/worker.md`, theirs.get(`workers/${name}/worker.md`)!);
      given.set(skillsAt(name), skills.get(skillsAt(name))!);
    }
  }
  for (const [name, { file, skills }] of merging) {
    files.set(`workers/${name}/worker.md`, file);
    given.set(skillsAt(name), skills);
  }
  // readFactory is to refuse a prompt that withPromptsApart left, so no skill goes where one is, or readFactory would take that for the prompt.
  const left = promptsOf(own.folder, mapping(blueprint) ?? {}).map(({ file }) => folded(file)).filter(isAmongSkills);
  for (const [at, its] of withOwnSkills(given, own.skills)) {
    for (const [file, bytes] of its) {
      const name = `${at}/${file}`;
      if (!left.some((prompt) => `${folded(name)}/`.startsWith(`${prompt}/`))) files.set(name, bytes);
    }
  }
  return files;
}

/** Puts each scorer that the imports of `shared` give in `files`, those of the plain factory with all else in it. Its folder is called as in the import, or that with a number when a scorer or a prompt that is there already has the name, since two of different names can be in folders of one name. */
function addScorers(files: Files, shared: Map<Import, Shared>): void {
  for (const { slug, bytes } of [...shared.values()].flatMap(({ scorers }) => [...scorers.values()])) {
    const inScorers = [...files.keys()].filter((file) => folded(file).startsWith("scorers/")).map((file) => file.slice(file.indexOf("/") + 1));
    files.set(`scorers/${freeName(slug, inScorers)}/scorer.md`, bytes);
  }
}

/** The worker.md of a worker that extends a shared one, with `settings`, which combined gives for the two, and `prompt`, which withOwn gives. */
function merged(settings: Record<string, unknown>, prompt: string): Buffer {
  return Buffer.from(`---\n${stringify(settings, { lineWidth: 0, aliasDuplicateObjects: false })}---\n${prompt}\n`);
}

/** The settings of `local`, which extends `shared`: each of its own in place of the shared one's. */
function combined(shared: Worker, local: Worker): Record<string, unknown> {
  const { extends: _, params: _params, ...own } = local.settings as Record<string, unknown>;
  const theirs = { ...(shared.settings as Record<string, unknown>) };
  // A worker can have only one of the two, which both say what it runs on, so either takes the place of both.
  if (Object.hasOwn(own, "model") || Object.hasOwn(own, "harness")) {
    delete theirs.model;
    delete theirs.harness;
  }
  return { ...theirs, ...own };
}

/** The SHA-256 of `files`, each by its path and its bytes, in the order of their paths. The length of each keeps two sets of files from reading as one. */
export function hashOf(files: Files): string {
  const hash = createHash("sha256");
  for (const name of [...files.keys()].sort()) {
    const bytes = files.get(name)!;
    hash.update(`${name}\0${bytes.length}\0`).update(bytes);
  }
  return hash.digest("hex");
}

/** The name of the record of what a factory whose own files are `files` expands to. A read `withServers` has one of its own, since it takes what a routine's refuses, such as an import with an MCP server at the top, which the expanded factory shows nothing of. So has one that `hasSkills`, which takes skills from the factory's own folder: an import is read without these, and its `files` are the same when each file of them is a step's prompt too. `ownSkills` are the folders of its own factory-wide skills, whose names an import may select too, and most of which `files` lacks when the factory is an import itself. */
function recordOf(files: Files, { withServers }: Reading, hasSkills: boolean, ownSkills: string[]): string {
  const beside = ownSkills.length === 0 ? "" : ` beside ${JSON.stringify(ownSkills)}`;
  return `${createHash("sha256").update(`${RECORDS}${withServers ? " with servers" : ""}${hasSkills ? " with skills" : ""}${beside}\0${hashOf(files)}`).digest("hex")}.json`;
}

/** The folder that the record called `record` names, or null when there is no such record or that folder is gone. */
function folderIn(record: string): string | null {
  const all = path.join(homedir(), ".hive", EXPANDED);
  try {
    const hash: unknown = JSON.parse(readFileSync(path.join(all, record), "utf8"));
    if (typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash)) return null;
    return isFolder(path.join(all, hash)) ? path.join(all, hash) : null;
  } catch {
    return null; // The factory is then expanded again, which says what is wrong there, if anything is.
  }
}

/** Puts `files` in the folder of their hash, whole or not at all, unless it is there already, and notes it in `record`. Throws a FactoryError for `folder`, the factory's own, when hive can't use what they make, as readFactory finds when it is told `reading`. `imports` is as for checked. */
function keep(files: Files, folder: string, record: string, reading: Reading, imports: Import[]): string {
  const all = hiveFolder(EXPANDED);
  const hash = hashOf(files);
  const plain = path.join(all, hash);
  const partial = mkdtempSync(path.join(all, `${hash}.`));
  try {
    if (isFolder(plain)) checked(plain, folder, reading, imports);
    else {
      const writing = path.join(partial, "factory");
      for (const [name, bytes] of files) {
        mkdirSync(path.dirname(path.join(writing, name)), { recursive: true });
        writeFileSync(path.join(writing, name), bytes);
      }
      checked(writing, folder, reading, imports);
      try {
        renameSync(writing, plain);
      } catch (error) {
        if (!isFolder(plain)) throw error; // Otherwise another hive has just expanded the same factory.
      }
    }
    try {
      writeOwn(path.join(partial, record), JSON.stringify(hash));
      renameSync(path.join(partial, record), path.join(all, record));
    } catch (error) {
      if (!isOfFiles(error)) throw error; // Such as with a folder in its place. The factory can be used all the same, and is expanded again the next time.
    }
    return plain;
  } finally {
    rmSync(partial, { recursive: true, force: true });
  }
}

/** Gives back `plain`, an expanded factory, once readFactory has read it. What is wrong with it is told of `folder`, the factory that it comes from. `reading` is what readFactory is told, so a plain one that was kept for a routine, an import or a card under way is still checked in full when the factory of a new card comes to the same one. A problem of a scorer that one of `imports`, those of `folder`, selects is told by the import file and the scorer's name, since `folder` needn't have the scorer's folder in `plain`. No other scorer there has that name, or it wouldn't have been expanded. */
function checked(plain: string, folder: string, reading: Reading, imports: Import[]): string {
  try {
    readFactory(plain, reading);
    return plain;
  } catch (error) {
    if (!(error instanceof FactoryError)) throw error;
    const given = readScorers(plain).scorers.flatMap(({ slug, settings }) => {
      const name = mapping(settings)?.name;
      const from = imports.find((one) => one.scorers.some((other) => other === name));
      if (from === undefined) return [];
      const at = `scorers/${slug}`;
      // How a problem of it can start. After a space is the key that its schema refuses. Each is put in one line with the character after the name, as the problems of a FactoryError are, since inOneLine changes a carriage return only at the very end.
      return [`${at}/scorer.md:`, `${at}/scorer.md `, `${at}:`].map((start) => ({ start: inOneLine(start), as: `${from.file}: its scorer ${name}` }));
    });
    const told = (problem: string): string => {
      const its = given.find(({ start }) => problem.startsWith(start));
      return its === undefined ? problem : `${its.as}${problem.slice(its.start.length - 1)}`;
    };
    throw new FactoryError(folder, error.problems.map(told));
  }
}

/** Whether `file` is a folder, or a link to one. It throws when it can't be looked at. */
export function isFolder(file: string): boolean {
  return statSync(file, { throwIfNoEntry: false })?.isDirectory() === true;
}

/** Whether `file` is a file, or a link to one. It isn't when it can't be looked at. */
function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/** Whether `error` is of a file that couldn't be read or written. */
export function isOfFiles(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && typeof (error as NodeJS.ErrnoException).code === "string";
}
