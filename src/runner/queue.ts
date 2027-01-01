// The runs of the tests that the dispatcher was handed, in a table that it alone
// writes to. hive remote reads it too, with readRuns, which can't change it. Each
// agent has a queue of its own, which is a card, a routine, or a checkout where the
// human runs the tests. The queues take turns, so that no
// agent's runs make the others wait for all of them. A run that is marked first,
// as those of a step with `x-tests: first` are, goes out before every run that
// isn't, and the queues of such runs take turns among themselves the same way.
// A run that is pinned to a machine goes out there before all of these, and takes
// no turn of its queue. No run that is running stops for any of them.
//
// The table outlasts the dispatcher, so that the next one goes on with the runs
// that have not ended. What else that takes of each run is in kept.ts.

import { statSync } from "node:fs";
import { areasIn } from "./reach.ts";

type Sqlite = typeof import("node:sqlite");

/** How a run can end. */
export type End = "passed" | "failed" | "timed out" | "cancelled";

/** A run that has not ended, as an earlier dispatcher left it. */
export interface Left {
  id: number;
  /** The queue that it is in, as `add` was given it. */
  agent: string;
  checkout: string | null;
  /** The areas of the tests that it is of, or none when it is of them all. */
  areas: string[];
  /** The shard of `areas`, or of all the tests with none, that it is, such as 2/4, or "" when it is no shard. */
  shard: string;
  /** The areas that its tests are to leave out, since each is pinned to a machine and is a run of its own, or none. */
  without: string[];
  /** The apt packages that its tests need, or none. */
  packages: string[];
  /** Whether the pictures that its tests make are to come back. */
  pictures: boolean;
  /** The only machine that it is to go to, as the repo's hive.yaml names it, or "" when it may go to any. */
  pinned: string;
  /** When it was handed in, in milliseconds since 1970, also once it has gone back in the queue. */
  handedIn: number;
  /** The worker that it went back from since it failed there before any test, or null when it never did. */
  backFrom: string | null;
  /** The worker that has it, or null while it waits: its name, which of its processes that is, the id of this time that the run was given out, and what the worker runs the tests with. */
  by: { worker: string; process: string; take: string; tools: string } | null;
}

export interface Queue {
  /** Puts a run at the end of the agent's queue, of all the tests or only of `areas`, or of the `shard` of either, and gives back its id. Each shard is a run of its own. A run that is `first` goes out before every run that waits and isn't, also once it has gone back in the queue. `pinned` is as in Left. Such a run goes out before every one that isn't pinned, but `next` doesn't look at which machine it is pinned to: its `except` is to have the run when another machine asks. `without` is as in Left too. `split` is the id that all the runs of one hive test share, or "" for a run of an older one, which gave none. `packages` and `pictures` are as in Left. */
  add: (agent: string, checkout?: string, areas?: string[], shard?: string, first?: boolean, pinned?: string, without?: string[], split?: string, packages?: string[], pictures?: boolean) => number;
  /** Whether a run with that `split` that isn't pinned was added before, also one that has ended. */
  hasSplit: (split: string) => boolean;
  /** When the last run that is pinned to each machine was added, also one that has ended, in milliseconds since 1970, by the machine's name as `add` was given it. */
  pinnedLast: () => Map<string, number>;
  /** Gives `worker` a run that is pinned while one waits, the oldest of those that are first or else of them all. Otherwise it gives one that is first while one waits, or else any, and of those the oldest run of the queue whose turn it is. It gives the run's id, or null when none waits but for those in `except`. It is running from then on. `process`, `take` and `tools` are as in Left. */
  next: (worker: string, except?: number[], process?: string, take?: string, tools?: string) => number | null;
  /** The runs that wait, by their ids, in the order in which `next` would give them out if none came or went. */
  order: () => number[];
  /** The runs that have not ended, the oldest first. */
  left: () => Left[];
  /** The runs that are running and that a worker got at `time` or before, in milliseconds since 1970, by their ids. */
  runningSince: (time: number) => number[];
  /** Has the run stay with its worker until `until`, in milliseconds since 1970. */
  renew: (id: number, until: number) => void;
  /** The runs whose worker had them until before `now`. */
  lapsed: (now: number) => number[];
  /** Has the run wait again, as the oldest of its queue, which gets back the turn that it had. Its time limit counts from the start of its next worker. `from` is the worker that it failed on before any test, when that is why, which is kept as `backFrom` in Left from then on. */
  putBack: (id: number, from?: string) => void;
  end: (id: number, how: End) => void;
  /** The PROTOCOL of the dispatcher that had the table last, or 0 when none has said. */
  protocol: () => number;
  /** Has the table be one of a dispatcher with that PROTOCOL. */
  setProtocol: (protocol: number) => void;
  close: () => void;
}

const TABLE = `
CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('waiting', 'running', 'passed', 'failed', 'timed out', 'cancelled')),
  worker_id TEXT,
  lease_expires_at INTEGER,
  started_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS runs_by_agent ON runs (agent_id, started_at);
CREATE INDEX IF NOT EXISTS runs_by_status ON runs (status);`;

/** The columns that a table of an older hive may not have. `areas` has their names with a space between them, and is empty for all the tests. `shard` is empty for a run that is no shard. `first` is `yes` for a run that goes out before the others, and empty or null for any other, as each run of an older hive is. `tools` is what the worker that has the run runs the tests with. `back_from` is the worker that the run went back from since it failed there before any test, and null when it never did. `pinned` is the only machine that the run is to go to, and empty or null when it may go to any. `left_out` has the areas that its tests are to leave out, as `areas` has its own, and is empty or null for none. `split` is the id that all the runs of one hive test share, and empty or null for a run of an older one. `packages` has the apt packages that its tests need, with a space between them, and is empty or null for none. `pictures` is `yes` for a run whose tests' pictures are to come back, and empty or null for any other. A table of an older hive may also have `rents`, which nothing reads any more. */
const ADDED = ["checkout", "worker_process", "take_id", "areas", "shard", "first", "tools", "back_from", "pinned", "left_out", "split", "packages", "pictures"];

/** Whether a run is pinned to a machine. */
const IS_PINNED = "coalesce(pinned, '') <> ''";

/** When the queue of a run was served last, or null when it never was. A pinned run that went out doesn't count, since it takes no turn. */
const SERVED = `(SELECT max(started_at) FROM runs WHERE agent_id = run.agent_id AND NOT ${IS_PINNED})`;

/** A run that is pinned, before any that isn't, and then one that is first. Then, but for pinned runs, the run of the queue that was served longest ago. One that never was goes first, since SQLite sorts null so, and then the oldest run does. */
const NEXT = `
SELECT id FROM runs AS run WHERE status = 'waiting' AND id NOT IN (SELECT value FROM json_each(?))
ORDER BY ${IS_PINNED} DESC, first IS 'yes' DESC, CASE WHEN ${IS_PINNED} THEN NULL ELSE ${SERVED} END, id LIMIT 1`;

/** The runs that wait, the oldest first, with their queue, whether they are pinned and first, and when their queue was served last. */
const WAITING = `SELECT id, agent_id AS agent, ${IS_PINNED} AS pinned, first IS 'yes' AS first, ${SERVED} AS served FROM runs AS run WHERE status = 'waiting' ORDER BY id`;

interface Waiting {
  id: number;
  agent: string;
  pinned: number;
  first: number;
  served: number | null;
}

/** The runs that wait, as NEXT would give them out one after another, where each that goes out has its queue served after every other, unless it is pinned. */
function inTurn(waiting: Waiting[]): number[] {
  const served = new Map(waiting.map(({ agent, served }) => [agent, served]));
  let now = Math.max(0, ...waiting.map(({ served }) => served ?? 0));
  const comesBefore = (one: Waiting, other: Waiting) => {
    if (one.pinned !== other.pinned) return one.pinned > other.pinned;
    if (one.first !== other.first) return one.first > other.first;
    if (one.pinned) return one.id < other.id;
    const [was, otherWas] = [served.get(one.agent) ?? null, served.get(other.agent) ?? null];
    if (was !== otherWas) return was === null || (otherWas !== null && was < otherWas);
    return one.id < other.id;
  };
  const left = [...waiting];
  const order: number[] = [];
  while (left.length > 0) {
    const at = left.reduce((best, run, i) => (comesBefore(run, left[best]!) ? i : best), 0);
    const [run] = left.splice(at, 1);
    if (!run!.pinned) served.set(run!.agent, ++now);
    order.push(run!.id);
  }
  return order;
}

/** A time of its own for each start, also within a millisecond or when the clock was set back, since the turns go by it. */
const START = `
UPDATE runs SET status = 'running', worker_id = ?, worker_process = ?, take_id = ?, tools = ?,
started_at = max(?, (SELECT coalesce(max(started_at), 0) + 1 FROM runs)) WHERE id = ?`;

const PUT_BACK = `
UPDATE runs SET status = 'waiting', worker_id = NULL, worker_process = NULL, take_id = NULL, tools = NULL, lease_expires_at = NULL, started_at = NULL,
back_from = coalesce(?, back_from) WHERE id = ?`;

/** How long to wait for someone else who has the table just then, in milliseconds. */
const PATIENCE = 5000;

/** The columns that the table has, or none when it isn't there. */
function columnsOf(table: InstanceType<Sqlite["DatabaseSync"]>): Set<unknown> {
  return new Set(table.prepare("SELECT name FROM pragma_table_info('runs')").all().map(({ name }) => name));
}

/** A run that waits or runs, as the table has it. */
export interface Listed {
  id: number;
  /** The folder that it was handed in from, or null in a table of an older hive that didn't keep it. */
  checkout: string | null;
  /** As in Left. */
  areas: string[];
  /** As in Left. */
  shard: string;
  status: "waiting" | "running";
  /** The worker that has it, or null while it waits. */
  worker: string | null;
  /** Since when that worker has it, in milliseconds since 1970, or null while it waits. */
  startedAt: number | null;
}

/** The runs in `file` that wait or run, by their ids, for whoever isn't the dispatcher. It only reads: with no file or no table there are none, and it makes neither. It throws when the table can't be read. */
export function readRuns(file: string): Listed[] {
  if (statSync(file, { throwIfNoEntry: false }) === undefined) return [];
  const { DatabaseSync } = loadSqlite();
  const table = new DatabaseSync(file, { readOnly: true, timeout: PATIENCE });
  try {
    const there = columnsOf(table);
    if (there.size === 0) return [];
    const added = ["checkout", "areas", "shard"].map((column) => (there.has(column) ? column : `NULL AS ${column}`)); // One of an older hive may not have them.
    const rows = table.prepare(`SELECT id, status, worker_id AS worker, started_at AS startedAt, ${added.join(", ")} FROM runs WHERE status IN ('waiting', 'running') ORDER BY id`).all();
    return (rows as unknown as (Omit<Listed, "areas" | "shard"> & { areas: string | null; shard: string | null })[]).map(({ id, checkout, areas, shard, status, worker, startedAt }) => ({ id, checkout, areas: areasIn(areas), shard: shard ?? "", status, worker, startedAt }));
  } finally {
    table.close();
  }
}

/** Opens the table in `file`, and makes it when it isn't there. */
export function openQueue(file: string): Queue {
  const { DatabaseSync } = loadSqlite();
  const table = new DatabaseSync(file, { timeout: PATIENCE }); // Someone may be reading it just then, as with sqlite3.
  table.exec(TABLE);
  const there = columnsOf(table);
  for (const column of ADDED) if (!there.has(column)) table.exec(`ALTER TABLE runs ADD COLUMN ${column} TEXT`);
  const insert = table.prepare("INSERT INTO runs (agent_id, checkout, areas, shard, first, pinned, left_out, split, packages, pictures, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'waiting', ?)");
  const ofSplit = table.prepare(`SELECT id FROM runs WHERE split = ? AND NOT ${IS_PINNED} LIMIT 1`);
  const find = table.prepare(NEXT);
  const start = table.prepare(START);
  const waiting = table.prepare(WAITING);
  const left = table.prepare("SELECT id, agent_id, checkout, areas, shard, status, worker_id, worker_process, take_id, tools, back_from, pinned, left_out, packages, pictures, created_at FROM runs WHERE status IN ('waiting', 'running') ORDER BY id");
  const since = table.prepare("SELECT id FROM runs WHERE status = 'running' AND started_at <= ?");
  const renew = table.prepare("UPDATE runs SET lease_expires_at = ? WHERE id = ?");
  const lapsed = table.prepare("SELECT id FROM runs WHERE status = 'running' AND lease_expires_at < ?");
  const putBack = table.prepare(PUT_BACK);
  const finish = table.prepare("UPDATE runs SET status = ? WHERE id = ?");
  return {
    add: (agent, checkout = "", areas = [], shard = "", first = false, pinned = "", without = [], split = "", packages = [], pictures = false) => Number(insert.run(agent, checkout, areas.join(" "), shard, first ? "yes" : "", pinned, without.join(" "), split, packages.join(" "), pictures ? "yes" : "", Date.now()).lastInsertRowid),
    hasSplit: (split) => ofSplit.get(split) !== undefined,
    pinnedLast: () => new Map((table.prepare(`SELECT pinned, max(created_at) AS last FROM runs WHERE ${IS_PINNED} GROUP BY pinned`).all() as { pinned: string; last: number }[]).map(({ pinned, last }) => [pinned, last])),
    next: (worker, except = [], process = "", take = "", tools = "") => {
      const found = find.get(JSON.stringify(except)) as { id: number } | undefined;
      if (found === undefined) return null;
      start.run(worker, process, take, tools, Date.now(), found.id);
      return found.id;
    },
    order: () => inTurn(waiting.all() as unknown as Waiting[]),
    left: () =>
      (left.all() as { id: number; agent_id: string; checkout: string | null; areas: string | null; shard: string | null; status: string; worker_id: string | null; worker_process: string | null; take_id: string | null; tools: string | null; back_from: string | null; pinned: string | null; left_out: string | null; packages: string | null; pictures: string | null; created_at: number }[]).map(
        ({ id, agent_id: agent, checkout, areas, shard, status, worker_id: worker, worker_process: process, take_id: take, tools, back_from: backFrom, pinned, left_out: without, packages, pictures, created_at: handedIn }) => ({
          id,
          agent,
          checkout,
          areas: areasIn(areas),
          shard: shard ?? "",
          without: areasIn(without),
          packages: areasIn(packages),
          pictures: pictures === "yes",
          pinned: pinned ?? "",
          handedIn,
          backFrom,
          by: status === "waiting" ? null : { worker: worker ?? "", process: process ?? "", take: take ?? "", tools: tools ?? "" },
        }),
      ),
    runningSince: (time) => (since.all(time) as { id: number }[]).map(({ id }) => id),
    renew: (id, until) => void renew.run(until, id),
    lapsed: (now) => (lapsed.all(now) as { id: number }[]).map(({ id }) => id),
    putBack: (id, from) => void putBack.run(from ?? null, id),
    end: (id, how) => void finish.run(how, id),
    protocol: () => Number(table.prepare("PRAGMA user_version").get()!.user_version),
    setProtocol: (protocol) => table.exec(`PRAGMA user_version = ${protocol}`),
    close: () => table.close(),
  };
}

/** Loads SQLite only once it is needed, and without the warning that some versions of Node 24 print as they load it, which says that it is experimental. */
function loadSqlite(): Sqlite {
  const { emitWarning } = process;
  process.emitWarning = ((warning: string, ...more: unknown[]) => {
    if (more[0] !== "ExperimentalWarning") Reflect.apply(emitWarning, process, [warning, ...more]);
  }) as typeof emitWarning;
  try {
    return process.getBuiltinModule("node:sqlite");
  } finally {
    process.emitWarning = emitWarning;
  }
}
