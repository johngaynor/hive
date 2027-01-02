// The tile Needs you of the layout hive-v3, over Chat: how many cards are under
// way, how many of them need you and why, how many machines are rented, and under that
// the comb of comb.js, with a cell for each card under way, filled as high as its step, and
// one for each that merged in the last 24 hours, over a strip of the merges of those hours.
// Under that is a row for each card that needs you, with its steps and how long it
// has stood so, and the notes, such as why the cards can't be read. The tile is higher by
// as much as these need, up to the height of 4 rows. A click on the row of a card that asks
// something opens the dialog that ask-dialog.js draws, where you answer it, and one on
// that of a stuck card the one that stuck-dialog.js draws, where you get it going again.
// One on a See PR or No PR row opens the dialog that stands-dialog.js draws, on how the
// card stands.
//
// Each row also has a chat icon. A click on it starts a chat in the Herdr space you
// are in, through space-chat.js, whose first message says which card it is and how it
// stands, so that it can look into why. When the chat can't start, a line over the
// rows says why, until one does.
//
// The comb has as many lights across as the tile's width has room for, and scrolls, by
// comb-scroll.js, once it has more rows than its window holds. The cell of a card
// that needs you blinks, with a ring, that of a card whose tests run or wait shimmers, and
// the line of the strip's last hour always blinks. The rented machines are at the comb's
// sides. Each drawing has Herdr draw its whole window, so a timer asks for one only in a
// frame in which a light of the picture changes, and only while the window can be seen.
// With Reduce motion on in macOS, which motion.js reads, the comb stands still, and changes
// only as a card or a machine does or a merge ages. How long a card has stood so is likewise
// drawn again only once that says something else.
//
// main.js reads the cards, and the tile Test runs reads the machines and the runs, which
// tests.js shares. What merged this reads itself, as merge-reads.js says: as it is made,
// every 5 seconds, and at once for other repos and when a card is gone, whose cell then
// waits for that. This draws them, and says why there are no cards in the words of
// card-list.js.
// With ALL chosen in the space selector, the cards are those of every space, as
// all-spaces.js has them, and each row has the name of its space.
// A card whose answer or resume is on its way counts as Working, as it does in the
// list there.
//
// This also sends the answers and resumes that the dialogs took, as sending.js says,
// since a dialog can be closed by then. Why one wasn't sent is over the rows, until
// you clear it or try again, but only while the cards of the place that it was sent
// from show, and not in another space that you go to. When it was sent and hive hadn't
// taken it by the last look, it also goes once hive has. A tile made anew, as when
// Herdr restarts, looks at what became of the answers and resumes still under way
// then.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, run, settings, window } from "herdr";
import { listed } from "./all-spaces.js";
import { AGE_MS, COLORS, stepBars, stepsTip } from "./card-look.js";
import { noCardsNote, unreadRepos } from "./card-list.js";
import { NEEDS, shownAs } from "./answers.js";
import { openAsk } from "./ask-dialog.js";
import { paintComb, paintWords } from "./comb-picture.js";
import { scrolled } from "./comb-scroll.js";
import { Comb, FRAME_MS, Frames, PITCH, TILE_HIGH, WINDOW, rentedCount } from "./comb.js";
import { MONO } from "./issues.js";
import { MERGES_MS, MergeReads } from "./merge-reads.js";
import { MotionReads } from "./motion.js";
import { sent, tellToSend, tellUnsent, toSend, unsent } from "./seen.js";
import { Sending, dropTaken, letGo, placeOf, sharedFailures, unsentLine } from "./sending.js";
import { ChatStarter, chatIcon } from "./space-chat.js";
import { openStands } from "./stands-dialog.js";
import { openStuck } from "./stuck-dialog.js";
import { repoTag } from "./switch.js";
import { machines, testing } from "./tests.js";
import { frame } from "./tile.js";
import { NO_REPO } from "./watching.js";

/** The counts of the head row: the word of each, the statuses that it counts, and its colour when it isn't 0. */
const COUNTS = [["asking", ["Asking", "Approve?"], "blocked"], ["stuck", ["Stuck"], "ansi1"], ["to merge", ["See PR"], "foreground"], ["no PR", ["No PR"], "foreground"]];
/** How wide the column of the statuses is, which "Approve?" fits in. */
const STATUS = 54;
/** How wide the column of the names gets at most for a card with no issue, whose name can be long. An issue's name always shows whole. */
const NAME = 110;
/** What stands for a figure that isn't known. */
export const UNKNOWN = "–";
/** Out of how many machines the head row says how many are rented, as the tile's design has it. */
const MOST_MACHINES = 32;
/** How often it looks for an answer or a resume to send, and for one that hive has taken after all. */
const SEND_MS = 300;
/** How high a row is, and how many rows the tile has room for, beyond which they scroll. */
const ROW = 26;
const MOST_ROWS = 4;
/** How far apart the head row, the comb and the rows are. */
const GAP = 8;
/** How high the head row can get, as it wraps, before it takes room that the comb's window needs: what the tile has beside that, its padding and its border, and the gap between the two. */
const HEAD_HIGH = TILE_HIGH - 22 - GAP - WINDOW * PITCH;

export class NeedsSection {
  comb = new Comb();
  frames = new Frames();
  motion = new MotionReads();
  merges = new MergeReads();
  /** What the last drawing had: the lights of the comb, as it composes them, and how long each card with a row had stood so, as timesOf has it. */
  painted = null;
  times = "";
  high = null; // The height that the layout was last asked for.
  more = 0; // How much of that is for a head row that wraps, beyond HEAD_HIGH.
  chats = new ChatStarter(); // Starts the chat of a click on the chat icon of a row.

  constructor(cx) {
    if (checking()) return;
    this.focus = cx.focus_handle(); // What gives the comb the keys. It can't be made while drawing.
    this.sending = new Sending(cx, sharedFailures);
    forget();
    this.sending.lookAgain();
    this.motion.read(cx);
    this.merges.goTo(listed());
    this.merges.read(cx);
    cx.timer.every(MERGES_MS, (cx) => this.merges.read(cx));
    cx.timer.every(AGE_MS, (cx) => {
      this.motion.read(cx); // The timer of the frames has the comb drawn again when that changes it.
      if (window()?.visible !== false && timesOf(needsOf(listed(), sent())) !== this.times) cx.notify();
    });
    cx.timer.every(SEND_MS, (cx) => {
      dropTaken();
      const answers = toSend();
      if (answers.length === 0) return;
      tellToSend([]);
      for (const answer of answers) this.sending.go(answer, cx);
    });
    cx.timer.every(FRAME_MS, (cx) => {
      this.frames.tick();
      if (this.painted === null || window()?.visible === false) return; // It is yet to be drawn, or can't be seen.
      if (this.merges.isDue) this.merges.read(cx);
      if (this.comb.compose(this.frame).some((color, i) => color !== this.painted[i])) cx.notify();
    });
  }

  /** The frame that the comb is in, or null while it stands still. */
  get frame() {
    return this.motion.still ? null : this.frames.now;
  }

  draw(t, _narrow, width) {
    const at = listed();
    const list = listOf(at);
    const chat = this.chats.here();
    this.fit(width, heightOf(list, chat) + this.more);
    const now = Date.now();
    this.merges.goTo(at);
    const read = { at, list, merges: this.merges, machines: machines(), testing: testing(), chat };
    const { lights, el } = drawn(t, this.comb, read, width, this.frames.now, { frame: this.frame, now, focus: this.focus }, ({ height }, cx) => this.headSized(height / settings().zoom, cx));
    this.merges.awaited = this.comb.awaits;
    this.painted = lights;
    this.times = timesOf(list.needs);
    return el;
  }

  /** Has the tile drawn again, and so its height asked for, when a head row this high takes another part of the room of the comb's window. */
  headSized(high, cx) {
    const more = Math.max(0, Math.ceil(high - HEAD_HIGH));
    if (more === this.more) return;
    this.more = more;
    cx.notify();
  }

  /** Asks Herdr for the tile's height when it changes, and at first, since Herdr may have kept another, such as that of an older panel. */
  fit(width, high) {
    if (high === this.high || !Number.isFinite(width)) return; // Without a width, Herdr has yet to lay the tile out.
    this.high = high;
    if (!checking()) run("layout.resize", { id: "v3-needs", px: high });
  }
}

/**
 * The tile as `el`, once its `comb` has looked at what was read, and the `lights` that the comb composes for it. NeedsSection
 * and bigSamples both draw with this, so that Herdr's check does all the work that a drawing of the panel does. Of what was
 * read, `at` is the cards, `list` what listOf makes of these, `merges` as the comb's `look` takes them, `machines` and
 * `testing` as its `atTests` does, and `chat` as `tile` does. `lookedIn` is the number of the frame now, and `picture` what
 * combBox takes, whose frame is null for a comb that stands still.
 */
function drawn(t, comb, { at, list, merges, machines, testing, chat }, width, lookedIn, picture, headSized) {
  comb.look(at, list.needs.cards, width, lookedIn, merges, picture.now);
  comb.atTests(machines, testing);
  const lights = comb.compose(picture.frame, picture.now);
  return { lights, el: tile(t, list, comb, rentedCount(machines), chat, width, picture, headSized) };
}

/** How long each card that has a row has stood so, as the rows say it. */
const timesOf = ({ rows }) => rows.map(({ since }) => stoodFor(since)).join(" ");

/** Drops what an earlier tile left, which Herdr may have kept over a restart: an answer or a resume that it never started to send, which would come late now, and why others weren't sent. */
function forget() {
  const left = toSend();
  if (left.length > 0) {
    tellToSend([]);
    letGo(...left.map(({ card, of = "asks" }) => card[of].key)); // One of the panel before dialogs could resume a card has no `of`, and is an answer.
  }
  if (Object.keys(unsent()).length > 0) tellUnsent({});
}

/** How long a card has stood as it does, `since` then, in one unit: 8m under an hour, 3h under a day, and else 2d. */
export function stoodFor(since, now = Date.now()) {
  const minutes = Math.max(0, Math.floor((now - since) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

/** The first message of the chat that looks into a card, on one line: which card it is, how it stands and for how long, as its row says that, and its worktree. It names no step for a card that has none or is past them all, and the repo only in a space with several or with ALL chosen, since only those cards have one. */
export function lookIntoCard({ id, name, title, folder, repo, status, since, steps, at }) {
  const step = steps[at] === undefined ? "" : ` at the step ${steps[at]}`;
  return `Look into the card ${id ?? name}: ${title}, which is ${status}${step} for ${stoodFor(since)}, in ${folder}${repo ? `, of the repo ${repo}` : ""}.`;
}

/** What `herdr-app check` draws, so that a mistake in the tile fails it: the two of this `kind`. Each has a comb, and five of them were too much for one check. */
export function samples(t, kind) {
  const steps = ["plan", "build", "review", "pr"];
  const cards = [
    { id: "LAB-123", title: "Export orders as CSV", name: "export-orders", status: "Asking", at: 0, asks: { key: "q1" } },
    { id: "LAB-124", title: "Import orders from a CSV", name: "import-orders", status: "Approve?", at: 0 },
    { id: "LAB-131", title: "Sort the orders by date", name: "sort-the-orders", status: "Stuck", at: 1 },
    { id: null, title: "cut-off", name: "a-card-whose-start-was-cut-off", status: "Stuck", steps: [], at: 0 },
    { id: "LAB-126", title: "Show an order's total", name: "show-a-total", status: "See PR", at: 4 },
    { id: "LAB-125", title: "Page through the orders", name: "page-through", status: "No PR", at: 4 },
    { id: "LAB-132", title: "Count the orders", name: "count-the-orders", status: "Working", at: 0 },
  ].map((card) => ({ steps, folder: `/code/api-worktrees/${card.name}`, since: 0, ...card }));
  const repos = [{ name: "api", folder: "/code/api" }, { name: "docs", folder: "/code/docs" }];
  const failures = { q1: { title: "Export orders as CSV", place: "/code/api", text: "Name the columns", why: "hive hasn't taken the answer. Its tab, hive: export-orders, says why." } };
  const working = cards.filter(({ status }) => status === "Working");
  const chat = { folder: "/code/api", away: false, problem: null, change: () => {} };
  return [
    { kind: "rows", at: { repo: "/code/api", cards } },
    { kind: "rows", at: { repo: "/code/api", cards }, failures },
    { kind: "notes", at: { repo: "/code/api", cards, problem: "node ended with 1" } },
    { kind: "none", at: { repo: "/code/api", cards: [] } },
    { kind: "none", at: { repo: "/code/api", cards: working } },
    { kind: "notes", at: { repo: "/code/api", cards: [] }, failures },
    { kind: "unread", at: { repo: null, cards: [], noRepo: NO_REPO } },
    { kind: "unread", at: { repo: null, repos, cards: [], noRepo: NO_REPO, unread: [{ name: "docs", why: "fatal: detected dubious ownership in repository at '/code/docs'" }] } },
    { kind: "chat", at: { repo: "/code/api", cards }, chats: { ...chat, folder: null } },
    { kind: "chat", at: { repo: "/code/api", cards }, chats: { ...chat, problem: "Couldn't start a chat: no room" } },
    { kind: "narrow", at: { repo: "/code/api", cards }, width: 300 },
    { kind: "narrow", at: { repo: "/code/api", cards: working }, width: 300 },
  ].map((sample, i) => ({ ...sample, i })).filter((sample) => sample.kind === kind).map(({ at, failures = {}, width = 760, chats = chat, i }) => {
    // The first has rented machines, the second none, and of the others that isn't known.
    const machines = i > 1 ? [] : [{ name: "this Mac", state: "idle", isRented: false }, ...(i === 0 ? ["busy", "idle", "busy"] : []).map((state, i) => ({ name: `rent-${i + 1}`, state, isRented: true }))];
    return sampleOf(t, `needs-sample-${i}`, at, listOf(at, failures), rentedCount(machines), chats, width);
  });
}

/** One of them, as high as the tile is asked to be. */
function sampleOf(t, id, at, list, rented, chat, width) {
  const comb = new Comb();
  comb.look(at, list.needs.cards, width);
  return div().id(id).w(width).h(heightOf(list, chat)).flex_none().child(tile(t, list, comb, rented, chat, width, { frame: 0 }));
}

/** The same with ALL chosen: rows with the names of their spaces, one of them too long for its tag, over which are a repo that can't be read and a space on another computer, also in a narrow tile. */
export function allSamples(t) {
  const cards = ["acme", "a-space-with-a-name-that-is-too-long-for-its-tag"].map((spaceName, i) => ({
    id: `LAB-${123 + i}`, title: "Export orders as CSV", name: `export-${i}`, folder: `/code/export-${i}`, status: ["Asking", "Stuck"][i], steps: ["plan", "build", "review", "pr"], at: i, since: 0, repo: "api", spaceName, asks: null, resume: null,
  }));
  const at = { all: true, read: true, cards, unread: [{ name: "docs in acme", why: "fatal: not a git repository" }], elsewhere: "studio is on another computer, so its cards aren't here." };
  const list = listOf(at, {});
  const chat = { folder: "/code/api", away: false, problem: null, change: () => {} };
  return [760, 300].map((width, i) => sampleOf(t, `needs-all-sample-${i}`, at, list, 0, chat, width));
}

/**
 * The tile with as much in it as on a real board, drawn as the panel draws it, in a window `width` wide: this many `cards`, of
 * which `needy` need you, each status in turn, and this many `merges`, spread over the last 24 hours. The tests of every second
 * card run, and 8 machines are rented. It is in the frame in which the ring of a card that needs you is the biggest, and
 * `scrolled` halfway or not at all. `focus` is a handle that was made before drawing.
 */
export function bigSamples(t, { width, cards: count, needy, merges: merged, scrolled = false }, focus) {
  const steps = ["plan", "build", "review", "qa", "pr"];
  const apart = count / needy;
  const now = Date.now();
  // The cards started before all that merged, so that they have the first cells.
  const cards = Array.from({ length: count }, (_, i) => ({ id: `LAB-${i}`, title: "Export orders as CSV", name: `export-${i}`, folder: `/code/${i}`, status: i % apart === 0 ? NEEDS[(i / apart) % NEEDS.length] : "Working", steps, at: i % (steps.length + 1), started: i, since: 0 }));
  const at = { repo: "/code/api", cards };
  const list = listOf(at, {});
  const read = {
    at,
    list,
    merges: { list: Array.from({ length: merged }, (_, i) => ({ repo: "/code/api", worktree: `/gone/${i}`, time: new Date(now - ((i + 0.5) * 24 * 3_600_000) / merged).toISOString() })), begun: 1, ended: 1 },
    machines: Array.from({ length: 8 }, (_, i) => ({ name: `rent-${i + 1}`, state: ["busy", "idle", "unreachable"][i % 3], isRented: true })),
    testing: cards.filter((_, i) => i % 2 === 0).map(({ folder }) => folder),
    chat: { folder: "/code/api", away: false, problem: null, change: () => {} },
  };
  const comb = new Comb();
  comb.look(at, list.needs.cards, width, 0, read.merges, now); // The cards need you since this frame.
  if (scrolled) comb.scrollBy(Math.floor(comb.most / 2));
  const { el } = drawn(t, comb, read, width, 5, { frame: 5, now, focus });
  return [div().id(`needs-big-sample-${width}-${count}`).w(width).h(heightOf(list, read.chat)).flex_none().child(el)];
}

/** A count of cards as it shows. When not all of the cards could be read, `known` is false. A 0 could then hide a card, so a dash stands for it. */
export const figureOf = (count, known) => (count > 0 || known ? String(count) : UNKNOWN);

/**
 * The cards that need you, for this tile and the head row of hive-v3, so that the two can't differ. `at` is what the
 * panel lists, as `listed` of all-spaces.js gives it, and `answers` what was answered, as its `sent` gives it. It gives the `cards` as they
 * show, the `rows`, which are those that need you, in their order, whether all of the cards could be read, as `known`, and
 * how many need you, as its `figure` and the name of that one's `color`.
 */
export function needsOf(at, answers) {
  const answered = new Map(Object.entries(answers));
  const cards = (at.cards ?? []).map((card) => shownAs(card, answered));
  const rows = NEEDS.flatMap((status) => cards.filter((card) => card.status === status).sort((a, b) => a.since - b.since));
  const known = noCardsNote(at) === null && unreadRepos(at).length === 0;
  return { cards, rows, known, figure: figureOf(rows.length, known), color: rows.length > 0 ? "blocked" : "muted" };
}

/**
 * What the tile has to list under the comb, whether any of that isn't a card's row, as `hasNotes`, and whether there is anything at all, as `shows`.
 * `at` is what the panel lists, as `listed` of all-spaces.js gives it, and `failures` the answers that hive didn't get, as
 * `unsent` in seen.js has them. It gives what needsOf does, as `needs`, the note on why there are no cards, or null,
 * whether that is a `problem`, a line for each repo that is `unread`, the line on the spaces that are `elsewhere`, or null,
 * and the failures that are `lost`, each with its key. Those that were sent from another place aren't among them, but with ALL
 * chosen they all are, also those from a space that couldn't be read.
 */
function listOf(at, failures = unsent()) {
  const needs = needsOf(at, sent());
  const lost = Object.entries(failures).filter(([, { place }]) => at.all || place === placeOf(at));
  const elsewhere = at.elsewhere ?? null;
  const hasNotes = !needs.known || lost.length > 0 || elsewhere !== null;
  return { needs, note: noCardsNote(at), problem: Boolean(at.problem), unread: unreadRepos(at), elsewhere, lost, hasNotes, shows: hasNotes || needs.rows.length > 0 };
}

/** Whether the tile says why the last chat couldn't start, which it does only with a row, whose chat icon can start the next one. */
const saysChat = ({ needs: { rows } }, chat) => chat.problem !== null && rows.length > 0;

/** How high the box of what the tile lists is: as its rows, or as the most that it has room for when it also has a note, whose height isn't known. */
const rowsHigh = (list, chat) => ROW * (list.hasNotes || saysChat(list, chat) ? MOST_ROWS : Math.min(list.needs.rows.length, MOST_ROWS));

/** How high the tile is to be for this `list` and `chat`, as `tile` takes them. */
const heightOf = (list, chat) => TILE_HIGH + (list.shows ? GAP + rowsHigh(list, chat) : 0);

/** `list` is what listOf gives, `comb` the Comb of its cards, `rented` how many machines are rented, as rentedCount gives it, `chat` what ChatStarter's `here` gives, `width` how wide the tile is, and `picture` what combBox takes. `headSized` is called with the head row's size when that changes. */
function tile(t, list, comb, rented, chat, width, picture, headSized = () => {}) {
  return frame(t).gap(GAP)
    .child(head(t, list.needs, rented).on_size_change(headSized))
    .child(combBox(t, comb, width, picture))
    .when(list.shows, (el) => el.child(rowsBox(t, list, chat)));
}

/** What the tile lists: its notes, and a row for each card that needs you. The notes scroll with the rows, since why a space can't be used can be longer than the box. */
function rowsBox(t, list, chat) {
  const { needs: { rows }, note, problem, unread, elsewhere, lost } = list;
  const names = nameWidth(rows);
  return v_flex().id("needs-rows").flex_none().h(rowsHigh(list, chat)).pr(8).overflow_y_scrollbar()
    .when(note !== null, (el) => el.child(line(problem ? t.ansi1 : t.muted, note)))
    .children(unread.map((why) => line(t.ansi1, why)))
    .when(elsewhere !== null, (el) => el.child(line(t.muted, elsewhere)))
    .children(lost.map(([key, failure]) => notSent(t, key, failure)))
    .when(saysChat(list, chat),(el) => el.child(line(t.ansi1, chat.problem)))
    .children(rows.map((card) => row(t, card, names, chat)));
}

/** The picture of the `comb`, with what scrolls it, and the words under its strip, at the top of the room that the head row and the rows leave of a tile that is `width` wide, and cut off at the bottom where that is lower, as with a head row that wraps, which leaves the comb's window whole. The picture is that of `frame`, or null for one that stands still, at the time `now`, and `focus` is what gives the comb the keys, which only one that scrolls needs. The room is empty before Herdr has said how wide the tile is. */
function combBox(t, comb, width, { frame, now, focus }) {
  const room = v_flex().id("needs-hive").flex_1().min_h(0).w_full().overflow_hidden();
  return Number.isFinite(width) ? scrolled(t, room.child(paintComb(comb, width, frame, now)).child(paintWords(t, width)), comb, width, focus) : room;
}

/** A line in place of the rows, or above them. */
function line(color, text) {
  return div().flex_none().py(4).text_color(color).child(text);
}

/** An answer that hive didn't get, and what it said, so that you can use it again, or a resume, which has no text. */
function notSent(t, key, failure) {
  return h_flex().id(`needs-unsent-${key}`).flex_none().w_full().py(4).gap(8).items_start()
    .child(v_flex().flex_1().min_w(0)
      .child(div().text_color(t.ansi1).child(unsentLine(failure)))
      .when(failure.text !== null, (el) => el.child(div().text_color(t.muted).child(`You answered: ${failure.text}`))))
    .child(div().id(`needs-unsent-clear-${key}`).flex_none().px(5).text_color(t.muted).cursor_pointer().hover((s) => s.text_color(t.foreground))
      .tooltip("Clear this").on_click((_event, cx) => {
        sharedFailures.delete(key);
        cx.notify();
      }).child("×"));
}

/**
 * The title, how many of the `cards` are under way and how many need you, which have the `rows`, and how many of those for each reason,
 * from what needsOf gives, and at the right end how many machines are `rented`, or null when that isn't known.
 * It wraps where the tile is narrow, so that no count is cut off.
 */
function head(t, { cards, rows, known, figure: need, color: needColor }, rented) {
  const under = cards.filter(({ status }) => status !== "Finished").length;
  const said = (count) => figureOf(count, known);
  const all = `${under} ${under === 1 ? "card" : "cards"} under way, ${rows.length} of them need you`;
  const tip = known ? all : cards.length > 0 ? `Of the cards that were read: ${all}` : "Not known, since no cards were read";
  const figure = (color, text) => div().flex_none().font_family(MONO).font_semibold().text_size(18).line_height(1).text_color(color).child(text);
  return h_flex().id("needs-head").flex_none().w_full().flex_wrap().gap_x(12).gap_y(2).items_center()
    .child(div().flex_none().text_size(13).font_semibold().text_color(t.foreground).child("Needs you"))
    .child(h_flex().id("needs-figures").flex_none().gap(4).items_baseline().tooltip(tip)
      .child(figure(t.dim, said(under)))
      .child(figure(t.dim, "/"))
      .child(figure(t[needColor], need))
      .child(div().text_size(11).text_color(t.muted).child("need you")))
    .children(COUNTS.map(([word, statuses, color]) => {
      const count = rows.filter(({ status }) => statuses.includes(status)).length;
      return h_flex().id(`needs-count-${word}`).flex_none().gap(4).items_baseline().text_size(11)
        .child(div().font_semibold().text_color(count > 0 ? t[color] : t.muted).child(said(count)))
        .child(div().text_color(t.muted).child(word));
    }))
    .child(div().flex_1())
    .child(div().id("needs-rented").flex_none().text_size(11).text_color(t.muted).child(`${rented ?? UNKNOWN} of ${MOST_MACHINES} machines rented`));
}

/** How wide the column of names is, the same for each of `rows`, so that the titles line up. */
function nameWidth(rows) {
  return Math.max(0, ...rows.map(({ id, name }) => (id === null ? Math.min(textWidth(name), NAME) : textWidth(id))));
}

/**
 * How wide `text` gets at most in the 12 pixels of a row's text. The names are in Inter, as in the design, whose letters
 * differ in width, and the kit doesn't measure them. So each counts as the widest of its kind, as a share of the
 * text's size: M and W, the other capitals, and the rest. The 2 pixels are slack for rounding.
 */
function textWidth(text) {
  const shares = [...text].map((letter) => (/[MWmw]/.test(letter) ? 1 : /[A-Z]/.test(letter) ? 0.78 : 0.67));
  return Math.ceil(12 * shares.reduce((sum, share) => sum + share, 0)) + 2;
}

function row(t, card, width, chat) {
  const { id, name, title, folder, status, since, steps, at, asks, spaceName } = card;
  const color = t[COLORS[status]];
  const open = asks ? openAsk : status === "Stuck" ? openStuck : ["See PR", "No PR"].includes(status) ? openStands : null;
  return h_flex().id(`needs-card-${folder}`).flex_none().w_full().h(ROW).gap(8).items_center().border_t(1).border_color(t.border)
    .when(open !== null, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click(() => open(card)))
    .child(div().id(`needs-light-${folder}`).flex_none().size(7).rounded_full().bg(color))
    .child(div().flex_none().w(STATUS).truncate().text_size(11).font_semibold().text_color(color).child(status))
    .child(div().id(`needs-name-${folder}`).flex_none().w(width).truncate().text_color(t.dim).tooltip(id ?? name).child(id ?? name))
    .when(Boolean(spaceName), (el) => el.child(repoTag(t, `needs-space-${folder}`, spaceName)))
    .child(div().id(`needs-title-${folder}`).flex_1().min_w(0).truncate().font_semibold().text_color(t.foreground).tooltip(title).child(title))
    .when(steps.length > 0, (el) => el.child(h_flex().id(`needs-steps-${folder}`).flex_none().gap(3).items_center().tooltip(stepsTip(steps, at))
      .children(stepBars(t, steps, at, color))))
    .child(chatIcon(t, `needs-chat-${folder}`, t.muted, chat, lookIntoCard(card), "Look into this card in a chat"))
    .child(h_flex().flex_none().w(28).justify_end().font_family(MONO).text_size(11).text_color(t.muted).child(stoodFor(since)));
}
