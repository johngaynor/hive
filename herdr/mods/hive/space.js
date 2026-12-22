// The Space tab, over the side that your terminals are on, right after the
// Dashboard: the hive space that you are in, in four sections. Space has its name,
// its label in Linear, its folder and whether it has a CLAUDE.md. Factory has the
// factory that its cards go through, or in red why none starts, and then each
// factory that the space can name, its own first and then hive's, with whose it
// is, a mark on the one in use, and what is wrong with one that can't be used. One
// that isn't in use and can be has a button Use, as said below. A click on the row
// itself does nothing: the Factories tab is what draws the factories. Repos has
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
// Use changes the factory in the space's hive.yaml, after a look at what that
// would write. space-set.ts makes both with hive's own code. The look opens under
// the row, with the lines that would go and come, Apply and Cancel, or with why
// hive refuses the change, and Close. One look is open at a time, and it closes
// when the tab is left or shows another space. After a change the row has a line
// on what it means, until then, and the space is read again at once.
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
/** How long space-set.ts gets, in milliseconds. To check a factory, it may fetch what that imports. Herdr's own limit would end it at 30 seconds. */
const SET_MS = 120_000;
const FACTORY_SET = "Cards under way keep the factory that they started with.";
const NOTHING_CHANGED = "Nothing was changed.";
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
/** How far in from the row's start what is under a factory's name is, which is under the name itself. */
const UNDER_NAME = 20;
const MONO = "JetBrains Mono";
/** How the changes stand at first: no look that is open, no row that was changed, and no change being applied, whose button's square is `faint` for half of each blink. */
const AT_REST = { look: null, done: null, applying: false, faint: false };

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
const DOCS = "factory:hive:docs";
const LOOKED = { key: DOCS, stage: "open", lines: { removed: ["factory: default # for now"], added: ["factory: hive:docs # for now"] } };
const REFUSED = { key: DOCS, stage: "failed", unchanged: true, why: "The factory of the space api can't be set, since hive:docs is no factory that it can name: a hive.yaml that says factory: hive:docs names the factory hive:docs, but hive ships no factory docs.\nThe factories that hive ships: default" };
// Each is what the tab knows, the Herdr space's folder and whether that is on another computer, why the last chat couldn't start, if so, and how the changes stand, where that isn't as at first.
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
  [{ space: API }, undefined, undefined, { look: { key: DOCS, stage: "reading" } }],
  [{ space: API }, undefined, undefined, { look: LOOKED }],
  [{ space: API }, undefined, undefined, { look: { ...LOOKED, stage: "applying" }, applying: true }],
  [{ space: API }, undefined, undefined, { look: REFUSED }],
  [{ space: API }, undefined, undefined, { look: { key: DOCS, stage: "failed", unchanged: false, why: "node ended with 137" } }],
  [{ space: { ...API, uses: "hive's factory docs", factories: API.factories.map((each) => ({ ...each, used: each.name === "docs" })) } }, undefined, undefined, { done: { key: DOCS, line: FACTORY_SET } }],
];

export function samples(t) {
  return SAMPLES.map(([known, at = { folder: "/code/api", away: false }, problem = null, set = {}], i) =>
    div().id(`space-sample-${i}`).w(720).h(known.space ? 800 : 120).flex_none().child(page(t, `space-sample-${i}-view`, known, { ...at, problem, change: () => {} }, { ...AT_REST, ...set }, { open: () => {}, apply: () => {}, close: () => {} })));
}

/** What the mod's `script` prints as JSON, run with `args` and the `options` of exec, if any, or `{ problem }` when it failed or couldn't be run. */
async function printed(script, args, ...options) {
  try {
    const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/${script}`, ...args], ...options);
    if (code !== 0) throw new Error(stderr.split("\n").find((line) => line.includes("Error: "))?.split("Error: ")[1] ?? `node ended with ${code}`);
    return JSON.parse(stdout);
  } catch (error) {
    return { problem: error.message };
  }
}

/** What space.ts says of the space called `name`, or that `folder` is in, or `{ problem }` when it couldn't be read. */
const take = (name, folder) => printed("space.ts", [name, folder]);

/** What space-set.ts says of the change that `args` name, which it only looks at or applies, by `verb`: the change, `{ refused }` when hive refuses it, or `{ problem }` when that can't be told. */
const setWith = (verb, args) => printed("space-set.ts", [verb, ...args], { timeout: SET_MS });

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
   * How the changes stand, as AT_REST has it at first. `look` is the look that is open: the `key` of its row, the Herdr
   * space `of` and the hive `space` that it is of, what space-set.ts is given after the verb, as `args`, the line that
   * the row has once it is applied, as `line`, and its `stage`. That is `reading`, then `open`, with the `lines` of
   * hive.yaml, and `applying`, or `failed`, with `why` and whether it is known that nothing was changed, as `unchanged`.
   * `done` is the last change that was made, with the same `key`, `of`, `space` and `line`. `applying` outlasts both.
   */
  set = AT_REST;
  /** How many changes have ended. A read that began before the last of them did may have the old hive.yaml. */
  sets = 0;

  constructor(cx) {
    if (checking()) return;
    cx.timer.every(READ_MS, (cx) => {
      this.note();
      this.look(cx);
    });
    cx.timer.every(BLINK_MS, (cx) => this.blink(cx));
  }

  /** Notes whether the tab shows, and forgets the look and the line after a change once it is left or is of another space. A change that is being applied is kept until it has ended. */
  note() {
    this.open = shown() === PART;
    const { id } = where();
    const here = (it) => it !== null && this.open && it.of === id && (this.known.of !== id || this.known.space === undefined || this.known.space?.name === it.space);
    const { look, done, applying } = this.set;
    if (look !== null && !applying && !here(look)) this.set = { ...this.set, look: null };
    if (done !== null && !here(done)) this.set = { ...this.set, done: null };
  }

  /** Turns the square of Applying… faint or back, only while a change is applied and the tab can be seen, since a redraw draws the whole window again. */
  blink(cx) {
    if (!this.set.applying || shown() !== PART || window()?.visible === false) return;
    this.set = { ...this.set, faint: !this.set.faint };
    cx.notify();
  }

  /** Opens `look` in place of the one that is open, and asks what its change would write. While a change is applied it does nothing, since a click can come before the buttons are drawn as dimmed. */
  openLook(look, cx) {
    if (this.set.applying) return;
    const reading = { ...look, stage: "reading" };
    this.set = { ...this.set, look: reading };
    cx.notify();
    cx.spawn(async (cx) => {
      const { hiveYaml, refused, problem } = await setWith("look", look.args);
      this.note();
      if (this.set.look !== reading) return; // It was closed or replaced meanwhile.
      const why = refused ?? problem;
      this.set = { ...this.set, look: why === undefined ? { ...look, stage: "open", lines: hiveYaml } : { ...look, stage: "failed", why, unchanged: true } }; // A look writes nothing, however it ends.
      cx.notify();
    });
  }

  /** Closes `look`, if it is still the one that is open. */
  closeLook(look, cx) {
    if (this.set.applying || this.set.look !== look) return;
    this.set = { ...this.set, look: null };
    cx.notify();
  }

  /** Makes the change of `look`, if it is still the one that is open, and then reads the space again at once. */
  apply(look, cx) {
    if (this.set.applying || this.set.look !== look) return;
    this.set = { ...this.set, look: { ...look, stage: "applying" }, applying: true, faint: false };
    cx.notify();
    cx.spawn(async (cx) => {
      const { refused, problem } = await setWith("apply", look.args);
      const why = refused ?? problem;
      const { key, of, space, line } = look;
      this.set = why === undefined
        ? { ...AT_REST, done: { key, of, space, line } }
        : { ...AT_REST, done: this.set.done, look: { ...look, stage: "failed", why, unchanged: refused !== undefined } };
      this.sets += 1;
      this.busy = false;
      this.note();
      this.look(cx);
      cx.notify();
    });
  }

  /** Reads the space while the tab shows, one read at a time, and draws it again when it has changed. */
  look(cx) {
    const { id, ask } = where();
    if (this.busy || !this.open || ask === null || window()?.visible === false) return;
    this.busy = true;
    const key = JSON.stringify([id, ask]);
    this.read = key;
    const { sets } = this;
    cx.spawn(async (cx) => {
      const { space, problem } = await take(...ask);
      if (sets !== this.sets) return; // Another read goes on in its place, or the next one is to come.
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
    this.note(); // It is also drawn while it doesn't show.
    const { id, ask, problem } = where();
    if (this.open && over.asked === asked && over.space === now.space && over.tab !== now.tab && !closedHere(over.tab)) show("work");
    else if (!open || over.asked !== asked || JSON.stringify([id, ask]) !== this.read) this.look(cx);
    const known = this.known.of === id ? this.known : {};
    const { look, done } = this.set;
    /** `it` when it is of the space that shows, or else null. A change that is applied may be of another. */
    const ofShown = (it) => (it !== null && it.of === id && it.space === known.space?.name ? it : null);
    return page(t, PART, problem === undefined ? known : { ...known, problem }, this.chats.here(), { ...this.set, look: ofShown(look), done: ofShown(done) }, {
      open: (what, cx) => this.openLook({ ...what, of: id }, cx),
      apply: (look, cx) => this.apply(look, cx),
      close: (look, cx) => this.closeLook(look, cx),
    });
  }
}

/** The whole tab. `space` is the space as space.ts prints it, null when you are in none, or undefined before it was read, `problem` why the last read failed, if it did, and `chat` what the buttons need, as factories.js has it. `set` is how the changes stand, as SpaceView has it, and `on` what opens a look, applies it and closes it. */
function page(t, id, { space, problem }, chat, set, on) {
  return v_flex().id(id).size_full().overflow_y_scrollbar().bg(t.background).p(16).gap(12).text_size(12).text_color(t.muted)
    .when(problem !== undefined, (el) => el.child(div().id(`${id}-unread`).text_color(t.ansi1).child(`Couldn't read the space: ${problem}`)))
    .children(space === undefined ? (problem === undefined ? [div().child("Looking…")] : [])
      : space === null ? [div().child(NO_SPACE), h_flex().w_full().child(newSpaceButton(t, id, chat))]
      : [spaceSection(t, id, space, chat), factorySection(t, id, space, set, on), reposSection(t, id, space), designsSection(t, id, space)])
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

function factorySection(t, id, { name, uses, problem, factories }, set, on) {
  return panel(t, `${id}-factories`)
    .child(title("Factory"))
    .child(problem === undefined ? div().id(`${id}-uses`).text_color(t.foreground).child(uses) : div().id(`${id}-problem`).text_color(t.ansi1).child(problem))
    .child(v_flex().w_full().gap(2).children(factories.map((each, i) => row(t, `${id}-factory-${i}`, name, each, set, on))));
}

/** What a row has under it of a change to what it shows, by the row's `key`: the look that is open, with the lines of hive.yaml that would go and come, or why it failed, and the line after a change. It has none of these when neither is of that row. */
function changeUnder(t, id, key, { look, done, applying, faint }, on) {
  const under = () => v_flex().w_full().pl(UNDER_NAME).py(4).gap(6);
  const buttons = (...all) => h_flex().gap(8).items_center().children(all);
  const words = (part, text, color) => div().id(`${id}-${part}`).text_size(12).text_color(color).child(text);
  const lines = (part, sign, all, color) => all.map((line, i) => words(`${part}-${i}`, `${sign} ${line}`, color).font_family(MONO));
  const press = (part, label, click) => button(t, `${id}-${part}`, label, { busy: false }, applying ? undefined : click);
  const cancel = () => press("cancel", "Cancel", (cx) => on.close(look, cx));
  const drawn = {
    reading: () => [words("reading", "Looking…", t.muted), buttons(cancel())],
    open: () => [
      ...lines("removed", "-", look.lines.removed, t.dim), ...lines("added", "+", look.lines.added, t.foreground),
      buttons(applying ? button(t, `${id}-apply`, "Applying…", { busy: true, faint }) : press("apply", "Apply", (cx) => on.apply(look, cx)), cancel()),
    ],
    failed: () => [words("why", look.why, t.ansi1), ...(look.unchanged ? [words("unchanged", NOTHING_CHANGED, t.ansi1)] : []), buttons(press("close", "Close", (cx) => on.close(look, cx)))],
  };
  drawn.applying = drawn.open;
  return [
    ...(done?.key === key ? [under().child(words("done", done.line, t.muted))] : []),
    ...(look?.key === key ? [under().id(`${id}-look`).children(drawn[look.stage]())] : []),
  ];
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

/** A factory that the space called `space` can name: a mark when it is the one in use, its name, whose it is, at the end Use when it isn't in use and can be, and under it what is wrong with it when it can't be used, and what changeUnder has of it. The row itself takes no click. */
function row(t, id, space, { name, whose, used, problems }, set, on) {
  const value = `${whose}:${name}`; // As hive.yaml names it, so that one of hive's that the space has its own of by that name can be used too.
  const key = `factory:${value}`;
  const use = (cx) => on.open({ key, space, args: ["factory", space, value], line: FACTORY_SET }, cx);
  return v_flex().id(id).w_full().min_h(ROW_HEIGHT).px(8).py(4).gap(2).justify_center().rounded(RADIUS_CONTROL)
    .child(h_flex().w_full().flex_wrap().gap(ROW_GAP).items_center()
      .child(div().id(`${id}-mark`).flex_none().w(10).text_color(t.accent).when(used, (el) => el.child("●")))
      .child(div().id(`${id}-name`).min_w(0).truncate().text_size(13).text_color(t.muted).child(name))
      .child(tag(t, `${id}-whose`, whose === "hive" ? "hive's" : "the space's"))
      .when(used, (el) => el.child(div().id(`${id}-word`).flex_none().text_size(12).font_semibold().text_color(t.accent).child("in use")))
      .when(problems !== undefined, (el) => el.child(div().id(`${id}-unusable`).flex_none().text_size(12).font_semibold().text_color(t.ansi1).child("can't be used")))
      .when(!used && problems === undefined, (el) => el.child(div().flex_1()).child(button(t, `${id}-use`, "Use", { busy: false }, set.applying ? undefined : use))))
    .children((problems ?? []).map((problem, i) => div().id(`${id}-problem-${i}`).pl(UNDER_NAME).text_size(11).text_color(t.ansi1).child(`- ${problem}`)))
    .children(changeUnder(t, id, key, set, on));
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
