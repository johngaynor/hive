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

/** A blueprint whose step look is inside begin, which leads to ship. The start in ship goes by labels, and one of them leads to make, whose own start does too. */
export const DEEP = `blueprint:
  worker: lead
  start: { to: begin }
  stages:
    begin:
      worker: tester
      start: { to: look }
      stages: { look: { worker: lead, prompt: Look., to: [{ stage: end, when: It holds. }] } }
      to: [{ stage: ship, when: It is big. }, { stage: end, when: It is small. }]
    ship:
      worker: shipper
      start: { to: [{ stage: make, when: Deep., x-label: Flow/deep }, { stage: quick, when: Fast., x-label: Flow/fast }, { stage: plan, when: Any other. }] }
      stages:
        make:
          worker: checker
          start: { to: [{ stage: rush, when: Fast., x-label: Flow/fast }, { stage: walk, when: Any other. }] }
          stages: { rush: { worker: lead, prompt: Rush., to: end }, walk: { worker: lead, prompt: Walk., to: end } }
          to: end
        quick: { worker: lead, prompt: Do it., to: end }
        plan: { worker: lead, prompt: Plan., to: end }
      to: end
`;

/** A blueprint with a step audit of the worker auditor, which has first and second of auditor inside it and count of checker between them. release can send the card back into audit. */
export const AUDITED = `blueprint:
  worker: lead
  start: { to: triage }
  stages:
    triage: { worker: lead, prompt: Triage it., to: audit }
    audit:
      worker: auditor
      start: { to: first }
      stages:
        first: { worker: auditor, prompt: Audit it., to: count }
        count: { worker: checker, prompt: Count it., to: second }
        second: { worker: auditor, prompt: Audit it again., to: end }
      to: release
    release:
      worker: lead
      prompt: Release it.
      to:
        - { stage: end, when: It is out. }
        - { stage: audit, when: It needs another audit. }
`;

/** Makes a factory called Nested in `folder`, in place of what is there, with `blueprint` and the workers lead, its foreman, shipper, checker, tester and auditor, and gives back `folder`. */
export function nested(folder: string, blueprint = NESTED): string {
  rmSync(folder, { recursive: true, force: true });
  for (const worker of ["lead", "shipper", "checker", "tester", "auditor"]) {
    mkdirSync(path.join(folder, "workers", worker), { recursive: true });
    writeFileSync(path.join(folder, "workers", worker, "worker.md"), `${worker === "lead" ? "---\nworkerRole: foreman\n---\n" : ""}You are the ${worker}.\n`);
  }
  writeFileSync(path.join(folder, "factory.yaml"), `schemaVersion: "0.2.0"\nname: Nested\nrepositories: []\nworkerDefaults: { model: opus }\n${blueprint}`);
  return folder;
}
