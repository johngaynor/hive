# Benchmarks

A benchmark runs past cards again through a factory, to measure how well the factory does. hive can't do that yet. What it has so far is the code that makes and removes the repo that a past card is to be run in, and no command calls that yet.

Two words here are those of the [Open Factory Spec](https://github.com/warpdotdev/open-factory-spec)'s benchmarks:

- **A task** is one past card, as a file.
- **A trial** is one run of one task through one factory. The trial that [the log](the-log.md#judging-the-reviews-readers) tells of is another thing: that of the readers of the review step.

## A trial's repo

A trial is to work in a throwaway repo of its own, and not in the real one. A push there reaches only a folder on disk, and the commit that fixed the card isn't there to find. `makeTrialRepo` in [`src/bench/trial-repo.ts`](../src/bench/trial-repo.ts) makes one from a checkout of the real repo and the commit that the card started from. It makes a folder with two others in it:

- **`origin.git`** is a bare repo with one branch, at that commit. The branch has the name of the default branch of the real repo's origin, and is the default branch here too.
- **`repo`** is a clone of `origin.git` with that branch checked out. Its only remote is `origin`, which leads to `origin.git`.

What is so of both:

- **They hold that commit and its ancestors, and nothing newer.** They have no tag and no other branch of the real repo, and they read no object from it, since each has its own copy.
- **No remote of theirs leads to GitHub or to the real repo.** So `gh` finds no GitHub repo by the remotes there.
- **Only you can open the folder that they are in.**

**The real repo stays as it was,** with its branches, worktrees, remotes and refs. hive asks its origin what the default branch is called, and fetches nothing.

**hive makes them under `~/hive-bench`,** and not under `~/.hive`, where it keeps its own files: [an agent's commands can't read `~/.hive`](what-an-agent-can-do.md#what-an-agent-can-do), and a trial's agents have to work in the trial's repo. The code that calls `makeTrialRepo` gives it the folder, and nothing picks a name under `~/hive-bench` yet.

**hive makes none in these cases,** and says why. Nothing is left of the folder then, but for one that was there before, which stays as it was. A folder above it that hive made stays too.

- The commit isn't given by its 40-character hash, or the checkout doesn't have it. hive doesn't fetch it.
- The checkout is in no git repo, the repo has no remote called `origin`, or that can't be asked for its default branch.
- There is something at the folder's path already, or the folder can't be made.
- git can't make one of the two. That is so when the checkout is a shallow clone that lacks some of the commit's ancestors, since git refuses the push from it.

**`removeTrialRepo` removes the folder with all that is in it.** It refuses, and removes nothing, when the folder doesn't hold both `origin.git` and `repo`, or when one of the three is a link or a file. When it can't remove all of it, such as when a folder in it can't be written, it says why, and what is left is yours to remove.
