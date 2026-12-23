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

/** Makes a factory called Nested in `folder`, in place of what is there, with `blueprint` and the workers lead, shipper, checker, tester and auditor, and gives back `folder`. */
export function nested(folder: string, blueprint = NESTED): string {
  rmSync(folder, { recursive: true, force: true });
  for (const worker of ["lead", "shipper", "checker", "tester", "auditor"]) {
    mkdirSync(path.join(folder, "workers", worker), { recursive: true });
    writeFileSync(path.join(folder, "workers", worker, "worker.md"), `You are the ${worker}.\n`);
  }
  writeFileSync(path.join(folder, "factory.yaml"), `schemaVersion: "0.2.0"\nname: Nested\nrepositories: []\nworkerDefaults: { model: opus }\n${blueprint}`);
  return folder;
}
