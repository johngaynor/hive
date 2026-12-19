// Where the Dependencies tab places the space's open issues: each as a small card,
// in a column by how many steps it waits for, which is one past its deepest
// blocker, and those with no relation at all in rows of their own below. The
// cards are the space's own issues, which ownIssues gives, and another space's
// issue that blocks one of them. It imports nothing of Herdr's, so that the tests
// can run it.
import { SPACE, ownIssues } from "./groups.js";

/** How wide and high a card is, how far apart the columns and the rows are, and how far a heading is above the first card under it, as in the design. */
const CARD_W = 112;
const CARD_H = 48;
const COLUMN = 160;
const ROW = 64;
const HEADING = 28;
/** Where the graph starts, how far No relations is below it, and the room left under all of it. */
const LEFT = 16;
const TOP = 8;
const APART = 32;
const BOTTOM = 8;

/** The heading of the column of the issues that wait for `steps` steps. */
export function headingOf(steps) {
  if (steps === 0) return "Nothing blocks it";
  return `Waits for ${steps} step${steps === 1 ? "" : "s"}`;
}

/**
 * Where the cards go. `issues` are those of the space's own that the search finds, `all` the team's whole list, which
 * the blockers come from, `label` the space's, as ownIssues has it, and `width` how wide the graph can be before a row
 * of No relations wraps.
 *
 * The graph has the space's own issues of `all`, and each other issue of `all` that blocks one of them, in the order of
 * `all`. A relation counts only between two of those, so a blocker that is closed or of another team isn't one. Walking
 * them in that order, each over its blockers, a blocker that the walk is still on closes a loop, and that relation
 * doesn't count toward the columns. An issue that no counted relation blocks is in the first column, and any other is one
 * past its deepest blocker. One with no relation at all, either way, is in No relations. That is all worked out on the
 * whole graph, so that a search moves no card. Then only those show that are in `issues`, and another space's issue that
 * blocks one of those. A column with none that show is left out, and the cards that show close up, in the list's order.
 *
 * It gives the columns that show, each with its heading and that heading's box, the cards in them and those of No
 * relations, each with its issue, the name of its space when that isn't this one, its column, its row and its box, how
 * far down the heading of No relations is, and how wide and high the whole of it is.
 */
export function graphOf(issues, all, label, width) {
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

  const placed = graph.filter((issue) => shows(issue) && related.has(issue.id));
  const depths = [...new Set(placed.map(({ id }) => steps.get(id)))].sort((a, b) => a - b);
  const columns = depths.map((depth, at) => ({ heading: headingOf(depth), left: LEFT + at * COLUMN, top: TOP, width: CARD_W }));
  const filled = depths.map(() => 0);
  const cards = placed.map((issue) => {
    const column = depths.indexOf(steps.get(issue.id));
    const row = filled[column]++;
    return { issue, space: spaceOf(issue), column, row, left: LEFT + column * COLUMN, top: TOP + HEADING + row * ROW, width: CARD_W, height: CARD_H };
  });

  const freeTop = cards.length === 0 ? TOP : Math.max(...cards.map(({ top }) => top + CARD_H)) + APART;
  const each = Math.max(1, Math.floor((width - 2 * LEFT + (COLUMN - CARD_W)) / COLUMN)); // How many fit in a row.
  const free = graph.filter((issue) => shows(issue) && !related.has(issue.id)).map((issue, at) => {
    const column = at % each;
    const row = Math.floor(at / each);
    return { issue, space: spaceOf(issue), column, row, left: LEFT + column * COLUMN, top: freeTop + HEADING + row * ROW, width: CARD_W, height: CARD_H };
  });

  const boxes = [...cards, ...free];
  return {
    columns,
    cards,
    free,
    freeTop,
    width: boxes.length === 0 ? 0 : Math.max(...boxes.map(({ left }) => left + CARD_W)) + LEFT,
    height: boxes.length === 0 ? 0 : Math.max(...boxes.map(({ top }) => top + CARD_H)) + BOTTOM,
  };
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
