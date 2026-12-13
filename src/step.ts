// Runs one step of a factory: tells the step's agent what to do, waits for it,
// and gives back what it handed off. Nothing here knows what a step is for.

import { runSession } from "./claude.ts";
import type { Factory, Step } from "./factory.ts";

export interface StepResult {
  status: "done" | "failed";
  /** What the step hands on, or why it failed. */
  handoff: string;
  /** Where the card goes next, or null when the step failed. */
  next: string | null;
  /** The Claude Code session that ran it. */
  session: string;
}

/** Runs `step` on `card`, what the human wants done, in `folder`, a checkout of the card's repo. */
export async function runStep(factory: Factory, step: Step, card: string, folder: string): Promise<StepResult> {
  const agent = factory.agents[step.agent]!;
  const mayChange = step.agent === factory.mainAgent;
  const { id, answer } = await runSession({
    folder,
    model: agent.model,
    prompt: `${agent.prompt}\n\n${mayChange ? MAIN_AGENT : OTHER_AGENTS}`,
    message: stepMessage(step, card),
    answer: answerShape(step),
    mayChange,
  });
  const { status, handoff, next = step.next[0]!.step } = answer as { status: StepResult["status"]; handoff: string; next?: string };
  return { status, handoff, next: status === "done" ? next : null, session: id };
}

const MAIN_AGENT = `No one is at the keyboard while you work, so nothing can be asked or approved until the step ends. You can read and change files in this folder, and run git and gh. Other commands that change anything are refused.`;
const OTHER_AGENTS = `No one is at the keyboard while you work, so nothing can be asked or approved until the step ends. You can read files and run commands that only read, such as git log. Anything that changes something is refused. You are already in the right folder, so run git as it is: with -C or after a cd, it is refused too.`;

/** Where the card can go, each step once. An agent is asked to choose only when there is more than one. */
function choices(step: Step): string[] {
  return [...new Set(step.next.map((next) => next.step))];
}

function answerShape(step: Step): object {
  const next = choices(step).length > 1 ? { next: { enum: choices(step) } } : {};
  const properties = { status: { enum: ["done", "failed"] }, handoff: { type: "string" }, ...next };
  return { type: "object", properties, required: Object.keys(properties), additionalProperties: false };
}

function stepMessage(step: Step, card: string): string {
  const parts = [
    `# The card

This is what the human wants done. It goes through several steps, which may already have done some of it. Do only the ${step.name} step, which comes after it.

${card}`,
    `# The ${step.name} step`,
    step.prompt,
  ];
  if (step.inputs !== "") parts.push(`This step is given: ${step.inputs}`);
  parts.push("# How the step ends");
  parts.push(`Your answer is the step's hand-off. It is all that anyone sees of this step, so give it in full:

- **status:** done, or failed when the step can't be done.
- **handoff:** ${step.outputs === "" ? "What you did." : `What the step hands on, which is: ${step.outputs}`} When it failed, say why instead.`);
  if (choices(step).length > 1) {
    const ways = step.next.map(({ step: name, when }) => `  - ${name}: ${when}`).join("\n");
    parts[parts.length - 1] += `\n- **next:** Where the card goes next. When the step failed, it isn't used.\n${ways}`;
  }
  for (const gate of step.gates) {
    parts.push(`Once you hand off, a human is asked: "${gate.prompt}" They see only the hand-off.${choices(step).length > 1 ? " Choose next as if they approve." : ""}`);
  }
  return parts.join("\n\n");
}
