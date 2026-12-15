import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { FactoryError, readFactory } from "../src/factory.ts";
import { copyOfDefault, copyWithNoModels, swap } from "./fake-claude.ts";

const DEFAULT = path.join(import.meta.dirname, "../factories/default");

test("the default factory reads as plan, build, review, pr", () => {
  const factory = readFactory(DEFAULT);
  assert.equal(factory.first, "plan");
  assert.equal(factory.mainAgent, "foreman");
  const steps = Object.values(factory.steps);
  assert.deepEqual(
    steps.map((step) => [step.name, step.agent, step.gates.map((gate) => gate.name), step.next.map((next) => next.step)]),
    [
      ["plan", "foreman", [], ["build"]],
      ["build", "foreman", [], ["review"]],
      ["review", "reviewer", [], ["pr", "build"]],
      ["pr", "foreman", [], ["end", "review"]],
    ],
  );
  for (const { name, prompt } of [...steps, ...Object.values(factory.agents)]) assert.notEqual(prompt, "", `${name} has a prompt`);
  assert.deepEqual(steps.map(({ model }) => model), ["opus", "opus", "opus", "sonnet"], "only pr, the mechanical step, runs on a smaller model");
});

test("a step runs on its own model, or else its agent's, or else the factory's", (t) => {
  const folder = copyWithNoModels(t);
  swap(folder, "factory.yaml", 'model: ""', "model: opus");
  swap(folder, "workers/reviewer/worker.md", "workerRole: review", "workerRole: review\nmodel: sonnet");
  swap(folder, "factory.yaml", "to: build\n", "to: build\n      x-model: null\n");
  const models = () => Object.values(readFactory(folder).steps).map(({ model }) => model);
  assert.deepEqual(models(), ["opus", "opus", "sonnet", "opus"]);

  swap(folder, "factory.yaml", "to: review\n", "to: review\n      x-model: haiku\n");
  swap(folder, "factory.yaml", "worker: reviewer ", "x-model: fable\n      worker: reviewer ");
  assert.deepEqual(models(), ["opus", "haiku", "fable", "opus"]);
});

/** Each row breaks a copy of the default factory one way: the file, what to swap for what, and the problem it gives. */
const BROKEN: [what: string, file: string, from: string, to: string, problem: string][] = [
  ["a key OFS doesn't have", "factory.yaml", "outputs: The plan, on one page.", "output: The plan.", "factory.yaml blueprint.stages.plan: must NOT have additional properties: output"],
  ["an agent that isn't there", "factory.yaml", "worker: reviewer", "worker: critic", "factory.yaml review: there is no agent critic in workers/"],
  ["a step that isn't there", "factory.yaml", "stage: pr,", "stage: ship,", "factory.yaml review: it goes to ship, which isn't a step"],
  ["a first step that isn't there", "factory.yaml", "start: { to: plan }", "start: { to: end }", "factory.yaml start: it goes to end, which isn't a step"],
  ["a prompt that isn't there", "factory.yaml", "stages/pr.md", "stages/ship.md", "factory.yaml pr: its prompt stages/ship.md doesn't exist"],
  ["a prompt outside the factory", "factory.yaml", "stages/pr.md", "../../README.md", "factory.yaml pr: its prompt ../../README.md is outside the factory"],
  ["a list for a step's model", "factory.yaml", "worker: foreman\n      x-model: opus", "worker: foreman\n      x-model: [opus]", "factory.yaml plan: its x-model must be the name of a model"],
  ["an empty name for a step's model", "factory.yaml", "worker: foreman\n      x-model: opus", 'worker: foreman\n      x-model: ""', "factory.yaml plan: its x-model must be the name of a model"],
  ["an agent hive can't run", "workers/reviewer/worker.md", "workerRole: review", "workerRole: review\nharness: { type: codex }", "workers/reviewer: it runs on codex, and hive can only run claude-code"],
  ["an agent setting OFS doesn't have", "workers/reviewer/worker.md", "workerRole:", "role:", "workers/reviewer/worker.md: must NOT have additional properties: role"],
];

for (const [what, file, from, to, problem] of BROKEN) {
  test(`a factory with ${what} is refused`, (t) => {
    const folder = copyOfDefault(t);
    swap(folder, file, from, to);
    assert.throws(() => readFactory(folder), (error) => {
      assert.ok(error instanceof FactoryError);
      assert.deepEqual(error.problems, [problem]);
      return true;
    });
  });
}
