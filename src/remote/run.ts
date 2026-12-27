// hive remote: the one process on a computer that answers an AI app there how the
// cards stand and which spaces there are, as an MCP server. It is kept to one by a
// lock, as the dispatcher and the notifier are. It listens on this computer alone,
// and changes nothing but its own lock and token, and ~/.hive/sources and
// ~/.hive/expanded, where hive keeps what a factory imports and what it expands to
// when list_spaces reads the factory.

import { once } from "node:events";
import { hiveFolder } from "../files.ts";
import { lock } from "../lock.ts";
import { AlreadyRuns } from "../runner/dispatcher.ts";
import { HOST } from "../runner/reach.ts";
import { listen, madeToken, portFrom } from "../runner/serving.ts";
import type { Called } from "../runner/serving.ts";
import { remoteFile } from "./files.ts";
import { MCP_PATH, serve } from "./serve.ts";

/** The port when none is named, which is the one after the dispatcher's. */
const PORT = 4484;

/** What it is called in what serving.ts says of it. */
const CALLED: Called = { name: "hive remote", first: "hive remote", variable: "HIVE_REMOTE_PORT" };

/** What is told of hive remote while it runs. */
interface Told {
  /** It answers at `url`, to whoever has the token in `tokenFile`. */
  listening: (port: number, url: string, tokenFile: string) => void;
  /** What went wrong that an answer doesn't say. */
  says: (text: string) => void;
}

/** The port that HIVE_REMOTE_PORT has in `env`, where 0 is any that is free, or PORT when it isn't set. */
export function remotePortIn(env: NodeJS.ProcessEnv): number {
  return portFrom(env, CALLED, PORT);
}

/** Answers on this computer until `stop`. Throws AlreadyRuns when another hive remote runs here. */
export async function runRemote(port: number, on: Told, stop: AbortSignal): Promise<void> {
  hiveFolder("remote");
  const free = lock(remoteFile("lock"), "a hive remote is running on this computer");
  if (free === null) throw new AlreadyRuns("A hive remote is running already on this computer. To run it here instead, stop that one first.");
  try {
    const tokenFile = remoteFile("token");
    const server = serve(madeToken(tokenFile, CALLED), on.says);
    try {
      const own = await listen(server, port, HOST, CALLED);
      on.listening(own, `http://${HOST}:${own}${MCP_PATH}`, tokenFile);
      if (!stop.aborted) await once(stop, "abort");
    } finally {
      server.close();
      server.closeAllConnections(); // A client may keep one open for its next question.
    }
  } finally {
    free();
  }
}
