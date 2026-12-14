// The Agents section: the cards of the repo you are in, those that need you
// first, each with its steps, how it stands and since when. A click on one
// goes to the tab that hive runs it in, or opens one in its folder. A click on
// one that waits for you unfolds what it asks, with a box for your answer.
//
// main.js reads the cards. This draws them, and runs `hive answer` in a tab for
// one that you answer.
import { div } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, layout, run, settings, spaces, window } from "herdr";
import { maySend, shownAs, whyNot, whyNotTaken } from "./answers.js";
import { find } from "./chat.js";
import { found } from "./find.js";
import { closePixel } from "./pixel.js";
import { seen, tabOf } from "./seen.js";
import { small } from "./watch.js";

/** How often a card's time is drawn again, which counts in minutes. */
const AGE_MS = 30_000;
/** How long hive has to take an answer, before the card can be answered again. */
const TAKES_MS = 20_000;
/** Below this width there is no room for the steps. The line under a card's title names the one it is on. */
const NO_STEPS = 400;
/** The height of a line of what a card asks, and about how wide a letter in it is. */
const LINE = 17;
const LETTER = 6.5;

/** The colour of each status. */
const COLORS = { Stuck: "ansi1", "No PR": "blocked", "Approve?": "blocked", Asking: "blocked", "See PR": "blocked", Working: "working", "On PR": "muted", Finished: "done" };

/** What `herdr-app check` draws, so that a mistake in a row, or in what is below it, fails it. */
const STEPS = ["plan", "build", "review", "pr"];
const COMMAND = ["node", "cli.ts", "answer"];
const QUESTION = { key: "q1", quick: "yes", command: COMMAND, text: `Should the file have a header line?\n\n${"Most spreadsheets take the first line as the names of the columns. ".repeat(12)}\n\nI recommend yes.` };
const APPROVAL = { key: "q2", quick: "approve", command: COMMAND, text: "The plan.\n\nApprove the plan." };
const sample = (card) => ({ steps: STEPS, folder: `/code/api-worktrees/${card.name}`, since: 0, pid: null, asks: null, ...card });
const CARDS = [
  { id: "LAB-131", title: "Sort the orders by date", name: "sort-the-orders", status: "Stuck", text: "build failed: There is no orders table.", at: 1, cost: 0.4 },
  { id: "LAB-123", title: "Export orders as CSV", name: "export-orders", status: "Asking", text: "plan asks: Should the file have a header line?", at: 0, cost: null, asks: QUESTION },
  { id: null, title: "Add a --json flag", name: "add-a-json-flag", status: "Working", text: "build, running the tests: 143 of about 185, 1 failed", at: 1, cost: 12.345 },
  { id: "LAB-125", title: "Page through the orders", name: "page-through", status: "No PR", text: "ended after review, with no pull request", at: 4, cost: 3.1 },
  { id: "LAB-126", title: "Show an order's total", name: "show-a-total", status: "See PR", text: "ready to merge, https://github.com/acme/api/pull/31", at: 4, cost: 6.2 },
  { id: "LAB-127", title: "Drop the old export", name: "drop-the-export", status: "See PR", text: "its pull request was closed without merging, https://github.com/acme/api/pull/32", at: 4, cost: 2.5 },
  { id: "LAB-128", title: "Filter by customer", name: "filter-by-customer", status: "On PR", text: "waits for the checks on https://github.com/acme/api/pull/33", at: 4, cost: 8 },
  { id: "LAB-129", title: "Round the prices", name: "round-the-prices", status: "On PR", text: "ended after pr. Only hive watch can say how its pull request stands.", at: 4, cost: 1.9 },
  { id: "#12", title: "Fix the login link", name: "fix-the-login-link", status: "Finished", text: "merged, but its worktree is still there, since it has changes that aren't committed", at: 4, cost: 123.4 },
  { id: null, title: "gone", name: "gone", status: "Stuck", text: "Its factory can't be read.", steps: [], at: 0, cost: null },
].map(sample);
const APPROVE = sample({ id: "#14", title: "Filter the orders", name: "filter-the-orders", status: "Approve?", text: "after plan: Approve the plan.", at: 0, cost: 0.2, asks: APPROVAL });
const failure = (key, sent) => [key, { title: "Export orders as CSV", text: "Name the columns", sent, why: sent ? "hive hasn't taken the answer. Its tab, hive: export-orders, says why." : "The card is gone." }];
/** The ways that answering can stand: what is unfolded, what was sent, and what went wrong. */
const ANSWERING = [
  { open: "q1" },
  { open: "q2" },
  { sent: new Set(["q1"]) },
  { open: "q1", failures: new Map([failure("q1", true)]) },
  { failures: new Map([failure("q1", true), failure("gone", false)]) },
];

export class AgentsSection {
  /** The key of the question that is unfolded, or null. The box has the answer to that one. */
  open = null;
  /** What you typed for the other questions, by key. */
  drafts = new Map();
  /** The keys of the questions whose answer was sent. */
  sent = new Set();
  /** The answers that hive didn't get, by the key of their question: why, and whether a tab was opened for it. */
  failures = new Map();

  constructor(cx) {
    this.cx = cx;
    this.search = InputState.new({ placeholder: "Search" });
    this.search.on("change", (_event, cx) => cx.notify());
    this.box = InputState.new({ placeholder: "Your answer, or what to change" });
    this.box.on("change", (_event, cx) => cx.notify());
    if (checking()) return;
    cx.timer.every(AGE_MS, (cx) => {
      if (window()?.visible !== false) cx.notify();
    });
  }

  /** Unfolds what the card asks, in place of any other, or folds it. */
  toggle({ asks: { key } }, cx) {
    if (this.open !== null) this.drafts.set(this.open, this.box.value());
    this.open = this.open === key ? null : key;
    this.box.set_value(this.drafts.get(this.open) ?? "");
    cx.notify();
  }

  /** Answers the card with `hive answer` in a tab of its own, once a fresh look has shown that it still asks the same. */
  send(card, text, cx) {
    if (!maySend(card, this.sent, text)) return;
    const { key, command } = card.asks;
    this.sent.add(key);
    this.failures.delete(key);
    cx.notify();
    cx.spawn(async (cx) => {
      const read = await look(card.folder);
      let why = whyNot(read, card);
      try {
        if (why === null) await run("tab.new", { name: tabName(card.name), folder: card.folder, argv: [...command, text], focus: false });
      } catch (error) {
        why = `Couldn't open a tab: ${error.message}`;
      }
      if (why !== null) this.fail(card, read, { text, why, sent: false }, cx);
      else this.cx.timer.after(TAKES_MS, (cx) => this.check(card, text, cx));
    });
  }

  /** Sees whether hive has taken the answer. Until then, what you typed is kept. */
  check(card, text, cx) {
    cx.spawn(async (cx) => {
      const read = await look(card.folder);
      const why = whyNotTaken(read, card);
      if (why !== null) return this.fail(card, read, { text, why, sent: true }, cx);
      this.drafts.delete(card.asks.key);
      if (this.open === card.asks.key) this.open = null;
      cx.notify();
    });
  }

  /** Has the card ask again, and says why. When it asks something else by now, what you typed goes along to that. */
  fail(card, read, failure, cx) {
    const { key } = card.asks;
    const now = read.cards.find(({ folder }) => folder === card.folder)?.asks?.key ?? key;
    this.sent.delete(key);
    if (this.drafts.has(key)) this.drafts.set(now, this.drafts.get(key));
    if (this.open === key) this.open = now;
    this.failures.set(now, { title: card.title, ...failure });
    cx.notify();
  }

  dismiss(key, cx) {
    this.failures.delete(key);
    cx.notify();
  }

  draw(t, _narrow, width, height) {
    const at = seen();
    const search = this.search.value();
    return section(t, this.search, at, search, { width, height }, this, (cx) => {
      this.search.set_value("");
      cx.notify();
    });
  }

  samples(t) {
    const size = { width: 600, height: 400 };
    const idle = { box: this.box, open: null, sent: new Set(), failures: new Map() };
    const answering = ANSWERING.map((state, i) => div().id(`agents-answer-${i}`).h(size.height).flex_none()
      .child(section(t, this.search, { repo: "/code/api", cards: [APPROVE, ...CARDS] }, "", size, { ...idle, ...state })));
    return [...answering, ...[
      [{ repo: "/code/api", cards: CARDS }, ""],
      [{ repo: "/code/api", cards: CARDS }, "csv"],
      [{ repo: "/code/api", cards: CARDS }, "no such card"],
      [{ repo: "/code/api", cards: [] }, ""],
      [{ repo: "/code/api", cards: CARDS, problem: "node ended with 1" }, ""],
      [{ repo: null, cards: [] }, ""],
    ].map(([at, search], i) => div().id(`agents-sample-${i}`).h(240).flex_none().child(section(t, this.search, at, search, size, idle)))];
  }
}

/** Reads the cards of the repo that `folder` is in afresh, as main.js does. Of those, only the one in `folder` counts here. */
async function look(folder) {
  try {
    const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/cards.ts`, folder]);
    if (code !== 0) throw new Error(stderr.trim().split("\n").find((line) => line.includes("Error")) ?? `node ended with ${code}`);
    return JSON.parse(stdout);
  } catch (error) {
    return { cards: [], problem: error.message };
  }
}

/** `answers` is the AgentsSection, for how answering stands and what a click does. */
function section(t, box, at, search, size, answers, clear) {
  const cards = (at.cards ?? []).map((card) => shownAs(card, answers.sent));
  const shown = found(cards, search);
  const withIds = cards.some(({ id }) => id !== null);
  // An answer that was never sent, to a card that doesn't ask that any more, has no card to show below. It shows above them all.
  const lost = [...answers.failures].filter(([key, { sent }]) => !sent && !cards.some(({ asks }) => asks?.key === key));
  const note = noteOf(at) ?? (shown.length === 0 ? "No card matches the search." : null);
  return v_flex().size_full().bg(t.background)
    .child(head(t, box, cards.length, search, clear))
    .when(note !== null, (el) => el.child(div().flex_none().px(16).py(8).text_size(12).text_color(at.problem ? t.ansi1 : t.muted).child(note)))
    .children(lost.map((each) => unsent(t, each, answers)))
    .child(v_flex().id("agents").flex_1().min_h(0).p(6).gap(2).overflow_y_scrollbar()
      .children(shown.map((card) => entry(t, card, withIds, size, answers))));
}

/** An answer that wasn't sent, with what it said, so that you can use it elsewhere. */
function unsent(t, [key, { title, text, why }], answers) {
  return h_flex().id(`unsent-${key}`).flex_none().px(16).py(8).gap(8).items_start().border_b(1).border_color(t.border).text_size(12)
    .child(v_flex().flex_1().min_w(0)
      .child(div().text_color(t.ansi1).child(`Your answer to ${title} wasn't sent. ${why}`))
      .child(div().text_color(t.muted).child(`You answered: ${text}`)))
    .child(div().id(`unsent-close-${key}`).flex_none().px(5).text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground))
      .tooltip("Clear this").on_click((_event, cx) => answers.dismiss(key, cx)).child("×"));
}

/** A card's row, with what it asks below it once that is unfolded, and why an answer to it didn't get there. */
function entry(t, card, withIds, size, answers) {
  const line = (click) => row(t, card, withIds, size.width >= NO_STEPS, click);
  const { folder, asks } = card;
  if (!asks) return line(() => goTo(card));
  const failure = answers.failures.get(asks.key);
  return v_flex().id(`entry-${folder}`).flex_none().w_full()
    .child(line((_event, cx) => answers.toggle(card, cx)))
    .when(failure !== undefined, (el) => el.child(div().id(`failure-${folder}`).px(10).py(4).text_size(11).text_color(t.ansi1).child(failure.why)))
    .when(answers.open === asks.key, (el) => el.child(form(t, card, size, answers)));
}

/** All that the card asks, and what you can answer. */
function form(t, card, { width, height }, answers) {
  const { folder, asks } = card;
  const text = answers.box.value();
  const lines = asks.text.split("\n");
  // Herdr's scrolling needs a height, so it gets about what the text takes, up to half of the section.
  const rows = lines.reduce((sum, line) => sum + Math.max(1, Math.ceil((line.length * LETTER) / Math.max(100, width - 60))), 1);
  const room = Number.isFinite(height) ? Math.max(120, height / 2) : 240;
  const [quick, tip] = asks.quick === "approve" ? ["Approve", "Approve it, and the card goes on"] : ["Yes", "Say yes to what it recommends"];
  const send = text.trim() === "" ? [] : ["Send what you typed", (_event, cx) => answers.send(card, text, cx)];
  return v_flex().id(`form-${folder}`).flex_none().w_full().px(10).pt(4).pb(8).gap(8).text_size(12)
    .child(div().w_full().h(Math.min(room, rows * LINE)).child(v_flex().id(`asks-${folder}`).size_full().overflow_y_scrollbar().line_height(1.35).text_color(t.foreground)
      .children(lines.map((line) => div().flex_none().w_full().min_h(LINE).child(line)))))
    .child(h_flex().w_full().gap(6).items_center()
      .child(small(t, `quick-${folder}`, quick, tip, (_event, cx) => answers.send(card, asks.quick, cx)))
      .child(h_flex().id(`answer-${folder}`).flex_1().min_w(0).h(26).items_center().rounded(6).border_1().border_color(t.border)
        .on_key_down((event, cx) => {
          if (event.key !== "enter") return;
          cx.stop_propagation();
          answers.send(card, text, cx);
        })
        .child(Input.new(answers.box).flex_1().min_w(0).h(24).px(8).text_size(12).text_color(t.foreground)))
      .child(small(t, `send-${folder}`, "Send", ...send)))
    .child(h_flex().child(small(t, `terminal-${folder}`, "Open a terminal", "Go to its tab, or open one in its folder", () => goTo(card))));
}

/** Goes to the card's tab, or opens one in its folder. */
function goTo(card) {
  closePixel();
  const tab = tabFor(card);
  if (tab === null) run("tab.new", { name: tabName(card.name), folder: card.folder });
  else run("tab.select", { id: tab.id });
}

/** What is in place of the cards, or above them when they are from an earlier look. */
function noteOf({ repo, cards, problem }) {
  if (problem) return `Couldn't read the cards: ${problem}`;
  if (repo === undefined) return "Looking for cards.";
  if (repo === null) return "Open a terminal in a repo to see its cards.";
  return cards.length === 0 ? "No cards yet. Start one with hive run." : null;
}

function head(t, box, count, search, clear) {
  return h_flex().h(40).flex_none().pl(besideLights()).pr(12).gap(10).items_center().border_b(1).border_color(t.border).text_size(12)
    .child(h_flex().flex_none().px(10).py(3).gap(6).items_center().rounded(6).bg(t.foreground).text_color(t.background)
      .child(div().font_semibold().child("Agents"))
      .when(count > 0, (el) => el.child(div().opacity(0.7).child(String(count)))))
    .child(h_flex().id("agents-search").flex_1().min_w(0).h(26).pr(3).gap(2).items_center().rounded(6).border_1().border_color(t.border)
      .on_key_down((event, cx) => {
        if (event.key !== "escape" || search === "") return;
        cx.stop_propagation();
        clear(cx);
      })
      .child(Input.new(box).flex_1().min_w(0).h(24).px(8).text_size(12).text_color(t.foreground))
      .when(search !== "", (el) => el.child(div().id("agents-clear").flex_none().px(5).text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground))
        .tooltip("Clear the search").on_click((_event, cx) => clear(cx)).child("×"))));
}

/** Where the head can start. With the sidebar hidden, the window's own buttons are over its left end. */
function besideLights() {
  const { platform, fullscreen } = window() ?? {};
  const covered = platform === "macos" && !fullscreen && find(layout(), "sidebar")?.hidden;
  return covered ? 76 / settings().zoom : 12;
}

/** `withIds` says whether any card has an ID, so that the titles line up, and `withSteps` whether there is room for the steps. */
function row(t, card, withIds, withSteps, click) {
  const { id, title, folder, status, text, since, steps, at, cost } = card;
  const tab = tabFor(card);
  const color = t[COLORS[status]];
  return h_flex().id(`card-${folder}`).flex_none().w_full().min_h(36).px(10).py(4).gap(10).items_center().rounded(8).cursor_pointer().text_size(12)
    .when(tab?.shows === true, (el) => el.bg(t.selected)).when(tab?.shows !== true, (el) => el.hover((s) => s.bg(t.hover)))
    .on_click(click)
    .when(withIds, (el) => el.child(div().flex_none().w(54).truncate().text_color(t.dim).child(id ?? "")))
    .child(v_flex().flex_1().min_w(0)
      .child(div().id(`title-${folder}`).truncate().text_size(13).text_color(t.foreground).tooltip(title).child(title))
      .child(div().id(`text-${folder}`).max_h(30).overflow_hidden().text_size(11).line_height(1.35).text_color(t.muted).tooltip(text).child(text)))
    .when(withSteps && steps.length > 0, (el) => el.child(h_flex().id(`steps-${folder}`).flex_none().gap(3).items_center().tooltip(at < steps.length ? `On ${steps[at]}, step ${at + 1} of ${steps.length}` : `Past all ${steps.length} steps`)
      .children(steps.map((_step, i) => div().flex_none().w(10).h(4).rounded(2).bg(i < at ? t.dim : i === at ? color : t.border)))))
    .child(div().flex_none().w(58).truncate().font_semibold().text_color(color).child(status))
    .child(v_flex().flex_none().w(46).items_end().text_size(11).text_color(t.dim)
      .child(div().child(age(since)))
      .when(cost !== null, (el) => el.child(div().id(`cost-${folder}`).tooltip("What its steps have cost so far, as Claude Code works it out").child(money(cost)))));
}

/** The tab that hive runs the card in, or else the one that was opened in its folder, and whether it is the one you are in. Null when there is none. */
function tabFor({ name, pid }) {
  const all = spaces().flatMap((space) => space.tabs.map((tab) => ({ ...tab, shows: space.active && tab.active, here: space.active })));
  const runs = pid === null ? null : tabOf(pid);
  return all.find(({ id }) => id === runs) ?? all.find((tab) => tab.here && tab.name === tabName(name)) ?? null;
}

/** It starts with hive, so that nothing else that goes by the names of tabs takes it for its own. */
function tabName(name) {
  return `hive: ${name}`;
}

function age(since) {
  const minutes = Math.max(0, Math.floor((Date.now() - since) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h ${minutes % 60}m` : `${Math.floor(hours / 24)}d`;
}

function money(dollars) {
  return `$${dollars.toFixed(dollars < 100 ? 2 : 0)}`;
}
