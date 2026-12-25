// What a chat with Claude is told of the hive space that it is in, after the
// prompt that every chat gets, which chat-prompt.md beside this has. A chat in
// Herdr and one in Telegram are told the same of it.

/** What is known of the folder that a chat is in: the space whose folder it is, its one repo or its several, and hive's message of why the space can't be used. */
interface SpaceRead {
  repo?: string | null;
  space?: string | null;
  noRepo?: string | null;
  repos?: { name: string; folder: string }[] | null;
}

/** The last part of a folder's path, which is its name. */
const nameOfFolder = (folder: string): string => folder.split("/").filter(Boolean).at(-1) ?? folder;

/**
 * What a chat in a folder is told of the hive space whose folder that is, from
 * what cardsOf or oneRepoOf in src/card/overview.ts gives of it: the space's one
 * repo and where its code is, or each of its several repos and where its code is,
 * or hive's message of why the space can't be used. Null when the folder is no
 * space's.
 */
export function aboutSpace({ repo, space, noRepo, repos }: SpaceRead): string | null {
  if (!space) return null;
  const named = `This chat is in the folder of the hive space ${nameOfFolder(space)}, ${space}.`;
  if (repo) return `${named} Its one repo is ${nameOfFolder(repo)}, whose main folder is ${repo}: the code is there. \`hive\` commands that you run in the space's folder act on that repo.`;
  if (repos) return `${named} It has several repos, each here with its name and its main folder, where its code is:\n\n${repos.map(({ name, folder }) => `- ${name}: ${folder}`).join("\n")}`;
  if (noRepo) return `${named} hive can't work from there, and says why:\n\n${noRepo}`;
  return null;
}
