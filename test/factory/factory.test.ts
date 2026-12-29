// Starts hive: none
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { parse, stringify } from "yaml";
import { expanded, readForCards } from "../../src/factory/expand.ts";
import { FactoryError, firstStep, graphOf, mermaid, readFactory, readRoutine, splitTop } from "../../src/factory/factory.ts";
import type { Factory } from "../../src/factory/factory.ts";
import { readImports } from "../../src/factory/imports.ts";
import { pluginOf } from "../../src/factory/plugin.ts";
import { settled } from "../../src/factory/servers.ts";
import { readOwnRoutine } from "../../src/routine/routine.ts";
import { DEFAULT, DOCS, FACTORY, copyOfFactory, copyOfFactoryWithNoModels, flatten, swap } from "../fake-claude.ts";
import { nested } from "./nested-shared.ts";

/** Each row is a factory that hive ships, the folder in hive-factories of the one that it extends, the one bundle that it selects by there, and the automations and the scorers that it selects beside that. */
const SHIPPED: [folder: string, theirs: string, bundle: string, automations: string[], scorers: string[]][] = [
  [DEFAULT, "factories/default", "default", ["update-readme"], ["Plan quality", "Build meets the card", "Card done right"]],
  [DOCS, "factories/docs", "docs", [], []],
];

test("each factory that hive ships is a factory.yaml and one import of its own folder in hive-factories, both at the same commit", () => {
  const commits = SHIPPED.map(([folder, theirs, bundle, automations, scorers]) => {
    assert.deepEqual(readdirSync(folder, { recursive: true }).sort(), ["factory.yaml", "imports", "imports/base.yaml"], folder);
    const { imports, problems } = readImports(folder);
    assert.deepEqual(problems, []);
    const { commit, ...rest } = imports[0]!;
    const none = { blueprints: [], workers: [], settings: [], skills: [] };
    assert.deepEqual(rest, { alias: "base", file: "imports/base.yaml", host: "github.com", owner: "johngaynor", repo: "hive-factories", path: theirs, ...none, automations, scorers, bundles: { names: [bundle], exclude: none } });
    assert.match(commit, /^[0-9a-f]{40}$/);
    return commit;
  });
  assert.equal(commits[0], commits[1]);
});

test("the default factory that hive ships is read for cards with the automation update-readme of its import, which is on and starts at plan", () => {
  const { automations } = readForCards(DEFAULT); // It throws a FactoryError that lists every problem.
  assert.deepEqual(automations.map(({ name, displayName, isOn, step }) => ({ name, displayName, isOn, step })), [{ name: "update-readme", displayName: "Update README", isOn: true, step: "plan" }]);
});

test("the default factory that hive ships is read for cards with exactly three scorers of its import, for the step plan, for the step build and for the whole card, and the docs one with none", () => {
  const [ofDefault, ofDocs] = [DEFAULT, DOCS].map((folder) => readForCards(folder).factory.scorers.map(({ name, target, passingScore, samplingRate, model }) => ({ name, target, passingScore, samplingRate, model })));
  const same = { passingScore: 0.8, samplingRate: 100, model: "" }; // No model, so that Claude Code chooses it.
  assert.deepEqual(ofDefault, [
    { name: "Build meets the card", target: { stages: ["build"] }, ...same },
    { name: "Card done right", target: { scopeMode: "task" }, ...same },
    { name: "Plan quality", target: { stages: ["plan"] }, ...same },
  ]);
  assert.deepEqual(ofDocs, []);
});

test("the default factory that hive ships expands to one with the skill pr-sent-back, which the foreman's sessions are given and the reviewer's are not", () => {
  const plain = expanded(DEFAULT);
  assert.ok(existsSync(path.join(plain, "workers/foreman/skills/pr-sent-back/SKILL.md")), plain);
  const plugin = pluginOf(plain, "foreman");
  assert.ok(plugin !== undefined, "the foreman is given a folder of skills");
  assert.deepEqual(readdirSync(path.join(plugin, "skills"), { recursive: true }).sort(), ["pr-sent-back", "pr-sent-back/SKILL.md"]);
  assert.equal(pluginOf(plain, "reviewer"), undefined);
});

test("the graph of a factory gives each step what it may do, and a gate its label", () => {
  const { steps } = graphOf(readFactory(FACTORY));
  assert.deepEqual(
    steps.map(({ name, may }) => [name, may]),
    [["research", "edit"], ["fast", "change"], ["plan", "change"], ["build", "change"], ["review", "read"], ["qa", "change"], ["pr", "change"]],
  );
  assert.deepEqual(steps.filter(({ gates }) => gates.length > 0).map(({ name, gates }) => [name, gates]), [
    ["plan", [{ name: "approve-plan", prompt: "Approve the plan, or say what to change.", outputs: "Approved, or what to change.", when: "The card has the label approve-plan of the group Flow.", label: "Flow/approve-plan" }]],
  ]);
});

/** Each row is the labels of a card, and the step of the test factory that it starts at. */
const FIRST: [labels: string[], step: string][] = [
  [["Flow/research"], "research"],
  [["Bug", "Flow/research"], "research"],
  [[], "plan"],
  [["research"], "plan"],
  [["Type/research"], "plan"],
  [["Flow/quick"], "plan"],
  [["Flow/fast"], "fast"],
  [["Bug", "Flow/fast"], "fast"],
  [["fast"], "plan"],
  [["Type/fast"], "plan"],
  [["Flow/research", "Flow/fast"], "research"],
  [["Flow/fast", "Flow/research"], "research"],
];
for (const [labels, step] of FIRST) {
  test(`a card with ${labels.length === 0 ? "no labels" : `the labels ${labels.join(" and ")}`} starts at ${step}`, () => {
    assert.equal(firstStep(readFactory(FACTORY), labels), step);
  });
}

test("a step runs on its own model, or else its agent's, or else the factory's", (t) => {
  const folder = copyOfFactoryWithNoModels(t);
  swap(folder, "factory.yaml", 'model: ""', "model: opus");
  swap(folder, "workers/reviewer/worker.md", "workerRole: review", "workerRole: review\nmodel: sonnet");
  swap(folder, "factory.yaml", "to: build\n", "to: build\n      x-model: null\n");
  const models = () => Object.values(readFactory(folder).steps).map(({ model }) => model);
  assert.deepEqual(models(), ["opus", "opus", "opus", "opus", "sonnet", "opus", "opus"]);

  swap(folder, "factory.yaml", "to: review\n", "to: review\n      x-model: haiku\n");
  swap(folder, "factory.yaml", "worker: reviewer ", "x-model: fable\n      worker: reviewer ");
  assert.deepEqual(models(), ["opus", "opus", "opus", "haiku", "fable", "opus", "opus"]);
});

/** Each row is the reasoningLevel in workerDefaults, what the reviewer's worker.md has beside its role, and the effort that the reviewer then works at. */
const EFFORTS: [byDefault: string, own: string, effort: string][] = [
  ["high", "", "high"],
  ["high", "model: sonnet", "high"],
  ["high", "harness: { model: sonnet }", "high"],
  ["high", "harness: { reasoningLevel: null }", ""],
  ["high", 'harness: { reasoningLevel: "" }', ""],
  ["null", "", ""],
  ...["low", "medium", "high", "xhigh", "max"].map((level): [string, string, string] => ["null", `harness: { reasoningLevel: ${level} }`, level]),
  ["high", "harness: { reasoningLevel: low }", "low"],
];

for (const [byDefault, own, effort] of EFFORTS) {
  test(`with reasoningLevel: ${byDefault} in workerDefaults, a worker with ${own || "no harness"} works at ${effort || "no set"} effort`, (t) => {
    const folder = copyOfFactoryWithNoModels(t);
    swap(folder, "factory.yaml", 'model: ""', `model: "", reasoningLevel: ${byDefault}`);
    swap(folder, "workers/reviewer/worker.md", "workerRole: review", `workerRole: review\n${own}`);
    const { reviewer, foreman } = readFactory(folder).agents;
    assert.deepEqual([reviewer!.effort, foreman!.effort], [effort, byDefault === "null" ? "" : byDefault]);
  });
}

test("without x-may, a step of the main agent may change and a step of any other may only read", (t) => {
  const folder = copyOfFactory(t);
  const file = path.join(folder, "factory.yaml");
  writeFileSync(file, readFileSync(file, "utf8").replace(/^ +may: .*\n/gm, ""));
  assert.deepEqual(Object.values(readFactory(folder).steps).map(({ name, may }) => [name, may]), [["research", "change"], ["fast", "change"], ["plan", "change"], ["build", "change"], ["review", "read"], ["qa", "change"], ["pr", "change"]]);
});

test("a step of the main agent can have x-may: read", (t) => {
  const folder = flatten(copyOfFactory(t));
  swap(folder, "factory.yaml", "x-may: edit ", "x-may: read ");
  assert.equal(readFactory(folder).steps.research!.may, "read");
});

test("a step with x-subagents: false may start no subagents", (t) => {
  const folder = flatten(copyOfFactory(t));
  swap(folder, "factory.yaml", "x-subagents: true ", "x-subagents: false ");
  assert.equal(readFactory(folder).steps.research!.subagents, false);
});

/** Each row is what the reviewer's worker.md has in place of `workerRole: review`, and the role that its agent then has. A missing or null role is custom, as OFS says. */
const ROLES: [what: string, to: string, role: string][] = [
  ["as it is", "workerRole: review", "review"],
  ["with no workerRole", "", "custom"],
  ["with a null workerRole", "workerRole: null", "custom"],
];

for (const [what, to, role] of ROLES) {
  test(`each agent has the role that its worker.md gives, and the reviewer ${what} has ${role}`, (t) => {
    const folder = copyOfFactory(t);
    swap(folder, "workers/reviewer/worker.md", "workerRole: review", to);
    const { agents } = readFactory(folder);
    assert.deepEqual([agents.foreman!.role, agents.reviewer!.role], ["foreman", role]);
  });
}

/** A node as mermaid writes it: a plain id, a made one with its name in quotes, or the start or the end. */
const NODE = String.raw`(?:[A-Za-z]\w*|step\d+\["[^"]*"\]|start\(\(start\)\)|done\(\(end\)\))`;
/** A line that Mermaid draws: one edge, its label in quotes with no bare " inside. */
const EDGE = new RegExp(String.raw`^  ${NODE} -->(?:\|"[^"]*"\|)? ${NODE}$`);

/** Each row changes a copy of the test factory with swaps in its factory.yaml, and has lines that its flowchart then holds. */
const UNSAFE: [what: string, swaps: [from: string, to: string][], lines: string[]][] = [
  [
    "a step whose name has a space and a quote",
    renamed("build", `'my "big" build'`),
    ['  plan --> step4["my #quot;big#quot; build"]', '  step4["my #quot;big#quot; build"] --> review', '  review -->|"Something must be fixed."| step4["my #quot;big#quot; build"]'],
  ],
  ["a step named done", renamed("build", "done"), ['  plan --> step4["done"]', '  step4["done"] --> review', '  research -->|"The human approved nothing."| done((end))']],
  ["a step named as a Mermaid keyword", renamed("build", "graph"), ['  plan --> step4["graph"]', '  step4["graph"] --> review']],
  ["a when with a quote, a bar and a line break", [["when: Nothing must be fixed. }", String.raw`when: "Nothing \"must\" |\n  be fixed." }`]], ['  review -->|"Nothing #quot;must#quot; | be fixed."| qa']],
];

/** The swaps that rename the test factory's step `from` to `to`, at each place it is named. */
function renamed(from: string, to: string): [string, string][] {
  const edges = readFileSync(path.join(FACTORY, "factory.yaml"), "utf8").split(`stage: ${from},`).length - 1;
  return [
    [`    ${from}:\n`, `    ${to}:\n`],
    [`to: ${from}\n`, `to: ${to}\n`],
    ...Array.from({ length: edges }, (): [string, string] => [`stage: ${from},`, `stage: ${to},`]),
  ];
}

for (const [what, swaps, lines] of UNSAFE) {
  test(`the flowchart of a factory with ${what} is one that Mermaid can draw`, (t) => {
    const folder = copyOfFactory(t);
    for (const [from, to] of swaps) swap(folder, "factory.yaml", from, to);
    const [first, ...edges] = mermaid(graphOf(readFactory(folder))).split("\n");
    assert.equal(first, "flowchart LR");
    for (const edge of edges) assert.match(edge, EDGE);
    for (const line of lines) assert.ok(edges.includes(line), `${line} in:\n${edges.join("\n")}`);
  });
}

const WHENS = '<when value="yes">\nYes.\n</when>\n<when value="no">\nNo.\n</when>';
const NOT_ALONE = "a tag must be whole and alone on its line, which this isn't:";

/** Each row is a wrong declaration of a parameter, as lines of a prompt, and the problem it gives, after the place it is in. Each is one mistake, and gives one problem. */
const MISDECLARED: [what: string, lines: string, problem: string][] = [
  ["a choice whose default is none of its values", `<choice name="link" default="open">\n${WHENS}\n</choice>`, "its choice link has the default open, which is none of its values"],
  ["a parameter that is declared twice", `<slot name="link"/>\n<choice name="link" default="yes">\n${WHENS}\n</choice>`, "it declares link twice"],
  ["a value twice in one choice", `<choice name="link" default="yes">\n${WHENS}\n<when value="no"/>\n</choice>`, "its choice link has the value no twice"],
  ["a slot with no name", '<slot description="More."/>', 'its tag <slot description="More."/> has no name'],
  ["a choice with no name", `<choice default="yes">\n${WHENS}\n</choice>`, 'its tag <choice default="yes"> has no name'],
  ["a choice with an empty default", `<choice name="link" default="">\n${WHENS}\n</choice>`, 'its tag <choice name="link" default=""> has no default'],
  ["a choice with no default", `<choice name="link">\n${WHENS}\n</choice>`, 'its tag <choice name="link"> has no default'],
  ["a when with no value", `<choice name="link" default="on">\n${WHENS}\n<when description="On.">\nOn.\n</when>\n</choice>`, 'its tag <when description="On."> has no value'],
  ["a slot that is never closed", '<slot name="one">\n\nText.\n\n<slot name="two"/>', 'its tag <slot name="one"> is never closed'],
  ["a choice that is never closed", `<choice name="link" default="yes">\n${WHENS}\n<slot name="two">\n<default>\nTwo.\n</default>\n</slot>`, 'its tag <choice name="link" default="yes"> is never closed'],
  ["a when that is never closed", `<choice name="link" default="no">\n${WHENS.replace("</when>\n", "")}\n</choice>`, 'its tag <when value="yes"> is never closed'],
  ["a default that is never closed", '<slot name="one">\n<default>\nOne.\n</slot>', "its tag <default> is never closed"],
  ["a slot that is never opened", "<default>\nOne.\n</default>\n</slot>", "its tag </slot> has no opening one"],
  ["a choice that is never opened", `${WHENS}\n</choice>`, "its tag </choice> has no opening one"],
  ["a when that is never opened", `<choice name="link" default="yes">\n${WHENS.replace('<when value="yes">\n', "")}\n</choice>`, "its tag </when> has no opening one"],
  ["a default in no slot", "<default>\nOne.\n</default>", "its tag <default> is in no <slot>"],
  ["a when in no choice", '<when value="yes"/>', 'its tag <when value="yes"/> is in no <choice>'],
  ["a slot inside a default", '<slot name="one">\n<default>\n<slot name="two">\n<default>\nTwo.\n</default>\n</slot>\n</default>\n</slot>', 'its tag <slot name="two"> is inside <default>, which can only have text in it'],
  ["a slot inside a when", '<choice name="link" default="yes">\n<when value="yes">\n<slot name="two"/>\n</when>\n</choice>', 'its tag <slot name="two"/> is inside <when value="yes">, which can only have text in it'],
  ["a slot inside a slot", '<slot name="one">\n<slot name="two"/>\n</slot>', 'its tag <slot name="two"/> is inside <slot name="one">, which can only have <default> in it'],
  ["a default inside a choice", '<choice name="link" default="yes">\n<default>\nYes.\n</default>\n</choice>', 'its tag <default> is inside <choice name="link" default="yes">, which can only have <when> in it'],
  ["two defaults in a slot", '<slot name="one">\n<default>\nOne.\n</default>\n<default>\nTwo.\n</default>\n</slot>', "its slot one has more than one <default>"],
  ["text in a slot outside its default", '<slot name="one">\nOne.\n</slot>', "its slot one has text outside its <default>: One."],
  ["text in a choice outside its arms", `<choice name="link" default="yes">\nPick.\n${WHENS}\n</choice>`, "its choice link has text outside its <when>: Pick."],
  ["text after a tag", '<slot name="one"/> More.', `${NOT_ALONE} <slot name="one"/> More.`],
  ["text after a closing tag", '<slot name="one">\n</slot> More.', `${NOT_ALONE} </slot> More.`],
  ["a whole slot on one line", '<slot name="one"><default>One.</default></slot>', `${NOT_ALONE} <slot name="one"><default>One.</default></slot>`],
  ["a tag over several lines", '<slot\n  name="one"\n/>', `${NOT_ALONE} <slot`],
  ["a slot whose name has no value", "<slot name/>", `${NOT_ALONE} <slot name/>`],
  ["a word before a slot's name", '<slot required name="one"/>', `${NOT_ALONE} <slot required name="one"/>`],
  ["a word after a slot's name", '<slot name="one" required/>', `${NOT_ALONE} <slot name="one" required/>`],
  ["a word before a choice's name", `<choice required name="link" default="yes">\n${WHENS}\n</choice>`, `${NOT_ALONE} <choice required name="link" default="yes">`],
  ["a word before a when's value", `<choice name="link" default="yes">\n${WHENS.replace("<when value", "<when first value")}\n</choice>`, `${NOT_ALONE} <when first value="yes">`],
  ["a default with a word in it", '<slot name="one">\n<default text/>\n</slot>', `${NOT_ALONE} <default text/>`],
  ["a slot that is cut short", "<slot/", `${NOT_ALONE} <slot/`],
  ["a slot that is cut short after a word", '<slot required\n  name="one"/>', `${NOT_ALONE} <slot required`],
  ["a space before a slot's tag name", '< slot name="one"/>', `${NOT_ALONE} < slot name="one"/>`],
  ["a closing tag with a word in it", '<slot name="one">\n</slot one>', `${NOT_ALONE} </slot one>`],
  ["a closing tag with a space in it", '<slot name="one">\n</ slot>', `${NOT_ALONE} </ slot>`],
  ["a value with no quotes", `<choice name=link default="yes">\n${WHENS}\n</choice>`, `${NOT_ALONE} <choice name=link default="yes">`],
];

/** Each row breaks a copy of the test factory one way: the file, what to swap for what, and the problem it gives. */
const BROKEN: [what: string, file: string, from: string, to: string, problem: string][] = [
  ["a key OFS doesn't have", "factory.yaml", "outputs: The plan, on one page.", "output: The plan.", "factory.yaml blueprint.stages.plan: must NOT have additional properties: output"],
  ["the same key twice", "factory.yaml", "name: Default\n", "name: Default\nname: Default\n", "factory.yaml: Map keys must be unique at line 3, column 1:"],
  ["nothing for its secrets", "factory.yaml", "\nblueprint:\n","\nsecrets: null\nblueprint:\n", "factory.yaml secrets: must be array"],
  ["an agent that isn't there", "factory.yaml", "worker: reviewer", "worker: critic", "factory.yaml review: there is no agent critic in workers/"],
  ["a step that isn't there", "factory.yaml", "stage: pr,", "stage: ship,", "factory.yaml qa: it goes to ship, which isn't a step"],
  ["a first step that isn't there", "factory.yaml", "stage: plan, when: Any other", "stage: end, when: Any other", "factory.yaml start: it goes to end, which isn't a step"],
  ["a first step for a label that isn't there", "factory.yaml", "stage: research,", "stage: ship,", "factory.yaml start: it goes to ship, which isn't a step"],
  ["a label for each first step", "factory.yaml", "Any other card.", "Any other card., x-label: Flow/plan", "factory.yaml start: it needs exactly one edge without an x-label, for a card with none of the labels, and has 0"],
  ["two first steps with no label", "factory.yaml", ", x-label: Flow/research", "", "factory.yaml start: it needs exactly one edge without an x-label, for a card with none of the labels, and has 2"],
  ["an empty label for a first step", "factory.yaml", "x-label: Flow/research", 'x-label: " "', "factory.yaml start: the x-label of its edge to research must be the name of a label"],
  ["no text for a first step's label", "factory.yaml", "x-label: Flow/research", "x-label: null", "factory.yaml start: the x-label of its edge to research must be the name of a label"],
  ["a list for a first step's label", "factory.yaml", "x-label: Flow/research", "x-label: [Flow/research]", "factory.yaml start: the x-label of its edge to research must be the name of a label"],
  ["an empty label for a gate", "factory.yaml", "x-label: Flow/approve-plan", 'x-label: ""', "factory.yaml plan: the x-label of its gate approve-plan must be the name of a label"],
  ["no text for a gate's label", "factory.yaml", "x-label: Flow/approve-plan", "x-label: null", "factory.yaml plan: the x-label of its gate approve-plan must be the name of a label"],
  ["a list for a gate's label", "factory.yaml", "x-label: Flow/approve-plan", "x-label: [Flow/approve-plan]", "factory.yaml plan: the x-label of its gate approve-plan must be the name of a label"],
  ["a prompt that isn't there", "factory.yaml", "stages/pr.md", "stages/ship.md", "factory.yaml pr: its prompt stages/ship.md doesn't exist"],
  ["a prompt outside the factory", "factory.yaml", "stages/pr.md", "../../README.md", "factory.yaml pr: its prompt ../../README.md is outside the factory"],
  ["a list for a step's model", "factory.yaml", "x-model: fable", "x-model: [fable]", "factory.yaml research: its x-model must be the name of a model"],
  ["an empty name for a step's model", "factory.yaml", "x-model: fable", 'x-model: ""', "factory.yaml research: its x-model must be the name of a model"],
  ["text for whether a step has the web", "factory.yaml", "to: build\n", 'to: build\n      x-web: "true"\n', "factory.yaml plan: its x-web must be true or false"],
  ["nothing for whether a step has the web", "factory.yaml", "to: build\n", "to: build\n      x-web: null\n", "factory.yaml plan: its x-web must be true or false"],
  ["text for whether a step may start subagents", "factory.yaml", "to: build\n", 'to: build\n      x-subagents: "true"\n', "factory.yaml plan: its x-subagents must be true or false"],
  ["nothing for whether a step may start subagents", "factory.yaml", "to: build\n", "to: build\n      x-subagents: null\n", "factory.yaml plan: its x-subagents must be true or false"],
  ["text for whether a step gives its findings", "factory.yaml", "to: build\n", 'to: build\n      x-findings: "true"\n', "factory.yaml plan: its x-findings must be true or false"],
  ["nothing for whether a step gives its findings", "factory.yaml", "to: build\n", "to: build\n      x-findings: null\n", "factory.yaml plan: its x-findings must be true or false"],
  ...["docs", "null", "[docs, 7]", "{ docs: true }"].map((value): [string, string, string, string, string] => [
    `x-mcp: ${value} on a step`,
    "factory.yaml",
    "to: build\n",
    `to: build\n      x-mcp: ${value}\n`,
    "factory.yaml plan: its x-mcp must be a list of names of MCP servers",
  ]),
  ...["write", "null", '"push"', "true", "[edit]"].map((value): [string, string, string, string, string] => [
    `x-may: ${value} on a step`,
    "factory.yaml",
    "x-may: change\n      prompt: { file: stages/plan.md }",
    `x-may: ${value}\n      prompt: { file: stages/plan.md }`,
    "factory.yaml plan: its x-may must be read, edit or change",
  ]),
  ...["edit", "change"].map((value): [string, string, string, string, string] => [
    `x-may: ${value} on a step of an agent that isn't the main one`,
    "factory.yaml",
    "x-may: read ",
    `x-may: ${value} `,
    "factory.yaml review: its x-may can only be read for a step of reviewer, since only foreman, the blueprint's worker, may change files",
  ]),
  ...["false", "true"].map((value): [string, string, string, string, string] => [
    `x-push: ${value} on a step`,
    "factory.yaml",
    "x-web: true ",
    `x-push: ${value}\n      x-web: true `,
    "factory.yaml research: x-push is gone: write x-may: edit in place of x-push: false, and take out x-push: true",
  ]),
  ...[["last", '"last"'], ["true", "true"], ["2", "2"], ["null", "null"]].map(([value, said]): [string, string, string, string, string] => [
    `x-tests: ${value} on a step`,
    "factory.yaml",
    "to: build\n",
    `to: build\n      x-tests: ${value}\n`,
    `factory.yaml plan: its x-tests can only be first, not ${said}`,
  ]),
  ...([
    ["model: [fable]", "x-model: fable", "", "factory.yaml research: its x-hive.model must be the name of a model"],
    ["may: write", "x-may: change\n      prompt: { file: stages/plan.md }", "\n      prompt: { file: stages/plan.md }", "factory.yaml plan: its x-hive.may must be read, edit or change"],
    ["web: null", "to: build\n", "\n      to: build\n", "factory.yaml plan: its x-hive.web must be true or false"],
    ["subagents: maybe", "to: build\n", "\n      to: build\n", "factory.yaml plan: its x-hive.subagents must be true or false"],
    ["findings: maybe", "to: build\n", "\n      to: build\n", "factory.yaml plan: its x-hive.findings must be true or false"],
    ["tests: last", "to: build\n", "\n      to: build\n", 'factory.yaml plan: its x-hive.tests can only be first, not "last"'],
    ["mcp: docs", "to: build\n", "\n      to: build\n", "factory.yaml plan: its x-hive.mcp must be a list of names of MCP servers"],
    ['card: " "', "to: build\n", "\n      to: build\n", "factory.yaml plan: its x-hive.card must be the name of a label"],
    ["may: edit", "x-may: read ", " ", "factory.yaml review: its x-hive.may can only be read for a step of reviewer, since only foreman, the blueprint's worker, may change files"],
    ['label: " "', "x-label: Flow/research", "", "factory.yaml start: the x-hive.label of its edge to research must be the name of a label"],
    ["label: null", "x-label: Flow/approve-plan", "", "factory.yaml plan: the x-hive.label of its gate approve-plan must be the name of a label"],
  ] as const).map(([key, from, after, problem]): [string, string, string, string, string] => [`x-hive: { ${key} } in place of ${from.trim()}`, "factory.yaml", from, `x-hive: { ${key} }${after}`, problem]),
  ["the label of a first step both ways", "factory.yaml", "x-label: Flow/research", "x-label: Flow/research, x-hive: { label: Flow/research }", "factory.yaml start: its edge to research has both x-label and x-hive.label, so keep only x-hive.label"],
  ["an agent hive can't run", "workers/reviewer/worker.md", "workerRole: review", "workerRole: review\nharness: { type: codex }", "workers/reviewer: it runs on codex, and hive can only run claude-code"],
  ...["ultra", "ultracode"].map((level): [string, string, string, string, string] => [
    `an agent whose reasoningLevel is ${level}`,
    "workers/reviewer/worker.md",
    "workerRole: review",
    `workerRole: review\nharness: { reasoningLevel: ${level} }`,
    `workers/reviewer: its reasoningLevel is "${level}", and hive can only give low, medium, high, xhigh or max`,
  ]),
  ["a reasoningLevel in workerDefaults that hive can't give", "factory.yaml", 'model: ""', 'model: "", reasoningLevel: ultra', 'factory.yaml workerDefaults: its reasoningLevel is "ultra", and hive can only give low, medium, high, xhigh or max'],
  ["an agent setting OFS doesn't have", "workers/reviewer/worker.md", "workerRole:", "role:", "workers/reviewer/worker.md: must NOT have additional properties: role"],
  ["nothing for a repo", "factory.yaml", "repositories: []", "repositories: [null]", "factory.yaml repositories.0: must be object"],
  ["text for its codeForges", "factory.yaml", "repositories: []", "codeForges: gitlab\nrepositories: []", "factory.yaml codeForges: must be array"],
  ...MISDECLARED.map(([what, lines, problem]): [string, string, string, string, string] => [`${what} in a prompt file`, "stages/pr.md", "This is the pr step", `${lines}\nThis is the pr step`, `stages/pr.md: ${problem}`]),
  ["a slot with no name in a worker's text", "workers/reviewer/worker.md", "You are", "<slot/>\nYou are", "workers/reviewer/worker.md: its tag <slot/> has no name"],
  ["a slot with no name in a prompt that it holds itself", "factory.yaml", "prompt: { file: stages/pr.md }", 'prompt: "<slot/>"', "factory.yaml pr: its tag <slot/> has no name"],
];

/** Each row is a routine that hive has, with its one step, the agent of that, what the step's prompt says of running the tests, what no prompt of it may name, how many merged pull requests hive gives its agent, over how many days it gives the repo's runs of the tests, and whether its agent may start subagents. */
const ROUTINES: [routine: string, step: string, agent: string, runs: RegExp, never: RegExp | null, pulls: number, uses: number, subagents: boolean][] = [
  ["flaky-tests", "judge", "judge", /Run `hive test` 10 times, and start all 10 runs at once/, null, 0, 0, false],
  ["security", "audit", "auditor", /Run no tests/, /hive/i, 0, 0, false],
  ["guard", "check", "checker", /Run no tests/, null, 0, 0, false],
  ["lessons", "read", "reader", /Run no tests/, null, 100, 0, false],
  ["promises", "verify", "verifier", /Run no tests/, /hive/i, 0, 0, false],
  ["test-analysis", "analyse", "analyst", /Run `hive test` 3 times, and start all 3 runs at once/, null, 0, 30, false],
  ["doc-promises", "map", "mapper", /Run no tests/, /hive/i, 0, 0, true],
  ["dead-code", "find", "finder", /Run no tests/, /hive/i, 0, 0, true],
];

for (const [routine, step, agent, runs, never, pulls, uses, mayStart] of ROUTINES) {
  test(`the ${routine} routine has one step, with a prompt for it, which says how many runs to make, and for its agent, and one automation, which names that step and hive do`, () => {
    const folder = path.join(import.meta.dirname, "../../routines", routine);
    assert.deepEqual([readRoutine(folder).name, readRoutine(folder).pulls, readRoutine(folder).uses], [routine, pulls, uses]);
    const { steps, agents } = readFactory(folder);
    assert.deepEqual(Object.values(steps).map(({ name, agent, model, card, web, subagents }) => [name, agent, model, card, web, subagents]), [[step, agent, "opus", "Flow/research", false, mayStart]]);
    assert.match(steps[step]!.prompt, runs);
    for (const { name, prompt } of [steps[step]!, agents[agent]!]) {
      assert.notEqual(prompt, "", `${name} has a prompt`);
      if (never !== null) assert.doesNotMatch(prompt, never, `the prompt of ${name} works in any repo`);
    }
    assert.deepEqual(readdirSync(path.join(folder, "automations"), { recursive: true }).sort(), [routine, `${routine}/automation.md`]);
    const { top } = splitTop(readFileSync(path.join(folder, "automations", routine, "automation.md"), "utf8"))!;
    const { name: displayName } = parse(readFileSync(path.join(folder, "factory.yaml"), "utf8"));
    assert.deepEqual(parse(top), { displayName, stage: step, triggers: [{ provider: "hive", event: "do" }] });
    assert.deepEqual(readOwnRoutine(folder), readRoutine(folder), "hive do takes it, and reads what it would with no automation");
  });
}

/** Each row is a state of README.md in which the promises routine reads none of it, and the rule that gives its whole report for that. */
const UNREAD: [what: string, rule: RegExp][] = [
  ["isn't there", /\n- \*\*It isn't there:\*\* `This repo has no README\.md at its root\.`\n/],
  ["is a link that leads out of the repo", /\n- \*\*It is a link that leads out of the repo:\*\* `This repo's README\.md is a link that leads out of the repo, so it wasn't read\.`\n/],
  ["is a link that leads nowhere", /\n- \*\*It is a link that leads nowhere:\*\* `This repo's README\.md is a link that leads nowhere, so there was nothing to read\.`\n/],
  ["can't be read", /\n- \*\*It can't be read,\*\* [^\n]*folder[^\n]*: `This repo's README\.md can't be read: <why>\.` Give why in a few words, with no path in it\.\n/],
];
for (const [what, rule] of UNREAD) {
  test(`the promises routine is told what its whole report is when README.md ${what}, with no card`, () => {
    const { prompt } = readFactory(path.join(import.meta.dirname, "../../routines/promises")).steps.verify!;
    assert.match(prompt, rule);
    assert.match(prompt, /before you open it[^]*In each of these cases, don't read it[^\n]*your whole report is the line given here, there is no card, and you are done:\n\n- /);
  });
}

/** Each row is what the promises routine is told of links and of files that it can't read, and the rule that says so. */
const LINKS: [what: string, rule: RegExp][] = [
  ["to follow a README.md that is a link to where it ends, also through a second link or a linked folder", /`ls -l README\.md`, which shows where a link leads\. Follow a link step by step in the same way, also where a folder on its path is a link, until you know where it ends\./],
  ["to read a README.md that is a link to a file in the repo", /\bOne that ends at a file in the repo is read like any other\./],
  ["to open no file of the code or the tests that is a link out of the repo", /don't open a file of the code or the tests that is a link that leads out of it\b/],
  ["to open or search nothing below a folder that is a link out of the repo", /\bnor open or search anything below a folder that is such a link\./],
  ["to see where a link in the code leads before it opens it", /\bSee where a link leads before you open it, as for `README\.md`\./],
  ["that a promise that rests on such a file, or on one that can't be read, is not settled, and to say which file", /When a promise rests on such a file, or on one that can't be read, it is not settled, and you say which file that is\./],
];
for (const [what, rule] of LINKS) {
  test(`the promises routine is told ${what}`, () => {
    assert.match(readFactory(path.join(import.meta.dirname, "../../routines/promises")).steps.verify!.prompt, rule);
  });
}

/** Each row is what the test-analysis routine is told under "Processors left idle", and the rule that says so. */
const IDLE: [what: string, rule: RegExp][] = [
  ["to take a run's use from the processor seconds that runs.txt gives it", /the average use over the whole run, which is the processor seconds that its line in `\.hive-runs\/runs\.txt` ends with over its seconds\b/],
  ["to take the cost from the same processor seconds", /\bits seconds less those same processor seconds over half its processors\./],
  ["never to take them from the samples", /\bNever take the processor seconds from the samples\b/],
  ["that a run without them, or without its number of processors, lacks the facts, and to say so", /\bA run whose line has no processor seconds, or that has no `run-N-load\.txt` to give its number of processors, lacks the facts for this heading: say so\b/],
];
for (const [what, rule] of IDLE) {
  test(`the test-analysis routine is told, of processors left idle, ${what}`, () => {
    const { prompt } = readFactory(path.join(import.meta.dirname, "../../routines/test-analysis")).steps.analyse!;
    const [, idle] = /\n### Processors left idle\n([^]*?)\n### /.exec(prompt) ?? assert.fail("the prompt has the heading");
    assert.match(idle!, rule);
  });
}

/** Each row is what the doc-promises routine is told of the promises on a factory that the repo only imports, who is told it, which is its agent or each of its subagents, and the rule that says so. */
const IMPORTED: [what: string, who: "agent" | "subagent", rule: RegExp][] = [
  ["to count a promise as imported when no test shows any of it and the repo holds only an import of what does it", "subagent", /\n   - \*\*Imported:\*\* no test asserts any of it, it says what the steps, prompts or workers of a factory do, and this repo holds only an import of what does it: a file under that factory's `imports\/` whose `source` names another repo\./],
  ["to open the file with the import, and not to look for the other repo", "subagent", /\bOpen that file to see that it does, and don't look for the other repo\./],
  ["to count a promise that a test shows in part as before", "subagent", /\n   - \*\*In part:\*\* a test asserts only part of it\. Say what is missing\.\n/],
  ["to count a promise as not shown only when it isn't imported", "subagent", /\n   - \*\*Not shown:\*\* no test asserts any of it, and it isn't imported\.\n/],
  ["that what this repo's own files do, or do otherwise, isn't imported", "subagent", /\bA promise that this repo's own files keep, or do otherwise, is not shown rather than imported, also when it is about a factory with an import: what the factory's own files here set is this repo's code\./],
  ["that a promise on a factory with no such import isn't imported", "subagent", /\bSo is one about a factory that has no such file\./],
  ["to give five numbers that add up", "subagent", /\bfive numbers: how many promises you found, and how many of them are shown, in part, imported and not shown\. The last four add up to the first\./],
  ["to list the imported promises apart, each with the file with the import", "subagent", /\bLast, in a third list, one line for each promise that is imported, with the doc's file and line, the promise as a short quote, and the file with the import, as `[^`\n]*\/imports\/[^`\n]*`\./],
  ["to count a promise as imported when its check shows that it is", "agent", /\n- \*\*It doesn't:\*\* [^\n]*, or count it as imported when it is that by the rules above\./],
  ["that the four counts add up to all the promises, for each doc and for all", "agent", /\bIn each row and in the whole, the promises shown, in part, imported and shown by none add up to all the promises\./],
  ["to give the count of the imported ones also when it is 0, and not to count them by none", "agent", /\bThose on an imported factory are not among those by none, and their count is there also when it is 0\./],
  ["to give each doc's imported promises in the table", "agent", /\n2\. \*\*A table with a row for each doc:\*\* how many promises it has, how many are shown in part, how many are on an imported factory, and how many by none\.\n/],
  ["at the start to list them apart, since their code and tests are in another repo", "agent", /\bList apart those about a factory that this repo only imports, since their code and tests are in another repo\.\n/],
  ["to leave them out of the part with the promises that no test shows", "agent", /\n4\. \*\*Each promise that no test shows,\*\* but those of the sixth part, by doc, one line each: /],
  ["to leave none of them out of their part, nor sum any up", "agent", /\bKeep the lines of the last three short, since there can be hundreds, but leave none out and don't sum any up\./],
  ["to list them in a sixth part of their own, with the repo that each import names", "agent", /\nThe report has these six, in this order:\n[^#]*\n6\. \*\*Each promise on an imported factory that no test here shows,\*\* by doc, one line each: the doc's line, the promise in a short quote, and the file with the import\. Above them, say which repo the `source` of each such file names\.\n/],
  ["to make no card when they are all that there is", "agent", /\bMake one card when no test shows at least one promise that isn't imported, or when the doc says more than the code somewhere\. Otherwise there is no card, also when promises on an imported factory are all that there is\./],
  ["to leave them out of the number in the card's title", "agent", /\bwith how many promises that is, without those on an imported factory\./],
  ["to give the card a title on where the doc says more than the code when that number is 0", "agent", /, without those on an imported factory\. When that number is 0, it says in how many places the docs say more than the code\./],
  ["to give only their number and the repo that the import names in the card, and of the report's lists only the third and the fourth part", "agent", /\n3\. How many promises are on an imported factory, and which repo the import names, when there are any\. Don't list them: their code and tests are in that repo\.\n4\. The third part of the report in full: [^\n]*\n5\. The fourth part of the report in full: [^\n]*\n\n/],
];
/** The text that the doc-promises routine gives each subagent, and all of its prompt but that. */
function mapPrompt(): { agent: string; subagent: string } {
  const parts = readFactory(path.join(import.meta.dirname, "../../routines/doc-promises")).steps.map!.prompt.split("\n````\n");
  assert.equal(parts.length, 3, "the prompt has one text for the subagents");
  return { agent: `${parts[0]}\n${parts[2]}`, subagent: parts[1]! };
}
for (const [what, who, rule] of IMPORTED) {
  test(`the doc-promises routine tells its ${who} ${what}`, () => {
    assert.match(mapPrompt()[who], rule);
  });
}

test("the counts that the doc-promises routine is given as an example add up, and its doc has the same", () => {
  const example = /`((\d+) promises: (\d+) shown by a test, (\d+) in part, (\d+) on an imported factory, (\d+) by none\. \d+ where the doc says more than the code\.)`/.exec(mapPrompt().agent);
  assert.ok(example, "the prompt has the example");
  const [all, ...parts] = example.slice(2).map(Number);
  assert.equal(parts.reduce((sum, part) => sum + part, 0), all);
  const doc = readFileSync(path.join(import.meta.dirname, "../../docs/routines.md"), "utf8");
  assert.ok(doc.includes(`\`${example[1]}\``), "docs/routines.md has the same example");
});

/** Each row is what the test-analysis routine is told of the shards in the history, and the rule that says so. */
const SHARDS: [what: string, rule: RegExp][] = [
  ["to leave every shard out of both headings on the history", /\bFor this heading and the next, leave out every line with `shard`/],
  ["to count only from the first marked shard on, since an earlier line can be a shard with no mark", /When the history has a line with `shard`, also leave out every line whose `time` is before that of the first of those, since an earlier one can be a shard with no mark\./],
  ["to report from which time it counted, and how many shards it left out", /Say under both headings from which time you counted, and how many lines with `shard` you left out\./],
  ["to count all the lines when none is marked", /When no line has `shard`, count all the lines\b/],
  ["to take the full runs from the lines that are left", /\n### The machines\n[^#]*\nTake the full runs that passed from the lines that are left: /],
  ["to take the waits from the lines that are left", /\n### Waiting in line\n\nTake every line that is left, as under The machines, and that has `waited`\./],
];
for (const [what, rule] of SHARDS) {
  test(`the test-analysis routine is told ${what}`, () => {
    assert.match(readFactory(path.join(import.meta.dirname, "../../routines/test-analysis")).steps.analyse!.prompt, rule);
  });
}

/** Each row is what the test-analysis routine is told of how a machine compares with the others, and the rule that says so. */
const MACHINES: [what: string, rule: RegExp][] = [
  ["not to hold the medians of all of a machine's runs against another machine's", /\bDon't hold these medians of two machines against each other\b/],
  ["to compare a run only with full runs that passed on other machines, on the same UTC day and with about as many tests", /\*\*peers\*\*: the full runs that passed on other machines, that ended on the same UTC day, which is the date in `time`, and whose `tests` is within 10% of its own, with exactly 10% still counted\./],
  ["to leave out a run with no tests or too few peers", /\bLeave a run with no `tests`, or with fewer than 3 peers, out of the comparison\./],
  ["to compare each machine with 10 or more compared runs, by the median of its seconds over its peers'", /\bFor each machine with 10 or more compared runs, give how many it has, and its \*\*median ratio\*\*: the median, over those runs, of the run's `seconds` over the median `seconds` of its peers\b/],
  ["to take the ratio of each run before their median", /\bTake that ratio for each run first, and then the median of the ratios\./],
  ["how to take the median seconds of a machine's peers", /\bGive also the median of the `seconds` of those runs, and beside it its peers': the median, over the same runs, of the median `seconds` of each run's peers\./],
  ["to call a machine a finding at a median ratio of 1.25 or more", /\bIt is a finding for each machine whose median ratio is 1\.25 or more\./],
  ["to take the median of what each run took over its peers as the cost", /\bIts cost is the median, over the same runs, of the run's `seconds` less the median `seconds` of its peers\. Take that difference for each run first, and then the median of the differences\./],
  ["to name each machine with too few compared runs, also with none, and that it is no finding", /\bName each machine with fewer than 10 compared runs, with how many it has, also when it has none\. It is no finding\./],
  ["to say that there is nothing to compare when no machine has enough", /\bWhen no machine has 10, say that there is nothing to compare, and it is no finding\./],
  ["to say so when the history has full runs that passed, but none with 3 peers", /\bnone that a heading can use, such as [^\n]*\bno such run with 3 peers\b[^\n]*, say so under that heading, and it is no finding\./],
  ["to give a slow machine's compared runs, its median ratio and its seconds beside its peers' in the card", /\bFor a slow machine, how many of its runs were compared, the median ratio of their seconds to their peers', and its median seconds over those runs beside its peers'\./],
];
for (const [what, rule] of MACHINES) {
  test(`the test-analysis routine is told ${what}`, () => {
    const { prompt } = readFactory(path.join(import.meta.dirname, "../../routines/test-analysis")).steps.analyse!;
    assert.match(prompt, rule);
    assert.doesNotMatch(prompt, /fastest machine/i);
  });
}

const INSIDE = "factory.yaml look: it has steps inside it, and hive runs only one step, with none inside it, in a routine";

const HAS_REPOS = "factory.yaml: it has repositories, and a routine works in the repo that it is started in";

/** Each row ends the spec of a routine in a way that hive can't take, and has the problem that it gives. One with `repos`, in YAML, has those as its repositories, and every other has none. */
const NO_ROUTINE: [what: string, end: string, problem: string, repos?: string][] = [
  ["an entry in repositories", blueprint("to: end"), HAS_REPOS, "{ owner: acme, name: api }"],
  ["an entry in repositories, and steps inside its step", withInside({}), `${INSIDE}\n${HAS_REPOS}`, "{ owner: acme, name: api }"],
  ["x-test-runs", `x-test-runs: 2\n${blueprint("to: end")}`, "factory.yaml: x-test-runs is gone, and the prompt of its step says how many runs of the tests to make"],
  ...["0", "many", "1001", "2.5"].map((value): [string, string, string] => [`x-pulls: ${value}`, `x-pulls: ${value}\n${blueprint("to: end")}`, "factory.yaml: its x-pulls must be a whole number from 1 to 1000"]),
  ...["0", "many", "366", "2.5"].map((value): [string, string, string] => [`x-uses: ${value}`, `x-uses: ${value}\n${blueprint("to: end")}`, "factory.yaml: its x-uses must be a whole number from 1 to 365"]),
  ["no blueprint", "", "factory.yaml: it has no blueprint, so there are no steps to run"],
  ["two steps", blueprint("to: tell }, tell: { worker: one, prompt: Tell., to: end"), "factory.yaml: it has 2 steps, and hive runs only one in a routine"],
  ["steps inside its step, and an agent that isn't there", withInside({ worker: "two" }), `${INSIDE}\nfactory.yaml look: there is no agent two in workers/`],
  ["steps inside its step, and nothing else wrong", withInside({}), INSIDE],
  // It isn't told to put a key on a step inside, since a routine can have none there.
  ...["x-services: all", "x-keep-services: true", "x-without-app: tell", "x-tests: first", "x-findings: true", "x-mcp: [docs]"].flatMap((key): [string, string, string][] => [
    [`steps inside its step, which has ${key}`, withInside({ more: `, ${key}` }), `${INSIDE}\nfactory.yaml look: it has ${key.split(":")[0]}, which does nothing in a routine`],
    [`steps inside its step, one of which has ${key}`, withInside({ inner: `, ${key}` }), `${INSIDE}\nfactory.yaml read: it has ${key.split(":")[0]}, which does nothing in a routine`],
  ]),
  ...["gates: { ok: { prompt: OK?, outputs: A yes. } }", "x-model: opus", "x-web: true", "x-subagents: true", "x-may: edit", "x-card: Bug", "x-push: false"].map((key): [string, string, string] => [
    `steps inside its step, which has ${key}`,
    withInside({ more: `, ${key}` }),
    INSIDE,
  ]),
  ["steps inside its step, which has the blueprint's worker", withInside({ worker: "one" }), INSIDE],
  ["steps inside its step, whose start has an x-label", withInside({ start: "[{ stage: read, when: Always., x-label: Bug }]" }), INSIDE],
  ["steps inside its step, which has a key that hive doesn't know", withInside({ more: ", x-mya: edit" }), `${INSIDE}\nfactory.yaml look: it has x-mya, which hive doesn't know. On a step with steps inside it, hive reads no key of its own`],
  [
    "steps inside its step, whose start has a key that hive doesn't know",
    withInside({ start: "[{ stage: read, when: Always., x-lable: Bug }]" }),
    `${INSIDE}\nfactory.yaml look start: its edge to read has x-lable, which hive doesn't know. On an edge of a start inside a step, hive reads only x-label, flat or under x-hive`,
  ],
  ["a gate", blueprint("to: end, gates: { ok: { prompt: OK?, outputs: A yes. } }"), "factory.yaml look: it has a gate, and no one is asked anything in a routine"],
  ["the web", blueprint("to: end, x-web: true"), "factory.yaml look: it has x-web, and a routine's agent can't use the web"],
  ...["read", "edit", "change"].map((value): [string, string, string] => [`x-may: ${value}`, blueprint(`to: end, x-may: ${value}`), "factory.yaml look: it has x-may, and what a routine's agent may do is fixed"]),
  ...["x-services: all", "x-services: none", "x-services: database", "x-keep-services: true", "x-keep-services: false", "x-without-app: tell", "x-tests: first", "x-findings: true", "x-findings: false", "x-mcp: [docs]", "x-mcp: []"].map((key): [string, string, string] => [
    key,
    blueprint(`to: end, ${key}`),
    `factory.yaml look: it has ${key.split(":")[0]}, which does nothing in a routine`,
  ]),
  ["x-tests: false", blueprint("to: end, x-tests: false"), "factory.yaml look: it has x-tests, which does nothing in a routine\nfactory.yaml look: its x-tests can only be first, not false"],
  ["x-label on one of two edges of its start", startingAt("{ stage: look, when: Labelled., x-label: Flow/look }, { stage: look, when: Any other. }"), "factory.yaml start: its edge to look has x-label, which does nothing in a routine"],
  [
    "x-label: null on one of two edges of its start",
    startingAt("{ stage: look, when: Labelled., x-label: null }, { stage: look, when: Any other. }"),
    "factory.yaml start: its edge to look has x-label, which does nothing in a routine\nfactory.yaml start: the x-label of its edge to look must be the name of a label",
  ],
  [
    "x-label on the only edge of its start",
    startingAt("{ stage: look, when: Labelled., x-label: Flow/look }"),
    "factory.yaml start: its edge to look has x-label, which does nothing in a routine\nfactory.yaml start: it needs exactly one edge without an x-label, for a card with none of the labels, and has 0",
  ],
  ["x-hive.pulls: 0", `x-hive: { pulls: 0 }\n${blueprint("to: end")}`, "factory.yaml: its x-hive.pulls must be a whole number from 1 to 1000"],
  ["x-hive.uses: many", `x-hive: { uses: many }\n${blueprint("to: end")}`, "factory.yaml: its x-hive.uses must be a whole number from 1 to 365"],
  ["x-hive.web", blueprint("to: end, x-hive: { web: true }"), "factory.yaml look: it has x-hive.web, and a routine's agent can't use the web"],
  ["x-hive.may", blueprint("to: end, x-hive: { may: read }"), "factory.yaml look: it has x-hive.may, and what a routine's agent may do is fixed"],
  ...["services: none", "keep-services: false", "without-app: tell", "tests: first", "findings: false", "mcp: [docs]"].map((key): [string, string, string] => [
    `x-hive.${key}`,
    blueprint(`to: end, x-hive: { ${key} }`),
    `factory.yaml look: it has x-hive.${key.split(":")[0]}, which does nothing in a routine`,
  ]),
  ["x-hive.label on one of two edges of its start", startingAt("{ stage: look, when: Labelled., x-hive: { label: Flow/look } }, { stage: look, when: Any other. }"), "factory.yaml start: its edge to look has x-hive.label, which does nothing in a routine"],
  [
    "a label both ways on the only edge of its start",
    startingAt("{ stage: look, when: Labelled., x-label: Flow/look, x-hive: { label: Flow/look } }"),
    "factory.yaml start: its edge to look has x-hive.label, which does nothing in a routine\nfactory.yaml start: its edge to look has both x-label and x-hive.label, so keep only x-hive.label\nfactory.yaml start: it needs exactly one edge without an x-hive.label, for a card with none of the labels, and has 0",
  ],
  ["x-subagents: maybe", blueprint("to: end, x-subagents: maybe"), "factory.yaml look: its x-subagents must be true or false"],
  ["x-push", blueprint("to: end, x-push: false"), "factory.yaml look: x-push is gone: write x-may: edit in place of x-push: false, and take out x-push: true"],
  ["an empty label for its card", blueprint('to: end, x-card: " "'), "factory.yaml look: its x-card must be the name of a label"],
  ["nothing for its card's label", blueprint("to: end, x-card: null"), "factory.yaml look: its x-card must be the name of a label"],
  ["a list for its card's label", blueprint("to: end, x-card: [Flow/research]"), "factory.yaml look: its x-card must be the name of a label"],
  ["an agent that isn't there", blueprint("to: end").replaceAll("one", "two"), "factory.yaml blueprint: there is no agent two in workers/\nfactory.yaml look: there is no agent two in workers/"],
];

/** A step in YAML that goes to `to`, with `more` beside that. */
const leaf = (to: string, more = "", worker = "lead") => `{ worker: ${worker}, prompt: Do it., to: ${to}${more} }`;
/** A step with `stages` inside it, which start at `start`. */
const outer = (stages: string, start: string, to: string, more = "", worker = "shipper") => `{ worker: ${worker}, start: { to: ${start} }, stages: { ${stages} }, to: ${to}${more} }`;
/** The blueprint of a factory with `stages`, which start at `start`. */
const root = (stages: string, start = "ship") => `blueprint: { worker: lead, start: { to: ${start} }, stages: { ${stages} } }\n`;
const EITHER = "[{ stage: tell, when: It is big. }, { stage: end, when: It is small. }]";
const HOLDS = "[{ stage: end, when: It holds. }, { stage: build, when: It fails. }]";
const TELL = `tell: ${leaf("end")}`;

/** Each row is a blueprint with steps inside a step, the step that it starts at, and where a card can go from each of its steps, in their order. */
const FLAT: [what: string, blueprint: string, first: string, next: Record<string, [step: string, when?: string][]>][] = [
  ["with no when on either edge", root(`ship: ${outer(`build: ${leaf("check")}, check: ${leaf("end")}`, "build", "tell")}, ${TELL}`), "build", { build: [["check"]], check: [["tell"]], tell: [["end"]] }],
  ["with a when on the inner edges alone", root(`ship: ${outer(`build: ${leaf(HOLDS)}`, "build", "tell")}, ${TELL}`), "build", { build: [["tell", "It holds."], ["build", "It fails."]], tell: [["end"]] }],
  ["with a when on the outer edges alone", root(`ship: ${outer(`build: ${leaf("end")}`, "build", EITHER)}, ${TELL}`), "build", { build: [["tell", "It is big."], ["end", "It is small."]], tell: [["end"]] }],
  [
    "with a when on both edges",
    root(`ship: ${outer(`build: ${leaf(HOLDS)}`, "build", EITHER)}, ${TELL}`),
    "build",
    { build: [["tell", "It holds. And: It is big."], ["end", "It holds. And: It is small."], ["build", "It fails."]], tell: [["end"]] },
  ],
  [
    "whose inner when ends in no full stop",
    root(`ship: ${outer(`build: ${leaf("[{ stage: end, when: it holds }]")}`, "build", EITHER)}, ${TELL}`),
    "build",
    { build: [["tell", "it holds. And: It is big."], ["end", "it holds. And: It is small."]], tell: [["end"]] },
  ],
  ...[["a question mark", "Does it hold?", "Does it hold?"], ["an exclamation mark", "It holds!", "It holds!"], ["a line break", "It holds.\\n", "It holds."], ["a line break and no full stop", "it holds\\n", "it holds."]].map(
    ([end, when, first]): (typeof FLAT)[number] => [
      `whose inner when ends in ${end}`,
      root(`ship: ${outer(`build: ${leaf(`[{ stage: end, when: "${when}" }]`)}`, "build", EITHER)}, ${TELL}`),
      "build",
      { build: [["tell", `${first} And: It is big.`], ["end", `${first} And: It is small.`]], tell: [["end"]] },
    ],
  ),
  [
    "two levels deep, with a when at each",
    root(`ship: ${outer(`make: ${outer(`build: ${leaf(HOLDS)}`, "build", "[{ stage: end, when: It is made. }, { stage: check, when: It is odd. }]", "", "checker")}, check: ${leaf("make")}`, "make", EITHER)}, ${TELL}`),
    "build",
    {
      build: [["tell", "It holds. And: It is made. And: It is big."], ["end", "It holds. And: It is made. And: It is small."], ["check", "It holds. And: It is odd."], ["build", "It fails."]],
      check: [["build"]],
      tell: [["end"]],
    },
  ],
  ["that goes back to itself", root(`ship: ${outer(`build: ${leaf("end")}`, "build", "[{ stage: ship, when: Again. }, { stage: end, when: Enough. }]")}`), "build", { build: [["build", "Again."], ["end", "Enough."]] }],
  [
    "that a step before it and one after it lead to",
    root(`look: ${leaf("ship")}, ship: ${outer(`check: ${leaf("end")}, build: ${leaf("check")}`, "build", "tell")}, tell: ${leaf("[{ stage: ship, when: More. }, { stage: end, when: Done. }]")}`, "look"),
    "look",
    { look: [["build"]], check: [["tell"]], build: [["check"]], tell: [["build", "More."], ["end", "Done."]] },
  ],
];
for (const [what, blueprint, first, next] of FLAT) {
  test(`a card goes through the steps inside a step ${what}, and then by the outer step's to`, (t) => {
    const factory = readFactory(nested(copyOfFactory(t), blueprint));
    assert.equal(factory.first, first);
    assert.deepEqual(Object.values(factory.steps).map(({ name, next }) => [name, next.map(({ step, when }) => (when === undefined ? [step] : [step, when]))]), Object.entries(next));
  });
}

test("a step says which steps it is in, from the innermost out, each with its worker, and each way on which of them it leaves", (t) => {
  const make = outer(`build: ${leaf(HOLDS)}`, "build", "[{ stage: make, when: Again. }, { stage: end, when: Made. }]", "", "checker");
  const { steps } = readFactory(nested(copyOfFactory(t), root(`ship: ${outer(`make: ${make}, check: ${leaf("end", "", "shipper")}`, "make", "tell")}, ${TELL}`)));
  const ship = { name: "ship", worker: "shipper" };
  assert.deepEqual(Object.values(steps).map(({ name, within }) => [name, within]), [["build", [{ name: "make", worker: "checker" }, ship]], ["check", [ship]], ["tell", []]]);
  assert.deepEqual(
    Object.values(steps).map(({ next }) => next.map(({ step, leaves }) => [step, leaves])),
    [[["build", ["make"]], ["tell", ["make", "ship"]], ["build", undefined]], [["tell", ["ship"]]], [["end", undefined]]],
  );
});

test("a label can start a card at a step with steps inside it, which is at the first of those", (t) => {
  const start = "[{ stage: ship, when: To ship., x-label: Flow/ship }, { stage: tell, when: Any other. }]";
  const factory = readFactory(nested(copyOfFactory(t), root(`ship: ${outer(`build: ${leaf("end")}`, "build", "tell")}, ${TELL}`, start)));
  assert.deepEqual([factory.first, factory.labelled], ["tell", [{ labels: ["Flow/ship"], step: "build" }]]);
});

const FAST_IN = "[{ stage: check, when: Any other. }, { stage: build, when: Fast., x-label: Flow/fast }]";
/** Each row is the edges of the blueprint's start, where ship is a step whose own start leads to build by Flow/fast and else to check, the ways in by a label, and the step that a card with some labels starts at. */
const WAYS_IN: [what: string, start: string, labelled: Factory["labelled"], firsts: [labels: string[], step: string][]][] = [
  ["the only step", "ship", [{ labels: ["Flow/fast"], step: "build" }], [[[], "check"], [["Bug"], "check"], [["Bug", "Flow/fast"], "build"]]],
  [
    "a step by a label",
    "[{ stage: ship, when: To ship., x-label: Flow/ship }, { stage: tell, when: Any other. }]",
    [{ labels: ["Flow/ship", "Flow/fast"], step: "build" }, { labels: ["Flow/ship"], step: "check" }],
    [[[], "tell"], [["Flow/fast"], "tell"], [["Flow/ship"], "check"], [["Flow/fast", "Flow/ship"], "build"]],
  ],
  [
    "a step by the label that its own start has",
    "[{ stage: ship, when: Fast., x-label: Flow/fast }, { stage: tell, when: Any other. }]",
    [{ labels: ["Flow/fast"], step: "build" }],
    [[[], "tell"], [["Flow/fast"], "build"]],
  ],
  [
    "a step for any card without the label that its own start has",
    "[{ stage: tell, when: Fast., x-label: Flow/fast }, { stage: ship, when: Any other. }]",
    [{ labels: ["Flow/fast"], step: "tell" }],
    [[[], "check"], [["Flow/fast"], "tell"]],
  ],
];
for (const [what, start, labelled, firsts] of WAYS_IN) {
  test(`a blueprint's start that leads to ${what} with a start by labels inside it has each way in that a card can take`, (t) => {
    const factory = readFactory(nested(copyOfFactory(t), root(`ship: ${outer(`build: ${leaf("end")}, check: ${leaf("end")}`, FAST_IN, "tell")}, ${TELL}`, start)));
    assert.deepEqual(factory.labelled, labelled);
    assert.deepEqual(firsts.map(([labels]) => [labels, firstStep(factory, labels)]), firsts);
  });
}

/** Gives the foreman of the factory in `folder`, whose worker is called `worker`, the MCP servers `names`, and gives back `folder`. */
function serving(folder: string, worker: string, ...names: string[]): string {
  swap(folder, `workers/${worker}/worker.md`, "workerRole: foreman\n", `workerRole: foreman\nmcpServers: ${JSON.stringify(Object.fromEntries(names.map((name) => [name, { command: `${name}-mcp` }])))}\n`);
  return folder;
}

test("a step inside a step keeps hive's own keys, and may change files only as one of the blueprint's worker", (t) => {
  const { build, check } = readFactory(nested(copyOfFactory(t))).steps;
  assert.deepEqual([build!.model, build!.may, build!.mcp, check!.model, check!.may], ["sonnet", "edit", [], "opus", "read"]);
  const more = ", x-web: true, x-subagents: true, x-card: Bug, x-tests: first, x-findings: true, x-mcp: [files, docs, files], gates: { ok: { prompt: OK?, outputs: A yes. } }";
  const folder = nested(copyOfFactory(t), root(`ship: ${outer(`make: ${leaf("end", more)}`, "make", "end")}`));
  const step = readFactory(serving(folder, "lead", "docs", "files")).steps.make!;
  assert.deepEqual([step.may, step.web, step.subagents, step.card, step.testsFirst, step.findings, step.mcp, step.gates.length], ["change", true, true, "Bug", true, true, ["files", "docs"], 1]);
});

/** A blueprint whose step ship has build and check inside it, with `more` on ship. */
const shipping = (more = "", worker = "shipper") => root(`ship: ${outer(`build: ${leaf("check")}, check: ${leaf("end")}`, "build", "end", more, worker)}`);
const ON_INSIDE = "it has steps inside it, so no agent runs at it";
const TWICE = "more than one step has this name, and each needs one of its own, also inside a step";
const ONE_WITHOUT = "it needs exactly one edge without an x-label, for a card with none of the labels, and has";

/** Each row is a blueprint with steps inside a step that is wrong, and its problems. */
const NESTED_WRONG: [what: string, blueprint: string, problems: string[]][] = [
  ["a step of the name of one inside another", root(`ship: ${outer(`tell: ${leaf("end")}`, "tell", "tell")}, ${TELL}`), [`factory.yaml tell: ${TWICE}`]],
  ["a step of the name of the one that it is in", root(`ship: ${outer(`ship: ${leaf("end")}`, "ship", "end")}`), [`factory.yaml ship: ${TWICE}`]],
  [
    "three steps of one name, at two depths",
    root(`ship: ${outer(`make: ${outer(`build: ${leaf("end")}`, "build", "end", "", "checker")}`, "make", "send")}, send: ${outer(`build: ${leaf("end")}`, "build", "last")}, last: ${outer(`build: ${leaf("end")}`, "build", "end")}`),
    [`factory.yaml build: ${TWICE}`],
  ],
  ["an inner step that goes to one beside the outer step", root(`ship: ${outer(`build: ${leaf("tell")}`, "build", "tell")}, ${TELL}`), ["factory.yaml build: it goes to tell, which isn't a step beside it"]],
  ["an inner step that goes to the step that it is in", root(`ship: ${outer(`build: ${leaf("ship")}`, "build", "end")}`), ["factory.yaml build: it goes to ship, which isn't a step beside it"]],
  ["a step that goes to one inside another", root(`look: ${leaf("build")}, ship: ${outer(`build: ${leaf("end")}`, "build", "end")}`, "look"), ["factory.yaml look: it goes to build, which isn't a step beside it"]],
  ["an inner step that goes to one that isn't there", root(`ship: ${outer(`build: ${leaf("nowhere")}`, "build", "end")}`), ["factory.yaml build: it goes to nowhere, which isn't a step"]],
  ["an outer step that goes to one that isn't there", root(`ship: ${outer(`build: ${leaf("end")}`, "build", "nowhere")}`), ["factory.yaml ship: it goes to nowhere, which isn't a step"]],
  ["a start at a step inside another", root(`ship: ${outer(`build: ${leaf("end")}`, "build", "end")}`, "build"), ["factory.yaml start: it goes to build, which is a step inside another"]],
  ["an inner start at a step that isn't inside", root(`ship: ${outer(`build: ${leaf("end")}`, "tell", "tell")}, ${TELL}`), ["factory.yaml ship start: it goes to tell, which isn't a step right inside ship"]],
  ["an inner start at end", root(`ship: ${outer(`build: ${leaf("end")}`, "end", "end")}`), ["factory.yaml ship start: it goes to end, which isn't a step"]],
  ["no way to end inside a step", root(`ship: ${outer(`build: ${leaf("check")}, check: ${leaf("build")}, out: ${leaf("end")}`, "build", "end")}`), ["factory.yaml ship: no way leads from its start to end inside it"]],
  ["no way to end among its own steps", root(`ship: ${outer(`build: ${leaf("end")}`, "build", "look")}, look: ${leaf("ship")}`), ["factory.yaml blueprint: no way leads from its start to end"]],
  ["the blueprint's worker on the outer step", shipping("", "lead"), ["factory.yaml ship: its worker is lead, the blueprint's own, which can't be the worker of a step with steps inside it"]],
  [
    "a worker that has such a step right inside one of its own",
    root(`ship: ${outer(`make: ${outer(`build: ${leaf("end")}`, "build", "end")}`, "make", "end")}`),
    ["factory.yaml make: its worker is shipper, which is that of ship around it too, and a step with steps inside it needs another worker than those around it"],
  ],
  [
    "a worker that has such a step two levels down in one of its own",
    root(`ship: ${outer(`make: ${outer(`more: ${outer(`build: ${leaf("end")}`, "build", "end")}`, "more", "end", "", "checker")}`, "make", "end")}`),
    ["factory.yaml more: its worker is shipper, which is that of ship around it too, and a step with steps inside it needs another worker than those around it"],
  ],
  ["a worker of the outer step that isn't there", shipping("", "nobody"), ["factory.yaml ship: there is no agent nobody in workers/"]],
  ["gates on the outer step", shipping(", gates: { ok: { prompt: OK?, outputs: A yes. } }"), [`factory.yaml ship: ${ON_INSIDE}: put its gates on a step inside it`]],
  ...["x-model: opus", "x-model: null", "x-web: false", "x-subagents: true", "x-may: read", "x-card: Bug", "x-tests: first", "x-findings: true", "x-mcp: [docs]"].map((key): [string, string, string[]] => [
    `${key} on the outer step`,
    shipping(`, ${key}`),
    [`factory.yaml ship: ${ON_INSIDE}: put its ${key.split(":")[0]} on a step inside it`],
  ]),
  // No step can have it, so it isn't one to put on a step inside.
  ...["x-push: true", "x-push: false"].map((key): [string, string, string[]] => [
    `${key} on the outer step`,
    shipping(`, ${key}`),
    ["factory.yaml ship: x-push is gone: write x-may: edit on a step inside it in place of x-push: false, and take out x-push: true"],
  ]),
  ...["edit", "change"].map((may): [string, string, string[]] => [
    `x-may: ${may} on an inner step of the outer step's worker`,
    root(`ship: ${outer(`build: ${leaf("end", `, x-may: ${may}`, "shipper")}`, "build", "end")}`),
    ["factory.yaml build: its x-may can only be read for a step of shipper, since only lead, the blueprint's worker, may change files"],
  ]),
  ["an x-label on the only edge of an inner start", root(`ship: ${outer(`build: ${leaf("end")}`, "[{ stage: build, when: Always., x-label: Bug }]", "end")}`), [`factory.yaml ship start: ${ONE_WITHOUT} 0`]],
  ["two edges without an x-label on an inner start", root(`ship: ${outer(`build: ${leaf("end")}, check: ${leaf("end")}`, "[{ stage: build, when: Big. }, { stage: check, when: Small. }]", "end")}`), [`factory.yaml ship start: ${ONE_WITHOUT} 2`]],
  ...['" "', "null", "[Bug]"].map((label): [string, string, string[]] => [
    `x-label: ${label} on an inner start`,
    root(`ship: ${outer(`build: ${leaf("end")}, check: ${leaf("end")}`, `[{ stage: build, when: Big., x-label: ${label} }, { stage: check, when: Small. }]`, "end")}`),
    ["factory.yaml ship start: the x-label of its edge to build must be the name of a label"],
  ]),
  ["a key that hive doesn't know on the outer step", shipping(", x-mya: edit"), ["factory.yaml ship: it has x-mya, which hive doesn't know. On a step with steps inside it, hive reads no key of its own"]],
  ["a key that hive doesn't know on an inner start", root(`ship: ${outer(`build: ${leaf("end")}`, "[{ stage: build, when: Always., x-lable: Bug }]", "end")}`), ["factory.yaml ship start: its edge to build has x-lable, which hive doesn't know. On an edge of a start inside a step, hive reads only x-label, flat or under x-hive"]],
  ...["x-label: Flow/ship", "x-pulls: null", "x-uses: []", "x-test-runs: 3", "x-services: all", "x-keep-services: true", "x-without-app: check"].map((key): [string, string, string[]] => {
    const name = key.split(":")[0]!;
    const place = {
      "x-label": "hive reads it only on an edge of a start or on a gate, and not in a routine",
      "x-pulls": "hive reads it only at the top of a routine",
      "x-uses": "hive reads it only at the top of a routine",
      "x-test-runs": "It is gone, and the prompt of a routine's step says how many runs of the tests to make",
    }[name] ?? "It is gone, so take it out";
    return [`${key} on the outer step`, shipping(`, ${key}`), [`factory.yaml ship: it has ${name}, which does nothing there. ${place}`]];
  }),
  [
    "a key of hive's on an inner start",
    root(`ship: ${outer(`build: ${leaf("end")}`, "build, x-may: read", "end")}`),
    ["factory.yaml ship start: it has x-may, which does nothing there. hive reads it only on a step, and not in a routine"],
  ],
  [
    "a key of hive's on an edge of an inner start",
    root(`ship: ${outer(`build: ${leaf("end")}`, "[{ stage: build, when: Always., x-may: read }]", "end")}`),
    ["factory.yaml ship start: its edge to build has x-may, which does nothing there. hive reads it only on a step, and not in a routine"],
  ],
  [
    "a key of hive's on an edge between inner steps",
    root(`ship: ${outer(`build: ${leaf("check").replace("to: check", "to: [{ stage: check, when: Done., x-may: read }]")}, check: ${leaf("end")}`, "build", "end")}`),
    ["factory.yaml build: its edge to check has x-may, which does nothing there. hive reads it only on a step, and not in a routine"],
  ],
  ["x-hive.model on the outer step", shipping(", x-hive: { model: opus }"), [`factory.yaml ship: ${ON_INSIDE}: put its x-hive.model on a step inside it`]],
  ["x-hive.label on the outer step", shipping(", x-hive: { label: Bug }"), ["factory.yaml ship: its x-hive has label, which hive doesn't know there"]],
  ["x-hive.services on the outer step", shipping(", x-hive: { services: all }"), ["factory.yaml ship: its x-hive has services, which hive doesn't know there"]],
  ["an x-hive that is no mapping on the outer step", shipping(", x-hive: true"), ["factory.yaml ship: its x-hive must be a mapping"]],
  ["a key under x-hive on an inner start", root(`ship: ${outer(`build: ${leaf("end")}`, "build, x-hive: { label: Bug }", "end")}`), ["factory.yaml ship start: its x-hive has label, which hive doesn't know there"]],
  ["x-hive.may on an edge of an inner start", root(`ship: ${outer(`build: ${leaf("end")}`, "[{ stage: build, when: Always., x-hive: { may: read } }]", "end")}`), ["factory.yaml ship start: the x-hive of its edge to build has may, which hive doesn't know there"]],
  ["x-hive.label on the only edge of an inner start", root(`ship: ${outer(`build: ${leaf("end")}`, "[{ stage: build, when: Always., x-hive: { label: Bug } }]", "end")}`), ["factory.yaml ship start: it needs exactly one edge without an x-hive.label, for a card with none of the labels, and has 0"]],
  ["x-hive.label on one edge of an inner start and x-label on the other", root(`ship: ${outer(`build: ${leaf("end")}, check: ${leaf("end")}`, "[{ stage: build, when: Big., x-hive: { label: Big } }, { stage: check, when: Small., x-label: Small }]", "end")}`), [`factory.yaml ship start: ${ONE_WITHOUT} 0`]],
  ["an inner step that extends",root(`ship: ${outer("build: { extends: shared/flow, to: end }", "build", "end")}`), ["factory.yaml build: it extends a shared blueprint, which hive can't read yet"]],
  [
    "four problems",
    root(`ship: ${outer(`build: ${leaf("nowhere", ", x-web: maybe")}`, "build", "end", ", x-model: opus", "lead")}`),
    [
      "factory.yaml ship: its worker is lead, the blueprint's own, which can't be the worker of a step with steps inside it",
      `factory.yaml ship: ${ON_INSIDE}: put its x-model on a step inside it`,
      "factory.yaml build: it goes to nowhere, which isn't a step",
      "factory.yaml build: its x-web must be true or false",
    ],
  ],
];
for (const [what, blueprint, problems] of NESTED_WRONG) {
  test(`a factory with steps inside a step and ${what} is refused`, (t) => {
    const folder = nested(copyOfFactory(t), blueprint);
    assert.throws(() => readFactory(folder), (error) => {
      assert.ok(error instanceof FactoryError, String(error));
      assert.deepEqual(error.problems, problems);
      return true;
    });
  });
}

test("a factory with no steps inside a step and no way to end is refused", (t) => {
  const folder = nested(copyOfFactory(t), root(`build: ${leaf("check")}, check: ${leaf("build")}`, "build"));
  assert.throws(() => readFactory(folder), (error) => {
    assert.ok(error instanceof FactoryError, String(error));
    assert.deepEqual(error.problems, ["factory.yaml blueprint: no way leads from its start to end"]);
    return true;
  });
});

/** Each row is a blueprint whose step ship has build inside it, with what hive reads nothing from. */
const NESTED_PASSED: [what: string, blueprint: string][] = [
  ["another tool's settings, inputs and outputs on the outer step", shipping(", x-other: { team: ours }, inputs: What came, outputs: What went")],
  ["another tool's settings on an inner start", root(`ship: ${outer(`build: ${leaf("check")}, check: ${leaf("end")}`, "[{ stage: build, when: Always., x-other: { team: ours } }]", "end")}`)],
];
for (const [what, blueprint] of NESTED_PASSED) {
  test(`a factory with steps inside a step and ${what} is let through`, (t) => {
    assert.deepEqual(Object.keys(readFactory(nested(copyOfFactory(t), blueprint)).steps), ["build", "check"]);
  });
}

/** The end of a routine's spec with a step called look, which has one called read inside it. `more` is on look and `inner` on read. */
function withInside({ worker = "other", start = "read", more = "", inner = "" }: { worker?: string; start?: string; more?: string; inner?: string }): string {
  return `blueprint: { worker: one, start: { to: look }, stages: { look: { worker: ${worker}, start: { to: ${start} }, stages: { read: { worker: one, prompt: Read., to: end${inner} } }, to: end${more} } } }`;
}

/** The end of a routine's spec with a step called look, which goes on as in `rest`. */
function blueprint(rest: string): string {
  return `blueprint: { worker: one, start: { to: look }, stages: { look: { worker: one, prompt: Look., ${rest} } } }`;
}

/** The same, with a start that has `edges`. */
function startingAt(edges: string): string {
  return blueprint("to: end").replace("to: look", `to: [${edges}]`);
}

for (const [what, end, problem, repos = ""] of NO_ROUTINE) {
  test(`a routine with ${what} is refused`, (t) => {
    const folder = mkdtempSync(path.join(tmpdir(), "hive-"));
    t.after(() => rmSync(folder, { recursive: true }));
    writeFileSync(path.join(folder, "factory.yaml"), `schemaVersion: "0.2.0"\nname: A routine\nrepositories: [${repos}]\nworkerDefaults: { model: opus }\n${end}\n`);
    for (const worker of ["one", "other"]) {
      mkdirSync(path.join(folder, "workers", worker), { recursive: true });
      writeFileSync(path.join(folder, "workers", worker, "worker.md"), `---\n${worker === "one" ? "workerRole: foreman\n" : ""}---\nYou look.`);
    }
    assert.throws(() => readRoutine(folder), (error) => {
      assert.ok(error instanceof FactoryError, String(error));
      assert.deepEqual(error.problems, problem.split("\n"));
      return true;
    });
  });
}

/** Each row is the problems of a factory, and the one that it is told by in one line. */
const IN_ONE_LINE: [what: string, problems: string[], told: string][] = [
  ["two problems", ["factory.yaml: it has hooks", "workers/one: it has params"], "factory.yaml: it has hooks"],
  ["a file that isn't YAML, whose problem ends in a colon, and another problem", ["workers/one/worker.md: Missing closing 'quote at line 2, column 1:", "workers/two: it has params"], "workers/one/worker.md: Missing closing 'quote at line 2, column 1"],
  ["a line that leads to the problems of the factory that it imports", ["base.yaml: the factory in it can't be used:", "base.yaml: plan goes to nowhere", "base.yaml: it has hooks"], "base.yaml: plan goes to nowhere"],
  ["such a line before a file that isn't YAML", ["base.yaml: the factory in it can't be used:", "base.yaml: workers/one/worker.md: Missing closing 'quote at line 2, column 1:", "base.yaml: it has hooks"], "base.yaml: workers/one/worker.md: Missing closing 'quote at line 2, column 1"],
];
for (const [what, problems, told] of IN_ONE_LINE) {
  test(`in one line, a factory with ${what} is told by the first that says what is wrong`, () => {
    assert.equal(new FactoryError("/a/factory", problems).inOneLine, `/a/factory can't be used: ${told}`);
  });
}

const SPEC_HEAD = 'schemaVersion: "0.2.0"\nname: A factory\nrepositories: []\n';
const DEFAULTS = "workerDefaults: { model: opus }\n";
const HOOKS = "[{ format: cursor, path: /hooks }]";
const NOT_RUN = "it has hooks, which hive can't run yet";
const NO_AUTH = "its harness has auth, which hive can't carry out yet";
const NO_POLICY = "it has a networkPolicy, which hive can't carry out yet";
const NOT_ELSEWHERE = "it names a runner, and hive runs every agent on this computer";
const NO_ROUTER = "is a router, which hive can't read yet";
const MCP_SERVERS = "{ tickets: { command: tickets-mcp } }";
const SECRETS = "[NPM_TOKEN]";
/** The top of a scorer.md that a one-step factory can have. */
const SCORER = "name: Tone\nscopeMode: task\nlabels: [{ value: good, score: 1 }, { value: bad, score: 0 }]\npassingScore: 0.5\n";
const COMMIT = "0a1b".repeat(10);
/** A suite.yaml that a one-step factory can have, and a file of its tasks/, down to its startingRepoRefs and whole. */
const SUITE = "name: Speed\nscopeMode: task\n";
const TASK_HEAD = "title: Tidy\nprompt: Tidy it.\nsuccessCriteria: It is tidy.\n";
const TASK = `${TASK_HEAD}startingRepoRefs: [github.com:acme/api@${COMMIT}]\n`;
/** The files of a suite with the one task tidy, by their paths from its folder, with `suite` and `task` at the end of the two. */
const suiteWith = (suite: string, task = ""): Record<string, string> => ({ "suite.yaml": `${SUITE}tasks: [tidy]\n${suite}`, "tasks/tidy.yaml": `${TASK}${task}` });
/** The same, with `refs` as the startingRepoRefs of the task, or none. */
const suiteFrom = (refs: string | null): Record<string, string> => ({ ...suiteWith(""), "tasks/tidy.yaml": `${TASK_HEAD}${refs === null ? "" : `startingRepoRefs: [${refs}]\n`}` });

/** A factory.yaml down to its blueprint, whose workerDefaults have a harness with `auth`. */
function headWithAuth(auth: string): string {
  return `${SPEC_HEAD}workerDefaults: { harness: { type: claude-code, model: opus, auth: ${auth} } }\n`;
}

/** The top of a worker.md whose harness has `auth`. */
function workerWithAuth(auth: string): string {
  return `harness: { type: claude-code, model: opus, auth: ${auth} }\n`;
}

/** What a level of a factory has for its workers. */
interface Level {
  mcpServers?: Record<string, object>;
  secrets?: string[];
}
/** An MCP server that is given the secret called `secret`. */
const using = (secret: string) => ({ command: "docs-mcp", env: { TOKEN: `{{${secret}}}` } });
/** One at `url` that is sent the secret A. */
const sending = (url: string) => ({ url, headers: { Authorization: "Bearer {{A}}" } });
const lacks = (secret: string, server = "docs") => `workers/one: its MCP server ${server} uses the secret ${secret}, which the worker doesn't have`;
const noneUses = (secret: string) => `workers/one: no MCP server of it uses its secret ${secret}`;

/** A row of NOT_YET for a factory or a routine that has `top` at its top, `defaults` in its workerDefaults and `own` in its worker. The problems of a routine are the refusal of each key there that isn't empty, and then `problems`. A factory has only those, and its step names each server. */
function withLevels(what: string, { top = {}, defaults = {}, own = {} }: { top?: Level; defaults?: Level; own?: Level }, ...problems: string[]): (typeof NOT_YET)[number] {
  const lines = (level: Level) => Object.entries(level).map(([key, value]) => `${key}: ${JSON.stringify(value)}\n`).join("");
  const refused = Object.entries({ "factory.yaml": top, "factory.yaml workerDefaults": defaults, "workers/one": own }).flatMap(([where, level]) =>
    (["mcpServers", "secrets"] as const).filter((key) => Object.keys(level[key] ?? {}).length > 0).map((key) => `${where}: it has ${key}, which hive can't give an agent yet`),
  );
  const servers = [top, defaults, own].flatMap(({ mcpServers = {} }) => Object.keys(mcpServers));
  const specWith = (step: string) => `${SPEC_HEAD}${lines(top)}workerDefaults: ${JSON.stringify({ model: "opus", ...defaults })}\n${blueprint(step)}`;
  return [what, specWith("to: end"), lines(own), [...refused, ...problems].join("\n"), undefined, undefined, { spec: specWith(`to: end, x-mcp: ${JSON.stringify(servers)}`), problem: problems.join("\n") }];
}
const LEVELS: [where: string, level: "top" | "defaults" | "own"][] = [["at its top", "top"], ["in workerDefaults", "defaults"], ["in a worker", "own"]];
/** A level with the secret A, and a server that uses it. */
const USES_A: Level = { secrets: ["A"], mcpServers: { docs: using("A") } };

/**
 * Each row is a one-step factory by its factory.yaml and the top of its worker
 * one's worker.md, and the problems that hive gives for it, one on each line. The
 * schemas of OFS 0.2.0 pass it, but for one whose name says otherwise. hive reads
 * only that version, carries out none of what the version adds, has no runners or
 * model routers, works with no forge but GitHub, and holds each `requiredRepos` to
 * the factory's `repositories`. It refuses an `x-` key that it doesn't know where
 * it reads its own, one of its own where it doesn't read that one, and a
 * `spawnableBy`, which only the spec's text rules out beside a blueprint. And it
 * says what is wrong with the secrets and the MCP servers that a worker comes to,
 * beside refusing both in a routine. A row with `scorer` is of what only a factory's
 * scorers can't have, and a routine takes it: the top of its scorer tone's scorer.md,
 * or null for none. `suite` is the files of its suite speed, which only a factory is
 * refused for too. In one with `asFactory`, the rest is of a routine alone, and that
 * is the factory.yaml of a factory and its problems, which are an empty text for one
 * that can be used.
 */
const NOT_YET: [what: string, spec: string, worker: string, problem: string, scorer?: string | null, suite?: Record<string, string>, asFactory?: { spec: string; problem: string }][] = [
  ['schemaVersion "0.1"', `${SPEC_HEAD.replace('"0.2.0"', '"0.1"')}${DEFAULTS}${blueprint("to: end")}`, "", 'factory.yaml: its schemaVersion is "0.1", and hive reads only "0.2.0", so change it to "0.2.0"'],
  ["schemaVersion 0.1, a number", `${SPEC_HEAD.replace('"0.2.0"', "0.1")}${DEFAULTS}${blueprint("to: end")}`, "", 'factory.yaml: its schemaVersion is 0.1, and hive reads only "0.2.0", so change it to "0.2.0"'],
  ...[HOOKS, "[]"].flatMap((hooks): [string, string, string, string][] => [
    [`hooks: ${hooks}`, `${SPEC_HEAD}hooks: ${hooks}\n${DEFAULTS}${blueprint("to: end")}`, "", `factory.yaml: ${NOT_RUN}`],
    [`hooks: ${hooks} in workerDefaults`, `${SPEC_HEAD}workerDefaults: { model: opus, hooks: ${hooks} }\n${blueprint("to: end")}`, "", `factory.yaml workerDefaults: ${NOT_RUN}`],
    [`hooks: ${hooks} in a worker`, `${SPEC_HEAD}${DEFAULTS}${blueprint("to: end")}`, `hooks: ${hooks}\n`, `workers/one: ${NOT_RUN}`],
  ]),
  ...["[foreman]", "[]"].map((names): [string, string, string, string] => [
    `spawnableBy: ${names} in a worker`,
    `${SPEC_HEAD}${DEFAULTS}${blueprint("to: end")}`,
    `spawnableBy: ${names}\n`,
    "workers/one: it has spawnableBy, which the spec doesn't allow beside a blueprint",
  ]),
  ...LEVELS.flatMap(([where, level]) => [
    withLevels(`mcpServers ${where}`, { [level]: { mcpServers: { tickets: { command: "tickets-mcp" } } } }),
    withLevels(`secrets ${where}`, { [level]: { secrets: ["NPM_TOKEN"] } }, noneUses("NPM_TOKEN")),
    withLevels(`an MCP server ${where} that uses a secret which is nowhere`, { [level]: { mcpServers: { docs: using("NPM_TOKEN") } } }, lacks("NPM_TOKEN")),
    withLevels(`an MCP server ${where} and the secret that it uses`, { [level]: { mcpServers: { docs: using("NPM_TOKEN") }, secrets: ["NPM_TOKEN"] } }),
  ]),
  withLevels("a secret in a header that the worker doesn't have", { own: { mcpServers: { docs: sending("https://mcp.example.com/mcp") } } }, lacks("A")),
  // A terminal would show the second name as the first, and plain would take its last character for part of the line break after the problem.
  withLevels("two secrets whose names differ only in a carriage return at the end", { own: { secrets: ["A\r"], mcpServers: { docs: using("A") } } }, lacks("A"), noneUses("A␍")),
  withLevels("a worker whose secrets replace those of workerDefaults", { defaults: USES_A, own: { secrets: ["B"] } }, lacks("A"), noneUses("B")),
  withLevels("a worker whose mcpServers replace those of workerDefaults", { defaults: USES_A, own: { mcpServers: { more: using("B") } } }, lacks("B", "more"), noneUses("A")),
  withLevels("a worker whose secrets: [] clears those of workerDefaults", { defaults: USES_A, own: { secrets: [] } }, lacks("A")),
  withLevels("a worker whose mcpServers: {} clears those of workerDefaults", { defaults: USES_A, own: { mcpServers: {} } }, noneUses("A")),
  withLevels(
    "a secret and an MCP server at its top, and a worker that clears those of workerDefaults",
    { top: { secrets: ["B"], mcpServers: { docs: using("A") } }, defaults: { secrets: ["A"], mcpServers: { more: using("B") } }, own: { secrets: [], mcpServers: {} } },
    lacks("A"),
    noneUses("B"),
  ),
  withLevels(
    "a secret and an MCP server at its top, and others in a worker",
    { top: { secrets: ["A"], mcpServers: { docs: using("C") } }, own: { secrets: ["B"], mcpServers: { more: using("D") } } },
    lacks("C"),
    lacks("D", "more"),
    noneUses("A"),
    noneUses("B"),
  ),
  withLevels("one secret both at its top and in a worker", { top: { secrets: ["A"] }, own: { secrets: ["A"] } }, noneUses("A")),
  // The two servers use different secrets, so that one that hid the other would leave a secret that none uses.
  ...([["defaults", "factory.yaml workerDefaults"], ["own", "workers/one"]] as const).map(([level, where]) =>
    withLevels(
      `one name for an MCP server at its top and one of ${where}`,
      { top: USES_A, [level]: { secrets: ["B"], mcpServers: { docs: using("B") } } },
      `${where}: its MCP server docs is at the top of factory.yaml too, and nothing says which of the two counts`,
    ),
  ),
  withLevels("a secret in the command of an MCP server", { top: { secrets: ["A"], mcpServers: { docs: { command: "docs-{{A}}" } } } }, "factory.yaml: its MCP server docs has the secret A in its command, where ps would show it"),
  withLevels(
    "a secret twice in the args of an MCP server",
    { defaults: { secrets: ["A"], mcpServers: { docs: { command: "docs-mcp", args: ["--token", "{{A}}", "--again={{A}}"] } } } },
    "factory.yaml workerDefaults: its MCP server docs has the secret A in its args, where ps would show it",
  ),
  withLevels("a secret in the url of an MCP server", { own: { secrets: ["A"], mcpServers: { docs: { url: "https://mcp.example.com/{{A}}/mcp" } } } }, "workers/one: its MCP server docs has the secret A in its url, where ps would show it"),
  ...([
    ["http://mcp.example.com:8080/mcp", "top", "factory.yaml", "mcp.example.com"],
    ["http://localhost@mcp.example.com/mcp", "defaults", "factory.yaml workerDefaults", "mcp.example.com"],
    [" HTTP://mcp.example.com/mcp", "own", "workers/one", "mcp.example.com"],
    ["http://localhost:port/mcp", "own", "workers/one", "a url that hive can't parse"], // Its port is no number.
    ["http://docs:hunter2@mcp.example.com:port/mcp", "top", "factory.yaml", "a url that hive can't parse"], // Nor is the password in it told.
  ] as const).map(([url, level, where, host]) =>
    withLevels(`a secret in a header to ${JSON.stringify(url)}`, { [level]: { secrets: ["A"], mcpServers: { docs: sending(url) } } }, `${where}: its MCP server docs would send the secret A over http to ${host}`),
  ),
  withLevels("a secret in a header to this computer and one over https", {
    own: { secrets: ["A"], mcpServers: { a: sending("http://localhost:3000/mcp"), b: sending("http://127.0.0.1:3000/mcp"), c: sending("http://[::1]:3000/mcp"), d: sending("https://mcp.example.com/mcp") } },
  }),
  withLevels(
    "a secret with a space in its name, and texts that are no secret",
    { own: { secrets: ["NPM TOKEN"], mcpServers: { docs: { command: "docs-mcp", env: { TOKEN: "{{NPM TOKEN}}", BOTH: "{{NPM TOKEN}}:{{OTHER}}", NONE: "{{}}", BLANK: "{{ }}", "{{NAME}}": "plain", SPACED: "{{ NPM TOKEN }}" } } } } },
    lacks("OTHER"),
    lacks(" NPM TOKEN "),
  ),
  [
    "a worker that its schema refuses, whose secrets are then not settled",
    `${SPEC_HEAD}${DEFAULTS}${blueprint("to: end")}`,
    "secrets: [A]\nshift: night\n",
    "workers/one/worker.md: must NOT have additional properties: shift\nworkers/one: it has secrets, which hive can't give an agent yet",
    undefined,
    undefined,
    { spec: `${SPEC_HEAD}${DEFAULTS}${blueprint("to: end")}`, problem: "workers/one/worker.md: must NOT have additional properties: shift" },
  ],
  ["cloudProviders", `${SPEC_HEAD}cloudProviders: { aws: { roleArn: "arn:aws:iam::123456789012:role/worker" } }\n${DEFAULTS}${blueprint("to: end")}`, "", "factory.yaml: it has cloudProviders, which hive gives no agent, since hive issues no identity for a cloud to trust"],
  ...["{ source: environment }", "{ source: secret, secretName: CLAUDE_KEY }"].flatMap((auth): [string, string, string, string][] => [
    [`harness.auth: ${auth} in workerDefaults`, `${headWithAuth(auth)}${blueprint("to: end")}`, "", `factory.yaml workerDefaults: ${NO_AUTH}`],
    [`harness.auth: ${auth} in a worker`, `${SPEC_HEAD}${DEFAULTS}${blueprint("to: end")}`, workerWithAuth(auth), `workers/one: ${NO_AUTH}`],
  ]),
  ...["{}", "{ deniedHosts: [example.com] }"].flatMap((policy): [string, string, string, string][] => [
    [`networkPolicy: ${policy}`, `${SPEC_HEAD}networkPolicy: ${policy}\n${DEFAULTS}${blueprint("to: end")}`, "", `factory.yaml: ${NO_POLICY}`],
    [`networkPolicy: ${policy} in a worker`, `${SPEC_HEAD}${DEFAULTS}${blueprint("to: end")}`, `networkPolicy: ${policy}\n`, `workers/one: ${NO_POLICY}`],
  ]),
  ["a runner in workerDefaults", `${SPEC_HEAD}workerDefaults: { model: opus, runner: big }\n${blueprint("to: end")}`, "", `factory.yaml workerDefaults: ${NOT_ELSEWHERE}`],
  ["a runner in a worker", `${SPEC_HEAD}${DEFAULTS}${blueprint("to: end")}`, "runner: big\n", `workers/one: ${NOT_ELSEWHERE}`],
  ...[["model", "model: router:base/cheap"], ["harness.model", "harness: { type: claude-code, model: router:base/cheap }"]].flatMap(([key, model]): [string, string, string, string][] => [
    [`a router as ${key} in workerDefaults`, `${SPEC_HEAD}workerDefaults: { ${model} }\n${blueprint("to: end")}`, "", `factory.yaml workerDefaults: its model ${NO_ROUTER}`],
    [`a router as ${key} in a worker`, `${SPEC_HEAD}${DEFAULTS}${blueprint("to: end")}`, `${model}\n`, `workers/one: its model ${NO_ROUTER}`],
  ]),
  ["a router as a step's x-model", `${SPEC_HEAD}${DEFAULTS}${blueprint("x-model: router:base/cheap, to: end")}`, "", `factory.yaml look: its x-model ${NO_ROUTER}`],
  ["extends and no workerDefaults", `${SPEC_HEAD}extends: shared/base\n${blueprint("to: end")}`, "", "factory.yaml: it extends shared settings, which hive can't read yet"],
  ["agentDefaults and no workerDefaults", `${SPEC_HEAD}agentDefaults: { model: opus }\n${blueprint("to: end")}`, "", "factory.yaml: agentDefaults is the spec's old name for workerDefaults, and hive reads only workerDefaults"],
  ["a blueprint that extends, with no worker, start or stages", `${SPEC_HEAD}${DEFAULTS}blueprint: { extends: shared/flow }`, "", "factory.yaml blueprint: it extends a shared blueprint, which hive can't read yet"],
  ["a step that extends", `${SPEC_HEAD}${DEFAULTS}blueprint: { worker: one, start: { to: look }, stages: { look: { extends: shared/flow, to: end } } }`, "", "factory.yaml look: it extends a shared blueprint, which hive can't read yet"],
  ["a worker that extends", `${SPEC_HEAD}${DEFAULTS}${blueprint("to: end")}`, "extends: shared/one\n", "workers/one: it extends a shared worker, which hive can't read yet"],
  ["a repo on gitlab", `${withRepos("{ owner: acme, name: api, codeForge: gitlab }")}${DEFAULTS}${blueprint("to: end")}`, "", "factory.yaml: its repository acme/api is on gitlab, and hive can only work with github"],
  [
    "repos on github, gitlab and bitbucket",
    `${withRepos("{ owner: acme, name: web, codeForge: github }, { owner: acme, name: api, codeForge: gitlab }, { owner: acme, name: app, codeForge: bitbucket }")}${DEFAULTS}${blueprint("to: end")}`,
    "",
    "factory.yaml: its repository acme/api is on gitlab, and hive can only work with github\nfactory.yaml: its repository acme/app is on bitbucket, and hive can only work with github",
  ],
  ["codeForges: [gitlab]", `${SPEC_HEAD}codeForges: [gitlab]\n${DEFAULTS}${blueprint("to: end")}`, "", "factory.yaml: its codeForges has gitlab, and hive can only work with github"],
  [
    "codeForges: [github, gitlab, bitbucket]",
    `${SPEC_HEAD}codeForges: [github, gitlab, bitbucket]\n${DEFAULTS}${blueprint("to: end")}`,
    "",
    "factory.yaml: its codeForges has gitlab, and hive can only work with github\nfactory.yaml: its codeForges has bitbucket, and hive can only work with github",
  ],
  [
    "two requiredRepos that its repositories doesn't have, around one that it has",
    `${withRepos("{ owner: acme, name: api }")}${DEFAULTS}${blueprint("to: end")}`,
    "requiredRepos: [{ owner: acme, name: web }, { owner: acme, name: api }, { owner: other, name: api }]\n",
    "workers/one: its requiredRepos has acme/web, which the factory's repositories doesn't have\nworkers/one: its requiredRepos has other/api, which the factory's repositories doesn't have",
  ],
  ...[["Acme", "api"], ["acme", "API"]].map(([owner, name]): [string, string, string, string] => [
    `${owner}/${name} in requiredRepos and acme/api in its repositories`,
    `${withRepos("{ owner: acme, name: api }")}${DEFAULTS}${blueprint("to: end")}`,
    `requiredRepos: [{ owner: ${owner}, name: ${name} }]\n`,
    `workers/one: its requiredRepos has ${owner}/${name}, which the factory's repositories doesn't have`,
  ]),
  [
    "a requiredRepos entry that parts its owner and name elsewhere than its repositories does",
    `${withRepos("{ owner: acme/web, name: api }")}${DEFAULTS}${blueprint("to: end")}`,
    "requiredRepos: [{ owner: acme, name: web/api }]\n",
    "workers/one: its requiredRepos has acme/web/api, which the factory's repositories doesn't have",
  ],
  ...["edit", "[edit]", "null"].map((value): [string, string, string, string] => [
    `x-mya: ${value} on a step`,
    `${SPEC_HEAD}${DEFAULTS}${blueprint(`to: end, x-mya: ${value}`)}`,
    "",
    "factory.yaml look: it has x-mya, which hive doesn't know. On a step, hive reads x-model, x-subagents and x-card, and outside a routine also x-web, x-may, x-tests, x-findings and x-mcp, each flat or under x-hive",
  ]),
  [
    "x-lable on an edge of the start",
    `${SPEC_HEAD}${DEFAULTS}${startingAt("{ stage: look, when: Any card., x-lable: Flow/look }")}`,
    "",
    "factory.yaml start: its edge to look has x-lable, which hive doesn't know. On an edge of the start, hive reads only x-label, flat or under x-hive, and not in a routine",
  ],
  [
    "x-lable on a gate",
    `${SPEC_HEAD}${DEFAULTS}${blueprint("to: end, gates: { ok: { prompt: OK?, outputs: A yes., x-lable: Flow/ok } }")}`,
    "",
    "factory.yaml look: its gate ok has x-lable, which hive doesn't know. On a gate, hive reads only x-label, flat or under x-hive, and not in a routine",
  ],
  ["x-pull at its top", `${SPEC_HEAD}x-pull: 3\n${DEFAULTS}${blueprint("to: end")}`, "", "factory.yaml: it has x-pull, which hive doesn't know. At the top, hive reads only x-pulls and x-uses, flat or under x-hive, and only in a routine"],
  // One of hive's own keys in each place where it does nothing.
  [
    "x-label on an edge of a step",
    `${SPEC_HEAD}${DEFAULTS}${blueprint("to: [{ stage: end, when: Done., x-label: Flow/done }]")}`,
    "",
    "factory.yaml look: its edge to end has x-label, which does nothing there. hive reads it only on an edge of a start or on a gate, and not in a routine",
  ],
  ["x-label on the start itself", `${SPEC_HEAD}${DEFAULTS}${blueprint("to: end").replace("to: look", "to: look, x-label: Flow/look")}`, "", "factory.yaml start: it has x-label, which does nothing there. hive reads it only on an edge of a start or on a gate, and not in a routine"],
  ["x-model in the blueprint", `${SPEC_HEAD}${DEFAULTS}${blueprint("to: end").replace("worker: one", "worker: one, x-model: opus")}`, "", "factory.yaml blueprint: it has x-model, which does nothing there. hive reads it only on a step"],
  ["x-web in workerDefaults", `${SPEC_HEAD}workerDefaults: { model: opus, x-web: false }\n${blueprint("to: end")}`, "", "factory.yaml workerDefaults: it has x-web, which does nothing there. hive reads it only on a step, and not in a routine"],
  ...["read", "null", "{ team: ours }"].map((value): [string, string, string, string] => [
    `x-may: ${value} in a worker`,
    `${SPEC_HEAD}${DEFAULTS}${blueprint("to: end")}`,
    `x-may: ${value}\n`,
    "workers/one: it has x-may, which does nothing there. hive reads it only on a step, and not in a routine",
  ]),
  ["x-push in a worker", `${SPEC_HEAD}${DEFAULTS}${blueprint("to: end")}`, "x-push: false\n", "workers/one: it has x-push, which does nothing there. It is gone, and x-may on a step took its place"],
  ["x-pulls on a step", `${SPEC_HEAD}${DEFAULTS}${blueprint("to: end, x-pulls: 3")}`, "", "factory.yaml look: it has x-pulls, which does nothing there. hive reads it only at the top of a routine"],
  [
    "x-test-runs on a step",
    `${SPEC_HEAD}${DEFAULTS}${blueprint("to: end, x-test-runs: 2")}`,
    "",
    "factory.yaml look: it has x-test-runs, which does nothing there. It is gone, and the prompt of a routine's step says how many runs of the tests to make",
  ],
  ["x-card on an edge of the start", `${SPEC_HEAD}${DEFAULTS}${startingAt("{ stage: look, when: Any card., x-card: Flow/fast }")}`, "", "factory.yaml start: its edge to look has x-card, which does nothing there. hive reads it only on a step"],
  [
    "x-tests on a gate",
    `${SPEC_HEAD}${DEFAULTS}${blueprint("to: end, gates: { ok: { prompt: OK?, outputs: A yes., x-tests: first } }")}`,
    "",
    "factory.yaml look: its gate ok has x-tests, which does nothing there. hive reads it only on a step, and not in a routine",
  ],
  ["x-may at its top", `${SPEC_HEAD}x-may: read\n${DEFAULTS}${blueprint("to: end")}`, "", "factory.yaml: it has x-may, which does nothing there. hive reads it only on a step, and not in a routine"],
  ["x-services on an edge of a step", `${SPEC_HEAD}${DEFAULTS}${blueprint("to: [{ stage: end, when: Done., x-services: all }]")}`, "", "factory.yaml look: its edge to end has x-services, which does nothing there. It is gone, so take it out"],
  ["x-keep-services on a gate", `${SPEC_HEAD}${DEFAULTS}${blueprint("to: end, gates: { ok: { prompt: OK?, outputs: A yes., x-keep-services: true } }")}`, "", "factory.yaml look: its gate ok has x-keep-services, which does nothing there. It is gone, so take it out"],
  ["x-without-app at its top", `${SPEC_HEAD}x-without-app: look\n${DEFAULTS}${blueprint("to: end")}`, "", "factory.yaml: it has x-without-app, which does nothing there. It is gone, so take it out"],
  // x-hive in each place, also in those where hive reads no key.
  ...["true", "null", "[may]"].map((value): [string, string, string, string] => [`x-hive: ${value} on a step`, `${SPEC_HEAD}${DEFAULTS}${blueprint(`to: end, x-hive: ${value}`)}`, "", "factory.yaml look: its x-hive must be a mapping"]),
  ["x-hive: true on an edge of the start", `${SPEC_HEAD}${DEFAULTS}${startingAt("{ stage: look, when: Any card., x-hive: true }")}`, "", "factory.yaml start: the x-hive of its edge to look must be a mapping"],
  ["x-hive: true on a gate", `${SPEC_HEAD}${DEFAULTS}${blueprint("to: end, gates: { ok: { prompt: OK?, outputs: A yes., x-hive: true } }")}`, "", "factory.yaml look: the x-hive of its gate ok must be a mapping"],
  ["x-hive: true at its top", `${SPEC_HEAD}x-hive: true\n${DEFAULTS}${blueprint("to: end")}`, "", "factory.yaml: its x-hive must be a mapping"],
  ["x-hive: true in a worker", `${SPEC_HEAD}${DEFAULTS}${blueprint("to: end")}`, "x-hive: true\n", "workers/one: its x-hive must be a mapping"],
  ...["mya", "push", "test-runs", "label", "pulls", "x-may"].map((key): [string, string, string, string] => [
    `${key} under x-hive on a step`,
    `${SPEC_HEAD}${DEFAULTS}${blueprint(`to: end, x-hive: { ${key}: 1 }`)}`,
    "",
    `factory.yaml look: its x-hive has ${key}, which hive doesn't know there`,
  ]),
  ["may under x-hive on an edge of the start", `${SPEC_HEAD}${DEFAULTS}${startingAt("{ stage: look, when: Any card., x-hive: { may: read } }")}`, "", "factory.yaml start: the x-hive of its edge to look has may, which hive doesn't know there"],
  ["tests under x-hive on a gate", `${SPEC_HEAD}${DEFAULTS}${blueprint("to: end, gates: { ok: { prompt: OK?, outputs: A yes., x-hive: { tests: first } } }")}`, "", "factory.yaml look: the x-hive of its gate ok has tests, which hive doesn't know there"],
  ["test-runs and may under x-hive at its top", `${SPEC_HEAD}x-hive: { test-runs: 2, may: read }\n${DEFAULTS}${blueprint("to: end")}`, "", "factory.yaml: its x-hive has test-runs, which hive doesn't know there\nfactory.yaml: its x-hive has may, which hive doesn't know there"],
  ["label under x-hive on an edge of a step", `${SPEC_HEAD}${DEFAULTS}${blueprint("to: [{ stage: end, when: Done., x-hive: { label: Bug } }]")}`, "", "factory.yaml look: the x-hive of its edge to end has label, which hive doesn't know there"],
  ["label under x-hive on the start itself", `${SPEC_HEAD}${DEFAULTS}${blueprint("to: end").replace("to: look", "to: look, x-hive: { label: Bug }")}`, "", "factory.yaml start: its x-hive has label, which hive doesn't know there"],
  ["model under x-hive in the blueprint", `${SPEC_HEAD}${DEFAULTS}${blueprint("to: end").replace("worker: one", "worker: one, x-hive: { model: opus }")}`, "", "factory.yaml blueprint: its x-hive has model, which hive doesn't know there"],
  ["web under x-hive in workerDefaults", `${SPEC_HEAD}workerDefaults: { model: opus, x-hive: { web: false } }\n${blueprint("to: end")}`, "", "factory.yaml workerDefaults: its x-hive has web, which hive doesn't know there"],
  ["may under x-hive in a worker", `${SPEC_HEAD}${DEFAULTS}${blueprint("to: end")}`, "x-hive: { may: read }\n", "workers/one: its x-hive has may, which hive doesn't know there"],
  ["x-may and x-hive.may on a step", `${SPEC_HEAD}${DEFAULTS}${blueprint("to: end, x-may: read, x-hive: { may: read }")}`, "", "factory.yaml look: it has both x-may and x-hive.may, so keep only x-hive.may"],
  ["x-label and x-hive.label on a gate", `${SPEC_HEAD}${DEFAULTS}${blueprint("to: end, gates: { ok: { prompt: OK?, outputs: A yes., x-label: Bug, x-hive: { label: Bug } } }")}`, "", "factory.yaml look: its gate ok has both x-label and x-hive.label, so keep only x-hive.label"],
  ["x-pulls and x-hive.pulls at its top", `${SPEC_HEAD}x-pulls: 3\nx-hive: { pulls: 3 }\n${DEFAULTS}${blueprint("to: end")}`, "", "factory.yaml: it has both x-pulls and x-hive.pulls, so keep only x-hive.pulls"],
  ["a router as a step's x-hive.model", `${SPEC_HEAD}${DEFAULTS}${blueprint("x-hive: { model: router:base/cheap }, to: end")}`, "", `factory.yaml look: its x-hive.model ${NO_ROUTER}`],
  ...[
    ["a runner", "runner: big", NOT_ELSEWHERE],
    ["a router as model", "model: router:base/cheap", `its model ${NO_ROUTER}`],
    ["mcpServers", `mcpServers: ${MCP_SERVERS}`, "it has mcpServers, which hive can't give an agent yet"],
    ["secrets", `secrets: ${SECRETS}`, "it has secrets, which hive can't give an agent yet"],
  ].flatMap(([what, key, problem]): (typeof NOT_YET)[number][] => [
    [`${what} in scorerDefaults`, `${SPEC_HEAD}${DEFAULTS}scorerDefaults: { ${key} }\n${blueprint("to: end")}`, "", `factory.yaml scorerDefaults: ${problem}`, null],
    [`${what} in a scorer`, `${SPEC_HEAD}${DEFAULTS}${blueprint("to: end")}`, "", `scorers/tone: ${problem}`, `${SCORER}${key}\n`],
  ]),
  ["a scorer that extends", `${SPEC_HEAD}${DEFAULTS}${blueprint("to: end")}`, "", "scorers/tone: it extends a shared scorer, which hive can't read yet", "name: Tone\nextends: base/tone\n"],
  ...([
    ["a runner in a suite's correctnessScorer", suiteWith("correctnessScorer: { runner: big }\n"), `benchmarks/speed correctnessScorer: ${NOT_ELSEWHERE}`],
    ["a router in a suite's correctnessScorer", suiteWith("correctnessScorer: { model: router:base/cheap }\n"), `benchmarks/speed correctnessScorer: its model ${NO_ROUTER}`],
    ["a router as the model of a suite's configuration", suiteWith("configurations: [{ name: cheap, workers: [{ worker: one, model: router:base/cheap }] }]\n"), `benchmarks/speed configuration cheap: its model ${NO_ROUTER}`],
    ["a router in the harness of a suite's configuration", suiteWith("configurations: [{ name: cheap, workers: [{ worker: one, harness: { type: claude-code, model: router:base/cheap } }] }]\n"), `benchmarks/speed configuration cheap: its model ${NO_ROUTER}`],
    ["an auth in the harness of a suite's configuration", suiteWith("configurations: [{ name: paid, workers: [{ worker: one, harness: { type: claude-code, model: opus, auth: { source: environment } } }] }]\n"), `benchmarks/speed configuration paid: ${NO_AUTH}`],
    ["a task with no startingRepoRefs", suiteFrom(null), "benchmarks/speed/tasks/tidy: it has 0 startingRepoRefs, and hive starts a trial from exactly one"],
    ["a task with two startingRepoRefs", suiteFrom(`github.com:acme/api@${COMMIT}, github.com:acme/web@${COMMIT}`), "benchmarks/speed/tasks/tidy: it has 2 startingRepoRefs, and hive starts a trial from exactly one"],
    ["a task whose repo is on another host", suiteFrom(`gitlab.com:acme/api@${COMMIT}`), "benchmarks/speed/tasks/tidy: its repo is on gitlab.com, and hive starts a trial only from github.com"],
    ["a task whose repo is on another codeForge", suiteFrom(`{ codeForge: gitlab, owner: acme, repo: api, ref: ${COMMIT} }`), "benchmarks/speed/tasks/tidy: its repo is on gitlab, and hive starts a trial only from github.com"],
  ] as [string, Record<string, string>, string][]).map(([what, suite, problem]): (typeof NOT_YET)[number] => [what, `${SPEC_HEAD}${DEFAULTS}${blueprint("to: end")}`, "", problem, null, suite]),
];

/** SPEC_HEAD with `repos`, in YAML, as its repositories. */
function withRepos(repos: string): string {
  return SPEC_HEAD.replace("repositories: []", `repositories: [${repos}]`);
}

/** A folder with `spec` as its factory.yaml, and a worker one, its foreman, with `worker` as the rest of the top of its worker.md. */
function oneStep(t: TestContext, spec: string, worker = ""): string {
  const folder = mkdtempSync(path.join(tmpdir(), "hive-"));
  t.after(() => rmSync(folder, { recursive: true }));
  writeFileSync(path.join(folder, "factory.yaml"), `${spec}\n`);
  mkdirSync(path.join(folder, "workers/one"), { recursive: true });
  writeFileSync(path.join(folder, "workers/one/worker.md"), `---\nworkerRole: foreman\n${worker}---\nYou look.`);
  return folder;
}

/** Writes the scorer.md of the scorer called `slug` of a factory, with `top` as its settings. */
function writeScorer(folder: string, slug: string, top: string, rubric = "\nIs it kind?\n"): void {
  mkdirSync(path.join(folder, "scorers", slug), { recursive: true });
  writeFileSync(path.join(folder, "scorers", slug, "scorer.md"), `---\n${top}---\n${rubric}`);
}

/** Writes the suite called `slug` of a factory, with `files` by their paths from its folder. */
function writeSuite(folder: string, slug: string, files: Record<string, string>): void {
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(folder, "benchmarks", slug, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
}

/** Each row is the settings of each worker of a one-step factory whose blueprint's worker is judge, by their names, and the one problem that it has. */
const FOREMEN: [what: string, workers: Record<string, string>, problem: string][] = [
  ["no foreman, with no workerRole on its worker", { judge: "description: Judges." }, "factory.yaml: no worker is the foreman, and one has to have workerRole: foreman"],
  // Neither is the blueprint's worker, which isn't told as well.
  ["two foremen", { lead: "workerRole: foreman", judge: "workerRole: custom", foreman: "workerRole: foreman" }, "factory.yaml: it has 2 foremen, foreman and lead, and can have only one"],
  ["a foreman that isn't its blueprint's worker", { lead: "workerRole: foreman", judge: "workerRole: custom" }, "factory.yaml blueprint: its worker judge isn't the foreman, which is lead"],
];
for (const [what, workers, problem] of FOREMEN) {
  for (const [kind, read] of [["factory", readFactory], ["routine", readRoutine]] as const) {
    test(`a ${kind} with ${what} is refused`, (t) => {
      const folder = oneStep(t, `${SPEC_HEAD}${DEFAULTS}${blueprint("to: end").replaceAll("one", "judge")}`);
      rmSync(path.join(folder, "workers/one"), { recursive: true });
      for (const [worker, settings] of Object.entries(workers)) {
        mkdirSync(path.join(folder, "workers", worker));
        writeFileSync(path.join(folder, "workers", worker, "worker.md"), `---\n${settings}\n---\nYou look.`);
      }
      assert.throws(() => read(folder), (error) => {
        assert.ok(error instanceof FactoryError, String(error));
        assert.deepEqual(error.problems, [problem]);
        return true;
      });
    });
  }
}

/** Checks that `read` refuses the factory or the routine in `folder` with `problem`, one on each line. */
const refuses = (read: (folder: string) => unknown, folder: string, problem: string) =>
  assert.throws(() => read(folder), (error) => {
    assert.ok(error instanceof FactoryError, String(error));
    assert.deepEqual(error.problems, problem.split("\n"));
    return true;
  });
for (const [what, spec, worker, problem, scorer, suite, asFactory] of NOT_YET) {
  const only = scorer !== undefined ? ", and a routine isn't" : asFactory === undefined ? "" : asFactory.problem === "" ? ", and a factory isn't" : ", a routine also for having it";
  test(`${scorer !== undefined ? "a factory" : asFactory?.problem === "" ? "a routine" : "a factory or a routine"} with ${what} is refused${only}`, (t) => {
    const folder = oneStep(t, spec, worker);
    if (scorer != null) writeScorer(folder, "tone", scorer);
    if (suite !== undefined) writeSuite(folder, "speed", suite);
    if (scorer === undefined) refuses(readRoutine, folder, problem);
    else assert.equal(readRoutine(folder).agent.model, "opus");
    const factory = asFactory === undefined ? folder : oneStep(t, asFactory.spec, worker);
    if (asFactory?.problem === "") assert.equal(readFactory(factory).agents.one!.model, "opus");
    else refuses(readFactory, factory, asFactory?.problem ?? problem);
  });
}

/** Each row is the names of the MCP servers at the top of a factory, of its worker one and of its worker other, the key for them that its step look, of one, and its step tell, of other, have, and its problems. */
const MISNAMED: [what: string, servers: { top?: string[]; one?: string[]; other?: string[] }, steps: { look?: string; tell?: string }, ...problems: string[]][] = [
  ["names an MCP server that no worker has", {}, { look: "x-mcp: [docs]" }, "factory.yaml look: its x-mcp names docs, and its worker one has no MCP server of that name"],
  ["names an MCP server under x-hive that no worker has", {}, { look: "x-hive: { mcp: [docs] }" }, "factory.yaml look: its x-hive.mcp names docs, and its worker one has no MCP server of that name"],
  ["names an MCP server that only another worker has", { other: ["docs"] }, { look: "x-mcp: [docs]", tell: "x-mcp: [docs]" }, "factory.yaml look: its x-mcp names docs, and its worker one has no MCP server of that name"],
  ["names no MCP server, though its worker has two", { one: ["docs", "files"] }, {}, "workers/one: no step of it names its MCP server docs in x-mcp", "workers/one: no step of it names its MCP server files in x-mcp"],
  [
    "leaves its worker's MCP server to a step of another worker",
    { one: ["docs"] },
    { tell: "x-mcp: [docs]" },
    "factory.yaml tell: its x-mcp names docs, and its worker other has no MCP server of that name",
    "workers/one: no step of it names its MCP server docs in x-mcp",
  ],
  ["is the only one that names the MCP server at the top, which is every worker's", { top: ["docs"] }, { look: "x-mcp: [docs]" }, "workers/other: no step of it names its MCP server docs in x-mcp"],
  // The worker's has a Cyrillic letter for its o.
  [
    "names an MCP server that only looks like the one its worker has",
    { one: ["my dоcs"] },
    { look: "x-mcp: [my docs]" },
    "factory.yaml look: its x-mcp names 'my docs', and its worker one has no MCP server of that name",
    "workers/one: no step of it names its MCP server 'my d\\u043ecs' in x-mcp",
  ],
];
for (const [what, { top = [], one = [], other = [] }, { look, tell }, ...problems] of MISNAMED) {
  test(`a factory with a step that ${what} is refused, but not for a card under way`, (t) => {
    const servers = (names: string[]) => `mcpServers: ${JSON.stringify(Object.fromEntries(names.map((name) => [name, { command: "a-mcp" }])))}\n`;
    const step = (worker: string, to: string, more?: string) => `{ worker: ${worker}, prompt: Look., to: ${to}${more === undefined ? "" : `, ${more}`} }`;
    const folder = oneStep(t, `${SPEC_HEAD}${servers(top)}${DEFAULTS}blueprint: { worker: one, start: { to: look }, stages: { look: ${step("one", "tell", look)}, tell: ${step("other", "end", tell)} } }`, servers(one));
    mkdirSync(path.join(folder, "workers/other"));
    writeFileSync(path.join(folder, "workers/other/worker.md"), `---\n${servers(other)}---\nYou tell.`);
    refuses(readFactory, folder, problems.join("\n"));
    assert.equal(readFactory(folder, { anyForeman: true }).first, "look");
  });
}

/** Each row is a blueprint whose worker one has the MCP server docs, and its only problem. */
const NAMED_ALL_THE_SAME: [what: string, spec: string, problem: string][] = [
  ["whose x-mcp is no list", blueprint("to: end, x-mcp: docs"), "factory.yaml look: its x-mcp must be a list of names of MCP servers"],
  [
    "that names it, and another step of the same name that doesn't",
    "blueprint: { worker: one, start: { to: look }, stages: { look: { worker: one, prompt: Look., x-mcp: [docs], to: rest }, rest: { worker: other, start: { to: look }, stages: { look: { worker: one, prompt: Look., to: end } }, to: end } } }",
    `factory.yaml look: ${TWICE}`,
  ],
];
for (const [what, spec, problem] of NAMED_ALL_THE_SAME) {
  test(`a factory with a step ${what} isn't told too that no step names its worker's MCP server`, (t) => {
    const folder = oneStep(t, `${SPEC_HEAD}${DEFAULTS}${spec}`, "mcpServers: { docs: { command: docs-mcp } }\n");
    mkdirSync(path.join(folder, "workers/other"));
    writeFileSync(path.join(folder, "workers/other/worker.md"), "---\n{}\n---\nYou tell.");
    refuses(readFactory, folder, problem);
  });
}

/** What is wrong with a server that the schema refuses is the schema's alone to say, and what is right beside it is still checked. */
test("a factory with MCP servers that the schema refuses is told of what is wrong in the others too", (t) => {
  const servers = {
    a: null,
    b: "docs-mcp",
    c: { command: 7, args: "{{A}}", env: ["{{A}}"] },
    d: { url: 7, headers: { Token: "{{A}}" } },
    e: { command: "docs-mcp", args: [7, "{{A}}"] },
    f: { url: "http://mcp.example.com/mcp", headers: { Number: 7, Token: "{{A}}" } },
    g: { url: "http://mcp.example.com/mcp", headers: ["{{A}}"] },
  };
  const folder = oneStep(t, `${SPEC_HEAD}mcpServers: [docs]\nsecrets: A\n${DEFAULTS}${blueprint("to: end")}`, `mcpServers: ${JSON.stringify(servers)}\nsecrets: [7]\n`);
  assert.throws(() => readFactory(folder), (error) => {
    assert.ok(error instanceof FactoryError, String(error));
    const ofSchema = /^(factory\.yaml|workers\/one\/worker\.md) (mcpServers|secrets)/;
    assert.deepEqual(error.problems.filter((problem) => !ofSchema.test(problem)), [
      "workers/one: its MCP server e has the secret A in its args, where ps would show it",
      "workers/one: its MCP server f would send the secret A over http to mcp.example.com",
    ]);
    return true;
  });
});

/** The worker has a secret that no server uses, which would be told if the schema passed factory.yaml, and one in the args of a server, which a factory is told of all the same. */
test("a factory whose factory.yaml the schema refuses isn't told what its workers come to, and a routine is told only of the schema", (t) => {
  const folder = oneStep(t, `${SPEC_HEAD}shift: night\n${DEFAULTS}${blueprint("to: end")}`, 'secrets: [A, B]\nmcpServers: { docs: { command: docs-mcp, args: ["{{A}}"] } }\n');
  const ofSchema = "factory.yaml: must NOT have additional properties: shift";
  const inArgs = "workers/one: its MCP server docs has the secret A in its args, where ps would show it";
  for (const [read, problems] of [[readFactory, [ofSchema, inArgs]], [readRoutine, [ofSchema]]] as const) {
    assert.throws(() => read(folder), (error) => {
      assert.ok(error instanceof FactoryError, String(error));
      assert.deepEqual(error.problems, problems);
      return true;
    });
  }
});

const AT_TOP_LEVEL = { secrets: ["TOP"], mcpServers: { top: { command: "top-mcp", args: ["--all"], env: { TOKEN: "{{TOP}}" } } } };
const BY_DEFAULT = { secrets: ["DEFAULT", "TOP"], mcpServers: { usual: { url: "https://mcp.example.com/mcp", headers: { Token: "{{DEFAULT}}" }, "x-note": "Ours." } } };
/** Each row is the settings of a worker, and the secrets and the MCP servers that it comes to in a factory with AT_TOP_LEVEL at its top and BY_DEFAULT in its workerDefaults. */
const SETTLED: [what: string, worker: object, secrets: string[], mcpServers: object][] = [
  ["neither key", {}, ["TOP", "DEFAULT"], { ...AT_TOP_LEVEL.mcpServers, usual: { url: "https://mcp.example.com/mcp", headers: { Token: "{{DEFAULT}}" } } }],
  ["both keys", { secrets: ["OWN"], mcpServers: { own: { command: "own-mcp" } } }, ["TOP", "OWN"], { ...AT_TOP_LEVEL.mcpServers, own: { command: "own-mcp" } }],
  ["both keys empty", { secrets: [], mcpServers: {} }, ["TOP"], AT_TOP_LEVEL.mcpServers],
  [
    "both keys, with values that the schema refuses,",
    { secrets: [7, "OWN"], mcpServers: { none: null, run: { command: 7, args: [7, "--all"], env: { NUMBER: 7, TOKEN: "{{OWN}}" } }, sent: { url: 7, headers: { Number: 7, Token: "{{OWN}}" } }, lists: { command: "own-mcp", env: ["{{OWN}}"], headers: ["{{OWN}}"] } } },
    ["TOP", "OWN"],
    { ...AT_TOP_LEVEL.mcpServers, run: { args: ["--all"], env: { TOKEN: "{{OWN}}" } }, sent: { headers: { Token: "{{OWN}}" } }, lists: { command: "own-mcp" } },
  ],
];
for (const [what, worker, secrets, mcpServers] of SETTLED) {
  test(`a worker with ${what} comes to what the top has, and its own or else that of workerDefaults`, () => {
    assert.deepEqual(settled({ top: AT_TOP_LEVEL, defaults: BY_DEFAULT, worker }), { secrets, mcpServers });
  });
}

test("a factory or a routine with a router as the x-model of a step inside a step is refused, and the routine for that step too", (t) => {
  const folder = oneStep(t, `${SPEC_HEAD}${DEFAULTS}${withInside({ inner: ", x-model: router:base/cheap" })}`);
  const problem = `factory.yaml read: its x-model ${NO_ROUTER}`;
  for (const [read, problems] of [[readFactory, [problem]], [readRoutine, [INSIDE, problem]]] as const) {
    assert.throws(() => read(folder), (error) => {
      assert.ok(error instanceof FactoryError, String(error));
      assert.deepEqual(error.problems, problems);
      return true;
    });
  }
});

/** Each row is a factory.yaml down to its blueprint, and the top of worker one's worker.md where it has one, with something that hive lets pass, and runs on opus. It is read as a routine too, but for one with `only`, which a routine can't have. `scorer` is the top of its scorer tone's scorer.md, where it has one, and `suite` the files of its suite speed. */
const TAKEN: [what: string, head: string, worker?: string, only?: "factory", scorer?: string, suite?: Record<string, string>][] = [
  ["a repo on github", `${withRepos("{ owner: acme, name: api, codeForge: github }")}${DEFAULTS}`, "", "factory"],
  ["requiredRepos that its repositories has", `${withRepos("{ owner: acme, name: api }, { owner: acme, name: web }, { owner: acme, name: app }")}${DEFAULTS}`, "requiredRepos: [{ owner: acme, name: web }, { owner: acme, name: api }]\n", "factory"],
  ["codeForges: [github]", `${SPEC_HEAD}codeForges: [github]\n${DEFAULTS}`],
  ["codeForges: []", `${SPEC_HEAD}codeForges: []\n${DEFAULTS}`],
  ["runner: null in workerDefaults", `${SPEC_HEAD}workerDefaults: { model: opus, runner: null }\n`],
  ["runner: null in a worker", `${SPEC_HEAD}${DEFAULTS}`, "runner: null\n"],
  ...["runner: null", "mcpServers: {}", "secrets: []"].flatMap((key): (typeof TAKEN)[number][] => [
    [`${key} in scorerDefaults`, `${SPEC_HEAD}${DEFAULTS}scorerDefaults: { ${key} }\n`],
    [`${key} in a scorer`, `${SPEC_HEAD}${DEFAULTS}`, "", undefined, `${SCORER}${key}\n`],
  ]),
  ["harness.auth: null in workerDefaults", headWithAuth("null")],
  ["harness.auth: null in a worker", `${SPEC_HEAD}${DEFAULTS}`, workerWithAuth("null")],
  ["networkPolicy: null", `${SPEC_HEAD}networkPolicy: null\n${DEFAULTS}`],
  ["networkPolicy: null in a worker", `${SPEC_HEAD}${DEFAULTS}`, "networkPolicy: null\n"],
  ...[["mcpServers", "{}"], ["secrets", "[]"]].flatMap(([key, empty]): [string, string, string][] => [
    [`${key}: ${empty}`, `${SPEC_HEAD}${key}: ${empty}\n${DEFAULTS}`, ""],
    [`${key}: ${empty} in workerDefaults`, `${SPEC_HEAD}workerDefaults: { model: opus, ${key}: ${empty} }\n`, ""],
    [`${key}: ${empty} in a worker`, `${SPEC_HEAD}${DEFAULTS}`, `${key}: ${empty}\n`],
  ]),
  ["cloudProviders: {}", `${SPEC_HEAD}cloudProviders: {}\n${DEFAULTS}`],
  ["another tool's settings at its top", `${SPEC_HEAD}x-warp: { team: ours }\n${DEFAULTS}`],
  ...([
    ["auth: null in the harness of a suite's configuration", suiteWith("configurations: [{ name: free, workers: [{ worker: one, harness: { type: claude-code, model: opus, auth: null } }] }]\n")],
    ...["github", "github.com"].map((forge) => [`a task whose repo has codeForge: ${forge}`, suiteFrom(`{ codeForge: ${forge}, owner: acme, repo: api, ref: ${COMMIT} }`)]),
    ["a suite with no tasks", { "suite.yaml": `${SUITE}tasks: []\n` }],
    ["a folder in benchmarks with tasks and no suite.yaml", { "tasks/tidy.yaml": TASK_HEAD }],
    ["a file in a suite's tasks that is no YAML by its name", { ...suiteWith(""), "tasks/README.md": "Ours.\n" }],
  ] as [string, Record<string, string>][]).map(([what, suite]): (typeof TAKEN)[number] => [what, `${SPEC_HEAD}${DEFAULTS}`, "", undefined, undefined, suite]),
];

for (const [what, head, worker, only, scorer, suite] of TAKEN) {
  test(`a factory ${only === undefined ? "or a routine " : ""}with ${what} can be used`, (t) => {
    const folder = oneStep(t, `${head}${blueprint("to: end")}`, worker);
    if (suite !== undefined) writeSuite(folder, "speed", suite);
    if (scorer !== undefined) writeScorer(folder, "tone", scorer);
    assert.equal(readFactory(folder).agents.one!.model, "opus");
    if (only === undefined) assert.equal(readRoutine(folder).agent.model, "opus");
  });
}

/** Each row is the scorerDefaults of a factory whose workers run on opus, the rest of the top of its scorer.md, and what the scorer then has. */
const SCORERS: [what: string, defaults: string, more: string, has: Partial<Factory["scorers"][number]>][] = [
  ["no model of its own, and none in scorerDefaults", "", "", { name: "Tone", target: { scopeMode: "task" }, labels: [{ value: "good", score: 1 }, { value: "bad", score: 0 }], passingScore: 0.5, samplingRate: 100, model: "", rubric: "Is it kind?" }],
  ["no model of its own, and one in scorerDefaults", "scorerDefaults: { model: haiku }\n", "samplingRate: 0\n", { model: "haiku", samplingRate: 0 }],
  ["a model of its own, and one in scorerDefaults", "scorerDefaults: { model: haiku }\n", "model: sonnet\n", { model: "sonnet" }],
];
for (const [what, defaults, more, has] of SCORERS) {
  test(`readFactory gives a scorer with ${what}`, (t) => {
    const folder = oneStep(t, `${SPEC_HEAD}${DEFAULTS}${defaults}${blueprint("to: end")}`);
    writeScorer(folder, "tone", `${SCORER}${more}`);
    const whole = { ...SCORERS[0]![3], ...has };
    assert.deepEqual(readFactory(folder).scorers, [whole]);
  });
}

test("readFactory gives the stages and the workers that a scorer names, and a label's description, in the order of the scorers' folders", (t) => {
  const folder = oneStep(t, `${SPEC_HEAD}${DEFAULTS}${withInside({ worker: "other" })}`);
  mkdirSync(path.join(folder, "workers/other"));
  writeFileSync(path.join(folder, "workers/other/worker.md"), "---\n---\nYou help.");
  writeScorer(folder, "b", SCORER.replace("scopeMode: task", "workers: [one, other]"));
  writeScorer(folder, "a", SCORER.replace("Tone", "Other").replace("scopeMode: task", "stages: [read]").replace("score: 1 }", "score: 1, description: Kind. }"));
  const { scorers } = readFactory(folder);
  assert.deepEqual(scorers.map(({ name, target }) => [name, target]), [["Other", { stages: ["read"] }], ["Tone", { workers: ["one", "other"] }]]);
  assert.deepEqual(scorers[0]!.labels, [{ value: "good", score: 1, description: "Kind." }, { value: "bad", score: 0 }]);
});

/** Each row is what is swapped in the top of the scorer.md of tone, whose schema passes it, in a factory whose step look has read inside it, and the problem of it. `rubric` is what is below that. */
const SCORED_WRONG: [what: string, from: string, to: string, problem: string, rubric?: string][] = [
  ["a label's value twice", "value: bad", "value: good", "more than one of its labels has the value good"],
  ["no label at or above its passingScore", "score: 1 ", "score: 0.4 ", "none of its labels has a score at or above its passingScore, 0.5"],
  ["no label below its passingScore", "score: 0 ", "score: 0.5 ", "none of its labels has a score below its passingScore, 0.5"],
  ["an empty body", "", "", "it has no rubric below its settings", " \n"],
  ["a stage that is no step", "scopeMode: task", "stages: [read, nosuch]", "its stages has nosuch, which isn't a step"],
  ["a stage that is an outer step", "scopeMode: task", "stages: [look]", "its stages has look, which has steps inside it, so no agent runs at it: name the steps inside it, read, deep and last"],
  ["a worker that is none", "scopeMode: task", "workers: [one, auditor]", "its workers has auditor, and there is no agent auditor in workers/"],
  ["a shared worker by its alias", "scopeMode: task", "workers: [base/one]", "its workers has base/one, and there is no agent base/one in workers/"],
];
/** A factory whose step look has read, mid and last inside it, and mid has deep. */
const deepFactory = (t: TestContext) => {
  const inside = "read: { worker: one, prompt: Read., to: mid }, mid: { worker: third, start: { to: deep }, stages: { deep: { worker: one, prompt: Dig., to: end } }, to: last }, last: { worker: one, prompt: Tell., to: end }";
  const folder = oneStep(t, `${SPEC_HEAD}${DEFAULTS}blueprint: { worker: one, start: { to: look }, stages: { look: { worker: other, start: { to: read }, stages: { ${inside} }, to: end } } }`);
  for (const name of ["other", "third"]) {
    mkdirSync(path.join(folder, "workers", name));
    writeFileSync(path.join(folder, "workers", name, "worker.md"), "---\n---\nYou help.");
  }
  return folder;
};
for (const [what, from, to, problem, rubric] of SCORED_WRONG) {
  test(`a factory whose scorer has ${what} is refused, but for a card under way, which then has no scorers`, (t) => {
    const folder = deepFactory(t);
    writeScorer(folder, "tone", SCORER.replace(from, to), rubric);
    assert.throws(() => readFactory(folder), (error) => {
      assert.ok(error instanceof FactoryError, String(error));
      assert.deepEqual(error.problems, [`scorers/tone: ${problem}`]);
      return true;
    });
    assert.deepEqual(readFactory(folder, { anyForeman: true }).scorers, []);
  });
}

test("a factory with two scorers of one name is refused", (t) => {
  const folder = deepFactory(t);
  for (const slug of ["tone", "again"]) writeScorer(folder, slug, SCORER);
  assert.throws(() => readFactory(folder), (error) => {
    assert.ok(error instanceof FactoryError, String(error));
    assert.deepEqual(error.problems, ["scorers/tone: its name Tone is that of scorers/again too, and each scorer needs one of its own"]);
    return true;
  });
});

test("a card under way reads its factory's scorers, and goes on with none when one asks for what hive can't give", (t) => {
  const folder = deepFactory(t);
  writeScorer(folder, "tone", SCORER);
  assert.deepEqual(readFactory(folder, { anyForeman: true }).scorers.map(({ name }) => name), ["Tone"]);
  // A right one beside it doesn't stay either, also when its schema refuses the wrong one.
  writeScorer(folder, "right", SCORER.replace("Tone", "Right"));
  for (const top of [`${SCORER}runner: big\n`, "name: Tone\nextends: base/tone\n", `${SCORER}grade: high\n`]) {
    writeScorer(folder, "tone", top);
    assert.deepEqual(readFactory(folder, { anyForeman: true }).scorers, []);
  }
});

test("readFactory gives each suite, in the order of their folders, with its tasks in the order of its own list", (t) => {
  const folder = deepFactory(t);
  const other = "9f8e".repeat(10);
  writeSuite(folder, "speed", {
    "suite.yaml": [
      "name: Speed",
      "scopeMode: task",
      "tasks: [tidy, add]",
      "correctnessScorer: { model: haiku }",
      "configurations:",
      "  - { name: as-is }",
      "  - { name: mixed, workers: [{ worker: one, model: sonnet }, { worker: other, harness: { type: codex, model: gpt } }] }",
      "x-hive: { stop-before: [deep, look] }",
      "",
    ].join("\n"),
    "tasks/tidy.yaml": `${TASK}tags: [small]\nx-hive: { card: LAB-123, run: "2026-12-01T09:30:00+01:00", merged: ${other}, labels: [Flow/fast, Bug] }\n`,
    "tasks/add.yaml": `${TASK_HEAD.replace("Tidy\n", "Add\n")}startingRepoRefs: [{ codeForge: github, owner: acme, repo: web, ref: ${other} }]\nx-hive: { run: "2026-12-01T09:30:00Z" }\n`,
  });
  writeSuite(folder, "a", { "suite.yaml": "name: By worker\nworker: other\nx-hive: { stop-before: [] }\n" });
  writeSuite(folder, "b", { "suite.yaml": "name: By stage\nstage: deep\n" });
  writeSuite(folder, "c", { "suite.yaml": "name: By outer stage\nstage: look\n" });
  const text = { prompt: "Tidy it.", successCriteria: "It is tidy." };
  const none = { scorerModel: null,configurations: [], stopBefore: null, tasks: [] };
  assert.deepEqual(readFactory(folder).suites, [
    { ...none, slug: "a", name: "By worker", target: { worker: "other" }, stopBefore: [] },
    { ...none, slug: "b", name: "By stage", target: { stage: "deep" } },
    { ...none, slug: "c", name: "By outer stage", target: { stage: "look" } },
    {
      slug: "speed",
      name: "Speed",
      target: { scopeMode: "task" },
      scorerModel: "haiku",
      configurations: [
        { name: "as-is", workers: [] },
        { name: "mixed", workers: [{ worker: "one", harness: "claude-code", model: "sonnet" }, { worker: "other", harness: "codex", model: "gpt" }] },
      ],
      stopBefore: ["deep", "look"],
      tasks: [
        { slug: "tidy", title: "Tidy", ...text, tags: ["small"], repo: { owner: "acme", repo: "api", commit: COMMIT }, card: "LAB-123", run: "2026-12-01T09:30:00+01:00", merged: other, labels: ["Flow/fast", "Bug"] },
        { slug: "add", title: "Add", ...text, tags: [], repo: { owner: "acme", repo: "web", commit: other }, card: "", run: "2026-12-01T09:30:00Z", merged: "", labels: [] },
      ],
    },
  ]);
});

const NO_TIME = "benchmarks/speed/tasks/tidy: x-hive.run isn't a time in ISO 8601, such as 2026-12-01T09:30:00Z";
/** Each row is the files of the suite speed of a one-step factory, whose schemas pass them but in the last two, and the problem of it. */
const SUITED_WRONG: [what: string, files: Record<string, string>, problem: string][] = [
  ["a task with no file", { "suite.yaml": `${SUITE}tasks: [nosuch]\n` }, "benchmarks/speed: its task nosuch has no file tasks/nosuch.yaml"],
  ["a task that names a file elsewhere", { ...suiteWith(""), "suite.yaml": `${SUITE}tasks: [tidy, ../suite]\n` }, "benchmarks/speed: its task ../suite has no file tasks/../suite.yaml"],
  ["a file that its tasks doesn't name", { ...suiteWith(""), "tasks/more.yaml": TASK }, "benchmarks/speed: tasks/more.yaml isn't in its tasks"],
  ["a task's file that ends in .yml, of which nothing else is told", { ...suiteWith(""), "tasks/more.yml": `${TASK_HEAD}x-hive: { card: 7 }\n` }, "benchmarks/speed: tasks/more.yml isn't in its tasks"],
  ["a configuration's name twice", suiteWith("configurations: [{ name: same }, { name: same }, { name: same }]\n"), "benchmarks/speed: its configuration same is there twice"],
  ["a configuration of a worker that is none", suiteWith("configurations: [{ name: cheap, workers: [{ worker: auditor, model: haiku }] }]\n"), "benchmarks/speed: its configuration cheap names the worker auditor, which isn't there"],
  ["a stage that is no step", { "suite.yaml": "name: Speed\nstage: nosuch\n" }, "benchmarks/speed: its stage nosuch is no step of the blueprint"],
  ["a worker that is none", { "suite.yaml": "name: Speed\nworker: auditor\n" }, "benchmarks/speed: its worker auditor isn't there"],
  ["an unknown key of hive's", suiteWith("x-hive: { stop-after: [look] }\n"), "benchmarks/speed: x-hive has stop-after, which hive doesn't know"],
  ["a task with an unknown key of hive's", suiteWith("", "x-hive: { stop-before: [look] }\n"), "benchmarks/speed/tasks/tidy: x-hive has stop-before, which hive doesn't know"],
  ["an x-hive that is no mapping", suiteWith("x-hive: [look]\n"), "benchmarks/speed: its x-hive must be a mapping"],
  ["a task with an x-hive that is no mapping", suiteWith("", "x-hive: LAB-123\n"), "benchmarks/speed/tasks/tidy: its x-hive must be a mapping"],
  ["a stop-before that names no step", suiteWith("x-hive: { stop-before: [look, nosuch] }\n"), "benchmarks/speed: x-hive.stop-before names nosuch, which is no step of the blueprint"],
  ...["look", "[look, 7]"].map((steps): (typeof SUITED_WRONG)[number] => [`a stop-before that is ${steps}`, suiteWith(`x-hive: { stop-before: ${steps} }\n`), "benchmarks/speed: x-hive.stop-before isn't a list of step names"]),
  ...["123", "fix the export", "LAB", "see LAB-123"].map((card): (typeof SUITED_WRONG)[number] => [`a task whose card is ${card}`, suiteWith("", `x-hive: { card: ${card} }\n`), "benchmarks/speed/tasks/tidy: x-hive.card isn't an issue's name, such as LAB-123"]),
  ...['"2026-12-01"', '"2026-12-01T09:30:00"', '"2026-02-30T09:30:00Z"', '"2026-12-01T25:00:00Z"', "null"].map((run): (typeof SUITED_WRONG)[number] => [`a task whose run is ${run}`, suiteWith("", `x-hive: { run: ${run} }\n`), NO_TIME]),
  ...["0a1b0a1", "main".repeat(10)].map((merged): (typeof SUITED_WRONG)[number] => [`a task whose merged is ${merged}`, suiteWith("", `x-hive: { merged: ${merged} }\n`), "benchmarks/speed/tasks/tidy: x-hive.merged isn't a 40-character commit"]),
  ...["[Bug, 7]", "Bug"].map((labels): (typeof SUITED_WRONG)[number] => [`a task whose labels is ${labels}`, suiteWith("", `x-hive: { labels: ${labels} }\n`), "benchmarks/speed/tasks/tidy: x-hive.labels isn't a list of strings"]),
  ["a key that its schema doesn't have, which is told alone", { "suite.yaml": `${SUITE}seconds: 9\ntasks: [nosuch]\ncorrectnessScorer: { runner: big }\n` }, "benchmarks/speed/suite.yaml: must NOT have additional properties: seconds"],
  ["a task with a key that its schema doesn't have, which is told alone", { ...suiteWith(""), "tasks/tidy.yaml": `${TASK_HEAD}seconds: 9\nx-hive: { card: 7 }\n` }, "benchmarks/speed/tasks/tidy.yaml: must NOT have additional properties: seconds"],
];
for (const [what, files, problem] of SUITED_WRONG) {
  test(`a factory whose suite has ${what} is refused, but not a routine, nor for a card under way, which then has no suites`, (t) => {
    const folder = oneStep(t, `${SPEC_HEAD}${DEFAULTS}${blueprint("to: end")}`);
    writeSuite(folder, "speed", files);
    assert.throws(() => readFactory(folder), (error) => {
      assert.ok(error instanceof FactoryError, String(error));
      assert.deepEqual(error.problems, [problem]);
      return true;
    });
    assert.equal(readRoutine(folder).agent.model, "opus");
    assert.deepEqual(readFactory(folder, { anyForeman: true }).suites, []);
  });
}

test("a factory with two suites of one name is refused", (t) => {
  const folder = oneStep(t, `${SPEC_HEAD}${DEFAULTS}${blueprint("to: end")}`);
  for (const slug of ["speed", "again"]) writeSuite(folder, slug, suiteWith(""));
  assert.throws(() => readFactory(folder), (error) => {
    assert.ok(error instanceof FactoryError, String(error));
    assert.deepEqual(error.problems, ["benchmarks/speed: its name Speed is that of benchmarks/again too"]);
    return true;
  });
});

test("a card under way goes on with none of its factory's suites when one asks for what hive couldn't carry out", (t) => {
  const folder = oneStep(t, `${SPEC_HEAD}${DEFAULTS}${blueprint("to: end")}`);
  writeSuite(folder, "speed", suiteWith(""));
  assert.deepEqual(readFactory(folder, { anyForeman: true }).suites.map(({ slug }) => slug), ["speed"]);
  writeSuite(folder, "other", { "suite.yaml": "name: Other\nscopeMode: task\ncorrectnessScorer: { runner: big }\n" });
  assert.deepEqual(readFactory(folder, { anyForeman: true }).suites, []);
});

/** Each row puts an `x-` key that hive reads nothing from into a copy of the test factory: the file, and what to swap for what. */
const PASSED_OVER: [what: string, file: string, from: string, to: string][] = [
  ["another tool's settings on a step", "factory.yaml", "to: build\n", "to: build\n      x-warp: { team: ours }\n"],
  ["another tool's settings on an edge of the start", "factory.yaml", "x-label: Flow/research }", "x-label: Flow/research, x-warp: { team: ours } }"],
  ["another tool's settings on a gate", "factory.yaml", "x-label: Flow/approve-plan }", "x-label: Flow/approve-plan, x-warp: { team: ours } }"],
  ["another tool's settings at its top", "factory.yaml", "repositories: []", "x-warp: { team: ours }\nrepositories: []"],
  ["a key that hive doesn't know in its blueprint", "factory.yaml", "blueprint:\n", "blueprint:\n  x-mya: edit\n"],
  ["a key that hive doesn't know on the start itself", "factory.yaml", "  start:\n", "  start:\n    x-lable: Flow/plan\n"],
  ["a key that hive doesn't know in workerDefaults", "factory.yaml", "workerDefaults:\n", "workerDefaults:\n  x-mya: edit\n"],
  ["a key that hive doesn't know on an edge of a step", "factory.yaml", "when: Nothing must be fixed. }", "when: Nothing must be fixed., x-lable: Flow/qa }"],
  ["an x-hive with nothing in it on a step", "factory.yaml", "to: build\n", "to: build\n      x-hive: {}\n"],
  ["an x-hive with nothing in it in a worker.md", "workers/reviewer/worker.md", "workerRole: review", "workerRole: review\nx-hive: {}"],
  ["a key that hive doesn't know in a worker.md", "workers/reviewer/worker.md", "workerRole: review", "workerRole: review\nx-mya: edit"],
];
for (const [what, file, from, to] of PASSED_OVER) {
  test(`a factory with ${what} reads as the one without it`, (t) => {
    const folder = flatten(copyOfFactory(t));
    swap(folder, file, from, to);
    assert.deepEqual(readFactory(folder), readFactory(FACTORY));
  });
}

/** Each row is a key of a step that asked for local services, which hive has none of any more, and values of it: those that meant something first, then those that never did. */
const RETIRED: [name: string, values: string[]][] = [
  ["services", ["none", "data", "all", "[db, cache]", "database", "2", "null", '[db, 2, ""]', "{ db: true }"]],
  ["keep-services", ["true", "false", '"true"', "null"]],
  ["without-app", ["build", "plan", "nowhere", "end", "[pr]", "2", "null"]],
];
/** Each row is what the steps plan, which has a gate, and qa, which has none, have of these keys, as lines that end the step's x-hive. */
const PASSED: [what: string, lines: string][] = [
  ...RETIRED.flatMap(([name, values]) =>
    values.flatMap((value): (typeof PASSED)[number][] => [
      [`x-${name}: ${value}`, `      x-${name}: ${value}\n`],
      [`x-hive.${name}: ${value}`, `        ${name}: ${value}\n`],
    ]),
  ),
  ["x-services and x-hive.services at once", "        services: all\n      x-services: data\n"],
];
for (const [what, lines] of PASSED) {
  test(`a factory whose steps have ${what} reads as the one without it`, (t) => {
    const folder = copyOfFactory(t);
    for (const step of ["plan", "qa"]) swap(folder, "factory.yaml", `      prompt: { file: stages/${step}.md }`, `${lines}      prompt: { file: stages/${step}.md }`);
    assert.deepEqual(readFactory(folder), readFactory(FACTORY));
  });
}

/** `data`, of a factory.yaml, with each of the flat `keys` moved under `x-hive` where it stands, at any depth, or with `isDropped`, taken out. */
function under(data: unknown, keys: string[], isDropped = false): unknown {
  if (Array.isArray(data)) return data.map((one) => under(one, keys, isDropped));
  if (typeof data !== "object" || data === null) return data;
  const all = Object.entries(data).map(([key, value]): [string, unknown] => [key, under(value, keys, isDropped)]);
  const ours = all.filter(([key]) => keys.includes(key)).map(([key, value]) => [key.slice("x-".length), value]);
  return Object.fromEntries([...all.filter(([key]) => !keys.includes(key)), ...(ours.length === 0 || isDropped ? [] : [["x-hive", Object.fromEntries(ours)]])]);
}

const ON_STEPS = ["x-may", "x-web", "x-model", "x-subagents", "x-findings", "x-tests", "x-mcp", "x-card", "x-label"];
const AT_TOP = ["x-pulls", "x-uses"];
const flatCopy = (t: TestContext) => {
  const folder = serving(flatten(copyOfFactory(t)), "foreman", "docs");
  swap(folder, "factory.yaml", "to: build\n", "to: build\n      x-mcp: [docs]\n");
  return folder;
};
/** A routine whose keys hive reads from its top and its step. */
const routineWithKeys = (t: TestContext) => oneStep(t, `${SPEC_HEAD}x-pulls: 100\nx-uses: 7\nworkerDefaults: { model: haiku }\n${blueprint("to: end, x-model: opus, x-card: Flow/research, x-subagents: true")}`);
const nestedWithKeys = (t: TestContext) =>
  nested(copyOfFactory(t), root(`ship: ${outer(`build: ${leaf("check", ", x-model: sonnet, x-may: edit")}, check: ${leaf("end")}`, "[{ stage: build, when: Fast., x-label: Flow/fast }, { stage: check, when: Any other. }]", "end")}`));

/** Each row is the flat keys that are moved under x-hive, what they are moved in, how that is made with flat keys, and how it is read. */
const MOVED: [keys: string[], what: string, make: (t: TestContext) => string, read: (folder: string) => unknown][] = [
  ...ON_STEPS.map((key): (typeof MOVED)[number] => [[key], "the test factory", flatCopy, readFactory]),
  ...AT_TOP.map((key): (typeof MOVED)[number] => [[key], "a routine", routineWithKeys, readRoutine]),
  [ON_STEPS, "the test factory", flatCopy, readFactory],
  [ON_STEPS, "a factory with steps inside a step", nestedWithKeys, readFactory],
];
for (const [keys, what, make, read] of MOVED) {
  test(`${what} with ${keys.join(", ")} under x-hive reads as the one with flat keys`, (t) => {
    const folder = make(t);
    const file = path.join(folder, "factory.yaml");
    const flat = parse(readFileSync(file, "utf8"));
    const before = read(folder);
    writeFileSync(file, stringify(under(flat, keys)));
    assert.doesNotMatch(readFileSync(file, "utf8"), new RegExp(`(${keys.join("|")}):`));
    assert.deepEqual(read(folder), before);
    // Or what is read alike could be a key that went unread both times.
    writeFileSync(file, stringify(under(flat, keys, true)));
    let without: unknown;
    try {
      without = read(folder);
    } catch (error) {
      assert.ok(error instanceof FactoryError, String(error));
    }
    assert.notDeepEqual(without, before);
  });
}

test("a routine with x-hive at its top and on its step reads as the one with flat keys", (t) => {
  const folder = routineWithKeys(t);
  swap(folder, "factory.yaml", "x-uses: 7\n", "");
  const flat = readRoutine(folder);
  swap(folder, "factory.yaml", "x-pulls: 100", "x-hive: { pulls: 100 }");
  swap(folder, "factory.yaml", "x-model: opus, x-card: Flow/research, x-subagents: true", "x-hive: { model: opus, card: Flow/research, subagents: true }");
  const { pulls, step } = readRoutine(folder);
  assert.deepEqual([pulls, step.model, step.card, step.subagents], [100, "opus", "Flow/research", true]);
  assert.deepEqual(readRoutine(folder), flat);
});

/** The git blob hash of each file that schemas/ofs-0.2.0 copies from OFS, as the card that brought it gives it. */
const SCHEMA_FILES: Record<string, string> = {
  "automation.schema.json": "52f8317b3d11a7a363a64ff6919660713fadc676",
  "benchmark-suite.schema.json": "c0adf76df419b8b68fd3dd658febd822d0be84df",
  "benchmark-task.schema.json": "9ebf5aa1f9b876e2ccf333232cf9c2a9f51ae461",
  "common.schema.json": "206fb4ff231ff3441cbcbc8fcdd4477cffefb026",
  "component-exports.schema.json": "ef3fa532b25256ccb268d01829e1dfcd791cae54",
  "factory.schema.json": "77bfb995401537c6120b498dfec5c2add2e1bcfe",
  "worker.schema.json": "e3a1e4e1bb1bbcac15f52502db9eebb889c1f6fa",
  "import.schema.json": "4608cead5576e46b53f787cf3782eb369db725dd",
  "runner.schema.json": "8a5b44fab96c677214b74d780ee956dd7873a6a1",
  "scorer.schema.json": "d52765d0e6fd81469f5cd558ddbdc242d4a2f677",
  "settings.schema.json": "96d25c229968f6e4fd5e6864c95102a9151eb5db",
  "webhook.schema.json": "720944cf7a8052655268e8b656731d4cab86d621",
  LICENSE: "a279af8db574102f4cf33648c1f8fa8095cf2fd7",
};

test("schemas/ofs-0.2.0 holds OFS's files byte for byte, as SOURCE.md lists them, and the schemas of 0.1 are gone", () => {
  const hive = path.join(import.meta.dirname, "../..");
  const folder = path.join(hive, "schemas/ofs-0.2.0");
  assert.deepEqual(readdirSync(folder).sort(), [...Object.keys(SCHEMA_FILES), "SOURCE.md"].sort());
  const listed = Object.fromEntries([...readFileSync(path.join(folder, "SOURCE.md"), "utf8").matchAll(/^\| `([^`]+)` \| `([0-9a-f]{40})` \|$/gm)].map(([, file, hash]) => [file!, hash!]));
  assert.deepEqual(listed, SCHEMA_FILES, "SOURCE.md lists the hash of each file");
  for (const file of Object.keys(SCHEMA_FILES)) {
    const bytes = readFileSync(path.join(folder, file));
    const blob = createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
    assert.equal(blob, listed[file], `${file} is as OFS has it`);
  }
  const old = ["ofs", "0.1"].join("-");
  assert.equal(existsSync(path.join(hive, "schemas", old)), false);
  const naming = ["src", "test", "docs"].flatMap((top) => readdirSync(path.join(hive, top), { recursive: true, encoding: "utf8" }).map((file) => path.join(top, file)))
    .filter((file) => statSync(path.join(hive, file)).isFile() && readFileSync(path.join(hive, file), "utf8").includes(old));
  assert.deepEqual(naming, [], `nothing names schemas/${old}`);
});

/** Puts a folder in the place of `file`. */
const asFolder = (file: string) => (folder: string) => {
  rmSync(path.join(folder, file));
  mkdirSync(path.join(folder, file));
};
const IS_FOLDER = "EISDIR: illegal operation on a directory, read";

/** Closes the folder at `at` in a factory, and gives it back, for the test to open again. */
const closing = (at: string) => (folder: string) => {
  mkdirSync(path.join(folder, at), { recursive: true });
  chmodSync(path.join(folder, at), 0o000);
  return path.join(folder, at);
};
/** Puts a link to nothing in the place of `file`. */
const asLink = (file: string) => (folder: string) => {
  rmSync(path.join(folder, file), { recursive: true });
  symlinkSync("nowhere", path.join(folder, file));
};
const NO_ENTRY = "ENOENT: no such file or directory";

/** Each row is something of a factory that is there and can't be read, how it is made so in a copy of the test factory, which gives the folder that it closed, and the start of each problem it gives. */
const UNREADABLE: [what: string, make: (folder: string) => string | void, ...starts: string[]][] = [
  ["its own folder closed", closing("."), "factory.yaml: it can't be read: EACCES", "workers: it can't be read: EACCES"],
  ["a factory.yaml that is a link to nothing", asLink("factory.yaml"), `factory.yaml: it can't be read: ${NO_ENTRY}`],
  ["a workers that is closed", closing("workers"), "workers: it can't be read: EACCES"],
  ["a workers that is a link to nothing", asLink("workers"), `workers: it can't be read: ${NO_ENTRY}`],
  ["a worker whose folder is closed", closing("workers/reviewer"), "workers/reviewer/worker.md: it can't be read: EACCES"],
  ["a worker whose folder is a link to nothing", asLink("workers/reviewer"), `workers/reviewer/worker.md: it can't be read: ${NO_ENTRY}`],
  ["a worker.md that is a link to nothing", asLink("workers/reviewer/worker.md"), `workers/reviewer/worker.md: it can't be read: ${NO_ENTRY}`],
  ["a prompt in a folder that is closed", (folder) => { swap(folder, "factory.yaml", "{ file: stages/pr.md }", "{ file: more/pr.md }"); return closing("more")(folder); }, "factory.yaml pr: its prompt more/pr.md can't be read: EACCES"],
  ["a prompt two folders below a link to nothing", (folder) => { swap(folder, "factory.yaml", "{ file: stages/pr.md }", "{ file: more/deep/down/pr.md }"); symlinkSync("nowhere", path.join(folder, "more")); }, `factory.yaml pr: its prompt more/deep/down/pr.md can't be read: ${NO_ENTRY}`],
  ["a prompt that is a link to nothing", asLink("stages/pr.md"), `factory.yaml pr: its prompt stages/pr.md can't be read: ${NO_ENTRY}`],
  ["a factory.yaml that is a folder", asFolder("factory.yaml"), `factory.yaml: it can't be read: ${IS_FOLDER}`],
  ["a factory.yaml that is closed", (folder) => chmodSync(path.join(folder, "factory.yaml"), 0o000), "factory.yaml: it can't be read: EACCES"],
  ["a worker.md that is a folder", asFolder("workers/reviewer/worker.md"), `workers/reviewer/worker.md: it can't be read: ${IS_FOLDER}`],
  ["a workers that is a file", (folder) => { rmSync(path.join(folder, "workers"), { recursive: true }); writeFileSync(path.join(folder, "workers"), ""); }, "workers: it can't be read: ENOTDIR"],
  ["a prompt that is a folder", asFolder("stages/pr.md"), `factory.yaml pr: its prompt stages/pr.md can't be read: ${IS_FOLDER}`],
  ["a prompt that is closed", (folder) => chmodSync(path.join(folder, "stages/pr.md"), 0o000), "factory.yaml pr: its prompt stages/pr.md can't be read: EACCES"],
];
for (const [what, make, ...starts] of UNREADABLE) {
  test(`a factory with ${what} is refused, with why`, (t) => {
    const folder = copyOfFactory(t);
    const shut = make(folder);
    try {
      assert.throws(() => readFactory(folder), (error) => {
        assert.ok(error instanceof FactoryError, String(error));
        assert.deepEqual(error.problems.map((problem, index) => problem.slice(0, starts[index]?.length)), starts);
        return true;
      });
    } finally {
      if (typeof shut === "string") chmodSync(shut, 0o700); // So that it can be cleared away.
    }
  });
}

/** Each row is a worker.md without the two lines of `---` that OFS has around its settings. */
const UNFENCED: [what: string, text: string][] = [
  ["no closing ---", "---\nworkerRole: review\nYou review.\n"],
  ["no opening ---", "workerRole: review\n---\nYou review.\n"],
  ["text before its opening ---", "You review.\n---\nworkerRole: review\n---\nBe strict.\n"],
  ["no --- at all", "You review.\n"],
  ["line ends that are CR alone", "---\rworkerRole: review\r---\rYou review.\r"],
];
for (const [what, text] of UNFENCED) {
  test(`a factory with a worker.md with ${what} is refused, with only that problem`, (t) => {
    const folder = copyOfFactory(t);
    writeFileSync(path.join(folder, "workers/reviewer/worker.md"), text);
    assert.throws(() => readFactory(folder), (error) => {
      assert.ok(error instanceof FactoryError, String(error));
      assert.deepEqual(error.problems, ["workers/reviewer/worker.md: it must start with a line of --- and have a second one that ends its settings"]);
      return true;
    });
  });
}

/** Each row is a worker.md with its two lines of `---`, and the role and the prompt that its agent then has. */
const FENCED: [what: string, text: string, role: string, prompt: string][] = [
  ["an empty block", "---\n---\nYou review.\n", "custom", "You review."],
  ["CRLF line ends", "---\r\nworkerRole: review\r\n---\r\nYou review.\r\n", "review", "You review."],
  ["nothing after its closing ---, not even a line end", "---\nworkerRole: review\n---", "review", ""],
];
for (const [what, text, role, prompt] of FENCED) {
  test(`a factory with a worker.md with ${what} can be used`, (t) => {
    const folder = copyOfFactory(t);
    writeFileSync(path.join(folder, "workers/reviewer/worker.md"), text);
    const { reviewer } = readFactory(folder).agents;
    assert.deepEqual([reviewer!.role, reviewer!.prompt], [role, prompt]);
  });
}

test("what is in workers/ with no worker.md, such as a stray file or a link to a folder, is no worker", (t) => {
  const folder = copyOfFactory(t);
  writeFileSync(path.join(folder, "workers/notes.md"), "Notes.");
  mkdirSync(path.join(folder, "workers/empty"));
  symlinkSync("../stages", path.join(folder, "workers/linked"));
  assert.deepEqual(readFactory(folder), readFactory(FACTORY));
});

test("wrong declarations are listed with the factory's other problems, in their order, and once for a file that two steps share", (t) => {
  const folder = copyOfFactory(t);
  swap(folder, "factory.yaml", "{ file: stages/plan.md }", "{ file: ./stages/pr.md }");
  swap(folder, "factory.yaml", "to: build\n", "to: build\n      x-web: maybe\n");
  swap(folder, "stages/pr.md", "This is", '<slot/>\n<slot name="one">\n<choice name="two"/>\nThis is');
  assert.throws(() => readFactory(folder), (error) => {
    assert.ok(error instanceof FactoryError);
    assert.deepEqual(error.problems, [
      "factory.yaml plan: its x-web must be true or false",
      "stages/pr.md: its tag <slot/> has no name",
      'stages/pr.md: its tag <slot name="one"> is never closed',
      'stages/pr.md: its tag <choice name="two"/> has no default',
    ]);
    return true;
  });
});

for (const [what, file, from, to, problem] of BROKEN) {
  test(`a factory with ${what} is refused`, (t) => {
    const folder = flatten(copyOfFactory(t));
    swap(folder, file, from, to);
    assert.throws(() => readFactory(folder), (error) => {
      assert.ok(error instanceof FactoryError);
      assert.deepEqual(error.problems, [problem]);
      return true;
    });
  });
}

/** Each row is a name that OFS keeps for itself, so that no step can have it. */
const RESERVED = ["start", "end", "foreman"];
for (const name of RESERVED) {
  test(`a factory with a step named ${name} is refused, and not for anything else in that step`, (t) => {
    const withStep = (called: string) => {
      const folder = copyOfFactory(t);
      swap(folder, "factory.yaml", "\n  stages:\n", `\n  stages:\n    ${called}: { worker: foreman, prompt: Look., to: end }\n`);
      return folder;
    };
    assert.ok(Object.hasOwn(readFactory(withStep("spare")).steps, "spare")); // The problems don't name the step.
    assert.throws(() => readFactory(withStep(name)), (error) => {
      assert.ok(error instanceof FactoryError);
      assert.deepEqual(error.problems, ["factory.yaml blueprint.stages: must NOT be valid", "factory.yaml blueprint.stages: property name must be valid"]);
      return true;
    });
  });
}
