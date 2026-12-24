// Gives the tests the repo that hive's own factories, factories/default and
// factories/docs, import, so that no test asks GitHub for it. It calls no test(),
// since test/count.ts loads it only once, and it doesn't import fake-claude.ts,
// which calls it.

import { cpSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { MANIFEST, readImports } from "../../src/factory/imports.ts";

/** Each factory that hive ships, whose blueprint and bundle in hive-factories have its name too, with the name there of each worker of the test factory. */
const SHIPPED: Record<string, Record<string, string>> = {
  default: { foreman: "foreman", reviewer: "reviewer" },
  docs: { foreman: "writer", reviewer: "editor" },
};

/**
 * Puts what hive's own factories import in `home`, where hive keeps what it has
 * fetched, at the commit that their import files name. Each is a copy of the
 * test factory, with its workers renamed as SHIPPED says, and with the export
 * manifest that has the one bundle that the import selects by.
 */
export function fetchShipped(home: string): void {
  for (const [name, workers] of Object.entries(SHIPPED)) {
    const { imports, problems } = readImports(path.join(import.meta.dirname, "../../factories", name));
    if (imports.length !== 1) throw new Error(`factories/${name} has to have one import: ${problems.join(", ")}`);
    const { host, owner, repo, commit, path: at } = imports[0]!;
    const factory = path.join(home, ".hive/sources/exact", host, owner, repo, commit, at!);
    cpSync(path.join(import.meta.dirname, "../fixture/factory"), factory, { recursive: true });
    const spec = path.join(factory, "factory.yaml");
    for (const [from, to] of Object.entries(workers)) {
      if (from === to) continue;
      renameSync(path.join(factory, "workers", from), path.join(factory, "workers", to));
      writeFileSync(spec, readFileSync(spec, "utf8").replace(new RegExp(`\\bworker: ${from}\\b`, "g"), `worker: ${to}`));
    }
    writeFileSync(path.join(factory, MANIFEST), `schemaVersion: "0.2.0"\nbundles:\n  ${name}:\n    blueprints: [${name}]\n    workers: [${Object.values(workers).join(", ")}]\n`);
  }
}

/** Has hive find neither what fetchShipped put in the home folder nor what it expanded of that, as on a computer that has fetched nothing yet, until the test calls what this gives back, or ends. */
export function unfetchShipped(t: TestContext): () => void {
  const [sources, expanded] = ["sources", "expanded"].map((name) => path.join(homedir(), ".hive", name)) as [string, string];
  const away = `${sources}.away`;
  renameSync(sources, away);
  rmSync(expanded, { recursive: true, force: true });
  const fetchAgain = () => {
    if (!existsSync(away)) return;
    rmSync(sources, { recursive: true, force: true }); // A fetch that failed may have made it.
    renameSync(away, sources);
  };
  t.after(fetchAgain);
  return fetchAgain;
}
