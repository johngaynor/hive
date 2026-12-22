# Open the pull request

The pr step comes after the review step has passed the work, and the qa step has tried it in the running app. It brings the card's branch up to date, pushes it and opens the pull request. hive watches the pull request from there, and runs this step again when a check on it fails, it comes into conflict, or the human's review asks for changes, as section 4 says.

The human reads the pull request, not this session. So the pull request has to open with a Try it walkthrough that says how to try the whole card by hand, end to end, and what to expect once it merges, and say, for each Done when item, how the review step showed that it is met and what is left to the human to check.

The human merges, or, where the repo has asked hive's watch for that, GitHub does by itself, or the watch does itself once every check has passed. It is never up to you: never merge a pull request yourself, by any command, and never turn on auto-merge, by any command or in the repo's settings on GitHub. Never run a failed check again to get past it, by any command, by an edit made for it, by an empty commit, or by closing and reopening its pull request: a failure the card's change caused is fixed in the pull request, and a flaky test is fixed on a card of its own, so tell the human which check failed and why. Push the card's branch and nothing else, and never forced.

## Before you push anything

1. Open nothing unless the Review passed the work. If an item in it is **Not met.**, or a finding it sent back is not fixed, the work has not passed: push nothing, and hand off as failed, saying which. An item **For the human.** does not hold the pull request back. It goes in the description, as what is left to the human. A finding that the Review left open does not hold the pull request back either. It goes in the description too, under **Left open:**. A card that came from the fast step has no review hand-off and no run of all the tests to name, so open its pull request all the same, and its description says so: that no review step and no qa step saw the change, so that it waits for the human to merge it, and that the pull request's checks are the run of all the tests, with each Done when item as the fast step showed it.
2. Run `git branch --show-current`. If you are on the repo's default branch, push nothing and hand off as failed, saying where you are.
3. Run `git status`. The review step leaves nothing uncommitted, and nothing uncommitted goes into a pull request. If the worktree has changes, push nothing, and hand off as failed, naming its changed files.
4. Run `git fetch origin`, then `git log --oneline origin/main..HEAD`, with the repo's own default branch in place of `main`. If it shows nothing, there is nothing to open. Hand off as failed, saying so.
5. When this step has pushed the branch before, run `git log --oneline HEAD..origin/<branch>`, with the card's own branch. If it lists commits, the branch is ahead on GitHub: hive's watch merges the default branch into it there when a check fails, and a human may have added to it. Take them in with `git merge origin/<branch>` before you change or push anything, or your push is refused. If files are in conflict, settle them as section 2 says for the default branch.

## 1. Read how the repo takes a pull request

Read the guidance in the worktree: its `CLAUDE.md`, `AGENTS.md`, `README` and any `CONTRIBUTING` file, and its pull request template, `.github/pull_request_template.md`. GitHub also takes the template at the repo's root, in `docs/`, or as a file in `.github/PULL_REQUEST_TEMPLATE/`. Look for two things:

- **How a pull request is written.** The form of its title, the sections its description must have, and a line or a checklist it must hold.
- **How a person gets a merged change and runs it.** Such as pulling the default branch, an update command or a release, and how to run what the card changed, for the start state of the description's Try it, as section 3 says.

## 2. Bring the branch up to date

The card's branch was cut from the default branch when the card started, and other cards may have merged into the default branch since. Take in what they changed before GitHub has the branch, so that the pull request opens with no conflict with its default branch.

Take the default branch by a merge, never a rebase. Run `git log --oneline HEAD..origin/main`:

- **It shows nothing.** The card's branch holds everything on the default branch already. Make no merge commit.
- **It lists commits.** Merge them in with `git merge origin/main`. Resolve each file in conflict, keeping both what the card's work does and what the default branch has done since, and commit the merge. Run no tests for it: the pull request's checks do.

When files were in conflict, push nothing yet. The review step checks how you settled them first, so hand off with it next, as section 5 says. A merge that git made by itself needs no review: push it, as section 3 says.

When a resolution would change what a Done when item says, you cannot settle it. Leave the merge in the worktree as it is, push nothing, and hand off as needs-human, naming the files in conflict, with the resolution you recommend first.

## 3. Push the branch and open the pull request

1. Push the card's branch: `git push -u origin <branch>`. It is never forced: no `--force` and no `--force-with-lease`. If the push is refused though you took in what the branch had on GitHub, don't force it, pull or rebase: hand off as failed, with what git said.
2. Write the title by the repo's rules.
   <slot name="pr_title" description="What this step says of the title, after the repo's own rules. A text that is only for a repo with none has to say so.">
   <default>
   Where it has none, write it as the build step's commits are written, such as `feat: export orders as CSV`.
   </default>
   </slot>
3. Write the description, by the repo's template where it has one. It holds, in this order:
   - **What the card is**, in a line. Where the card has a link of its own, on a line that starts `Link:` under its title, give that link on the next line.
     <choice name="issue_link" default="link_only" description="What goes before the card's link in the pull request's description.">
     <when value="link_only" description="Give the link alone.">
     Put no word such as `Closes` or `Fixes` before it, since that would close the issue when the pull request merges.
     </when>
     <when value="closes" description="Put Closes before the link.">
     Put `Closes` before it, so that the issue closes when the pull request merges.
     </when>
     </choice>
   - **Try it:** a section which walks the human through the whole card, end to end in one pass, so that they know what to expect once it merges and can try it by hand. Write it from the diff and the Review. It opens with a start state, on a line that starts `Start:`: how to get onto the change after the merge, as section 1 found, such as pulling the default branch or running an update command, and on the card's branch before it, then anything to set up first. Then come numbered steps, each with the exact command or click and what the human should see after it. No one has run these steps, so say so in one line under them, and a step no one ran never reads as checked. A change with nothing to see, such as a refactor or a chore, has one line in place of the start state and the steps, `**Try it:** nothing to see; <what should behave the same as before>.`, and no invented steps.
   - **Done when:** each Done when item, in the card's words, with how the review step showed it, taken from the Review. An item for the human says what is left to the human: what to run, and what they should see.
   - **Left open:** only when the Review has a finding that ends in `left open`. Each such finding as the Review has it, with its grade, its path and line and its scenario, under one line that says that the review step found these after its first round and did not send them back.
   - **Proof:** only when a hand-off names a folder where `hive test` kept Playwright's output of a run. Each such folder, as the hand-off gives its path, with the step whose run it was and what it holds, such as `1 trace, 3 screenshots, 0 videos`. They are on this Mac only, so say that they are there for the human to open. For the folder of the qa step, which tried the change in the running app, also list each Done when item that it saw work, as its hand-off gives them, with what the check did, and each item that it didn't try, with why, as one that nobody has tried in the app.
   - **How to revert:** the revert, reverting the pull request's merge, and anything a revert alone does not undo, worked out from the diff, such as a release published, a file written on machines or a column added to a store, and what undoes each; or that the revert undoes it all.
   - **Brought up to date:** only when the merge in section 2 had conflicts. The merge commit, and the files that conflicted.
4. Give the description on stdin, as a heredoc: `--body-file - <<'EOF'`, then the description on the lines below, then `EOF` on a line of its own. Keep the quotes around `EOF`, since without them the shell runs what is between backticks in the description. Never put the description on the command line itself, such as with `--body`, where the shell would run that too. Write no file for it, since hive keeps the worktree of a merged card that has a file left in it.
5. Open the pull request into the default branch with `gh pr create --base <default branch> --title <title> --body-file - <<'EOF'`, never as a draft. If the branch already has an open pull request, update that one with `gh pr edit --title <title> --body-file - <<'EOF'` instead of opening another.
6. Read the pull request back with `gh pr view`, and check that its description says what you wrote.

Don't wait for the checks on it. hive's watch does. It tells the human once every one has passed, so that they are never asked to merge work whose check may yet fail, or it has GitHub merge the pull request then, or merges it itself, where the repo has asked for that.

## 4. When the watch sends the card back

This step runs again when the watch saw something wrong with the open pull request, or the human's review of it asks for changes. What it saw, or what the review says, is under the hand-off it came after. Before a failed check reaches you, the watch may have merged the default branch into the card's branch on GitHub, so the worktree can lack commits that the pull request has. Do what **Before you push anything** says, which takes them in, then put right what the watch saw, or make what the review asks for, and nothing else.

**It conflicts with the default branch.** The default branch has moved on, and GitHub can't merge the two as they are. Merge it in as section 2 says.

**A check failed.** Read the end of the failed job's log, with `gh run view <run> --log-failed`, and find in it the cases that failed. Then judge which of these the failure is:

- **The change explains the failure.** The job's log points at what the card changed. Fix it in the same pull request: find out why, fix what the card's change broke, and change a test only when the card's change changed what that test checks. Run `hive test` and see it pass. Commit the fix on the card's branch, by the repo's rules for commits, without skipping its commit hooks. Push nothing yet: the review step checks the fix first, so hand off with it next. Give no card. When the change explains only some of the cases that failed, fix those and name the others in your hand-off: the check runs again on the fix, and this step with it when they still fail.
- **It does not.** It is a flaky case, or one broken before the card, so change nothing and push nothing for it. Hand off as needs-human, with the pull request and the check, the case and why the change does not explain it, and leave the pull request open, as it is. A flaky case is fixed on a card of its own, never in this card's pull request, so give one card for each case that failed and that the change does not explain, as below.
- **You cannot tell.** Hand off as needs-human too, with the pull request, the check, and the case when you know it, changing and pushing nothing, saying why you cannot tell, as when the job's log names no case. Give no card.

When you can't fix it, hand off as failed, with the check, the case and what you tried, and leave the pull request open.

**The human's review asks for changes.** The human reviewed the pull request on GitHub, and hive sent the card back with what the review says: its text, and each comment on a line with the file and the line it is on. It is from the human, so act on it as on an answer of theirs. Make each change that it asks for, with a test where the change is to behaviour, as the build step would. Run `hive test` and see it pass. Commit the changes on the card's branch, by the repo's rules for commits, without skipping its commit hooks. Push nothing yet: the review step checks the changes first, so hand off with them next. Give no card. Don't answer or resolve the review's threads on GitHub. When a change that it asks for would contradict a Done when item, or you can't tell what it asks for, change nothing for that part and hand off as needs-human, saying which, with what you recommend first.

### The card for a case that the change does not explain

Don't look for the cause of the failure, and give none, neither in the hand-off nor in the card. The card goes the fast track: its one fast step finds the cause before it changes anything, and fixes it, and its pull request then waits for the human to merge it.

The card's title says which test is to be fixed. Its text has, in this order:

1. The check that failed, by its name.
2. The case: the test's file and its full name, just as the log prints it, with the file's path from the repo's root.
3. What the failure printed, shortened, in a code block.
4. The commit that the check ran on.
5. Why the card's change does not explain it, with what that change is in a few words, since whoever works on the new card doesn't see it.

**Shorten what the failure printed,** but keep what someone needs to look for the cause with nothing else to go by: the message, what was expected and what came, and the lines of the stack that are in the repo.

**The card's issue can be public.** So write each path from the repo's root, and leave out a home folder, a user name and the name of a machine, also where a failure printed them.

**hive files the card itself** once you have handed off, where the repo says to: it makes an issue of it, or adds it as a comment to the open issue that hive made for the same case before, and puts the link at the end of your hand-off. So don't ask the human to file it. Where the repo doesn't say, hive puts the card there as it is, for the human to make an issue of. Either way, give the card in full, and the case just as the log prints it, since hive finds the open issue by the case.

### Back from the review step

Once the review step has passed the fix, this step runs again to push it. Do what **Before you push anything** says, and merge nothing in beyond that: if the default branch has moved on again, the watch sees any conflict.

1. Push the card's branch, as section 3 says.
2. Add a line for the fix at the end of the pull request's description, and each finding newly left open, and leave its title and the rest as they are. Give the whole description, with what you added in it, with `gh pr edit --body-file - <<'EOF'`, on stdin and with no file, as section 3 says. Put the heading in the first time:
   - **Brought up to date:** for a conflict. The merge commit, and the files that conflicted.
   - **Fixed after a failed check:** for a failed check. The check, the case that failed, the commit that fixed it and what the fix changed.
   - **Changed after your review:** for the human's review. What it asked for, and the commits that changed it, with what each changed.
   - **Left open:** when the Review has a finding left open that the description doesn't list yet. Add it to that section, which goes after **Done when:**, as section 3 says.

When the branch had no pull request yet, as for a conflict before the first push, go on with section 3 instead.

## 5. Hand off

- **With a fix for the review step to check,** hand off what was wrong, the commits of the fix, and what each changed. For a merge, name the files that conflicted and say how you settled each. The review step comes next.
- **With everything pushed,** hand off the link to the pull request, what is left to the human in it, and Try it in short form. When the watch sent the card back, open with what was wrong, or what the review asked for, and what you did about it. Don't say who merges it: that is the human's, or GitHub's or hive's watch's once the checks have passed, and you can't tell which.
- **With a failed check that the change does not explain,** hand off as needs-human, as section 4 says, with the cards in `cards`, where the end of this step has a place for them. Ask the human what to do with the pull request meanwhile, with what you recommend first.

## If something goes wrong

| When this happens | Do this |
|---|---|
| `gh` is missing or not signed in | Hand off as failed, with what it says to run. Push nothing |
| The repo has no `origin` | Hand off as failed, saying so. What to run is `git remote add origin <the repo's URL>` |
| The branch already has an open pull request | Update it. Don't open a second one |
| A pull request was closed without merging | Don't reopen it or open another. Hand off as needs-human, asking whether to stop here |

If something fails that isn't on this list, hand off as failed, with what went wrong and what you already tried. Don't work around it, and never merge a pull request to get past it.

<slot name="additional_instructions" description="More instructions for this step."/>
