// How the two tabs of issues arrange them: Issues by status, with each sub-issue
// under its parent, and Block Chains with those that are ready to start at the
// top, then the blocked issues, each under the one that blocks it, then the
// unblocked ones, and the parents last. Both list only the space's own issues,
// which ownIssues gives, but the blockers come from the team's whole list, and
// Block Chains shows another space's issue that blocks one of them, only as its
// blocker. It imports nothing of Herdr's, so that the tests can run it.

/** The types of status, in the order that their groups show. */
const TYPES = ["started", "unstarted", "backlog", "triage"];

/** The start of the labels that tell an issue's space, as the watch has them. */
export const SPACE = "Space/";

/**
 * The issues of the team's list `issues` that are the space's own: those with the space's label, `label`, and those
 * with no label of a space at all, which every space has as its own. With `label` null, since the space can't be told,
 * it is all of them. An issue read with no labels has none.
 */
export function ownIssues(issues, label) {
  if (label === null) return issues;
  return issues.filter(({ labels = [] }) => labels.includes(label) || !labels.some((name) => name.startsWith(SPACE)));
}

/**
 * The space's label, `label`, when the issue has no label of a space at all, so that the watch won't start it from
 * Todo until it has that one. Null when it has one, or when `label` is null, since the space can't be told.
 */
export function noSpaceOf({ labels = [] }, label) {
  return label !== null && !labels.some((name) => name.startsWith(SPACE)) ? label : null;
}

/** The start of the labels that tell an issue's repo in its space. */
const REPO = "Repo/";

/**
 * The name of the repo that an issue is for by its `Repo/` label, as hive run goes by it: the first of `repos`, a space's,
 * that such a label names by any of the repo's `links`, by its `name`. A label that names none of them gives the name
 * that it has, and an issue with no such label, or read with no labels, gives null.
 * @param {{ labels?: string[] }} issue
 * @param {{ name: string, links: string[] }[]} repos
 * @returns {string | null}
 */
export function repoNameOf({ labels = [] }, repos) {
  const named = labels.filter((label) => label.startsWith(REPO)).map((label) => label.slice(REPO.length));
  return repos.find(({ links }) => links.some((link) => named.includes(link)))?.name ?? named[0] ?? null;
}

/**
 * The groups of `issues`, one for each status, by its type and then by the team's own order. A row is an issue, how
 * many levels it is under another, whether one of `cards` is of it, and the space's label, `label`, as `noSpace` when
 * the issue has no label of a space, as noSpaceOf gives it. A sub-issue comes after its parent, in the parent's group,
 * when that is one of `issues` too. Other than that, the issues keep the order they come in.
 * @param {string | null} [label]
 */
export function groupsOf(issues, cards, label = null) {
  const listed = new Set(issues.map(({ id }) => id));
  const under = new Map(); // The sub-issues of each issue that has any here, by its id.
  const groups = new Map();
  for (const issue of issues) {
    const { parent, state } = issue;
    if (parent !== null && listed.has(parent.id)) add(under, parent.id, issue);
    else add(groups, `${state.type} ${state.name}`, issue);
  }
  return [...groups.values()]
    .sort(([{ state: a }], [{ state: b }]) => TYPES.indexOf(a.type) - TYPES.indexOf(b.type) || a.position - b.position)
    .map((top) => ({ name: top[0].state.name, rows: rowsOf(top, under, cards).map((row) => ({ ...row, noSpace: noSpaceOf(row.issue, label) })) }));
}

/**
 * The sections of `issues`, which are those of the team's whole list `all` that the search finds. The last one, which is
 * `dulled`, has the parents: those with a sub-issue in `all`, blocked or not. Of the others, Blocked has those with a
 * blocker in `all`, and Unblocked the rest. The first one, Ready to start, has those of Unblocked again that are in the
 * backlog and that none of `cards` is of. Its rows are marked as `ready`. One with no issues isn't there. A row is as
 * above, with the issue's blockers that are in `all`. In Blocked, an issue comes after the first of them, when that one
 * is found and no parent. The others are at the top level. So is the first of any issues that block each other in a loop,
 * since none of them would be there otherwise. An unblocked issue with any under it is the head of their chain: it is at
 * the top level of Blocked, where its row is marked as `head`, and in Unblocked too. Other than that, the issues keep the
 * order they come in.
 *
 * `label` is the space's, as ownIssues has it. An issue of `all` that isn't the space's own, and that is the first blocker
 * of one in Blocked, is placed in Blocked too, as any blocker is, and nowhere else. Its rows have the name of its space,
 * after `Space/`, as `space`, where the others have null. With `label` null, every issue is the space's own. Each row
 * also has `noSpace`, as groupsOf gives it.
 */
export function chainsOf(issues, all, cards, label) {
  const listed = new Map(all.map((issue) => [issue.id, issue]));
  const blockers = new Map(all.map((issue) => [issue.id, issue.blockers.map(({ id }) => listed.get(id)).filter(Boolean)])); // Those of each issue that are listed, by its id.
  const parents = new Set(all.map(({ parent }) => parent?.id));
  const isParent = ({ id }) => parents.has(id);
  const isBlocked = ({ id }) => blockers.get(id).length > 0;
  const over = new Map(); // What each issue goes under, by its id. No parent is under another issue, or has one under it.
  for (const issue of all) {
    const [first] = blockers.get(issue.id);
    if (first !== undefined && !isParent(issue) && !isParent(first)) over.set(issue.id, first.id);
  }
  for (const { id } of all) if (isOverItself(id, over)) over.delete(id);
  const others = issues.filter((issue) => !isParent(issue));
  const own = new Set(ownIssues(all, label).map(({ id }) => id));
  const firsts = new Set(others.map(({ id }) => over.get(id)));
  const foreign = all.filter(({ id }) => !own.has(id) && firsts.has(id)); // Another space's issues that are the first blocker of one shown, which are only in Blocked.
  const order = new Map(all.map(({ id }, at) => [id, at]));
  const placed = [...others, ...foreign].sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0)); // Those in Blocked, in the order of the whole list.
  const shown = new Set(placed.map(({ id }) => id));
  const under = new Map();
  for (const issue of placed) if (shown.has(over.get(issue.id))) add(under, over.get(issue.id), issue);
  const isHead = (issue) => !isBlocked(issue) && under.has(issue.id);
  const none = new Map(); // Only Blocked has issues under others.
  const unblocked = others.filter((issue) => !isBlocked(issue));
  const hasCard = cardedBy(cards);
  /** The name of another space that an issue is of, or null for the space's own. */
  const spaceOf = ({ id, labels = [] }) => (own.has(id) ? null : (labels.find((name) => name.startsWith(SPACE))?.slice(SPACE.length) ?? null));
  return [
    { name: "Ready to start", ready: true, dulled: false, under: none, top: unblocked.filter((issue) => issue.state.type === "backlog" && !hasCard(issue)) },
    { name: "Blocked", dulled: false, under, top: placed.filter((issue) => isHead(issue) || (isBlocked(issue) && !shown.has(over.get(issue.id)))) },
    { name: "Unblocked", dulled: false, under: none, top: unblocked },
    { name: "Has sub-issues, never built", dulled: true, under: none, top: issues.filter(isParent) },
  ]
    .filter(({ top }) => top.length > 0)
    .map(({ name, ready = false, dulled, under: below, top }) => ({
      name,
      dulled,
      rows: rowsOf(top, below, cards).map((row) => ({ ...row, ready, space: spaceOf(row.issue), noSpace: noSpaceOf(row.issue, label), blockers: blockers.get(row.issue.id), head: below === under && isHead(row.issue) })),
    }));
}

/** Whether going up from the issue `id` comes back to it. It can also end in a loop that the issue is only under. */
function isOverItself(id, over) {
  const passed = new Set();
  let at = over.get(id);
  while (at !== undefined && at !== id && !passed.has(at)) {
    passed.add(at);
    at = over.get(at);
  }
  return at === id;
}

/** The rows of the issues `top`, each with those that `under` has for it after it, one level further in. */
function rowsOf(top, under, cards) {
  const hasCard = cardedBy(cards);
  const rows = (issue, depth) => [
    { issue, depth, hasCard: hasCard(issue) },
    ...(under.get(issue.id) ?? []).flatMap((each) => rows(each, depth + 1)),
  ];
  return top.flatMap((issue) => rows(issue, 0));
}

/** What tells whether one of `cards` is of an issue. */
function cardedBy(cards) {
  const names = new Set(cards.map(({ id }) => id));
  return ({ identifier }) => names.has(identifier);
}

function add(lists, key, issue) {
  lists.set(key, [...(lists.get(key) ?? []), issue]);
}
