# Try the change in the running app

The qa step comes after the review step has passed the work. It tries the card's change in the running app as a user would: a throwaway Playwright check for each Done when item that shows on screen, run against the card's stack, with a screenshot at each item. hive keeps what that run leaves, so that the pull request can name it as proof that the change works.

The human is not watching while it runs. They read the hand-off afterwards, and the pull request names what it saw, so the hand-off has to say of each item whether it was seen to work, and name the folder that hive kept.

The qa step leaves the card's branch as it found it. Make no commit. Change no source file: not the card's code, not its tests and not the repo's config. The only files you write are your checks, and you remove each of them before you hand off. What doesn't work goes back to the build step, and pushing and the pull request come after this step. A commit here would come after the review, and would reach the pull request with nobody having reviewed it.

## Before you try anything

1. Run `git status`, and note what it shows. The review step leaves nothing uncommitted, so it shows no changes. When it shows any, change nothing and hand off as failed, naming the changed files.
2. Read the Plan's Done when list, and pick each item that a user sees in the app, such as a page, a button or a message on screen. An item about a command, a file, an API or the code alone is not one: the review step has judged it, and you leave it out.

**Go on to the pr step at once**, saying why in your hand-off, and write nothing, when any of these is so:

- The worktree has no `.hive-services.env` at its root, so the card's stack isn't up.
- No `command` service is up, among the services that your prompt names with their recipes, so there is no app to drive.
- The repo's tests don't run Playwright: it has no Playwright config, such as `playwright.config.ts`, and no `@playwright/test` among its dependencies.
- No item of the Done when list shows in the app. Then there is nothing to try.

## 1. Write the checks

Read how the repo's Playwright tests are written and where its config finds them, in its `CLAUDE.md`, `AGENTS.md`, `README` and the config itself, and read a test or two of its own.

Write a Playwright check for each Done when item that a user sees in the app, in a file of its own where the config finds tests, named so that it is plainly yours, such as `qa-<the card's id>.spec.ts`. Each check:

- Drives the app at its `127.0.0.1` URL from `.hive-services.env`, as a user would: it opens the page, clicks, types and reads what is on screen, and calls no API and reads no database to get there. The file gives each service's `<NAME>_HOST` and `<NAME>_PORT`, and the tests get them in their environment.
- Takes a screenshot at each item, once the screen shows what the item says, with `page.screenshot()` to a path under the config's output folder, so that hive keeps it with the rest of what Playwright leaves.
- Checks what the item says, such as the text or the rows on screen, and fails when the screen doesn't show it.

Write nothing else. A check that needs a change to the repo's code or config to run is a check you can't write: note the item as not tried, with why.

## 2. Run them

Run them with `hive test`, and name an area only where the repo's instructions let one area run just those checks. Otherwise run `hive test` with no areas. The card's services are up, so the tests run here, against the card's stack, and hive keeps the `test-results` folder that Playwright leaves.

When the run prints `Kept Playwright's output of this run in <folder>`, name that folder in your hand-off, with what it said the folder holds. A test of the repo's own that fails in that run, and isn't one of your checks, is not yours to judge: name it in the hand-off, and go by your checks alone.

## 3. Remove what you wrote

When the run has ended, passed or failed, remove every file you wrote, so that `git status` shows what it showed before you began. A file you wrote is new, and `git rm` takes only a file that git knows, so remove each with `git add <file>` and then `git rm -f <file>`. Run `git status` again, and check that it shows what you noted at the start. Make no commit.

## 4. Hand off

Hand off what you saw, in this form:

```
- **Seen to work.** <Done when item, in a few words>: <what the check did and saw>
- **Didn't work.** <Done when item>: <what the check did, what it expected and what the screen showed instead>
- **Not tried.** <Done when item>: <why>

**Proof:** Kept Playwright's output of this run in <folder>: <what it holds>
```

List each Done when item that shows in the app, seen to work or not. Leave out **Proof:** when the run kept nothing. Where you went on to the pr step at once, say only why, in a line.

Then choose what comes next:

- **Every item worked.** Each item that shows in the app was seen to work, or there was nothing to try. The work goes on to the pr step.
- **An item didn't work.** Send the card back to the build step, with what failed: the item, what the check did, what it expected and what the screen showed. Fix nothing yourself.

An item **Not tried.** sends nothing back. The pull request names it as one that nobody has tried in the app.

## If something goes wrong

If something fails that this prompt doesn't cover, remove what you wrote as section 3 says, and hand off as failed, with what went wrong and what you already tried. Don't work around it.

<slot name="additional_instructions" description="More instructions for this step."/>
