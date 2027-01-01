// Which Linear team each space has, and what the Issues tab says when it has no
// list to show. It imports nothing of Herdr's, so that the tests can run it.
import { plain } from "./plain.js";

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

/**
 * The keys of the teams whose issues are listed: those that the repos of a space with several name, which `across` has
 * in that space's folder, or else `team`, the one set in the settings, if any.
 * @param {{ teams: string[] } | null | undefined} across
 * @param {string | null} team
 * @returns {string[]}
 */
export function teamsOf(across, team) {
  if (across && across.teams.length > 0) return across.teams;
  return team === null ? [] : [team];
}

/** The keys as words, such as LAB, OPS and WEB. */
function listed(teams) {
  return teams.length < 2 ? teams.join() : `${teams.slice(0, -1).join(", ")} and ${teams.at(-1)}`;
}

/**
 * What the Issues tab says in place of the list, or above it, and null when there is nothing to say. `teams` has the
 * keys of the teams that it is of, and `count` is how many issues it lists, or null before it has read any. `unread` has
 * the repos of a space with several whose team can't be told, each with why. Then no issues are read, so that comes first.
 * While `looking`, the space's teams aren't known yet, so with no list from before there is nothing to say of them.
 * With `every`, all that is of every space, as with ALL chosen. `unseen` then says why the spaces couldn't be read, when
 * they never were, so that their teams aren't known. `missing` has each space of which nothing could be read, by name and
 * why. It is only said when there is no team at all, which can be since those weren't read.
 * @param {{ teams: string[], count: number | null, problem: string | null, unread?: { name: string, why: string }[], looking?: boolean, every?: boolean, unseen?: string | null, missing?: { name: string, why: string }[] }} at
 */
export function issuesNote({ teams, count, problem, unread = [], looking = false, every = false, unseen = null, missing = [] }) {
  if (looking && count === null && !problem) return every ? "Looking for the Linear teams of all the spaces." : "Looking for the space's Linear team.";
  if (unseen !== null) return `Couldn't read the spaces, so no issues are read: ${unseen}`;
  if (unread.length > 0) return unread.map(({ name, why }) => `Couldn't tell which Linear team ${plain(name)} names, so no issues are read: ${why}`).join("\n");
  if (teams.length === 0 && every) {
    const which = missing.length > 0 ? "that could be read" : "on this computer";
    return [
      ...missing.map(({ name, why }) => `Couldn't read ${plain(name)}, so the Linear teams that its repos name aren't known: ${why}`),
      `None of the spaces ${which} has a Linear team. Go to a space and set one in the settings: type the team's key, such as LAB.`,
    ].join("\n");
  }
  if (teams.length === 0) return "This space has no Linear team. Set one in the settings: type the team's key, such as LAB.";
  if (problem) return `Couldn't read the issues of ${listed(teams)}: ${problem}`;
  if (count === null) return `Reading the open issues of ${listed(teams)}.`;
  return count === 0 ? `${listed(teams)} ${teams.length === 1 ? "has" : "have"} no open issues.` : null;
}

/** What it says when there are issues, but the search finds none of them, and null otherwise. `count` is as above, and `found` is how many of them the search finds. */
export function noMatch({ count, found }) {
  return count && found === 0 ? "No issue matches the search." : null;
}
