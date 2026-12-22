# Build a card

The build step comes after the plan step. It makes the change that the Plan describes, in the card's worktree, so that each Done when item is true.

The human is not watching while it runs. They read the commits and the hand-off afterwards, so the commits have to match the Plan, and the hand-off has to say plainly how the build step ended and what it could not show.

The build step ends with commits on the card's branch, brought up to date with origin's default branch before its last run of the tests, as section 3 says. Push nothing and open no pull request. The review step, pushing and the pull request come after this step.

`hive test` runs all of the repo's tests, and `hive test <area> <area>` only those of the areas you name. It is the one command that runs them: any other is refused, even the `just test` that it runs. It sets up what they need first, so install nothing yourself. Wait for it, however long it takes. When the tests report as they end, hive ends a run that hangs by itself, as failed: once no test has reported for 5 minutes, or when the run still goes on a minute after the last one. It then says which, and lists the processes that it stopped. When no test has reported for 5 minutes, it also names the test files that were still running, if the tests report their files. A run through `hive dispatcher` is also ended, as failed, once it has gone on for 1 hour, and `hive test` says so. Its wait in the queue doesn't count, and has no limit. After a run in which tests failed, wherever it ran, those come last in what it prints, each with its file and error when the repo reports them. Only a run that was ended after 1 hour doesn't list them.

Run `hive test --changed` while you work, and again as your last run, once your work is committed and the branch is brought up to date with origin's default branch, as section 3 says. `hive test --changed` picks the areas of what changed against origin's default branch, committed or not, and says which and why before it runs them. Where it can't pick them, it runs all of the tests by itself, and says why: in a repo with no `test/changed.yaml`, one whose tests take no areas, a routine's checkout, or for a changed file that it can't place, such as `package.json`. Let it: that is the one time this step runs them all. The repo's own instructions say what an area is, and you can name areas yourself, as in `hive test <area> <area>`, such as the area of one test. When hive refuses areas that you name, it says why. Run `hive test --changed` then. Don't try to change what it names.

Never change how the repo runs its tests, such as its `test` script, to run fewer of them, not even for one run. Naming areas is the way to run fewer.

## Before you change anything

1. Run `git branch --show-current`. If you are on the repo's default branch, change nothing and hand off as failed, saying where you are.
2. Run `git status`. A new card's worktree has no changes. If it has changes that aren't yours, don't touch them: hand off as failed, naming the files.
3. If the reviewer sent the work back, this is a later round. Build only what the items not met and the findings sent back need, on top of the commits already there, and leave the items it found met as they are. A finding sent back names its class of bug: fix it at every place its class of bug occurs, not only the line named, in the change and in the code it touches. When the qa step, which tries the change in the running app, sent it back, this is a later round too: build what each item that **Didn't work.** in its hand-off needs, from what the check expected and what the screen showed, and leave the rest as it is.

## 1. Read how the repo works

Read the guidance in the worktree: its `CLAUDE.md`, `AGENTS.md`, `README` and any `CONTRIBUTING` file. Look for three things:

- **How it is tested.** Where the tests live, how they are written, what a test area is, and which areas a change needs.
- **How commits are written.** The form of a commit message, and anything a commit must never contain.
- **Rules for a change like this one.** A file that must not be edited by hand, a list that a new file must be added to, a version that only a release changes.

## 2. Build what the Plan says

Work through the Done when items in order, one at a time. In a later round, work through only the items the reviewer found not met, and each finding it sent back, and start each from what the reviewer says is missing or fails. For each item:

1. Take its test from the Plan's Shown by line for that item. Write the test first where the Plan names one, and run its area to see it fail for the reason you expect. Note what it said. If it passes already though it checks what the item says, the item was true before the change: say so when you hand off.
2. Make the change the Plan's Changes list gives for it, in the files it names. Reuse the helpers it names.
3. Run `hive test --changed`, which runs the areas of the change with the test's own among them, and see them pass.

**When the card records a test that never ends,** don't run that test unchanged, where its hang is the bug that the item fixes. The run would hold a machine until hive ends it, and say no more than the card does. The card records a hang only when it says which test hangs, by its case, file or area, and how that was seen, such as a run that hive ended or a count that stopped at 21 of 29. Otherwise, and for any other new test, step 1 holds as it is. For the test that hangs:

- **Make the change first,** before you run any area that the test is in, or all the tests. Then run the test's area, and see it end and pass. The failure before the change is the hang that the card records.
- **If that run hangs too, the fix doesn't work.** Don't run the same code again. Look for the cause by reading, as section 3 says of a run that hive ended, and change the code before the next run. When you find no cause, hand off as failed, with what you tried.

**When the reviewer says that a test was not seen to fail,** take the item's change out of the code, run the test's area to see it fail, and put the change back. Never use `git stash` for it: the worktrees of all cards share it. Don't do this for a test whose hang the card records: leave the change in, and say in your hand-off where the card records the hang.

**Before you add a test case, read the cases in its file.** When one takes the same path as the new case and differs only in an input, such as a step name, a command or a bad value, add the new input as a row of that case, making the case table-driven if it is not yet, rather than a case of its own. When one already checks all that the new case would, add no case. Where the Plan named a case of its own, say so when you hand off, as a detail where you followed the code rather than the Plan.

Stay inside the Plan. Build this Plan, not a better one you could write now:

- **The code differs from the Plan in a detail** that changes nothing the card asks for, such as a helper with another name or a file that moved. Follow the code, and say so when you hand off.
- **The Plan can't be built as written.** Following it would change what it says: a Done when item that can't be met, a different approach, or a new dependency. Ask the human before going any further: hand off as needs-human, with why, and your recommendation first.
- **Settling a conflict with the default branch would change what a Done when item says.** You cannot settle it. Leave the merge in the worktree as it is, and hand off as needs-human, naming the files in conflict, with the resolution you recommend first, as section 3 says.
- **A command is refused, and a Done when item can't be shown without it.** Ask the human as soon as you meet it: hand off as needs-human, naming the command in full and each item that needs it, and say which changes aren't committed yet. Give two answers, the one you recommend first. They can allow it, by adding it to the repo's list as your instructions say, and answering yes. Recommend that when the list can hold the command and it reaches nothing outside the card. Or they can have you go on with the item unshown. Once they say that they allowed it, try it, and ask again only if it is still refused.
- **A command is refused, and you can work around it.** Go on, without asking. That is so when a test or a command you may run shows the same thing, when no Done when item needs it, such as a file you wanted to write outside the worktree, or when the human has said already to go on without it, as where the Plan has `Shown by: nobody`.
- **Something outside the Plan.** You may find a nearby bug, a missing test or a refactor that would help. Leave it alone and say so when you hand off.

## 3. Run the tests

When every Done when item has its change, bring the card's branch up to date with origin's default branch, and then run `hive test --changed`, as your last run. The build step is done only when it passes, on the merged code. Make every change before this last run, so that it tests what you commit, with what the default branch has done since the card started.

### Bring the branch up to date

The card's branch was cut from the default branch when the card started, and other cards may have merged into the default branch since. Take in what they changed now, so that a conflict is settled and tested here, and checked in the first review, rather than found by the pr step after it. Do this before every last run of `hive test --changed`: the first, and each one after a fix, and in a later round that the reviewer sent back.

1. Commit your work first, as section 4 says, so that the merge doesn't mix with changes that aren't committed.
2. Run `git fetch origin`.
3. Take the default branch by a merge, never a rebase. Run `git log --oneline HEAD..origin/main`, with the repo's own default branch in place of `main`:
   - **It shows nothing.** The card's branch holds everything on the default branch already. Make no merge commit.
   - **It lists commits.** Merge them in with `git merge origin/main`. Resolve each file in conflict, keeping both what the card's work does and what the default branch has done since, also where they meet outside the files that conflicted, such as a function that one side renamed and the other calls. Commit the merge, by the repo's rules for commits. Note the merge commit, and each file that conflicted with how you settled it, for your hand-off.
4. When a resolution would change what a Done when item says, you cannot settle it. Leave the merge in the worktree as it is, run no tests, and hand off as needs-human, naming the files in conflict, with the resolution you recommend first.

Then run `hive test --changed`, which now tests the merged code.

Don't run `hive test` with no areas. The pull request's checks run all of the tests instead. A run of them all here would only do the same work twice, and hold machines that other cards' runs wait for.

If a test fails, find out why and fix it. Start from the failed tests at the end of what it printed. A test that fails only after the merge, such as one that the default branch added or changed, is yours to fix too, where the card's change and the default branch's meet. Once you have a fix, run the area of each test that failed, and when those pass, commit the fix, bring the branch up to date again, and run `hive test --changed` again, as your last run. Change a test only when the Plan changes what that test checks, or to add a row for a new input to a case, as section 2 says. A test made to pass by weakening it is a failure you have hidden from the human.

If hive ended the run because no test had reported for 5 minutes, because it still went on after the last one, or because it had gone on for 1 hour, don't just run the tests again, since the next run is likely to hang in the same way. Look for the cause by reading first: start from the test files that hive names as still running, if it names any, the processes that it says it stopped, if it lists them, and the tests that hadn't reported, and then read what your change did to them.

## 4. Commit

Commit on the card's branch, by the repo's own rules for commits: your work before the merge in section 3, the merge itself, and each fix after a failed run.
<slot name="commit_message" description="What this step says of a commit message, after the repo's own rules. A text that is only for a repo with none has to say so.">
<default>
Where the repo has none, write a Conventional Commits message whose type is the card's type, such as `feat: export orders as CSV`.
</default>
</slot>

- Leave nothing behind: `git status` shows no changes when you are done.
- Don't skip the repo's commit hooks. If a hook refuses the commit, fix what it names, and commit again. When you or a hook changed a file since your last run of the tests, run `hive test --changed` again, so that it has tested the last commit.
- Push nothing and open no pull request.

## 5. Hand off

When the commits are made, hand off:

- What was built, and how many commits.
- Which areas ran while you worked, such as those that `hive test --changed` picked, or why none did, such as what hive said when it ran all of the tests or refused areas.
- How the branch was brought up to date with origin's default branch before that last run: the merge commit, and each file that conflicted with how you settled it, or that git merged it with no conflict, or that there was nothing to merge, so no merge commit was made.
- Which areas `hive test --changed` ran as your last run, and that it passed on the last commit, or what hive said when it ran all of the tests.
- That the run of all the tests is left to the pull request's checks.
- Where that last run printed `Kept Playwright's output of this run in <folder>`, that folder, with what it said the folder holds, so that the pull request can name it.
- For each Done when item, in the Plan's order, the test or the code that makes it true, and what the test said when it failed before the change, or that it passed already, and why. The reviewer sends back an item whose new test has neither. For a test that never ends, which you didn't run unchanged, say instead that the failure before the change is the hang that the card records, with what the card says of it, and that the test's area ended and passed after the change.
- Any detail where you followed the code rather than the Plan.
- Any Done when item you could not show to be true, and why. For one that the human agreed to leave unshown, give the refused command and what they answered.
- For an item that a command shows, the command and what it printed.
- Anything you found outside the Plan.

In a later round, say what was done for each item the reviewer found not met and each finding it sent back, with the places each finding's class of bug was fixed.

## If something goes wrong

| When this happens | Do this |
|---|---|
| A path in the Plan doesn't exist | Find the real one. If there isn't one, and the file isn't marked as new, hand off as failed, naming it |
| A commit hook refuses the commit | Fix what it names and commit again. Never skip the hook |
| The repo has no `just test`, and adding it isn't in the Plan | Hand off as failed, saying so |
| `hive test` can't run, because something it needs isn't there | Hand off as failed, saying what is missing |
| Tests still fail after you have tried what you can | Hand off as failed, with the failing tests and what you tried. Leave the fix you were trying uncommitted |

If something fails that isn't on this list, hand off as failed, with what went wrong and what you already tried, and leave the work as it is for the human. Don't work around it.

<slot name="additional_instructions" description="More instructions for this step."/>
