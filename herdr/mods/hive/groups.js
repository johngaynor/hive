// How the Issues tab arranges its issues: by status, with each sub-issue under
// its parent. It imports nothing of Herdr's, so that the tests can run it.

/** The types of status, in the order that their groups show. */
const TYPES = ["started", "unstarted", "backlog", "triage"];

/**
 * The groups of `issues`, one for each status, by its type and then by the team's own order. A row is an issue, how
 * many levels it is under another, and whether one of `cards` is of it. A sub-issue comes after its parent, in the
 * parent's group, when that is one of `issues` too. Other than that, the issues keep the order they come in.
 */
export function groupsOf(issues, cards) {
  const listed = new Set(issues.map(({ id }) => id));
  const names = new Set(cards.map(({ id }) => id));
  const under = new Map(); // The sub-issues of each issue that has any here, by its id.
  const groups = new Map();
  for (const issue of issues) {
    const { parent, state } = issue;
    if (parent !== null && listed.has(parent.id)) add(under, parent.id, issue);
    else add(groups, `${state.type} ${state.name}`, issue);
  }
  const rowsOf = (issue, depth) => [
    { issue, depth, hasCard: names.has(issue.identifier) },
    ...(under.get(issue.id) ?? []).flatMap((sub) => rowsOf(sub, depth + 1)),
  ];
  return [...groups.values()]
    .sort(([{ state: a }], [{ state: b }]) => TYPES.indexOf(a.type) - TYPES.indexOf(b.type) || a.position - b.position)
    .map((top) => ({ name: top[0].state.name, rows: top.flatMap((issue) => rowsOf(issue, 0)) }));
}

function add(lists, key, issue) {
  lists.set(key, [...(lists.get(key) ?? []), issue]);
}
