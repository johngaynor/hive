// What the Machines tab says of this Mac: its five readings with their figures,
// limits and meters, the verdict that counts those past a limit and a ready
// update, and the lines of words around them. It imports nothing of Herdr's, so
// that the tests can run it. machine.ts takes the readings, machines.js draws.
//
// `data` is what machine.ts prints, or `{ problem }` when it couldn't run at
// all, or null before it has. A reading is `{ value }` or `{ problem }`, and one
// that couldn't be taken has no figure, so that no old one passes for the one now.

const GB = 1024 ** 3;
const DISK_GB = 1e9;
/** From how much of the meter is full, in percent, a reading is a warning, and then critical. The meter has a tick at each. */
export const WARNING = 75;
export const CRITICAL = 90;

const NAMES = ["CPU", "GPU", "MEM", "SWAP", "DISK"];

/** `ok`, `warning` or `critical`, by the figure as it shows. */
export function levelOf(share) {
  const shown = Math.round(share);
  return shown >= CRITICAL ? "critical" : shown >= WARNING ? "warning" : "ok";
}

/** 25.8, and 4 for 4.0, and 0 for none. */
const gb = (bytes) => String(Number((bytes / GB).toFixed(1)));

/**
 * The five readings, each with its name, its figure, what it is out of, how
 * much of its meter is full, whether it has limits, and its level: `ok`,
 * `warning`, `critical`, `problem` when it couldn't be taken, or `pending`.
 */
export function readingsOf(data) {
  if (data === null) return NAMES.map((name) => ({ name, figure: "–", of: "", share: 0, level: "pending", limits: name !== "SWAP", problem: null }));
  // A Mac that couldn't be read at all has the same reason for each reading.
  const pick = (key) => (data.problem !== undefined ? { problem: data.problem } : data[key]);
  return [
    reading("CPU", pick("cpu"), (use) => ({ figure: percent(use), of: `on ${data.cores} cores`, share: use })),
    reading("GPU", pick("gpu"), ({ use, cores }) => ({ figure: percent(use), of: cores === null ? "" : `on ${cores} GPU cores`, share: use })),
    reading("MEM", pick("mem"), ({ used, total }) => ({ figure: `${gb(used)} GB`, of: `of ${Math.round(total / GB)} GB`, share: (100 * used) / total })),
    reading("SWAP", pick("swap"), ({ used, total }) => ({
      figure: `${gb(used)} GB`, of: used === 0 ? "none in use" : `of ${gb(total)} GB set aside`, share: total === 0 ? 0 : (100 * used) / total,
    })),
    reading("DISK", pick("disk"), ({ total, free }) => ({
      figure: percent((100 * (total - free)) / total), of: `${Math.round(free / DISK_GB)} GB free of ${Math.round(total / DISK_GB)}`, share: (100 * (total - free)) / total,
    })),
  ];
}

const percent = (share) => `${Math.round(share)}%`;

function reading(name, tried, make) {
  const limits = name !== "SWAP";
  if (tried.problem !== undefined) return { name, figure: "–", of: tried.problem, share: 0, level: "problem", limits, problem: tried.problem };
  const made = make(tried.value);
  const share = Math.max(0, Math.min(100, made.share));
  return { name, figure: made.figure, of: made.of, share, level: limits ? levelOf(share) : "ok", limits, problem: null };
}

/**
 * How this Mac stands: how many readings are past a limit, and a ready update, as `count`, its
 * level, and the words for the head. `update` is machine.ts's reading of it, or undefined.
 * It is `can't tell` when nothing is past a limit but something couldn't be read.
 */
export function verdictOf(rows, update) {
  const past = rows.filter(({ level }) => level === "warning" || level === "critical");
  const count = past.length + (typeof update?.value === "string" ? 1 : 0);
  if (count > 0) return past.some(({ level }) => level === "critical") ? { count, level: "critical", text: `${count} to do` } : { count, level: "warning", text: `${count} to watch` };
  if (rows.every(({ level }) => level === "pending")) return { count: 0, level: "pending", text: "reading…" };
  const unsure = rows.some(({ level }) => level === "problem") || update?.problem !== undefined;
  return unsure ? { count: 0, level: "problem", text: "can't tell" } : { count: 0, level: "ok", text: "all fine" };
}

/** What the Mac is doing: `working` cards of the repo you are in, and whether it runs tests. */
export function aboutOf(working, tests) {
  const agents = working > 0 ? `${working} ${working === 1 ? "agent" : "agents"} working` : "";
  return [agents, tests ? "running tests" : ""].filter(Boolean).join(" · ") || "idle";
}

/** Whether a card that works runs its tests on this Mac: it says so without naming another machine. */
export function runningTests(cards) {
  return cards.some(({ status, text }) => status === "Working" && /running the tests(?! on )/.test(text));
}

/** The facts of what this Mac is, for its tags. What isn't known is left out. */
export function specTagsOf(data) {
  if (data === null || data.problem !== undefined) return [];
  const cores = data.gpu.value?.cores;
  return [data.chip, `${data.cores} cores`, cores ? `${cores}-core GPU` : null, `${Math.round(data.memory / GB)} GB`, data.diskSize === null ? null : `${Math.round(data.diskSize / DISK_GB)} GB`]
    .filter((tag) => tag);
}

/** 7h 53m, 6d 4h, 23d. */
export function upFor(seconds) {
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${minutes % 60}m`;
  return hours % 24 === 0 ? `${hours / 24}d` : `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

/** The last line: the version of macOS, the update that is ready, and how long the Mac has been up. A ready update has it all in the warning colour. */
export function lastLineOf(data) {
  if (data === null || data.problem !== undefined) return { text: "", warning: false };
  const { os, update } = data;
  const ready = typeof update.value === "string";
  const parts = [
    os.problem === undefined ? `macOS ${os.value}` : "macOS unknown",
    ready ? `${update.value} ready` : update.problem === undefined ? "" : "updates couldn't be checked",
    `up ${upFor(data.up)}`,
  ];
  return { text: parts.filter(Boolean).join(" · "), warning: ready };
}
