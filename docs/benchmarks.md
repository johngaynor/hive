# Benchmarks

A benchmark runs past cards again through a factory, to measure how well the factory does. hive can't do that yet. What it has so far is the code that makes and removes the repo that a past card is to be run in, and no command calls that yet.

Two words here are those of the [Open Factory Spec](https://github.com/warpdotdev/open-factory-spec)'s benchmarks:

- **A task** is one past card, as a file.
- **A trial** is one run of one task through one factory. The trial that [the log](the-log.md#judging-the-reviews-readers) tells of is another thing: that of the readers of the review step.

## A trial's repo

A trial is to work in a throwaway repo of its own, and not in the real one. A push there reaches only a folder on disk, unless your own git settings send it elsewhere, and the commit that fixed the card isn't there to find. `makeTrialRepo` in [`src/bench/trial-repo.ts`](../src/bench/trial-repo.ts) makes one from a checkout of the real repo and the commit that the card started from. It makes a folder with two others in it:

- **`origin.git`** is a bare repo with one branch, at that commit. The branch has the name of the default branch of the real repo's origin, and is the default branch here too.
- **`repo`** is a clone of `origin.git` with that branch checked out. Its only remote is `origin`, which leads to `origin.git`.

What is so of both:

- **They hold that commit and its ancestors, and nothing newer.** They have no tag and no other branch of the real repo, and they read no object from it, since git copies into them all that they hold.
- **hive gives them no remote that leads to GitHub or to the real repo.** So `gh` finds no GitHub repo by the remotes there.
- **hive makes them the same whatever your own git settings are,** in git's config, its attributes files or its `GIT_` variables, such as another name for a clone's remote, other line ends, a hook that refuses a push, or a filter. So a file that Git LFS keeps is only its pointer in `repo`.
- **A git command that runs in them later takes your settings again.** So a hook of yours can then refuse a push from `repo`. A `url.<base>.insteadOf` or `url.<base>.pushInsteadOf` of yours for a path that `origin.git` is under has `git remote -v` show another address for `origin`, and sends the push there.
- **Only you can open the folder that they are in.**

**The real repo stays as it was,** with its branches, worktrees, remotes and refs. hive asks its origin what the default branch is called, and fetches nothing.

**hive makes them under `~/hive-bench`,** by the folder that the code that calls `makeTrialRepo` is to give it. No code calls it yet, and it makes one in whatever folder it is given. They don't go under `~/.hive`, where hive keeps its own files, since [an agent's commands can't read that](what-an-agent-can-do.md#what-an-agent-can-do), and a trial's agents have to work in the trial's repo.

**hive makes none in these cases,** and says why. It removes what it had made of the folder by then, and says so when it can't. A folder that was there before stays as it was, and one above it that hive made stays too. When hive itself is stopped partway, such as by a kill, it removes nothing, and what it had made is yours to remove.

- The commit isn't given by its 40-character hash, in small letters or capitals, or the checkout doesn't have it. hive doesn't fetch it.
- git finds no checkout there, as in a folder that is in no repo, or in a bare repo.
- The repo is a partial clone, as by `git clone --filter=blob:none`, since git would fetch what that left out.
- The repo has no remote called `origin`, or that can't be reached or has no default branch.
- There is something at the folder's path already, or the folder can't be made.
- git can't make one of the two. That is so when the repo is a shallow clone, as by `git clone --depth=1`, since git refuses the push from it.

**`removeTrialRepo` removes the folder with all that is in it.** It refuses, and removes nothing, when the folder doesn't hold both `origin.git` and `repo`, or when one of the three is a link or a file. When it can't remove all of it, such as when a folder in it can't be written, it says why, and what is left is yours to remove.
