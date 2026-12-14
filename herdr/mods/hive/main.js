// The cards of the repo you are in, those that need you first. A click on one
// opens a tab in its folder.
//
// The repo is that of the terminal you are in, or else of another one in the
// space. A space's own folder comes last, since it may be no checkout at all.
//
// Above them is the word hive, as wide as the sidebar.
//
// cards.ts works out how each card stands, with hive's own code. This only
// draws what it prints. The layout has it five times: the cards, the Tests
// section, which tests.js draws, the Watch section, which watch.js draws, the
// Usage section, which limits.js draws, and the Memory and CPU sections, which
// load.js draws.
import { View, div, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { appHome, checking, exec, focused, panes, props, run, spaces, theme, window } from "herdr";
import { LimitsSection, samples as limitsSamples } from "./limits.js";
import { LoadSection, samples as loadSamples } from "./load.js";
import { TestsSection, samples as testsSamples } from "./tests.js";
import { WatchSection, samples as watchSamples, tellWatch } from "./watch.js";

const READ_MS = 5000;
/** Below this width the sidebar is folded, and there is room only for the dots. */
const NARROW = 160;

const PARTS = [
  { state: "needs you", title: "Needs you", color: "blocked" },
  { state: "running", title: "Running", color: "working" },
  { state: "finished", title: "Finished", color: "done" },
];

/** What `herdr-app check` draws, so that a mistake in a row fails it. */
const SAMPLE = {
  repo: "/code/api",
  cards: [
    { name: "export-orders", folder: "/code/api-worktrees/export-orders", state: "needs you", text: "plan asks: Should the file have a header line?", since: 0 },
    { name: "add-a-json-flag", folder: "/code/api-worktrees/add-a-json-flag", state: "running", text: "build, running the tests: 143 of about 185, 1 failed", since: 0 },
    { name: "fix-the-login-link", folder: "/code/api-worktrees/fix-the-login-link", state: "finished", text: "ended after pr", since: 0 },
  ],
};

/** The size of hive.svg, which fills the sidebar's own width of 320, with SIDE free on each side. */
const WORD = { width: 288, height: 112 };
const SIDE = 16;

function age(since) {
  const minutes = Math.max(0, Math.floor((Date.now() - since) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h ${minutes % 60}m` : `${Math.floor(hours / 24)}d`;
}

/** Where the repo may be, the likeliest first. */
function folders(space) {
  const tabs = new Map(space.tabs.map((tab) => [tab.id, tab.active]));
  const here = panes().filter((pane) => tabs.has(pane.tab)).sort((a, b) => tabs.get(b.tab) - tabs.get(a.tab));
  return [...new Set([focused()?.cwd, ...here.map((pane) => pane.cwd), space.folder].filter(Boolean))];
}

function open(card) {
  // The tab's name starts with hive, so that nothing else that goes by the names of tabs takes it for its own.
  const name = `hive: ${card.name}`;
  const tab = spaces().find((space) => space.active)?.tabs.find((tab) => tab.name === name);
  if (tab) run("tab.select", { id: tab.id });
  else run("tab.new", { name, folder: card.folder });
}

export default class HiveCards extends View {
  init(_props, cx) {
    this.width = Infinity;
    const part = props()?.part;
    this.section = part === "tests" ? new TestsSection(cx) : part === "watch" ? new WatchSection() : part === "limits" ? new LimitsSection(cx) : part === "load" ? new LoadSection(cx) : null;
    if (this.section !== null) return;
    this.repo = null;
    this.cards = [];
    this.watch = null;
    this.problem = null;
    this.note = "Looking for cards.";
    this.drawn = "";
    this.busy = false;
    if (checking()) return this.take(SAMPLE);
    cx.timer.every(READ_MS, (cx) => this.read(cx));
    this.read(cx);
  }

  read(cx) {
    const hidden = this.drawn !== "" && window()?.visible === false; // The first look is never put off.
    if (this.busy || hidden) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        this.take(await this.look());
      } catch (error) {
        this.take({ repo: this.repo, cards: this.cards, watch: null }, error.message);
      }
      this.busy = false;
      // A redraw draws the whole window again, so only when something here has changed.
      const now = JSON.stringify([this.repo, this.note, this.watch, this.cards.map((card) => [card, age(card.since)])]);
      if (now === this.drawn) return;
      this.drawn = now;
      tellWatch(this.repo, this.watch, this.problem);
      cx.notify();
    });
  }

  async look() {
    const space = spaces().find((space) => space.active);
    if (!space) return { repo: null, cards: [], watch: null };
    if (space.machine) throw new Error("this space is on another computer");
    const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/cards.ts`, ...folders(space)]);
    if (code !== 0) throw new Error(stderr.trim().split("\n").find((line) => line.includes("Error")) ?? `node ended with ${code}`);
    return JSON.parse(stdout);
  }

  take({ repo, cards, watch }, problem = null) {
    this.repo = repo;
    this.cards = cards;
    this.watch = watch;
    this.problem = problem;
    this.note = problem !== null ? `Couldn't read the cards: ${problem}` : repo === null ? "Open a terminal in a repo to see its cards." : cards.length === 0 ? "No cards yet. Start one with hive run." : null;
  }

  render() {
    const t = theme();
    const narrow = this.width < NARROW;
    const part = this.section === null ? this.list(t, narrow) : this.section.draw(t, narrow);
    return v_flex().id("hive").size_full().child(part).children(checking() ? [...testsSamples(t), ...watchSamples(t), ...limitsSamples(t), ...loadSamples(t)] : [])
      .on_size_change(({ width }, cx) => {
        this.width = width;
        cx.notify();
      });
  }

  list(t, narrow) {
    const parts = PARTS.map((part) => ({ ...part, cards: this.cards.filter((card) => card.state === part.state) })).filter((part) => part.cards.length > 0);
    return v_flex().id("cards").size_full().text_size(13).overflow_y_scrollbar()
      .px(narrow ? 0 : 8).pb(8).gap(narrow ? 6 : 2)
      .when(!narrow, (el) => el.child(this.word()))
      .when(!narrow && this.repo !== null, (el) => el.child(div().px(8).pt(6).truncate().text_color(t.dim).child(this.repo.split("/").at(-1))))
      .when(!narrow && this.note !== null, (el) => el.child(div().px(8).py(4).text_color(t.muted).child(this.note)))
      .children(parts.flatMap((part) => [
        ...(narrow ? [] : [div().px(8).pt(8).pb(2).text_size(11).text_color(t.dim).child(`${part.title} ${part.cards.length}`)]),
        ...part.cards.map((card) => this.row(t, card, t[part.color], narrow)),
      ]));
  }

  /** Smaller in a sidebar that has been made narrower, so that its E is never cut off. */
  word() {
    const width = Math.min(WORD.width, this.width - 2 * SIDE);
    return image("mods/hive/hive.svg").flex_none().mx(8).mt(8).w(width).h(width * WORD.height / WORD.width);
  }

  row(t, card, color, narrow) {
    const dot = div().flex_none().w(7).h(7).rounded_full().bg(color)
      .when(card.state === "running", (el) => el.loop("opacity", { from: 0.35, to: 1, period: 1600 }));
    const row = h_flex().id(`card-${card.folder}`).cursor_pointer().rounded(6).hover((s) => s.bg(t.hover)).on_click(() => open(card));
    if (narrow) return row.w_full().h(24).items_center().justify_center().child(dot);
    return row.w_full().px(8).py(6).gap(8).items_start()
      .child(div().flex_none().pt(6).child(dot))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(h_flex().gap(8).items_center()
          .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(card.name))
          .child(div().flex_none().text_size(11).text_color(t.dim).child(age(card.since))))
        .child(div().text_size(12).line_height(1.5).max_h(54).overflow_hidden().text_color(t.muted).child(card.text)));
  }
}
