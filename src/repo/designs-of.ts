// Which design of each kind a card's repo has: the one that the hive.yaml of the
// repo's space names, and for a kind that it doesn't name, the one that the
// repo's own hive.yaml names. Each comes with where its files are saved. It is
// apart from design.ts, since it reads the space, which git/worktree.ts, which
// copies the designs, may not import.

import { HiveError } from "../error.ts";
import type { Latest } from "../git/origin.ts";
import { readRepo } from "./commands.ts";
import { repoNamed, spaceNamed } from "./design.ts";
import type { NamedDesigns } from "./design.ts";
import { spaceDesigns, spaceOf } from "../space/space.ts";

/** The designs of the repo that `checkout` is of, as its hive.yaml in `latest`, the newest commit on origin's default branch, which is asked for unless it is given, and the hive.yaml of its space name them, the space's winning. A repo in no space, or in more than one, has only its own. It throws a HiveError when either file can't be used. */
export function designsOf(checkout: string, latest?: Latest): NamedDesigns {
  const own = repoNamed(checkout, readRepo(checkout, latest).design);
  let space: string;
  try {
    space = spaceOf(checkout);
  } catch (error) {
    if (error instanceof HiveError) return own;
    throw error;
  }
  return spaceNamed(space, spaceDesigns(space), own);
}
