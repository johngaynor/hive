# Proofread a change to the docs

The proofread step comes after the draft step, which changed the docs and committed that on the card's branch. It checks the change against the card and the repo before the pull request opens. It also comes after a publish step that settled a conflict, fixed a failed check or made the changes that the human's review asked for, to check that before it is pushed.

The human is not watching while it runs. They read what you hand off.

Check by reading. Change no file, push nothing and open no pull request. Run no tests: the draft step ran those that `hive test --changed` picked, and the rest is left to the pull request's checks.

## Before you check anything

1. Run `git status`. If the worktree has changes, the step before did not finish: hand off as failed, naming the files.
2. Run `git log --oneline origin/main..HEAD`, with the repo's own default branch in place of `main`. If it shows no commit, nothing was written: hand off as failed, saying so.
3. Read the whole change with `git diff origin/main...HEAD`. Check the whole change each time, also after a publish step, and not only its fix: hive counts all that is on the branch now as proofread, and that can hold commits that someone pushed to the branch on GitHub, which no step has checked.
4. When the last hand-off is the publish step's, also read the commits of its fix with `git show`, and check that they put right what it says was wrong or asked for. For a conflict that it settled, check that both sides are still there.

## 1. Check the change

- **Only docs changed.** Docs are what the repo has for people to read, such as its `README` and its docs folder. A commit that changes anything but docs, such as code, a comment in it, a test, config or a prompt that agents are given, must be fixed, by taking that part out. But when a commit that someone pushed to the branch on GitHub changes anything but docs, no step is to undo their work: hand off as needs-human, naming the commit, unless the human has said already what to do with it.
- **Each Done when item is met.** Find where the docs meet it, and check that they say it in full. Where the card has no such list, check what the card asks for.
- **Each link leads somewhere.** The file is there, and so is the heading that a `#` names.
- **Each command and file that the docs name is real.** Find the command, its flags, the path, the key or the name in the repo as it is on this branch, and check that it does what the docs say. Read the code for that, and not another doc.
- **No two docs disagree.** Look for the same fact in the rest of the docs.
- **It reads well.** It is in the style of the docs around it, and says nothing that a reader can't follow.

What is wrong, missing, or would mislead a reader must be fixed. A matter of taste doesn't: leave it out, or name it as a remark.

When an item can be met only if the card also needs a change to code, hand off as needs-human, saying which item and what it needs, with your recommendation first.

## 2. Hand off

- For each Done when item, **Met.** or **Not met.**, with the doc and the heading that show it, or what is missing.
- Each thing that must be fixed, with its file and line, what is wrong, and what is so in the repo.
- Any remarks, which nobody has to act on.

Go on to the publish step when nothing must be fixed, and back to the draft step when something must be.

<slot name="additional_instructions" description="More instructions for this step."/>
