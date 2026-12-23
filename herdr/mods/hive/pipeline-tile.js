// The tile Pipeline of the layout hive-v3, across the top of its view Cards: how many
// cards of one factory are under way and need you, a column for each of its steps with
// the cards on it, those that need you first, and under them the step where cards pile
// up, when one has more than the others. pipeline.js works that out.
//
// main.js reads the cards. This draws them, and says why there are none in the words of
// the Agents section. The factories and their steps it reads itself, with factories.ts, as
// Cards comes on, every 60 seconds and as you go to another space, only while Cards shows
// and the window can be seen. Until they are read, and when they can't be, the columns are
// the steps that the cards have.
//
// The factory that shows is the one with the most cards under way when the cards of the
// Herdr space are first read. It is kept only here, so it lasts while Herdr runs, and the
// tile goes to another only once neither the space nor a card has that one any more. While
// that can't be told, as when hive can't tell the space or not all cards could be read, it stays.
//
// A click on a card picks it, which frames and tints it in the accent. card-pick.js keeps the pick,
// for other tiles to read too.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, window } from "herdr";
import { AGE_MS, COLORS, noCardsNote, unreadRepos } from "./agents.js";
import { pickCard, pickedCard } from "./card-pick.js";
import { MONO } from "./issues.js";
import { figureOf, needsOf } from "./needs.js";
import { factoryToShow, needsYou, pipelineOf, stoodFor, usedIn } from "./pipeline.js";
import { Reads } from "./reads.js";
import { figure } from "./runs-tile.js";
import { seen, sent } from "./seen.js";
import { current } from "./space-chat.js";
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
/** How strong the tint of the picked card is, as the design has it. */
const TINT = 0.13;

/** The folder of the factory that shows, by the id of the Herdr space. */
const kept = new Map();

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

export class PipelineTile {
  reads = new FactoryReads();
  /** Whether Cards showed and the window could be seen at the last look, and the Herdr space of the cards then. */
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

  /** Reads the factories when it is time to: when `timed`, or at once when Cards has just come on or the cards are those of another space. */
  look(cx, timed) {
    const { space } = seen();
    const moved = space !== this.space;
    this.on = isSeen();
    this.space = space;
    this.reads.look(cx, this.on, timed || moved);
  }

  draw(t, _narrow, _width, _height, cx) {
    this.look(cx, false); // It is also drawn while it doesn't show.
    const at = seen();
    const { data } = this.reads;
    return tile(t, at, needsOf(at, sent()), data, current(), Date.now(), kept, pickedCard());
  }
}

const isSeen = () => v3View() === "cards" && window()?.visible !== false;

/** The tile, for `at`, what the panel last read, as seen.js has it, what needsOf gives for it, `data`, what factories.ts last said, or null, the name of the hive space that you are in as `name`, and the factory that shows in each Herdr space as `kept`, where it keeps the one that it picks once cards were read. `picked` is the folder of the picked card, or null. */
function tile(t, at, { cards, known }, data, name, now, kept, picked) {
  const spaces = Array.isArray(data?.spaces) ? data.spaces : null;
  const used = usedIn(spaces, name);
  const folder = factoryToShow(cards, used.folders, kept.get(at.space) ?? null, known && used.all);
  if (folder !== null && !at.problem) kept.set(at.space, folder);
  const graph = spaces?.flatMap(({ factories }) => factories).find((factory) => factory.folder === folder)?.graph ?? null;
  const { under, needs, unplaced, columns, pile } = pipelineOf(cards, folder, graph);
  const note = noCardsNote(at);
  const notes = [
    ...(note === null ? [] : [[at.problem ? t.ansi1 : t.muted, note]]),
    ...unreadRepos(at).map((why) => [t.ansi1, why]),
    ...(data?.problem === undefined ? [] : [[t.ansi1, `Couldn't read the factories: ${data.problem}`]]),
  ];
  const tip = ["In no column, since hive can't tell the step:", ...unplaced.map(({ id, name, text }) => `${id ?? name}: ${text}`)].join("\n");
  return frame(t).gap(8)
    .child(h_flex().id("pipeline-head").flex_none().w_full().flex_wrap().gap_x(14).gap_y(4).items_baseline()
      .child(div().flex_none().text_size(13).font_semibold().text_color(t.foreground).child("Pipeline"))
      .child(div().id("pipeline-under").flex_none().when(unplaced.length > 0, (el) => el.tooltip(tip))
        .child(figure(t, HEAD, under === 1 ? "card under way" : "cards under way", [figureOf(under, known), t.foreground])))
      .child(div().id("pipeline-needs").flex_none().child(figure(t, HEAD, "need you", [figureOf(needs, known), needs > 0 ? t.blocked : t.muted]))))
    .children(notes.map(([color, text], i) => div().id(`pipeline-note-${i}`).flex_none().w_full().text_color(color).child(text)))
    .child(h_flex().id("pipeline-columns").flex_1().min_h(0).w_full().gap(6).items_stretch()
      .children(columns.map((one) => column(t, one, known, now, picked))))
    .when(pile !== null, (el) => el.child(h_flex().id("pipeline-pile").flex_none().w_full().gap(6).pt(7).items_center().border_t(1).border_color(t.border).text_size(11)
      .child(div().flex_none().size(LIGHT).bg(t.ansi1))
      .child(div().min_w(0).truncate().font_semibold().text_color(t.foreground).child(`${pile.step} is where cards pile up`))
      .child(div().flex_none().text_color(t.muted).child(`${pile.count} cards`))));
}

/** The column of a step, as pipelineOf gives it, whose cards scroll by themselves. */
function column(t, { step, cards, needs }, known, now, picked) {
  return v_flex().id(`pipeline-step-${step}`).flex_1().min_w(0).min_h(0).gap(6).p(9).rounded(8).border_1().border_color(t.border)
    .child(h_flex().flex_none().w_full().gap(6).items_baseline()
      .child(div().id(`pipeline-step-${step}-name`).min_w(0).truncate().font_semibold().text_color(t.foreground).tooltip(step).child(step))
      .child(div().flex_none().font_family(MONO).text_size(COUNT).line_height(1).font_semibold().text_color(cards.length > 0 ? t.foreground : t.dim).child(figureOf(cards.length, known)))
      .child(div().flex_1())
      .when(needs > 0, (el) => el.child(div().flex_none().text_size(10).font_semibold().text_color(t.blocked).child(`${needs} need you`))))
    .child(v_flex().id(`pipeline-step-${step}-cards`).flex_1().min_h(0).w_full().gap(5).pr(8).overflow_y_scrollbar()
      .children(cards.map((one) => card(t, one, now, one.folder === picked))));
}

/** A card: its light, which is hollow while it works, as in the design, and whose tooltip has the status, since a state is never told by its colour alone, and its title, then its name and how long it has stood so, and its text, if any. The picked one has its frame in the accent, and a faint tint of it behind its words, which takes no room. A click picks it. */
function card(t, { id, name, title, folder, status, since, text }, now, isPicked) {
  const color = t[COLORS[status]];
  const needs = needsYou({ status });
  const light = div().id(`pipeline-light-${folder}`).flex_none().size(LIGHT).tooltip(status);
  return v_flex().id(`pipeline-card-${folder}`).relative().flex_none().w_full().gap(3).px(9).py(7).rounded(7).bg(t.chrome).border_1().border_color(isPicked ? t.accent : needs ? color : t.border)
    .cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_event, cx) => pickCard(folder, cx))
    .when(isPicked, (el) => el.child(div().id(`pipeline-tint-${folder}`).absolute().top(0).left(0).size_full().rounded(6).bg(t.accent).opacity(TINT)))
    .child(h_flex().w_full().gap(6).items_start()
      .child(h_flex().flex_none().h(LINE).items_center()
        .child(status === "Working" ? light.border_1().border_color(color) : light.bg(color)))
      .child(div().id(`pipeline-title-${folder}`).flex_1().min_w(0).max_h(LINES * LINE).overflow_hidden().text_size(12).line_height(LINE / 12).font_semibold().text_color(t.foreground).tooltip(title).child(title)))
    .child(h_flex().w_full().gap(6).items_center().font_family(MONO).text_size(10)
      .child(div().id(`pipeline-name-${folder}`).flex_1().min_w(0).truncate().text_color(t.dim).tooltip(id ?? name).child(id ?? name))
      .child(div().id(`pipeline-time-${folder}`).flex_none().text_color(t.muted).child(stoodFor(since, now))))
    .when(Boolean(text), (el) => el.child(div().id(`pipeline-text-${folder}`).w_full().truncate().text_size(10).text_color(needs ? color : t.muted).when(needs, (el) => el.font_semibold()).tooltip(text).child(text)));
}

/** What `herdr-app check` draws, so that a mistake in any of the states fails it: a card in each state, with one that no column has and a step that only a label leads to, a picked card that needs you, nothing read yet, a read that failed after one that worked, a repo and the factories that can't be read, no card, and 40 cards on one step. */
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
/** Each is what the panel read and what factories.ts said, and the folder of the picked card where there is one. */
const SAMPLES = [
  [{ repo: "/code/api", cards: EACH }, FACTORIES],
  [{ repo: "/code/api", cards: EACH.slice(0, 3) }, FACTORIES, EACH[0].folder],
  [{}, null],
  [{ repo: "/code/api", cards: EACH.slice(0, 3), problem: "node ended with 1" }, FACTORIES],
  [{ repo: null, repos: [{ name: "api", folder: "/code/api" }], cards: EACH.slice(0, 3), unread: [{ name: "docs", why: "fatal: detected dubious ownership in repository at '/code/docs'" }] }, { problem: "EACCES: permission denied, scandir '/Users/you/.hive/spaces'" }],
  [{ repo: "/code/api", cards: [] }, FACTORIES],
  [{ repo: "/code/api", cards: MANY }, FACTORIES],
];

export function samples(t) {
  return SAMPLES.map(([at, data, picked = null], i) => div().id(`pipeline-tile-sample-${i}`).w(1200).h(500).flex_none().child(tile(t, at, needsOf(at, {}), data, "api", NOW, new Map(), picked)));
}
