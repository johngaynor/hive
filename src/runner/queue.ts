// The runs of the tests that the dispatcher was handed, in a table that it alone
// opens. Each agent has a queue of its own, which is a card, a routine, or a
// checkout where the human runs the tests. The queues take turns, so that no
// agent's runs make the others wait for all of them.
//
// The table outlasts the dispatcher, so that the next one goes on with the runs
// that have not ended. What else that takes of each run is in kept.ts.

import { areasIn } from "./reach.ts";

type Sqlite = typeof import("node:sqlite");

/** How a run can end. */
export type End = "passed" | "failed" | "timed out" | "cancelled";

/** A run that has not ended, as an earlier dispatcher left it. */
export interface Left {
  id: number;
  checkout: string | null;
  /** The areas of the tests that it is of, or none when it is of them all. */
  areas: string[];
  /** The shard of all the tests that it is, such as 2/4, or "" when it is no shard. */
  shard: string;
  /** The worker that has it, or null while it waits: its name, which of its processes that is, and the id of this time that the run was given out. */
  by: { worker: string; process: string; take: string } | null;
}

export interface Queue {
  /** Puts a run at the end of the agent's queue, of all the tests or only of `areas`, or of the `shard` of all of them, and gives back its id. Each shard is a run of its own. */
  add: (agent: string, checkout?: string, areas?: string[], shard?: string) => number;
  /** Gives `worker` the oldest run of the queue whose turn it is, by its id, or null when none waits but for those in `except`. It is running from then on. `process` and `take` are as in Left. */
  next: (worker: string, except?: number[], process?: string, take?: string) => number | null;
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
  /** Has the run wait again, as the oldest of its queue, which gets back the turn that it had. Its time limit counts from the start of its next worker. */
  putBack: (id: number) => void;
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

/** The columns that a table of an older hive may not have. `areas` has their names with a space between them, and is empty for all the tests. `shard` is empty for a run that is no shard. */
const ADDED = ["checkout", "worker_process", "take_id", "areas", "shard"];

/** The run of the queue that was served longest ago. One that never was goes first, since SQLite sorts null so, and then the oldest run does. */
const NEXT = `
SELECT id FROM runs AS run WHERE status = 'waiting' AND id NOT IN (SELECT value FROM json_each(?))
ORDER BY (SELECT max(started_at) FROM runs WHERE agent_id = run.agent_id), id LIMIT 1`;

/** All the runs that wait, as NEXT would give them out one after another: the oldest of each queue in the order of their turns, then the second of each in the same order, and so on. */
const ORDER = `
SELECT id FROM (
  SELECT id, row_number() OVER (PARTITION BY agent_id ORDER BY id) AS round, min(id) OVER (PARTITION BY agent_id) AS oldest,
    (SELECT max(started_at) FROM runs WHERE agent_id = run.agent_id) AS served
  FROM runs AS run WHERE status = 'waiting'
) ORDER BY round, served, oldest`;

/** A time of its own for each start, also within a millisecond or when the clock was set back, since the turns go by it. */
const START = `
UPDATE runs SET status = 'running', worker_id = ?, worker_process = ?, take_id = ?,
started_at = max(?, (SELECT coalesce(max(started_at), 0) + 1 FROM runs)) WHERE id = ?`;

const PUT_BACK = `
UPDATE runs SET status = 'waiting', worker_id = NULL, worker_process = NULL, take_id = NULL, lease_expires_at = NULL, started_at = NULL WHERE id = ?`;

/** Opens the table in `file`, and makes it when it isn't there. */
export function openQueue(file: string): Queue {
  const { DatabaseSync } = loadSqlite();
  const table = new DatabaseSync(file, { timeout: 5000 }); // Someone may be reading it just then, as with sqlite3.
  table.exec(TABLE);
  const there = new Set(table.prepare("SELECT name FROM pragma_table_info('runs')").all().map(({ name }) => name));
  for (const column of ADDED) if (!there.has(column)) table.exec(`ALTER TABLE runs ADD COLUMN ${column} TEXT`);
  const insert = table.prepare("INSERT INTO runs (agent_id, checkout, areas, shard, status, created_at) VALUES (?, ?, ?, ?, 'waiting', ?)");
  const find = table.prepare(NEXT);
  const start = table.prepare(START);
  const order = table.prepare(ORDER);
  const left = table.prepare("SELECT id, checkout, areas, shard, status, worker_id, worker_process, take_id FROM runs WHERE status IN ('waiting', 'running') ORDER BY id");
  const since = table.prepare("SELECT id FROM runs WHERE status = 'running' AND started_at <= ?");
  const renew = table.prepare("UPDATE runs SET lease_expires_at = ? WHERE id = ?");
  const lapsed = table.prepare("SELECT id FROM runs WHERE status = 'running' AND lease_expires_at < ?");
  const putBack = table.prepare(PUT_BACK);
  const finish = table.prepare("UPDATE runs SET status = ? WHERE id = ?");
  return {
    add: (agent, checkout = "", areas = [], shard = "") => Number(insert.run(agent, checkout, areas.join(" "), shard, Date.now()).lastInsertRowid),
    next: (worker, except = [], process = "", take = "") => {
      const found = find.get(JSON.stringify(except)) as { id: number } | undefined;
      if (found === undefined) return null;
      start.run(worker, process, take, Date.now(), found.id);
      return found.id;
    },
    order: () => (order.all() as { id: number }[]).map(({ id }) => id),
    left: () =>
      (left.all() as { id: number; checkout: string | null; areas: string | null; shard: string | null; status: string; worker_id: string | null; worker_process: string | null; take_id: string | null }[]).map(
        ({ id, checkout, areas, shard, status, worker_id: worker, worker_process: process, take_id: take }) => ({
          id,
          checkout,
          areas: areasIn(areas),
          shard: shard ?? "",
          by: status === "waiting" ? null : { worker: worker ?? "", process: process ?? "", take: take ?? "" },
        }),
      ),
    runningSince: (time) => (since.all(time) as { id: number }[]).map(({ id }) => id),
    renew: (id, until) => void renew.run(until, id),
    lapsed: (now) => (lapsed.all(now) as { id: number }[]).map(({ id }) => id),
    putBack: (id) => void putBack.run(id),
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
