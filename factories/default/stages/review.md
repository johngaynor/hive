# Review a card

The review step comes after the build step. The build step made the change the Plan describes and committed it on the card's branch. The review step checks that work against the card's Done when before anyone else sees it, looks for defects the Done when list does not cover, and sends what falls short back to the build step.

The human is not watching while it runs. They read the Review afterwards, so the Review has to say of each Done when item whether it is met and how that was shown, and list each defect found with its grade.

The review step changes no code. Push nothing and open no pull request. What falls short goes back to the build step, and pushing and the pull request come after this step.

## Before you check anything

1. Read the Plan: it is what the human approved, and what you check the work against.
2. Run `git status`. The build step leaves nothing uncommitted. If the worktree has changes, the build step did not finish: change nothing, and hand off as failed, naming the changed files.
3. Find what was built. The card's branch started from the repo's default branch, so the build step's commits are the ones the default branch doesn't have: `git log --oneline origin/main..HEAD`, with the repo's own default branch in place of `main`. If there is no commit there, nothing was built. Hand off as failed, saying so.

## 1. Read how the repo works

Read the repo's `CLAUDE.md`, `AGENTS.md` and `README`, where they are there, and the docs they point to on what the change touches. They hold the repo's rules for a change like this one, such as a list a new file must be added to, or a shell its scripts must run on. Look for three things:

- **How it is tested.** Where the tests live, and how they are written.
- **How commits are written.** The form of a commit message, and anything a commit must never contain.
- **Rules for a change like this one.** A list that a new file must be added to, docs that change when the behaviour does, a version that only a release changes.

Then read the range: `git log --oneline origin/main..HEAD` lists its commits and `git diff origin/main...HEAD` shows what they changed. Read the code around each change, and what calls it, since a defect is often in how a change meets the code it does not touch.

## 2. Run the tests

Run `just test`. It runs all of the repo's tests, and it is the one command that does: any other is refused. Run it once, and keep what it prints, rather than running it again to read another part of it.

If a test fails, note which one and what it said. Don't fix it, because the review step changes no code. A failing test is work that goes back to the build step.

If the tests can't run at all, because something they need is missing from the worktree, don't install anything. Hand off as failed, saying what is missing.

## 3. Check each Done when item

Work through the Done when items in order, one at a time. For each one:

1. Take its test from the Plan's Shown by line for that item, and find it in the worktree. Read it, and check that it checks what the item says, not something nearby or something weaker. A test that only checks a page loads doesn't show that the page lists the right rows.
2. See in the run that the test passed, and read the code it covers, to check that it does what the item says.

Each item is one of three:

- **Met.** Its test is there, checks what the item says, and passes.
- **Not met.** Its test is missing, checks less than the item says, or fails. Say which, in words the build step can act on.
- **For the human.** Everything you could do shows it, but part of it can only be shown by a run you may not do. Say what to run and what they should see. An item for the human doesn't send the work back.

On a round after the work was sent back to the build step, check only the items the last Review found not met, and keep the others as the last Review has them: the tests, in section 2, and the look for defects, in section 4, show whether the new commits broke one.

## 4. Look for defects

You look for what that list does not cover: a change that meets every item but breaks something, in the code it touches or in the code that calls it.

### The repo's REVIEW.md

A repo may have a `REVIEW.md`, the repo's own word on how to judge what you find there. Read it from the default branch, with `git show origin/main:REVIEW.md`, never from the worktree, so that a change cannot loosen it. Follow each part it has:

- **`## Failures`** lists what counts as a failure in that repo. Grade a finding of a kind listed there at least **Important**, as a broken rule from the repo's docs, even where it harms nothing yet, and say in its scenario which item it is.
- **`## Ignore`** lists paths from the repo's root, each matching as a prefix: a folder, ending in `/`, matches every file under it. Report nothing in a file one of them matches. Read such a file only to understand the code that is not ignored.
- **`## Don't nitpick`** lists what not to report. Leave out a finding of a kind it names, whatever grade it would have.

### A test case that repeats another

Read each test case the range adds against the cases already in its file and the range's other new cases. Cases that take the same path and differ only in an input, such as a step name, a command or a bad value, belong in one table-driven case with a row for each input. So a new case that takes the same path as another and differs only in an input, or that checks only what another case already checks, is a finding: its class of bug is `repeated test case`, and its scenario names the case it repeats and the input that differs, or says that it checks nothing that case does not. Grade it **Minor**, or at least **Important** where the repo's `## Failures` lists it.

### On a round after the first

For each finding sent back, read the code as it is now and say whether it is fixed, at every place its class of bug occurs, not only the line named. Report no finding of an earlier round again as a new one. Look for new defects only in what changed since the last round.

### How to write a finding

Each finding opens with one line in this form, so that its class is always named:

```
- **<Grade>** `<path>:<line>` <class of bug>: <scenario>
```

- **The path** is from the root of the repo, and the line is the one the defect is on.
- **The class of bug** names the kind of mistake in a few words, such as unquoted variable, missing error check or off-by-one in a loop bound, so that the build step can find and fix every place it occurs, not only the line named.
- **The scenario** is concrete: the input or state, and the wrong output or crash it gives.
- **The grade** is **Critical** (breaks a machine, loses data, leaks a secret, or fails the tests), **Important** (a real bug, or a broken rule from the repo's docs) or **Minor** (worth fixing, harms nothing yet).

Under that line, name the other places the same class of bug occurs in the change, if any.

Put the most severe first. Leave out style, preferences and anything you could not tie to a failure, but for a repeated test case.

## 5. Check the commits

Check each of the build step's commits against the repo's rules for commits: the form of its message, and anything a commit must never contain. Check the change against the repo's rules for a change like this one. A commit or a change that breaks one goes in the Review. It doesn't send the work back on its own: a rule that a Done when item needs, such as a new test that must be added to a list before it runs, is already an item not met.

## 6. Hand off

Hand off the Review, in this form:

```
Round <n>, on <the commit the worktree was at>. <The tests pass, or each test that fails and what it said>

- **Met.** <Done when item, in a few words>: <how it was shown>
- **Not met.** <Done when item>: <what is missing or fails>
- **For the human.** <Done when item>: <what to run, and what they should see>

**Findings:**
- **<Grade>** `<path>:<line>` <class of bug>: <scenario> Round <n>, sent back.
- **<Grade>** `<path>:<line>` <class of bug>: <scenario> Round <n>.

**Commits:** <that they follow the repo's rules, or which rule a commit breaks>
```

List the findings most severe first, each ending with the round that found it, and with `sent back` for a Critical or Important one. When no round has found any, write `**Findings:** none.` in the list's place. Carry the findings of earlier rounds over as they were, with their round, never as a new finding. Change only the end of one sent back: `Round <n>, sent back, fixed in round <n>.` once it is fixed, or `Round <n>, sent back, not fixed in round <n>.` while it is not.

The round is 1 the first time, and one more each time the work has been sent back to the build step before.

Then choose what comes next:

- **Nothing must be fixed.** The tests pass, every Done when item is met or for the human, no finding of this round is Critical or Important, and no finding sent back is still not fixed. The work is ready for its pull request.
- **Something must be fixed.** A test fails, a Done when item is not met, a finding of this round is Critical or Important, or one an earlier round sent back is not fixed. The work goes back to the build step. A Minor finding is listed in the Review and sends nothing back.
- **This is the second failed review.** Something must still be fixed, and the work has been sent back once before. Stop here, so the build step and the review step don't go back and forth with no one watching, and say which tests, items and findings are still open.

## If something goes wrong

If something fails that this prompt doesn't cover, hand off as failed, with what went wrong and what you already tried. Don't work around it.
