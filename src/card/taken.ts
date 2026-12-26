// Which session a card's next step carries on, and so which one hive take opens.
// It only reads the run, and imports none of what runs the steps, so that what
// asks whether a step can be taken over needs none of run.ts or step.ts.

import { END, sharedWithin } from "../factory/factory.ts";
import type { Factory, Step } from "../factory/factory.ts";
import { position, stayIn } from "./position.ts";
import type { Handoff, Run } from "./run-types.ts";

/** The hand-off whose session `step` carries on when it runs next in `run`, or undefined when it starts a new one. The main agent carries on the session of its last step, unless that was another step and had the web. So does the worker of a step with steps inside it, at its own steps right there, from when the card came into that step. Any other agent starts a new one. */
export function carriedOn(factory: Factory, run: Pick<Run, "handoffs" | "labels">, step: Step): Handoff | undefined {
  const outer = sharedWithin(step);
  // A step that an older hive skipped has no session, so the one before it counts.
  const last = step.agent === factory.mainAgent
    ? run.handoffs.findLast((handoff) => !handoff.skipped && factory.steps[handoff.step]!.agent === factory.mainAgent)
    : outer === undefined
      ? undefined
      : stayIn(factory, run, outer).findLast((handoff) => !handoff.skipped && sharedWithin(factory.steps[handoff.step]!) === outer);
  // What a web page said stays in the session that read it, and out of the one that writes and pushes code.
  return last !== undefined && last.step !== step.name && factory.steps[last.step]!.web ? undefined : last;
}

/** The session that a human can take over from the step that the card is at, or null when there is none: the card waits for an answer, has no step left, or is a benchmark's trial, or its step would start a new session. It says nothing of whether a hive runs the card. */
export function sessionToTake(factory: Factory, run: Run): string | null {
  const { next, gate, slices } = position(factory, run);
  if (run.trial !== undefined || gate !== undefined || slices !== undefined || next === END) return null;
  return carriedOn(factory, run, factory.steps[next]!)?.session ?? null;
}
