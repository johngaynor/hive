// Reads a factory folder, checks it, and gives it to the engine in a shape of
// its own. Does the same for a routine, whose spec has the same format. Nothing
// here knows what any one factory's steps, or any one routine, are for.

import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { HiveError } from "../error.ts";
import { inOneLine } from "../plain.ts";
import { filledWith, readParameters } from "./parameters.ts";
import { isMissing, namesIn, readFile } from "./read.ts";
import type { Reader } from "./read.ts";
import { SCHEMA_VERSION, mapping, readYaml } from "./schema.ts";
import { levelProblems, settled, settledProblems } from "./servers.ts";
import type { McpServer } from "./servers.ts";

export interface Factory {
  name: string;
  /** Each repo the factory works on, as owner/name. */
  repos: string[];
  /** The agent that carries its session on from step to step, but for a fresh one after a step that has the web. Every other agent gets a fresh one each time, but at a step that sharedWithin names an outer step for. */
  mainAgent: string;
  agents: Record<string, Agent>;
  /** The step a card starts at that has none of the labels in `labelled`. */
  first: string;
  /** The steps that a card with a label starts at, in the order that they are tried. */
  labelled: Labelled[];
  /** Each label that the start inside a step asks for, once. */
  innerLabels: string[];
  /** The steps by name, in the order the factory lists them. A step with others inside it isn't one of them, and those are, in its place. */
  steps: Record<string, Step>;
  /** Its scorers, in the order of their folders. There are none for a routine or an import, whose scorers hive doesn't read here, nor for a card under way when something is wrong with one. */
  scorers: Scorer[];
  /** Its benchmark suites, in the order of their folders. There are none where there are no scorers for what they are in, nor for a card under way when something is wrong with a suite. */
  suites: Suite[];
}

/** A benchmark suite: past cards to run through a factory again, and to grade. hive runs none yet. */
export interface Suite {
  /** The name of its folder. */
  slug: string;
  name: string;
  /** What it measures: one agent, one step, which may have steps inside it, or a whole card. */
  target: { worker: string } | { stage: string } | { scopeMode: "task" };
  /** The model that judges whether a trial, one run of a task, is right. Empty when the suite doesn't say. */
  scorerModel: string;
  configurations: Configuration[];
  /** The steps that a trial stops before, or null when the suite doesn't say. */
  stopBefore: string[] | null;
  /** In the order that the suite lists them. */
  tasks: Task[];
}

/** One way to run a suite's tasks, to compare with the others: the factory with other models for some of its agents. */
export interface Configuration {
  name: string;
  workers: { worker: string; harness: string; model: string }[];
}

/** One past card, as a suite has it. */
export interface Task {
  /** The name of its file, without the `.yaml`. */
  slug: string;
  title: string;
  prompt: string;
  successCriteria: string;
  tags: string[];
  /** The repo on GitHub that a trial starts from, at the commit it starts from. */
  repo: { owner: string; repo: string; commit: string };
  /** The issue of the card, when its run began, in ISO 8601, and the commit that it was merged as. Each is empty when the task doesn't say. */
  card: string;
  run: string;
  merged: string;
  /** The labels that the card had. */
  labels: string[];
}

/** A scorer, which grades finished work by its rubric. hive runs only those whose target is `stages`, as src/card/score.ts does. */
export interface Scorer {
  /** Its own name, which needn't be that of its folder. */
  name: string;
  /** What it grades: the runs of some steps, those of some agents, or a whole card. */
  target: { stages: string[] } | { workers: string[] } | { scopeMode: "task" };
  /** What it can say of a run, each with its score from 0 to 1. */
  labels: { value: string; score: number; description?: string }[];
  /** The least score that passes. */
  passingScore: number;
  /** How many of the runs it grades, as a percentage. */
  samplingRate: number;
  /** The model it runs on: its own, or else that of scorerDefaults, and never that of workerDefaults. Empty leaves the choice to Claude Code. */
  model: string;
  rubric: string;
}

/** Labels, as a tracker gives them, and the step that a card with all of them goes to. There is more than one where a labelled edge leads to a step whose own start has labels. */
interface Labelled {
  labels: string[];
  step: string;
}

export interface Agent {
  name: string;
  description: string;
  prompt: string;
  /** The model it runs on. Empty leaves the choice to Claude Code. */
  model: string;
  /** How hard it thinks, one of EFFORTS, at each step that it does. Empty leaves the choice to Claude Code. */
  effort: string;
  /** Its role in the factory, as OFS's `workerRole` gives it, such as `foreman` or `review`. It is `custom` where the worker gives none, as OFS says. */
  role: string;
  /** The names of the secrets that it comes to from the top of factory.yaml, workerDefaults and its own, each once. There are none but in a factory that was read `withServers`, since notYet refuses each. */
  secrets: string[];
  /** The MCP servers that it comes to in the same way, by their names. There are none but in such a factory either. */
  mcpServers: Record<string, McpServer>;
}

export interface Step {
  name: string;
  agent: string;
  /** The model it runs on: its own, or else its agent's. Empty leaves the choice to Claude Code. */
  model: string;
  /** Whether its agent can search the web and read pages. */
  web: boolean;
  /** Whether its agent may start subagents. */
  subagents: boolean;
  /** What its agent may do: only read, change files but not commit or push, or change files, commit, push and open a pull request. Only the blueprint's worker may change files, so a step of any other is `read`. */
  may: May;
  /** The label of the card that its agent gives beside its report, in a routine, or of those it can give beside what it asks the human, in a factory. Empty when it gives none. */
  card: string;
  /** The repo's local services that are up while it runs. */
  services: StepServices;
  /** Whether a run that ends after it leaves the card's services up while its pull request is open, for the human to try. */
  keepServices: boolean;
  /** Where a card goes, with no agent run, when none of the services that the step would bring up runs a command, so that there is no app to try: the stage that `x-without-app` names, as it is written, and the way there, which can lead into that stage. Not there without the key. */
  withoutApp?: { stage: string; way: Next };
  /** Whether the runs of the tests that `hive test` hands in to the dispatcher at it go out before every run that isn't so marked, but for one that is pinned to a machine there, which `x-tests: first` asks. */
  testsFirst: boolean;
  /** Whether its agent gives the grade and class of each of its findings, which its end line in the log keeps. */
  findings: boolean;
  prompt: string;
  /** What the step is given and what it hands on, in the factory's words. Empty when it doesn't say. */
  inputs: string;
  outputs: string;
  gates: Gate[];
  /** The steps that it is inside, from the innermost out. One of the blueprint's own has none. */
  within: Outer[];
  /** Where a card can go from here, in order. */
  next: Next[];
}

/** A step with steps inside it, as those know it. */
interface Outer {
  name: string;
  /** The worker of the steps inside it, whose own steps right there share a session. */
  worker: string;
}

/** What a step's agent may do, as its `x-may` says. */
type May = "read" | "edit" | "change";

/** What `x-may` can be, in the order that a refusal names them. */
const MAYS: May[] = ["read", "edit", "change"];

/** Which of the repo's services a step needs: none, those that hold data, all of them, or those it names. */
export type StepServices = "none" | "data" | "all" | string[];

/** The words that `x-services` can be, other than a list of names. */
const SERVICE_WORDS = ["none", "data", "all"];

/** What `value`, a stage's x-services, says, or null when it is none of what it can be. */
function stepServices(value: unknown): StepServices | null {
  if (value === undefined) return "none";
  if (typeof value === "string") return SERVICE_WORDS.includes(value) ? (value as StepServices) : null;
  if (!Array.isArray(value) || !value.every((name) => typeof name === "string" && name.trim() !== "")) return null;
  return [...new Set(value as string[])];
}

/** A stop where a human is asked before the card goes on. */
export interface Gate {
  name: string;
  prompt: string;
  outputs: string;
  /** When the gate applies, for people to read. It always does when this isn't there. */
  when?: string;
  /** The label that a card has to have, as it started, for the gate to ask. With none, it asks every card. */
  label?: string;
}

export interface Next {
  /** A step's name, or END. With `labelled`, it is for a card that has the labels of none of those. */
  step: string;
  /** Where a card with a label goes instead, in the order that they are tried, when this leads to a step whose own start has labels. */
  labelled?: Labelled[];
  /** When the card goes this way. It always does when this isn't there. */
  when?: string;
  /** The names of the steps around the one it is from that the card is through with when it goes this way, from the innermost out. It can go right back into the last of them. Not there when it leaves none. */
  leaves?: string[];
}

export const END = "end";

/** OFS's `workerRole` of a worker that reviews, which is how hive tells a reviewer, whatever the factory names its steps and workers. */
export const REVIEW_ROLE = "review";

/** OFS's `workerRole` of the one worker of a factory that drives its blueprint. */
const FOREMAN_ROLE = "foreman";

/** How a problem ends that only leads to those after it, which are what is wrong with a factory that this one imports. */
export const LEADS = "can't be used:";

/** A factory that can't be used, with everything found wrong with it, each in one line, since a name in it can be from a shared repo and have a line break. */
export class FactoryError extends HiveError {
  readonly problems: string[];
  /** The folder and the first problem that says what is wrong, for where there is room for one line, since the first line of the message names no problem. */
  readonly inOneLine: string;

  constructor(folder: string, found: string[]) {
    const problems = found.map(inOneLine);
    super(`${folder} can't be used:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
    this.problems = problems;
    const first = problems.find((problem) => !problem.endsWith(LEADS)) ?? "";
    this.inOneLine = `${folder} can't be used: ${first.replace(/:$/, "")}`; // What is wrong with a file's YAML ends in a colon, as readYaml gives it.
  }
}

/** Reads the factory in `folder`, or throws a FactoryError that lists every problem it has. It refuses every `extends`, and doesn't look at import files, so a factory that may import something is read from the folder that `expanded` gives for it. With `ofRoutine`, for the spec of a routine, it leaves out what is wrong with a step for having steps inside it, since readWork refuses each such step, and advice on what goes on a step inside would be wrong there. With `anyForeman`, it leaves out what is wrong with its foreman, with the secrets and the MCP servers that each worker comes to, and with its scorers and its suites, and gives no scorers when something is wrong with one, and no suites when something is with one of those. That is for a factory that another one imports, since the rules on its foreman and its workers hold for what the other one expands to, which can have a foreman of its own, or a secret that a worker's server uses, and for the factory of a card under way, which may have started before hive checked these and can't be given another. With `ofRoutine`, and with `ofImport`, it doesn't read the scorers and the suites at all: a routine has none that hive would run, and one in a shared repo can be a link to a file of the user's. With `withServers`, for the hive mcp commands, it doesn't refuse `mcpServers` and `secrets`, but still tells all else that is wrong with them. */
export function readFactory(folder: string, { ofRoutine = false, anyForeman = false, ofImport = false, withServers = false }: { ofRoutine?: boolean; anyForeman?: boolean; ofImport?: boolean; withServers?: boolean } = {}): Factory {
  const spec = readSpec(folder);
  const { workers: read, problems: ofWorkers } = readWorkers(folder);
  const workers = read ?? [];
  const isGraded = !ofRoutine && !ofImport;
  const { scorers: ownScorers, problems: ofScorers } = isGraded ? readScorers(folder) : { scorers: [], problems: [] };
  const { suites: ownSuites, problems: ofSuites } = isGraded ? readSuites(folder) : { suites: [], problems: [] };
  const scorersNotYet = isGraded ? notYetOfScorers(spec.data, ownScorers, withServers) : [];
  const suitesNotYet = notYetOfSuites(ownSuites);
  const levelsOf = (worker: unknown) => ({ top: spec.data, defaults: mapping(spec.data)?.workerDefaults, worker });
  const isAsShaped = spec.problems.length === 0 && ofWorkers.length === 0;
  const problems = [
    ...spec.problems,
    ...ofWorkers,
    ...notYet(spec.data, workers, { withServers }),
    ...(anyForeman ? [] : [...scorersNotYet, ...suitesNotYet]),
    ...(isAsShaped && !anyForeman ? workers.flatMap(({ name, settings }) => settledProblems(`workers/${name}`, levelsOf(settings))) : []),
  ];
  // The checks below read the files as OFS shapes them, so they wait until that is so. A factory that OFS lets go without workerDefaults, or a blueprint without its worker, start and stages, has a problem above.
  if (problems.length > 0) throw new FactoryError(folder, problems);

  const { name, repositories, workerDefaults = {}, blueprint } = spec.data as OfsFactory;
  if (blueprint === undefined) throw new FactoryError(folder, [`${SPEC}: it has no blueprint, so there are no steps to run`]);

  /** The effort in `harness`, or `inherited` where it doesn't have the key. OFS has null and an empty text clear what is inherited. */
  const effortOf = (harness: OfsModel["harness"], where: string, inherited: string): string => {
    if (harness === undefined || !Object.hasOwn(harness, "reasoningLevel")) return inherited;
    problems.push(...wrongEffort(harness, where));
    return harness.reasoningLevel ?? "";
  };
  const defaultEffort = effortOf(workerDefaults.harness, `${SPEC} workerDefaults`, "");
  problems.push(...unknownKeys(spec.data as OfsFactory, `${SPEC}: it`, `At the top, hive reads only ${listed(TOP_KEYS)}, flat or under ${OURS}, and only in a routine`));
  problems.push(...misplacedKeys(spec.data as OfsFactory, SPEC, "it", ROUTINE_KEYS));

  const agents: Record<string, Agent> = {};
  for (const { name: worker, settings: passed, prompt } of workers) {
    const settings = passed as OfsWorker;
    const harness = settings.harness?.type ?? workerDefaults.harness?.type ?? HARNESS;
    if (harness !== HARNESS) problems.push(`workers/${worker}: it runs on ${harness}, and hive can only run ${HARNESS}`);
    for (const { owner, name: repo } of settings.requiredRepos ?? []) {
      // Each by itself, since an owner can have a / in it.
      if (!repositories.some((has) => has.owner === owner && has.name === repo)) problems.push(`workers/${worker}: its requiredRepos has ${owner}/${repo}, which the factory's repositories doesn't have`);
    }
    const model = settings.harness?.model ?? settings.model ?? workerDefaults.harness?.model ?? workerDefaults.model ?? "";
    const effort = effortOf(settings.harness, `workers/${worker}`, defaultEffort);
    agents[worker] = { name: worker, description: settings.description ?? "", prompt: filled(prompt, `workers/${worker}/worker.md`, problems), model, effort, role: settings.workerRole ?? "custom", ...settled(levelsOf(settings)) };
  }
  const checkAgent = (worker: string, where: string) => {
    if (!Object.hasOwn(agents, worker)) problems.push(`${where}: there is no agent ${worker} in workers/`);
  };
  checkAgent(blueprint.worker, `${SPEC} blueprint`);
  if (!anyForeman) problems.push(...foremanProblems(Object.values(agents), blueprint.worker));

  const names = stagesIn(blueprint).map(({ name }) => name);
  const twice = new Set(names.filter((name, index) => names.indexOf(name) !== index));
  for (const name of twice) problems.push(`${SPEC} ${name}: more than one step has this name, and each needs one of its own, also inside a step`);

  const steps: Record<string, Step> = {};
  /** The scope that each step is in, by the step's name. */
  const scopeOf = new Map<string, Scope>();
  const innerLabels = new Set<string>();
  /** Adds what is wrong with the labels of the start that leads to `to`, which `where` names. */
  const checkLabels = (to: OfsEdges, where: string): void => {
    const starts = startEdges(to);
    const labels = starts.flatMap((edge) => {
      const label = settingOf(edge, LABEL);
      return label === undefined ? [] : [{ ...label, stage: edge.stage }];
    });
    const others = starts.length - labels.length;
    // The form that the start has its labels in, and the flat one when it has both or none.
    const as = labels.find((label) => label.as === LABEL)?.as ?? labels[0]?.as ?? LABEL;
    if (others !== 1) problems.push(`${where}: it needs exactly one edge without an ${as}, for a card with none of the labels, and has ${others}`);
    for (const { as, value, stage } of labels) {
      // OFS's schema lets a tool's own keys hold anything.
      if (typeof value !== "string" || value.trim() === "") problems.push(`${where}: the ${as} of its edge to ${stage} must be the name of a label`);
    }
  };
  /** Reads the steps of `scope` into `steps`, with those inside a step in its place, and adds what is wrong with them. */
  const readScope = (scope: Scope): void => {
    let isWhole = true; // Whether each edge and start of it leads to one of its steps.
    const { stages } = scope;
    const lost = (step: string, elsewhere: string): string => `it goes to ${step}, ${names.includes(step) ? elsewhere : "which isn't a step"}`;
    const starts = edges(scope.start.to);
    for (const { step } of starts) {
      if (Object.hasOwn(stages, step)) continue;
      isWhole = false;
      if (scope.name !== undefined) problems.push(`${SPEC} ${scope.name} start: ${lost(step, `which isn't a step right inside ${scope.name}`)}`); // The blueprint's own start is checked below.
    }
    for (const [name, stage] of Object.entries(stages)) {
      scopeOf.set(name, scope);
      const where = `${SPEC} ${name}`;
      checkAgent(stage.worker, where);
      for (const { step } of edges(stage.to)) {
        if (step === END || Object.hasOwn(stages, step)) continue;
        isWhole = false;
        problems.push(`${where}: ${lost(step, "which isn't a step beside it")}`);
      }
      if (isOuter(stage)) {
        problems.push(...unknownKeys(stage, `${where}: it`, "On a step with steps inside it, hive reads no key of its own"));
        // What misplacedKeys leaves out here, checkOuter has its own words for. It isn't called for a routine, where readWork refuses the whole step, so there those keys may go unnamed.
        problems.push(...misplacedKeys(stage, where, "it", [...LEAF_KEYS, PUSH]));
        problems.push(...misplacedKeys(stage.start, `${where} start`, "it"));
        for (const edge of startEdges(stage.start.to)) {
          problems.push(...unknownKeys(edge, `${where} start: its edge to ${edge.stage}`, `On an edge of a start inside a step, hive reads only ${listed(START_KEYS)}, flat or under ${OURS}`));
          problems.push(...misplacedKeys(edge, `${where} start`, `its edge to ${edge.stage}`, START_KEYS));
          const label = settingOf(edge, LABEL);
          if (label !== undefined) innerLabels.add(String(label.value));
        }
        if (!ofRoutine) checkOuter(name, stage, scope);
        readScope({ ...stage, name, around: scope });
      } else steps[name] = readStep(name, stage);
    }
    if (isWhole && !reachesEnd(stages, starts)) problems.push(scope.name === undefined ? `${SPEC} blueprint: no way leads from its start to ${END}` : `${SPEC} ${scope.name}: no way leads from its start to ${END} inside it`);
  };
  /** Adds what is wrong with a step of `scope` for having steps inside it. */
  const checkOuter = (name: string, stage: OuterStage, scope: Scope): void => {
    const where = `${SPEC} ${name}`;
    if (stage.worker === blueprint.worker) problems.push(`${where}: its worker is ${stage.worker}, the blueprint's own, which can't be the worker of a step with steps inside it`);
    else {
      for (let around: Scope | undefined = scope; around !== undefined; around = around.around) {
        if (around.worker !== stage.worker) continue;
        problems.push(`${where}: its worker is ${stage.worker}, which is that of ${around.name} around it too, and a step with steps inside it needs another worker than those around it`);
        break;
      }
    }
    // Refused rather than passed over, since no agent runs at it for them to hold for, and no one would be asked at its gates.
    const onLeaves = [...(Object.hasOwn(stage, "gates") ? ["gates"] : []), ...LEAF_KEYS.flatMap((key) => settingOf(stage, key)?.as ?? [])];
    problems.push(...onLeaves.map((key) => `${where}: it has steps inside it, so no agent runs at it: put its ${key} on a step inside it`));
    // No step can have it, so what takes its place is what goes on a step inside.
    if (Object.hasOwn(stage, "x-push")) problems.push(`${where}: x-push is gone: write x-may: edit on a step inside it in place of x-push: false, and take out x-push: true`);
    checkLabels(stage.start.to, `${where} start`);
  };
  /** The step called `stageName`, which has none inside it. Where a card goes from it, and what it is in, is settled once every step is read, so `next` and `within` are empty, and the way of `withoutApp` is only the stage's name. */
  const readStep = (stageName: string, stage: OfsStage): Step => {
    const where = `${SPEC} ${stageName}`;
    /** The stage's setting for `key`, or `without` when it has none. */
    const setting = (key: string, without: unknown): Setting => settingOf(stage, key) ?? { as: key, value: without };
    /** Whether the stage's setting for `key` is true. It is false without the key. */
    const isOn = (key: string): boolean => {
      const { as, value } = setting(key, false);
      if (typeof value !== "boolean") problems.push(`${where}: its ${as} must be true or false`);
      return value === true;
    };
    const ownModel = setting("x-model", null);
    const model = ownModel.value ?? agents[stage.worker]?.model ?? "";
    // OFS's schema lets a tool's own keys hold anything. An agent's model has passed it, and may be empty.
    if (ownModel.value != null && (typeof model !== "string" || model.trim() === "")) problems.push(`${where}: its ${ownModel.as} must be the name of a model`);
    const web = isOn("x-web");
    const subagents = isOn("x-subagents");
    const findings = isOn("x-findings");
    // Refused rather than ignored, since an x-push: false that went unread would let the step push.
    if (Object.hasOwn(stage, PUSH)) problems.push(`${where}: x-push is gone: write x-may: edit in place of x-push: false, and take out x-push: true`);
    problems.push(...unknownKeys(stage, `${where}: it`, `On a step, hive reads ${listed(STEP_KEYS)}, and outside a routine also ${listed(CARD_STEP_KEYS)}, each flat or under ${OURS}`));
    problems.push(...misplacedKeys(stage, where, "it", [...LEAF_KEYS, PUSH]));
    const isMain = stage.worker === blueprint.worker;
    const { as: asMay, value: may } = setting("x-may", isMain ? "change" : "read");
    if (!MAYS.includes(may as May)) problems.push(`${where}: its ${asMay} must be read, edit or change`);
    // Only the main agent may change files. A step of any other can only read, so more there would ask what can't be given.
    else if (!isMain && may !== "read") {
      problems.push(`${where}: its ${asMay} can only be read for a step of ${stage.worker}, since only ${blueprint.worker}, the blueprint's worker, may change files`);
    }
    const keepServices = isOn("x-keep-services");
    const noApp = settingOf(stage, "x-without-app");
    const withoutApp = typeof noApp?.value === "string" ? noApp.value : "";
    if (noApp !== undefined) {
      // END is no stage's name, since OFS keeps it for itself.
      if (withoutApp.trim() === "" || withoutApp === END) problems.push(`${where}: its ${noApp.as} must be the name of a stage that it leads to`);
      else if (!edges(stage.to).some(({ step }) => step === withoutApp)) problems.push(`${where}: its ${noApp.as} is ${JSON.stringify(withoutApp)}, and the step doesn't lead there`);
      if (Object.keys(stage.gates ?? {}).length > 0) problems.push(`${where}: it has ${noApp.as} and a gate, and a step that hive skips can't ask you`);
    }
    const card = settingOf(stage, "x-card");
    if (card !== undefined && (typeof card.value !== "string" || card.value.trim() === "")) problems.push(`${where}: its ${card.as} must be the name of a label`);
    const { as: asServices, value: named } = setting("x-services", undefined);
    const services = stepServices(named);
    if (services === null) problems.push(`${where}: its ${asServices} must be none, data, all or a list of service names`);
    const tests = settingOf(stage, "x-tests");
    if (tests !== undefined && tests.value !== TESTS_FIRST) problems.push(`${where}: its ${tests.as} can only be ${TESTS_FIRST}, not ${JSON.stringify(tests.value)}`);
    return {
      name: stageName,
      agent: stage.worker,
      model: String(model),
      web,
      subagents,
      may: MAYS.includes(may as May) ? (may as May) : "read",
      card: String(card?.value ?? ""),
      services: services ?? "none",
      keepServices,
      ...(noApp === undefined ? {} : { withoutApp: { stage: withoutApp, way: { step: withoutApp } } }),
      testsFirst: tests?.value === TESTS_FIRST,
      findings,
      prompt: readPrompt(folder, stage.prompt, where, problems),
      inputs: stage.inputs ?? "",
      outputs: stage.outputs ?? "",
      gates: Object.entries(stage.gates ?? {}).map(([gateName, gate]): Gate => {
        problems.push(...unknownKeys(gate, `${where}: its gate ${gateName}`, `On a gate, hive reads only ${listed(GATE_KEYS)}, flat or under ${OURS}, and not in a routine`));
        problems.push(...misplacedKeys(gate, where, `its gate ${gateName}`, GATE_KEYS));
        const read = { name: gateName, ...only(gate, "prompt", "outputs", "when") };
        const label = settingOf(gate, LABEL);
        if (label === undefined) return read;
        // OFS's schema lets a tool's own keys hold anything.
        if (typeof label.value === "string" && label.value.trim() !== "") return { ...read, label: label.value };
        problems.push(`${where}: the ${label.as} of its gate ${gateName} must be the name of a label`);
        return read;
      }),
      within: [],
      next: [],
    };
  };
  readScope(blueprint);

  for (const edge of startEdges(blueprint.start.to)) {
    if (!Object.hasOwn(blueprint.stages, edge.stage)) problems.push(`${SPEC} start: it goes to ${edge.stage}, which ${names.includes(edge.stage) ? "is a step inside another" : "isn't a step"}`);
    problems.push(...unknownKeys(edge, `${SPEC} start: its edge to ${edge.stage}`, `On an edge of the start, hive reads only ${listed(START_KEYS)}, flat or under ${OURS}, and not in a routine`));
    problems.push(...misplacedKeys(edge, `${SPEC} start`, `its edge to ${edge.stage}`, START_KEYS));
  }
  checkLabels(blueprint.start.to, `${SPEC} start`);

  // One that its schema refuses isn't as OFS shapes it, so only its own problems are told. Nor may one that extends another be, which gets as far as this only for a card under way.
  const whole = scorersNotYet.length > 0 ? [] : ownScorers.filter((scorer) => scorer.problems.length === 0);
  const scorerProblems = [...ofScorers, ...wrongScorers(whole, blueprint, Object.keys(agents))];
  const suiteProblems = [...ofSuites, ...wrongSuites(ownSuites, blueprint, Object.keys(agents))];
  if (!anyForeman) problems.push(...scorerProblems, ...suiteProblems);
  const areScorersRight = scorersNotYet.length === 0 && scorerProblems.length === 0;
  const areSuitesRight = suitesNotYet.length === 0 && suiteProblems.length === 0;

  if (problems.length > 0) throw new FactoryError(folder, problems);
  // With no problem, each edge leads to a step beside it, and each start has one edge without a label, but for a start inside a routine's step, which readWork refuses.
  for (const step of Object.values(steps)) {
    const scope = scopeOf.get(step.name)!;
    step.within = outersOf(scope);
    step.next = ways(scope, edges(scope.stages[step.name]!.to));
    if (step.withoutApp !== undefined) step.withoutApp.way = firstIn(scope, step.withoutApp.stage);
  }
  const { step: first, labelled = [] } = startOf(blueprint);
  return {
    name,
    repos: repositories.map((repo) => `${repo.owner}/${repo.name}`),
    mainAgent: blueprint.worker,
    agents,
    first,
    labelled,
    innerLabels: [...innerLabels],
    steps,
    scorers: areScorersRight ? whole.map((one) => scorerOf(one, (spec.data as OfsFactory).scorerDefaults?.model)) : [],
    suites: areSuitesRight ? ownSuites.map(suiteOf) : [],
  };
}

/** The suite that `file` has, once nothing is wrong with it. */
function suiteOf({ slug, settings, tasks: files }: SuiteFile): Suite {
  const suite = settings as OfsSuite;
  const { name, worker, stage, correctnessScorer, configurations = [], tasks = [] } = suite;
  return {
    slug,
    name,
    target: worker !== undefined ? { worker } : stage !== undefined ? { stage } : { scopeMode: "task" },
    scorerModel: correctnessScorer?.model ?? "",
    configurations: configurations.map(({ name, workers = [] }) => ({
      name,
      workers: workers.map(({ worker, model, harness }) => ({ worker, harness: harness?.type ?? HARNESS, model: harness?.model ?? model! })),
    })),
    stopBefore: (oursOf(suite, STOP_BEFORE) as string[] | undefined) ?? null,
    tasks: tasks.map((task) => taskOf(task, files!.find(({ file }) => file === `${task}.yaml`)!.settings as OfsTask)),
  };
}

function taskOf(slug: string, settings: OfsTask): Task {
  const { title, prompt, successCriteria, tags = [], startingRepoRefs } = settings;
  const { owner, repo, commit } = startingFrom(startingRepoRefs![0]!);
  const text = (key: string) => (oursOf(settings, key) as string | undefined) ?? "";
  return { slug, title, prompt, successCriteria, tags, repo: { owner, repo, commit }, card: text("card"), run: text("run"), merged: text("merged"), labels: (oursOf(settings, "labels") as string[] | undefined) ?? [] };
}

/** What `ref`, an entry of a task's `startingRepoRefs`, names. `on` is the host of the short form, `<host>:<owner>/<repo>@<commit>`, and the `codeForge` of the other one. */
function startingFrom(ref: OfsRepoRef): { on: string; owner: string; repo: string; commit: string } {
  if (typeof ref !== "string") return { on: ref.codeForge, owner: ref.owner, repo: ref.repo, commit: ref.ref };
  const [, on, owner, repo, commit] = /^([^:]+):(.+)\/([^/]+)@([^@]+)$/.exec(ref)!; // Its schema has passed it.
  return { on: on!, owner: owner!, repo: repo!, commit: commit! };
}

/** What `from`, a suite or a task whose OURS has nothing wrong, has there for `key`. */
function oursOf(from: { [OURS]?: unknown }, key: string): unknown {
  return mapping(from[OURS])?.[key];
}

/** What is wrong with `suites` by the rules of OFS that no schema checks, and with hive's own keys in them. A file that its schema refuses isn't as OFS shapes it, so nothing more is told of what is in it. `agents` are the names of the factory's workers. */
function wrongSuites(suites: SuiteFile[], blueprint: NonNullable<OfsFactory["blueprint"]>, agents: string[]): string[] {
  const steps = stagesIn(blueprint).map(({ name }) => name);
  const firstOf = new Map<string, string>();
  return suites.flatMap(({ slug, settings, problems: ofSchema, tasks }) => {
    const at = `benchmarks/${slug}`;
    const ofTasks = (tasks ?? []).flatMap((task) => (isChecked(task) ? wrongKeys(task.settings as OfsTask, TASK_KEYS, `${at}/tasks/${slugOf(task)}`) : []));
    if (ofSchema.length > 0) return ofTasks;
    const suite = settings as OfsSuite;
    const { name, worker, stage, configurations = [], tasks: named = [] } = suite;
    const problems: string[] = [];
    const first = firstOf.get(name);
    if (first === undefined) firstOf.set(name, slug);
    else problems.push(`its name ${name} is that of benchmarks/${first} too`);
    if (worker !== undefined && !agents.includes(worker)) problems.push(`its worker ${worker} isn't there`);
    if (stage !== undefined && !steps.includes(stage)) problems.push(`its stage ${stage} is no step of the blueprint`);
    const names = configurations.map(({ name }) => name);
    for (const name of new Set(names.filter((name, index) => names.indexOf(name) !== index))) problems.push(`its configuration ${name} is there twice`);
    for (const { name, workers = [] } of configurations) {
      for (const { worker } of workers) if (!agents.includes(worker)) problems.push(`its configuration ${name} names the worker ${worker}, which isn't there`);
    }
    if (tasks !== null) {
      // Against the names that are there, and not by a path, since a slug can hold `../`.
      const files = tasks.map(({ file }) => file);
      const wanted = named.map((task) => `${task}.yaml`);
      for (const task of named) if (!files.includes(`${task}.yaml`)) problems.push(`its task ${task} has no file tasks/${task}.yaml`);
      for (const file of files) if (!wanted.includes(file)) problems.push(`tasks/${file} isn't in its tasks`);
    }
    const ofKeys = wrongKeys(suite, SUITE_KEYS, at);
    const before = ofKeys.length > 0 ? [] : ((oursOf(suite, STOP_BEFORE) as string[] | undefined) ?? []);
    const lost = before.filter((step) => !steps.includes(step)).map((step) => `x-hive.${STOP_BEFORE} names ${step}, which is no step of the blueprint`);
    return [...[...new Set([...problems, ...lost])].map((problem) => `${at}: ${problem}`), ...ofKeys, ...ofTasks];
  });
}

/** One of hive's own keys in the OURS of a suite or a task, which has no flat form: what it has to be, for a problem to say, and whether a value is that. */
type OwnKeys = Record<string, { what: string; is: (value: unknown) => boolean }>;

const isString = (value: unknown): value is string => typeof value === "string";
const areStrings = (value: unknown): boolean => Array.isArray(value) && value.every(isString);

const STOP_BEFORE = "stop-before";
const SUITE_KEYS: OwnKeys = { [STOP_BEFORE]: { what: "a list of step names", is: areStrings } };
const TASK_KEYS: OwnKeys = {
  card: { what: "an issue's name, such as LAB-123", is: (value) => isString(value) && /^[a-z]\w*-\d+$/i.test(value) },
  run: { what: "a time in ISO 8601, such as 2026-12-01T09:30:00Z", is: isTime },
  merged: { what: "a 40-character commit", is: (value) => isString(value) && /^[0-9a-f]{40}$/i.test(value) },
  labels: { what: "a list of strings", is: areStrings },
};

/** Whether `value` is a time in ISO 8601 that means the same on any computer: a day that there is, a time, and `Z` or an offset. */
function isTime(value: unknown): boolean {
  const [, day] = (isString(value) && /^(\d{4}-\d\d-\d\d)T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.exec(value)) || [];
  if (day === undefined || Number.isNaN(Date.parse(value as string))) return false;
  return new Date(`${day}T00:00:00Z`).toISOString().startsWith(day); // Date.parse takes February 30 for March 2.
}

/** A problem for the OURS of `from`, a suite or a task called `at`, when it is no mapping, for each key in it that isn't one of `keys`, and for each that has the wrong form. */
function wrongKeys(from: { [OURS]?: unknown }, keys: OwnKeys, at: string): string[] {
  if (!Object.hasOwn(from, OURS)) return [];
  const ours = mapping(from[OURS]);
  if (ours === null) return [`${at}: its ${OURS} must be a mapping`];
  return Object.entries(ours).flatMap(([key, value]) => {
    if (!Object.hasOwn(keys, key)) return [`${at}: ${OURS} has ${key}, which hive doesn't know`];
    return keys[key]!.is(value) ? [] : [`${at}: ${OURS}.${key} isn't ${keys[key]!.what}`];
  });
}

/** The scorer that `file` has, once nothing is wrong with it. It runs on `byDefault`, the model of scorerDefaults, when it has none of its own. */
function scorerOf({ settings, rubric }: ScorerFile, byDefault = ""): Scorer {
  const { name, stages, workers, labels, passingScore, samplingRate = 100, model = byDefault } = settings as OfsScorer;
  return {
    name,
    target: stages !== undefined ? { stages } : workers !== undefined ? { workers } : { scopeMode: "task" },
    labels: labels.map(({ value, score, description }) => ({ value, score, ...(description == null ? {} : { description }) })),
    passingScore,
    samplingRate,
    model,
    rubric,
  };
}

/** What is wrong with `scorers`, which their schema passes, by the rules of OFS that no schema checks. `agents` are the names of the factory's workers. */
function wrongScorers(scorers: ScorerFile[], blueprint: NonNullable<OfsFactory["blueprint"]>, agents: string[]): string[] {
  const stagesByName = new Map(stagesIn(blueprint).map(({ name, stage }) => [name, stage]));
  const firstOf = new Map<string, string>();
  return scorers.flatMap(({ slug, settings, rubric }) => {
    const { name, stages = [], workers = [], labels, passingScore } = settings as OfsScorer;
    const problems: string[] = [];
    const first = firstOf.get(name);
    if (first === undefined) firstOf.set(name, slug);
    else problems.push(`its name ${name} is that of scorers/${first} too, and each scorer needs one of its own`);
    const values = labels.map(({ value }) => value);
    for (const value of new Set(values.filter((value, index) => values.indexOf(value) !== index))) problems.push(`more than one of its labels has the value ${value}`);
    if (!labels.some(({ score }) => score >= passingScore)) problems.push(`none of its labels has a score at or above its passingScore, ${passingScore}`);
    if (!labels.some(({ score }) => score < passingScore)) problems.push(`none of its labels has a score below its passingScore, ${passingScore}`);
    if (rubric === "") problems.push("it has no rubric below its settings");
    for (const name of stages) {
      const stage = stagesByName.get(name);
      if (stage === undefined) problems.push(`its stages has ${name}, which isn't a step`);
      else if (Object.hasOwn(stage, "stages")) {
        const inside = stagesIn(stage).filter((inner) => !Object.hasOwn(inner.stage, "stages")).map((inner) => inner.name);
        problems.push(`its stages has ${name}, which has steps inside it, so no agent runs at it: name the steps inside it, ${listed(inside)}`);
      }
    }
    for (const worker of workers) if (!agents.includes(worker)) problems.push(`its workers has ${worker}, and there is no agent ${worker} in workers/`);
    return problems.map((problem) => `scorers/${slug}: ${problem}`);
  });
}

/** What is wrong with the foreman of a factory with `agents`, whose blueprint has `worker` as its own: OFS has exactly one, and that is the blueprint's worker. A `worker` that isn't one of `agents` is told already. */
function foremanProblems(agents: Agent[], worker: string): string[] {
  const foremen = agents.filter(({ role }) => role === FOREMAN_ROLE).map(({ name }) => name).sort();
  const [foreman] = foremen;
  if (foreman === undefined) return [`${SPEC}: no worker is the foreman, and one has to have workerRole: ${FOREMAN_ROLE}`];
  if (foremen.length > 1) return [`${SPEC}: it has ${foremen.length} foremen, ${listed(foremen)}, and can have only one`];
  if (worker === foreman || !agents.some(({ name }) => name === worker)) return [];
  return [`${SPEC} blueprint: its worker ${worker} isn't the foreman, which is ${foreman}`];
}

/** The steps of the blueprint itself, or those inside one of its steps, with where a card starts among them. */
interface Scope {
  worker: string;
  start: { to: OfsEdges };
  stages: Record<string, OfsStage>;
  /** The step that they are inside. The blueprint's own have none. */
  name?: string;
  /** The scope that this step is in. */
  around?: Scope;
}

/** Whether a card that starts at one of `starts` can come to an edge of `stages` to END. */
function reachesEnd(stages: Record<string, OfsStage>, starts: Next[]): boolean {
  const reached = new Set(starts.map(({ step }) => step));
  for (const name of reached) {
    if (name === END) return true;
    for (const { step } of edges(stages[name]!.to)) reached.add(step); // A set goes on to what is added on the way.
  }
  return false;
}

/** Where a card comes to when it goes to the step called `name` of `scope`: that one, or where the start inside it leads, at any depth. */
function firstIn(scope: Scope, name: string): Next {
  const stage = scope.stages[name]!;
  return isOuter(stage) ? startOf({ ...stage, name, around: scope }) : { step: name };
}

/** The step that a card with no labels comes to when it starts at the stage called `name` of `blueprint`, at any depth: that one, or where the start inside it leads. It is null when there is no such stage. `blueprint` is that of a factory that readFactory has read with no problem. */
export function stepAt(blueprint: unknown, name: string): string | null {
  const find = (scope: Scope): string | null => {
    if (Object.hasOwn(scope.stages, name)) return firstIn(scope, name).step;
    for (const [outer, stage] of Object.entries(scope.stages)) {
      const step = isOuter(stage) ? find({ ...stage, name: outer, around: scope }) : null;
      if (step !== null) return step;
    }
    return null;
  };
  return find(blueprint as Scope);
}

/** Where the start of `scope` leads, with a card's labels in the order of its edges, and the edge without one last. A labelled edge to a step whose own start has labels gives a way for each of those, which needs them both. */
function startOf(scope: Scope): Next {
  const starts = startEdges(scope.start.to);
  const other = starts.find((edge) => settingOf(edge, LABEL) === undefined) ?? starts[0]!; // There is one, but for what readWork refuses.
  const ways = [...starts.filter((edge) => edge !== other), other].flatMap((edge): Labelled[] => {
    const own = edge === other ? [] : [String(settingOf(edge, LABEL)?.value)];
    const { step, labelled = [] } = firstIn(scope, edge.stage);
    return [...labelled, { labels: [], step }].map((way) => ({ labels: [...new Set([...own, ...way.labels])], step: way.step }));
  });
  // No card gets as far as a way whose labels include all of those of an earlier one.
  const open = ways.filter(({ labels }, index) => !ways.slice(0, index).some((earlier) => earlier.labels.every((label) => labels.includes(label))));
  const labelled = open.slice(0, -1);
  return { step: open.at(-1)!.step, ...(labelled.length === 0 ? {} : { labelled }) };
}

/** Where a card goes by `next`, the edges of a step of `scope`: each to a step that has none inside it, and one to the end of the steps inside a step by that step's own edges. */
function ways(scope: Scope, next: Next[]): Next[] {
  return next.flatMap(({ step, when }): Next[] => {
    if (step !== END) return [way(firstIn(scope, step), when)];
    if (scope.name === undefined) return [way({ step: END }, when)];
    const { name, around } = scope;
    return ways(around!, edges(around!.stages[name]!.to)).map((outer) => ({ ...way(outer, joined(when, outer.when)), leaves: [name, ...(outer.leaves ?? [])] }));
  });
}

/** The steps that the steps of `scope` are inside, from the innermost out. */
function outersOf({ name, worker, around }: Scope): Outer[] {
  return name === undefined ? [] : [{ name, worker }, ...outersOf(around!)];
}

/** The name of the step that `step` is right inside, when its agent is that one's worker, which carries its session on from step to step there. */
export function sharedWithin({ agent, within: [outer] }: Step): string | undefined {
  return outer?.worker === agent ? outer.name : undefined;
}

/** The way to where `to` leads, taken `when`. */
function way({ step, labelled }: Next, when: string | undefined): Next {
  return { step, ...(labelled === undefined ? {} : { labelled }), ...(when === undefined ? {} : { when }) };
}

/** When a card goes by an edge with `inner` and then by one with `outer`, as one text for the agent that chooses. */
function joined(inner: string | undefined, outer: string | undefined): string | undefined {
  if (inner === undefined || outer === undefined) return inner ?? outer;
  const first = inner.trimEnd();
  return `${first}${/[.!?]$/.test(first) ? "" : "."} And: ${outer}`;
}

/** A factory as a graph: its steps, the ways a card comes in, and where it can go from each step. */
export interface FactoryGraph {
  name: string;
  /** In the factory's order. */
  steps: GraphStep[];
  /** The labelled starts in the factory's order, then the first step, which has no label. */
  starts: { step: string; label?: string }[];
  /** Each step's next, in order. `to` is END for the end. One with a `label` is only for a card with it, and comes before the one for any other card. */
  edges: { from: string; to: string; label?: string; when?: string }[];
}

interface GraphStep {
  name: string;
  agent: string;
  /** Whether its agent is the main one, which carries its session on. Otherwise it gets a fresh session, unless `sharedWithin` is there. */
  main: boolean;
  /** The step around it within which its agent carries its session on, when it does. */
  sharedWithin?: string;
  model: string;
  web: boolean;
  may: May;
  /** The label of the cards it gives, or empty for none. */
  card: string;
  /** The repo's services that are up while it runs. */
  services: StepServices;
  gates: Gate[];
}

/** The graph of `factory`, made from it alone. */
export function graphOf(factory: Factory): FactoryGraph {
  const steps = Object.values(factory.steps);
  return {
    name: factory.name,
    steps: steps.map((step) => {
      const { name, agent, model, web, may, card, services, gates } = step;
      const shared = sharedWithin(step);
      return {
        name,
        agent,
        main: agent === factory.mainAgent,
        ...(shared === undefined ? {} : { sharedWithin: shared }),
        model,
        web,
        may,
        card,
        services,
        gates: gates.map(({ name: gate, prompt, outputs, when, label }) => ({ name: gate, prompt, outputs, ...(when === undefined ? {} : { when }), ...(label === undefined ? {} : { label }) })),
      };
    }),
    starts: [...factory.labelled.map(({ step, labels }) => ({ step, label: allOf(labels) })), { step: factory.first }],
    edges: steps.flatMap(({ name, next }) =>
      next.flatMap(({ step, labelled = [], when }) => {
        const more = when === undefined ? {} : { when };
        return [...labelled.map((way) => ({ from: name, to: way.step, label: allOf(way.labels), ...more })), { from: name, to: step, ...more }];
      }),
    ),
  };
}

/** Words that Mermaid reads as its own, or that the flowchart uses for the start and the end, so no step's node has them as its id. */
const NOT_IDS = new Set(["start", "done", "end", "graph", "flowchart", "subgraph", "style", "class", "classDef", "click", "linkStyle", "direction", "default"]);

/** The graph as a Mermaid flowchart, one edge to a line: the ways in, then each step's edges. */
export function mermaid(graph: FactoryGraph): string {
  const nodes = new Map<string, string>([[END, "done"]]);
  graph.steps.forEach(({ name }, index) => {
    // A made id is step<i>, so a step named like one gets one too, and none clash.
    const plain = /^[A-Za-z][A-Za-z0-9_]*$/.test(name) && !NOT_IDS.has(name) && !/^step\d+$/.test(name);
    nodes.set(name, plain ? name : `step${index + 1}["${quoted(name)}"]`);
  });
  const drawn = new Set<string>();
  const node = (id: string, shape: string): string => {
    if (drawn.has(id)) return id;
    drawn.add(id);
    return shape;
  };
  const step = (name: string): string => (name === END ? node("done", "done((end))") : nodes.get(name)!);
  const edge = (from: string, to: string, label?: string): string => `  ${from} -->${label === undefined ? "" : `|"${quoted(label)}"|`} ${to}`;
  return [
    "flowchart LR",
    ...graph.starts.map(({ step: to, label }) => edge(node("start", "start((start))"), step(to), label ?? "any other card")),
    ...graph.edges.map(({ from, to, label, when }) => edge(step(from), step(to), label === undefined || when === undefined ? (label ?? when) : `${label} · ${when}`)),
  ].join("\n");
}

/** Text that can stand inside a Mermaid label's quotes, on one line. */
function quoted(text: string): string {
  return text.replaceAll('"', "#quot;").replace(/\s+/g, " ").trim();
}

/** A task that ends in a report. Its spec is a factory's, with one step. */
export interface Routine {
  /** The name of its folder, which it is run by. */
  name: string;
  /** What it does, for the list of routines. */
  description: string;
  /** Its one step. */
  step: Step;
  /** The agent that does the step. */
  agent: Agent;
  /** How many of the repo's merged pull requests hive gives its agent, as files, before it starts. 0 when it gives none. */
  pulls: number;
  /** Over how many days hive gives its agent the repo's runs of the tests, as a file, before it starts. 0 when it gives none. */
  uses: number;
}

/** Reads the routine in `folder`, or throws a FactoryError that lists every problem it has. As readFactory does, it refuses every `extends` and doesn't look at import files, so a routine that may import something is read with readOwnRoutine, in src/routine/routine.ts. */
export function readRoutine(folder: string): Routine {
  const { data, problems } = readSpec(folder);
  if (problems.length > 0) throw new FactoryError(folder, problems);
  const spec = data as OfsFactory;
  if (Object.hasOwn(spec, TEST_RUNS)) problems.push(`${SPEC}: ${TEST_RUNS} is gone, and the prompt of its step says how many runs of the tests to make`);
  /** The number that the spec has for `key`, or 0 without it. */
  const numberOf = (key: string, most: number): number => {
    const setting = settingOf(spec, key);
    if (setting === undefined) return 0;
    const { as, value } = setting;
    if (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= most) return value;
    problems.push(`${SPEC}: its ${as} must be a whole number from 1 to ${most}`);
    return 0;
  };
  const pulls = numberOf(PULLS, MOST_PULLS);
  const uses = numberOf(USES, MOST_USES);
  const work = readWork(folder, spec, problems);
  if (work === null || problems.length > 0) throw new FactoryError(folder, problems);
  return { name: path.basename(folder), description: spec.description?.trim() ?? "", ...work, pulls, uses };
}

/** The one step of the routine in `folder` and its agent, or null when its spec can't be read as a factory's. Why hive can't run it is added to `problems`. */
function readWork(folder: string, spec: OfsFactory, problems: string[]): Pick<Routine, "step" | "agent"> | null {
  const stages = stagesIn(spec.blueprint);
  const outer = stages.filter(({ stage }) => Object.hasOwn(stage, "stages"));
  problems.push(...outer.map(({ name }) => `${SPEC} ${name}: it has steps inside it, and hive runs only one step, with none inside it, in a routine`));
  // Before readFactory, whose problem with such a key's value would alone have its author mend a key that does nothing. That is still so for a routine that imports something, or whose own folder has a skill, an automation with any problem but the step that its stage names, a file such as a runner that breaks its schema, an override in place of an automation, a runner, a scorer or a router, or one of these that can't be read, since `expanded` refuses it with what readFactory finds, or with that skill, automation, file or override, before this reads it. The blueprint has passed only its schema here, so one that extends another has no start and no stages.
  const { start }: Partial<NonNullable<OfsFactory["blueprint"]>> = spec.blueprint ?? {};
  for (const { name, stage } of stages) {
    for (const as of CARD_KEYS.flatMap((key) => settingOf(stage, key)?.as ?? [])) problems.push(`${SPEC} ${name}: it has ${as}, which does nothing in a routine`);
  }
  for (const edge of Array.isArray(start?.to) ? start.to : []) {
    const label = settingOf(edge, LABEL);
    if (label !== undefined) problems.push(`${SPEC} start: its edge to ${edge.stage} has ${label.as}, which does nothing in a routine`);
  }
  let factory: Factory;
  try {
    factory = readFactory(folder, { ofRoutine: true });
  } catch (error) {
    if (!(error instanceof FactoryError)) throw error;
    problems.push(...error.problems);
    return null;
  }
  if (factory.repos.length > 0) problems.push(`${SPEC}: it has repositories, and a routine works in the repo that it is started in`);
  if (outer.length > 0) return null; // What is below looks its step up beside the blueprint's own.
  const steps = Object.values(factory.steps);
  if (steps.length > 1) problems.push(`${SPEC}: it has ${steps.length} steps, and hive runs only one in a routine`);
  const step = steps[0]!; // The start leads to one, so there is one.
  if (step.gates.length > 0) problems.push(`${SPEC} ${step.name}: it has a gate, and no one is asked anything in a routine`);
  const stage = spec.blueprint!.stages[step.name]!;
  if (step.web) problems.push(`${SPEC} ${step.name}: it has ${settingOf(stage, "x-web")!.as}, and a routine's agent can't use the web`);
  // The step's own may is that of a card's step, also without the key, so the spec says whether the key is there.
  const may = settingOf(stage, "x-may");
  if (may !== undefined) problems.push(`${SPEC} ${step.name}: it has ${may.as}, and what a routine's agent may do is fixed`);
  return { step, agent: factory.agents[step.agent]! };
}

/** The step that a card with `labels` starts at. */
export function firstStep({ first, labelled }: Factory, labels: string[]): string {
  return stepFor({ step: first, labelled }, labels);
}

/** The step that a card with `labels` goes to by one way: the first in `labelled` whose labels it has, or else `step`. */
export function stepFor({ step, labelled = [] }: Next, labels: string[]): string {
  return labelled.find((way) => way.labels.every((label) => labels.includes(label)))?.step ?? step;
}

/** The labels of one way, which a card needs all of, as people read them. */
export function allOf(labels: string[]): string {
  return labels.join(" and ");
}

/** Those of `labels` that a gate of the factory or the start inside a step asks for, in the order of `labels`, each once. */
export function keptLabels({ steps, innerLabels }: Factory, labels: string[]): string[] {
  const named = new Set([...innerLabels, ...Object.values(steps).flatMap(({ gates }) => gates.flatMap(({ label }) => (label === undefined ? [] : [label])))]);
  return [...new Set(labels.filter((label) => named.has(label)))];
}

// The files

export const SPEC = "factory.yaml";
const EXTENDS = "it extends a shared blueprint, which hive can't read yet";
/** The one harness, OFS's word for the program an agent runs in, that the engine can start. */
const HARNESS = "claude-code";
/** What a `reasoningLevel` can be, in the order that a refusal names them: the levels that `claude --effort` takes, but for `ultracode`, which is more than a level. */
const EFFORTS = ["low", "medium", "high", "xhigh", "max"];

/** A problem, as of `where`, when `harness` has a `reasoningLevel` that hive can't give. One that is no text is left to the schema's problem. */
export function wrongEffort(harness: unknown, where: string): string[] {
  const effort = mapping(harness)?.reasoningLevel;
  if (typeof effort !== "string" || effort === "" || EFFORTS.includes(effort)) return [];
  return [`${where}: its reasoningLevel is ${JSON.stringify(effort)}, and hive can only give ${EFFORTS.slice(0, -1).join(", ")} or ${EFFORTS.at(-1)}`];
}

/** The factory.yaml in `folder`, read once, with `reader`, and what its schema and hive's version of it refuse. */
export function readSpec(folder: string, reader: Reader = readFile): { data: unknown; problems: string[] } {
  const bytes = reader(path.join(folder, SPEC));
  if (bytes === null) return { data: undefined, problems: [`${SPEC}: there isn't one in ${folder}`] };
  if ("why" in bytes) return { data: undefined, problems: [`${SPEC}: it can't be read: ${bytes.why}`] };
  const read = readYaml(bytes.toString(), SPEC, "factory.schema.json");
  const version = mapping(read.data);
  if (version === null || !Object.hasOwn(version, "schemaVersion") || version.schemaVersion === SCHEMA_VERSION) return read;
  // One problem that says what to do, in place of what the schema says of the version.
  const at = `${SPEC} schemaVersion:`;
  const problem = `${SPEC}: its schemaVersion is ${JSON.stringify(version.schemaVersion)}, and hive reads only "${SCHEMA_VERSION}", so change it to "${SCHEMA_VERSION}"`;
  return { data: read.data, problems: [problem, ...read.problems.filter((one) => !one.startsWith(at))] };
}

/** A worker of a factory, as its worker.md has it. */
export interface Worker {
  name: string;
  /** An OfsWorker when there are no problems, and undefined when the file can't be read, lacks one of its two lines of `---`, or has settings that aren't YAML. */
  settings: unknown;
  prompt: string;
  problems: string[];
}

/** Each agent is a folder in workers/, whose worker.md, read once, with `reader`, has OFS's settings at the top and its prompt below them. `workers` is null when workers/ itself can't be read. `problems` says why, or has those of every worker, and then one for each folder in a workers/@<alias>, where OFS has a factory override a worker of an import. */
export function readWorkers(folder: string, reader: Reader = readFile): { workers: Worker[] | null; problems: string[] } {
  const all = path.join(folder, "workers");
  let names: string[];
  try {
    names = readdirSync(all);
  } catch (error) {
    return isMissing(all, error) ? { workers: [], problems: [] } : { workers: null, problems: [`workers: it can't be read: ${(error as Error).message}`] };
  }
  const workers = names.flatMap((name): Worker[] => {
    const file = `workers/${name}/worker.md`;
    const bytes = reader(path.join(folder, file));
    if (bytes === null) return [];
    if ("why" in bytes) return [{ name, settings: undefined, prompt: "", problems: [`${file}: it can't be read: ${bytes.why}`] }];
    const parts = splitTop(bytes.toString());
    if (parts === null) return [{ name, settings: undefined, prompt: "", problems: [`${file}: it must start with a line of --- and have a second one that ends its settings`] }];
    const { data, problems } = readYaml(parts.top, file, "worker.schema.json");
    return [{ name, settings: data, prompt: parts.prompt.trim(), problems }];
  });
  const overrides = names.filter(isAlias).sort().flatMap((name) => {
    const at = `workers/${name}`;
    const problems = workers.find((worker) => worker.name === name)?.problems ?? [];
    return workerOverrides(folder, at, problems.some((problem) => problem.startsWith(`${at}/worker.md: it can't be read:`)));
  });
  return { workers, problems: [...workers.flatMap(({ problems }) => problems), ...overrides] };
}

/** A scorer of a factory, as its scorer.md has it. */
interface ScorerFile {
  /** The name of its folder. */
  slug: string;
  /** An OfsScorer when there are no problems and it doesn't extend another, and undefined when the file can't be read or has settings that aren't YAML. */
  settings: unknown;
  /** The text below the settings, as it is, since OFS has no parameters there. */
  rubric: string;
  problems: string[];
}

/** The names in the folder `at` of the factory in `folder`, in order, or null with the problem that it can't be read. A file in its place has none and no problem: in an expanded factory it is a prompt of an import's, and in a factory's own folder expand.ts tells of it. */
function listedIn(folder: string, at: string): { names: string[] | null; problems: string[] } {
  const all = path.join(folder, at);
  try {
    return { names: readdirSync(all).sort(), problems: [] };
  } catch (error) {
    const isNone = (error as NodeJS.ErrnoException).code === "ENOTDIR" || isMissing(all, error);
    return isNone ? { names: [], problems: [] } : { names: null, problems: [`${at}: it can't be read: ${(error as Error).message}`] };
  }
}

/** Each scorer is a folder in scorers/, in the order of their names, whose scorer.md, read once, with `reader`, has OFS's settings at the top and its rubric below them. `problems` has why scorers/ can't be read, or those of every scorer, which are of reading it and of its schema alone. A folder of overrides, called `@<alias>`, is left to what refuses those. */
export function readScorers(folder: string, reader: Reader = readFile): { scorers: ScorerFile[]; problems: string[] } {
  const { names, problems: ofFolder } = listedIn(folder, "scorers");
  if (names === null) return { scorers: [], problems: ofFolder };
  const scorers = names.filter((name) => !isAlias(name)).flatMap((slug): ScorerFile[] => {
    const file = `scorers/${slug}/scorer.md`;
    const bytes = reader(path.join(folder, file));
    if (bytes === null) return [];
    if ("why" in bytes) return [{ slug, settings: undefined, rubric: "", problems: [`${file}: it can't be read: ${bytes.why}`] }];
    const { top, prompt } = splitTop(bytes.toString()) ?? { top: "", prompt: "" }; // With no settings, the schema says what is missing.
    const { data, problems } = readYaml(top, file, "scorer.schema.json");
    return [{ slug, settings: data, rubric: prompt.trim(), problems }];
  });
  return { scorers, problems: scorers.flatMap(({ problems }) => problems) };
}

/** A benchmark suite of a factory, as its suite.yaml has it, with the files of its tasks. */
interface SuiteFile {
  /** The name of its folder. */
  slug: string;
  /** An OfsSuite when there are no problems, and undefined when the file can't be read or isn't YAML. */
  settings: unknown;
  /** Each file in its tasks/ that ends in .yaml or .yml, whether the suite names it or not, or null when tasks/ can't be read. */
  tasks: TaskFile[] | null;
  /** Those of the suite.yaml alone. */
  problems: string[];
}

interface TaskFile {
  /** Its name in tasks/. */
  file: string;
  /** An OfsTask when there are no problems, and undefined as for a suite. */
  settings: unknown;
  problems: string[];
}

/** The slug that a suite names `task` by. */
const slugOf = ({ file }: TaskFile): string => file.slice(0, -".yaml".length);

/** Whether what is in `task` is held to more than its schema, which has passed it. In OFS a task's file ends in .yaml, so one in .yml is no task, and is told as a file that its suite doesn't name. */
const isChecked = ({ file, problems }: TaskFile): boolean => problems.length === 0 && file.endsWith(".yaml");

/** Each suite is a folder in benchmarks/ that has a suite.yaml, in the order of their names. That file and those of its tasks are read once, with `reader`, also a task's that the suite doesn't name, so that an expanded factory has it too and is refused for it. `problems` has why a folder can't be read, and those of every file, which are of reading it and of its schema alone. */
export function readSuites(folder: string, reader: Reader = readFile): { suites: SuiteFile[]; problems: string[] } {
  /** The file at `at`, or null when it isn't there. */
  const read = (at: string, schema: string): { settings: unknown; problems: string[] } | null => {
    const bytes = reader(path.join(folder, at));
    if (bytes === null) return null;
    if ("why" in bytes) return { settings: undefined, problems: [`${at}: it can't be read: ${bytes.why}`] };
    const { data, problems } = readYaml(bytes.toString(), at, schema);
    return { settings: data, problems };
  };
  const { names, problems } = listedIn(folder, "benchmarks");
  const suites = (names ?? []).flatMap((slug): SuiteFile[] => {
    const at = `benchmarks/${slug}`;
    const suite = read(`${at}/suite.yaml`, "benchmark-suite.schema.json");
    if (suite === null) return [];
    const inTasks = listedIn(folder, `${at}/tasks`);
    const tasks = inTasks.names?.filter((name) => /.\.ya?ml$/s.test(name)).flatMap((file): TaskFile[] => {
      const task = read(`${at}/tasks/${file}`, "benchmark-task.schema.json");
      return task === null ? [] : [{ file, ...task }];
    });
    problems.push(...suite.problems, ...inTasks.problems, ...(tasks ?? []).flatMap((task) => task.problems));
    return [{ slug, ...suite, tasks: tasks ?? null }];
  });
  return { suites, problems };
}

/** A problem for each folder in `at`, such as `workers/@base`, and for what can't be read there. With `isTold`, its worker.md has the problem that it can't be read, most likely for the same reason, so what can't be read has none here. */
function workerOverrides(folder: string, at: string, isTold: boolean): string[] {
  const unread = (file: string, why: string) => (isTold ? [] : [`${file}: it can't be read: ${why}`]);
  const names = namesIn(path.join(folder, at));
  if ("why" in names) return unread(at, names.why);
  return names.flatMap((name) => {
    const file = `${at}/${name}`;
    if (isTold && name === "worker.md") return [];
    try {
      if (!statSync(path.join(folder, file)).isDirectory()) return [];
    } catch (error) {
      return unread(file, (error as Error).message);
    }
    return [`${overridesInPlace(file, "worker")}. Write workers/${name}/worker.md with extends: ${path.basename(at).slice(1)}/${name}`];
  });
}

/** Whether `name`, in a folder such as workers/, is that of the folder that OFS has for overrides of what an import file brings, which is `@` and the import's alias. */
export function isAlias(name: string): boolean {
  return name.startsWith("@");
}

/** The problem of `file`, which overrides a part of an import, of `kind`, at its path in OFS, as in workers/@<alias>/<name>. */
export function overridesInPlace(file: string, kind: string): string {
  return `${file}: it overrides an imported ${kind} in place, which hive can't read yet`;
}

/** Splits `text`, of a file such as a worker.md, into the settings at its top, as YAML, and the prompt below them. It is null when `text` doesn't start with a line of `---`, or has no second one to end the settings. */
export function splitTop(text: string): { top: string; prompt: string } | null {
  const parts = /^---\r?\n([\s\S]*?\r?\n)?---(?:\r?\n([\s\S]*))?$/.exec(text);
  if (parts === null) return null;
  const [, top = "", prompt = ""] = parts;
  return { top, prompt };
}

/** `text`, a prompt, with the default of each parameter that it declares in its place. What is wrong with its declarations is added to `problems`, as of `where`, but for what is there already, since two steps can share a file. */
function filled(text: string, where: string, problems: string[]): string {
  const { pieces, problems: found } = readParameters(text);
  for (const problem of found.map((one) => `${where}: ${one}`)) if (!problems.includes(problem)) problems.push(problem);
  return filledWith(pieces).trim();
}

/** A step's prompt is either written in the spec or in a file of the factory's. */
function readPrompt(folder: string, prompt: OfsStage["prompt"], where: string, problems: string[]): string {
  if (prompt === undefined) return "";
  if (typeof prompt === "string") return filled(prompt, where, problems);
  const root = path.resolve(folder);
  const file = path.resolve(root, prompt.file);
  if (!file.startsWith(root + path.sep)) problems.push(`${where}: its prompt ${prompt.file} is outside the factory`);
  else {
    const bytes = readFile(file);
    if (bytes === null) problems.push(`${where}: its prompt ${prompt.file} doesn't exist`);
    else if ("why" in bytes) problems.push(`${where}: its prompt ${prompt.file} can't be read: ${bytes.why}`);
    else return filled(bytes.toString(), path.relative(root, file), problems);
  }
  return "";
}

// OFS

/** The parts of OFS's factory.yaml that the engine reads, once its schema has passed it. */
interface OfsFactory {
  name: string;
  description?: string | null;
  repositories: { owner: string; name: string }[];
  /** OFS lets a factory go without it when it has `extends` or `agentDefaults`. readFactory refuses both, since an expanded factory has the workerDefaults that its `extends` gave it, so one that passes has it. */
  workerDefaults?: OfsModel;
  scorerDefaults?: { model?: string };
  blueprint?: { worker: string; start: { to: OfsEdges }; stages: Record<string, OfsStage> };
}

interface OfsWorker extends OfsModel {
  description?: string | null;
  workerRole?: string | null;
  /** The repos that it needs, each of which has to be one of the factory's `repositories`. */
  requiredRepos?: { owner: string; name: string }[];
}

/** The settings of a scorer that extends none, of which the schema has exactly one of `stages`, `workers` and `scopeMode`. */
interface OfsScorer {
  name: string;
  stages?: string[];
  workers?: string[];
  labels: { value: string; score: number; description?: string | null }[];
  passingScore: number;
  samplingRate?: number;
  model?: string;
}

/** A suite.yaml, of which the schema has exactly one of `worker`, `stage` and `scopeMode`. */
interface OfsSuite {
  name: string;
  worker?: string;
  stage?: string;
  correctnessScorer?: { runner?: string; model?: string };
  /** Each worker in one has exactly one of `model` and `harness`. */
  configurations?: { name: string; workers?: { worker: string; model?: string; harness?: { type: string; model: string } }[] }[];
  tasks?: string[];
  [OURS]?: unknown;
}

/** A file in a suite's tasks/. */
interface OfsTask {
  title: string;
  prompt: string;
  successCriteria: string;
  tags?: string[];
  startingRepoRefs?: OfsRepoRef[];
  [OURS]?: unknown;
}

type OfsRepoRef = string | { codeForge: string; owner: string; repo: string; ref: string };

/** Which model to run on: by its name alone, or with the harness to run it in, which can also say how hard it thinks. */
interface OfsModel {
  model?: string | null;
  harness?: { type?: string; model?: string; reasoningLevel?: string | null };
}

interface OfsStage {
  worker: string;
  prompt?: string | { file: string };
  inputs?: string;
  outputs?: string;
  /** A gate's `x-label` is hive's own key too: the label of the cards that it asks. */
  gates?: Record<string, { prompt: string; outputs: string; when?: string; [LABEL]?: unknown }>;
  to: OfsEdges;
  /** The mapping that hive's own keys can be in, each without its `x-`, which settingOf reads. So can those of an edge, a gate and the top. */
  [OURS]?: unknown;
  /** hive's own key, since OFS has no model for a stage. */
  "x-model"?: unknown;
  /** hive's own key too: whether the stage's agent can use the web. */
  "x-web"?: unknown;
  /** And this one: whether the stage's agent may start subagents. It may not when the key isn't there. */
  "x-subagents"?: unknown;
  /** And this one: what the stage's agent may do, `read`, `edit` or `change`. Without the key, it is `change` for the blueprint's worker and `read` for any other, which can only read, so hive refuses more on a stage of any other worker. */
  "x-may"?: unknown;
  /** A key that a stage once had for whether its agent may push, which `x-may` took the place of. hive refuses it. */
  "x-push"?: unknown;
  /** And this one: the label of the cards that the stage's agent gives. */
  "x-card"?: unknown;
  /** And this one: which of the repo's services are up while the stage runs. None are when the key isn't there. */
  "x-services"?: unknown;
  /** And this one: whether a run that ends after the stage leaves the card's services up while its pull request is open. It doesn't when the key isn't there. */
  "x-keep-services"?: unknown;
  /** And this one: the stage, of those in `to`, that a card goes on to with no agent run when none of the services that this one would bring up runs a command. The agent always runs when the key isn't there. */
  "x-without-app"?: unknown;
  /** And this one: `first` when the runs of the tests that the stage hands in go out before the others that wait, but for those that are pinned to a machine there. They take their turn as any others when the key isn't there. */
  "x-tests"?: unknown;
  /** And this one: whether the stage's agent gives the grade and class of each of its findings, for the log. It doesn't when the key isn't there. */
  "x-findings"?: unknown;
  /** Where a card starts among `stages`. The schema has a stage with either both of these or a prompt. */
  start?: { to: OfsEdges };
  /** The stages inside this one. */
  stages?: Record<string, OfsStage>;
}

/** A stage with stages of its own inside it, which no agent does. */
type OuterStage = OfsStage & Required<Pick<OfsStage, "start" | "stages">>;

function isOuter(stage: OfsStage): stage is OuterStage {
  return stage.stages !== undefined;
}

/** hive's own keys of a stage, which all say something of the agent that does it, or of what comes right after that. */
const LEAF_KEYS = ["x-model","x-web", "x-subagents", "x-may", "x-card", "x-services", "x-keep-services", "x-without-app", "x-tests", "x-findings"];

/** Each stage of `blueprint`, which may not have passed its schema, by its name, followed by those inside it, at any depth. `at` is where it is in the blueprint, as a problem of the schema has that, such as `stages.ship.stages.build`. What is no mapping is left out. */
export function stagesIn(blueprint: unknown): { name: string; at: string; stage: Record<string, unknown> }[] {
  return Object.entries(mapping(mapping(blueprint)?.stages) ?? {}).flatMap(([name, read]) => {
    const stage = mapping(read);
    if (stage === null) return [];
    const at = `stages.${name.replaceAll("~", "~0").replaceAll("/", "~1")}`; // Ajv's path is a JSON Pointer.
    return [{ name, at, stage }, ...stagesIn(stage).map((inner) => ({ ...inner, at: `${at}.${inner.at}` }))];
  });
}

/** The mapping that OFS recommends for a runtime's own settings. Each of hive's flat keys can be in it instead, by its name there. */
export const OURS = "x-hive";

/** The name in OURS of `key`, one of hive's flat keys, such as `may` for `x-may`. */
export function nameOf(key: string): string {
  return key.slice("x-".length);
}

/** One of hive's own settings, as a factory has it. */
export interface Setting {
  /** The key as it is written, for a problem to name it: `x-may`, or `x-hive.may` for one in OURS. */
  as: string;
  value: unknown;
}

/** What `from`, a stage, an edge, a gate or the top of a spec, has for `key`, one of hive's flat keys, whether it is flat or in OURS, or undefined when it has neither. With both, which misplacedKeys refuses, it is the one in OURS. */
export function settingOf(from: object, key: string): Setting | undefined {
  const ours = mapping((from as { [OURS]?: unknown })[OURS]);
  const name = nameOf(key);
  if (ours !== null && Object.hasOwn(ours, name)) return { as: `${OURS}.${name}`, value: ours[name] };
  return Object.hasOwn(from, key) ? { as: key, value: (from as Record<string, unknown>)[key] } : undefined;
}

/** The one code forge that hive works with, as OFS names it. */
const FORGE = "github";
/** Its host. */
const GITHUB = "github.com";

/** The one value that `x-tests` can be. */
const TESTS_FIRST = "first";

/** A key that the spec of a routine once had, for how many times hive ran the repo's tests. */
const TEST_RUNS = "x-test-runs";

/** hive's own key of a routine's spec: how many of the repo's merged pull requests its agent is given. */
const PULLS = "x-pulls";
const MOST_PULLS = 1000;

/** hive's own key of a routine's spec: over how many days its agent is given the repo's runs of the tests. */
const USES = "x-uses";
const MOST_USES = 365;

/** The keys at the top of a routine's spec that go with its blueprint, so that one that extends the blueprint gets them too. TEST_RUNS is one so that readRoutine refuses it there as well. */
export const ROUTINE_KEYS = [PULLS, USES, TEST_RUNS];

/** hive's own keys of a stage that only a card's factory has a use for. A routine whose step has one is refused, whatever its value. */
const CARD_KEYS = ["x-services", "x-keep-services", "x-without-app", "x-tests", "x-findings"];

/** hive's own key on an edge of a start, the blueprint's or one inside a step, for the label of the cards that take it, and on a gate, for that of the cards that it asks. */
export const LABEL = "x-label";

/** A key that a stage once had for whether its agent may push. */
const PUSH = "x-push";

/** hive's own keys in each of the four places where it reads some, in the order that a refusal names them: on a step, also those that a routine's step can't have, on an edge of a start, the blueprint's or one inside a step, on a gate, and at the top. misplacedKeys refuses a key of one of them in another, and any in the places that notYet has it check, on the start inside a step, and on a step with steps inside it, but there for those that checkOuter refuses. readFactory isn't told on every read whether it has a routine, such as when it reads an import, so its refusal is the same for both and says which keys are for only one of the two. */
const STEP_KEYS = ["x-model", "x-subagents", "x-card"];
const CARD_STEP_KEYS = ["x-web", "x-may", ...CARD_KEYS];
const START_KEYS = [LABEL];
const GATE_KEYS = [LABEL];
const TOP_KEYS = [PULLS, USES];

/** The two keys that are gone, which each have a refusal of their own. They were only ever flat, so OURS has no name for either. */
const GONE_KEYS = [PUSH, TEST_RUNS];

/** Every flat key that hive knows, also those that are gone. */
const KNOWN_KEYS = new Set([...STEP_KEYS, ...CARD_STEP_KEYS, ...START_KEYS, ...GATE_KEYS, ...TOP_KEYS, ...GONE_KEYS]);

/** A problem for each `x-` key of `from` that hive doesn't know, since a misspelt x-may that went unread would leave a step able to push. `it` is what has the key, and `reads` says which keys hive reads there. A key that holds a mapping is another tool's settings, as OFS has them, so it passes. OURS is left to misplacedKeys. */
function unknownKeys(from: object, it: string, reads: string): string[] {
  return Object.entries(from)
    .filter(([key, value]) => key.startsWith("x-") && key !== OURS && !KNOWN_KEYS.has(key) && mapping(value) === null)
    .map(([key]) => `${it} has ${key}, which hive doesn't know. ${reads}`);
}

/** A problem for each of hive's own keys that `from` has and that isn't one of `here`, those with a meaning or a refusal of their own in that place, since an x-may that went unread would look like a limit that holds, and what is wrong with its OURS. `where` is where `from` is, and `what` is what it is there: `it`, or such as `its edge to build`. What the key holds doesn't matter, since the name is hive's. */
function misplacedKeys(from: object, where: string, what: string, here: string[] = []): string[] {
  const flat = Object.keys(from)
    .filter((key) => KNOWN_KEYS.has(key) && !here.includes(key))
    .map((key) => `${where}: ${what} has ${key}, which does nothing there. ${placeOf(key)}`);
  return [...flat, ...wrongOurs(from, where, what, here.filter((key) => !GONE_KEYS.includes(key)))];
}

/** A problem for the OURS of `from` when it is no mapping, for each key in it that isn't the name of one of `here`, the flat keys that hive reads in that place, and for each of `here` that `from` has both ways. `where` and `what` are as misplacedKeys has them. */
function wrongOurs(from: object, where: string, what: string, here: string[]): string[] {
  if (!Object.hasOwn(from, OURS)) return [];
  const its = what === "it" ? `its ${OURS}` : `the ${OURS} of ${what}`;
  const ours = mapping((from as { [OURS]?: unknown })[OURS]);
  if (ours === null) return [`${where}: ${its} must be a mapping`];
  const names = here.map(nameOf);
  return [
    ...Object.keys(ours).filter((name) => !names.includes(name)).map((name) => `${where}: ${its} has ${name}, which hive doesn't know there`),
    ...here.filter((key) => Object.hasOwn(from, key) && Object.hasOwn(ours, nameOf(key))).map((key) => `${where}: ${what} has both ${key} and ${OURS}.${nameOf(key)}, so keep only ${OURS}.${nameOf(key)}`),
  ];
}

/** Where `key`, one of KNOWN_KEYS, belongs, as a sentence. */
function placeOf(key: string): string {
  if (key === PUSH) return "It is gone, and x-may on a step took its place";
  if (key === TEST_RUNS) return "It is gone, and the prompt of a routine's step says how many runs of the tests to make";
  if (key === LABEL) return "hive reads it only on an edge of a start or on a gate, and not in a routine";
  if (TOP_KEYS.includes(key)) return "hive reads it only at the top of a routine";
  return `hive reads it only on a step${CARD_STEP_KEYS.includes(key) ? ", and not in a routine" : ""}`;
}

/** `names` as a sentence lists them. */
function listed(names: string[]): string {
  return names.join(", ").replace(/, ([^,]*)$/, " and $1");
}

type OfsEdges = string | { stage: string; when: string; [LABEL]?: unknown }[];

function edges(to: OfsEdges): Next[] {
  return typeof to === "string" ? [{ step: to }] : to.map(({ stage, when }) => ({ step: stage, when }));
}

/** The edges of a start that leads to `to`, with their labels. */
function startEdges(to: OfsEdges): { stage: string; [LABEL]?: unknown }[] {
  return typeof to === "string" ? [{ stage: to }] : to;
}

/** The named keys of `from`, leaving out any that OFS lets a tool add for itself. */
function only<T extends object, K extends keyof T>(from: T, ...keys: K[]): Pick<T, K> {
  return Object.fromEntries(keys.filter((key) => key in from).map((key) => [key, from[key]])) as Pick<T, K>;
}

// The words and the checks that notYet, notYetAtTop, notYetOfScorers and notYetOfSuites share.
const HOOKS = "it has hooks, which hive can't run yet";
const AUTH = "its harness has auth, which hive can't carry out yet";
const POLICY = "it has a networkPolicy, which hive can't carry out yet";
const RUNNER = "it names a runner, and hive runs every agent on this computer";
const ROUTER = "is a router, which hive can't read yet";

type Read = Record<string, unknown> | null;

const has = (from: Read, key: string): boolean => from !== null && Object.hasOwn(from, key);
const hasAuth = (from: Read): boolean => {
  const harness = mapping(from?.harness);
  return has(harness, "auth") && harness?.auth !== null;
};
const hasPolicy = (from: Read): boolean => has(from, "networkPolicy") && from?.networkPolicy !== null;
const isRouter = (model: unknown): boolean => typeof model === "string" && model.startsWith("router:");
const hasRouter = (from: Read): boolean => isRouter(from?.model) || isRouter(mapping(from?.harness)?.model);

/** Whether `from` has `key` and it isn't empty. The schema may have refused the file, so a value that is no list or mapping is left to its problem. */
const hasSome = (from: Read, key: string): boolean => {
  const value = from?.[key];
  return Object.keys(Array.isArray(value) ? value : (mapping(value) ?? {})).length > 0;
};

/** A problem for each of `mcpServers` and `secrets` that `from` has and that isn't empty, or none `withServers`, as readFactory has it. */
function promised(from: Read, where: string, withServers: boolean): string[] {
  if (withServers) return [];
  return ["mcpServers", "secrets"].filter((key) => hasSome(from, key)).map((key) => `${where}: it has ${key}, which hive can't give an agent yet`);
}

/** The part of what notYet finds that a settings block can have too, at the top of `spec`, a factory.yaml or such a block, and in its `workerDefaults`. `where` is what the problems start with, such as `factory.yaml`, and `withServers` is as for readFactory. */
export function notYetAtTop(spec: unknown, where: string, withServers: boolean): string[] {
  const top = mapping(spec);
  const defaults = mapping(top?.workerDefaults);
  const inDefaults = `${where} workerDefaults`;
  return [
    ...(has(top, "hooks") ? [`${where}: ${HOOKS}`] : []),
    ...(has(defaults, "hooks") ? [`${inDefaults}: ${HOOKS}`] : []),
    ...(hasAuth(defaults) ? [`${inDefaults}: ${AUTH}`] : []),
    ...(defaults?.runner != null ? [`${inDefaults}: ${RUNNER}`] : []),
    ...(hasRouter(defaults) ? [`${inDefaults}: its model ${ROUTER}`] : []),
    ...(hasPolicy(top) ? [`${where}: ${POLICY}`] : []),
    ...promised(top, where, withServers),
    ...(hasSome(top, "cloudProviders") ? [`${where}: it has cloudProviders, which hive gives no agent, since hive issues no identity for a cloud to trust`] : []),
    ...promised(defaults, inDefaults, withServers),
    ...misplacedKeys(defaults ?? {}, inDefaults, "it"),
    ...(has(top, "agentDefaults") ? [`${where}: agentDefaults is the spec's old name for workerDefaults, and hive reads only workerDefaults`] : []),
  ];
}

/** What notYet is for, of `scorers` and of the scorerDefaults of `spec`, a factory.yaml: a runner, MCP servers, secrets, a router, and the shared scorer that an `extends` names. It is apart from notYet since hive runs no scorer of a routine, and of a settings block it takes no scorerDefaults, so what these ask for there promises nothing. `withServers` is as for readFactory. */
export function notYetOfScorers(spec: unknown, scorers: { slug: string; settings: unknown }[], withServers: boolean): string[] {
  const asked = (from: Read, where: string): string[] => [
    ...(from?.runner != null ? [`${where}: ${RUNNER}`] : []),
    ...(isRouter(from?.model) ? [`${where}: its model ${ROUTER}`] : []),
    ...promised(from, where, withServers),
  ];
  return [
    ...asked(mapping(mapping(spec)?.scorerDefaults), `${SPEC} scorerDefaults`),
    ...scorers.flatMap(({ slug, settings }) => {
      const own = mapping(settings);
      return [...asked(own, `scorers/${slug}`), ...(has(own, "extends") ? [`scorers/${slug}: it extends a shared scorer, which hive can't read yet`] : [])];
    }),
  ];
}

/** What notYet is for, of `suites`: a runner, a router, a harness with `auth`, and a task that doesn't start from exactly one repo on GitHub. It is apart from notYet for the reason that notYetOfScorers is. A file that its schema refuses has only that problem. */
export function notYetOfSuites(suites: SuiteFile[]): string[] {
  return suites.flatMap(({ slug, settings, tasks, problems }) => {
    const at = `benchmarks/${slug}`;
    const { correctnessScorer, configurations = [] } = problems.length > 0 ? ({} as Partial<OfsSuite>) : (settings as OfsSuite);
    const ofSuite = [
      ...(correctnessScorer?.runner !== undefined ? [`${at} correctnessScorer: ${RUNNER}`] : []),
      ...(isRouter(correctnessScorer?.model) ? [`${at} correctnessScorer: its model ${ROUTER}`] : []),
      ...configurations.flatMap(({ name, workers = [] }) =>
        workers.map(mapping).flatMap((worker) => [
          ...(hasRouter(worker) ? [`${at} configuration ${name}: its model ${ROUTER}`] : []),
          ...(hasAuth(worker) ? [`${at} configuration ${name}: ${AUTH}`] : []),
        ]),
      ),
    ];
    const ofTasks = (tasks ?? []).filter(isChecked).flatMap((task) => {
      const its = `${at}/tasks/${slugOf(task)}`;
      const refs = (task.settings as OfsTask).startingRepoRefs ?? [];
      // The schema's example of a `codeForge` is `github`, while the short form has a host.
      const elsewhere = refs.filter((ref) => startingFrom(ref).on !== GITHUB && (typeof ref === "string" || ref.codeForge !== FORGE));
      return [
        ...(refs.length === 1 ? [] : [`${its}: it has ${refs.length} startingRepoRefs, and hive starts a trial from exactly one`]),
        ...elsewhere.map((ref) => `${its}: its repo is on ${startingFrom(ref).on}, and hive starts a trial only from ${GITHUB}`),
      ];
    });
    return [...new Set([...ofSuite, ...ofTasks])]; // Two workers of one configuration can have the same problem, and so can two repos of one task.
  });
}

/**
 * What OFS lets a factory have and hive can't carry out yet: hooks, a
 * `networkPolicy`, `harness.auth`, and the shared settings, blueprints and workers
 * that `extends` names. Each is refused rather than passed over, since a hook that
 * went unread could be one that was meant to refuse something, and a factory with
 * a `networkPolicy` reads as one with limits that hive doesn't hold it to. As for
 * `harness.auth`, who pays for a run is the human's to set, and a factory's author
 * may not pick which of the human's accounts or keys does. So is a `runner`
 * refused, since an agent that was meant for a sandbox elsewhere would run on this
 * computer. A `networkPolicy`, `harness.auth` or `runner` that is null sets
 * nothing, so it passes. `mcpServers`, `secrets` and `cloudProviders` are refused
 * too, since a worker would run without the tool or the credential that they
 * promise it, but not when they are empty, which promises nothing. The first two
 * hive can't give an agent yet, while `cloudProviders` is refused by decision,
 * since hive issues no identity that a cloud could trust. After every such refusal
 * comes what levelProblems finds wrong with the MCP servers of factory.yaml, its
 * `workerDefaults` and the workers as they are written, so that their author hears
 * of it before hive can start one. `agentDefaults`
 * is refused too, since hive reads only `workerDefaults`. So is a forge other than
 * GitHub, for a repo or in `codeForges`, since hive works with GitHub alone, and a
 * card would find that out only partway. So is a model that names a shared router,
 * as `router:<alias>/<name>`, also in a step's `x-model`, since Claude Code has no
 * such model, and the step would fail partway through a card. So is a worker's
 * `spawnableBy`, whatever it holds, since OFS doesn't allow it beside a blueprint,
 * which hive requires, though its schema of a worker can't tell. And so is one of
 * hive's own `x-` keys in these places, where hive reads none, flat or under
 * `x-hive`: the blueprint, its start, an edge of a stage, `workerDefaults` and a
 * worker. That is checked here,
 * since those of a blueprint that extends are gone once it is expanded. With
 * `follows`, the `extends` at the top, of the blueprint, of its steps and of the
 * workers are left out, for the one that follows them. With `withServers`, as
 * readFactory has it, so is the refusal of `mcpServers` and `secrets`, and what
 * levelProblems finds stays.
 */
export function notYet(spec: unknown, workers: { name: string; settings: unknown }[], { follows = false, withServers = false }: { follows?: boolean; withServers?: boolean } = {}): string[] {
  const problems = notYetAtTop(spec, SPEC, withServers);
  const factory = mapping(spec);
  // What isn't as OFS shapes it has a problem from the schema already.
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";
  const isOther = (forge: unknown): forge is string => isText(forge) && forge !== FORGE;
  for (const forge of list(factory?.codeForges)) {
    if (isOther(forge)) problems.push(`${SPEC}: its codeForges has ${forge}, and hive can only work with ${FORGE}`);
  }
  for (const repo of list(factory?.repositories)) {
    const { owner, name, codeForge } = mapping(repo) ?? {};
    if (isText(owner) && isText(name) && isOther(codeForge)) problems.push(`${SPEC}: its repository ${owner}/${name} is on ${codeForge}, and hive can only work with ${FORGE}`);
  }
  if (!follows && has(factory, "extends")) problems.push(`${SPEC}: it extends shared settings, which hive can't read yet`);
  const blueprint = mapping(factory?.blueprint);
  if (!follows && has(blueprint, "extends")) problems.push(`${SPEC} blueprint: ${EXTENDS}`);
  problems.push(...misplacedKeys(blueprint ?? {}, `${SPEC} blueprint`, "it"), ...misplacedKeys(mapping(blueprint?.start) ?? {}, `${SPEC} start`, "it"));
  for (const { name, stage } of stagesIn(blueprint)) {
    if (!follows && has(stage, "extends")) problems.push(`${SPEC} ${name}: ${EXTENDS}`);
    const model = settingOf(stage, "x-model");
    if (isRouter(model?.value)) problems.push(`${SPEC} ${name}: its ${model!.as} ${ROUTER}`);
    for (const edge of list(stage.to)) {
      const to = mapping(edge)?.stage;
      if (isText(to)) problems.push(...misplacedKeys(edge as object, `${SPEC} ${name}`, `its edge to ${to}`));
    }
  }
  for (const { name, settings } of workers) {
    if (has(mapping(settings), "hooks")) problems.push(`workers/${name}: ${HOOKS}`);
    if (has(mapping(settings), "spawnableBy")) problems.push(`workers/${name}: it has spawnableBy, which the spec doesn't allow beside a blueprint`);
    if (hasAuth(mapping(settings))) problems.push(`workers/${name}: ${AUTH}`);
    if (hasPolicy(mapping(settings))) problems.push(`workers/${name}: ${POLICY}`);
    if (mapping(settings)?.runner != null) problems.push(`workers/${name}: ${RUNNER}`);
    if (hasRouter(mapping(settings))) problems.push(`workers/${name}: its model ${ROUTER}`);
    problems.push(...promised(mapping(settings), `workers/${name}`, withServers));
    problems.push(...misplacedKeys(mapping(settings) ?? {}, `workers/${name}`, "it"));
    if (!follows && has(mapping(settings), "extends")) problems.push(`workers/${name}: it extends a shared worker, which hive can't read yet`);
  }
  const lower = [{ where: `${SPEC} workerDefaults`, settings: factory?.workerDefaults }, ...workers.map(({ name, settings }) => ({ where: `workers/${name}`, settings }))];
  problems.push(...levelProblems({ where: SPEC, settings: factory }, lower));
  return problems;
}
