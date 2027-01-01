// How the Issues tab arranges the issues: by status, with each sub-issue under its
// parent. ownIssues gives the space's own issues, for the Dependencies tab too,
// which graph.js arranges. This also tells which space and which repo an issue is for. It imports
// nothing of Herdr's, so that the tests can run it.

/** The types of status, in the order that their groups show. */
const TYPES = ["started", "unstarted", "backlog", "triage"];

/** The start of the labels that tell an issue's space, as the watch has them. */
export const SPACE = "Space/";

/**
 * The issues of the team's list `issues` that are the space's own: those with the space's label, `label`, and those
 * with no label of a space at all, which every space has as its own. With `label` null, since the space can't be told or
 * the issues are those of every space, as with ALL chosen, it is all of them. An issue read with no labels has none.
 */
export function ownIssues(issues, label) {
  if (label === null) return issues;
  return issues.filter(({ labels = [] }) => labels.includes(label) || !labels.some((name) => name.startsWith(SPACE)));
}

/**
 * The name of the space that an issue is of, by the first of its labels of a space, or null when it has none, or was read
 * with no labels.
 * @param {{ labels?: string[] }} issue
 * @returns {string | null}
 */
export function spaceNameOf({ labels = [] }) {
  return labels.find((name) => name.startsWith(SPACE))?.slice(SPACE.length) ?? null;
}

/**
 * The space's label, `label`, when the issue has no label of a space at all, so that the watch won't start it from
 * Todo until it has that one. Null when it has one, or when `label` is null, as ownIssues has it.
 */
function noSpaceOf({ labels = [] }, label) {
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
