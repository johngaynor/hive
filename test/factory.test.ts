import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { FactoryError, readFactory } from "../src/factory.ts";

const DEFAULT = path.join(import.meta.dirname, "../factories/default");

test("the default factory reads as plan, build, review, pr", () => {
  const factory = readFactory(DEFAULT);
  assert.equal(factory.first, "plan");
  assert.equal(factory.mainAgent, "foreman");
  const steps = Object.values(factory.steps);
  assert.deepEqual(
    steps.map((step) => [step.name, step.agent, step.gates.map((gate) => gate.name), step.next.map((next) => next.step)]),
    [
      ["plan", "foreman", ["approval"], ["build", "plan"]],
      ["build", "foreman", [], ["review"]],
      ["review", "reviewer", [], ["pr", "end", "build"]],
      ["pr", "foreman", [], ["end"]],
    ],
  );
  for (const { name, prompt } of [...steps, ...Object.values(factory.agents)]) assert.notEqual(prompt, "", `${name} has a prompt`);
});

/** Each row breaks a copy of the default factory one way: the file, what to swap for what, and the problem it gives. */
const BROKEN: [what: string, file: string, from: string, to: string, problem: string][] = [
  ["a key OFS doesn't have", "factory.yaml", "outputs: The plan, on one page.", "output: The plan.", "factory.yaml blueprint.stages.plan: must NOT have additional properties: output"],
  ["an agent that isn't there", "factory.yaml", "worker: reviewer", "worker: critic", "factory.yaml review: there is no agent critic in workers/"],
  ["a step that isn't there", "factory.yaml", "stage: pr,", "stage: ship,", "factory.yaml review: it goes to ship, which isn't a step"],
  ["a first step that isn't there", "factory.yaml", "start: { to: plan }", "start: { to: end }", "factory.yaml start: it goes to end, which isn't a step"],
  ["a prompt that isn't there", "factory.yaml", "stages/pr.md", "stages/ship.md", "factory.yaml pr: its prompt stages/ship.md doesn't exist"],
  ["a prompt outside the factory", "factory.yaml", "stages/pr.md", "../../README.md", "factory.yaml pr: its prompt ../../README.md is outside the factory"],
  ["an agent setting OFS doesn't have", "workers/reviewer/worker.md", "workerRole:", "role:", "workers/reviewer/worker.md: must NOT have additional properties: role"],
];

for (const [what, file, from, to, problem] of BROKEN) {
  test(`a factory with ${what} is refused`, (t) => {
    const folder = mkdtempSync(path.join(tmpdir(), "hive-"));
    t.after(() => rmSync(folder, { recursive: true }));
    cpSync(DEFAULT, folder, { recursive: true });
    const text = readFileSync(path.join(folder, file), "utf8");
    assert.ok(text.includes(from), `${file} has ${from} to swap`);
    writeFileSync(path.join(folder, file), text.replace(from, to));
    assert.throws(() => readFactory(folder), (error) => {
      assert.ok(error instanceof FactoryError);
      assert.deepEqual(error.problems, [problem]);
      return true;
    });
  });
}
