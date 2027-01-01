// Where the Dependencies tab places the space's open issues: each as a small card,
// in a column by how many steps it waits for, which is one past its deepest
// blocker, and those with no relation at all in rows of their own below. The
// cards are the space's own issues, which ownIssues gives, and another space's
// issue that blocks one of them. With ALL chosen in the space selector, they are
// the issues of every space. It also counts how far the sub-issues of a parent
// are, and puts them in order, for its card. It imports nothing of Herdr's, so that
// the tests can run it.
import { rounded } from "./flow.js";
import { SPACE, ownIssues } from "./groups.js";

/** How wide a card is, how high it is at least, and with a row of bars, so that there is room under them, how far apart the columns are, and how far a heading is above the first card under it. Both heights are a whole number of PORT, so that the ports of all the cards are at the same heights. */
const CARD_W = 112;
const CARD_H = 48;
const BARS_H = 64;
const COLUMN = 160;
const HEADING = 28;
/** Where the graph starts, how far No relations is below it, and the room left under all of it. */
const LEFT = 16;
const TOP = 8;
const APART = 32;
const BOTTOM = 8;
/** How wide the gap between two columns is at least, how far apart the ports on a card's edge are, which is also how far apart cards are in a column and the tracks under them, and how far apart the lanes of a gap are, as in the design. A gap has room for its lanes and this much more at each side. */
const GAP = COLUMN - CARD_W;
const PORT = 16;
const LANE = 8;
const SIDE = 16;
/** The room that a track or a loop's lane has for its line, half of it on each side. */
const LINE = 2;
/** In how many short lines a curve across a gap is drawn, and how round the corners of a loop are. */
const CURVE_STEPS = 12;
const BEND = 8;
/** How far before the blocked card's edge a line ends, and how long the chevron on that edge is and how far it goes to each side of the line. */
const SHORT = 5;
const CHEVRON = 6;
const CHEVRON_SIDE = 4;

/** The heading of the column of the issues that wait for `steps` steps. */
function headingOf(steps) {
  if (steps === 0) return "Nothing blocks it";
  return `Waits for ${steps} step${steps === 1 ? "" : "s"}`;
}

/**
 * How far each of an issue's sub-issues is, in the order of the bars on its card: "done" for each that is done, then
 * "inProgress" and then "notStarted". One that is trashed, cancelled or a duplicate doesn't count, so it isn't there.
 */
export function subIssueKinds(issue) {
  const types = (issue.subIssues ?? []).filter(({ type, trashed }) => !trashed && type !== "canceled" && type !== "duplicate").map(({ type }) => type);
  const done = types.filter((type) => type === "completed");
  const inProgress = types.filter((type) => type === "started");
  const notStarted = types.filter((type) => type !== "completed" && type !== "started");
  return [...done.map(() => "done"), ...inProgress.map(() => "inProgress"), ...notStarted.map(() => "notStarted")];
}

/**
 * How many of an issue's sub-issues are done, in progress and not started, and how many there are in all, or null when
 * it is no parent. An issue is a parent only when it has a sub-issue that counts, as subIssueKinds has it. hive builds
 * the sub-issues of a parent, and never the parent itself.
 */
export function subIssueCounts(issue) {
  const kinds = subIssueKinds(issue);
  if (kinds.length === 0) return null;
  const count = (kind) => kinds.filter((one) => one === kind).length;
  return { done: count("done"), inProgress: count("inProgress"), notStarted: count("notStarted"), total: kinds.length };
}

/**
 * Where the cards go. `issues` are those of the space's own that the search finds, `all` the team's whole list, which
 * the blockers come from, `label` the space's, as ownIssues has it, `width` how wide the graph can be before a row
 * of No relations wraps, and `hasSteps` tells of an issue whether it has a card of the repo with steps. With `label`
 * null, as with ALL chosen, whose `all` is the list of every space's teams, each issue counts as the space's own, so that
 * a blocker is a card whichever space it is of, and none is another space's.
 *
 * A card has a row of bars when its issue has sub-issues that count or `hasSteps`, and is then 64 high at least, and any
 * other 48. The cards of No relations fill its rows from the left, and each is 16 under the one above it in its column.
 *
 * The graph has the space's own issues of `all`, and each other issue of `all` that blocks one of them, in the order of
 * `all`. A relation counts only between two of those, so a blocker that is closed or of another team isn't one. Walking
 * them in that order, each over its blockers, a blocker that the walk is still on closes a loop, and that relation
 * doesn't count toward the columns. An issue that no counted relation blocks is in the first column, and any other is one
 * past its deepest blocker. One with no relation at all, either way, is in No relations. That is all worked out on the
 * whole graph, so that a search moves no card. Then only those show that are in `issues`, and another space's issue that
 * blocks one of those. A column with none that show is left out, and the cards that show close up, in the list's order.
 *
 * Each relation between two cards that show has a connector, from the blocker's right edge to the blocked card's left
 * edge, which connectorsOf works out.
 *
 * It gives the columns that show, each with its heading and that heading's box, the cards in them and those of No
 * relations, each with its issue, the name of its space when that isn't this one, its column, its row and its box, the
 * connectors as `links`, each with the ids of its blocker, `from`, and of what it blocks, `to`, the `points` that its
 * line goes through, and the three of the `chevron` at its end, how far down the heading of No relations is, and how wide
 * and high the whole of it is.
 */
export function graphOf(issues, all, label, width, hasSteps = (_issue) => false) {
  const own = new Set(ownIssues(all, label).map(({ id }) => id));
  const listed = new Map(all.map((issue) => [issue.id, issue]));
  const blockersOf = (issue) => issue.blockers.map(({ id }) => listed.get(id)).filter(Boolean);
  const blocking = new Set(all.filter(({ id }) => own.has(id)).flatMap((issue) => blockersOf(issue).map(({ id }) => id)));
  const graph = all.filter(({ id }) => own.has(id) || blocking.has(id));
  const inGraph = new Set(graph.map(({ id }) => id));
  const relations = new Map(graph.map((issue) => [issue.id, blockersOf(issue).filter(({ id }) => inGraph.has(id))]));
  const related = new Set();
  for (const [id, blockers] of relations) {
    if (blockers.length > 0) related.add(id);
    for (const blocker of blockers) related.add(blocker.id);
  }
  const steps = stepsOf(graph, relations);

  const found = new Set(issues.map(({ id }) => id).filter((id) => own.has(id)));
  const kept = new Set([...found].flatMap((id) => relations.get(id).map((blocker) => blocker.id)).filter((id) => !own.has(id)));
  const shows = ({ id }) => found.has(id) || kept.has(id);
  /** The name of another space that an issue is of, or null for the space's own. */
  const spaceOf = ({ id, labels = [] }) => (own.has(id) ? null : (labels.find((name) => name.startsWith(SPACE))?.slice(SPACE.length) ?? null));

  const leastHigh = (issue) => (subIssueKinds(issue).length > 0 || hasSteps(issue) ? BARS_H : CARD_H);

  const placed = graph.filter((issue) => shows(issue) && related.has(issue.id));
  const depths = [...new Set(placed.map(({ id }) => steps.get(id)))].sort((a, b) => a - b);
  const filled = depths.map(() => 0);
  const cards = placed.map((issue) => {
    const column = depths.indexOf(steps.get(issue.id));
    const row = filled[column]++;
    return { issue, space: spaceOf(issue), column, row, left: 0, top: 0, width: CARD_W, height: leastHigh(issue) };
  });
  const { lefts, links, lowest, right } = connectorsOf(cards, depths.length, relations);
  const columns = depths.map((depth, at) => ({ heading: headingOf(depth), left: lefts[at], top: TOP, width: CARD_W }));

  const freeTop = cards.length === 0 ? TOP : lowest + APART;
  const each = Math.max(1, Math.floor((width - 2 * LEFT + (COLUMN - CARD_W)) / COLUMN)); // How many fit in a row.
  const nextTops = []; // Where the next card of each column of No relations goes.
  const free = graph.filter((issue) => shows(issue) && !related.has(issue.id)).map((issue, at) => {
    const column = at % each;
    const row = Math.floor(at / each);
    const top = nextTops[column] ?? freeTop + HEADING;
    const height = leastHigh(issue);
    nextTops[column] = top + height + PORT;
    return { issue, space: spaceOf(issue), column, row, left: LEFT + column * COLUMN, top, width: CARD_W, height };
  });

  return {
    columns,
    cards,
    free,
    links,
    freeTop,
    width: cards.length + free.length === 0 ? 0 : Math.max(right, ...free.map(({ left }) => left + CARD_W + LEFT)),
    height: cards.length + free.length === 0 ? 0 : Math.max(lowest, ...free.map(({ top, height }) => top + height)) + BOTTOM,
  };
}

/**
 * Places the `cards` of the graph's `count` columns, each of which has its column and row, and works out a connector for
 * each relation between two of them, by `relations`, the blockers of each issue by its id. Each card comes with the height
 * that it has at least. It sets each card's left, top and height, and gives the left of each column, the connectors, how
 * far down the lowest card or line reaches, and where the right of the columns' part ends.
 *
 * All is worked out column by column, from the left:
 *
 * - The cards of a column are 16 apart, from the top. Ports are 16 apart down a card's edge, from 16 below its top, and
 *   a card is as tall as its ports need, and its least height at least.
 * - A relation leaves its blocker's right edge at a port of its own, those to cards higher up first, and those that go
 *   back in a loop last. It comes into the blocked card's left edge at a port of its own: at the height it comes in at,
 *   when that is a port that is free, so that it runs straight, and otherwise at the first that is free.
 * - One that skips columns crosses each column between on a track of its own, 16 apart under the column's lowest card.
 * - No port or track on the right of a gap is at a height that another relation has on the left of it, so that no two
 *   relations share a stretch of line in the gap.
 * - One whose blocker isn't left of the blocked card is from a loop. It goes right into the gap after its blocker, down to
 *   a lane of its own 16 apart under all the cards and tracks, left to the gap before the blocked card, and up into it.
 * - Each relation that changes its height in a gap has a lane of its own there, 8 apart, in the order of their heights on
 *   the left. Only a loop's line runs up or down in its lane. A gap is as wide as its lanes need, and 48 at least. There
 *   is a gap before the first column and after the last only when a loop needs it, and otherwise the graph's margin.
 * - A line that goes ahead is one curve across a whole gap between two heights, and straight across a gap at the same
 *   height and across a column that it skips. A loop's line has round corners. Each ends 5 before the blocked card's edge,
 *   and the tip of its chevron is on that edge.
 */
function connectorsOf(cards, count, relations) {
  const byId = new Map(cards.map((card) => [card.issue.id, card]));
  const inColumn = Array.from({ length: count }, (_, at) => cards.filter(({ column }) => column === at));
  const links = cards.flatMap((card) =>
    [...new Set(relations.get(card.issue.id).map(({ id }) => id))].filter((id) => byId.has(id)).map((id) => ({ from: byId.get(id), to: card })));
  const back = (link) => link.from.column >= link.to.column;
  const out = new Map();
  const into = new Map();
  /** The height of each relation on the track that crosses a column, by the relation and then the column. */
  const tracks = new Map(links.map((link) => [link, new Map()]));
  /** The heights that are on the left of each gap, each with its relation. The gap at `at` is left of the column at `at`. */
  const lefts = Array.from({ length: count + 1 }, () => new Map());
  let lowest = TOP + HEADING;

  for (let column = 0; column < count; column++) {
    const taken = lefts[column];
    const free = (y, link) => !taken.has(y) || taken.get(y) === link;
    /** The height at which a relation that comes from the left comes into the gap before this column. */
    const coming = (link) => (link.from.column === column - 1 ? out.get(link) : tracks.get(link).get(column - 1));
    const byComing = (a, b) => coming(a) - coming(b);
    let top = TOP + HEADING;
    for (const card of inColumn[column]) {
      card.top = top;
      const ins = links.filter(({ to }) => to === card);
      const ahead = ins.filter((link) => !back(link)).sort(byComing);
      const used = new Set();
      const fits = Math.max(card.height / PORT - 1, ins.length);
      const rest = [];
      for (const link of ahead) {
        const k = (coming(link) - top) / PORT;
        if (Number.isInteger(k) && k >= 1 && k <= fits && !used.has(k) && free(coming(link), link)) {
          used.add(k);
          into.set(link, coming(link));
        } else rest.push(link);
      }
      for (const link of [...rest, ...ins.filter(back)]) {
        let k = 1;
        while (used.has(k) || !free(top + k * PORT, link)) k++;
        used.add(k);
        into.set(link, top + k * PORT);
      }
      const outs = links.filter(({ from }) => from === card);
      const order = (link) => (back(link) ? [1, 0, 0] : [0, link.to.row, link.to.column]);
      outs.sort((a, b) => {
        const [x, y] = [order(a), order(b)];
        return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
      });
      outs.forEach((link, at) => {
        out.set(link, top + (at + 1) * PORT);
        lefts[column + 1].set(top + (at + 1) * PORT, link);
      });
      card.height = Math.max(card.height, PORT * (Math.max(outs.length, ...used) + 1));
      top += card.height + PORT;
    }
    const bottom = top - PORT;
    lowest = Math.max(lowest, bottom);
    const crossing = links.filter((link) => link.from.column < column && column < link.to.column).sort(byComing);
    const used = new Set();
    for (const link of crossing) {
      let y = coming(link);
      if (y < bottom + PORT || used.has(y) || !free(y, link)) for (y = bottom + PORT; used.has(y) || !free(y, link); y += PORT);
      used.add(y);
      tracks.get(link).set(column, y);
      lefts[column + 1].set(y, link);
      lowest = Math.max(lowest, y + LINE / 2);
    }
  }
  const base = Math.max(TOP + HEADING, ...cards.map(({ top, height }) => top + height), ...[...tracks.values()].flatMap((one) => [...one.values()]));
  const loops = new Map(links.filter(back).map((link, at) => [link, base + (at + 1) * PORT]));
  for (const y of loops.values()) lowest = Math.max(lowest, y + LINE / 2);

  // The relations that change their height in each gap, each with the height it starts at and the one it ends at.
  const runs = Array.from({ length: count + 1 }, () => []);
  for (const link of links) {
    if (back(link)) {
      runs[link.from.column + 1].push({ link, from: out.get(link), to: loops.get(link), key: out.get(link) });
      runs[link.to.column].push({ link, from: loops.get(link), to: into.get(link), key: loops.get(link) });
      continue;
    }
    for (let gap = link.from.column + 1; gap <= link.to.column; gap++) {
      const from = gap === link.from.column + 1 ? out.get(link) : tracks.get(link).get(gap - 1);
      const to = gap === link.to.column ? into.get(link) : tracks.get(link).get(gap);
      if (from !== to) runs[gap].push({ link, from, to, key: from });
    }
  }
  const widths = runs.map((each, gap) => (each.length > 0 ? Math.max(GAP, 2 * SIDE + LANE * (each.length - 1)) : gap === 0 || gap === count ? LEFT : GAP));
  const columnLefts = [];
  let x = widths[0];
  for (let column = 0; column < count; column++) {
    columnLefts.push(x);
    for (const card of inColumn[column]) card.left = x;
    x += CARD_W + widths[column + 1];
  }
  const lanes = new Map(links.map((link) => [link, new Map()]));
  runs.forEach((each, gap) => {
    const start = gap === 0 ? 0 : columnLefts[gap - 1] + CARD_W;
    each.sort((a, b) => a.key - b.key).forEach((run, at) => lanes.get(run.link).set(gap, start + widths[gap] / 2 + LANE * (at - (each.length - 1) / 2)));
  });

  return {
    lefts: columnLefts,
    lowest,
    right: count === 0 ? 0 : x,
    links: links.map((link) => {
      const { from, to } = link;
      const [x, y] = [to.left, into.get(link)];
      const start = [from.left + CARD_W, out.get(link)];
      const end = [x - SHORT, y];
      let points = [start];
      if (back(link)) {
        const lane = lanes.get(link);
        const [down, up, below] = [lane.get(from.column + 1), lane.get(to.column), loops.get(link)];
        // Rounded up to the card's edge, and only then ended before it, so that the last corner is as round as the others.
        points = [...rounded([start, [down, start[1]], [down, below], [up, below], [up, y], [x, y]], BEND).slice(0, -1), end];
      } else {
        for (let column = from.column + 1; column < to.column; column++) {
          const track = tracks.get(link).get(column);
          points.push(...acrossGap(points.at(-1), [columnLefts[column], track]), [columnLefts[column] + CARD_W, track]);
        }
        points.push(...acrossGap(points.at(-1), [x, y], SHORT));
      }
      return { from: from.issue.id, to: to.issue.id, points, chevron: [[x - CHEVRON, y - CHEVRON_SIDE], [x, y], [x - CHEVRON, y + CHEVRON_SIDE]] };
    }),
  };
}

/** The points of a line across a whole gap, after the one at its left, `[x1, y1]`, to the one at its right, `[x2, y2]`: only the last when both are at the same height, and otherwise those of a cubic curve that leaves and comes in level. The line ends `short` before the right, which doesn't move the middle of the gap that the curve turns in. */
function acrossGap([x1, y1], [x2, y2], short = 0) {
  const end = x2 - short;
  if (y1 === y2) return [[end, y2]];
  const middle = (x1 + x2) / 2;
  return Array.from({ length: CURVE_STEPS }, (_, step) => {
    const t = (step + 1) / CURVE_STEPS;
    const [a, b, c, d] = [(1 - t) ** 3, 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t ** 2, t ** 3];
    return [a * x1 + (b + c) * middle + d * end, (a + b) * y1 + (c + d) * y2];
  });
}

/** How many steps each issue of `graph` waits for, by its id, from its blockers in `relations`, walking them in the order of `graph`. A blocker that the walk is still on closes a loop, and isn't counted. */
function stepsOf(graph, relations) {
  const steps = new Map();
  const walking = new Set();
  const walk = (issue) => {
    if (steps.has(issue.id)) return steps.get(issue.id);
    walking.add(issue.id);
    let deepest = 0;
    for (const blocker of relations.get(issue.id)) if (!walking.has(blocker.id)) deepest = Math.max(deepest, walk(blocker) + 1);
    walking.delete(issue.id);
    steps.set(issue.id, deepest);
    return deepest;
  };
  for (const issue of graph) walk(issue);
  return steps;
}
