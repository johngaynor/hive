// What the Machines tab says of each machine: its five readings with their figures,
// limits and meters, the verdict that counts those past a limit and a ready
// update, and the lines of words around them. It is the same for this Mac and for
// the others, but that one that can't be reached shows what it last said, greyed.
// It imports nothing of Herdr's, so that the tests can run it. machine.ts takes
// the readings, machines.js draws.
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

const RUNNING = "running the tests";

/**
 * Whether a card that works runs its tests on this Mac: it says so without naming
 * another machine. `name` is the one that this Mac was given, if any. Its tests may
 * have begun before that, and no other machine can be called this Mac. It says so
 * right after its step, since a subagent named later can have any description.
 */
export function runningTests(cards, name) {
  return cards.some(({ status, text }) => {
    const [step] = text.split(", ", 1);
    const said = text.slice(step.length + ", ".length);
    if (status !== "Working" || !said.startsWith(RUNNING)) return false;
    const after = said.slice(RUNNING.length);
    // A name can have any character but a space, so it ends at one, or at the mark before that.
    return !after.startsWith(" on ") || ["this Mac", name].some((own) => own && after.startsWith(` on ${own}`) && /^[:,]?( |$)/.test(after.slice(` on ${own}`.length)));
  });
}

/** The facts of what the Mac is, for its tags. What isn't known is left out. */
export function specTagsOf(data) {
  if (data === null || data.problem !== undefined) return [];
  const cores = data.gpu.value?.cores;
  return [data.chip, data.cores === null ? null : `${data.cores} cores`, cores ? `${cores}-core GPU` : null, data.memory === null ? null : `${Math.round(data.memory / GB)} GB`, data.diskSize === null ? null : `${Math.round(data.diskSize / DISK_GB)} GB`]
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
  const { update } = data;
  const ready = typeof update.value === "string";
  const parts = [
    osOf(data),
    ready ? `${update.value} ready` : update.problem === undefined ? "" : "updates couldn't be checked",
    data.up === null ? "" : `up ${upFor(data.up)}`,
  ];
  return { text: parts.filter(Boolean).join(" · "), warning: ready };
}

const osOf = ({ os }) => (os.problem === undefined ? `macOS ${os.value}` : "macOS unknown");

/** 12s, 4m, 2h, 3d. Nothing when no one knows since when. */
export function age(since, now = Date.now()) {
  if (since === null) return "";
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  return seconds < 86_400 ? `${Math.floor(seconds / 3600)}h` : `${Math.floor(seconds / 86_400)}d`;
}

/** Without the account that you@mini.local starts with. */
export const short = (name) => name.split("@").at(-1);

/**
 * What to keep of a machine once `read` has come, given what was kept before,
 * if anything: what it said now as `data`, what it last said of itself and when
 * as `last`, and, while SSH can't reach it, why as `lost`. `read` is what
 * machine.ts prints, or `{ problem }` when that failed.
 */
export function keepRead(before, read, now) {
  const last = before?.last ?? null;
  if (read.unreachable !== undefined) return { data: null, last, lost: read.unreachable };
  return { data: read, last: read.problem === undefined ? { data: read, at: now } : last, lost: null };
}

/**
 * A card as machines.js draws it: its name, and that in full, its light as the
 * Tests section has it, the line for what it is doing with more on that as
 * `tip`, its verdict, its tags, its readings and its last line. This one is for
 * this Mac, as `aboutOf` has it, or `off` with for how long in place of `idle`
 * while it is switched off for test runs. `stand` is its row in the Tests section, if any,
 * and `given` the name that the user gave it, if any. Each card has `isOff`
 * while a dispatcher runs, for its switch, and `tier`, for its tag, and else
 * both are undefined.
 */
export function thisMac(data, working, tests, stand, now = Date.now(), given) {
  const full = given ?? "This Mac";
  const name = short(full);
  const dispatched = { ...offOf(stand), ...tierOf(stand) };
  if (stand?.state === "unreachable") return { name, full, state: "unreachable", about: lineOf(stand, now), tip: stand.more, ...standOf(data), verdict: UNREACHABLE, ...dispatched };
  const isIdle = working === 0 && !tests;
  return { name, full, state: isIdle ? "idle" : "busy", about: isIdle && stand?.state === "off" ? lineOf(stand, now) : aboutOf(working, tests), tip: isIdle && stand?.state === "off" ? stand.more ?? "" : "", ...standOf(data), ...dispatched };
}

/** Whether the machine is switched off for test runs, as `isOff`, while a dispatcher runs, so that its card has a switch. With none, its row has no `isOff`, and it is undefined. */
const offOf = (stand) => ({ isOff: typeof stand?.isOff === "boolean" ? stand.isOff : undefined });

/** The machine's tier, from 1 up, while a dispatcher runs, so that its card has a tag for it. With none, its row has no `tier`, and it is undefined. */
const tierOf = (stand) => ({ tier: typeof stand?.tier === "number" ? stand.tier : undefined });

function standOf(data) {
  const rows = readingsOf(data);
  return { verdict: verdictOf(rows, data?.update), tags: specTagsOf(data), rows, last: lastLineOf(data) };
}

const UNREACHABLE = { count: 1, level: "critical", text: "unreachable" };

/** What a machine does, and for how long. */
const lineOf = ({ text, since }, now) => [text, age(since, now)].filter(Boolean).join(" · ");

/**
 * The card of another machine: `stand` is how the Tests section has it, and
 * `kept` what `keepRead` gave for it, which is undefined before there is any. The
 * dispatcher says whether it can be reached, and what it does, which is `off`
 * while it is switched off for test runs and has no run. SSH only reads it,
 * and when that fails there is nothing wrong with its runs.
 */
export function otherMac(stand, kept, now) {
  const lost = kept?.lost ?? null;
  const shows = lost === null ? standOf(kept?.data ?? null) : { verdict: { count: 0, level: "problem", text: "can't tell" }, ...staleOf(kept.last) };
  const about = lineOf(stand, now);
  const tip = [stand.more ?? about, ...(lost === null ? [] : [`SSH can't read it: ${lost}`])].join(". ");
  return { name: short(stand.name), full: stand.name, ...shows, state: stand.state, about, tip, ...(stand.state === "unreachable" ? { verdict: UNREACHABLE } : {}), ...offOf(stand), ...tierOf(stand) };
}

/** What a machine last said of itself, all of it greyed, with no figure for what changes all the time. */
function staleOf(last) {
  const rows = readingsOf(last?.data ?? null).map((row) => {
    const gone = row.problem !== null || row.name === "CPU" || row.name === "GPU";
    return { ...row, level: "stale", problem: null, of: row.problem !== null || row.name === "SWAP" ? "" : row.of, ...(gone ? { figure: "–", share: 0 } : {}) };
  });
  if (last === null) return { rows, tags: [], last: { text: "", warning: false } };
  return { rows, tags: specTagsOf(last.data), last: { text: `${osOf(last.data)}, as of ${new Date(last.at).toTimeString().slice(0, 5)}`, warning: false } };
}

/** This Mac's card, and after it one for each of the other machines. `others` are their rows of the Tests section, and `kept` has what is kept of each by its name. */
export function machineCards(mine, others, kept, now) {
  return [mine, ...others.map((stand) => otherMac(stand, kept[stand.name], now))];
}

/** What the tab counts: the sum over all the cards, with the level of the worst. */
export function sumOf(verdicts) {
  const count = verdicts.reduce((sum, verdict) => sum + verdict.count, 0);
  return { count, level: count === 0 ? "ok" : verdicts.some(({ level }) => level === "critical") ? "critical" : "warning" };
}
