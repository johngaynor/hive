// The tile Needs you of the layout hive-v3, over Chat: how many cards are under
// way, how many of them need you and why, how many machines are rented, and under that
// a row for each card that needs you, with its steps and how long it has stood so. With
// nothing to list, it has the hive scene of hive-scene.js in place of the rows, with a
// cell for each card under way and a comb on a cloud for each rented machine. A click
// on the row of a card that asks something opens the dialog that ask-dialog.js draws,
// where you answer it, and one on that of a stuck card the one that stuck-dialog.js
// draws, where you get it going again. One on a See PR or No PR row opens the dialog
// that stands-dialog.js draws, on how the card stands.
//
// Each row also has a chat icon. A click on it starts a chat in the Herdr space you
// are in, through space-chat.js, whose first message says which card it is and how it
// stands, so that it can look into why. When the chat can't start, a line over the
// rows says why, until one does.
//
// The scene is drawn as big as the tile's width lets it, and the tile asks Herdr to be
// as high as that needs while the scene shows. The scene moves, as moving.js says. So
// the tile is then drawn again many times a second, which has Herdr draw its whole
// window again, but only while the tile can be seen.
//
// main.js reads the cards, and the tile Test runs reads the machines, which tests.js
// shares. This draws them, and says why there are no cards in the words of card-list.js.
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
import { checking, run, window } from "herdr";
import { listed, seenEach } from "./all-spaces.js";
import { AGE_MS, COLORS, stepBars, stepsTip } from "./card-look.js";
import { noCardsNote, unreadRepos } from "./card-list.js";
import { NEEDS, shownAs } from "./answers.js";
import { openAsk } from "./ask-dialog.js";
import { LAYOUTS, TILE, cloudsOf, combsOf, rentedCount, sceneOf } from "./combs.js";
import { DARK } from "./hive-art.js";
import { SAMPLED, SCENE_MS, paintScene } from "./hive-scene.js";
import { MONO } from "./issues.js";
import { CLOUDS, Scene, risen } from "./moving.js";
import { sent, tellToSend, tellUnsent, toSend, unsent } from "./seen.js";
import { Sending, dropTaken, letGo, placeOf, sharedFailures, unsentLine } from "./sending.js";
import { ChatStarter, chatIcon } from "./space-chat.js";
import { openStands } from "./stands-dialog.js";
import { openStuck } from "./stuck-dialog.js";
import { repoTag } from "./switch.js";
import { machines } from "./tests.js";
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
/** Out of how many machines the head row says how many are rented, as the scene's design has it. */
const MOST_MACHINES = 32;
/** How often it looks for an answer or a resume to send, and for one that hive has taken after all. */
const SEND_MS = 300;
/** The layout of the scene, by its name in LAYOUTS. */
const LAYOUT = "panel";

export class NeedsSection {
  scene = new Scene();
  height = null; // What the layout was last asked for, so that the first draw at a known width always asks, since Herdr may have kept another.
  moves = false; // Whether the last draw showed the scene, which has to be drawn again as it moves.
  chats = new ChatStarter(); // Starts the chat of a click on the chat icon of a row.

  constructor(cx) {
    if (checking()) return;
    this.sending = new Sending(cx, sharedFailures);
    forget();
    this.sending.lookAgain();
    cx.timer.every(AGE_MS, (cx) => {
      if (window()?.visible !== false) cx.notify();
    });
    cx.timer.every(SEND_MS, (cx) => {
      dropTaken();
      const answers = toSend();
      if (answers.length === 0) return;
      tellToSend([]);
      for (const answer of answers) this.sending.go(answer, cx);
    });
    cx.timer.every(SCENE_MS, (cx) => {
      if (this.moves && window()?.visible !== false) cx.notify();
    });
  }

  draw(t, _narrow, width) {
    const at = listed();
    const list = listOf(at);
    this.moves = !list.shows;
    this.fit(list, width);
    this.scene.look(at, sent(), machines()); // Also while the rows show, so that the scene has the cards of now when it comes back.
    const combs = list.shows ? [] : this.scene.combs(LAYOUTS[LAYOUT]);
    return tile(t, list, { combs, now: this.scene.now, rented: rentedCount(machines()) }, this.chats.here(), width);
  }

  /** Herdr is asked to resize the tile when it needs another height: as its width gives the scene another size, and as it goes from the rows to the scene or back. */
  fit(list, width) {
    if (!Number.isFinite(width)) return; // Herdr has yet to say how wide it is.
    const height = heightOf(list, width);
    if (height === this.height) return;
    this.height = height;
    if (!checking()) run("layout.resize", { id: "v3-needs", px: height });
  }
}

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

/** What `herdr-app check` draws, so that a mistake in the tile fails it. Each is as wide as the scene at its own size needs, but the last two, one with rows and one where the scene is cut off, and as high as the tile asks for. */
export function samples(t) {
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
    [{ repo: "/code/api", cards }],
    [{ repo: "/code/api", cards }, failures],
    [{ repo: "/code/api", cards, problem: "node ended with 1" }],
    [{ repo: "/code/api", cards: [] }],
    [{ repo: "/code/api", cards: working }],
    [{ repo: "/code/api", cards: [] }, failures],
    [{ repo: null, cards: [], noRepo: NO_REPO }],
    [{ repo: null, repos, cards: [], noRepo: NO_REPO, unread: [{ name: "docs", why: "fatal: detected dubious ownership in repository at '/code/docs'" }] }],
    [{ repo: "/code/api", cards }, {}, 760, { ...chat, folder: null }],
    [{ repo: "/code/api", cards }, {}, 760, { ...chat, problem: "Couldn't start a chat: no room" }],
    [{ repo: "/code/api", cards }, {}, 300],
    [{ repo: "/code/api", cards: working }, {}, 300],
  ].map(([at, failures = {}, width = 760, chats = chat], i) => {
    // The first has rented machines, the second none, and of the others that isn't known.
    const machines = i > 1 ? [] : [{ name: "this Mac", state: "idle", isRented: false }, ...(i === 0 ? ["busy", "idle", "busy"] : []).map((state, i) => ({ name: `rent-${i + 1}`, state, isRented: true }))];
    const combs = [...risen(combsOf(at.cards, {}).combs), ...risen(cloudsOf(machines).combs, CLOUDS)];
    const list = listOf(at, failures);
    return div().id(`needs-sample-${i}`).w(width).h(heightOf(list, width)).flex_none().child(tile(t, list, { combs, now: SAMPLED, rented: rentedCount(machines) }, chats, width));
  });
}

/** The same with ALL chosen: rows with the names of their spaces, one of them too long for its tag, over which are a repo that can't be read and a space on another computer, also in a narrow tile. */
export function allSamples(t) {
  const cards = ["acme", "a-space-with-a-name-that-is-too-long-for-its-tag"].map((spaceName, i) => ({
    id: `LAB-${123 + i}`, title: "Export orders as CSV", name: `export-${i}`, folder: `/code/export-${i}`, status: ["Asking", "Stuck"][i], steps: ["plan", "build", "review", "pr"], at: i, since: 0, repo: "api", spaceName, asks: null, resume: null,
  }));
  const at = { all: true, read: true, cards, unread: [{ name: "docs in acme", why: "fatal: not a git repository" }], elsewhere: "studio is on another computer, so its cards aren't here." };
  const list = listOf(at, {});
  const chat = { folder: "/code/api", away: false, problem: null, change: () => {} };
  return [760, 300].map((width, i) => div().id(`needs-all-sample-${i}`).w(width).h(TILE).flex_none().child(tile(t, list, { combs: [], now: SAMPLED, rented: 0 }, chat, width)));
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
 * What the tile has to list, and whether that is anything, as `shows`. Its rows then show, and else the hive scene does.
 * `at` is what the panel lists, as `listed` of all-spaces.js gives it, and `failures` the answers that hive didn't get, as
 * `unsent` in seen.js has them. It gives what needsOf does, as `needs`, the note on why there are no cards, or null,
 * whether that is a `problem`, a line for each repo that is `unread`, the line on the spaces that are `elsewhere`, or null,
 * and the failures that are `lost`, each with its key. Those that were sent from another place aren't among them. With ALL
 * chosen, that is one that no space that was read has.
 */
function listOf(at, failures = unsent()) {
  const needs = needsOf(at, sent());
  const places = (at.all ? seenEach() : [at]).map(placeOf);
  const lost = Object.entries(failures).filter(([, { place }]) => places.includes(place));
  const elsewhere = at.elsewhere ?? null;
  return { needs, note: noCardsNote(at), problem: Boolean(at.problem), unread: unreadRepos(at), elsewhere, lost, shows: !needs.known || needs.rows.length > 0 || lost.length > 0 || elsewhere !== null };
}

/** How high the tile is asked to be for what listOf gives, when it is `width` wide. */
const heightOf = (list, width) => (list.shows ? TILE : sceneOf(width, LAYOUTS[LAYOUT]).height);

/** `list` is what listOf gives, `moment` the `combs` of the cards and of the rented machines, as `at` of Moving gives them, the time in the scene as `now`, and how many machines are `rented`, as rentedCount gives it, `chat` what ChatStarter's `here` gives, and `width` how wide the tile is. */
function tile(t, list, moment, chat, width) {
  return frame(t).gap(8)
    .child(head(t, list.needs, moment.rented))
    .child(list.shows ? rowsBox(t, list, chat) : scene(moment, width));
}

/** What the tile lists: its notes, and a row for each card that needs you. The notes scroll with the rows, since why a space can't be used can be longer than the tile. Why the last chat couldn't start is there only with a row, whose chat icon can start the next one. */
function rowsBox(t, { needs: { rows }, note, problem, unread, elsewhere, lost }, chat) {
  const names = nameWidth(rows);
  return v_flex().id("needs-rows").flex_1().min_h(0).pr(8).overflow_y_scrollbar()
    .when(note !== null, (el) => el.child(line(problem ? t.ansi1 : t.muted, note)))
    .children(unread.map((why) => line(t.ansi1, why)))
    .when(elsewhere !== null, (el) => el.child(line(t.muted, elsewhere)))
    .children(lost.map(([key, failure]) => notSent(t, key, failure)))
    .when(chat.problem !== null && rows.length > 0, (el) => el.child(line(t.ansi1, chat.problem)))
    .children(rows.map((card) => row(t, card, names, chat)));
}

/**
 * The hive scene with these `combs` at the time `now`, in the middle of the room that the head row leaves of a tile that is
 * `width` wide. It is cut off at both sides when the tile is narrower, and over and under when the room is lower, as while
 * Herdr has yet to make the tile higher. It has only its dark before Herdr has said how wide the tile is.
 */
function scene({ combs, now }, width) {
  const room = v_flex().id("needs-hive").flex_1().min_h(0).w_full().overflow_hidden().justify_center().bg(DARK);
  if (!Number.isFinite(width)) return room;
  const { size, left } = sceneOf(width, LAYOUTS[LAYOUT]);
  return room.child(paintScene(combs, now, size, LAYOUT).relative().left(left).flex_none());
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
  return h_flex().id(`needs-card-${folder}`).flex_none().w_full().h(26).gap(8).items_center().border_t(1).border_color(t.border)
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
