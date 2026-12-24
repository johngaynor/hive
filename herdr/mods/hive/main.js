// The word hive at the top of the sidebar, as wide as that is, over the version
// of the hive that the panel is linked from, beside a line with a bee on it for each test run that
// is running or in the queue. wordmark.js has their sizes, and the version's colours.
//
// This also reads the cards, the watch and the routines, running and ended, of
// the repo you are in, for the other sections. The repo is that of the terminal
// you are in, or else of another one in the space, or else of the space's own
// folder. But when that is the folder of a hive space with several repos, it can
// decide first, for all of them. cards.ts says when, and takes the last folder
// that it is given as the space's own, so that one always comes last, also when
// it is empty or there already. cards.ts works out how each card stands, with hive's own code, and reads
// the version, and whether this computer's dispatcher and notifier run. Those
// three are of no repo, so they are read also where the cards can't be. A new read
// is also what can end the pick of a card in hive-v3, as card-pick.js says.
//
// The layout hive has this mod fourteen times: for the word, the Agents section, which agents.js draws, the section of
// Dependencies and Issues, which issues-section.js draws with the two lists of issues.js, the two parts of the Chat section, which chat.js draws, the Tests section,
// which tests.js draws, the Services section, which services.js draws, the
// Usage section, which limits.js draws, the Dashboard, which dashboard.js draws, the All spaces
// view, which all-spaces.js draws, the Routines tab, which
// routineview.js draws, the Hive view, which
// pixel.js draws, and the row of tabs and icons that switches between those four and your terminals, which views.js draws.
// The Dashboard has a word there, the All spaces view has nothing there, and the others an icon.
// Under the sidebar and the body is the bar along the bottom, which bar.js draws, and which
// the word's view also applies as Herdr starts, shown or hidden, as the settings chose.
//
// In Vibe, Chat is alone in the middle column, beside the sidebar. A column at the
// far right has Agents over the section that shows Dependencies or Issues, picked by
// its two pills, each with a search box of its own. V3 has only the second of them,
// with a third pill there, Agents, for the cards.
//
// The layout hive-v3 has no sidebar, and the word is only a small picture in its
// head row, which views.js draws. The word's view is there as
// the part `reader`, the 80 pixels at the left of the head row that are left free
// for the window's own buttons. It reads and applies all that it does in the
// sidebar, and draws only the row's background. It also reads the limits of the
// Claude accounts every 2 minutes, as the Usage section does elsewhere, for the
// settings, the bar and the head row's counts, which views.js draws, and every 15
// seconds what is rented, for two of those counts, as head-rented.js says. As it starts, it
// clears the cards, the limits and what was rented that Herdr kept from its last run. The part `needs` is the tile
// Needs you there, which needs.js draws, and `ask`, `stuck` and `stands` are the dialogs that a click on one of its
// rows opens, which ask-dialog.js, stuck-dialog.js and stands-dialog.js draw and Herdr shows as this mod once more. The part `test-runs` is the
// tile Test runs, which runs-tile.js draws, `balance` is the tile Test balance, which
// balance.js draws and reads for, `mac` is the tile This Mac, which mac-tile.js
// draws and reads for, and `services-tile` is the tile Services, which
// services-tile.js draws. Needs you and Chat are at the left of every view, and the
// others of those tiles and the issues are its view Overview. The
// switch in its head row, which views.js draws as the rest of that row, shows the
// view Cards in the place of Overview, with the parts `pipeline`, `card-timeline` and `flow`,
// which pipeline-tile.js, card-timeline-tile.js and flow-tile.js draw, the first
// and the last of which also read for their own while Cards shows,
// or the view Compute, with the parts `fleet`, `autoscaler` and
// `scaling-trends`, which fleet-tile.js, autoscaler-tile.js and scaling-tile.js draw,
// each of which also reads for its own while Compute shows,
// or the view Settings, with the part `settings-space`, which settings-space-tile.js draws with what space.js has of the space you are in,
// `settings`, the tiles Linear, Bottom bar, Claude and Notifications, which settings.js draws,
// and under them `settings-factory`, the tile Factory, which factory-tile.js draws from what the tile Space read,
// or the view Routines, with the part `routines` that Vibe has too, which routineview.js draws there as a tile.
// The part `space-menu` is in no layout: Herdr shows it as a dialog too, the menu of
// the space selector of the head row, which space-menu.js draws. So is `level-menu`, the
// menu of the Scaler dropdown in the tile Test balance, which level-menu.js draws.
import { View, div, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { appHome, checking, exec, focused, panes, props, settings, spaces, theme, window } from "herdr";
import { AgentsSection } from "./agents.js";
import { AllSpacesView } from "./all-spaces.js";
import { AskDialog } from "./ask-dialog.js";
import { AutoscalerTile } from "./autoscaler-tile.js";
import { BalanceTile } from "./balance.js";
import { BarSection, applyBar } from "./bar.js";
import { beeIn } from "./bee.js";
import { lookAtPick } from "./card-pick.js";
import { CardTimelineTile } from "./card-timeline-tile.js";
import { ChatHead, NoChat } from "./chat.js";
import { Dashboard } from "./dashboard.js";
import { FactoryTile } from "./factory-tile.js";
import { FleetTile } from "./fleet-tile.js";
import { FlowTile } from "./flow-tile.js";
import { RENTED_MS, RentedReads, tellRentedTotals } from "./head-rented.js";
import { IssuesSection } from "./issues-section.js";
import { LevelMenu } from "./level-menu.js";
import { LimitsSection } from "./limits.js";
import { MacTile } from "./mac-tile.js";
import { NeedsSection } from "./needs.js";
import { PipelineTile } from "./pipeline-tile.js";
import { PixelHive, togglePixel } from "./pixel.js";
import { RoutinesView } from "./routineview.js";
import { RunsTile } from "./runs-tile.js";
import { ScalingTile } from "./scaling-tile.js";
import { tell } from "./seen.js";
import { ServicesSection } from "./services.js";
import { ServicesTile } from "./services-tile.js";
import { Settings } from "./settings.js";
import { SettingsSpaceTile } from "./settings-space-tile.js";
import { SpaceView } from "./space.js";
import { SpaceMenu } from "./space-menu.js";
import { StandsDialog } from "./stands-dialog.js";
import { StuckDialog } from "./stuck-dialog.js";
import { closeIdle } from "./tabs.js";
import { TestsSection, machines, waiting } from "./tests.js";
import { LIMITS_MS, UsageReads, tellUsage } from "./usage.js";
import { ViewsHead } from "./views.js";
import { checkedSamples } from "./samples.js"; // After the files it draws, so that they load in the order above.
import { applyLayout, isV3 } from "./layout.js";
import { GAP, SIDE, TOP, WORD, lineOf, pixelsOf, rectanglesOf } from "./wordmark.js";

const READ_MS = 5000;
/** Below this width the sidebar is folded, and there is no room for any words. */
const NARROW = 160;

/** The parts of the layout that other files draw. */
const SECTIONS = {
  agents: (cx) => new AgentsSection(cx),
  issues: (cx) => new IssuesSection(cx),
  tests: (cx) => new TestsSection(cx),
  services: () => new ServicesSection(),
  limits: (cx) => new LimitsSection(cx),
  chat: (cx) => new ChatHead(cx),
  "no-chat": () => new NoChat(),
  dashboard: (cx) => new Dashboard(cx),
  "all-spaces": (cx) => new AllSpacesView(cx),
  routines: () => new RoutinesView(),
  pixel: (cx) => new PixelHive(cx),
  views: () => new ViewsHead(),
  settings: (cx) => new Settings(cx),
  "settings-space": (cx) => new SettingsSpaceTile(cx),
  "settings-factory": () => new FactoryTile(),
  bar: (cx) => new BarSection(cx),
  needs: (cx) => new NeedsSection(cx),
  ask: (cx) => new AskDialog(cx),
  stuck: (cx) => new StuckDialog(cx),
  stands: (cx) => new StandsDialog(cx),
  "test-runs": (cx) => new RunsTile(cx),
  balance: (cx) => new BalanceTile(cx),
  mac: (cx) => new MacTile(cx),
  "services-tile": () => new ServicesTile(),
  pipeline: (cx) => new PipelineTile(cx),
  "card-timeline": () => new CardTimelineTile(),
  flow: (cx) => new FlowTile(cx),
  fleet: (cx) => new FleetTile(cx),
  autoscaler: (cx) => new AutoscalerTile(cx),
  "scaling-trends": (cx) => new ScalingTile(cx),
  "space-menu": () => new SpaceMenu(),
  "level-menu": () => new LevelMenu(),
};

/** The folders for cards.ts: those of the space's terminals, the nearest first, and then always the space's own, or "" when it has none, since cards.ts takes the last one for that. So the space's own can be there twice. */
function folders(space) {
  const active = new Map(space.tabs.map((tab) => [tab.id, tab.active]));
  // Just after you go to another space, this can still be a terminal of the old one. Nor is it a pane when you are in a chat.
  const near = focused()?.pane;
  const nearness = ({ pane, tab }) => (pane === near ? 2 : active.get(tab) ? 1 : 0);
  const here = panes().filter(({ tab }) => active.has(tab)).sort((a, b) => nearness(b) - nearness(a));
  return [...new Set(here.map(({ cwd }) => cwd).filter(Boolean)), space.folder || ""];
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
    this.wordless = props()?.part === "reader"; // In hive-v3, where it only reads.
    this.read = {};
    this.version = null; // The last one read, which a read that fails leaves as it is.
    this.told = "";
    this.busy = false;
    if (checking()) {
      this.version = "10.23.456789";
      this.agents = new AgentsSection(cx); // It has a search box, which can't be made while drawing. Nor can that of the issues, or the boxes of the settings and the tile Space.
      this.issues = new IssuesSection(cx);
      this.settings = new Settings(cx);
      this.spaceView = new SpaceView(cx); // `space` is the Herdr space that was last looked at.
      return;
    }
    applyLayout(); // Only for what an older hive hid.
    applyBar(); // As the settings chose it, which Herdr kept over a restart.
    if (this.wordless) {
      // Herdr keeps these from its last run, when they would pass for the cards and the figures now, as in the head row's counts.
      tell({});
      tellUsage(null);
      tellRentedTotals(null);
    }
    cx.timer.every(READ_MS, (cx) => this.look(cx));
    this.look(cx);
    if (!this.wordless) return;
    this.limits = new UsageReads();
    cx.timer.every(LIMITS_MS, (cx) => this.limits.look(cx, isV3(), true));
    this.limits.look(cx, isV3(), true);
    this.rented = new RentedReads();
    cx.timer.every(RENTED_MS, (cx) => this.rented.look(cx, isV3(), true));
    this.rented.look(cx, isV3(), true);
  }

  /** Reads the repo's cards and watch, and this computer's dispatcher and notifier, and tells the other sections. */
  look(cx) {
    const hidden = this.told !== "" && window()?.visible === false; // The first look is never put off.
    if (this.busy || hidden) return;
    this.busy = true;
    const space = activeSpace();
    const { repo = null, label = null, labels = [], allLabels = false, namesIn = {}, across = null, cards = [], routines, hiveSpace = null } = space?.id === this.space?.id ? this.read : {};
    this.space = space;
    cx.spawn(async (cx) => {
      let read;
      try {
        read = await readCards(space);
      } catch (error) {
        // What the last look at this space found still shows.
        read = { repo, label, labels, allLabels, namesIn, across, cards, routines, space: hiveSpace, watch: null, problem: error.message, away: Boolean(space?.machine), ...(await readRest()) };
      }
      this.busy = false;
      if (activeSpace()?.id !== space?.id) return this.look(cx); // You have gone to another space meanwhile.
      this.read = { ...read, hiveSpace: read.spaceUnsure ? null : (read.space ?? null), space: space?.id };
      this.version = read.version ?? this.version;
      // Only for cards that were read, since a failed read says nothing of what has ended.
      if (!read.problem && space && !space.machine) closeIdle(space.id, read.cards).catch(() => {});
      // A redraw draws the whole window again, so only when something here has changed.
      const now = JSON.stringify(this.read);
      if (now === this.told) return;
      this.told = now;
      tell(this.read);
      lookAtPick(this.read, cx);
      cx.notify();
    });
  }

  render(cx) {
    const t = theme();
    if (this.section === null && !checking() && activeSpace()?.id !== this.space?.id) this.look(cx);
    for (const reads of [this.limits, this.rented]) reads?.look(cx, isV3(), false); // At once when V3 is on again.
    const narrow = this.width < NARROW;
    // `herdr-app check` draws this once, and stops it after about 50 ms, with "interrupted" wherever it then is. All the
    // samples together don't fit in that, so the check runs once for each group of samples.js, which checked.js names in a
    // copy of the mod. A new samples function goes in samples.js, and each group stays under the 20,000 builder calls that
    // test/herdr/samples-size.test.ts allows. A view of their own for each section isn't drawn there, so a mistake in one would pass.
    const part = this.wordless ? div().size_full().bg(t.chrome).border_b(1).border_color(t.border) : this.section === null ? this.top(narrow) : this.section.draw(t, narrow, this.width, this.height, cx);
    return v_flex().id("hive").size_full().child(part).children(checking() ? checkedSamples(t, this) : [])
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

/** A click shows the Hive view, or puts it away. */
function word(width) {
  return div().id("word").flex_none().mt(TOP).cursor_pointer().tooltip("Watch the bees at work on your cards").on_click(togglePixel)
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

/** A bee on the line, as `lineOf` gives it. */
function beeOn(bee) {
  return beeIn(bee.picture, bee.size).absolute().left(bee.left).top(bee.top);
}
