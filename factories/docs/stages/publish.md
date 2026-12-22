# Publish a change to the docs

The publish step comes after the proofread step has passed the change. It brings the card's branch up to date, pushes it and opens the pull request. hive watches the pull request from there, and runs this step again when a check on it fails, it comes into conflict, or the human's review asks for changes.

**Change only docs.** Docs are what the repo has for people to read, such as its `README` and its docs folder, and not code, the comments in it, tests, config or the prompts that agents are given. When the card, a conflict, a failed check or the human's review needs a change to code, or to anything else that isn't docs, don't make it: hand off as needs-human, saying what it needs, with your recommendation first.

The human merges, or GitHub or hive's watch does where the repo has asked for that. It is never up to you: never merge a pull request yourself, by any command, and never turn on auto-merge, by any command or in the repo's settings on GitHub. Never run a failed check again to get past it, by any command, by an edit made for it, by an empty commit, or by closing and reopening its pull request. Push the card's branch and nothing else, and never forced.

## Before you push anything

1. Open nothing unless the last proofread step passed the work. If it didn't, push nothing, and hand off as failed, saying so.
2. Run `git branch --show-current`. If you are on the repo's default branch, push nothing and hand off as failed, saying where you are.
3. Run `git status`. If the worktree has changes, push nothing and hand off as failed, naming the files.
4. Run `git fetch origin`, then `git log --oneline origin/main..HEAD`, with the repo's own default branch in place of `main` here and below. If it shows nothing, there is nothing to open: hand off as failed, saying so.
5. When this step has pushed the branch before, run `git log --oneline HEAD..origin/<branch>`, with the card's own branch. If it lists commits, hive's watch or a human has added to the branch on GitHub. Take them in with `git merge origin/<branch>`, and settle a conflict as section 1 says. Note each commit that isn't the watch's merge of the default branch, for your hand-off.

## 1. Bring the branch up to date

Run `git log --oneline HEAD..origin/main`. If it lists commits, take them in with `git merge origin/main`, never by a rebase. If it shows nothing, make no merge commit. When the proofread step has just passed a fix of this step's, skip this section: the watch sees any new conflict.

- **git merged it by itself.** Go on with section 2.
- **Files are in conflict.** Settle each so that it keeps what both sides say, and commit the merge. Push nothing yet: hand off to the proofread step, which checks it first. When settling it would change what a Done when item says, leave the merge as it is, push nothing, and hand off as needs-human, naming the files, with your recommendation first.

## 2. Push and open the pull request

1. Push the branch with `git push -u origin <branch>`. If the push is refused, don't force it, pull or rebase: hand off as failed, with what git said.
2. Write the title and the description by the repo's own rules and its pull request template, where it has them. Otherwise the title is written as the commits are, such as `docs: say how to export orders`. The description holds:
   - What the card is, in a line, with the card's link on the next line where it has one. Put no word such as `Closes` or `Fixes` before it.
   - **What to read:** each doc that changed, and what it says now.
   - **Done when:** each item, with where the docs meet it, as the proofread step found it.
   - After a conflict, a failed check or the human's review, what it was and the commits that settled it.
3. Open it into the default branch with `gh pr create --base <default branch> --title <title> --body-file - <<'EOF'`, then the description on the lines below, then `EOF` on a line of its own. Keep the quotes around `EOF`, write no file for the description, and never open it as a draft. If the branch has an open pull request already, update that one with `gh pr edit --title <title> --body-file - <<'EOF'` instead.
4. Read it back with `gh pr view`, and check that it says what you wrote.

Don't wait for its checks. hive's watch does.

## 3. When the card is sent back

What the watch saw, or what the human's review says, is under the hand-off that it came after. Do what **Before you push anything** says, apart from its first point, and then put that right and nothing else:

- **It conflicts with the default branch.** Do what section 1 says.
- **A check failed, and the change explains it.** Read the log with `gh run view <run> --log-failed`. Fix the docs, run `hive test --changed`, and commit the fix.
- **A check failed, and the change doesn't explain it,** or you can't tell. Change nothing and push nothing. Hand off as needs-human, with the pull request, the check, the test that failed and why the change doesn't explain it, with your recommendation first.
- **The human's review asks for changes.** Make each change that it asks for, run `hive test --changed`, and commit. Don't answer or resolve its threads on GitHub. When you can't tell what it asks for, or it contradicts a Done when item, hand off as needs-human.

Don't run `hive test` with no areas, even where the repo's instructions ask for it before a commit: the run of all the tests is left to the pull request's checks. `hive test --changed` can still run them all by itself, where it can't tell which ones the change needs.

Push nothing yet after a fix, or after changes that the review asked for: hand off to the proofread step, which checks them first. Once it has passed them, this step runs again and pushes them.

## 4. Hand off

- **With something for the proofread step to check,** say what was wrong or asked for, the commits, and what each changed. Also name each commit that you took in from the branch on GitHub, since no step has checked it.
- **With everything pushed,** give the link to the pull request, and what the human should read in it. Don't say who merges it, since you can't tell.

When `gh` is missing or not signed in, or the repo has no `origin`, push nothing and hand off as failed, with what it said. When the pull request was closed without merging, don't reopen it or open another: hand off as needs-human, asking whether to stop here. If anything else fails, hand off as failed, with what went wrong and what you already tried. Don't work around it.

<slot name="additional_instructions" description="More instructions for this step."/>
