// hive remote: the one process on a computer that answers AI apps how the cards
// stand and which spaces there are, as an MCP server. It is kept to one by a lock,
// as the dispatcher and the notifier are. Another computer reaches it only on the
// address that the user names in ~/.hive/address. It changes nothing but its own
// lock and token, and ~/.hive/sources and ~/.hive/expanded, where hive keeps what a
// factory imports and what it expands to when list_spaces reads the factory.

import { once } from "node:events";
import { hiveFolder } from "../files.ts";
import { lock } from "../lock.ts";
import { AlreadyRuns } from "../runner/dispatcher.ts";
import { ownAddress } from "../runner/reach.ts";
import { hostsFor, listenOnEach, madeToken, portFrom } from "../runner/serving.ts";
import type { Called } from "../runner/serving.ts";
import { SERVING, remoteFile } from "./files.ts";
import { serve } from "./serve.ts";

/** The port when none is named, which is the one after the dispatcher's. */
const PORT = 4484;

/** What it is called in what serving.ts says of it. */
const CALLED: Called = { name: "hive remote", first: "hive remote", variable: "HIVE_REMOTE_PORT" };

/** What is told of hive remote while it runs. */
interface Told {
  /** It answers whoever has the token in `tokenFile`, on HOST and on `address`, or on HOST alone when that is null. */
  listening: (port: number, address: string | null, tokenFile: string) => void;
  /** What went wrong that an answer doesn't say. */
  says: (text: string) => void;
}

/** The port that HIVE_REMOTE_PORT has in `env`, where 0 is any that is free, or PORT when it isn't set. */
export function remotePortIn(env: NodeJS.ProcessEnv): number {
  return portFrom(env, CALLED, PORT);
}

/** Answers on this computer, and on the address that the user named, until `stop`, at the port that `env` has. Throws AlreadyRuns when another hive remote runs here, also when the port or the address can't be used, since launchd is to start none beside it then either. */
export async function runRemote(env: NodeJS.ProcessEnv, on: Told, stop: AbortSignal): Promise<void> {
  hiveFolder("remote");
  const free = lock(remoteFile("lock"), SERVING);
  if (free === null) throw new AlreadyRuns("A hive remote is running already on this computer. To run it here instead, stop that one first.");
  try {
    const port = remotePortIn(env);
    const address = ownAddress(CALLED.first);
    const tokenFile = remoteFile("token");
    const token = madeToken(tokenFile, CALLED);
    const servers = hostsFor(address).map((host) => ({ host, server: serve(token, on.says) }));
    try {
      on.listening(await listenOnEach(servers, port, CALLED), address, tokenFile);
      if (!stop.aborted) await once(stop, "abort");
    } finally {
      for (const { server } of servers) {
        server.close(); // Also when only one of them could listen, or it would keep this process going.
        server.closeAllConnections(); // A client may keep one open for its next question.
      }
    }
  } finally {
    free();
  }
}
