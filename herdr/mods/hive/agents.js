// The Agents section: the cards of the repo you are in, those that need you
// first, each with its steps, how it stands and since when. A click on one
// goes to the tab that hive runs it in, or opens one in its folder.
//
// main.js reads the cards. This only draws them.
import { div } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import { checking, layout, run, settings, spaces, window } from "herdr";
import { find } from "./chat.js";
import { found } from "./find.js";
import { closePixel } from "./pixel.js";
import { seen, tabOf } from "./seen.js";

/** How often a card's time is drawn again, which counts in minutes. */
const AGE_MS = 30_000;
/** Below this width there is no room for the steps. The line under a card's title names the one it is on. */
const NO_STEPS = 400;

/** The colour of each status. */
const COLORS = { Stuck: "ansi1", "No PR": "blocked", "Approve?": "blocked", Asking: "blocked", "See PR": "blocked", Working: "working", "On PR": "muted", Finished: "done" };

/** What `herdr-app check` draws, so that a mistake in a row fails it. */
const STEPS = ["plan", "build", "review", "pr"];
const CARDS = [
  { id: "LAB-131", title: "Sort the orders by date", name: "sort-the-orders", status: "Stuck", text: "build failed: There is no orders table.", at: 1, cost: 0.4 },
  { id: "LAB-123", title: "Export orders as CSV", name: "export-orders", status: "Asking", text: "plan asks: Should the file have a header line?", at: 0, cost: null },
  { id: null, title: "Add a --json flag", name: "add-a-json-flag", status: "Working", text: "build, running the tests: 143 of about 185, 1 failed", at: 1, cost: 12.345 },
  { id: "LAB-125", title: "Page through the orders", name: "page-through", status: "No PR", text: "ended after review, with no pull request", at: 4, cost: 3.1 },
  { id: "LAB-126", title: "Show an order's total", name: "show-a-total", status: "See PR", text: "ready to merge, https://github.com/acme/api/pull/31", at: 4, cost: 6.2 },
  { id: "LAB-127", title: "Drop the old export", name: "drop-the-export", status: "See PR", text: "its pull request was closed without merging, https://github.com/acme/api/pull/32", at: 4, cost: 2.5 },
  { id: "LAB-128", title: "Filter by customer", name: "filter-by-customer", status: "On PR", text: "waits for the checks on https://github.com/acme/api/pull/33", at: 4, cost: 8 },
  { id: "LAB-129", title: "Round the prices", name: "round-the-prices", status: "On PR", text: "ended after pr. Only hive watch can say how its pull request stands.", at: 4, cost: 1.9 },
  { id: "#12", title: "Fix the login link", name: "fix-the-login-link", status: "Finished", text: "merged, but its worktree is still there, since it has changes that aren't committed", at: 4, cost: 123.4 },
  { id: null, title: "gone", name: "gone", status: "Stuck", text: "Its factory can't be read.", steps: [], at: 0, cost: null },
].map((card) => ({ steps: STEPS, folder: `/code/api-worktrees/${card.name}`, since: 0, pid: null, ...card }));

export class AgentsSection {
  constructor(cx) {
    this.search = InputState.new({ placeholder: "Search" });
    this.search.on("change", (_event, cx) => cx.notify());
    if (checking()) return;
    cx.timer.every(AGE_MS, (cx) => {
      if (window()?.visible !== false) cx.notify();
    });
  }

  draw(t, _narrow, width) {
    const at = seen();
    const search = this.search.value();
    return section(t, this.search, at, search, width >= NO_STEPS, (cx) => {
      this.search.set_value("");
      cx.notify();
    });
  }

  samples(t) {
    return [
      [{ repo: "/code/api", cards: CARDS }, ""],
      [{ repo: "/code/api", cards: CARDS }, "csv"],
      [{ repo: "/code/api", cards: CARDS }, "no such card"],
      [{ repo: "/code/api", cards: [] }, ""],
      [{ repo: "/code/api", cards: CARDS, problem: "node ended with 1" }, ""],
      [{ repo: null, cards: [] }, ""],
    ].map(([at, search], i) => div().id(`agents-sample-${i}`).h(240).flex_none().child(section(t, this.search, at, search, true)));
  }
}

function section(t, box, at, search, steps, clear) {
  const cards = at.cards ?? [];
  const shown = found(cards, search);
  const note = noteOf(at) ?? (shown.length === 0 ? "No card matches the search." : null);
  return v_flex().size_full().bg(t.background)
    .child(head(t, box, cards.length, search, clear))
    .when(note !== null, (el) => el.child(div().flex_none().px(16).py(8).text_size(12).text_color(at.problem ? t.ansi1 : t.muted).child(note)))
    .child(v_flex().id("agents").flex_1().min_h(0).p(6).gap(2).overflow_y_scrollbar()
      .children(shown.map((card) => row(t, card, cards.some(({ id }) => id !== null), steps))));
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
function row(t, card, withIds, withSteps) {
  const { id, title, name, folder, status, text, since, steps, at, cost } = card;
  const tab = tabFor(card);
  const color = t[COLORS[status]];
  return h_flex().id(`card-${folder}`).flex_none().w_full().min_h(36).px(10).py(4).gap(10).items_center().rounded(8).cursor_pointer().text_size(12)
    .when(tab?.shows === true, (el) => el.bg(t.selected)).when(tab?.shows !== true, (el) => el.hover((s) => s.bg(t.hover)))
    .on_click(() => {
      closePixel();
      if (tab === null) run("tab.new", { name: tabName(name), folder });
      else run("tab.select", { id: tab.id });
    })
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
