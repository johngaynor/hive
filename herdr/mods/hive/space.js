// What the tile Space of V3's view Settings has under its title, which
// settings-space-tile.js draws: the hive space that you are in, in four sections. Space has its name,
// its label in Linear, its folder and whether it has a CLAUDE.md. Factory has the
// factory that its cards go through, or in red why none starts, and then each
// factory that the space can name, its own first and then its repos', with whose it
// is, a mark on the one in use, and what is wrong with one that can't be used. One
// that isn't in use and can be has a button Use. One of the space's own that is behind
// the shared repo that it imports says so, with a button Update. A click on the row itself has the
// tile Factory, which factory-tile.js draws, draw that factory, and the row of the
// one that it draws is lit. Repos has
// each link in the space's repos/: its name, its label in Linear when the space has
// several repos, its Linear team, whether a watch runs for it, and its main folder,
// or in red why it can't be used, with a button Remove. The row itself takes no
// click. space.ts leaves out a link whose name starts with a dot when it
// leads to no repo. Under them is a box for a repo's main folder, and a button Add.
// Designs has a box for each kind of design, with the link on claude.ai that the
// space names for it, and a button Set, and says when its files were saved from
// there, or in red why they, or the space's hive.yaml, can't be read or used. A
// kind with a link has a button Remove.
//
// space.ts reads it with hive's own code, each time Settings comes to show, every few
// seconds while it shows, whichever of its sections does, and at once in another space.
// Nothing is read while another view shows, though Herdr may draw the tile then. space.ts is given
// the name of the space of the repo you are in, as space-chat.js has it,
// and the folder of the Herdr space, which it goes by when there is no such name. This works out nothing about spaces. It only
// says which one to read, and draws what that says. A name, a folder or a link that
// has a control character comes twice from there: as it is, which goes back to a
// script, and with a sign for it, such as `shownName`, which is drawn. space-read.js has which one that
// is, and shares what was read, and which factory was clicked, with the tile Factory.
//
// Add has repo.ts say what adding the repo would change, and shows that under the
// box: a look, with Apply, which has repo.ts make that change, and Cancel. Remove
// on a repo does the same for taking it out, with the look under the row. Use does
// it for having the space's hive.yaml name its row's factory, Set for having it name
// the link in its row's box, Remove on a design for taking its link out of there, and
// Update for moving the space's own factories to the newest commit of what they import,
// all four with space-set.ts in place of repo.ts. Only the look of Update asks GitHub,
// and its Apply writes only the lines that the look showed. Only one look is open at a time.
// The tile then reads the space again at once. Why hive refuses shows in the look's
// place. Going to another view, or to another space, closes the look. To check a
// factory can take a while, so a look of space-set.ts can be cancelled, or another
// one opened, before it has its lines.
//
// A read puts a design's new link in its box, but not over what is typed there. The
// links of another space go in the boxes whatever they hold.
//
// What main.js last read can still be of the Herdr space before, so until it has
// looked at this one, the tile says Looking…. A read that fails says why in red,
// over what the tile showed last, but only in the same Herdr space.
//
// While ALL is chosen in the space selector, there is only a line that says to choose
// a space, and no read starts. Choosing ALL closes the look, as going to another space
// does, and a change that is being made goes on. Once ALL ends, the space is read at once.
//
// At the end of Space's head is Change…, or Fix in chat when something is wrong with
// its factory, and with no space there is New space…: the buttons that start a chat,
// which space-chat.js draws. Chat is at the left of every view of V3, so Settings
// goes on showing.
import { div } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import { checking, window } from "herdr";
import { ALL, CHOOSE_SPACE, allChosen } from "./all-spaces.js";
import { panel } from "./boxes.js";
import { BLINK_MS, button } from "./dropdown.js";
import { ChatStarter, changeButton, fixButton, newSpaceButton } from "./space-chat.js";
import { ELSEWHERE, LOOKING, NO_SPACE, click, clicked, clickedIn, factoryDrawn, knownHere, saidBy, tellSpaceRead, unreadLine, where } from "./space-read.js";
import { tag } from "./switch.js";
import { asks, v3Shows } from "./v3-view.js";
import { ONE_UNREAD, spaceWatch } from "./watching.js";

/** The view that the tile is in, among those of v3-view.js. */
const VIEW = "settings";
/** What the ids of all that it draws start with. */
const ID = "space";
const READ_MS = 5000;
const HAS_CLAUDE_MD = "Has a CLAUDE.md, which each step of its cards is given";
const NO_CLAUDE_MD = "Has no CLAUDE.md";
const NO_REPOS = "No repos.";
const NO_TEAM = "no team";
const NEEDS_LABEL = "Each Linear issue then needs the label of its repo to start from Todo:";
const ONLY_LINK = "Only the link goes, never the repo itself. Its cards under way go on.";
const NO_REPO_LEFT = "No card of the space starts until it has a repo again.";
const NOTHING_CHANGED = "Nothing was changed.";
const START_AGAIN = "A running hive watch of these repos has to be started again.";
const FACTORY_SET = "Cards under way keep the factory that they started with.";
const BEHIND = "A shared repo that it imports had another newest commit when hive last asked GitHub"; // hive has no history to tell which of two commits is older.
/** What a design's row says after its link was set, and after it was taken out. */
const DESIGN_SAYS = {
  set: "Cards under way keep their copy. New worktrees get no copy until the design is saved again.",
  out: "Cards under way keep their copy.",
};
/** The kinds of design that hive knows, each with a box for its link. */
const KINDS = ["system", "prototypes"];
/** How long space-set.ts gets, in milliseconds. To check a factory, it may fetch what that imports. Herdr's own limit would end it at 30 seconds. */
const SET_MS = 120_000;
/** How changing the space stands at first: no look open, no script that runs, for no row of a repo, a factory or a design, whose square is `faint` for half of each blink, and no repo, no factory and no design changed yet. */
const AT_REST = { look: null, busy: null, at: null, factory: null, update: null, design: null, faint: false, changed: false, used: null, designs: {} };
// A factory's, a repo's or a design's row, as the design system's CardRow has one: `row-height` high at least, with
// `radius-control` corners and `space-2_5` between its parts. A factory's opens, so its name is `ui` in `fg-1`. The
// others don't, so theirs is in `fg-2`. The words are `ui-sm-semibold` and the lines under it `ui-xs`, and a design's
// state `ui-sm` in `fg-3`.
const ROW_HEIGHT = 36;
const RADIUS_CONTROL = 6;
const ROW_GAP = 10;
// Several tags in a row, as the design system has them: `space-1_5` between them, and `space-0_5` between their lines.
const TAG_GAP = 6;
const TAG_LINE_GAP = 2;
/** How far in what is under a factory's name starts, which is under the name itself. */
const UNDER_NAME = 20;

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
const factory = (name, whose, more = {}) => ({ name, whose, folder: `/Users/you/${whose}/factories/${name}`, used: false, ...more });
const TWO = [factory("default", "space", { used: true }), factory("docs", "space")];
const [ON, OFF, UNKNOWN] = ONE_UNREAD;
const ONE_REPO = [{ name: "api", main: "/Users/you/code/api", team: "LAB", watch: ON }];
const REPOS = [
  { ...ONE_REPO[0], label: "Repo/api" },
  { name: "docs", main: "/Users/you/code/docs", team: null, teamProblem: "git doesn't know origin's default branch in /Users/you/code/docs. Run there: git fetch origin && git remote set-head origin --auto", watch: UNKNOWN, label: "Repo/docs" },
  { name: "web", main: "/Users/you/code/web", team: null, watch: OFF, label: "Repo/web" },
];
const BROKEN_LINKS = [...ONE_REPO, { name: "gone", problem: "It leads to /Users/you/code/gone, which isn't there" }, { name: "old", main: "/Users/you/code/old", problem: "fatal: not a git repository (or any of the parent directories): .git" }];
const LINK = "https://claude.ai/code/artifact/00000000-0000-4000-8000-000000000000";
const API = {
  name: "api", folder: "/Users/you/.hive/spaces/api", label: "Space/api", claudeMd: true, uses: "the space api's factory default", factories: [...TWO, factory("small", "repo", { repo: "api" })], repos: REPOS,
  designs: [{ kind: "system", link: `${LINK}?with=${"a-long-end-".repeat(8)}`, saved: "2026-12-19 16:46 UTC" }, { kind: "prototypes", link: LINK }],
};
const UNNAMED = { ...API, designs: [{ kind: "system" }, { kind: "prototypes" }] };
const NOT_FOR = [{ name: "docs", why: "/Users/you/.hive/spaces/api/factories/small is for acme/api, not for acme/docs" }, { name: "web", why: "/Users/you/.hive/spaces/api/factories/small is for acme/api, not for the repo in /Users/you/code/web, which has no remote on GitHub" }];
const UNREADABLE = { ...API, notFor: NOT_FOR, designs: [{ kind: "system", link: LINK, problem: "EACCES: permission denied, scandir '/Users/you/.hive/spaces/api/design/system'" }, { kind: "prototypes", link: LINK }] };
const BROKEN = {
  repos: BROKEN_LINKS, notFor: NOT_FOR.slice(0, 1),
  name: "web", folder: "/Users/you/.hive/spaces/web", label: "Space/web", claudeMd: false,
  problem: "/Users/you/.hive/spaces/web/hive.yaml names the factory nosuch, which the space doesn't have",
  factories: [factory("small", "space", { problems: ["factory.yaml: name: isn't a string", "steps.build: names the agent nosuch, which isn't there"] }), ...TWO.map((each) => ({ ...each, used: false }))],
  designsProblem: "/Users/you/.hive/spaces/web/hive.yaml can't be used:\n- hive doesn't know the design logo, only system and prototypes\nPut it right there. hive reads it again each time.",
};
const UNREAD = "hive can't read your spaces: EACCES: permission denied, scandir '/Users/you/.hive/spaces'";
const MADE = { hiveYaml: { removed: [], added: [] }, links: { made: [{ link: "repos/shop", to: "/Users/you/code/shop" }], removed: [] } };
const LOOK = { space: "api", folder: "~/code/shop", change: { ...MADE, repoLabels: ["Repo/api", "Repo/docs", "Repo/shop", "Repo/web"] } };
const EVERY_CHANGE = { ...LOOK, change: { links: { ...MADE.links, removed: [{ link: "repos/old", to: `/Users/you/code/${"a-long-folder-".repeat(12)}` }] }, hiveYaml: { removed: ["factory: small"], added: ["factory: default"] } } };
const REFUSED = { ...LOOK, why: "The repo of the space api can't be changed, since the repo /Users/you/code/shop is in the space web already, and no card starts in a repo that is in more than one:\n  /Users/you/.hive/spaces/web" };
const GOES = { space: "api", link: "docs", change: { hiveYaml: MADE.hiveYaml, links: { made: [], removed: [{ link: "repos/docs", to: "/Users/you/code/docs" }] } } };
const NOT_OUT = { space: "api", link: "docs", why: "The repo of the space api can't be taken out, since \"docs\" is the name of no link in its repos.\nThe links in it:\n  repos/api → /Users/you/code/api" };
// API with less around what a sample is there for, since one check may draw no more than test/herdr/samples-size.test.ts says.
const SMALLER = { ...UNNAMED, repos: ONE_REPO };
const FACTORIES_ONLY = { ...UNNAMED, repos: [] };
const DOCS = "space:docs";
const USES = { space: "api", factory: DOCS, change: { hiveYaml: { removed: ["factory: default # for now"], added: ["factory: space:docs # for now"] }, links: { made: [], removed: [] } } };
const NOT_USED = { space: "api", factory: DOCS, why: "The factory of the space api can't be set, since space:docs is no factory that it can name: a hive.yaml that says factory: space:docs names the factory space:docs, but the space has no factory docs.\nThe space's own factories, in /Users/you/.hive/spaces/api/factories: default" };
const DESIGNS_ONLY = { ...FACTORIES_ONLY, factories: TWO.slice(0, 1), designs: [{ kind: "system", link: LINK, saved: "2026-12-19 16:46 UTC" }, { kind: "prototypes", link: LINK }] };
const NO_LINK = { space: "api", design: "system", change: { hiveYaml: { removed: [`  system: ${LINK} # the look`], added: [] }, links: { made: [], removed: [] } } };
const NOT_NAMED = { space: "api", design: "system", why: "The space api names no system design, so nothing was written." };
const MOVED = "https://claude.ai/code/artifact/11111111-1111-4111-8111-111111111111";
const NEW_LINK = { space: "api", design: "system", to: MOVED, change: { hiveYaml: { removed: [`  system: ${LINK} # the look`], added: [`  system: ${MOVED} # the look`] }, links: { made: [], removed: [] } } };
const NOT_A_LINK = { space: "api", design: "system", to: "https://example.com/design", why: "The system design of the space api can't be set, since design system has to be one https://claude.ai/ link with artifact in its path, not \"https://example.com/design\"." };
const OURS = "space:small";
const LATE = { ...FACTORIES_ONLY, uses: "the space api's factory small", factories: [factory("small", "space", { used: true, behind: true }), factory("web", "space", { behind: true }), factory("old", "space", { behind: true, problems: ["steps.build: names the agent nosuch, which isn't there"] }), TWO[1]] };
const moved = (name) => ({ file: `factories/${name}/imports/base.yaml`, repo: "acme/factories", to: "b".repeat(40), removed: [`source: acme/factories@${"a".repeat(40)} # the shared one`], added: [`source: acme/factories@${"b".repeat(40)} # the shared one`, "automations: { include: [update-readme] }"] });
const UPDATES = { space: "api", update: OURS, change: { hiveYaml: { removed: [], added: [] }, links: { made: [], removed: [] }, imports: [moved("small"), moved("web")] } };
const NOT_MOVED = { space: "api", update: OURS, why: "The space api can't be updated, since GitHub couldn't be asked for the newest commit of acme/factories: Could not resolve host: github.com" };
// Each is what the tile knows, the Herdr space's folder and whether that is on another computer, why the last chat couldn't start, if so, and how changing the space stands, where that isn't as at first.
const SAMPLES = [
  [{}],
  [{ space: API }],
  [{ space: UNNAMED }],
  [{ space: UNREADABLE }],
  [{ space: BROKEN }],
  [{ space: null }],
  [{ problem: UNREAD }],
  [{ problem: UNREAD, space: API }],
  [{ problem: ELSEWHERE }, { folder: null, away: true }],
  [{ space: null }, { folder: null, away: false }],
  [{ space: API }, undefined, "Couldn't start a chat: no room"],
  [{ space: { ...API, repos: ONE_REPO } }],
  [{ space: { ...API, repos: [] } }],
  [{ space: { ...API, repos: [], reposProblem: "EACCES: permission denied, scandir '/Users/you/.hive/spaces/api/repos'" } }],
  [{ space: FACTORIES_ONLY }, undefined, undefined, { busy: "look", factory: DOCS }],
  [{ space: FACTORIES_ONLY }, undefined, undefined, { look: USES }],
  [{ space: FACTORIES_ONLY }, undefined, undefined, { look: USES, busy: "apply", factory: DOCS }],
  [{ space: FACTORIES_ONLY }, undefined, undefined, { look: NOT_USED }],
  [{ space: { ...FACTORIES_ONLY, factories: TWO.slice(0, 1) } }, undefined, undefined, { look: { ...NOT_USED, why: "node ended with 137", unsure: true } }],
  [{ space: { ...FACTORIES_ONLY, uses: "the space api's factory docs", factories: API.factories.map((each) => ({ ...each, used: each.name === "docs" })) } }, undefined, undefined, { used: DOCS }],
  [{ space: DESIGNS_ONLY }, undefined, undefined, { busy: "look", design: "system" }],
  [{ space: DESIGNS_ONLY }, undefined, undefined, { look: NO_LINK }],
  [{ space: DESIGNS_ONLY }, undefined, undefined, { look: NO_LINK, busy: "apply", design: "system" }],
  [{ space: DESIGNS_ONLY }, undefined, undefined, { look: NOT_NAMED }],
  [{ space: { ...DESIGNS_ONLY, designs: undefined, designsProblem: BROKEN.designsProblem } }, undefined, undefined, { look: NOT_NAMED }],
  [{ space: { ...DESIGNS_ONLY, designs: [{ kind: "system" }, DESIGNS_ONLY.designs[1]] } }, undefined, undefined, { designs: { system: "out" } }],
  [{ space: DESIGNS_ONLY }, undefined, undefined, { look: NEW_LINK }],
  [{ space: DESIGNS_ONLY }, undefined, undefined, { look: NEW_LINK, busy: "apply", design: "system" }],
  [{ space: DESIGNS_ONLY }, undefined, undefined, { look: NOT_A_LINK }],
  [{ space: { ...DESIGNS_ONLY, designs: [{ kind: "system", link: MOVED }, DESIGNS_ONLY.designs[1]] } }, undefined, undefined, { designs: { system: "set" } }],
];
/** The same for adding a repo and taking one out, in a group of their own in samples.js, since all of them are too many for one check. */
const REPO_SAMPLES = [
  [{ space: API }, undefined, undefined, { busy: "look" }],
  [{ space: API }, undefined, undefined, { look: LOOK }],
  [{ space: API }, undefined, undefined, { look: LOOK, busy: "apply", faint: true }],
  [{ space: API }, undefined, undefined, { look: EVERY_CHANGE }],
  [{ space: SMALLER }, undefined, undefined, { look: REFUSED }],
  [{ space: SMALLER }, undefined, undefined, { look: { ...LOOK, why: "EIO: i/o error, symlink", unsure: true } }],
  [{ space: SMALLER }, undefined, undefined, { changed: true }],
  [{ space: API }, undefined, undefined, { busy: "look", at: "docs" }],
  [{ space: { ...API, repos: BROKEN_LINKS } }, undefined, undefined, { look: { ...GOES, link: "old" } }],
  [{ space: API }, undefined, undefined, { look: { ...GOES, change: { ...GOES.change, repoLabels: ["Repo/api", "Repo/web"] } } }],
  [{ space: { ...API, repos: ONE_REPO } }, undefined, undefined, { look: { ...GOES, link: "api", change: { ...GOES.change, noRepoLeft: true } }, busy: "apply" }],
  [{ space: API }, undefined, undefined, { look: NOT_OUT }],
  [{ space: { ...API, repos: ONE_REPO } }, undefined, undefined, { look: NOT_OUT }],
];
/** The same for factories that are behind, and for updating them. */
const UPDATE_SAMPLES = [
  [{ space: LATE }],
  [{ space: LATE }, undefined, undefined, { busy: "look", update: OURS }],
  [{ space: LATE }, undefined, undefined, { look: UPDATES }],
  [{ space: LATE }, undefined, undefined, { look: UPDATES, busy: "apply", update: OURS }],
  [{ space: LATE }, undefined, undefined, { look: NOT_MOVED }],
  [{ space: FACTORIES_ONLY }, undefined, undefined, { look: { ...NOT_MOVED, update: "space:gone" } }],
  [{ space: FACTORIES_ONLY }, undefined, undefined, { used: OURS }],
];

/** The folder that Add takes what is `typed` for, or null when that is blank, and Add does nothing. */
export function folderIn(typed) {
  return typed.trim() || null;
}

/** The link that Set takes what is `typed` in a design's box for, or null when that is blank or the `link` that is set, if one is, and Set does nothing. */
export function linkIn(typed, link) {
  const to = typed.trim();
  return to === "" || to === link ? null : to;
}

/** What hive says of the change that `of` names, by its space and the folder, the link, the factory, the `update` with the import files that its look gave, as the JSON `shown`, or the kind of the design with the link `to` set for it, if any, as it makes it when `applies`, and otherwise only looks at it. */
function saidOf({ space, folder, link, factory, update, shown, design, to }, applies) {
  const verb = applies ? "apply" : "look";
  if (update !== undefined) return saidBy("space-set.ts", [verb, "update", space, ...(applies ? [shown] : [])], { timeout: SET_MS });
  if (factory !== undefined) return saidBy("space-set.ts", [verb, "factory", space, factory], { timeout: SET_MS });
  if (design !== undefined) return saidBy("space-set.ts", [verb, "design", space, design, ...(to === undefined ? ["remove"] : ["set", to])], { timeout: SET_MS });
  return saidBy("repo.ts", [space, ...(link === undefined ? [folder] : ["--remove", link]), ...(applies ? ["--apply"] : [])]);
}

/** Whether a script runs that keeps every button of a change from taking a click: any but one that only looks at a factory, an update or a design. */
const waitsFor = ({ busy, factory, update, design }) => busy === "apply" || (busy === "look" && factory === null && update === null && design === null);

export class SpaceView {
  /** What the last read that worked said, as `space`, why the last one failed, as `problem`, if it did, and the id of the Herdr space that both are of, as `of`. */
  known = {};
  /** The Herdr space and what space.ts was given at the last read, to read again at once when that changes. */
  read = "";
  busy = false;
  /** Whether Settings showed when last looked, and how often a view of V3 had been asked for by then. */
  open = false;
  asks = 0;
  /** Whether Settings came to show or ALL ended, and the space wasn't read since. */
  due = false;
  chats = new ChatStarter();
  /**
   * How changing the space stands: the `look` that is open, or null, how repo.ts or space-set.ts runs, as `busy`, "look" for
   * a dry run or "apply", or null, the name of the link that it was last run to take out, as `at`, or null for Add, the
   * `factory` that it runs for, such as space:docs, or null, the factory in whose row Update was clicked that it runs for, as
   * `update`, or null, the kind of the `design` that it runs for, or null, whether the
   * square of the button at work is `faint`, whether a repo was added or taken out since the tile was opened, as `changed`,
   * the factory that was last set or updated since then, as `used`, or null, and what was last done since then to the link of each kind
   * of design that was changed, "set" or "out", as `designs`. A look has the `space` and the `folder` to add, the name of
   * the `link` to take out, the `factory` to use, the one whose row has the `update` or the kind of the `design` to set the link `to` for, or to take out when
   * it has none, that the script was given, and the `change` that it gave, or `why` it gave none, and whether that leaves
   * it `unsure` that nothing was changed.
   */
  edit = AT_REST;
  /** The id of the Herdr space that `edit` is of, or that of ALL while that is chosen. */
  editOf = null;
  /** How often `edit` was put back to rest. What a script says that began before the last time isn't shown. */
  rests = 0;
  /** How often a script was run, or one that looks at a factory or a design was given up. What one says that isn't the last is dropped. */
  runs = 0;
  /** How many changes have ended. A read that began before the last of them did may have the old repos, factory or designs. */
  changes = 0;
  /** What the tile last put in each design's box, by its kind, which it puts a newly read link in place of, but not what was typed. */
  linkFilled = Object.fromEntries(KINDS.map((kind) => [kind, ""]));

  constructor(cx) {
    this.box = InputState.new({ placeholder: "Main folder of a repo" }); // It can't be made while drawing. Nor can those of the designs.
    this.linkBoxes = Object.fromEntries(KINDS.map((kind) => [kind, InputState.new({ placeholder: "Link of an artifact on claude.ai" })]));
    if (checking()) {
      this.linkBoxes.system.set_value(LINK); // So that the samples have a box with a link and an empty one.
      return;
    }
    tellSpaceRead(null); // Herdr keeps both over a restart.
    click(null);
    for (const box of Object.values(this.linkBoxes)) box.on("change", (_event, cx) => cx.notify()); // Whether Set takes a click goes by its text.
    cx.timer.every(READ_MS, (cx) => {
      this.note();
      this.look(cx);
    });
    cx.timer.every(BLINK_MS, (cx) => this.blink(cx));
  }

  /** What `herdr-app check` draws: the tile for each of SAMPLES. */
  samples(t) {
    return this.drawnOf(t, "space-sample", SAMPLES);
  }

  /** What settings-space-tile.js has under the title in its own sample. */
  sample(t) {
    return page(t, "settings-space-sample-view", { space: API }, { folder: "/code/api", away: false, problem: null, change: () => {} }, this.editing(AT_REST));
  }

  /** The same with ALL chosen. */
  allSample() {
    return chooseLine("settings-space-sample-all-view");
  }

  /** As `samples`, for each of REPO_SAMPLES. */
  repoSamples(t) {
    return this.drawnOf(t, "space-repo-sample", REPO_SAMPLES);
  }

  /** As `samples`, for each of UPDATE_SAMPLES. */
  updateSamples(t) {
    return this.drawnOf(t, "space-update-sample", UPDATE_SAMPLES);
  }

  /** The tile without its title for each of `samples`, with ids that start with `id`. */
  drawnOf(t, id, samples) {
    return samples.map(([known, at = { folder: "/code/api", away: false }, problem = null, edit = {}], i) =>
      v_flex().id(`${id}-${i}`).w(720).h(known.space ? 800 : 120).flex_none().child(page(t, `${id}-${i}-view`, known, { ...at, problem, change: () => {} }, this.editing({ ...AT_REST, ...edit }))));
  }

  /** Turns the square of a button at work faint or back, only while its script runs and the tile can be seen, since a redraw draws the whole window again. */
  blink(cx) {
    if (!waitsFor(this.edit) || allChosen() || !v3Shows(VIEW) || window()?.visible === false) return;
    this.edit = { ...this.edit, faint: !this.edit.faint };
    cx.notify();
  }

  /** Notes whether Settings shows. Once it was left, also when that was only between two looks, or the tile shows another Herdr space, or ALL was chosen or ended, the look and the line after a change are gone. */
  note() {
    const open = v3Shows(VIEW);
    const came = open && (!this.open || this.asks !== asks);
    this.open = open;
    this.asks = asks;
    const id = allChosen() ? ALL.id : where().id;
    if (came || (this.editOf === ALL.id && id !== ALL.id)) this.due = true;
    if (!open || came || id !== this.editOf) this.rest();
    this.editOf = id;
  }

  /** Closes the look and drops the lines after a change, but not that a script runs that the buttons wait for. */
  rest() {
    this.giveUp();
    const { busy, at, factory, update, design } = this.edit;
    this.edit = { ...AT_REST, busy, at, factory, update, design };
    this.rests += 1;
  }

  /** Waits no more for a script that only looks at a factory, an update or a design, if one runs. */
  giveUp() {
    if (this.edit.busy === null || waitsFor(this.edit)) return;
    this.runs += 1;
    this.edit = { ...this.edit, busy: null, factory: null, update: null, design: null };
  }

  /** Looks at what adding the folder in the box to the space that shows would change. */
  lookAt(cx) {
    const folder = folderIn(this.box.value());
    if (folder !== null) this.openLook({ folder }, cx);
  }

  /** Looks at what setting the link in the box of the kind `design` would change, if it is another than the one that is set. */
  setLink(design, cx) {
    const link = this.known.space?.designs?.find(({ kind }) => kind === design)?.link;
    const to = linkIn(this.linkBoxes[design].value(), link);
    if (to !== null) this.openLook({ design, to }, cx);
  }

  /** Puts the links of the `designs` that were just read in their boxes, but not over what was typed there, unless they are of another space than before, as `moved` says. With no `designs`, as when they can't be read, the boxes of the same space stay as they are. */
  fill(designs, moved) {
    if (designs === undefined && !moved) return;
    for (const [kind, box] of Object.entries(this.linkBoxes)) {
      const link = designs?.find((each) => each.kind === kind)?.link ?? "";
      if (moved || box.value() === this.linkFilled[kind]) box.set_value(link);
      this.linkFilled[kind] = link;
    }
  }

  /** Looks at what a change to the space that shows would do, in place of a look that is open: adding the repo in `folder`, taking out the one whose link is called `link`, using `factory`, as hive.yaml names it, moving the space's own factories from the row of the one called `update`, or setting the link of the kind `design` to `to`, or taking it out when there is no `to`. With ALL chosen, it does nothing, since a click can come before the tile is drawn without its buttons. */
  openLook(what, cx) {
    const { of, space } = this.known;
    if (allChosen() || waitsFor(this.edit) || !space || of !== where().id) return;
    this.edit = { ...this.edit, look: null };
    this.run("look", { space: space.name, ...what }, cx);
  }

  /** Makes the change of the look that is open, whatever is in its box by now. With ALL chosen, it does nothing, as openLook. */
  apply(cx) {
    const { busy, look } = this.edit;
    if (allChosen() || busy !== null || look?.change === undefined) return;
    const { change, ...of } = look;
    this.run("apply", of.update === undefined ? of : { ...of, shown: JSON.stringify(change.imports) }, cx);
  }

  /** Closes the look, but not while its change is made. */
  close(cx) {
    if (waitsFor(this.edit)) return;
    this.giveUp();
    this.edit = { ...this.edit, look: null };
    cx.notify();
  }

  /** Has hive look at the change that `of` names, as saidOf takes it, or make it when `busy` is "apply", and shows what it says, unless the tile was left meanwhile, or the look closed or replaced. After "apply", it reads the space again at once. */
  run(busy, of, cx) {
    const { rests } = this;
    const { folder, link, factory, update, design, to } = of;
    const run = ++this.runs;
    this.edit = { ...this.edit, busy, at: link ?? null, factory: factory ?? null, update: update ?? null, design: design ?? null, faint: false };
    cx.notify();
    cx.spawn(async (cx) => {
      const said = await saidOf(of, busy === "apply");
      const why = said.refused ?? said.problem;
      this.note();
      if (run !== this.runs) return;
      this.edit = { ...this.edit, busy: null, factory: null, update: null, design: null, faint: false };
      if (rests === this.rests) {
        if (why !== undefined) this.edit.look = { ...of, why, unsure: busy === "apply" && said.refused === undefined };
        else if (busy === "look") this.edit.look = { ...of, change: said };
        else if (factory !== undefined || update !== undefined) this.edit = { ...this.edit, look: null, used: factory ?? update };
        else if (design !== undefined) this.edit = { ...this.edit, look: null, designs: { ...this.edit.designs, [design]: to === undefined ? "out" : "set" } };
        else this.edit = { ...this.edit, look: null, changed: true };
      }
      if (busy === "apply") {
        if (why === undefined && folder !== undefined && folderIn(this.box.value()) === folder) this.box.set_value(""); // Not over what was typed meanwhile.
        if (why === undefined && to !== undefined) {
          const typed = this.linkBoxes[design].value();
          if (typed.trim() === to) this.linkFilled[design] = typed; // So that the next read puts the link there as it is set, and any later one.
        }
        this.changes += 1;
        this.busy = false;
        this.look(cx);
      }
      cx.notify();
    });
  }

  /** What the sections Factory, Repos and Designs need to draw how changing the space stands, as `edit` has it, with whether the buttons wait for a script, as `waits`. */
  editing(edit) {
    return { ...edit, waits: waitsFor(edit), box: this.box, linkBoxes: this.linkBoxes, lookAt: (cx) => this.lookAt(cx), setLink: (design, cx) => this.setLink(design, cx), use: (factory, cx) => this.openLook({ factory }, cx), move: (update, cx) => this.openLook({ update }, cx), remove: (link, cx) => this.openLook({ link }, cx), takeOut: (design, cx) => this.openLook({ design }, cx), apply: (cx) => this.apply(cx), close: (cx) => this.close(cx) };
  }

  /** Reads the space while the tile shows it, which it doesn't with ALL chosen, one read at a time, and draws it again when it has changed. */
  look(cx) {
    if (allChosen()) return;
    const { id, ask } = where();
    if (this.busy || !this.open || ask === null || window()?.visible === false) return;
    this.busy = true;
    this.due = false;
    const key = JSON.stringify([id, ask]);
    this.read = key;
    const { changes } = this;
    cx.spawn(async (cx) => {
      const { space, problem } = await saidBy("space.ts", ask);
      if (changes !== this.changes) return; // Another read goes on in its place, or the next one is to come.
      this.busy = false;
      const now = where();
      if (JSON.stringify([now.id, now.ask]) !== key) {
        this.read = ""; // You have gone elsewhere meanwhile, so this says nothing of where you are.
        return this.look(cx);
      }
      const before = JSON.stringify(this.known);
      if (problem === undefined) {
        const other = space?.name !== this.known.space?.name;
        if (other) this.rest(); // The look is of the space that showed before.
        this.fill(space?.designs, other || this.known.of !== id);
      }
      this.known = problem === undefined ? { of: id, space } : { ...(this.known.of === id ? this.known : {}), of: id, problem };
      tellSpaceRead(this.known);
      if (problem === undefined && clickedIn(this.known, clicked()) === null) click(null); // It is gone, so it isn't drawn again unasked.
      if (JSON.stringify(this.known) !== before) cx.notify(); // A redraw draws the whole window again.
    });
  }

  /** Reads the space at once when Settings has come to show, ALL has ended or you are in another space. It is for each drawing of Settings, also while another section shows, or Herdr draws it though it doesn't show. */
  watch(cx) {
    this.note();
    if (allChosen()) return;
    const at = where();
    if (this.due || JSON.stringify([at.id, at.ask]) !== this.read) this.look(cx);
  }

  draw(t, cx) {
    this.watch(cx);
    if (allChosen()) return chooseLine(ID);
    const known = knownHere(this.known, where());
    return page(t, ID, known, this.chats.here(), this.editing(this.edit), { at: clicked(), draws: (folder, cx) => this.draws(known, folder, cx) });
  }

  /** Has the tile Factory draw the factory in `folder`, of the space that is `known`. */
  draws({ of, space }, folder, cx) {
    click({ of, space: space.name, folder });
    cx.notify();
  }
}

/** No factory clicked, and nothing that a click on one does, as the samples have it. */
const UNCLICKED = { at: null, draws: () => {} };

/** All that is under the tile's title while ALL is chosen. */
const chooseLine = (id) => div().id(id).w_full().child(CHOOSE_SPACE);

/** All that is under the tile's title with a space chosen, as high as the tile has room for, which scrolls when the sections are higher. `space` is the space as space.ts prints it, null when you are in none, or undefined before it was read, `problem` why the last read failed, if it did, `chat` what the buttons that start one need, as space-chat.js has it, `edit` what changing the space needs, as SpaceView's `editing` gives it, `at` the factory that was clicked, as space-read.js has it, and `draws` what a click on one calls with its folder. */
function page(t, id, known, chat, edit, { at, draws } = UNCLICKED) {
  const { space, problem } = known;
  const factories = { shows: factoryDrawn(known, at)?.folder ?? null, draws };
  return v_flex().id(id).w_full().flex_1().min_h(0).overflow_y_scrollbar().gap(12).text_size(12).text_color(t.muted)
    .when(problem !== undefined, (el) => el.child(div().id(`${id}-unread`).text_color(t.ansi1).child(unreadLine(problem))))
    .children(space === undefined ? (problem === undefined ? [div().child(LOOKING)] : [])
      : space === null ? [div().child(NO_SPACE), h_flex().w_full().child(newSpaceButton(t, id, chat))]
      : [spaceSection(t, id, space, chat), factorySection(t, id, space, edit, factories), reposSection(t, id, space, edit), designsSection(t, id, space, edit)])
    .when(chat.problem !== null, (el) => el.child(div().id(`${id}-chat-problem`).text_color(t.ansi1).child(chat.problem)));
}

/** The label of a section. */
const title = (text) => div().flex_1().min_w(0).font_semibold().child(text);

function spaceSection(t, id, { name, shownName = name, folder, shownFolder = folder, label, claudeMd, problem }, chat) {
  return panel(t, `${id}-about`)
    .child(h_flex().w_full().gap(8).items_center().child(title("Space"))
      .child(problem === undefined ? changeButton(t, id, folder, chat) : fixButton(t, id, folder, chat, problem)))
    .child(h_flex().w_full().flex_wrap().gap(8).items_center()
      .child(div().text_size(13).font_semibold().text_color(t.foreground).child(shownName))
      .child(tag(t, `${id}-label`, label)))
    .child(div().id(`${id}-folder`).w_full().truncate().text_color(t.dim).tooltip(shownFolder).child(shownFolder))
    .child(div().id(`${id}-claude-md`).child(claudeMd ? HAS_CLAUDE_MD : NO_CLAUDE_MD));
}

/** A factory as hive.yaml names it, with whose it is, so that one that a repo holds can be used too when the space has its own of that name. */
const named = ({ whose, name }) => `${whose}:${name}`;

/** The factory in use or why there is none, in red why each repo that its factory isn't for starts no card, the rows of the factories, and the look at one of them, under its row, or under them all when that row is gone meanwhile, so that why it couldn't be used can still be read. `shows` is the folder of the factory that the tile Factory draws, or null, and `draws` what a click on a row calls. */
function factorySection(t, id, { uses, problem, notFor = [], factories }, edit, { shows, draws }) {
  const { look } = edit;
  const reasons = [...new Set(notFor.map(({ why }) => why))]; // A repo with two links has the same one twice.
  const of = look?.factory ?? look?.update;
  const lost = of !== undefined && !factories.some((each) => named(each) === of);
  // Two repos can each hold one of a name, and hive.yaml names both alike, so what was done with that name is under the first of them alone.
  const first = (each, i) => factories.findIndex((other) => named(other) === named(each)) === i;
  const editAt = (each, i) => (first(each, i) ? edit : { ...edit, look: null, used: null, factory: null, update: null });
  return panel(t, `${id}-factories`)
    .child(title("Factory"))
    .child(problem === undefined ? div().id(`${id}-uses`).text_color(t.foreground).child(uses) : div().id(`${id}-problem`).text_color(t.ansi1).child(problem))
    .children(reasons.map((why, i) => div().id(`${id}-not-for-${i}`).text_color(t.ansi1).child(why)))
    .child(v_flex().w_full().gap(2).children(factories.map((each, i) => row(t, `${id}-factory-${i}`, each, `${id}-look`, editAt(each, i), each.folder === shows, draws))))
    .when(lost, (el) => el.child(lookPart(t, `${id}-look`, edit)));
}

/** The rows of the repos, the box that adds one, and the look that is open, when it is at a repo: under its row for a link that goes, and otherwise under the box, also when that row is gone meanwhile, so that why it couldn't be taken out can still be read. */
function reposSection(t, id, { repos, reposProblem }, edit) {
  const { look } = edit;
  const under = look?.link === undefined ? -1 : repos.findIndex(({ name }) => name === look.link);
  const opened = () => lookPart(t, `${id}-look`, edit);
  return panel(t, `${id}-repos`)
    .child(title("Repos"))
    .child(reposProblem !== undefined ? div().id(`${id}-repos-unread`).text_color(t.ansi1).child(`Couldn't read the repos: ${reposProblem}`)
      : repos.length === 0 ? div().id(`${id}-no-repos`).child(NO_REPOS)
      : v_flex().w_full().gap(2).children(repos.flatMap((each, i) => [repoRow(t, `${id}-repo-${i}`, each, edit), ...(i === under ? [div().w_full().px(8).pb(4).child(opened())] : [])])))
    .child(addRow(t, `${id}-add`, edit))
    .when(look !== null && look.factory === undefined && look.update === undefined && look.design === undefined && under === -1, (el) => el.child(opened()))
    .when(edit.changed, (el) => el.child(div().id(`${id}-changed`).child(START_AGAIN)));
}

/** A box to type in, as `field` in settings.js draws one, as wide as the room that its row has left. */
const field = (t, id, box) => h_flex().id(id).flex_1().min_w(0).h(26).pr(3).items_center().rounded(RADIUS_CONTROL).border_1().border_color(t.input)
  .child(Input.new(box).flex_1().min_w(0).h(24).px(8).text_size(12).text_color(t.foreground));

/** The box for a repo's main folder, with the button Add beside it, which takes no click while the buttons wait. */
function addRow(t, id, { box, busy, at, waits, faint, lookAt }) {
  const looks = busy === "look" && waits && at === null;
  return h_flex().w_full().gap(8).items_center()
    .child(field(t, `${id}-box`, box))
    .child(button(t, id, looks ? "Looking…" : "Add", { busy: looks, faint }, waits ? undefined : lookAt));
}

/** The look that is open: each link and each line of the space's hive.yaml, and of each import file after its name, that would change, for a repo that goes that only its link does, that no card then starts, when no repo is left, and the labels that are then needed, with Apply and Cancel, or in red why there is no such change, with Close. */
function lookPart(t, id, { look, busy, faint, apply, close }) {
  const { link: goes, change, why, unsure } = look;
  const applies = busy === "apply";
  const shut = (label) => button(t, `${id}-close`, label, { busy: false, faint }, busy === null ? close : undefined);
  const part = v_flex().id(id).w_full().gap(4);
  if (why !== undefined) {
    return part.child(div().id(`${id}-why`).text_color(t.ansi1).child(why))
      .when(!unsure, (el) => el.child(div().child(NOTHING_CHANGED)))
      .child(h_flex().child(shut("Close")));
  }
  const { links, hiveYaml, imports = [], repoLabels, noRepoLeft } = change;
  const went = ({ removed, added }) => [...removed.map((line) => `- ${line}`), ...added.map((line) => `+ ${line}`)];
  const lines = [
    ...links.made.map(({ link, to }) => `${link} → ${to}`),
    ...links.removed.map(({ link, to }) => `${link} → ${to}, removed`),
    ...went(hiveYaml),
    ...imports.flatMap((each) => [`${each.file}:`, ...went(each)]),
  ];
  return part.children(lines.map((line) => div().w_full().text_color(t.foreground).child(line)))
    .when(goes !== undefined, (el) => el.child(div().id(`${id}-only-link`).w_full().child(ONLY_LINK)))
    .when(noRepoLeft === true, (el) => el.child(div().id(`${id}-no-repo-left`).w_full().child(NO_REPO_LEFT)))
    .when(repoLabels !== undefined, (el) => el.child(div().id(`${id}-labels`).w_full().child(`${NEEDS_LABEL} ${repoLabels.join(", ")}`)))
    .child(h_flex().w_full().flex_wrap().gap(8).child(button(t, `${id}-apply`, applies ? "Applying…" : "Apply", { busy: applies, faint }, apply)).child(shut("Cancel")));
}

/** What goes under the row of `value`, which is a factory or the kind of a design, as `key` says, "factory", "update" or "design": the look at it, or that hive still looks, with Cancel, or nothing. */
function lookUnder(t, id, key, value, edit) {
  if (edit.busy === "look" && edit[key] === value) return [v_flex().id(id).w_full().gap(4).child(div().child("Looking…")).child(h_flex().child(button(t, `${id}-close`, "Cancel", { busy: false }, edit.close)))];
  return edit.look?.[key] === value ? [lookPart(t, id, edit)] : [];
}

/** A link in the space's repos/: its name, its label when it has one, its Linear team and whether its watch runs, with its main folder under them, and in red which of these can't be read, or why the link can't be used. It takes no click but on Remove at its end, which takes none while the buttons wait. */
function repoRow(t, id, { name, shownName = name, main, label, team, teamProblem, watch, problem }, { busy, at, waits, faint, remove }) {
  const usable = problem === undefined;
  const looks = busy === "look" && at === name;
  const { words, below } = usable ? spaceWatch([watch]) : { words: null, below: null };
  const red = [problem, teamProblem === undefined ? undefined : `Couldn't read the team: ${teamProblem}`, below ?? undefined].filter((line) => line !== undefined);
  // One that is wider than the room beside Remove is cut there, so it says all of it when hovered.
  const whole = (of, text) => tag(t, `${id}-${of}`, text).max_w_full().truncate().tooltip(text);
  const tags = [
    ...(label === undefined ? [] : [whole("label", label)]),
    ...(usable && teamProblem === undefined ? [whole("team", team ?? NO_TEAM)] : []),
    ...(usable && below === null ? [whole("watch", words)] : []),
  ];
  return v_flex().id(id).w_full().min_h(ROW_HEIGHT).px(8).py(4).gap(2).justify_center().rounded(RADIUS_CONTROL)
    .child(h_flex().w_full().gap(ROW_GAP).items_center()
      .child(h_flex().flex_1().min_w(0).flex_wrap().gap(ROW_GAP).items_center()
        .child(div().id(`${id}-name`).min_w(0).truncate().text_size(13).text_color(usable ? t.muted : t.ansi1).child(shownName))
        .when(tags.length > 0, (el) => el.child(h_flex().id(`${id}-tags`).min_w(0).flex_wrap().gap_x(TAG_GAP).gap_y(TAG_LINE_GAP).items_center().children(tags))))
      .child(button(t, `${id}-remove`, looks ? "Looking…" : "Remove", { busy: looks, faint }, waits ? undefined : (cx) => remove(name, cx))))
    .when(main !== undefined, (el) => el.child(div().id(`${id}-main`).w_full().truncate().text_size(11).text_color(t.dim).tooltip(main).child(main)))
    .children(red.map((line, i) => div().id(`${id}-problem-${i}`).text_size(11).text_color(t.ansi1).child(line)));
}

/** A factory: a mark when it is the one in use, its name, whose it is, whether it is behind the shared repo that it imports, at its end Update when it is, and Use when it isn't in use and can be, and under it what is wrong with it when it can't be used, the line after it was set or updated, and the look at it, with the id `lookId`. It is `lit` while the tile Factory draws it, and a click on it calls `draws` with its folder, but not one on Update or Use, which take none while the buttons wait, or on the look. */
function row(t, id, each, lookId, edit, lit, draws) {
  const { name, shownName = name, whose, repo, used, behind, problems, folder } = each;
  const { waits, use, move } = edit;
  const value = named(each);
  // Each box keeps a click from the row, also one on a dimmed button.
  const apart = (of, part) => div().id(`${id}-${of}-box`).on_click((_event, cx) => cx.stop_propagation()).child(part);
  const under = [
    ...(edit.used === value ? [div().id(`${id}-set`).child(FACTORY_SET)] : []),
    ...["factory", "update"].flatMap((key) => lookUnder(t, lookId, key, value, edit)).map((look) => apart("look", look)),
  ];
  const act = (of, label, does) => apart(of, button(t, `${id}-${of}`, label, { busy: false }, waits ? undefined : (cx) => does(value, cx))).flex_none();
  const buttons = [...(behind ? [act("update", "Update", move)] : []), ...(!used && problems === undefined ? [act("use", "Use", use)] : [])];
  return v_flex().id(id).w_full().min_h(ROW_HEIGHT).px(8).py(4).gap(2).justify_center().rounded(RADIUS_CONTROL).cursor_pointer()
    .when(lit, (el) => el.bg(t.selected)).when(!lit, (el) => el.hover((s) => s.bg(t.hover)))
    .tooltip("Draw it").on_click((_event, cx) => draws(folder, cx))
    .child(h_flex().w_full().flex_wrap().gap(ROW_GAP).items_center()
      .child(div().id(`${id}-mark`).flex_none().w(10).text_color(t.accent).when(used, (el) => el.child("●")))
      .child(div().id(`${id}-name`).min_w(0).truncate().text_size(13).text_color(t.foreground).child(shownName))
      .child(tag(t, `${id}-whose`, whose === "repo" ? `the repo ${repo}'s` : "the space's"))
      .when(used, (el) => el.child(div().id(`${id}-word`).flex_none().text_size(12).font_semibold().text_color(t.accent).child("in use")))
      .when(problems !== undefined, (el) => el.child(div().id(`${id}-unusable`).flex_none().text_size(12).font_semibold().text_color(t.ansi1).child("can't be used")))
      .when(behind === true, (el) => el.child(div().id(`${id}-behind`).flex_none().text_size(12).font_semibold().text_color(t.ansi3).tooltip(BEHIND).child("behind")))
      .when(buttons.length > 0, (el) => el.child(div().flex_1()).children(buttons)))
    .children((problems ?? []).map((problem, i) => div().id(`${id}-problem-${i}`).pl(UNDER_NAME).text_size(11).text_color(t.ansi1).child(`- ${problem}`)))
    .children(under.map((part) => div().w_full().pl(UNDER_NAME).pb(4).child(part)));
}

/** The rows of the designs, or why there are none, and then the look that is open at one of them, so that why its link couldn't be set or taken out can still be read. */
function designsSection(t, id, { designs, designsProblem }, edit) {
  return panel(t, `${id}-designs`)
    .child(title("Designs"))
    .child(designsProblem === undefined
      ? v_flex().w_full().gap(2).children(designs.map((each) => designRow(t, `${id}-design-${each.kind}`, each, `${id}-look`, edit)))
      : div().id(`${id}-designs-problem`).text_color(t.ansi1).child(designsProblem))
    .when(designsProblem !== undefined && edit.look?.design !== undefined, (el) => el.child(lookPart(t, `${id}-look`, edit)));
}

/** A design, in lines of their own, since the tile is too narrow for fewer: its kind, the box for its link, which says the whole link that the space names for it when hovered, if there is one, with Set beside it, and when its files were saved from there, if they were, with Remove at that line's end when it has a link, and under them why they can't be read, when they can't, the line after its link was set or taken out, and the look at it, with the id `lookId`. It takes no click but on the box, Set and Remove. Those two take none while the buttons wait, nor does Set while it has nothing to set. */
function designRow(t, id, { kind, link, shownLink = link, saved, problem }, lookId, edit) {
  const { waits, linkBoxes, setLink, takeOut } = edit;
  const box = linkBoxes[kind];
  const sets = !waits && linkIn(box.value(), link) !== null;
  const state = link === undefined ? "None named" : saved === undefined ? "Not saved" : `Saved ${saved}`;
  const under = [
    ...(kind in edit.designs ? [div().id(`${id}-changed`).child(DESIGN_SAYS[edit.designs[kind]])] : []),
    ...lookUnder(t, lookId, "design", kind, edit),
  ];
  return v_flex().id(id).w_full().min_h(ROW_HEIGHT).px(8).py(4).gap(2).justify_center().rounded(RADIUS_CONTROL)
    .child(div().id(`${id}-kind`).text_size(13).text_color(t.muted).child(kind))
    .child(h_flex().w_full().gap(ROW_GAP).items_center()
      .child(field(t, `${id}-box`, box).when(link !== undefined, (el) => el.tooltip(shownLink)))
      .child(button(t, `${id}-set`, "Set", { busy: false }, sets ? (cx) => setLink(kind, cx) : undefined)))
    .child(h_flex().w_full().gap(ROW_GAP).items_center()
      .child(problem === undefined
        ? div().id(`${id}-state`).flex_1().min_w(0).text_size(12).text_color(t.dim).child(state)
        : div().id(`${id}-unreadable`).flex_1().min_w(0).text_size(12).font_semibold().text_color(t.ansi1).child("Can't be read"))
      .when(link !== undefined, (el) => el.child(button(t, `${id}-remove`, "Remove", { busy: false }, waits ? undefined : (cx) => takeOut(kind, cx)))))
    .when(problem !== undefined, (el) => el.child(div().id(`${id}-problem`).text_size(11).text_color(t.ansi1).child(`- ${problem}`)))
    .children(under.map((part) => div().w_full().pb(4).child(part)));
}
