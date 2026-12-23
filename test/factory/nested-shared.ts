// A factory with steps inside a step, for the tests that read one or run a card
// through it. It calls no test(), since test/count.ts loads it only once.

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

/** The blueprint of the factory: triage, then ship, which has build and check inside it, then release. */
export const NESTED = `blueprint:
  worker: lead
  start: { to: triage }
  stages:
    triage: { worker: lead, prompt: Triage it., to: ship }
    ship:
      worker: shipper
      start: { to: build }
      stages:
        build: { worker: lead, x-model: sonnet, x-may: edit, prompt: Build it., to: check }
        check:
          worker: checker
          prompt: Check it.
          to:
            - { stage: end, when: It holds. }
            - { stage: build, when: It doesn't hold. }
      to: release
    release: { worker: lead, prompt: Release it., to: end }
`;

/** A blueprint of triage, then ship, whose start leads to fast by the label Flow/fast and to plan for any other card, then release. */
export const BY_LABEL = `blueprint:
  worker: lead
  start: { to: triage }
  stages:
    triage: { worker: lead, prompt: Triage it., to: ship }
    ship:
      worker: shipper
      start:
        to:
          - { stage: plan, when: Any other card. }
          - { stage: fast, when: The card has the label fast of the group Flow., x-label: Flow/fast }
      stages:
        fast: { worker: lead, prompt: Do it fast., to: end }
        plan: { worker: lead, prompt: Plan it., to: end }
      to: release
    release: { worker: lead, prompt: Release it., to: end }
`;

/** Makes a factory called Nested in `folder`, in place of what is there, with `blueprint` and the workers lead, shipper, checker and tester, and gives back `folder`. */
export function nested(folder: string, blueprint = NESTED): string {
  rmSync(folder, { recursive: true, force: true });
  for (const worker of ["lead", "shipper", "checker", "tester"]) {
    mkdirSync(path.join(folder, "workers", worker), { recursive: true });
    writeFileSync(path.join(folder, "workers", worker, "worker.md"), `You are the ${worker}.\n`);
  }
  writeFileSync(path.join(folder, "factory.yaml"), `schemaVersion: "0.2.0"\nname: Nested\nrepositories: []\nworkerDefaults: { model: opus }\n${blueprint}`);
  return folder;
}
