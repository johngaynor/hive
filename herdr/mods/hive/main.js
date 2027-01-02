// Each part of the layout hive-v3 is this mod once more, under a name, and SECTIONS
// says which file draws which. The part `reader` is drawn here: the 80 pixels at the
// left of the head row that are left free for the window's own buttons, with only the
// row's background.
//
// It reads the cards, the watch and the routines, running and ended, of
// the repo you are in, for the other parts. The repo is that of the terminal
// you are in, or else of another one in the space, or else of the space's own
// folder. But when that is the folder of a hive space with several repos, it can
// decide first, for all of them. cards.ts says when, and takes the last folder
// that it is given as the space's own, so that one always comes last, also when
// it is empty or there already. cards.ts works out how each card stands, with hive's own code, and reads
// the version, and whether this computer's dispatcher, notifier and hive remote run. Those
// four are of no repo, so they are read also where the cards can't be. A new read
// is also what can end the pick of a card, as card-pick.js says. With each, it has
// chat.js end the chats that came back as a bare shell.
//
// While ALL is chosen in the space selector, it also reads the cards, the routines and the
// watches of every space on this computer at once, for what all-spaces.js names, and closes the
// idle tabs of each. That read too can end the pick of a card, by what it has of the card's own
// space. It has ALL end once another space is active.
//
// It also reads the limits of the Claude accounts every 2 minutes, for the settings, the
// bar and the head row's counts, and every 15 seconds what is rented, for two of those
// counts, as head-rented.js says. As it starts, it clears the cards, the limits and what
// was rented that Herdr kept from its last run, and shows or hides the bar along the
// bottom, which bar.js draws, as the settings chose.
//
// The part `needs` is the tile
// Needs you, which needs.js draws, and `ask`, `stuck` and `stands` are the dialogs that a click on one of its
// rows opens, which ask-dialog.js, stuck-dialog.js and stands-dialog.js draw and Herdr shows as this mod once more.
// Under it is Chat, whose two parts chat.js draws. The part `test-runs` is the
// tile Test runs, which runs-tile.js draws, `balance` is the tile Test balance, which
// balance.js draws and reads for, `mac` is the tile This Mac, which mac-tile.js
// draws and reads for, `services-tile` is the tile Services, which
// services-tile.js draws, `dev` is the tile Dev, which dev-tile.js draws from the dev
// instances that are read here with the cards, and `issues` is the section with Dependencies, Issues and Agents,
// which issues-section.js draws. Needs you and Chat are at the left of every view, and the
// others are the view Overview. The
// switch in the head row, which views.js draws as the rest of that row, shows the
// view Cards in the place of Overview, with the parts `pipeline`, `card-timeline` and `flow`,
// which pipeline-tile.js, card-timeline-tile.js and flow-tile.js draw,
// each of which also reads for its own while Cards shows,
// or the view Compute, with the parts `fleet`, `autoscaler` and
// `scaling-trends`, which fleet-tile.js, autoscaler-tile.js and scaling-tile.js draw,
// each of which also reads for its own while Compute shows,
// or the view Settings, with the part `settings-space`, which settings-space-tile.js draws with what space.js has of the space you are in,
// `settings`, the tiles Linear, Bottom bar, Claude and Notifications, which settings.js draws,
// and under them `settings-factory`, the tile Factory, which factory-tile.js draws from what the tile Space read,
// or the view Routines, with the part `routines`, which routineview.js draws as a tile.
// The view Terminal has no part of hive's: its two blocks are Herdr's own.
// The part `space-menu` isn't in the layout: Herdr shows it as a dialog too, the menu of
// the space selector of the head row, which space-menu.js draws. So is `level-menu`, the
// menu of the Scaler dropdown in the tile Test balance, which level-menu.js draws, and
// `figure-menu`, that of each dropdown in the tile Autoscaler, which figure-menu.js draws.
import { View, div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { appHome, checking, exec, focused, panes, props, settings, spaces, theme, window } from "herdr";
import { allChosen, endAll, hasEnded, seenAll, seenEach, tellAll } from "./all-spaces.js";
import { AskDialog } from "./ask-dialog.js";
import { AutoscalerTile } from "./autoscaler-tile.js";
import { BalanceTile } from "./balance.js";
import { BarSection, applyBar } from "./bar.js";
import { lookAtPick, lookAtPickIn } from "./card-pick.js";
import { CardTimelineTile } from "./card-timeline-tile.js";
import { ChatHead, NoChat, endShells } from "./chat.js";
import { DevTile } from "./dev-tile.js";
import { FactoryTile } from "./factory-tile.js";
import { FigureMenu } from "./figure-menu.js";
import { FleetTile } from "./fleet-tile.js";
import { FlowTile } from "./flow-tile.js";
import { RENTED_MS, RentedReads, tellRentedTotals } from "./head-rented.js";
import { IssuesSection } from "./issues-section.js";
import { LevelMenu } from "./level-menu.js";
import { MacTile } from "./mac-tile.js";
import { NeedsSection } from "./needs.js";
import { PipelineTile } from "./pipeline-tile.js";
import { RoutinesView } from "./routineview.js";
import { RunsTile } from "./runs-tile.js";
import { ScalingTile } from "./scaling-tile.js";
import { tell } from "./seen.js";
import { ServicesTile } from "./services-tile.js";
import { Settings } from "./settings.js";
import { SettingsSpaceTile } from "./settings-space-tile.js";
import { SpaceView } from "./space.js";
import { SpaceMenu } from "./space-menu.js";
import { StandsDialog } from "./stands-dialog.js";
import { StuckDialog } from "./stuck-dialog.js";
import { closeIdle } from "./tabs.js";
import { LIMITS_MS, UsageReads, tellUsage } from "./usage.js";
import { ViewsHead } from "./views.js";
import { checkedSamples } from "./samples.js"; // After the files it draws, so that they load in the order above.

const READ_MS = 5000;

/** The parts of the layout that other files draw, and the dialogs. */
const SECTIONS = {
  issues: (cx) => new IssuesSection(cx),
  chat: (cx) => new ChatHead(cx),
  "no-chat": () => new NoChat(),
  routines: () => new RoutinesView(),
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
  dev: (cx) => new DevTile(cx),
  pipeline: (cx) => new PipelineTile(cx),
  "card-timeline": (cx) => new CardTimelineTile(cx),
  flow: (cx) => new FlowTile(cx),
  fleet: (cx) => new FleetTile(cx),
  autoscaler: (cx) => new AutoscalerTile(cx),
  "scaling-trends": (cx) => new ScalingTile(cx),
  "space-menu": () => new SpaceMenu(),
  "level-menu": () => new LevelMenu(),
  "figure-menu": () => new FigureMenu(),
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

/** What is of no repo: the version, the dispatcher, the notifier and hive remote, or why those couldn't be read. */
async function readRest() {
  try {
    const { version, dispatcher, notifier, remote } = await readIn([]);
    return { version, dispatcher, notifier, remote };
  } catch (error) {
    const unread = { problem: error.message };
    return { dispatcher: unread, notifier: unread, remote: unread };
  }
}

/** The cards, the routines and the watches of all these spaces at once, in the form that seenAll of all-spaces.js has. With none of them, nothing is read. */
async function readAll(all) {
  if (all.length === 0) return { groups: [], repos: [], cards: [], reads: [], unread: [], teamsUnread: [], routines: { running: [], ended: [], can: [], start: null, unread: [] }, watches: [], did: [], didUnread: [] };
  const { groups, repos, cards, reads, unread, teamsUnread, routines, watches, did, didUnread } = await readIn(all.flatMap((space) => ["--group", space.id, ...folders(space)]));
  return { groups, repos, cards, reads, unread, teamsUnread, routines, watches, did, didUnread };
}

/** The main folders of the repos whose cards were read, by what `seen` or `seenIn` gives. */
const mainsOf = ({ repo, repos }) => (repo ? [repo] : (repos ?? []).map(({ folder }) => folder));

/** What cards.ts prints, given `args`, which are folders, or groups of them. */
async function readIn(args) {
  const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/cards.ts`, ...args]);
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
    this.told = "";
    this.busy = false;
    this.busyAll = false;
    if (checking()) {
      this.issues = new IssuesSection(cx); // It has a search box, which can't be made while drawing. Nor can the boxes of the settings and the tile Space.
      this.settings = new Settings(cx);
      this.spaceView = new SpaceView(cx); // `space` is the Herdr space that was last looked at.
      this.combFocus = cx.focus_handle(); // Nor can what gives the comb of the tile Needs you the keys.
      return;
    }
    applyBar(); // As the settings chose it, which Herdr kept over a restart.
    // Herdr keeps these from its last run, when they would pass for the cards and the figures now, as in the head row's counts.
    tell({});
    tellAll(null);
    tellUsage(null);
    tellRentedTotals(null);
    const look = (cx) => {
      this.look(cx);
      this.lookAll(cx);
    };
    cx.timer.every(READ_MS, look);
    look(cx);
    for (const [reads, ms] of [[new UsageReads(), LIMITS_MS], [new RentedReads(), RENTED_MS]]) {
      cx.timer.every(ms, (cx) => reads.read(cx));
      reads.read(cx);
    }
  }

  /** Has the chats that came back as a bare shell ended, reads the repo's cards and watch, and this computer's dispatcher, notifier and hive remote, and tells the other parts. */
  look(cx) {
    // Before all that can put the look off, or ALL would be back once its space is active again. In a spawn, as this can be called while drawing.
    if (hasEnded()) {
      cx.spawn(async () => {
        if (hasEnded()) endAll();
      });
    }
    const hidden = this.told !== "" && window()?.visible === false; // The first look is never put off.
    if (hidden) return;
    endShells().catch(() => {}); // Whatever becomes of the reads of the cards, also of one that never ends, as the chats of every space are looked at.
    if (this.busy) return;
    this.busy = true;
    const space = activeSpace();
    const { repo = null, label = null, labels = [], allLabels = false, namesIn = {}, across = null, cards = [], routines, dev, hiveSpace = null } = space?.id === this.space?.id ? this.read : {};
    this.space = space;
    cx.spawn(async (cx) => {
      let read;
      try {
        read = await readCards(space);
      } catch (error) {
        // What the last look at this space found still shows.
        read = { repo, label, labels, allLabels, namesIn, across, cards, routines, dev, space: hiveSpace, watch: null, problem: error.message, away: Boolean(space?.machine), ...(await readRest()) };
      }
      this.busy = false;
      if (activeSpace()?.id !== space?.id) return this.look(cx); // You have gone to another space meanwhile.
      this.read = { ...read, hiveSpace: read.spaceUnsure ? null : (read.space ?? null), space: space?.id };
      // Only for cards that were read, since a failed read says nothing of what has ended. With ALL chosen, lookAll does it for each space.
      if (!read.problem && space && !space.machine && !allChosen()) closeIdle(space.id, read.cards, mainsOf(read)).catch(() => {});
      // A redraw draws the whole window again, so only when something here has changed.
      const now = JSON.stringify(this.read);
      if (now === this.told) return;
      this.told = now;
      tell(this.read);
      lookAtPick(this.read, cx);
      cx.notify();
    });
  }

  /** While ALL is chosen, reads the cards and the routines of every space on this computer, tells the parts that list them, ends the pick of a card that is over, and closes the idle tabs of each space that was read. */
  lookAll(cx) {
    if (this.busyAll || !allChosen()) return;
    if (seenAll() !== null && window()?.visible === false) return; // The first look is never put off.
    this.busyAll = true;
    const here = spaces().filter(({ machine }) => !machine);
    const names = Object.fromEntries(here.map(({ id, name }) => [id, name]));
    const away = spaces().filter(({ machine }) => machine).map(({ name }) => name);
    cx.spawn(async (cx) => {
      let read;
      try {
        read = { ...(await readAll(here)), names, away };
      } catch (error) {
        const before = seenAll() ?? {};
        read = { ...before, names: { ...before.names, ...names }, away, problem: error.message }; // What the last look found still shows.
      }
      this.busyAll = false;
      if (!allChosen()) return;
      tellAll(read);
      const each = seenEach(); // Taken before the first tab is closed, as ALL can end meanwhile.
      lookAtPickIn(each, cx);
      cx.notify();
      if (read.problem !== undefined) return;
      // One after another, since closeIdle does nothing while it is at work already.
      for (const at of each) await closeIdle(at.space, at.cards, mainsOf(at)).catch(() => {});
    });
  }

  render(cx) {
    const t = theme();
    if (this.section === null && !checking()) {
      if (activeSpace()?.id !== this.space?.id) this.look(cx);
      if (allChosen() && seenAll() === null) this.lookAll(cx); // It has just been chosen.
    }
    // `herdr-app check` draws this once, and stops it after about 50 ms, with "interrupted" wherever it then is. All the
    // samples together don't fit in that, so the check runs once for each group of samples.js, which checked.js names in a
    // copy of the mod. A new samples function goes in samples.js, and each group stays under the 20,000 builder calls that
    // test/herdr/samples-size.test.ts allows. A view of their own for each section isn't drawn there, so a mistake in one would pass.
    const part = this.section === null ? div().size_full().bg(t.chrome).border_b(1).border_color(t.border) : this.section.draw(t, false, this.width, this.height, cx);
    return v_flex().id("hive").size_full().child(part).children(checking() ? checkedSamples(t, this) : [])
      .on_size_change(({ width, height }, cx) => {
        this.width = width / settings().zoom;
        this.height = height / settings().zoom;
        cx.notify();
      });
  }
}
