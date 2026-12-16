// The runs of the tests that the dispatcher was handed, in a table that it alone
// opens. Each agent has a queue of its own, which is a card, or a checkout where
// the human runs the tests. The queues take turns, so that no agent's runs make
// the others wait for all of them.

type Sqlite = typeof import("node:sqlite");

/** How a run can end. */
export type End = "passed" | "failed" | "timed out" | "cancelled";

export interface Queue {
  /** Puts a run at the end of the agent's queue, and gives back its id. */
  add: (agent: string) => number;
  /** Gives `worker` the oldest run of the queue whose turn it is, by its id, or null when none waits but for those in `except`. It is running from then on. */
  next: (worker: string, except?: number[]) => number | null;
  /** The runs that wait, by their ids, in the order in which `next` would give them out if none came or went. */
  order: () => number[];
  /** The runs that are running and that a worker got at `time` or before, in milliseconds since 1970, by their ids. */
  runningSince: (time: number) => number[];
  /** Has the run stay with its worker until `until`, in milliseconds since 1970. */
  renew: (id: number, until: number) => void;
  /** The runs whose worker had them until before `now`. */
  lapsed: (now: number) => number[];
  /** Has the run wait again, as the oldest of its queue, which gets back the turn that it had. Its time limit counts from the start of its next worker. */
  putBack: (id: number) => void;
  end: (id: number, how: End) => void;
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
UPDATE runs SET status = 'running', worker_id = ?, started_at = max(?, (SELECT coalesce(max(started_at), 0) + 1 FROM runs)) WHERE id = ?`;

/** Opens the table in `file`, and makes it when it isn't there. Runs that an earlier dispatcher left are cancelled, since no one waits for them any more. */
export function openQueue(file: string): Queue {
  const { DatabaseSync } = loadSqlite();
  const table = new DatabaseSync(file, { timeout: 5000 }); // Someone may be reading it just then, as with sqlite3.
  table.exec(TABLE);
  table.exec("UPDATE runs SET status = 'cancelled' WHERE status IN ('waiting', 'running')");
  const [insert, find, start, order, since, renew, lapsed, putBack, finish] = [
    "INSERT INTO runs (agent_id, status, created_at) VALUES (?, 'waiting', ?)",
    NEXT,
    START,
    ORDER,
    "SELECT id FROM runs WHERE status = 'running' AND started_at <= ?",
    "UPDATE runs SET lease_expires_at = ? WHERE id = ?",
    "SELECT id FROM runs WHERE status = 'running' AND lease_expires_at < ?",
    "UPDATE runs SET status = 'waiting', worker_id = NULL, lease_expires_at = NULL, started_at = NULL WHERE id = ?",
    "UPDATE runs SET status = ? WHERE id = ?",
  ].map((text) => table.prepare(text)) as [Statement, Statement, Statement, Statement, Statement, Statement, Statement, Statement, Statement];
  return {
    add: (agent) => Number(insert.run(agent, Date.now()).lastInsertRowid),
    next: (worker, except = []) => {
      const found = find.get(JSON.stringify(except)) as { id: number } | undefined;
      if (found === undefined) return null;
      start.run(worker, Date.now(), found.id);
      return found.id;
    },
    order: () => (order.all() as { id: number }[]).map(({ id }) => id),
    runningSince: (time) => (since.all(time) as { id: number }[]).map(({ id }) => id),
    renew: (id, until) => void renew.run(until, id),
    lapsed: (now) => (lapsed.all(now) as { id: number }[]).map(({ id }) => id),
    putBack: (id) => void putBack.run(id),
    end: (id, how) => void finish.run(how, id),
    close: () => table.close(),
  };
}

type Statement = ReturnType<InstanceType<Sqlite["DatabaseSync"]>["prepare"]>;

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
