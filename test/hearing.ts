// Holds a hive in hearInterrupt, in a test, until the test has sent it a signal, so
// that a machine that stalls can't end that wait first.

import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { until } from "./fake-claude.ts";

export interface Hearing {
  /** What a hive is to have in its NODE_OPTIONS for this to hold it. */
  option: string;
  /** Has each wait of 100 ms that such a hive begins from now on go on until `letGo`, or until the test ends. That is how long hearInterrupt waits, but any other wait as long is held too. */
  hold: () => void;
  letGo: () => void;
  /** Waits until the process `pid` is in a wait that is held, or has ended. */
  heard: (pid: number) => Promise<void>;
}

export function hearing(t: TestContext): Hearing {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-hearing-")));
  t.after(() => rmSync(folder, { recursive: true }));
  const [module, holding] = [path.join(folder, "hearing.mjs"), path.join(folder, "holding")];
  writeFileSync(
    module,
    `import { existsSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import timers from "node:timers/promises";
const [folder, holding] = ${JSON.stringify([folder, holding])};
const { setTimeout } = timers;
timers.setTimeout = async (ms, ...rest) => {
  if (ms !== 100 || !existsSync(holding)) return setTimeout(ms, ...rest);
  writeFileSync(folder + "/" + process.pid, "");
  while (existsSync(holding)) await setTimeout(20);
};
syncBuiltinESMExports(); // So that a module that imports it by name has it too.
`,
  );
  return {
    option: `--import=${pathToFileURL(module)}`,
    hold: () => writeFileSync(holding, ""),
    letGo: () => rmSync(holding),
    heard: (pid) => until(`process ${pid} waits to hear a signal`, () => existsSync(path.join(folder, String(pid))) || !isGoing(pid), 30),
  };
}

function isGoing(pid: number): boolean {
  try {
    return process.kill(pid, 0); // This sends it nothing.
  } catch {
    return false;
  }
}
