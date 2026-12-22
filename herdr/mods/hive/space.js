// The Space tab, over the side that your terminals are on, right after the
// Dashboard: the hive space that you are in, in four sections. Space has its name,
// its label in Linear, its folder and whether it has a CLAUDE.md. Factory has the
// factory that its cards go through, or in red why none starts, and then each
// factory that the space can name, its own first and then hive's, with whose it
// is, a mark on the one in use, and what is wrong with one that can't be used. A
// click on a factory does nothing: the Factories tab is what draws them. Repos has
// each link in the space's repos/: its name, its label in Linear when the space has
// several repos, its Linear team, whether a watch runs for it, and its main folder,
// or in red why it can't be used. It takes no click either. space.ts leaves out a
// link whose name starts with a dot when it leads to no repo. Designs has the link
// on claude.ai that the space names for each kind of design, and when its files
// were saved from there, or in red why they, or the space's hive.yaml, can't be
// read or used.
//
// space.ts reads it with hive's own code, as the tab opens and every few seconds
// while it shows. It is given the name of the space of the repo you are in, which
// the Factories tab puts first, and the folder of the Herdr space, which it goes
// by when there is no such name. This works out nothing about spaces. It only
// says which one to read, and draws what that says.
//
// What main.js last read can still be of the Herdr space before, so until it has
// looked at this one, the tab says Looking…. A read that fails says why in red,
// over what the tab showed last, but only in the same Herdr space.
//
// At the end of Space's head is Change…, or Fix in chat when no card of the space
// starts, and with no space there is New space…: the Factories tab's buttons,
// which factories.js draws, and which start the same chats.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, spaces, window } from "herdr";
import { here as chatHere } from "./chat.js";
import { panel } from "./dashboard.js";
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
// Each is what the tab knows, the Herdr space's folder and whether that is on another computer, and why the last chat couldn't start, if so.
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
];

export function samples(t) {
  return SAMPLES.map(([known, at = { folder: "/code/api", away: false }, problem = null], i) =>
    div().id(`space-sample-${i}`).w(720).h(known.space ? 800 : 120).flex_none().child(page(t, `space-sample-${i}-view`, known, { ...at, problem, change: () => {} })));
}

/** What space.ts says of the space called `name`, or that `folder` is in, or `{ problem }` when it couldn't be read. */
async function take(name, folder) {
  try {
    const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/space.ts`, name, folder]);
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

  constructor(cx) {
    if (checking()) return;
    cx.timer.every(READ_MS, (cx) => {
      this.open = shown() === PART;
      this.look(cx);
    });
  }

  /** Reads the space while the tab shows, one read at a time, and draws it again when it has changed. */
  look(cx) {
    const { id, ask } = where();
    if (this.busy || !this.open || ask === null || window()?.visible === false) return;
    this.busy = true;
    const key = JSON.stringify([id, ask]);
    this.read = key;
    cx.spawn(async (cx) => {
      const { space, problem } = await take(...ask);
      this.busy = false;
      const now = where();
      if (JSON.stringify([now.id, now.ask]) !== key) {
        this.read = ""; // You have gone elsewhere meanwhile, so this says nothing of where you are.
        return this.look(cx);
      }
      const before = JSON.stringify(this.known);
      this.known = problem === undefined ? { of: id, space } : { ...(this.known.of === id ? this.known : {}), of: id, problem };
      if (JSON.stringify(this.known) !== before) cx.notify(); // A redraw draws the whole window again.
    });
  }

  draw(t, _narrow, _width, _height, cx) {
    const space = spaces().find((space) => space.active);
    const now = { space: space?.id, tab: space?.tabs.find((tab) => tab.active)?.id, asked };
    const { over, open } = this;
    this.over = now;
    this.open = shown() === PART; // It is also drawn while it doesn't show.
    const { id, ask, problem } = where();
    if (this.open && over.asked === asked && over.space === now.space && over.tab !== now.tab && !closedHere(over.tab)) show("work");
    else if (!open || over.asked !== asked || JSON.stringify([id, ask]) !== this.read) this.look(cx);
    const known = this.known.of === id ? this.known : {};
    return page(t, PART, problem === undefined ? known : { ...known, problem }, this.chats.here());
  }
}

/** The whole tab. `space` is the space as space.ts prints it, null when you are in none, or undefined before it was read, `problem` why the last read failed, if it did, and `chat` what the buttons need, as factories.js has it. */
function page(t, id, { space, problem }, chat) {
  return v_flex().id(id).size_full().overflow_y_scrollbar().bg(t.background).p(16).gap(12).text_size(12).text_color(t.muted)
    .when(problem !== undefined, (el) => el.child(div().id(`${id}-unread`).text_color(t.ansi1).child(`Couldn't read the space: ${problem}`)))
    .children(space === undefined ? (problem === undefined ? [div().child("Looking…")] : [])
      : space === null ? [div().child(NO_SPACE), h_flex().w_full().child(newSpaceButton(t, id, chat))]
      : [spaceSection(t, id, space, chat), factorySection(t, id, space), reposSection(t, id, space), designsSection(t, id, space)])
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

function reposSection(t, id, { repos, reposProblem }) {
  return panel(t, `${id}-repos`)
    .child(title("Repos"))
    .child(reposProblem !== undefined ? div().id(`${id}-repos-unread`).text_color(t.ansi1).child(`Couldn't read the repos: ${reposProblem}`)
      : repos.length === 0 ? div().id(`${id}-no-repos`).child(NO_REPOS)
      : v_flex().w_full().gap(2).children(repos.map((each, i) => repoRow(t, `${id}-repo-${i}`, each))));
}

/** A link in the space's repos/: its name, its label when it has one, its Linear team and whether its watch runs, with its main folder under them, and in red which of these can't be read, or why the link can't be used. It takes no click. */
function repoRow(t, id, { name, main, label, team, teamProblem, watch, problem }) {
  const usable = problem === undefined;
  const { words, below } = usable ? spaceWatch([watch]) : { words: null, below: null };
  const red = [problem, teamProblem === undefined ? undefined : `Couldn't read the team: ${teamProblem}`, below ?? undefined].filter((line) => line !== undefined);
  const tags = [
    ...(label === undefined ? [] : [tag(t, `${id}-label`, label)]),
    ...(usable && teamProblem === undefined ? [tag(t, `${id}-team`, team ?? NO_TEAM)] : []),
    ...(usable && below === null ? [tag(t, `${id}-watch`, words)] : []),
  ];
  return v_flex().id(id).w_full().min_h(ROW_HEIGHT).px(8).py(4).gap(2).justify_center().rounded(RADIUS_CONTROL)
    .child(h_flex().w_full().flex_wrap().gap(ROW_GAP).items_center()
      .child(div().id(`${id}-name`).min_w(0).truncate().text_size(13).text_color(usable ? t.muted : t.ansi1).child(name))
      .when(tags.length > 0, (el) => el.child(h_flex().id(`${id}-tags`).min_w(0).flex_wrap().gap_x(TAG_GAP).gap_y(TAG_LINE_GAP).items_center().children(tags))))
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
