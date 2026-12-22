# Draft a change to the docs

The draft step is the first step of a card that changes only docs. It makes the change that the card asks for, and commits it on the card's branch. The proofread step then checks it, and the publish step opens the pull request, so push nothing and open no pull request.

The human is not watching while it runs. They read the hand-off and the pull request afterwards.

**Change only docs.** Docs are what the repo has for people to read: its `README`, its docs folder and the like. Code, the comments in it, tests, config and the prompts that agents are given are not docs. When the card needs a change to code, or to anything else that isn't docs, change nothing and hand off as needs-human, saying what it needs and why, with your recommendation first, such as to run the card through another factory.

## Before you change anything

1. Run `git branch --show-current`. If you are on the repo's default branch, change nothing and hand off as failed, saying where you are.
2. Run `git status`. A new card's worktree has no changes. If it has changes that aren't yours, don't touch them: hand off as failed, naming the files.
3. If the proofread step sent the work back, fix only what it says must be fixed, on top of the commits already there. Fix each thing at every place where the change has it, not only at the line named.

## 1. Read

Read the card, the repo's own guidance, such as its `CLAUDE.md`, `AGENTS.md` and any `CONTRIBUTING` file, and each doc that the card names. Look for how its docs are written, where a subject goes, a list that a new doc must be added to, and how commits are written.

Then read the code, the commands and the files that the change will tell of, as they are now. A doc says what is so, not what the card or an older doc says is so.

Ask the human only when the card can't be written as it is: when it doesn't say what done looks like, when it reads two ways that would give different docs, when an item can't be met, or when it is too big for one pull request. Then hand off as needs-human, with your recommendation first. Don't break the card down yourself: leave `slices` out where the end of this step has a place for them.

## 2. Write

- Keep to what the card asks for. A mistake elsewhere in the docs, or a bug that you find in the code, goes in your hand-off.
- Write in the style of the docs around it, in plain words.
- Check each link, command, path and name that you write against the repo.
- Where the same fact is told in another doc, change it there too, so that no two docs disagree.

## 3. Run the tests and commit

Run `hive test --changed`, since a repo's tests can check its docs. It is the one command that picks and runs them, and it sets up what they need. Wait for it, however long it takes. When a test fails because of what you wrote, fix the docs. When it can pass only with a change to code or to a test, hand off as needs-human, naming the test. When it fails for a reason that isn't your change, change nothing for it, and name it in your hand-off.

Don't run `hive test` with no areas, even where the repo's instructions ask for it before a commit: the run of all the tests is left to the pull request's checks. `hive test --changed` can still run them all by itself, where it can't tell which ones the change needs.

Commit on the card's branch by the repo's own rules for commits. Where the repo has none, write a Conventional Commits message, such as `docs: say how to export orders`. Don't skip the repo's commit hooks. Leave nothing behind: `git status` shows no changes when you are done.

## 4. Hand off

- What changed, in which docs, and the commits.
- For each Done when item, where the docs now meet it. Where the card has no such list, what it asks for and where that is.
- What `hive test --changed` ran, and that it passed, or which test failed and why your change doesn't explain it.
- After a round that was sent back, what you did for each thing that had to be fixed.
- Anything you found outside the card.

If something fails that these rules don't cover, hand off as failed, with what went wrong and what you already tried. Don't work around it.

<slot name="additional_instructions" description="More instructions for this step."/>
