// The tile Pipeline of the layout hive-v3, across the top of its view Cards: how many
// cards of one factory are under way and need you and how many merged today, a column for
// each of its steps with the cards on it, those that need you first, and a last one with
// the cards that merged today. Under a step's name is how long a card usually is in it, over
// a bar. Under the columns is the step where cards pile up, when one has more than the
// others. pipeline.js works that out.
//
// Before the steps is the column Todo, with the issues that wait to start and what each
// waits for. Those are what the section of Dependencies and Issues read, which goes on in
// every view of V3, so this asks Linear nothing. They go by the repo that is picked and not
// by the factory, which an issue has none of. The column is always there, and says why in
// it when they can't be read.
//
// main.js reads the cards. This draws them, and says why there are none in the words of
// card-list.js. The factories and their steps it reads itself, with factories.ts, as
// Cards comes on, every 60 seconds and as you go to another space, only while Cards shows
// and the window can be seen. Until they are read, and when they can't be, the columns are
// the steps that the cards have.
//
// The lines of the logs and the cards that merged it reads at the same times, with
// pipeline-reads.ts, of the repos that main.js last read, and at once when those are
// others. What it read of one space or its repos never shows for another.
//
// The factory that shows is the one with the most cards under way when the cards of the
// Herdr space are first read, until you pick another at the right of the head row, where
// each that the space uses or a card has is, when there are several. It is kept only here,
// so it lasts while Herdr runs, and the tile goes to another by itself only once neither
// the space nor a card has that one any more. While that can't be told, as when hive can't
// tell the space or not all cards could be read, it stays.
//
// In a space with several repos, a chip beside it picks one of them, or all, as at the
// start. That is kept here too, for each hive space that you are in there, until a read
// says that this space has no such repo that git opens, also when it has only one left.
// A read that failed, that couldn't use the space, or that is for one repo or another space,
// as when another terminal decides, can have no chips or others, but says no such thing. So
// the pick is back with the space's chips.
//
// While ALL is chosen in the space selector, it has the cards, the merged ones and the
// issues of every space on this computer, each with its space's name as a Tag, the
// factories of them all, and a chip for each repo of each space, such as `docs in acme`.
// The picks are then kept apart from those of each space. That of a repo holds until a read
// in which nothing was missing doesn't have that repo. all-spaces.js has what it goes by.
//
// The names of factories, repos, spaces, steps and cards are as others wrote them. The tile goes
// by them as they are, and draws them with signs for their control characters.
//
// A click on a card picks it, which frames and tints it in the accent. card-pick.js keeps the pick,
// for other tiles to read too.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, window } from "herdr";
import { listed } from "./all-spaces.js";
import { pill } from "./boxes.js";
import { AGE_MS, COLORS } from "./card-look.js";
import { noCardsNote, unreadRepos } from "./card-list.js";
import { take as run } from "./balance.js";
import { pickCard, pickedCard } from "./card-pick.js";
import { timeOf } from "./chart.js";
import { MONO, NO_SPACE, READ, READ_ACROSS, READ_ALL, STALE, isWrong, issuesHere, noSpaceTag } from "./issues.js";
import { figureOf, needsOf } from "./needs.js";
import { cardsOfRepo, factoriesOf, factoryToShow, mergedToday, needsYou, pipelineOf, repoToShow, reposOf, stoodFor, timesOf, todoOf, usedIn, usedInEach } from "./pipeline.js";
import { plain } from "./plain.js";
import { Reads } from "./reads.js";
import { figure } from "./runs-tile.js";
import { sent } from "./seen.js";
import { current } from "./space-chat.js";
import { repoTag } from "./switch.js";
import { issuesNote } from "./teams.js";
import { frame } from "./tile.js";
import { v3View } from "./v3-view.js";

/** How often it looks whether Cards has come on or you have gone to another space, and how often it reads the factories. */
const LOOK_MS = 2000;
const READ_MS = 60_000;
/** The sizes of the figures in the head row and over a column, as the design has them. */
const HEAD = 20;
const COUNT = 16;
/** How high a line of a card's title is, and how many it has at most. */
const LINE = 15;
const LINES = 2;
/** The size of a light. */
const LIGHT = 7;
/** How high the words under a column's name are, the bar under those, and the room between the two. */
const WORDS = 14;
const BAR = 3;
const BAR_GAP = 6;
/** How faint a merged card is, as in the design. */
const FAINT = 0.7;
/** How strong the tint of the picked card is, as the design has it. */
const TINT = 0.13;
/** The opacity of an issue that waits for another. */
const WAITS = 0.7;
/** The opacity of the fill that sets the columns Todo and Merged apart from the steps, as the design has it. */
const FILL = 0.016;

/** The folder of the factory that shows, by the id of the Herdr space, or ALL's, and the name of the repo that is picked, or null for all, by keyOf. With ALL chosen, that is the repo's folder in place of its name, by ALL's id. */
const kept = { factories: new Map(), repos: new Map() };

/** The key of a pick of a repo: the Herdr space `space`, and the folder of the hive space whose repos there are to choose from, as two of those can have repos of the same name. */
const keyOf = (space, hiveSpace) => JSON.stringify([space ?? null, hiveSpace ?? null]);

/** What factories.ts says, or `{ problem }` when the factories couldn't be read. An old list would pass for the one now. */
async function take() {
  try {
    const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/factories.ts`]);
    if (code !== 0) throw new Error(stderr.split("\n").find((line) => line.includes("Error: "))?.split("Error: ")[1] ?? `node ended with ${code}`);
    return JSON.parse(stdout);
  } catch (error) {
    return { problem: error.message };
  }
}

/** The reads of the factories. */
class FactoryReads extends Reads {
  /** What factories.ts last said, or null before it has. */
  data = null;

  async take(cx) {
    const before = JSON.stringify(this.data);
    this.data = await take();
    if (JSON.stringify(this.data) !== before) cx.notify(); // A redraw draws the whole window again.
  }
}

/** The reads of the logs and of the cards that merged. */
class LogReads extends Reads {
  /** What pipeline-reads.ts last said of the repos of `place`, or `{ problem }` when it couldn't be run, or null before it has. */
  data = null;
  /** The repos to read, as placeOf gives them. */
  place = { key: null, folders: [] };

  /** The same as of Reads, of the repos that main.js last read. Of others than before, it drops what it had and reads at once. */
  look(cx, reads, timed) {
    const place = placeOf(listed());
    const moved = place.key !== this.place.key;
    this.place = place;
    if (moved) this.data = null;
    super.look(cx, reads && place.folders.length > 0, timed || moved);
  }

  async take(cx) {
    const { key, folders } = this.place;
    const data = await run("pipeline-reads.ts", ...folders);
    if (key !== this.place.key) { // It is of other repos, and Reads has left out the read of these meanwhile.
      if (this.reading) await this.take(cx);
      return;
    }
    const isNew = JSON.stringify(data) !== JSON.stringify(this.data);
    this.data = data;
    if (isNew) cx.notify(); // A redraw draws the whole window again.
  }
}

/** The main folders of the repos that the panel last read, as `at`, and as `key` what tells them and the Herdr space from others. They are also there after a read of the cards that failed, which has no `repos` but with ALL chosen. */
function placeOf({ all = false, space = null, repo = null, across = null, repos }) {
  const folders = (all ? repos : across?.repos)?.map(({ folder }) => folder) ?? (repo === null ? [] : [repo]);
  return { key: JSON.stringify([space, folders]), folders };
}

export class PipelineTile {
  reads = new FactoryReads();
  logs = new LogReads();
  /** Whether Cards showed and the window could be seen at the last look, and the Herdr space of the cards then, or ALL. */
  on = false;
  space = undefined;

  constructor(cx) {
    if (checking()) return;
    cx.timer.every(LOOK_MS, (cx) => {
      const wasOn = this.on;
      this.look(cx, false);
      if (this.on && !wasOn) cx.notify(); // The times weren't drawn again meanwhile.
    });
    cx.timer.every(READ_MS, (cx) => this.look(cx, true));
    cx.timer.every(AGE_MS, (cx) => {
      if (isSeen()) cx.notify();
    });
    this.look(cx, false);
  }

  /** Reads the factories and the logs when it is time to: when `timed`, or at once when Cards has just come on or the cards are those of another space, and the logs also when they are of other repos. */
  look(cx, timed) {
    const { space } = listed();
    const moved = space !== this.space;
    this.on = isSeen();
    this.space = space;
    this.reads.look(cx, this.on, timed || moved);
    this.logs.look(cx, this.on, timed);
  }

  draw(t, _narrow, _width, _height, cx) {
    this.look(cx, false); // It is also drawn while it doesn't show.
    const at = listed();
    const { data } = this.reads;
    return tile(t, at, needsOf(at, sent()), data, this.logs.data, issuesHere(), current(), Date.now(), kept, pickedCard());
  }
}

const isSeen = () => v3View() === "cards" && window()?.visible !== false;

/**
 * The repos that there are to choose from, as `choices`, each with its `key` in `picks`, those kept, its `name` and the id
 * of its chip, and the picked one, or null for all of them: as `repo`, as cardsOfRepo takes it, with its key as `shown`, its main folder as
 * `main`, and whether its cards could be read, as `isRead`. `picksOf` is the key of the pick in `picks`. It drops each pick
 * of a repo that `at`, what the panel lists, says is gone, so that the repo isn't picked again unasked once it is back.
 */
function repoPicks(at, picks) {
  if (at.all) {
    const picksOf = at.space;
    if (at.read && !at.problem && at.unread.length === 0 && !at.repos.some(({ folder }) => folder === picks.get(picksOf))) picks.delete(picksOf);
    const choices = at.repos.length > 1 ? at.repos.map(({ folder, name }) => ({ key: folder, name, id: `pipeline-repo-${folder}` })) : [];
    const repo = (choices.length > 0 && at.repos.find(({ folder }) => folder === picks.get(picksOf))) || null;
    const main = repo?.folder ?? null;
    return { choices, picksOf, repo, shown: main, main, isRead: repo?.isRead ?? true };
  }
  for (const [folder, names] of Object.entries(at.reposIn ?? {})) {
    const key = keyOf(at.space, folder);
    if (!names.includes(picks.get(key))) picks.delete(key);
  }
  const names = reposOf(at.repos);
  const picksOf = keyOf(at.space, at.hiveSpace);
  const repo = repoToShow(names, picks.get(picksOf) ?? null);
  const main = repo === null ? null : at.repos.find((one) => one.name === repo).folder;
  return { choices: names.map((name) => ({ key: name, name })), picksOf, repo, shown: repo, main, isRead: !(at.unread ?? []).some((one) => one.name === repo) };
}

/** The tile, for `at`, what the panel last read, as `listed` of all-spaces.js gives it, what needsOf gives for it, `data`, what factories.ts last said, or null, `logs`, what pipeline-reads.ts last said, or null, the `issues` of the space, or of every one with ALL chosen, as issuesHere gives them, the name of the hive space that you are in as `name`, and the factories that show and the repos that are picked as `kept`, where it keeps the factory that it picks once cards were read, and what a click picks. `picked` is the folder of the picked card, or null. */
function tile(t, at, { cards, known: allKnown }, data, logs, issues, name, now, kept, picked) {
  const spaces = Array.isArray(data?.spaces) ? data.spaces : null;
  const used = at.all ? usedInEach(spaces, at.hiveSpaces) : usedIn(spaces, name);
  const folder = factoryToShow(cards, used.folders, kept.factories.get(at.space) ?? null, allKnown && used.all);
  if (folder !== null && !at.problem) kept.factories.set(at.space, folder);
  const { choices, picksOf, repo, shown, main, isRead } = repoPicks(at, kept.repos);
  const known = repo === null ? allKnown : !at.problem && isRead;
  const graph = spaces?.flatMap(({ factories }) => factories).find((factory) => factory.folder === folder)?.graph ?? null;
  const { under, needs, unplaced, columns, pile } = pipelineOf(cardsOfRepo(cards, repo), folder, graph);
  const times = timesOf(columns.map(({ step }) => step), logs?.lines ?? [], main, now);
  const merged = mergedToday(logs?.merged ?? [], folder, main, now);
  const mergedCount = figureOf(merged.length, logs !== null && logs.problem === undefined);
  const todo = todoOf(issues, repo);
  // Always a dash while they can't be read, also with those of the read before. A space of which nothing could be read may have some of a team that isn't known.
  const waiting = figureOf(todo.known ? todo.issues.length : 0, todo.known && (issues.missing ?? []).length === 0);
  const spaceOf = at.all ? (folder) => at.repos.find((one) => one.folder === folder)?.spaceName : () => undefined;
  const pickIn = (picks, key) => (picked, cx) => {
    picks.set(key, picked);
    cx.notify();
  };
  const note = noCardsNote(at);
  const notes = [
    ...(note === null ? [] : [[at.problem ? t.ansi1 : t.muted, note]]),
    ...unreadRepos(at).map((why) => [t.ansi1, why]),
    ...(at.elsewhere ? [[t.muted, at.elsewhere]] : []),
    ...(data?.problem === undefined ? [] : [[t.ansi1, `Couldn't read the factories: ${data.problem}`]]),
    ...(logs?.unread ?? []).map((one) => [t.ansi1, `Couldn't read the log of ${nameOf(at, one.repo)}: ${one.why}`]),
  ];
  const tip = plain(["In no column, since hive can't tell the step:", ...unplaced.map(({ id, name, text }) => `${id ?? name}: ${text}`)].join("\n"));
  return frame(t).gap(8)
    .child(h_flex().id("pipeline-head").flex_none().w_full().flex_wrap().gap_x(14).gap_y(4).items_baseline()
      .child(div().flex_none().text_size(13).font_semibold().text_color(t.foreground).child("Pipeline"))
      .child(div().id("pipeline-under").flex_none().when(unplaced.length > 0, (el) => el.tooltip(tip))
        .child(figure(t, HEAD, under === 1 ? "card under way" : "cards under way", [figureOf(under, known), t.foreground])))
      .child(div().id("pipeline-needs").flex_none().child(figure(t, HEAD, "need you", [figureOf(needs, known), needs > 0 ? t.blocked : t.muted])))
      .child(div().id("pipeline-wait").flex_none().child(figure(t, HEAD, "wait to start", [waiting, t.dim])))
      .child(div().id("pipeline-merged-count").flex_none().child(figure(t, HEAD, "merged today", [mergedCount, merged.length > 0 ? t.done : t.muted])))
      .child(div().flex_1())
      .children(factorySwitch(t, factoriesOf(cards, used.folders, folder), folder, pickIn(kept.factories, at.space)))
      .children(repoChips(t, choices, shown, pickIn(kept.repos, picksOf))))
    .children(notes.map(([color, text], i) => div().id(`pipeline-note-${i}`).flex_none().w_full().text_color(color).child(plain(text))))
    .child(h_flex().id("pipeline-columns").flex_1().min_h(0).w_full().gap(6).items_stretch()
      .child(todoColumn(t, todo, waiting, issues))
      .children(columns.map((one) => column(t, one, times.get(one.step), known, now, picked)))
      .child(mergedColumn(t, merged, mergedCount, logs?.problem, spaceOf)))
    .child(h_flex().id("pipeline-foot").flex_none().w_full().gap(14).pt(7).items_center().border_t(1).border_color(t.border).text_size(11)
      .when(pile !== null, (el) => el.child(h_flex().id("pipeline-pile").min_w(0).gap(6).items_center()
        .child(div().flex_none().size(LIGHT).bg(t.ansi1))
        .child(div().min_w(0).truncate().font_semibold().text_color(t.foreground).child(`${plain(pile.step)} is where cards pile up`))
        .child(div().flex_none().text_color(t.muted).child(`${pile.count} cards`))))
      .child(div().flex_1())
      .child(div().min_w(0).truncate().text_color(t.muted).child("the bar under each step is its median time, over the last 7 days")));
}

/** The name of the repo in `folder`: that of its link in the space, or its folder's with one repo. With ALL chosen, it has that of its space too. */
const nameOf = ({ repos, across }, folder) => [...(repos ?? []), ...(across?.repos ?? [])].find((one) => one.folder === folder)?.name ?? folder.split("/").at(-1);

/** The switch between `factories`, as factoriesOf gives them, with the one that `shows` filled, in the form of `choices` of scaling-tile.js, or nothing with fewer than two. Only the others take a click. Two can have the same name, so each has its folder in its tooltip. */
function factorySwitch(t, factories, shows, pick) {
  if (factories.length < 2) return [];
  const buttons = factories.map(({ folder, name }) => {
    const button = h_flex().id(`pipeline-factory-${folder}`).flex_none().h(20).px(9).items_center().rounded(5).text_size(11).tooltip(plain(folder)).child(plain(name));
    if (folder === shows) return button.bg(t.foreground).text_color(t.background).font_semibold();
    return button.text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_event, cx) => pick(folder, cx));
  });
  return [h_flex().min_w(0).gap(6).items_center()
    .child(div().flex_none().text_size(11).text_color(t.muted).child("Factory"))
    .child(h_flex().id("pipeline-factories").min_w(0).flex_wrap().p(2).gap(2).rounded(7).border_1().border_color(t.input).children(buttons))];
}

/** A chip for all repos and one for each of `choices`, as repoPicks gives them, with that of the key `shows`, or of all with null, filled, or nothing with no choices. Only the others take a click. */
function repoChips(t, choices, shows, pick) {
  if (choices.length === 0) return [];
  return [h_flex().id("pipeline-repos").min_w(0).flex_wrap().gap(2).items_center()
    .children([{ key: null, name: "All repos" }, ...choices].map(({ key, name, id }) => pill(t, plain(name), key === shows, 0, key === shows ? undefined : (cx) => pick(key, cx), { id })))];
}

/** A column with nothing in it yet, as wide as the others. */
const box = (t, id) => v_flex().id(id).flex_1().min_w(0).min_h(0).gap(6).p(9).rounded(8).border_1().border_color(t.border);
/** What a column's cards or issues are in, which scrolls by itself. */
const list = (id) => v_flex().id(id).flex_1().min_h(0).w_full().gap(5).pr(8).overflow_y_scrollbar();

/** What is under a column's name, as high in each, also with nothing in it, so that the cards of all of them start level. */
const underName = (id) => v_flex().id(id).flex_none().w_full().h(WORDS + BAR_GAP + BAR).gap(BAR_GAP);
const underWords = (t, words) => div().flex_none().w_full().h(WORDS).truncate().text_size(10).text_color(t.muted).child(words);

/** The column Todo: the issues that wait to start, as todoOf gives them, with how many as `count`. While they can't be read, or haven't been, it says why over those of the read before, by `state`, which issuesHere gives. */
function todoColumn(t, { known, issues }, count, state) {
  const note = known ? null : issuesNote({ ...state, count: state.list?.length ?? null });
  return box(t, "pipeline-todo").relative()
    // The fill is apart from what is in the column, since only it is thinned.
    .child(div().id("pipeline-todo-tint").absolute().top(0).left(0).size_full().rounded(8).bg(t.foreground).opacity(FILL))
    .child(h_flex().id("pipeline-todo-head").flex_none().w_full().gap(6).items_baseline()
      .child(div().min_w(0).truncate().font_semibold().text_color(t.muted).child("Todo"))
      .child(div().flex_none().font_family(MONO).text_size(COUNT).line_height(1).font_semibold().text_color(t.dim).child(count)))
    .child(underName("pipeline-todo-time").child(underWords(t, "waits to start")))
    .child(list("pipeline-todo-issues")
      .when(note !== null, (el) => el.child(div().id("pipeline-todo-note").flex_none().w_full().text_size(11).text_color(isWrong(state) ? t.ansi1 : t.muted).child(plain(note))))
      .children(issues.map((one) => waitingIssue(t, one))));
}

/** What is between the title and the name of a card or an issue while ALL is chosen: a line with the Tag of its space, `name`, cut where the column is narrower. With no `name`, there is none. */
const spaceLine = (t, id, name) => (name === undefined ? [] : [lineOf(repoTag(t, id, plain(name)).max_w_full())]);
const lineOf = (tag) => h_flex().w_full().min_w(0).child(tag);

/** An issue in the column Todo: its title, with ALL chosen its space or that it has none, its name and the issue that it waits for, if any, when it is fainter and its light is dim. The light's tooltip has its status in Linear. */
function waitingIssue(t, { id, waitsFor, space, ...its }) {
  const spaceId = `pipeline-issue-space-${id}`;
  const [name, title, status] = [its.name, its.title, its.status].map(plain);
  const waits = waitsFor === null ? null : plain(`waits for ${waitsFor}`);
  return v_flex().id(`pipeline-issue-${id}`).flex_none().w_full().gap(3).px(9).py(7).rounded(7).bg(t.chrome).border_1().border_color(t.border)
    .when(waits !== null, (el) => el.opacity(WAITS))
    .child(titled(t, div().id(`pipeline-issue-light-${id}`).flex_none().size(LIGHT).tooltip(status).bg(waits === null ? t.foreground : t.dim), `pipeline-issue-title-${id}`, title))
    .children(space === null ? [lineOf(noSpaceTag(t, spaceId, NO_SPACE))] : spaceLine(t, spaceId, space))
    .child(div().id(`pipeline-issue-name-${id}`).w_full().truncate().font_family(MONO).text_size(10).text_color(t.dim).tooltip(name).child(name))
    .when(waits !== null, (el) => el.child(div().id(`pipeline-issue-waits-${id}`).w_full().truncate().text_size(10).text_color(t.muted).tooltip(waits).child(waits)));
}

/** The first row of a card or an issue: its `light`, and its title on two lines at most, with all of it in the tooltip. */
function titled(t, light, id, title) {
  return h_flex().w_full().gap(6).items_start()
    .child(h_flex().flex_none().h(LINE).items_center().child(light))
    .child(div().id(id).flex_1().min_w(0).max_h(LINES * LINE).overflow_hidden().text_size(12).line_height(LINE / 12).font_semibold().text_color(t.foreground).tooltip(title).child(title));
}

/** The column of a step, as pipelineOf gives it, with its `time`, as timesOf gives it, or undefined with none. */
function column(t, { step, cards, needs }, time, known, now, picked) {
  return box(t, `pipeline-step-${step}`)
    .child(h_flex().flex_none().w_full().gap(6).items_baseline()
      .child(div().id(`pipeline-step-${step}-name`).min_w(0).truncate().font_semibold().text_color(t.foreground).tooltip(plain(step)).child(plain(step)))
      .child(div().flex_none().font_family(MONO).text_size(COUNT).line_height(1).font_semibold().text_color(cards.length > 0 ? t.foreground : t.dim).child(figureOf(cards.length, known)))
      .child(div().flex_1())
      .when(needs > 0, (el) => el.child(div().flex_none().text_size(10).font_semibold().text_color(t.blocked).child(`${needs} need you`))))
    .child(underName(`pipeline-step-${step}-time`)
      .when(time !== undefined, (el) => el
        .child(underWords(t, `median ${stoodFor(0, time.median * 1000)}`))
        .child(div().flex_none().w_full().h(BAR).rounded(2).bg(t.border)
          .child(div().id(`pipeline-step-${step}-bar`).w(`${time.share}%`).h(BAR).rounded(2).bg(t.accent)))))
    .child(list(`pipeline-step-${step}-cards`)
      .children(cards.map((one) => card(t, one, now, one.folder === picked))));
}

/** The last column: the cards that merged today, as mergedToday gives them, how many as `count` says it, and why they can't be read, if so, as `problem`. `spaceOf` gives the name of the space of the repo in a folder, for its Tag, or undefined for none. */
function mergedColumn(t, merged, count, problem, spaceOf) {
  return box(t, "pipeline-merged").relative()
    // The fill is apart from what is in the column, since only it is thinned.
    .child(div().id("pipeline-merged-tint").absolute().top(0).left(0).size_full().rounded(8).bg(t.foreground).opacity(FILL))
    .child(h_flex().flex_none().w_full().gap(6).items_baseline()
      .child(div().min_w(0).truncate().font_semibold().text_color(t.muted).child("Merged"))
      .child(div().flex_none().font_family(MONO).text_size(COUNT).line_height(1).font_semibold().text_color(t.dim).child(count)))
    .child(underName("pipeline-merged-time").child(underWords(t, "today")))
    .child(list("pipeline-merged-cards")
      .when(problem !== undefined, (el) => el.child(div().flex_none().w_full().text_color(t.ansi1).child(plain(`Couldn't read the medians and what merged: ${problem}`))))
      .children(merged.map((one, i) => mergedCard(t, one, i, spaceOf(one.repo)))));
}

/** The box of a card, with its light and its title, on two lines at most, and what is `behind` its words, if anything. */
function cardBox(t, id, titleId, light, title, behind = []) {
  return v_flex().id(id).relative().flex_none().w_full().gap(3).px(9).py(7).rounded(7).bg(t.chrome).border_1()
    .children(behind)
    .child(titled(t, light, titleId, title));
}

/** A card that merged: its title, the name of its `space`, if it has one here, then its name and when it merged, by the local time. */
function mergedCard(t, { time, ...its }, i, space) {
  const [name, title] = [its.name, its.title].map(plain);
  const light = div().id(`pipeline-merged-light-${i}`).flex_none().size(LIGHT).tooltip("Merged").bg(t.done);
  return cardBox(t, `pipeline-merged-card-${i}`, `pipeline-merged-title-${i}`, light, title).border_color(t.border).opacity(FAINT)
    .children(spaceLine(t, `pipeline-merged-space-${i}`, space))
    .child(h_flex().w_full().gap(6).items_center().font_family(MONO).text_size(10)
      .child(div().id(`pipeline-merged-name-${i}`).flex_1().min_w(0).truncate().text_color(t.dim).tooltip(name).child(name))
      .child(div().flex_none().text_color(t.muted).child(timeOf(Date.parse(time)))));
}

/** A card: its light, which is hollow while it works, as in the design, and whose tooltip has the status, since a state is never told by its colour alone, and its title, with ALL chosen the name of its space, then its name and how long it has stood so, and its text, if any. The picked one has its frame in the accent, and a faint tint of it behind its words, which takes no room. A click picks it. */
function card(t, { id, name, folder, status, since, spaceName, ...its }, now, isPicked) {
  const [called, title, text] = [id ?? name, its.title, its.text].map(plain);
  const color = t[COLORS[status]];
  const needs = needsYou({ status });
  const light = div().id(`pipeline-light-${folder}`).flex_none().size(LIGHT).tooltip(status);
  const tint = isPicked ? [div().id(`pipeline-tint-${folder}`).absolute().top(0).left(0).size_full().rounded(6).bg(t.accent).opacity(TINT)] : [];
  return cardBox(t, `pipeline-card-${folder}`, `pipeline-title-${folder}`, status === "Working" ? light.border_1().border_color(color) : light.bg(color), title, tint).border_color(isPicked ? t.accent : needs ? color : t.border)
    .cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_event, cx) => pickCard(folder, cx))
    .children(spaceLine(t, `pipeline-space-${folder}`, spaceName))
    .child(h_flex().w_full().gap(6).items_center().font_family(MONO).text_size(10)
      .child(div().id(`pipeline-name-${folder}`).flex_1().min_w(0).truncate().text_color(t.dim).tooltip(called).child(called))
      .child(div().id(`pipeline-time-${folder}`).flex_none().text_color(t.muted).child(stoodFor(since, now))))
    .when(Boolean(text), (el) => el.child(div().id(`pipeline-text-${folder}`).w_full().truncate().text_size(10).text_color(needs ? color : t.muted).when(needs, (el) => el.font_semibold()).tooltip(text).child(text)));
}

/** What `herdr-app check` draws, so that a mistake in any of the states fails it: a card in each state, with one that no column has and a step that only a label leads to, a picked card that needs you, nothing read yet, a read that failed after one that worked, a repo and the factories that can't be read, no card, 40 cards on one step, two factories and several repos, with one of the repos picked, and medians and cards that merged, those of a log that can't be read, and none since the script failed. The issues are read, of a read before one that failed, not read yet, none, and those of several repos. */
const FOLDER = "/Users/you/.hive/hive/factories/default";
const STEPS = ["plan", "build", "review", "pr"];
const NOW = 1_000_000_000;
const FACTORIES = {
  spaces: [{
    name: "api",
    uses: { folder: FOLDER },
    factories: [{
      folder: FOLDER,
      graph: {
        steps: ["research", ...STEPS].map((name) => ({ name })),
        starts: [{ step: "research", label: "Flow/research" }, { step: "plan" }],
        edges: ["research", ...STEPS].map((from, i) => ({ from, to: STEPS[i] ?? "end" })),
      },
    }],
  }],
};
const sample = (name, status, at, more = {}) => ({ id: null, title: `The card ${name}`, name, folder: `/code/api-worktrees/${name}`, status, text: "", since: NOW - 3_900_000, steps: STEPS, at, factory: FOLDER, ...more });
const EACH = [
  sample("export-orders", "Asking", 0, { id: "LAB-123", text: "plan asks: Should the file have a header line?" }),
  sample("sort-the-orders", "Stuck", 1, { id: "LAB-131", title: "Sort the orders by the date on which the customer paid for the last of them", text: "build failed: There is no orders table." }),
  sample("add-a-json-flag", "Working", 1, { text: "build, running the tests: 143 of about 185" }),
  sample("round-the-prices", "Working", 1),
  sample("count-the-orders", "Approve?", 0, { id: "LAB-132", text: "after plan: Approve the plan, or say what to change." }),
  sample("show-a-total", "See PR", 4, { id: "LAB-126", text: "ready to merge" }),
  sample("page-through", "No PR", 4, { text: "ended after review, with no pull request" }),
  sample("filter-by-customer", "On PR", 4, { text: "waits for the checks" }),
  sample("compare-the-couriers", "Working", 0, { steps: ["research", ...STEPS] }),
  sample("gone", "Stuck", 0, { steps: [], text: "Its factory can't be read." }),
];
const MANY = Array.from({ length: 40 }, (_, i) => sample(`card-${i}`, "Working", 1));
const ACROSS = [
  ...EACH.slice(0, 4).map((one, i) => ({ ...one, repo: i % 2 === 0 ? "api" : "web" })),
  sample("write-the-guide", "Working", 0, { repo: "web", steps: ["write", "check"], factory: "/Users/you/.hive/spaces/api/factories/docs" }),
];
/** What pipeline-reads.ts says, of a repo with medians and cards that merged, and with a log that can't be read. */
const at = (minutes) => new Date(NOW - minutes * 60_000).toISOString();
const LOGS = {
  merged: [
    { repo: "/code/api", time: at(5), name: "LAB-119", title: "Sort by date", factory: FOLDER },
    { repo: "/code/api", time: at(2), name: "#12", title: "Round the totals of all the orders that a customer has paid for since the first one" },
  ],
  lines: [["plan", 540], ["build", 1860], ["review", 0]].map(([step, seconds]) => ({ repo: "/code/api", time: at(60), step, event: "done", seconds })),
  unread: [{ repo: "/code/docs", why: "EISDIR: illegal operation on a directory, read" }],
};
const NO_ISSUES = { ...READ, list: [], all: [] };
/** Each is what the panel read, what factories.ts said, the issues, the repo that is picked, if one is, the folder of the picked card, if one is, and what pipeline-reads.ts said, if it has. */
const SAMPLES = [
  [{ repo: "/code/api", cards: EACH }, FACTORIES, READ, null, null, LOGS],
  [{ repo: "/code/api", cards: [] }, FACTORIES, NO_ISSUES, null, null, { problem: "EISDIR: illegal operation on a directory, read" }],
  [{ repo: "/code/api", cards: EACH.slice(0, 3) }, FACTORIES, NO_ISSUES, null, EACH[0].folder],
  [{}, null, { teams: [], list: null, problem: null, looking: true }],
  [{ repo: "/code/api", cards: EACH.slice(0, 3), problem: "node ended with 1" }, FACTORIES, STALE],
  [{ repo: null, repos: [{ name: "api", folder: "/code/api" }], cards: EACH.slice(0, 3), unread: [{ name: "docs", why: "fatal: detected dubious ownership in repository at '/code/docs'" }] }, { problem: "EACCES: permission denied, scandir '/Users/you/.hive/spaces'" }, NO_ISSUES],
  [{ repo: "/code/api", cards: [] }, FACTORIES, NO_ISSUES],
  [{ repo: "/code/api", cards: MANY }, FACTORIES, READ],
  [{ repo: null, repos: ["api", "web", "docs"].map((name) => ({ name, folder: `/code/${name}` })), cards: ACROSS }, FACTORIES, READ_ACROSS, "web"],
];

export function samples(t) {
  return drawn(t, "pipeline-tile-sample", SAMPLES);
}

/** What `herdr-app check` draws with ALL chosen, as SAMPLES has it, with what `listed` gives: the cards, merged ones and issues of two spaces, each with its Tag, and a log that can't be read, a picked repo beside one that can't be read and a space on another computer, and nothing read yet. */
const EVERY = {
  all: true,
  space: "hive-all",
  read: true,
  cards: EACH.slice(0, 5).map((one, i) => ({ ...one, ...(i % 2 === 0 ? { repo: "api", herdrSpace: "s1", spaceName: "api" } : { repo: "docs", herdrSpace: "s2", spaceName: "a-space-with-a-name-that-is-wider-than-its-column" }) })),
  repos: [["api", "s1", "api"], ["docs", "s2", "a-space-with-a-name-that-is-wider-than-its-column"]].map(([repo, herdrSpace, spaceName]) => ({ name: `${repo} in ${spaceName}`, repo, folder: `/code/${repo}`, herdrSpace, spaceName, hiveSpace: spaceName, links: null, isRead: repo === "api" })),
  hiveSpaces: ["api"],
  unread: [],
  elsewhere: null,
};
const ALL_SAMPLES = [
  [EVERY, FACTORIES, READ_ALL, null, null, LOGS],
  [{ ...EVERY, unread: [{ name: "docs in web", why: "fatal: detected dubious ownership in repository at '/code/docs'" }], elsewhere: "shop is on another computer, so its cards aren't here." }, FACTORIES, READ_ALL, "/code/api", EACH[0].folder, LOGS],
  [{ ...EVERY, read: false, cards: undefined, repos: [], hiveSpaces: [] }, null, { teams: [], list: null, problem: null, looking: true, every: true }],
];

export function allSamples(t) {
  return drawn(t, "pipeline-tile-all-sample", ALL_SAMPLES);
}

function drawn(t, id, samples) {
  return samples.map(([at, data, issues, repo = null, picked = null, logs = null], i) => div().id(`${id}-${i}`).w(1200).h(500).flex_none()
    .child(tile(t, at, needsOf(at, {}), data, logs, issues, "api", NOW, { factories: new Map(), repos: new Map([[at.all ? at.space : keyOf(at.space, at.hiveSpace), repo]]) }, picked)));
}
