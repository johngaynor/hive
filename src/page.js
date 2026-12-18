// What hive web's page does in the browser: it reads how hive stands every few
// seconds, and shows that, with when it last could. Titles and reasons are
// others' words, so all that it shows goes in as text and never as HTML.

/** How long after a read the next one begins, in milliseconds. */
export const EVERY = 5000;
/** How long a read can take, in milliseconds, which is more than hive web takes for a reading that hangs. */
export const GIVE_UP = 15_000;

/** What each card's status has for a colour, by the name that page.html has for it. */
const TONES = { Stuck: "stuck", "No PR": "needs", "Approve?": "needs", Asking: "needs", "See PR": "needs", Working: "on", "On PR": "quiet", Finished: "quiet" };
/** How each state of a machine shows, as its word and its colour. */
const STATES = { busy: ["Busy", "on"], idle: ["Idle", "quiet"], unreachable: ["Unreachable", "stuck"] };

/** How each kind of reading shows. One that this page doesn't know, such as from a later hive, is left out. */
const KINDS = {
  dispatcher: ({ running }, now) => [service("", running, now)],
  machines: ({ here, workers }, now) => [
    piece("ul", "", ...[here, ...(workers?.machines ?? [])].map(loadPiece)),
    ...workersNote(workers, now),
  ],
  tests: ({ waiting, rows }, now) => [
    piece("p", "", howMany(waiting, "run", "wait")),
    piece("ul", "", ...rows.map((row) => machinePiece(row, now))),
  ],
  repo: ({ watch, working, cards }, now) => [
    service("Watch ", watch, now),
    piece("p", "", howMany(working, "card", "run")),
    cards.length === 0 ? piece("p", "quiet", "There are no cards.") : piece("ul", "", ...cards.map((card) => cardPiece(card, now))),
  ],
};

/** The heading of each kind that has no name of its own. */
const HEADINGS = { dispatcher: "Dispatcher", machines: "Machines", tests: "Tests" };

/** From how old the workers' readings are said to be so, in milliseconds. A slow worker holds up those of the others too. */
const OLD = 15_000;

/** How many things do something, such as `No card runs`, `1 card runs` or `2 cards run`. */
function howMany(count, thing, does) {
  return `${count === 0 ? "No" : count} ${thing}${count > 1 ? "s" : ""} ${does}${count > 1 ? "" : "s"}`;
}

/** An element of the page, as its tag, its class and what is in it: other elements, and text. */
function piece(tag, className, ...children) {
  return { tag, className, children };
}

/** All of the page. `last` is the readings that it last got and when, or null when it has none yet, and `failed` whether it couldn't read since. */
export function shown(last, failed, now) {
  const cant = failed ? "hive web can't be reached." : "";
  if (last === null) return piece("div", "", piece("p", failed ? "note old" : "note", cant || "Reading…"));
  const isOld = failed || now - last.at > EVERY + GIVE_UP; // A phone that sleeps reads nothing, and no read has failed then.
  const note = isOld ? `${cant} These figures are from ${clock(last.at, now)}.`.trim() : `Last read at ${clock(last.at, now)}`;
  return piece("div", isOld ? "faded" : "", piece("p", isOld ? "note old" : "note", note), ...last.readings.flatMap((reading) => readingPiece(reading, now)));
}

function readingPiece(reading, now) {
  if (!Object.hasOwn(KINDS, reading.kind)) return [];
  const { name = HEADINGS[reading.kind], folder, problem } = reading;
  return [piece("section", "",
    piece("h2", "", name),
    ...(folder === undefined ? [] : [piece("p", "quiet folder", folder)]), // Two repos can have the same name.
    ...(problem === undefined ? KINDS[reading.kind](reading, now) : [piece("p", "stuck", `Can't be read: ${problem}`)]))];
}

/** Whether a watch or a dispatcher runs, and for how long. */
function service(name, since, now) {
  if (since === null) return piece("p", "stuck", name === "" ? "Off" : `${name}off`);
  return piece("p", "on", `${name === "" ? "On" : `${name}on`} for ${age(since, now)}`);
}

/** A machine, with the share of its processors and of its memory in use. */
function loadPiece({ name, reading, problem }) {
  return piece("li", "", piece("p", "title", name), problem !== undefined ? piece("p", "stuck", `Can't be read: ${problem}`) : reading === null ? piece("p", "stuck", "Unreachable") : busyPiece(reading));
}

/** The colours are the panel's, as cells.js has them: a Mac says by its pressure how high its memory is, and another machine has only how much is in use. */
function busyPiece({ cpu, memory, pressure }) {
  const short = pressure === "warning" || pressure === "critical" ? `, pressure ${pressure}` : "";
  const memoryTone = pressure === null ? tone(memory) : { warning: "needs", critical: "stuck" }[pressure] ?? "";
  return piece("p", "head", piece("span", tone(cpu), `Processors ${Math.round(cpu)}%`), piece("span", memoryTone, `Memory ${Math.round(memory)}%${short}`));
}

/** The colour of a share in use, in percent. */
function tone(percent) {
  return percent >= 90 ? "stuck" : percent >= 75 ? "needs" : "";
}

/** What there is to say of the workers as a whole, which is nothing when they were read just now. */
function workersNote(workers, now) {
  if (workers === null) return [piece("p", "note", "The workers are still being read.")];
  if (workers.problem !== undefined) return [piece("p", "stuck", `The workers can't be read: ${workers.problem}`)];
  return workers.machines.length > 0 && now - workers.at > OLD ? [piece("p", "note", `The workers were read ${age(workers.at, now)} ago.`)] : [];
}

function cardPiece({ id, title, status, text, since }, now) {
  return piece("li", "",
    piece("p", "head", piece("strong", TONES[status] ?? "quiet", status), piece("span", "quiet", [id, age(since, now)].filter((part) => part !== null).join(" · "))),
    piece("p", "title", title),
    piece("p", "quiet", text));
}

/** A machine that runs tests. One that is busy has what it runs and how far that is, and one that can't run any has why. */
function machinePiece({ name, state, text, more, since, tests }, now) {
  const [word, tone] = STATES[state];
  const count = countIn(tests);
  return piece("li", "",
    piece("p", "head", piece("strong", tone, word), ...(since === null ? [] : [piece("span", "quiet", age(since, now))])), // No one may know since when.
    piece("p", "title", name),
    ...(state === "busy" ? [piece("p", "quiet", text)] : []),
    ...(state === "unreachable" ? [piece("p", "stuck", more)] : []),
    ...(count === null ? [] : [piece("p", "quiet", count)]));
}

/** Such as `212 of 580 tests ended, 1 failed`, or null when no count is known. */
function countIn(tests) {
  if (tests === null || (tests.ended === 0 && tests.all === null)) return null;
  const { ended, failed, all } = tests;
  const says = all === null ? `${ended} test${ended === 1 ? "" : "s"} ended so far` : `${ended} of ${all} test${all === 1 ? "" : "s"} ended`;
  return `${says}, ${failed === 0 ? "none" : failed} failed`;
}

/** How long ago, such as 30s, 4m, 2h or 3d. The phone's clock can be behind the computer's. */
function age(since, now) {
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  return seconds < 86_400 ? `${Math.floor(seconds / 3600)}h` : `${Math.floor(seconds / 86_400)}d`;
}

/** A time such as 14:05:10, with the day in front when that isn't today, such as Dec 18 14:05:10. */
function clock(at, now) {
  const [then, today] = [at, now].map((time) => new Date(time));
  const time = then.toTimeString().slice(0, 8);
  return then.toDateString() === today.toDateString() ? time : `${then.toDateString().slice(4, 10)} ${time}`;
}

/** Makes the element that `piece` gave. A string becomes text, whatever it holds. */
function made({ tag, className, children }) {
  const element = document.createElement(tag);
  element.className = className;
  element.append(...children.map((child) => (typeof child === "string" ? child : made(child))));
  return element;
}

/** Reads and shows how hive stands, for as long as the page is open. */
export function start() {
  const root = document.getElementById("page");
  let [last, failed, reading, next] = [null, false, false, undefined];
  const show = () => root.replaceChildren(made(shown(last, failed, Date.now())));
  const read = async () => {
    if (reading) return;
    reading = true;
    clearTimeout(next);
    const stop = new AbortController();
    const limit = setTimeout(() => stop.abort(), GIVE_UP);
    try {
      const answer = await fetch("/state", { signal: stop.signal });
      if (!answer.ok) throw new Error(`The answer is ${answer.status}`); // tailscale serve still answers once hive web has stopped.
      const { readings } = await answer.json();
      [last, failed] = [{ readings, at: Date.now() }, false];
    } catch {
      failed = true;
    }
    clearTimeout(limit);
    reading = false;
    next = setTimeout(read, EVERY);
    show();
  };
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    show(); // As old, when they are.
    read();
  });
  show();
  read();
}

if (globalThis.document !== undefined) start(); // The tests import this with none.
