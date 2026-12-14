// Runs one step of a factory: tells the step's agent what to do, waits for it,
// and gives back what it handed off. Nothing here knows what a step is for.

import { runSession } from "./claude.ts";
import type { Factory, Step } from "./factory.ts";
import type { Run } from "./store.ts";

/** How a step ended. */
export interface Handoff {
  step: string;
  /** What the step hands on, what it asks the human, or why it failed. */
  text: string;
  /** Where the card goes next, or null when the step isn't done. */
  next: string | null;
  /** Whether it stopped to ask the human something. It runs again with their answer. */
  needsHuman?: boolean;
  /** The Claude Code session that ran it. */
  session: string;
  /** What that session had cost by then, in US dollars, with the steps it ran before. */
  sessionCost?: number;
  /** What the human said to what it asked, or at each of the step's gates, in turn. */
  answers: string[];
  /** What the watch saw go wrong since, which sends the card back to this step. */
  note?: Note;
  /** Whether the watch has seen since that what the card was sent back for is put right. */
  settled?: boolean;
}

/** Something wrong with a card's pull request. */
export interface Note {
  /** What it is, in a word or two. Together with the commit, it says whether the card was sent back for it before. */
  problem: string;
  /** The pull request's newest commit when it was seen. */
  commit: string;
  /** What the step's agent is told. */
  text: string;
}

/** Runs `step` next in `run`, and tells `doing` what its agent does. The main agent carries on the session it had. Any other agent starts a fresh one. */
export async function runStep(factory: Factory, step: Step, { card, folder, handoffs }: Run, doing?: (text: string) => void): Promise<Handoff> {
  const agent = factory.agents[step.agent]!;
  const isMain = step.agent === factory.mainAgent;
  const { id, cost, answer } = await runSession({
    folder,
    resume: isMain ? handoffs.find((handoff) => factory.steps[handoff.step]!.agent === factory.mainAgent)?.session : undefined,
    model: agent.model,
    prompt: `${agent.prompt}\n\n${isMain ? MAIN_AGENT : OTHER_AGENTS}`,
    message: stepMessage(step, card, handoffs),
    answer: answerShape(step),
    mayChange: isMain,
    doing,
  });
  const { status, handoff, next = step.next[0]!.step } = answer as { status: (typeof STATUSES)[number]; handoff: string; next?: string };
  return { step: step.name, text: handoff.trim(), next: status === "done" ? next : null, needsHuman: status === "needs-human", session: id, sessionCost: cost, answers: [] };
}

const MAIN_AGENT = "No one is at the keyboard while you work, so nothing can be asked or approved until the step ends. You can read and change files in this folder, and run git, gh and `hive test`, which runs all of the repo's tests and has no time limit. Other commands that change anything are refused.";
const OTHER_AGENTS = "No one is at the keyboard while you work, so nothing can be asked or approved until the step ends. You can read files and run commands that only read, such as git log. Anything that changes something is refused. You are already in the right folder, so run git as it is: with -C or after a cd, it is refused too.";

/** How a step can end. OFS has no word for a step that has to ask, so any step of any factory can. */
const STATUSES = ["done", "needs-human", "failed"] as const;

/** Where the card can go, each step once. An agent is asked to choose only when there is more than one. */
function choices(step: Step): string[] {
  return [...new Set(step.next.map((next) => next.step))];
}

function answerShape(step: Step): object {
  const next = choices(step).length > 1 ? { next: { enum: choices(step) } } : {};
  const properties = { status: { enum: STATUSES }, handoff: { type: "string" }, ...next };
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
    for (const [i, { step: name, text, next, needsHuman, answers, note }] of handoffs.entries()) {
      parts.push(`## ${i + 1}. ${name}${needsHuman ? " (asked the human)" : next === null ? " (could not be done)" : ""}`, text);
      for (const answer of answers) parts.push(`**The human answered:** ${answer}`);
      if (note !== undefined) parts.push(`**The watch saw:** ${note.text}`);
    }
  }
  parts.push(`# The ${step.name} step`);
  const times = handoffs.filter((handoff) => handoff.step === step.name).length;
  if (times > 0) parts.push(`This step has run ${times === 1 ? "once" : `${times} times`} on this card already.`);
  const last = handoffs.at(-1);
  if (last?.note !== undefined) {
    parts.push("hive watches the card's pull request, and sent the card back to this step for what it saw. Put right what the watch saw, and hand off the whole of the step again, not only what changed.");
  } else if (last?.step === step.name && last.answers.length > 0) {
    parts.push(
      last.needsHuman
        ? "It stopped to ask the human, who has answered. Go on from there, and hand off the whole of the step, not only what the answer settled."
        : "The human read its last hand-off and answered with what to change. Take that in, and hand off the whole of it again, not only what changed.",
    );
  }
  parts.push(step.prompt);
  if (step.inputs !== "") parts.push(`This step is given: ${step.inputs}`);
  parts.push("# How the step ends");
  parts.push(`Your answer is the step's hand-off. It is all that anyone sees of this step, so give it in full:

- **status:** done, needs-human when you can't go on without an answer or an approval, or failed when something is missing or went wrong.
- **handoff:** ${step.outputs === "" ? "What you did." : `What the step hands on, which is: ${step.outputs}`} When it needs the human, ask them instead: say what they need to know to answer, then put the question, with the answer you recommend first. They see only this. When it failed, say why instead.`);
  if (choices(step).length > 1) {
    const ways = step.next.map(({ step: name, when }) => `  - ${name}: ${when}`).join("\n");
    parts[parts.length - 1] += `\n- **next:** Where the card goes next. Unless the step is done, it isn't used.\n${ways}`;
  }
  for (const gate of step.gates) {
    parts.push(`Once you hand off, a human is asked: "${gate.prompt}" They see only the hand-off.${choices(step).length > 1 ? " Choose next as if they approve." : ""}`);
  }
  return parts.join("\n\n");
}
