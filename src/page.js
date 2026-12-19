// What hive web's page does in the browser: it reads what it shows every few
// seconds, and draws that. shows.ts has the words and their order. Only what there
// is to say once hive web is gone, such as since when the figures are old, is here.
// Titles and reasons are others' words, so all that it shows goes in as text and
// never as HTML.

/** How long after a read the next one begins, in milliseconds. */
export const EVERY = 5000;
/** How long a read can take, in milliseconds, which is more than hive web takes for a reading that hangs. */
export const GIVE_UP = 15_000;

/** The ways to stand that page.html has a colour for. Another one, such as of a later hive, shows as plain text. */
const STANDS = ["on", "quiet", "needs", "stuck"];

/** An element of the page, as its tag, its class and what is in it: other elements, and text. */
function piece(tag, className, ...children) {
  return { tag, className, children };
}

/** A link to `href`, which opens in a tab of its own and tells the page there nothing of this one. */
function linkPiece(href, ...children) {
  return { ...piece("a", "row", ...children), attributes: { href, target: "_blank", rel: "noreferrer" } };
}

/** All of the page. `last` is the description that it last got, as `page`, and when, as `at`, or null when it has none yet, and `failed` whether it couldn't read since. */
export function shown(last, failed, now) {
  const cant = failed ? "hive web can't be reached." : "";
  if (last === null) return piece("div", "", piece("p", failed ? "note old" : "note", cant || "Reading…"));
  const isOld = failed || now - last.at > EVERY + GIVE_UP; // A phone that sleeps reads nothing, and no read has failed then.
  const note = isOld ? `${cant} These figures are from ${clock(last.at, now)}.`.trim() : last.page.note;
  return piece("div", isOld ? "faded" : "", piece("p", isOld ? "note old" : "note", note), ...last.page.sections.map(sectionPiece));
}

function sectionPiece({ heading, folder, cells = [], rows }) {
  const grid = cells.length === 0 ? [] : [piece("ul", "cells", ...cells.map(cellPiece))];
  return piece("section", "", piece("h2", "", heading), ...(folder === undefined ? [] : [piece("p", "quiet folder", folder)]), ...grid, ...rowPieces(rows));
}

/** A machine: its name and how busy its processors are, under that a chart of how busy they were, and then a meter for its memory, or the words in its place, and a note, if any. */
function cellPiece({ name, processors, bars = [], memory, note }) {
  return piece("li", "", piece("p", "head", partPiece("span", name), labelled(processors.label, partPiece("span", processors))),
    chartPiece(bars),
    memory.share === undefined ? partPiece("p", memory) : labelled(memory.label, piece("p", "meter", trackPiece(memory), partPiece("span", memory))),
    ...(note === undefined ? [] : [partPiece("p", note)]));
}

/** A bar for each reading, the newest at the right. Those that don't fit are cut off at the left. A screen reader skips it, since the figure above says how busy the processors are now. */
function chartPiece(bars) {
  const chart = piece("div", "chart", ...bars.map(({ share, stands }) => ({ ...piece("span", STANDS.includes(stands) ? `bar ${stands}` : "bar"), attributes: { style: `height: ${Number(share)}%` } })));
  return { ...chart, attributes: { "aria-hidden": "true" } };
}

/** The bar of a meter, full to `share` percent, in the colour of its figure. */
function trackPiece({ share, stands }) {
  const fill = piece("span", STANDS.includes(stands) ? `fill ${stands}` : "fill");
  return piece("span", "track", { ...fill, attributes: { style: `width: ${Number(share)}%` } });
}

/** The piece, which a screen reader reads as `label` in place of its own words. */
function labelled(label, one) {
  return { ...one, attributes: { role: "img", "aria-label": label } };
}

/** The rows, where those in a box that follow each other are one list. A row in a box that has a link is all a link. */
function rowPieces(rows) {
  const pieces = [];
  for (const { box, lines, link } of rows) {
    if (!box) pieces.push(...lines.map(linePiece));
    else {
      if (pieces.at(-1)?.tag !== "ul") pieces.push(piece("ul", ""));
      const parts = lines.map(linePiece);
      pieces.at(-1).children.push(typeof link === "string" ? piece("li", "linked", linkPiece(link, ...parts)) : piece("li", "", ...parts));
    }
  }
  return pieces;
}

function linePiece(parts) {
  return parts.length === 1 ? partPiece("p", parts[0]) : piece("p", "head", ...parts.map((part) => partPiece("span", part)));
}

function partPiece(tag, { text, title, stands }) {
  return piece(tag, [...(title ? ["title"] : []), ...(STANDS.includes(stands) ? [stands] : [])].join(" "), text);
}

/** A time such as 14:05:10, with the day in front when that isn't today, such as Dec 18 14:05:10. */
function clock(at, now) {
  const [then, today] = [at, now].map((time) => new Date(time));
  const time = then.toTimeString().slice(0, 8);
  return then.toDateString() === today.toDateString() ? time : `${then.toDateString().slice(4, 10)} ${time}`;
}

/** Makes the element that `piece` gave. A string becomes text, whatever it holds, and an attribute's value is only that attribute's. */
function made({ tag, className, children, attributes = {} }) {
  const element = document.createElement(tag);
  element.className = className;
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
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
      const answer = await fetch("/page.json", { signal: stop.signal });
      if (!answer.ok) throw new Error(`The answer is ${answer.status}`); // tailscale serve still answers once hive web has stopped.
      const page = await answer.json();
      [last, failed] = [{ page, at: Date.now() }, false];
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
