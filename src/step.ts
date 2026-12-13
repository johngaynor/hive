// Runs one step of a factory: tells the step's agent what to do, waits for it,
// and gives back what it handed off. Nothing here knows what a step is for.

import { runSession } from "./claude.ts";
import type { Factory, Step } from "./factory.ts";
import type { Run } from "./store.ts";

/** How a step ended. */
export interface Handoff {
  step: string;
  /** What the step hands on, or why it failed. */
  text: string;
  /** Where the card goes next, or null when the step failed. */
  next: string | null;
  /** The Claude Code session that ran it. */
  session: string;
  /** What the human said at each of the step's gates, in turn. */
  answers: string[];
}

/** Runs `step` next in `run`. The main agent carries on the session it had. Any other agent starts a fresh one. */
export async function runStep(factory: Factory, step: Step, { card, folder, handoffs }: Run): Promise<Handoff> {
  const agent = factory.agents[step.agent]!;
  const isMain = step.agent === factory.mainAgent;
  const { id, answer } = await runSession({
    folder,
    resume: isMain ? handoffs.find((handoff) => factory.steps[handoff.step]!.agent === factory.mainAgent)?.session : undefined,
    model: agent.model,
    prompt: `${agent.prompt}\n\n${isMain ? MAIN_AGENT : OTHER_AGENTS}`,
    message: stepMessage(step, card, handoffs),
    answer: answerShape(step),
    mayChange: isMain,
  });
  const { status, handoff, next = step.next[0]!.step } = answer as { status: "done" | "failed"; handoff: string; next?: string };
  return { step: step.name, text: handoff.trim(), next: status === "done" ? next : null, session: id, answers: [] };
}

const MAIN_AGENT = "No one is at the keyboard while you work, so nothing can be asked or approved until the step ends. You can read and change files in this folder, and run git, gh and `just test`. Other commands that change anything are refused.";
const OTHER_AGENTS = "No one is at the keyboard while you work, so nothing can be asked or approved until the step ends. You can read files and run commands that only read, such as git log. Anything that changes something is refused. You are already in the right folder, so run git as it is: with -C or after a cd, it is refused too.";

/** Where the card can go, each step once. An agent is asked to choose only when there is more than one. */
function choices(step: Step): string[] {
  return [...new Set(step.next.map((next) => next.step))];
}

function answerShape(step: Step): object {
  const next = choices(step).length > 1 ? { next: { enum: choices(step) } } : {};
  const properties = { status: { enum: ["done", "failed"] }, handoff: { type: "string" }, ...next };
  return { type: "object", properties, required: Object.keys(properties), additionalProperties: false };
}

function stepMessage(step: Step, card: string, handoffs: Handoff[]): string {
  const parts = [
    `# The card

This is what the human wants done. It goes through several steps, which may already have done some of it. Do only the ${step.name} step, which comes after it.

${card}`,
  ];
  if (handoffs.length > 0) {
    parts.push("# What the steps before this one handed off", "In the order they ran. Where a step ran more than once, its last one counts.");
    for (const [i, { step: name, text, next, answers }] of handoffs.entries()) {
      parts.push(`## ${i + 1}. ${name}${next === null ? " (could not be done)" : ""}`, text);
      for (const answer of answers) parts.push(`**The human answered:** ${answer}`);
    }
  }
  parts.push(`# The ${step.name} step`);
  const times = handoffs.filter((handoff) => handoff.step === step.name).length;
  if (times > 0) parts.push(`This step has run ${times === 1 ? "once" : `${times} times`} on this card already.`);
  const last = handoffs.at(-1);
  if (last?.step === step.name && last.answers.length > 0) {
    parts.push("The human read its last hand-off and answered with what to change. Take that in, and hand off the whole of it again, not only what changed.");
  }
  parts.push(step.prompt);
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
