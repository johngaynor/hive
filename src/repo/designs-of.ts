// Which design of each kind a card's repo has: in a space with one repo, the one
// that the space's hive.yaml names, and for a kind that it doesn't name, the one
// that the repo's own hive.yaml names. In a space with several repos, each may
// have designs of its own, so there the repo's comes first, and the space's is
// for a kind that the repo doesn't name. Each comes with where its files are
// saved. It is apart from design.ts, since it reads the space, which
// git/worktree.ts, which copies the designs, may not import.

import { HiveError } from "../error.ts";
import type { Latest } from "../git/origin.ts";
import { readRepo } from "./commands.ts";
import { repoNamed, spaceNamed } from "./design.ts";
import type { NamedDesigns } from "./design.ts";
import { hasSeveralRepos, spaceDesigns, spaceOf } from "../space/space.ts";

/** The designs of the repo that `checkout` is of, as its hive.yaml in `latest`, the newest commit on origin's default branch, which is asked for unless it is given, and the hive.yaml of its space name them, kind by kind: the space's winning where the space has one repo, and the repo's where it has several. A repo in no space, or in more than one, has only its own. It throws a HiveError when either file can't be used. */
export function designsOf(checkout: string, latest?: Latest): NamedDesigns {
  const own = repoNamed(checkout, readRepo(checkout, latest).design);
  let space: string;
  try {
    space = spaceOf(checkout);
  } catch (error) {
    if (error instanceof HiveError) return own;
    throw error;
  }
  const designs = spaceDesigns(space);
  // The space's link that loses isn't told as overridden, since the space's other repos may go by it.
  if (hasSeveralRepos(space, checkout)) return { ...spaceNamed(space, designs, {}), ...own };
  return spaceNamed(space, designs, own);
}
