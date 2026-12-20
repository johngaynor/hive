// The word hive at the top of the sidebar, as wide as that is, over the version
// of the hive that the panel is linked from, beside a line with a bee on it for each test run that
// is running or in the queue. wordmark.js has their sizes, and the version's colours.
//
// This also reads the cards, the watch and the routines, running and ended, of
// the repo you are in, for the other sections. The repo is that of the terminal
// you are in, or else of another one in the space. A space's own folder comes last, since it may be no checkout at
// all. cards.ts works out how each card stands, with hive's own code, and reads
// the version, and whether this computer's dispatcher and notifier run. Those
// three are of no repo, so they are read also where the cards can't be.
//
// The layout has this mod eighteen times, and Herdr shows it once more as the settings dialog,
// which settings.js draws, with the Linear team of each space, how hive's agents
// are billed, whether the keys for both are set, and the layout: for the word, the Agents section, which agents.js draws, with the
// Block Chains and Issues tabs that issues.js draws, the two parts of the Chat section, which chat.js draws, the Tests section,
// which tests.js draws, the Services section, which services.js draws, the
// Usage section, which limits.js draws, the grid of Machines, which grid.js
// draws, the Work block, which work.js draws in their place while the layout is
// Work, and which layout.js has the word's view apply as Herdr starts, the Dashboard, which dashboard.js draws, the Routines tab, which
// routineview.js draws, the Services tab, which
// services-tab.js draws, the pixel hive, which
// pixel.js draws, the Tests view, which runs.js draws, the Machines tab, which
// machines.js draws, the Factories tab, which factories.js draws, and the row of tabs and
// icons that switches between those seven and your terminals, which views.js draws.
// The Tests view, the terminals and the pixel hive have an icon there, and the others a tab.
// Under the sidebar and the body is the bar along the bottom, which bar.js draws, and which
// the word's view also applies as Herdr starts, shown or hidden, as the settings chose.
//
// The layout hive-v2 has only the word, the spaces and that row, bare, over
// empty tabs and the Settings tab, which settings.js draws as a page in place of
// the dialog, from the same code. It also has hidden blocks of the Tests section, the Work block
// and the Machines tab, which keep reading for the line of bees and the counts.
import { View, div, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { appHome, checking, exec, focused, panes, props, settings, spaces, theme, window } from "herdr";
import { AgentsSection } from "./agents.js";
import { BarSection, applyBar, samples as barSamples } from "./bar.js";
import { ChatHead, NoChat, samples as chatSamples } from "./chat.js";
import { Dashboard, samples as dashboardSamples } from "./dashboard.js";
import { FactoriesView, samples as factoriesSamples } from "./factories.js";
import { LimitsSection, samples as limitsSamples } from "./limits.js";
import { MachinesGrid, samples as gridSamples } from "./grid.js";
import { MachinesView, samples as machinesSamples } from "./machines.js";
import { PixelHive, samples as pixelSamples, togglePixel } from "./pixel.js";
import { RoutinesView, samples as routinesSamples } from "./routineview.js";
import { RunsView, samples as runsSamples } from "./runs.js";
import { tell } from "./seen.js";
import { ServicesSection, samples as servicesSamples } from "./services.js";
import { ServicesView, samples as servicesTabSamples } from "./services-tab.js";
import { Settings } from "./settings.js";
import { closeIdle } from "./tabs.js";
import { TestsSection, machines, samples as testsSamples, waiting } from "./tests.js";
import { ViewsHead, samples as viewsSamples } from "./views.js";
import { WorkSection, samples as workSamples } from "./work.js";
import { applyLayout } from "./layout.js";
import { openTerminals } from "./terminals.js";
import { GAP, SIDE, TOP, WORD, lineOf, pixelsOf, rectanglesOf } from "./wordmark.js";

const READ_MS = 5000;
/** Below this width the sidebar is folded, and there is no room for any words. */
const NARROW = 160;

/** The parts of the layout that other files draw. */
const SECTIONS = {
  agents: (cx) => new AgentsSection(cx),
  tests: (cx) => new TestsSection(cx),
  services: () => new ServicesSection(),
  limits: (cx) => new LimitsSection(cx),
  load: (cx) => new MachinesGrid(cx),
  work: (cx) => new WorkSection(cx),
  chat: (cx) => new ChatHead(cx),
  "no-chat": () => new NoChat(),
  dashboard: (cx) => new Dashboard(cx),
  routines: () => new RoutinesView(),
  "services-tab": (cx) => new ServicesView(cx),
  pixel: () => new PixelHive(),
  runs: (cx) => new RunsView(cx),
  machines: (cx) => new MachinesView(cx),
  factories: (cx) => new FactoriesView(cx),
  views: () => new ViewsHead(props() ?? {}),
  settings: (cx) => new Settings(cx, props() ?? {}),
  bar: (cx) => new BarSection(cx),
};

/** Where the repo may be, the likeliest first. */
function folders(space) {
  const active = new Map(space.tabs.map((tab) => [tab.id, tab.active]));
  // Just after you go to another space, this can still be a terminal of the old one. Nor is it a pane when you are in a chat.
  const near = focused()?.pane;
  const nearness = ({ pane, tab }) => (pane === near ? 2 : active.get(tab) ? 1 : 0);
  const here = panes().filter(({ tab }) => active.has(tab)).sort((a, b) => nearness(b) - nearness(a));
  return [...new Set([...here.map(({ cwd }) => cwd), space.folder].filter(Boolean))];
}

function activeSpace() {
  return spaces().find((space) => space.active);
}

async function readCards(space) {
  if (space?.machine) throw new Error("this space is on another computer");
  return readIn(space ? folders(space) : []);
}

/** What is of no repo: the version, the dispatcher and the notifier, or why those couldn't be read. */
async function readRest() {
  try {
    const { version, dispatcher, notifier } = await readIn([]);
    return { version, dispatcher, notifier };
  } catch (error) {
    return { dispatcher: { problem: error.message }, notifier: { problem: error.message } };
  }
}

async function readIn(folders) {
  const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/cards.ts`, ...folders]);
  if (code !== 0) throw new Error(stderr.trim().split("\n").find((line) => line.includes("Error")) ?? `node ended with ${code}`);
  return JSON.parse(stdout);
}

export default class Hive extends View {
  init(_props, cx) {
    this.width = Infinity;
    this.height = Infinity;
    this.section = SECTIONS[props()?.part]?.(cx) ?? null;
    if (this.section !== null) return;
    this.read = {};
    this.version = null; // The last one read, which a read that fails leaves as it is.
    this.told = "";
    this.busy = false;
    if (checking()) {
      this.version = "10.23.456789";
      this.agents = new AgentsSection(cx); // It has a search box, which can't be made while drawing. Nor can the settings' box.
      this.settings = new Settings(cx);
      return;
    }
    applyLayout(); // The one that was chosen, which Herdr kept over a restart.
    applyBar(); // The same of the bar along the bottom.
    cx.timer.every(READ_MS, (cx) => this.look(cx));
    this.look(cx);
  }

  /** Reads the repo's cards and watch, and this computer's dispatcher and notifier, and tells the other sections. */
  look(cx) {
    openTerminals(); // In Work, even while the window is hidden or a read still runs.
    const hidden = this.told !== "" && window()?.visible === false; // The first look is never put off.
    if (this.busy || hidden) return;
    this.busy = true;
    const space = activeSpace();
    const { repo = null, label = null, cards = [], routines } = space?.id === this.space?.id ? this.read : {};
    this.space = space;
    cx.spawn(async (cx) => {
      let read;
      try {
        read = await readCards(space);
      } catch (error) {
        // What the last look at this space found still shows.
        read = { repo, label, cards, routines, watch: null, problem: error.message, away: Boolean(space?.machine), ...(await readRest()) };
      }
      this.busy = false;
      if (activeSpace()?.id !== space?.id) return this.look(cx); // You have gone to another space meanwhile.
      this.read = { ...read, space: space?.id };
      this.version = read.version ?? this.version;
      // Only for cards that were read, since a failed read says nothing of what has ended.
      if (!read.problem && space && !space.machine) closeIdle(space.id, read.cards).catch(() => {});
      // A redraw draws the whole window again, so only when something here has changed.
      const now = JSON.stringify(this.read);
      if (now === this.told) return;
      this.told = now;
      tell(this.read);
      cx.notify();
    });
  }

  render(cx) {
    const t = theme();
    if (this.section === null && !checking() && activeSpace()?.id !== this.space?.id) this.look(cx);
    const narrow = this.width < NARROW;
    // `herdr-app check` draws this once, and stops it after about 50 ms, with "interrupted" wherever it then is. The samples
    // share that time, so keep them few. A view of their own for each section isn't drawn there, so a mistake in one would pass.
    const part = this.section === null ? this.top(narrow) : this.section.draw(t, narrow, this.width, this.height, cx);
    return v_flex().id("hive").size_full().child(part).children(checking() ? [...this.agents.samples(t), ...testsSamples(t), ...servicesSamples(t), ...limitsSamples(t), ...gridSamples(t), ...workSamples(t), ...chatSamples(t), ...pixelSamples(), ...dashboardSamples(t), ...routinesSamples(t), ...servicesTabSamples(t), ...runsSamples(t), ...machinesSamples(t), ...factoriesSamples(t),...viewsSamples(t), ...barSamples(t), ...this.settings.samples(t)] : [])
      .on_size_change(({ width, height }, cx) => {
        this.width = width / settings().zoom;
        this.height = height / settings().zoom;
        cx.notify();
      });
  }

  /** Smaller in a sidebar that has been made narrower, so that the word's E is never cut off. */
  top(narrow) {
    const width = Math.min(WORD.width, this.width - 2 * SIDE);
    const pixels = pixelsOf(this.version);
    return v_flex().id("top").size_full().overflow_y_scrollbar()
      .when(!narrow, (el) => el.px(SIDE).child(word(width)).child(row(pixels, width)));
  }
}

/** A click shows the pixel hive, or puts it away. */
function word(width) {
  return div().id("word").flex_none().mt(TOP).cursor_pointer().tooltip("Watch the bees at work on your tests").on_click(togglePixel)
    .child(image("mods/hive/hive.svg").w(width).h(width * WORD.height / WORD.width));
}

/**
 * The row under the word: the line, with a bee on it for each machine that runs
 * tests and each run in the queue, and the version, as `pixelsOf` gives it, with
 * its shadow, which ends where the word of this width does. With no version, the
 * line is as wide as the word. The bee of a running test beats its wings, since
 * its picture is a GIF, which Herdr plays with no timer here and no redraw.
 */
function row(pixels, width) {
  const running = machines().filter(({ state }) => state === "busy").length;
  const { height, line, bees } = lineOf(pixels, width, running, waiting());
  const rectangles = pixels === null ? [] : rectanglesOf(pixels, width).rectangles;
  return div().id("version").relative().flex_none().mt(GAP).w(width).h(height)
    .child(div().absolute().left(line.left).top(line.top).w(line.width).h(line.height).bg(line.color))
    .children(bees.map(beeOn))
    .children(rectangles.map((r) => div().absolute().left(r.left).top(r.top).w(r.width).h(r.height).bg(r.color)));
}

/**
 * A bee on the line, as `lineOf` gives it. A GIF has a clear pixel of the bee on
 * each side, which is cut off, as in the pixel hive, since Herdr blends the edge
 * of an image with what it keeps beside it, which can show as a thin line.
 */
function beeOn(bee) {
  const edge = bee.picture.endsWith(".gif") ? bee.size / 16 : 0;
  return div().absolute().left(bee.left).top(bee.top).w(bee.size).h(bee.size).overflow_hidden()
    .child(image(`mods/hive/${bee.picture}`).absolute().left(-edge).top(-edge).w(bee.size + 2 * edge).h(bee.size + 2 * edge));
}
