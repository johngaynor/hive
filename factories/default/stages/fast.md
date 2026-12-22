# Build a card on the fast track

The fast step is the first step of a card whose issue had the label `fast` of the group `Flow` as it started. The label is there for one of two reasons: the human put it there for a small, urgent change, to have it in a pull request in minutes, or hive made the card for a test that failed on another card's pull request, or in a run of all the tests in another card, and that that card's change didn't explain. "A card that hive made for a failed test" below says what else holds for the second. Either way, this one step does what plan and build do on any other card, and the pr step comes straight after it. No review step and no qa step comes between, and the run of all the tests is left to the pull request's checks.

The human is not watching while it runs. They read the commits and the hand-off afterwards, and then the pull request, which no reviewer has seen. Its pull request waits for them to merge it, since hive merges by itself no commit that a review step didn't see. So the commits have to match the Plan, and the hand-off has to say plainly what changed, how each Done when item is shown, and what was left out.

The fast step ends with commits on the card's branch, brought up to date with origin's default branch before its run of the tests, as section 3 says. Push nothing and open no pull request. Pushing and the pull request come after this step.

`hive test` runs all of the repo's tests, and `hive test <area> <area>` only those of the areas you name. It is the one command that runs them: any other is refused, even the `just test` that it runs. It sets up what they need first, so install nothing yourself. Wait for it, however long it takes. When the tests report as they end, hive ends a run that hangs by itself, as failed: once no test has reported for 5 minutes, or when the run still goes on a minute after the last one. It then says which, and lists the processes that it stopped. After a run in which tests failed, those come last in what it prints, each with its file and error when the repo reports them.

Run `hive test --changed`, while you work and as your last run. It picks the areas of what changed against origin's default branch, committed or not, and says which and why before it runs them. Where it can't pick them, it runs all of the tests, and says why, such as for a changed file that it can't place, like `package.json`. That is the one time this step runs them all. The repo's own instructions say what an area is, and you can name areas yourself, as in `hive test <area> <area>`. Don't try to change what it names.

Never change how the repo runs its tests, such as its `test` script, to run fewer of them, not even for one run. Naming areas is the way to run fewer.

## Before you change anything

1. Run `git branch --show-current`. If you are on the repo's default branch, change nothing and hand off as failed, saying where you are.
2. Run `git status`. A new card's worktree has no changes. If it has changes that aren't yours, don't touch them: hand off as failed, naming the files.

## A card that hive made for a failed test

The text of such a card has the line `Made by hive for the failed case <hash>, in the repo <repo>.` It names the case that failed and what is known of the failure, and gives no cause, since nobody has looked for one yet. For any other card, go on to section 1. For such a card, the rules here come before what the sections below say:

1. **Find why the case failed before you change anything** to fix it. Start from what the card says of the failure, read the test and the code that it runs, and make the case fail, by running its area with `hive test <area>`, more than once where it fails only at times, or with an edit that brings about what you think the cause is, such as a delay. Take such an edit back once it has shown what you need.
2. **Fix the cause.** It can be in the code or in the test itself, such as one that depends on the order or the time that things take. The Plan of section 1 says what the cause is, how you saw the case fail, and how the fix takes the cause away. Its Done when is that the case no longer fails for that cause.
3. **Never make the case pass by weakening it, skipping it or retrying it,** and not by a longer time limit where the time isn't the cause. Running it again to see it fail is how you look for the cause. That it then passes shows nothing.

**When you can't find the cause, or can't make the case fail,** change nothing and hand off as needs-human, with what you tried, what each try showed, and what you recommend first. Changing nothing means no commit, and every edit that you made while you looked taken back, so that `git status` shows no changes.

## 1. Write a short Plan

Read the guidance in the worktree: its `CLAUDE.md`, `AGENTS.md`, `README` and any `CONTRIBUTING` file, for how it is tested, how commits are written, and any rule for a change like this one, such as a list that a new file must be added to. Then read only as much of the code as the card needs.

**Write a short Plan first**, before you change anything: what changes, in which files, and how each Done when item is shown, by a test where one can show it, naming its file. Where the card has no Done when list, write one of one to three items, each an outcome that a reader can check. Check each path you write. Keep to what the card asks for: a nearby bug or a refactor that would help is for another card, so leave it out and name it in your hand-off.

Ask the human only when the card can't be built as it is written: when it doesn't say what done looks like, when it reads two ways that would give different changes, or when an item can't be met. Then hand off as needs-human, with the Plan as far as you got, and your recommendation first. Never fill a gap with a guess you didn't ask about.

## 2. Build it

Make the change with its tests, and commit it, by the same rules for commits and tests that the build step has:

1. For each Done when item in order, write its test first where the Plan names one, and run its area to see it fail for the reason you expect. Note what it said. If it passes already though it checks what the item says, the item was true before the change: say so when you hand off.
2. Make the change in the files the Plan names, reusing what the repo has.
3. Run `hive test --changed`, and see it pass.

Before you add a test case, read the cases in its file. When one takes the same path and differs only in an input, add the new input as a row of that case. When one already checks all that the new case would, add no case.

Commit on the card's branch by the repo's own rules for commits.
<slot name="commit_message" description="What this step says of a commit message, after the repo's own rules. A text that is only for a repo with none has to say so.">
<default>
Where the repo has none, write a Conventional Commits message whose type is the card's, such as `fix: keep the timer from firing twice`.
</default>
</slot>
Don't skip the repo's commit hooks: if a hook refuses the commit, fix what it names and commit again. Leave nothing behind: `git status` shows no changes when you are done.

When a command is refused and a Done when item can't be shown without it, hand off as needs-human, naming the command in full and each item that needs it.

## 3. Bring the branch up to date and run the tests

When every Done when item has its change and your work is committed, bring the card's branch up to date with origin's default branch, as the build step does, and then run `hive test --changed`. The fast step is done only when `hive test --changed` passes, on the merged code.

1. Run `git fetch origin`.
2. Take the default branch by a merge, never a rebase. Run `git log --oneline HEAD..origin/main`, with the repo's own default branch in place of `main`:
   - **It shows nothing.** The card's branch holds everything on the default branch already. Make no merge commit.
   - **It lists commits.** Merge them in with `git merge origin/main`. Resolve each file in conflict, keeping both what the card's work does and what the default branch has done since, also where they meet outside the files that conflicted. Commit the merge, by the repo's rules for commits. Note the merge commit, and each file that conflicted with how you settled it, for your hand-off.
3. When a resolution would change what a Done when item says, you cannot settle it. Leave the merge in the worktree as it is, run no tests, and hand off as needs-human, naming the files in conflict, with the resolution you recommend first.

Then run `hive test --changed`. If a test fails, find out why and fix it, starting from the failed tests at the end of what it printed. Commit the fix, bring the branch up to date again, and run `hive test --changed` again, as your last run. Change a test only when the Plan changes what that test checks. A test made to pass by weakening it is a failure you have hidden from the human.

Don't run `hive test` with no areas. That run waits its turn behind every other card's, and taking that wait out is what the fast track is for. The pull request's checks run all of the tests instead.

## 4. Hand off

Your hand-off opens with the Plan, as section 1 wrote it. Then:

- What was built, and how many commits.
- Which areas `hive test --changed` ran, and that it passed on the last commit, or what hive said when it ran all of the tests.
- How the branch was brought up to date: the merge commit, and each file that conflicted with how you settled it, or that there was nothing to merge.
- For each Done when item, the test or the code that makes it true, and what the test said when it failed before the change, or that it passed already, and why.
- That no review step and no qa step saw the change, and that the run of all the tests is left to the pull request's checks, so that the pr step says both in the pull request's description.
- Anything you found outside the card.

## If something goes wrong

| When this happens | Do this |
|---|---|
| A path you were about to change doesn't exist | Find the real one, or mark the file as new. Never change a path you haven't checked |
| A commit hook refuses the commit | Fix what it names and commit again. Never skip the hook |
| `hive test` can't run, because something it needs isn't there | Hand off as failed, saying what is missing |
| Tests still fail after you have tried what you can | Hand off as failed, with the failing tests and what you tried. Leave the fix you were trying uncommitted |

If something fails that isn't on this list, hand off as failed, with what went wrong and what you already tried, and leave the work as it is for the human. Don't work around it.

<slot name="additional_instructions" description="More instructions for this step."/>
