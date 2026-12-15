// Which Linear team each space has, and what the Issues tab says when it has no
// list to show. It imports nothing of Herdr's, so that the tests can run it.

/** What was typed in the settings, as a team's key: `{ key }`, with null for none at all, or `{ problem }` when it can't be a key. */
export function keyOf(text) {
  const typed = text.trim();
  if (typed === "") return { key: null };
  if (!/^[A-Za-z][A-Za-z0-9]*$/.test(typed)) return { problem: `${typed} can't be a team's key, which is letters and digits, such as LAB.` };
  return { key: typed.toUpperCase() };
}

/** The key of the space's team, or null. `teams` is what is kept, by the id of each space. */
export function teamOf(teams, space) {
  return (space !== undefined && teams?.[space]) || null;
}

/** What is kept once the space has `key` for its team, or none when it is null. The other spaces keep theirs. */
export function withTeam(teams, space, key) {
  const { [space]: _before, ...others } = teams ?? {};
  return key === null ? others : { ...others, [space]: key };
}

/** What the Issues tab says in place of the list, or above it, and null when there is nothing to say. `count` is how many issues it lists, or null before it has read any. */
export function issuesNote({ team, count, problem }) {
  if (team === null) return "This space has no Linear team. Set one in the settings, with the gear at the end of the row of tabs: type the team's key, such as LAB.";
  if (problem) return `Couldn't read the issues of ${team}: ${problem}`;
  if (count === null) return `Reading the open issues of ${team}.`;
  return count === 0 ? `${team} has no open issues.` : null;
}

/** What it says when there are issues, but the search finds none of them, and null otherwise. `count` is as above, and `found` is how many of them the search finds. */
export function noMatch({ count, found }) {
  return count && found === 0 ? "No issue matches the search." : null;
}
