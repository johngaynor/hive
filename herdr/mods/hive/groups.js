// How the two tabs of issues arrange them: Issues by status, with each sub-issue
// under its parent, and Block Chains with each issue under the one that blocks
// it. It imports nothing of Herdr's, so that the tests can run it.

/** The types of status, in the order that their groups show. */
const TYPES = ["started", "unstarted", "backlog", "triage"];

/**
 * The groups of `issues`, one for each status, by its type and then by the team's own order. A row is an issue, how
 * many levels it is under another, and whether one of `cards` is of it. A sub-issue comes after its parent, in the
 * parent's group, when that is one of `issues` too. Other than that, the issues keep the order they come in.
 */
export function groupsOf(issues, cards) {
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
    .map((top) => ({ name: top[0].state.name, rows: rowsOf(top, under, cards) }));
}

/**
 * The same rows in one list, with each issue after the one that blocks it: the first of its blockers that is one of
 * `issues` too. The others are at the top level. So is the first of any issues that block each other in a loop, since
 * none of them would be in the list otherwise. Other than that, the issues keep the order they come in.
 */
export function chainsOf(issues, cards) {
  const listed = new Set(issues.map(({ id }) => id));
  const over = new Map(issues.map(({ id, blockers }) => [id, blockers.find((blocker) => listed.has(blocker.id))?.id])); // What each issue goes under, by its id.
  for (const { id } of issues) if (isOverItself(id, over)) over.set(id, undefined);
  const under = new Map();
  const top = [];
  for (const issue of issues) {
    const blocker = over.get(issue.id);
    if (blocker === undefined) top.push(issue);
    else add(under, blocker, issue);
  }
  return rowsOf(top, under, cards);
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
  const names = new Set(cards.map(({ id }) => id));
  const rows = (issue, depth) => [
    { issue, depth, hasCard: names.has(issue.identifier) },
    ...(under.get(issue.id) ?? []).flatMap((each) => rows(each, depth + 1)),
  ];
  return top.flatMap((issue) => rows(issue, 0));
}

function add(lists, key, issue) {
  lists.set(key, [...(lists.get(key) ?? []), issue]);
}
