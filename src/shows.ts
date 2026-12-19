// What hive web's page shows, as a description of its sections, rows and cells: all the
// words, their order, and how each stands. The page draws it with HTML, and the
// Web view with Herdr's elements. Neither has a word or an order of its own, so
// the two can't drift apart.

import type { Reading } from "./web.ts";

/** How something stands, which the page and the view each have a colour for. */
export type Stands = "on" | "quiet" | "needs" | "stuck";

/** Words on a line. With no `stands` they are plain text. */
export interface Part {
  text: string;
  title?: true;
  stands?: Stands;
}

/** The second part, if any, is at the other end of the line. */
export type Line = [Part] | [Part, Part];

export interface Row {
  /** Whether it stands in a box of its own, as a card does. */
  box: boolean;
  lines: Line[];
  /** The address that it opens, which is always http or https. A row with none opens nothing. */
  link?: string;
}

/** A figure with no word beside it for what it is of. Its label says that to a screen reader. */
export interface Figure extends Part {
  label: string;
}

/** A bar of a cell's chart, as high as `share` percent, in the colour of how it stands, or the usual one with none. */
export interface Bar {
  share: number;
  stands?: Stands;
}

/**
 * A machine in the grid. Under its name and processors is a chart of how busy
 * they were, a bar for each reading, the oldest first. Its memory has a meter
 * that is full to `share` percent, or words in its place. `note`, if any, is
 * under the meter.
 */
export interface Cell {
  name: Part;
  processors: Figure;
  bars: Bar[];
  memory: (Figure & { share: number }) | Part;
  note?: Part;
}

export interface Section {
  heading: string;
  /** The folder of a repo, since two can have the same name. */
  folder?: string;
  /** A grid, two to a row, above the rows. */
  cells?: Cell[];
  rows: Row[];
}

/** All of the page. `note` says when it was read. */
export interface Shows {
  note: string;
  sections: Section[];
}

type Of<Kind extends Reading["kind"]> = Extract<Reading, { kind: Kind }>;
type Read<Kind extends Reading["kind"]> = Exclude<Of<Kind>, { problem: string }>;
type Card = Read<"repo">["cards"][number];
type Tested = Read<"tests">["rows"][number];
type Machines = Of<"machines">;

/** How each status of a card stands. */
const TONES: Record<Card["status"], Stands> = { Stuck: "stuck", "No PR": "needs", "Approve?": "needs", Asking: "needs", "See PR": "needs", Working: "on", "On PR": "quiet", Finished: "quiet" };
/** The word for each state of a machine, and how it stands. */
const STATES: Record<Tested["state"], [word: string, stands: Stands]> = { busy: ["Busy", "on"], idle: ["Idle", "quiet"], unreachable: ["Unreachable", "stuck"] };

/** From how old the workers' readings are said to be so, in milliseconds. A slow worker holds up those of the others too. */
const OLD = 15_000;

/** What the page shows of these readings at `now`, in milliseconds since 1970. */
export function showsOf(readings: Reading[], now: number): Shows {
  return { note: `Last read at ${new Date(now).toTimeString().slice(0, 8)}`, sections: readings.map((reading) => sectionOf(reading, now)) };
}

function sectionOf(reading: Reading, now: number): Section {
  if (reading.kind === "machines") return { heading: "Machines", ...machineRows(reading, now) };
  const head = reading.kind === "repo" ? { heading: reading.name, folder: reading.folder } : { heading: reading.kind === "tests" ? "Tests" : "Dispatcher" };
  return { ...head, rows: "problem" in reading ? [line(`Can't be read: ${reading.problem}`, "stuck")] : rowsOf(reading, now) };
}

function rowsOf(reading: Read<"dispatcher" | "tests" | "repo">, now: number): Row[] {
  if (reading.kind === "dispatcher") return [service("", reading.running, now)];
  if (reading.kind === "tests") return [line(howMany(reading.waiting, "run", "wait")), ...reading.rows.map((row) => testedRow(row, now))];
  const { watch, working, cards } = reading;
  return [
    service("Watch ", watch, now),
    line(howMany(working, "card", "run")),
    ...(cards.length === 0 ? [line("There are no cards.", "quiet")] : cards.map((card) => cardRow(card, now))),
  ];
}

const part = (text: string, stands?: Stands): Part => (stands === undefined ? { text } : { text, stands });
const title = (text: string, stands?: Stands): Part => ({ ...part(text, stands), title: true });
/** A row of one line, in no box. */
const line = (text: string, stands?: Stands): Row => ({ box: false, lines: [[part(text, stands)]] });

/** How many things do something, such as `No card runs`, `1 card runs` or `2 cards run`. */
function howMany(count: number, thing: string, does: string): string {
  return `${count === 0 ? "No" : count} ${thing}${count > 1 ? "s" : ""} ${does}${count > 1 ? "" : "s"}`;
}

/** Whether a watch or a dispatcher runs, and for how long. */
function service(name: string, since: number | null, now: number): Row {
  if (since === null) return line(name === "" ? "Off" : `${name}off`, "stuck");
  return line(`${name === "" ? "On" : `${name}on`} for ${age(since, now)}`, "on");
}

/** A cell for this computer and then for each worker's machine, and under them what there is to say of those that couldn't be read. */
function machineRows({ here, workers }: Machines, now: number): Required<Pick<Section, "cells" | "rows">> {
  const others = workers === null || "problem" in workers ? [] : workers.machines;
  const own: Cell = "problem" in here
    ? { name: title(short(here.name)), processors: NO_PROCESSORS, bars: barsOf(here.history), memory: { ...part(NONE, "quiet"), label: "Memory unknown", share: 0 } }
    : loadCell(here.name, here.reading, here.history);
  return {
    cells: [own, ...others.map(({ name, reading, history }) => (reading === null ? unreachableCell(name, history) : loadCell(name, reading, history)))],
    rows: [...("problem" in here ? [line(`This computer can't be read: ${here.problem}`, "stuck")] : []), ...workersNote(workers, now)],
  };
}

type Load = NonNullable<Extract<Machines["here"], { reading: unknown }>["reading"]>;

/** What stands for a figure that isn't known. */
const NONE = "–";
const NO_PROCESSORS: Figure = { ...title(NONE, "quiet"), label: "Processors unknown" };

/** Without the account that you@mini.local starts with, as in the panel, since a narrow cell would cut off the rest. */
const short = (name: string): string => name.split("@").at(-1)!;

/** A machine that can't be reached keeps its chart and its last memory, greyed. One with none kept has the word in place of its meter. */
function unreachableCell(name: string, history: Load[]): Cell {
  const own = { name: title(short(name), "quiet"), processors: NO_PROCESSORS, bars: barsOf(history, "quiet") };
  const last = history.at(-1);
  if (last === undefined) return { ...own, memory: part("Unreachable", "stuck") };
  const says = `${Math.round(last.memory)}%`;
  return { ...own, memory: { ...part(says, "quiet"), label: `Memory ${says} when last read`, share: last.memory }, note: part("Unreachable", "stuck") };
}

/** A bar for each reading, in the colour of its figure, or all in `stands`. */
function barsOf(history: Load[], stands?: Stands): Bar[] {
  return history.map(({ cpu }) => {
    const own = stands ?? tone(cpu);
    return own === undefined ? { share: cpu } : { share: cpu, stands: own };
  });
}

/** How busy a machine is. A figure is high from the same share on as in the panel, which cells.js has: a Mac says by its pressure how high its memory is, and another machine has only how much is in use. */
function loadCell(name: string, { cpu, memory, pressure }: Load, history: Load[]): Cell {
  const high = pressure === "warning" || pressure === "critical";
  const memoryStands = pressure === null ? tone(memory) : pressure === "critical" ? "stuck" : pressure === "warning" ? "needs" : undefined;
  const [processorsSay, memorySays] = [cpu, memory].map((share) => `${Math.round(share)}%`) as [string, string];
  return {
    name: title(short(name)),
    processors: { ...title(processorsSay, tone(cpu)), label: `Processors ${processorsSay}` },
    bars: barsOf(history),
    memory: { ...part(memorySays, memoryStands), label: `Memory ${memorySays}${high ? `, pressure ${pressure}` : ""}`, share: memory },
  };
}

/** How a share in use stands, in percent. */
function tone(percent: number): Stands | undefined {
  return percent >= 90 ? "stuck" : percent >= 75 ? "needs" : undefined;
}

/** What there is to say of the workers as a whole, which is nothing when they were read just now. */
function workersNote(workers: Machines["workers"], now: number): Row[] {
  if (workers === null) return [line("The workers are still being read.", "quiet")];
  if ("problem" in workers) return [line(`The workers can't be read: ${workers.problem}`, "stuck")];
  return workers.machines.length > 0 && now - workers.at > OLD ? [line(`The workers were read ${age(workers.at, now)} ago.`, "quiet")] : [];
}

/** A card opens its pull request, or else the issue that it came from. */
function cardRow({ id, title: name, status, text, since, link, issue }: Card, now: number): Row {
  const about = [id, age(since, now)].filter((one) => one !== null).join(" · ");
  const opens = webAddress(link) ?? webAddress(issue);
  return { box: true, lines: [[title(status, TONES[status]), part(about, "quiet")], [title(name)], [part(text, "quiet")]], ...(opens !== null && { link: opens }) };
}

/** The address, as a browser has it, when it is one on the web, or else null. A card's text can hold any other, such as one that runs a script. */
function webAddress(address: string | null): string | null {
  const url = address === null ? null : URL.parse(address);
  return url !== null && (url.protocol === "http:" || url.protocol === "https:") ? url.href : null;
}

/** A machine that runs tests. One that is busy has what it runs and how far that is, and one that can't run any has why. */
function testedRow({ name, state, text, more, since, tests }: Tested, now: number): Row {
  const [word, stands] = STATES[state];
  const count = countIn(tests);
  return { box: true, lines: [
    since === null ? [title(word, stands)] : [title(word, stands), part(age(since, now), "quiet")], // No one may know since when.
    [title(name)],
    ...(state === "busy" ? [[part(text, "quiet")] satisfies Line] : []),
    ...(state === "unreachable" && more !== null ? [[part(more, "stuck")] satisfies Line] : []),
    ...(count === null ? [] : [[part(count, "quiet")] satisfies Line]),
  ] };
}

/** Such as `212 of 580 tests ended, 1 failed`, or null when no count is known. */
function countIn(tests: Tested["tests"]): string | null {
  if (tests === null || (tests.ended === 0 && tests.all === null)) return null;
  const { ended, failed, all } = tests;
  const says = all === null ? `${ended} test${ended === 1 ? "" : "s"} ended so far` : `${ended} of ${all} test${all === 1 ? "" : "s"} ended`;
  return `${says}, ${failed === 0 ? "none" : failed} failed`;
}

/** How long ago, such as 30s, 4m, 2h or 3d. The computer's clock can have been set back since. */
function age(since: number, now: number): string {
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  return seconds < 86_400 ? `${Math.floor(seconds / 3600)}h` : `${Math.floor(seconds / 86_400)}d`;
}
