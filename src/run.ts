// Takes a card through a factory, from its first step to wherever the steps'
// hand-offs lead. A run is the list of its hand-offs, and nothing else is kept.

import { END } from "./factory.ts";
import type { Factory } from "./factory.ts";
import { runStep } from "./step.ts";
import type { Handoff } from "./step.ts";

/** Why a run stopped: it reached the end, a step failed, a human is asked, or it keeps going round. */
export type Stop = "end" | "failed" | "gate" | "looping";

/** How often one step may run on a card. No one is watching, so a run that keeps going round has to stop by itself. */
export const MOST_TIMES = 5;

/** Runs `card` in `folder`, a checkout of its repo, and tells `onHandoff` of each hand-off as it comes. */
export async function runCard(factory: Factory, card: string, folder: string, onHandoff: (handoff: Handoff) => void): Promise<Stop> {
  const soFar: Handoff[] = [];
  let next = factory.first;
  while (next !== END) {
    const step = factory.steps[next]!;
    if (soFar.filter((handoff) => handoff.step === step.name).length === MOST_TIMES) return "looping";

    const handoff = await runStep(factory, step, card, folder, soFar);
    soFar.push(handoff);
    onHandoff(handoff);
    if (handoff.next === null) return "failed";
    if (step.gates.length > 0) return "gate";
    next = handoff.next;
  }
  return "end";
}
