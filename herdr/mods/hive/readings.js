// What the panel says of a machine. For the tile This Mac of hive-v3 that is its
// five readings, with their figures and limits, the verdict that counts those
// past a limit and a ready update, what it counts, in words, and the first message
// of the chat that looks into that. The names and the times here are what other
// parts use too.
// It imports nothing of Herdr's, so that the tests can run it. machine.ts takes
// the readings, and mac-tile.js draws three of them, CPU, MEM and DISK, and the
// verdict, and starts the chat.
//
// `data` is what machine.ts prints, or `{ problem }` when it couldn't run at
// all, or null before it has. A reading is `{ value }` or `{ problem }`, and one
// that couldn't be taken has no figure, so that no old one passes for the one now.

const GB = 1024 ** 3;
const DISK_GB = 1e9;
/** From how much is in use, in percent, a reading is a warning, and then critical. */
const WARNING = 75;
const CRITICAL = 90;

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
 * much of that is in use, whether it has limits, and its level: `ok`,
 * `warning`, `critical`, `problem` when it couldn't be taken, or `pending`.
 */
export function readingsOf(data) {
  if (data === null) return NAMES.map((name) => ({ name, figure: "–", of: "", share: 0, level: "pending", limits: name !== "SWAP", problem: null }));
  // A Mac that couldn't be read at all has the same reason for each reading.
  const pick = (key) => (data.problem !== undefined ? { problem: data.problem } : data[key]);
  return [
    reading("CPU", pick("cpu"), (use) => ({ figure: percent(use), of: data.cores === null ? "" : `on ${data.cores} cores`, share: use })),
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
 * How a Mac stands: how many readings are past a limit, and a ready update, as `count`, its
 * level, and the words for the head. `update` is machine.ts's reading of it, or undefined.
 * It is `can't tell` when nothing is past a limit but something couldn't be read.
 */
export function verdictOf(rows, update) {
  const past = rows.filter(isPast);
  const count = past.length + (isReady(update) ? 1 : 0);
  if (count > 0) return past.some(({ level }) => level === "critical") ? { count, level: "critical", text: `${count} to do` } : { count, level: "warning", text: `${count} to watch` };
  if (rows.every(({ level }) => level === "pending")) return { count: 0, level: "pending", text: "reading…" };
  const unsure = rows.some(({ level }) => level === "problem") || update?.problem !== undefined;
  return unsure ? { count: 0, level: "problem", text: "can't tell" } : { count: 0, level: "ok", text: "all fine" };
}

const isPast = ({ level }) => level === "warning" || level === "critical";
const isReady = (update) => typeof update?.value === "string";

/**
 * What the verdict counts, in words, such as `CPU is at 80%, macOS 27.2 is ready to install`: the
 * readings past a limit, and then a ready update. One that starts with a digit is taken for a bare
 * version, and gets `macOS ` before it: machine.ts gives an update of macOS so, and also one that macOS
 * gave no name for. Any other is left as it is, such as `Safari 27.2`, or `macOS Tahoe`, which is how
 * machine.ts gives one of macOS with no version.
 */
export function pastOf(rows, update) {
  const past = rows.filter(isPast).map(({ name, share }) => `${name} is at ${percent(share)}`);
  if (isReady(update)) past.push(`${/^\d/.test(update.value) ? "macOS " : ""}${update.value} is ready to install`);
  return past.join(", ");
}

/**
 * The first message of a chat that looks into a Mac whose verdict counts something: what is counted,
 * and then all five readings, with the pressure on the memory when macOS said it. `spec` is what the
 * head says the Mac is, or "".
 * @param {any} data
 * @param {string} spec
 */
export function lookInto(data, spec) {
  const rows = readingsOf(data);
  const pressure = data.mem?.value?.pressure;
  const readings = rows.flatMap(({ name, figure, of }) => {
    const said = [name, figure, of].filter((part) => part !== "").join(" ");
    return name === "MEM" && pressure !== undefined ? [said, `pressure ${pressure}`] : [said];
  });
  return `Look into this Mac${spec === "" ? "" : `, ${spec}`}: ${pastOf(rows, data.update)}. Its readings: ${readings.join(", ")}.`;
}

/**
 * The median of the times, which of an even number is the mean of the two in the middle, or null with none.
 * @param {number[]} times
 * @returns {number | null}
 */
export function median(times) {
  if (times.length === 0) return null;
  const sorted = [...times].sort((a, b) => a - b);
  const half = sorted.length / 2;
  return (sorted[Math.ceil(half) - 1] + sorted[Math.floor(half)]) / 2;
}

/** 7h 53m, 6d 4h, 23d. */
export function upFor(seconds) {
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${minutes % 60}m`;
  return hours % 24 === 0 ? `${hours / 24}d` : `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

/** Without the account that you@mini.local starts with. */
export const short = (name) => name.split("@").at(-1);
