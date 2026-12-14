// The cards of the repo you are in, those that need you first. A click on one
// opens a tab in its folder.
//
// The repo is that of the terminal you are in, or else of another one in the
// space. A space's own folder comes last, since it may be no checkout at all.
//
// Above them is hive with the machines that run its tests: one that is running
// some is honey, and a bee flies to it. One that is idle is grey, and one that
// can't be reached is dark, with a red light. Point at one for its name.
//
// cards.ts and macs.ts work out how each card and machine stands, with hive's
// own code. This only draws what they print. The layout has it four times:
// the cards, the Watch section, which watch.js draws, the Usage section, which
// limits.js draws, and the Memory and CPU sections, which load.js draws.
import { View, div, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { appHome, checking, exec, focused, panes, props, run, spaces, theme, window } from "herdr";
import { LimitsSection, samples as limitsSamples } from "./limits.js";
import { LoadSection, samples as loadSamples } from "./load.js";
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

const SAMPLE_MACS = [
  { name: "mini-1", state: "running", text: "running tests" },
  { name: "mini-2", state: "idle", text: "idle" },
  { name: "mini-3", state: "unreachable", text: "can't run the tests: Operation timed out" },
  { name: "mini-4", state: "running", text: "running tests" },
];

/** The drawing is in pieces, so that each machine can be drawn as it stands. Its own pixels are four to each of the panel's. */
const px = (n) => n / 4;
const MAC = { left: 335, top: 60, width: 250, height: 110, apart: 120 };
/** Each machine going down is a shade darker, and its bee comes in at its own time. After the third they all look like the third. */
const SHADES = 3;
/** A picture of a running machine has its bee's flight too, so it starts at the left, and may start above its machine. */
const RUNNING = { left: 0, width: 585, above: [0, 0, 40], height: [180, 120, 150] };

function picture(file, left, top, width, height) {
  return image(`mods/hive/macs/${file}.gif`).absolute().left(px(left)).top(px(top)).w(px(width)).h(px(height));
}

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
    this.section = part === "watch" ? new WatchSection() : part === "limits" ? new LimitsSection(cx) : part === "load" ? new LoadSection(cx) : null;
    if (this.section !== null) return;
    this.repo = null;
    this.cards = [];
    this.macs = [];
    this.watch = null;
    this.problem = null;
    this.note = "Looking for cards.";
    this.drawn = "";
    this.busy = false;
    this.asking = false;
    if (checking()) {
      this.macs = SAMPLE_MACS;
      return this.take(SAMPLE);
    }
    cx.timer.every(READ_MS, (cx) => this.read(cx));
    cx.timer.every(READ_MS, (cx) => this.ask(cx));
    this.read(cx);
    this.ask(cx);
  }

  /** Asks the machines that run the tests how they stand. */
  ask(cx) {
    if (this.asking || window()?.visible === false) return;
    this.asking = true;
    cx.spawn(async (cx) => {
      const { code, stdout } = await exec("node", [`${appHome()}/mods/hive/macs.ts`]).catch(() => ({ code: 1 }));
      this.asking = false;
      const macs = code === 0 ? JSON.parse(stdout) : [];
      if (JSON.stringify(macs) === JSON.stringify(this.macs)) return;
      this.macs = macs;
      cx.notify();
    });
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
    return v_flex().id("hive").size_full().child(part).children(checking() ? [...watchSamples(t), ...limitsSamples(t), ...loadSamples(t)] : [])
      .on_size_change(({ width }, cx) => {
        this.width = width;
        cx.notify();
      });
  }

  list(t, narrow) {
    const parts = PARTS.map((part) => ({ ...part, cards: this.cards.filter((card) => card.state === part.state) })).filter((part) => part.cards.length > 0);
    return v_flex().id("cards").size_full().text_size(13).overflow_y_scrollbar()
      .px(narrow ? 0 : 8).pb(8).gap(narrow ? 6 : 2)
      .when(!narrow && this.macs.length > 0, (el) => el.child(this.drawing()))
      .when(!narrow, (el) => el.child(this.heading(t)))
      .when(!narrow && this.note !== null, (el) => el.child(div().px(8).py(4).text_color(t.muted).child(this.note)))
      .children(parts.flatMap((part) => [
        ...(narrow ? [] : [div().px(8).pt(8).pb(2).text_size(11).text_color(t.dim).child(`${part.title} ${part.cards.length}`)]),
        ...part.cards.map((card) => this.row(t, card, t[part.color], narrow)),
      ]));
  }

  drawing() {
    const top = (i) => MAC.top + i * MAC.apart;
    const shade = (i) => Math.min(i, SHADES - 1);
    return div().flex_none().relative().mx(8).mt(8).w(px(MAC.left + MAC.width)).h(px(top(this.macs.length)))
      .child(picture("hive", 0, 0, 285, 115))
      // Every machine's bee flies all the time, and is hidden until the machine runs tests. A picture starts over
      // when it is first drawn, so bees drawn only as each run starts could come in together.
      .children(this.macs.map(({ state }, i) =>
        picture(`running-${shade(i) + 1}`, RUNNING.left, top(i) - RUNNING.above[shade(i)], RUNNING.width, RUNNING.height[shade(i)])
          .when(state !== "running", (el) => el.invisible())))
      .children(this.macs.flatMap(({ state }, i) =>
        state === "running" ? [] : [picture(state === "idle" ? `idle-${shade(i) + 1}` : state, MAC.left, top(i), MAC.width, MAC.height)]))
      .children(this.macs.map(({ name, text }, i) =>
        div().id(`mac-${name}`).absolute().left(px(MAC.left)).top(px(top(i))).w(px(MAC.width)).h(px(MAC.height)).tooltip(`${name}: ${text}`)));
  }

  heading(t) {
    return h_flex().px(8).pt(6).gap(6).items_center()
      .child(div().flex_none().font_semibold().text_color(t.foreground).child("hive"))
      .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(this.repo?.split("/").at(-1) ?? ""));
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
