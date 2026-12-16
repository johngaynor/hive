import { answered } from "./fake-claude.ts";
import { picksUp } from "./fake-cli.ts";
import type { Stopped } from "./fake-cli.ts";
import "./leftovers.ts";

/** Each row is a first step that doesn't get done: what happens, what claude prints, and how it exits. */
const STOPPED: Stopped[] = [
  ["its session gives no answer", "", 1],
  ["its step fails", answered("main", { status: "failed", handoff: "It can't be planned." }), 0],
];

for (const row of STOPPED) picksUp(row);
