// Starts and stops the dev instances that a repo names under dev in its hive.yaml, for the
// tile Dev, which dev-tile.js draws, and tells which of those that it started still run. An
// instance is `just dev`, or `just dev <name>`, in the repo's main folder, in a tab of its
// own. hive runs nothing else for one.
//
// Each start leaves a note, by the folder and the name, which Herdr shares and keeps. Herdr
// doesn't say which tab it opened, so a look finds it: one that wasn't there before the
// start, with its name. The instance is the first process in front there that isn't a shell,
// as idle.ts says, and the note keeps its pid. So nothing else that runs in that tab
// later passes for it, and nor does an instance that was started by hand.
import { panes, run, setShared, shared, spaces, terminals } from "herdr";
import { presses } from "./seen.js";
import { stopRunning } from "./switch.js";
import { probe } from "./tabs.js";
import { STARTS_MS, STOPS_MS, keyOf } from "./watching.js";

const NOTES = "hive-dev";

/**
 * The note of the last start of each instance that runs or is on its way up, by `noteKey`: the `folder` and the `name`, null for none,
 * the id of the Herdr `space` that it was started in and of each tab there `before` it, when that was, as `at`, and the address
 * of its `terminal` and its `pid`, each null until a look has found it.
 */
const notes = () => shared(NOTES) ?? {};

/** Why Herdr couldn't open the tab of the last start, by `noteKey`. It lasts while Herdr runs. */
const refused = new Map();

/** The notes, by `noteKey`, of which a press of Stop looks first whether their instance still runs. */
const confirming = new Set();

/** An instance with no name is another one than one called dev. */
const noteKey = (folder, name) => JSON.stringify([folder, name]);

/** The words of the command that runs the instance with this name, or with null for none. Its tab is called by those after just. */
const argvOf = (name) => (name === null ? ["just", "dev"] : ["just", "dev", name]);
const tabName = (name) => argvOf(name).slice(1).join(" ");

/** The command, as a tooltip has it. */
export const commandOf = (name) => argvOf(name).join(" ");

function tellNotes(now) {
  if (JSON.stringify(now) !== JSON.stringify(notes())) setShared(NOTES, now); // It has every part of Herdr drawn again.
}

/** The notes `all` without the one with this key. */
const without = (all, key) => Object.fromEntries(Object.entries(all).filter(([other]) => other !== key));

/** Whether anything that was started may still run, so that there is something to look at. */
export const isNoted = () => Object.keys(notes()).length > 0;

/** What tells whether an instance is among those that were started and may still run, as they are now, also once they have changed. */
export function startedNow() {
  const all = notes();
  return (folder, name) => noteKey(folder, name) in all;
}

/** How the instance stands: whether it was `started` here and may still run, which it is from the press of Start, its `button`, whether that `can` be pressed, which it can't while a press is under way, and `why` the last press failed, or null. */
export function devLine(folder, name, now) {
  const key = noteKey(folder, name);
  const note = notes()[key];
  if (note === undefined) return { started: false, button: "Start", can: true, why: refused.get(key) ?? null };
  if (note.pid === null) return { started: true, button: "Start", can: now - note.at >= STARTS_MS, why: null };
  const stop = presses().stops[keyOf(processOf(note))];
  if (confirming.has(key)) return { started: true, button: "Stop", can: false, why: null };
  return { started: true, button: "Stop", can: !stop || Boolean(stop.why) || now - stop.at >= STOPS_MS, why: stop?.why ?? null };
}

/** The process of a note, in the form that stopRunning takes. */
const processOf = ({ pid, at }) => ({ pid, since: at });

/** Runs the instance in a tab of its own, in the background, in the Herdr space that you are in. The note is there as soon as this is called. */
export async function startDev(folder, name) {
  const key = noteKey(folder, name);
  const space = spaces().find(({ active }) => active);
  const note = { folder, name, space: space.id, before: space.tabs.map(({ id }) => id), at: Date.now(), terminal: null, pid: null };
  refused.delete(key);
  tellNotes({ ...notes(), [key]: note });
  try {
    await run("tab.new", { name: tabName(name), space: space.id, folder, argv: argvOf(name), focus: false });
  } catch (error) {
    if (notes()[key]?.at !== note.at) return;
    refused.set(key, `Couldn't open a tab: ${error.message}`);
    tellNotes(without(notes(), key));
  }
}

/** Interrupts the instance, as Ctrl-C does. The button takes no other click from as soon as this is called, and why it failed, if it did, is noted in seen.js. */
export async function stopDev(folder, name) {
  const key = noteKey(folder, name);
  const note = notes()[key];
  // With its process in front in its tab, it runs. Otherwise it may have ended since the last look, and another process may have its pid by now.
  if (frontOf(note.terminal) !== note.pid) {
    confirming.add(key);
    try {
      await lookAtDev();
    } finally {
      confirming.delete(key);
    }
    const now = notes()[key];
    if (now?.at !== note.at || now.pid !== note.pid) return;
  }
  await stopRunning(processOf(note));
}

/** Looks at what became of each start, and drops the notes of those that run no more. When idle.ts can't tell, all stay as they are. */
export async function lookAtDev() {
  const began = Object.entries(notes()).map(([key, note]) => [key, { ...note, terminal: note.terminal ?? terminalOf(note) }]);
  const fronts = new Map(began.map(([key, { terminal }]) => [key, frontOf(terminal)]));
  const pids = began.flatMap(([key, { pid }]) => [pid, fronts.get(key) ?? null]);
  const { idle, shells, ended } = pids.some((pid) => pid !== null) ? await probe([{ pids, folders: [] }]) : { idle: new Set(), shells: new Set(), ended: new Set() };
  if (ended === null) return;
  let now = notes();
  for (const [key, note] of began) {
    if (now[key]?.at !== note.at) continue; // It was started anew meanwhile.
    const next = nextOf(note, fronts.get(key), { idle, shells, ended });
    now = next === null ? without(now, key) : { ...now, [key]: next };
  }
  tellNotes(now);
}

/** What becomes of a note, or null when its instance runs no more. `front` is the process in front in its terminal, as frontOf gives it, and the rest is what idle.ts says. */
function nextOf(note, front, { idle, shells, ended }) {
  const { pid, at, terminal } = note;
  if (terminal !== null && front === undefined) return null;
  if (pid !== null && !ended.has(pid) && !idle.has(front)) return note;
  const isNew = Date.now() - at < STARTS_MS;
  // What a shell ran first, as it came up, can have ended before the instance itself is in front. After a Stop, it is the instance that has.
  if (pid !== null && (!isNew || presses().stops[keyOf(processOf(note))])) return null;
  // A shell that still runs its startup files isn't idle, and isn't the instance either.
  if (front !== undefined && front !== null && !shells.has(front) && !ended.has(front)) return { ...note, pid: front };
  return isNew ? { ...note, pid: null } : null;
}

/** The pid of the process in front in the terminal with this address: null when Herdr doesn't know it, or for no address, and undefined when the terminal is gone. */
function frontOf(address) {
  if (address === null) return null;
  const terminal = terminals().find((one) => one.address === address);
  return terminal && (terminal.foreground?.pid ?? null);
}

/** The address of the terminal that the start of this note opened, or null when it isn't there yet. Two repos of a space can each have a start whose tab has the same name, and then the folder tells them apart. */
function terminalOf(note) {
  const name = tabName(note.name);
  const all = Object.values(notes());
  const tabs = spaces().find(({ id }) => id === note.space)?.tabs.filter((tab) => tab.name === name && !note.before.includes(tab.id)).map(({ id }) => id) ?? [];
  // Another computer's terminals have its name and a / in their address. The same pid is another process there.
  const opened = panes().filter(({ tab, terminal }) => tabs.includes(tab) && terminal && !terminal.includes("/") && !all.some((other) => other.terminal === terminal));
  const isAlone = !all.some((other) => noteKey(other.folder, other.name) !== noteKey(note.folder, note.name) && other.terminal === null && other.space === note.space && tabName(other.name) === name);
  return (opened.find(({ cwd }) => cwd === note.folder) ?? (isAlone ? opened[0] : undefined))?.terminal ?? null;
}
