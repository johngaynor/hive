// The Space tab, over the side that your terminals are on, right after the
// Dashboard: the hive space that you are in, in four sections. Space has its name,
// its label in Linear, its folder and whether it has a CLAUDE.md. Factory has the
// factory that its cards go through, or in red why none starts, and then each
// factory that the space can name, its own first and then hive's, with whose it
// is, a mark on the one in use, and what is wrong with one that can't be used. A
// click on a factory does nothing: the Factories tab is what draws them. Repos has
// each link in the space's repos/: its name, its label in Linear when the space has
// several repos, its Linear team, whether a watch runs for it, and its main folder,
// or in red why it can't be used, with a button Remove. The row itself takes no
// click either. space.ts leaves out a link whose name starts with a dot when it
// leads to no repo. Under them is a box for a repo's main folder, and a button Add.
// Designs has the link on claude.ai that the space names for each kind of design,
// and when its files were saved from there, or in red why they, or the space's
// hive.yaml, can't be read or used.
//
// space.ts reads it with hive's own code, as the tab opens and every few seconds
// while it shows. It is given the name of the space of the repo you are in, which
// the Factories tab puts first, and the folder of the Herdr space, which it goes
// by when there is no such name. This works out nothing about spaces. It only
// says which one to read, and draws what that says.
//
// Add has repo.ts say what adding the repo would change, and shows that under the
// box: a look, with Apply, which has repo.ts make that change, and Cancel. Remove
// does the same for taking its row's repo out, with the look under the row. Only
// one look is open at a time. The tab then reads the space again at once. Why hive
// refuses shows in the look's place. Leaving the tab, or going to another space,
// closes the look.
//
// What main.js last read can still be of the Herdr space before, so until it has
// looked at this one, the tab says Looking…. A read that fails says why in red,
// over what the tab showed last, but only in the same Herdr space.
//
// At the end of Space's head is Change…, or Fix in chat when no card of the space
// starts, and with no space there is New space…: the Factories tab's buttons,
// which factories.js draws, and which start the same chats.
import { div } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, spaces, window } from "herdr";
import { here as chatHere } from "./chat.js";
import { panel } from "./dashboard.js";
import { BLINK_MS, button } from "./dropdown.js";
import { ChatStarter, changeButton, current, fixButton, newSpaceButton } from "./factories.js";
import { seen } from "./seen.js";
import { tag } from "./switch.js";
import { closedHere } from "./tabs.js";
import { asked, show, shown } from "./views.js";
import { ONE_UNREAD, spaceWatch } from "./watching.js";

/** The part of the layout that it is. */
const PART = "space";
const READ_MS = 5000;
const HAS_CLAUDE_MD = "Has a CLAUDE.md, which each step of its cards is given";
const NO_CLAUDE_MD = "Has no CLAUDE.md";
const NO_SPACE = "This folder is in no hive space.";
const NO_REPOS = "No repos.";
const NO_TEAM = "no team";
const ELSEWHERE = "it is on another computer";
const NEEDS_LABEL = "Each Linear issue then needs the label of its repo to start from Todo:";
const ONLY_LINK = "Only the link goes, never the repo itself. Its cards under way go on.";
const NO_REPO_LEFT = "No card of the space starts until it has a repo again.";
const NOTHING_CHANGED = "Nothing was changed.";
const START_AGAIN = "A running hive watch of these repos has to be started again.";
/** How changing the repos stands at first: no look open, no repo.ts that runs, for no row, whose square is `faint` for half of each blink, and nothing changed yet. */
const AT_REST = { look: null, busy: null, at: null, faint: false, changed: false };
// A factory's, a repo's or a design's row, as the design system's CardRow has one that doesn't open: `row-height` high
// at least, with `radius-control` corners and `space-2_5` between its parts. Its name is `ui` in `fg-2`, its words
// `ui-sm-semibold` and the lines under it `ui-xs`, and a design's link and state `ui-sm` in `fg-3`.
const ROW_HEIGHT = 36;
const RADIUS_CONTROL = 6;
const ROW_GAP = 10;
// Several tags in a row, as the design system has them: `space-1_5` between them, and `space-0_5` between their lines.
const TAG_GAP = 6;
const TAG_LINE_GAP = 2;
/** How wide the kinds of the designs are, so that their links start in line. */
const KIND_WIDTH = 80;

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
const HIVES = [{ name: "default", whose: "hive", used: true }, { name: "docs", whose: "hive", used: false }];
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
  name: "api", folder: "/Users/you/.hive/spaces/api", label: "Space/api", claudeMd: true, uses: "hive's factory default", factories: [{ name: "small", whose: "space", used: false }, ...HIVES], repos: REPOS,
  designs: [{ kind: "system", link: `${LINK}?with=${"a-long-end-".repeat(8)}`, saved: "2026-12-19 16:46 UTC" }, { kind: "prototypes", link: LINK }],
};
const UNNAMED = { ...API, designs: [{ kind: "system" }, { kind: "prototypes" }] };
const UNREADABLE = { ...API, designs: [{ kind: "system", link: LINK, problem: "EACCES: permission denied, scandir '/Users/you/.hive/spaces/api/design/system'" }, { kind: "prototypes", link: LINK }] };
const BROKEN = {
  repos: BROKEN_LINKS,
  name: "web", folder: "/Users/you/.hive/spaces/web", label: "Space/web", claudeMd: false,
  problem: "/Users/you/.hive/spaces/web/hive.yaml names the factory nosuch, which neither the space nor hive has",
  factories: [{ name: "small", whose: "space", used: false, problems: ["factory.yaml: name: isn't a string", "steps.build: names the agent nosuch, which isn't there"] }, ...HIVES.map((each) => ({ ...each, used: false }))],
  designsProblem: "/Users/you/.hive/spaces/web/hive.yaml can't be used:\n- hive doesn't know the design logo, only system and prototypes\nPut it right there. hive reads it again each time.",
};
const UNREAD = "hive can't read your spaces: EACCES: permission denied, scandir '/Users/you/.hive/spaces'";
const MADE = { hiveYaml: { removed: [], added: [] }, links: { made: [{ link: "repos/shop", to: "/Users/you/code/shop" }], removed: [] } };
const LOOK = { space: "api", folder: "~/code/shop", change: { ...MADE, repoLabels: ["Repo/api", "Repo/docs", "Repo/shop", "Repo/web"] } };
const EVERY_CHANGE = { ...LOOK, change: { links: { ...MADE.links, removed: [{ link: "repos/old", to: `/Users/you/code/${"a-long-folder-".repeat(12)}` }] }, hiveYaml: { removed: ["factory: small"], added: ["factory: default"] } } };
const REFUSED = { ...LOOK, why: "The repo of the space api can't be changed, since the repo /Users/you/code/shop is in the space web already, and no card starts in a repo that is in more than one:\n  /Users/you/.hive/spaces/web" };
const GOES = { space: "api", link: "docs", change: { hiveYaml: MADE.hiveYaml, links: { made: [], removed: [{ link: "repos/docs", to: "/Users/you/code/docs" }] } } };
const NOT_OUT = { space: "api", link: "docs", why: "The repo of the space api can't be taken out, since \"docs\" is the name of no link in its repos.\nThe links in it:\n  repos/api → /Users/you/code/api" };
// Each is what the tab knows, the Herdr space's folder and whether that is on another computer, why the last chat couldn't start, if so, and how changing the repos stands, where that isn't as at first.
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
  [{ space: API }, undefined, undefined, { busy: "look" }],
  [{ space: API }, undefined, undefined, { look: LOOK }],
  [{ space: API }, undefined, undefined, { look: LOOK, busy: "apply", faint: true }],
  [{ space: API }, undefined, undefined, { look: EVERY_CHANGE }],
  [{ space: API }, undefined, undefined, { look: REFUSED }],
  [{ space: API }, undefined, undefined, { look: { ...LOOK, why: "EIO: i/o error, symlink", unsure: true } }],
  [{ space: API }, undefined, undefined, { changed: true }],
  [{ space: API }, undefined, undefined, { busy: "look", at: "docs" }],
  [{ space: { ...API, repos: BROKEN_LINKS } }, undefined, undefined, { look: { ...GOES, link: "old" } }],
  [{ space: API }, undefined, undefined, { look: { ...GOES, change: { ...GOES.change, repoLabels: ["Repo/api", "Repo/web"] } } }],
  [{ space: { ...API, repos: ONE_REPO } }, undefined, undefined, { look: { ...GOES, link: "api", change: { ...GOES.change, noRepoLeft: true } }, busy: "apply" }],
  [{ space: API }, undefined, undefined, { look: NOT_OUT }],
  [{ space: { ...API, repos: ONE_REPO } }, undefined, undefined, { look: NOT_OUT }],
];

/** The folder that Add takes what is `typed` for, or null when that is blank, and Add does nothing. */
export function folderIn(typed) {
  return typed.trim() || null;
}

/** What the mod's `script` prints when it is given `args`, or `{ problem }` with why it failed. */
async function saidBy(script, ...args) {
  try {
    const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/${script}`, ...args]);
    if (code !== 0) throw new Error(stderr.split("\n").find((line) => line.includes("Error: "))?.split("Error: ")[1] ?? `node ended with ${code}`);
    return JSON.parse(stdout);
  } catch (error) {
    return { problem: error.message };
  }
}

/** The id of the Herdr space you are in, and what space.ts is to be given there, as `ask`. That is null when it can't be asked, with why as `problem`, or with none when main.js hasn't looked at this Herdr space yet. */
function where() {
  const id = spaces().find((space) => space.active)?.id ?? null;
  const { folder, away } = chatHere();
  if (away) return { id, ask: null, problem: ELSEWHERE };
  const { space = null, cards, problem } = seen();
  if (cards === undefined || space !== id) return { id, ask: null };
  const name = current();
  if (name === null && problem) return { id, ask: null, problem };
  return { id, ask: [name ?? "", folder ?? ""] };
}

export class SpaceView {
  /** What the last read that worked said, as `space`, why the last one failed, as `problem`, if it did, and the id of the Herdr space that both are of, as `of`. */
  known = {};
  /** The Herdr space and what space.ts was given at the last read, to read again at once when that changes. */
  read = "";
  busy = false;
  /** Whether the tab showed when last looked. */
  open = false;
  /** The space and the tab that this was last drawn over, and how often a view had been asked for by then. */
  over = {};
  chats = new ChatStarter();
  /**
   * How changing the repos stands: the `look` that is open, or null, how repo.ts runs, as `busy`, "look" for a dry run or
   * "apply", or null, the name of the link that it was last run to take out, as `at`, or null for Add, whether the square of
   * the button at work is `faint`, and whether a repo was added or taken out since the tab was opened, as `changed`. A look
   * has the `space` and the `folder` to add, or the name of the `link` to take out, that repo.ts was given, and the `change`
   * that it gave, or `why` it gave none, and whether that leaves it `unsure` that nothing was changed.
   */
  edit = AT_REST;
  /** The Herdr space that `edit` is of. */
  editOf = null;
  /** How often `edit` was put back to rest. What a script says that began before the last time isn't shown. */
  rests = 0;
  /** How many changes have ended. A read that began before the last of them did may have the old repos. */
  changes = 0;

  constructor(cx) {
    this.box = InputState.new({ placeholder: "Main folder of a repo" }); // It can't be made while drawing.
    if (checking()) return;
    cx.timer.every(READ_MS, (cx) => {
      this.note();
      this.look(cx);
    });
    cx.timer.every(BLINK_MS, (cx) => this.blink(cx));
  }

  /** What `herdr-app check` draws: the tab for each of SAMPLES. */
  samples(t) {
    return SAMPLES.map(([known, at = { folder: "/code/api", away: false }, problem = null, edit = {}], i) =>
      div().id(`space-sample-${i}`).w(720).h(known.space ? 800 : 120).flex_none().child(page(t, `space-sample-${i}-view`, known, { ...at, problem, change: () => {} }, this.editing({ ...AT_REST, ...edit }))));
  }

  /** Turns the square of a button at work faint or back, only while repo.ts runs and the tab can be seen, since a redraw draws the whole window again. */
  blink(cx) {
    if (this.edit.busy === null || shown() !== PART || window()?.visible === false) return;
    this.edit = { ...this.edit, faint: !this.edit.faint };
    cx.notify();
  }

  /** Notes whether the tab shows. Once it is left, or shows another Herdr space, the look and the line after a change are gone. */
  note() {
    this.open = shown() === PART;
    const { id } = where();
    if (!this.open || id !== this.editOf) this.rest();
    this.editOf = id;
  }

  /** Closes the look and drops the line after a change, but not that repo.ts runs. */
  rest() {
    this.edit = { ...AT_REST, busy: this.edit.busy, at: this.edit.at };
    this.rests += 1;
  }

  /** Looks at what adding the folder in the box to the space that shows would change. */
  lookAt(cx) {
    const folder = folderIn(this.box.value());
    if (folder !== null) this.openLook({ folder }, cx);
  }

  /** Looks at what a change to the space that shows would do, in place of a look that is open: adding the repo in `folder`, or taking out the one whose link is called `link`. */
  openLook(what, cx) {
    const { of, space } = this.known;
    if (this.edit.busy !== null || !space || of !== where().id) return;
    this.edit = { ...this.edit, look: null };
    this.run("look", { space: space.name, ...what }, cx);
  }

  /** Makes the change of the look that is open, whatever is in the box by now. */
  apply(cx) {
    const { busy, look } = this.edit;
    if (busy !== null || look?.change === undefined) return;
    const { change: _, ...of } = look;
    this.run("apply", of, cx);
  }

  /** Closes the look, but not while its change is made. */
  close(cx) {
    if (this.edit.busy !== null) return;
    this.edit = { ...this.edit, look: null };
    cx.notify();
  }

  /** Has repo.ts look at the change that `of` names, by its space and the folder or the link, or make it when `busy` is "apply", and shows what it says, unless the tab was left meanwhile. After "apply", it reads the space again at once. */
  run(busy, of, cx) {
    const { rests } = this;
    const { space, folder, link } = of;
    this.edit = { ...this.edit, busy, at: link ?? null, faint: false };
    cx.notify();
    cx.spawn(async (cx) => {
      const said = await saidBy("repo.ts", space, ...(link === undefined ? [folder] : ["--remove", link]), ...(busy === "apply" ? ["--apply"] : []));
      const why = said.refused ?? said.problem;
      this.note();
      this.edit = { ...this.edit, busy: null, faint: false };
      if (rests === this.rests) {
        if (why !== undefined) this.edit.look = { ...of, why, unsure: busy === "apply" && said.refused === undefined };
        else if (busy === "look") this.edit.look = { ...of, change: said };
        else this.edit = { ...this.edit, look: null, changed: true };
      }
      if (busy === "apply") {
        if (why === undefined && link === undefined && folderIn(this.box.value()) === folder) this.box.set_value(""); // Not over what was typed meanwhile.
        this.changes += 1;
        this.busy = false;
        this.look(cx);
      }
      cx.notify();
    });
  }

  /** What the section Repos needs to draw how changing the repos stands, as `edit` has it. */
  editing(edit) {
    return { ...edit, box: this.box, lookAt: (cx) => this.lookAt(cx), remove: (link, cx) => this.openLook({ link }, cx), apply: (cx) => this.apply(cx), close: (cx) => this.close(cx) };
  }

  /** Reads the space while the tab shows, one read at a time, and draws it again when it has changed. */
  look(cx) {
    const { id, ask } = where();
    if (this.busy || !this.open || ask === null || window()?.visible === false) return;
    this.busy = true;
    const key = JSON.stringify([id, ask]);
    this.read = key;
    const { changes } = this;
    cx.spawn(async (cx) => {
      const { space, problem } = await saidBy("space.ts", ...ask);
      if (changes !== this.changes) return; // Another read goes on in its place, or the next one is to come.
      this.busy = false;
      const now = where();
      if (JSON.stringify([now.id, now.ask]) !== key) {
        this.read = ""; // You have gone elsewhere meanwhile, so this says nothing of where you are.
        return this.look(cx);
      }
      const before = JSON.stringify(this.known);
      if (problem === undefined && space?.name !== this.known.space?.name) this.rest(); // The look is of the space that showed before.
      this.known = problem === undefined ? { of: id, space } : { ...(this.known.of === id ? this.known : {}), of: id, problem };
      if (JSON.stringify(this.known) !== before) cx.notify(); // A redraw draws the whole window again.
    });
  }

  draw(t, _narrow, _width, _height, cx) {
    const space = spaces().find((space) => space.active);
    const now = { space: space?.id, tab: space?.tabs.find((tab) => tab.active)?.id, asked };
    const { over, open } = this;
    this.over = now;
    this.note(); // It is also drawn while it doesn't show.
    const { id, ask, problem } = where();
    if (this.open && over.asked === asked && over.space === now.space && over.tab !== now.tab && !closedHere(over.tab)) show("work");
    else if (!open || over.asked !== asked || JSON.stringify([id, ask]) !== this.read) this.look(cx);
    const known = this.known.of === id ? this.known : {};
    return page(t, PART, problem === undefined ? known : { ...known, problem }, this.chats.here(), this.editing(this.edit));
  }
}

/** The whole tab. `space` is the space as space.ts prints it, null when you are in none, or undefined before it was read, `problem` why the last read failed, if it did, `chat` what the buttons that start one need, as factories.js has it, and `edit` what changing the repos needs, as SpaceView's `editing` gives it. */
function page(t, id, { space, problem }, chat, edit) {
  return v_flex().id(id).size_full().overflow_y_scrollbar().bg(t.background).p(16).gap(12).text_size(12).text_color(t.muted)
    .when(problem !== undefined, (el) => el.child(div().id(`${id}-unread`).text_color(t.ansi1).child(`Couldn't read the space: ${problem}`)))
    .children(space === undefined ? (problem === undefined ? [div().child("Looking…")] : [])
      : space === null ? [div().child(NO_SPACE), h_flex().w_full().child(newSpaceButton(t, id, chat))]
      : [spaceSection(t, id, space, chat), factorySection(t, id, space), reposSection(t, id, space, edit), designsSection(t, id, space)])
    .when(chat.problem !== null, (el) => el.child(div().id(`${id}-chat-problem`).text_color(t.ansi1).child(chat.problem)));
}

/** The label of a section. */
const title = (text) => div().flex_1().min_w(0).font_semibold().child(text);

function spaceSection(t, id, { name, folder, label, claudeMd, problem }, chat) {
  return panel(t, `${id}-about`)
    .child(h_flex().w_full().gap(8).items_center().child(title("Space"))
      .child(problem === undefined ? changeButton(t, id, folder, chat) : fixButton(t, id, folder, chat, problem)))
    .child(h_flex().w_full().flex_wrap().gap(8).items_center()
      .child(div().text_size(13).font_semibold().text_color(t.foreground).child(name))
      .child(tag(t, `${id}-label`, label)))
    .child(div().id(`${id}-folder`).w_full().truncate().text_color(t.dim).tooltip(folder).child(folder))
    .child(div().id(`${id}-claude-md`).child(claudeMd ? HAS_CLAUDE_MD : NO_CLAUDE_MD));
}

function factorySection(t, id, { uses, problem, factories }) {
  return panel(t, `${id}-factories`)
    .child(title("Factory"))
    .child(problem === undefined ? div().id(`${id}-uses`).text_color(t.foreground).child(uses) : div().id(`${id}-problem`).text_color(t.ansi1).child(problem))
    .child(v_flex().w_full().gap(2).children(factories.map((each, i) => row(t, `${id}-factory-${i}`, each))));
}

/** The rows of the repos, the box that adds one, and the look that is open: under its row for a link that goes, and otherwise under the box, also when that row is gone meanwhile, so that why it couldn't be taken out can still be read. */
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
    .when(look !== null && under === -1, (el) => el.child(opened()))
    .when(edit.changed, (el) => el.child(div().id(`${id}-changed`).child(START_AGAIN)));
}

/** The box for a repo's main folder, as `field` in settings.js draws one, with the button Add beside it, which takes no click while repo.ts runs. */
function addRow(t, id, { box, busy, at, faint, lookAt }) {
  const looks = busy === "look" && at === null;
  return h_flex().w_full().gap(8).items_center()
    .child(h_flex().id(`${id}-box`).flex_1().min_w(0).h(26).pr(3).items_center().rounded(RADIUS_CONTROL).border_1().border_color(t.input)
      .child(Input.new(box).flex_1().min_w(0).h(24).px(8).text_size(12).text_color(t.foreground)))
    .child(button(t, id, looks ? "Looking…" : "Add", { busy: looks, faint }, busy === null ? lookAt : undefined));
}

/** The look that is open: each link and each line of the space's hive.yaml that would change, for a repo that goes that only its link does, that no card then starts, when no repo is left, and the labels that are then needed, with Apply and Cancel, or in red why there is no such change, with Close. */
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
  const { links, hiveYaml, repoLabels, noRepoLeft } = change;
  const lines = [
    ...links.made.map(({ link, to }) => `${link} → ${to}`),
    ...links.removed.map(({ link, to }) => `${link} → ${to}, removed`),
    ...hiveYaml.removed.map((line) => `- ${line}`),
    ...hiveYaml.added.map((line) => `+ ${line}`),
  ];
  return part.children(lines.map((line) => div().w_full().text_color(t.foreground).child(line)))
    .when(goes !== undefined, (el) => el.child(div().id(`${id}-only-link`).w_full().child(ONLY_LINK)))
    .when(noRepoLeft === true, (el) => el.child(div().id(`${id}-no-repo-left`).w_full().child(NO_REPO_LEFT)))
    .when(repoLabels !== undefined, (el) => el.child(div().id(`${id}-labels`).w_full().child(`${NEEDS_LABEL} ${repoLabels.join(", ")}`)))
    .child(h_flex().gap(8).child(button(t, `${id}-apply`, applies ? "Applying…" : "Apply", { busy: applies, faint }, apply)).child(shut("Cancel")));
}

/** A link in the space's repos/: its name, its label when it has one, its Linear team and whether its watch runs, with its main folder under them, and in red which of these can't be read, or why the link can't be used. It takes no click but on Remove at its end, which takes none while repo.ts runs. */
function repoRow(t, id, { name, main, label, team, teamProblem, watch, problem }, { busy, at, faint, remove }) {
  const usable = problem === undefined;
  const looks = busy === "look" && at === name;
  const { words, below } = usable ? spaceWatch([watch]) : { words: null, below: null };
  const red = [problem, teamProblem === undefined ? undefined : `Couldn't read the team: ${teamProblem}`, below ?? undefined].filter((line) => line !== undefined);
  const tags = [
    ...(label === undefined ? [] : [tag(t, `${id}-label`, label)]),
    ...(usable && teamProblem === undefined ? [tag(t, `${id}-team`, team ?? NO_TEAM)] : []),
    ...(usable && below === null ? [tag(t, `${id}-watch`, words)] : []),
  ];
  return v_flex().id(id).w_full().min_h(ROW_HEIGHT).px(8).py(4).gap(2).justify_center().rounded(RADIUS_CONTROL)
    .child(h_flex().w_full().gap(ROW_GAP).items_center()
      .child(h_flex().flex_1().min_w(0).flex_wrap().gap(ROW_GAP).items_center()
        .child(div().id(`${id}-name`).min_w(0).truncate().text_size(13).text_color(usable ? t.muted : t.ansi1).child(name))
        .when(tags.length > 0, (el) => el.child(h_flex().id(`${id}-tags`).min_w(0).flex_wrap().gap_x(TAG_GAP).gap_y(TAG_LINE_GAP).items_center().children(tags))))
      .child(button(t, `${id}-remove`, looks ? "Looking…" : "Remove", { busy: looks, faint }, busy === null ? (cx) => remove(name, cx) : undefined)))
    .when(main !== undefined, (el) => el.child(div().id(`${id}-main`).w_full().truncate().text_size(11).text_color(t.dim).tooltip(main).child(main)))
    .children(red.map((line, i) => div().id(`${id}-problem-${i}`).text_size(11).text_color(t.ansi1).child(line)));
}

/** A factory: a mark when it is the one in use, its name, whose it is, and under it what is wrong with it when it can't be used. It takes no click. */
function row(t, id, { name, whose, used, problems }) {
  return v_flex().id(id).w_full().min_h(ROW_HEIGHT).px(8).py(4).gap(2).justify_center().rounded(RADIUS_CONTROL)
    .child(h_flex().w_full().flex_wrap().gap(ROW_GAP).items_center()
      .child(div().id(`${id}-mark`).flex_none().w(10).text_color(t.accent).when(used, (el) => el.child("●")))
      .child(div().id(`${id}-name`).min_w(0).truncate().text_size(13).text_color(t.muted).child(name))
      .child(tag(t, `${id}-whose`, whose === "hive" ? "hive's" : "the space's"))
      .when(used, (el) => el.child(div().id(`${id}-word`).flex_none().text_size(12).font_semibold().text_color(t.accent).child("in use")))
      .when(problems !== undefined, (el) => el.child(div().id(`${id}-unusable`).flex_none().text_size(12).font_semibold().text_color(t.ansi1).child("can't be used"))))
    .children((problems ?? []).map((problem, i) => div().id(`${id}-problem-${i}`).pl(20).text_size(11).text_color(t.ansi1).child(`- ${problem}`)));
}

function designsSection(t, id, { designs, designsProblem }) {
  return panel(t, `${id}-designs`)
    .child(title("Designs"))
    .child(designsProblem === undefined
      ? v_flex().w_full().gap(2).children(designs.map((each) => designRow(t, `${id}-design-${each.kind}`, each)))
      : div().id(`${id}-designs-problem`).text_color(t.ansi1).child(designsProblem));
}

/** A design: its kind, the link that the space names for it, cut on one line, and at the end when its files were saved from there, if they were, and under it why they can't be read, when they can't. It takes no click. */
function designRow(t, id, { kind, link, saved, problem }) {
  const state = link === undefined ? "None named" : saved === undefined ? "Not saved" : `Saved ${saved}`;
  return v_flex().id(id).w_full().min_h(ROW_HEIGHT).px(8).py(4).gap(2).justify_center().rounded(RADIUS_CONTROL)
    .child(h_flex().w_full().gap(ROW_GAP).items_center()
      .child(div().id(`${id}-kind`).flex_none().w(KIND_WIDTH).text_size(13).text_color(t.muted).child(kind))
      .child(link === undefined ? div().flex_1() : div().id(`${id}-link`).flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).tooltip(link).child(link))
      .child(problem === undefined
        ? div().id(`${id}-state`).flex_none().text_size(12).text_color(t.dim).child(state)
        : div().id(`${id}-unreadable`).flex_none().text_size(12).font_semibold().text_color(t.ansi1).child("Can't be read")))
    .when(problem !== undefined, (el) => el.child(div().id(`${id}-problem`).pl(KIND_WIDTH + ROW_GAP).text_size(11).text_color(t.ansi1).child(`- ${problem}`)));
}
