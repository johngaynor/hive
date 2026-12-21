// Stands in for the dispatcher of this computer, for the tests of what hive asks it.

import { once } from "node:events";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { DISPATCHING, HOST, dispatcherFile } from "../src/runner/reach.ts";
import { lock } from "../src/lock.ts";
import { setEnv } from "./fake-claude.ts";

/** Has something that answers so pass for the dispatcher, in a home folder of its own. */
export async function fakeDispatcher(t: TestContext, answer: (to: ServerResponse) => void): Promise<void> {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-home-")));
  t.after(() => rmSync(home, { recursive: true }));
  setEnv(t, "HOME", home);
  mkdirSync(path.join(home, ".hive/dispatcher"), { recursive: true });
  t.after(lock(dispatcherFile("lock"), DISPATCHING)!);
  const server = createServer((_, to) => answer(to));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  await once(server.listen(0, HOST), "listening");
  writeFileSync(dispatcherFile("token"), "a token");
  writeFileSync(dispatcherFile("port"), String((server.address() as AddressInfo).port));
}
