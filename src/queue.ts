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
  /** Gives `worker` the oldest run of the queue whose turn it is, by its id, or null when none waits. It is running from then on. */
  next: (worker: string) => number | null;
  /** The runs that are running and that a worker got at `time` or before, in milliseconds since 1970, by their ids. */
  runningSince: (time: number) => number[];
  end: (id: number, how: End) => void;
  close: () => void;
}

// No lease is kept, since the one worker is a process that the dispatcher started itself.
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
SELECT id FROM runs AS run WHERE status = 'waiting'
ORDER BY (SELECT max(started_at) FROM runs WHERE agent_id = run.agent_id), id LIMIT 1`;

/** A time of its own for each start, also within a millisecond or when the clock was set back, since the turns go by it. */
const START = `
UPDATE runs SET status = 'running', worker_id = ?, started_at = max(?, (SELECT coalesce(max(started_at), 0) + 1 FROM runs)) WHERE id = ?`;

/** Opens the table in `file`, and makes it when it isn't there. Runs that an earlier dispatcher left are cancelled, since no one waits for them any more. */
export function openQueue(file: string): Queue {
  const { DatabaseSync } = loadSqlite();
  const table = new DatabaseSync(file, { timeout: 5000 }); // Someone may be reading it just then, as with sqlite3.
  table.exec(TABLE);
  table.exec("UPDATE runs SET status = 'cancelled' WHERE status IN ('waiting', 'running')");
  const [insert, find, start, since, finish] = [
    "INSERT INTO runs (agent_id, status, created_at) VALUES (?, 'waiting', ?)",
    NEXT,
    START,
    "SELECT id FROM runs WHERE status = 'running' AND started_at <= ?",
    "UPDATE runs SET status = ? WHERE id = ?",
  ].map((text) => table.prepare(text)) as [Statement, Statement, Statement, Statement, Statement];
  return {
    add: (agent) => Number(insert.run(agent, Date.now()).lastInsertRowid),
    next: (worker) => {
      const found = find.get() as { id: number } | undefined;
      if (found === undefined) return null;
      start.run(worker, Date.now(), found.id);
      return found.id;
    },
    runningSince: (time) => (since.all(time) as { id: number }[]).map(({ id }) => id),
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
