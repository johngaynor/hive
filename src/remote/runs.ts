// What the tool list_test_runs of hive remote gives: the runs of the tests that the
// dispatcher of this computer has waiting or running. It reads the dispatcher's table
// and never writes to it, so it also gives what that holds while no dispatcher runs.
// Each field is picked by itself, and of a checkout only its name is given.
//
// It doesn't read the spaces, as the other tools do to hide their folders: no text
// here has more of a folder than its name, or a space in a path.

import { isIP } from "node:net";
import path from "node:path";
import { saidBy } from "../error.ts";
import { readRuns } from "../runner/queue.ts";
import type { Listed } from "../runner/queue.ts";
import { dispatcherFile, dispatcherOf, shownName } from "../runner/reach.ts";
import { missingFrom } from "../space/space.ts";
import { ToolFailed, hiding, ownTokens, reason, shown } from "./texts.ts";
import type { Hidden } from "./texts.ts";

/** A run of the tests, as the tool gives it. */
interface GivenRun {
  /** Its number, which hive dispatcher cancel takes. */
  id: number;
  /** The name of the folder that it was handed in from, or null when an older hive didn't keep that. */
  checkout: string | null;
  /** The areas of the tests that it is of, or none when it is of them all. Either way it may leave out areas that are pinned to a machine, each of which is a run of its own. */
  areas: string[];
  /** Such as 2/4, or null when it is no shard. */
  shard: string | null;
  status: Listed["status"];
  /** The machine that has it, and since when, in UTC. Both are null while it waits. */
  machine: string | null;
  started: string | null;
}

/** Whether the dispatcher of this computer runs, and the runs in its table, those that run first, each by number. Throws a ToolFailed when the table can't be read, or what is to be kept out of the answer, and another error when hive can't tell whether the dispatcher runs. */
export function listTestRuns(): { dispatcher_runs: boolean; runs: GivenRun[] } {
  const tokens = ownTokens();
  const hidden = hiding(tokens, []);
  refuseLost(tokens);
  const runs = runsOrFail(hidden);
  const those = (status: Listed["status"]) => runs.filter((run) => run.status === status).map((run) => asGiven(run, hidden));
  return { dispatcher_runs: dispatcherOf() !== null, runs: [...those("running"), ...those("waiting")] };
}

/** Throws a ToolFailed when the table, or a folder of hive's that it is in, is a link to where nothing is, such as a disk that isn't there just then. It would else look as if no dispatcher had ever run. */
function refuseLost(tokens: string[]): void {
  const file = dispatcherFile("runs.db");
  const folder = path.dirname(file);
  for (const at of [path.dirname(folder), folder, file]) {
    const missing = missingFrom(at);
    if (missing !== null) throw new ToolFailed(`hive can't read the dispatcher's runs: ${reason(`${at} leads to ${missing}, which isn't there`, hiding(tokens, [missing]))}`);
  }
}

function runsOrFail(hidden: Hidden): Listed[] {
  try {
    return readRuns(dispatcherFile("runs.db"));
  } catch (error) {
    throw new ToolFailed(`hive can't read the dispatcher's runs: ${reason(saidBy(error), hidden)}`); // Any error, as one from SQLite, which isn't a HiveError.
  }
}

function asGiven({ id, checkout, areas, shard, status, worker, startedAt }: Listed, hidden: Hidden): GivenRun {
  return {
    id,
    checkout: checkout === null ? null : shown(path.basename(checkout), hidden),
    areas: areas.map((area) => shown(area, hidden)),
    shard: shard === "" ? null : shown(shard, hidden),
    status,
    machine: worker === null ? null : shown(withoutAddress(shownName(worker)), hidden),
    started: startedAt === null ? null : new Date(startedAt).toISOString(),
  };
}

/** The name of a machine with `<address>` in place of an IP address, by which a worker can be named, as in you@100.101.102.103. */
function withoutAddress(name: string): string {
  const at = name.lastIndexOf("@") + 1;
  return isIP(name.slice(at)) === 0 ? name : `${name.slice(0, at)}<address>`;
}
