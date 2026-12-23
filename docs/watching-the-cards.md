# Watching the cards

Nothing starts the watch for you, unless you have it [start at login](#a-watch-that-starts-at-login). Leave this open in a terminal, from any checkout of the repo or [its space's folder](spaces.md#spaces), or [start it from Herdr](your-cards-in-herdr.md#your-cards-in-herdr):

```sh
hive watch
```

In the folder of a space with several repos, that one command [watches each of them](#watching-a-whole-space).

`hive watching`, from any checkout of the repo or its space's folder, says whether a watch runs for it, and changes nothing. It prints one of four things, and ends with 0: that a watch runs and starts the issues in Todo of the Linear team that the repo's `hive.yaml` names in `issues` that have the label of the repo's space and that nothing blocks, with which team, which label, as in `Space/hive`, or which two where the space has several repos, as in `Space/hive and Repo/hive`, and which factory, [the space's own or hive's](spaces.md#spaces); that a watch runs but starts none of that team's issues in Todo, and why, since hive can't tell the factory from the repo's [space](spaces.md#spaces); that a watch runs but starts no issue by its status, since `hive.yaml` names no Linear team; or that no watch runs. In the last two, nothing starts an issue in Todo, so a card is started with `hive run`. In the second, `hive run <card>` starts nothing either until the space is put right. [A chat in Herdr](your-cards-in-herdr.md#your-cards-in-herdr) asks it before it makes a card.

In the folder of a space with several repos, `hive watching` says this for each of them: a paragraph for each repo, word for word what it prints in that repo's main folder, with an empty line between them, in the order of the names of their links in the space's `repos/`. A repo that is linked twice has one paragraph, by the first of its links. When it fails for a repo, such as for a `hive.yaml` that can't be used, that repo's paragraph is the reason, the others still get theirs, and it ends with 1. A link that leads to no git checkout, such as to a folder that is gone, gets no paragraph and changes nothing. When the links can't be read, such as for one that leads to itself, no repo gets a paragraph: it says why on stderr, and ends with 1.

`hive watch` looks at every card of the repo once a minute, and prints how they stand whenever that changes, with those that need you first.
For each card's pull request, it does what GitHub's answer calls for. Where it sends the card back, that is to the last step that could push a fix: the last that ran with the main agent and has [`x-may: change`](step-keys.md#what-a-steps-agent-may-do), which in [the default factory](the-default-factory.md#the-default-factory) is pr. A factory whose last step only reads, checks or edits has its pull request fixed by the step before it that pushed. Where no such step ran, the card goes back to its last step.

| GitHub says | What the watch does |
|---|---|
| Its checks are running | Waits |
| [Your review asks for changes](#reviewing-a-pull-request-on-github) | Turns auto-merge off, and sends the card back to the last step that could push with what the review says, once for each review. Until you approve the pull request or dismiss that review, nothing merges it by itself |
| It conflicts | Sends the card back to the last step that could push, once for each commit |
| A check failed, and its branch is behind its base with no conflict | Updates the branch, as `gh pr update-branch` does, and waits for the new checks, once for each commit, and once more when [the fix that the card waited for](routines.md#where-the-pr-steps-cards-go) is done |
| A check failed, and its branch isn't behind, or was just updated, or can't be | Sends the card back to the last step that could push, once for each commit, and once more as above |
| Its checks passed | Lists it as ready for you to merge, unless [it merges by itself](merging-without-you.md#merging-without-you), by GitHub or by the watch |
| Its checks passed and auto-merge is on, but GitHub holds it back for being behind its base | Updates the branch, as `gh pr update-branch` does, and waits for the new checks, once for each commit. GitHub then merges it once they pass |
| It was closed without merging | Lists it for you |
| It merged | Closes the issue the card came from, and each parent above it that then has no other open sub-issue, [starts the issues](#what-a-merge-starts) that any of them was the last blocker of, and removes the card's worktree, and its branch here and on GitHub |

It also keeps the default branch up to date in your own checkout, which is the repo's main folder, whoever merged what.

- **You merge the pull requests,** unless the repo's `hive.yaml` says [`automerge: true`](merging-without-you.md#merging-without-you). The watch then has GitHub merge each one once its required checks pass, where the default branch requires a check, or merges it itself once every check on it has passed, where the default branch requires none.
- **It closes an issue as done, and changes nothing else in it.** In Linear, that is the first of the team's completed statuses. It needs the same as reading the issue does: `gh` signed in, or a key for Linear, and either has to be allowed to change issues. A watch that was started from Herdr or [at login](#a-watch-that-starts-at-login) has nothing that you set in a terminal, so keep Linear's key in the keychain for that, as shown further up.
- **When it can't close an issue, it says so once, and why,** and clears the card away all the same. The issue is then yours to close, and what it blocks is yours to start. Its parent and all above that are left alone, so each is yours to close too once all its sub-issues are closed.
- **It closes a parent once its last open sub-issue has merged,** in Linear and on GitHub, and says so. A canceled sub-issue counts as closed. It then [starts what the parent blocked](#what-a-merge-starts). When the parent was itself the last open sub-issue of its own parent, the watch closes that one as well, and so on upwards, to any depth. It stops at the first one that has another open sub-issue. It also stops at one that it can't read or close, and says so once, and why. You then close that one and start what it blocks, and close what is above it once all the sub-issues there are closed. Only a merge that the watch sees closes a parent: when you close or cancel the last sub-issue by hand, the parent is yours to close.
- **It starts each Linear issue in Todo that has the label of the repo's space, and the repo's own where the space has several, and that nothing blocks,** in the team that the repo's `hive.yaml` names, as [What Todo starts](#what-todo-starts) says.
- **It archives that team's issues that have been closed for more than a day,** about once an hour, as [What the watch archives](#what-the-watch-archives) says.
- **It leaves an issue alone** that is closed already, or whose pull request was closed without merging. A parent with another open sub-issue stays open, and so does all above it.
- **It keeps a merged worktree that has work of yours in it,** which is anything not committed, or a commit that isn't in the pull request. Files that git ignores go with the worktree.
- **It leaves your checkout as it is, and says why,** when it is on another branch, has commits that aren't on GitHub, or has a file in the way of what came in. Edits that aren't in the way stay as they are.
- **It starts itself again after a change to hive's own code.** That is only so for a watch on hive's own repo, run from the repo's main folder, once that folder has the commit. It says so, and goes on at once in the same terminal with the new code. The steps that it was running go on meanwhile, each to its end with the code that it began with, and the new watch sees those cards through from there. Only a card that it is [breaking down](breaking-a-card-down.md#breaking-a-card-down) at that moment is finished first. When the new code can't start, such as when it needs a package that isn't installed, the watch ends with the reason, and is yours to start again.
- **You can stop it at any time,** with Ctrl-C, also [the watches of a whole space](#watching-a-whole-space) at once. Each step that a watch started stops too, also one from before the watch started itself again, and the watch ends once they have. The next `hive watch` runs those steps again and sees their cards through. That holds for a card that it sent back, and for one that [a merge started](#what-a-merge-starts), whatever step it was at. A card that your own `hive run`, `hive answer` or `hive resume` is running goes on when you stop the watch. In the fraction of a second in which the watch is only just coming up, also as it starts itself again, Ctrl-C ends it at once, and steps that were running from before go on. Start the watch and stop it again to stop those. A card that you started with `hive run` and stopped before a step was done waits for your `hive resume`.
- **You can stop one card and keep the watch,** with `hive stop` in the card's worktree, also while the card only waits on its pull request. The watch then lists the card under what needs you, as stopped by you, with the link of its pull request, and never sends it back to a step, merges it or has GitHub merge it, also after you start the watch again. `hive resume` or `hive answer` there goes on with the card, and the watch sees to it again after that. For a card that only waits on its pull request, use `hive resume`: it has no step left to take an answer, so hive refuses `hive answer`, and the card stays stopped. If you merge its pull request meanwhile, the watch still clears the card away. You can also stop a card from your phone, [by moving its Linear issue to Canceled](#stopping-a-card-from-linear), and go on with that one by moving the issue to Todo.
- **A repo has one watch at a time.** A second `hive watch` says that one is running already, and stops. That is so too while [the watch of its space](#watching-a-whole-space) runs.
- **What goes wrong with one card doesn't stop it for the others.** It lists that card for you, with what went wrong.
- **It leaves a card alone whose worktree is on no branch,** as while a rebase or a bisect there is stopped partway. It lists the card with what it asks, if anything, and says which branch the worktree needs to go back to. Until then it doesn't look at the card's pull request, send the card back or clear it away.
- **It lists a card whose start was cut off,** such as by Ctrl-C while git made the worktree, with the commands that clear it away. It doesn't run them itself. Until you do, starting the card again gives you the same commands. When they would lose work, it says so.
- **It says which subagents a running step has open,** when the step [may start them](step-keys.md#letting-a-step-start-subagents), in the order they started: `review is running 3 subagents: Read for defects, Read for security, Read for tests, since 14:02`, or `review is running 1 subagent: Read for defects, since 14:02`. Once some have ended, it says how many of them are still open, and which, as in `review is running 1 of 3 subagents: Read for security, since 14:02`. The time is the same one that the line has with none open. Each is named by the first line of its description, cut to 40 characters. While the line says that the tests run, or that the step waits for services or for a Claude usage limit, it ends with only how many are open, as in `review is running the tests, since 14:05: 143 of 185 · 2 subagents`. With none open, it says `review is running, since 14:02`.
- **It keeps going for as long as a pull request is open.** Only when five tries in a row haven't put the problem right does it stop and wait for you.
- **It updates a branch that is behind for one of two reasons:** a failed check, or GitHub holding back a pull request whose checks passed only for being behind, while [auto-merge](merging-without-you.md#merging-without-you) is on. A repo whose rules don't ask for a branch to be up to date before it merges sees no such update, and no extra checks. While it waits for the new checks, it says that it updated the branch, and why: for which check, or that GitHub merges nothing into the base that is behind it. For a pull request held back for being behind, it updates each new commit once, also one that came of its own update, since the base may have moved on again meanwhile. When that update fails, or has brought no new commit after 3 minutes, the card isn't sent back, since nothing is wrong with its change: the watch lists it for you, with why, and doesn't try again for that commit.
- **For a failed check, it updates a branch,** since the fix may have merged already. When a check fails on the updated branch too, the card goes back to the last step that could push, pr in the default factory, also if the base has moved on again. It does so too when the update fails, or has brought no new commit after 3 minutes, and the watch says why. When that step finds that the card's change doesn't explain the failure, [its hand-off ends with a card](the-default-factory.md#the-default-factory) for each test that failed, or with the link to [the issue that hive put it in](routines.md#where-the-pr-steps-cards-go). When every card is in an issue, the card waits for those issues, and the watch leaves its pull request alone and lists it as `waits for` them. Once they are all closed as done, it updates the branch again, also when it had done so for that commit or had sent the card back for it, and goes on from there as above. When one is closed with nothing merged, the card asks you. Where a card isn't in an issue, it asks you at once.
- **It leaves plain comments on a pull request to you,** and replies in a review's threads, and the branch of one that is behind and waits for you to merge it anyway, which it lists with why. Update that one with GitHub's Update branch button when you are about to merge it.

## Watching a whole space

In the folder of a [space](spaces.md#spaces) with several repos, such as `~/.hive/spaces/acme`, `hive watch` watches every repo of the space, each as `hive watch` in that repo's main folder would. In the folder of a space with one repo, it is the watch of that repo.

- **Each line says which repo it is of.** It starts with the name of the repo's link in the space's `repos/` and a colon, as in `web: LAB-12 has started, since it is in Todo and nothing blocks it.` A repo that is linked twice, beside another repo, gets one watch, by the first of its links in order. A space whose only links are two or more to the same repo is [refused](spaces.md#spaces), so remove all but one.
- **A link that leads nowhere, or to a folder in no git checkout, is left out,** and the other repos are watched. But when a link can't be followed, as when it leads to itself or through a folder that you can't open, `hive watch` starts none, exits with 1 and says which link, and why.
- **A repo that can't be opened is not left out.** When you can't open its main folder, or git fails there, as when it refuses a repo that another user owns, or the link leads to a worktree in which [hive runs no git](what-an-agent-can-do.md#what-an-agent-can-do), such as one whose `.git` is gone, `hive watch` starts none, exits with 1 and names each such repo, and why. That is so whatever the name of its link, as `.dotfiles`. A stray file in `repos/`, such as `.DS_Store`, counts for nothing.
- **It starts for all of the repos, or for none.** When a watch runs already for any of them, it starts none, exits with 1 and names each of those, with the process to stop:

  ```
  A hive watch runs already for these repos of the space acme, so stop them first:
    web (pid 123)
  ```

  When hive can't tell whether a watch runs for one of them, it starts none either, exits with 1 and says for which, and why.

- **One Ctrl-C stops them all,** with each step that they started, and the command ends once they have, with exit 130. A second Ctrl-C ends them at once, and doesn't wait for the steps. Closing the terminal ends the watches too.
- **One that ends with an error doesn't end the others.** The command says `web: its watch has ended:` and then why. It exits with 1 once the others have been stopped. To watch that repo again meanwhile, run `hive watch` in its main folder.
- **One can be stopped alone,** as with Stop in the Watch row of the **Services** tab in [Herdr](your-cards-in-herdr.md#your-cards-in-herdr), in a Herdr space whose folder is that repo's. The command says `web: its watch has stopped.` and goes on with the others. It ends once none is left.
- **The watch of hive's own repo starts itself again there as it does alone,** after a change to hive's code. The others go on with the code that they began with.
- **A repo that is added to the space later isn't watched** until you start the command again.

## Reviewing a pull request on GitHub

Once a card has been through all its steps and waits on its pull request, a review that you submit on GitHub with **Request changes** sends it back, within a pass of the watch. You don't go to the card's worktree for it.

- **Only your own review counts,** which is one by the account that `gh` is signed in as. A review by anyone else sends nothing back, and the watch says so once for each, since its text would be told to an agent as yours. Only the owner of hive's Linear key can start a card by a move to Todo, in the same way.
- **The card goes back to the last step that could push,** as for a conflict or a failed check, which in [the default factory](the-default-factory.md#the-default-factory) is pr. The step is given the review's text, and each of its comments on a line with the file and the line it is on, as what you asked for. In the default factory, pr makes the changes and has the review step check them before it pushes, as for a failed check. The watch lists the card as `pr is running, since 10:42, as its pull request has your review asking for changes`, and Herdr's Dashboard shows it the same way.
- **Each review sends the card back once,** also after you start the watch again, since the card's run keeps which review it was. A new review that asks for changes sends it back again. Your newest review counts, so one that asks for changes is undone by one that approves after it, or by dismissing it.
- **It turns auto-merge off first,** where it is on, so that GitHub merges nothing that the step pushes before you have seen it. While your newest review asks for changes, also after the step has pushed what it changed, the watch neither turns auto-merge on again nor merges the pull request itself, and lists it as `ready to merge, <link>, but your review asks for changes on it`. Approve the pull request, or dismiss your review, and the watch goes on as [Merging without you](merging-without-you.md#merging-without-you) says.
- **It leaves your review alone** on a card that you stopped with `hive stop` or from Linear, a card that isn't at its end, such as one whose last step failed, a pull request that is closed or merged, and a card that [waits for the issues of its failed cases](routines.md#where-the-pr-steps-cards-go). A review that approves, or only comments, sends nothing back, and nor do plain comments and replies in a review's threads. The watch doesn't answer or resolve a review's threads.
- **When GitHub can't say which account `gh` is signed in as, or can't give a review's comments,** the watch says why once, sends nothing back and merges nothing, and tries again on its next pass.

## A watch that starts at login

On a Mac, one command has launchd start a watch at each login for each repo that you name, by any folder in it:

```sh
hive install watch ~/projects/api ~/projects/web
```

It takes the folder of a [space](spaces.md#spaces) too, which stands for every repo of that space. Folders of repos and of spaces can be mixed, and a repo that is named twice that way gets one watch:

```sh
hive install watch ~/.hive/spaces/acme ~/projects/web
```

A repo that is added to the space later gets no watch by this, so run it again then. For a space with no repo, it installs nothing, also for the other folders that you name, and says so.

Each watch runs in its repo's main folder. None starts until the next login, so start one now as above if you want it before that. Another command has them start no more, for the repos that you name, by their own folders or by the folder of their space, or for all when you name none:

```sh
hive uninstall watch ~/projects/api
hive uninstall watch ~/.hive/spaces/acme
hive uninstall watch
```

A repo of the space that has no watch is passed over. For a space with no repo, or with no watch for any of its repos, it removes nothing, also for the other folders that you name, and says so.

A watch that runs goes on after either command.

- **It starts only at login.** Once it has ended, also by a crash, it stays off until the next login or until you start it.
- **Stop it from [Herdr](your-cards-in-herdr.md#your-cards-in-herdr),** with Stop in the Watch row of the **Services** tab. Its steps stop too, as with Ctrl-C.
- **It reads Linear's key from the keychain,** unless your login shell sets `LINEAR_API_KEY`, so save the key there first, as shown further up. hive puts no key in the file that launchd reads.
- **`node`, `claude`, `gh` and `git` have to be on the `PATH` of a login shell,** which on a Mac is set in `~/.zprofile`, not in `~/.zshrc`. The install checks only `node`, and says so when it isn't there.
- **The repo and the checkout of hive have to stay where they are.** Once you have moved the repo, uninstall its watch by the old folder and install it by the new one. Once you have moved hive, install the watches again.

What a watch prints goes to a file of its own in `~/.hive`, such as `~/.hive/watch.api-1a2b3c4d.log`, which only you can read. The install says which file is whose.

## What a merge starts

Once a card's pull request has merged and its issue is closed, in Linear or on GitHub, the watch starts each issue that this one blocked and that nothing blocks any more, as `hive run` would: with a worktree, a branch, the factory of the merged card, and in Linear a move to In Progress. It makes no difference when GitHub had closed the issue already, such as by `Closes #12` in the pull request. So a chain of issues, or the sub-issues of one parent, goes on from merge to merge in the order that their blocking relations give. There is nothing to turn on. In Linear, that is for an issue in Todo or one that is started, such as In Progress, with no card, that the owner of hive's Linear key moved there or made there. Triage and the backlog park an issue: the watch doesn't start it, and says so, as in `hive didn't start LAB-13 after LAB-12 merged, since it is in Backlog: nothing blocks it any more, and a move to Todo starts it: …`. A move to Todo then [starts it](#what-todo-starts), and `hive run` starts it directly. A GitHub issue has only open and closed, so there that is for any open one that the account `gh` is signed in as wrote, and that no one else was the last to edit.

When that merge leaves the parent of the card's issue with no open sub-issue, the watch [closes the parent](#watching-the-cards) and starts what the parent blocked in the same way. It does so too when the parent was closed already by then, and for each one further up that it closes. All of them are closed before anything starts, and an issue that several of them blocked starts once. So a chain goes on past an issue that was broken down.

The watch says which issues it started, and why it left any other alone. It leaves one alone that:

- **is closed,** or has sub-issues of its own.
- **is still blocked,** or is part of an issue that is. It starts when the last blocker's card merges. A canceled blocker still blocks while its card is in the repo, such as one that you [stopped from Linear](#stopping-a-card-from-linear), unless that card has merged or you stopped it with `hive stop` or in Herdr.
- **is for another repo of the [space](spaces.md#spaces),** by its `Repo` label in Linear. That repo's own watch starts it once it is in Todo, by the rules of [What Todo starts](#what-todo-starts), such as that the repo's `hive.yaml` names the team in `issues`. That watch doesn't start one that isn't in Todo, such as one in In Progress, so move that to Todo, or start it with `hive run` in its own repo. The line is as in `hive didn't start LAB-13 after LAB-12 merged, since it is for the repo web, whose watch starts it from Todo: …`.
- **has no `Repo` label** in Linear, where the space has several repos, as in `…, since it has no Repo label, and the space acme has several repos: give it Repo/api to start it here: …`. A merge tries once. So once you have given it the label, it starts only from Todo, by the rules of [What Todo starts](#what-todo-starts), or with `hive run` in the repo that it is for. Where the space has one repo, it needs none.
- **has a `Repo` label that names no repo of the space,** also where the space has one repo, as in `…, since it has the label Repo/app, and the space acme has no repo of that name: …`. hive reads no labels of GitHub issues, so none of these three holds for one.
- **is in triage or the backlog** in Linear, though nothing blocks it any more. It stays parked there until you move it to Todo, or start it yourself.
- **is in another Linear team or GitHub repo** than the merged card's issue, since that may be about other code, or be someone else's. That is so for what any parent above it blocked too, whichever team or repo that parent is in. The line has its link, for you to start it.
- **has a card already,** also when its title has changed since. When that card goes just as the watch looks at the issue, the watch doesn't start it either, and says that you can with `hive run`.
- **was put in its status by someone else,** in Linear. An issue in Todo or In Progress starts only when the owner of hive's Linear key made the newest move of it there, or made it there and it was never moved, as [What Todo starts](#what-todo-starts) says. The watch says so once, with how to start it.
- **was written by someone else, or last edited by someone else,** on GitHub. An issue starts only when the account that `gh` is signed in as wrote it, and no one has edited its text or that account did so last. One that someone else wrote doesn't start, also when you edited it last. Nor does one where GitHub names no one, such as when that account is gone. The watch says so once, as in `hive didn't start #13, since someone other than the account that gh is signed in as wrote it. Once you trust its text, start it with: hive run https://github.com/acme/api/issues/13`. The sub-issues that hive makes when it [breaks a card down](breaking-a-card-down.md#breaking-a-card-down) are made with that account, so they start.

**On GitHub, the watch checks neither the text of the issue's parent nor a change of the issue's title.** Both reach the agent, so you have to trust them. Someone else may have written the parent, or changed it since, and whoever can edit the issue can change its title. `hive run` checks none of this, and whoever opened an issue can change its text later, so read one that isn't yours right before you start it.

Some of it is still yours:

- **Only a merge that the watch sees starts anything.** A blocker that you close by hand, or cancel, starts nothing, unless what it blocked is in [Todo](#what-todo-starts).
- **It tries once.** When it can't read what an issue blocked, or who put one of them in its status, or on GitHub who wrote it and who edited it last, or can't start one of them, such as when the repo is in no [space](spaces.md#spaces) any more, it says why, and you start that with `hive run`.
- **A card that it started may need you,** as any other does, such as when a step asks you something or fails. If the watch is stopped while it runs the card, the next watch goes on with it.
- **A card that it started may be [broken down](breaking-a-card-down.md#breaking-a-card-down).** The watch then makes the sub-issues, starts those that nothing blocks, removes the card's worktree and branch, and prints the sub-issues with their links. Merges start the others. If the watch is stopped before all that is done, the next watch does the rest, and starts none twice.

## What Todo starts

With a team's key in `hive.yaml` on origin's default branch, as in `issues: LAB` for [a routine's card](routines.md#where-a-routines-card-goes), the watch reads that team's issues in Todo once a pass, which is about once a minute. Todo is any status of Linear's type unstarted, whatever the team calls it. So you can start a card from anywhere Linear runs, such as its app on your phone, by moving its issue to Todo. The watch goes by the status, not by the move, so an issue that you moved while no watch ran starts when one runs again.

It starts only an issue with the label of the repo's [space](spaces.md#spaces): `Space/<name>`, after the name of the space's folder in `~/.hive/spaces`, as in `Space/hive`, a label `hive` in a group `Space`. So spaces that share a team, as `hive` and `hive-demo` share LAB, each start only their own cards. The watch makes the label when neither the team nor the whole workspace has it, before it reads the issues in Todo, and the group `Space` too when that is missing, in the team. It puts the label in a group `Space` that is there already, the team's or the workspace's, and then the label is the group's team's, or the workspace's. It says so once, as in `hive made the label Space/acme in the team LAB, and its group Space, since an issue in Todo needs it to start.` When Linear refuses to make either, or the label can't be looked for, the watch starts no issue from Todo and doesn't read them. It says why once, and again only when the reason changes, as in `hive starts none of the issues in Todo of the team LAB, since it couldn't make the label Space/acme there: …`, and goes on with all else that it does. The first pass after the label is there starts the issues that have it. The watch puts the label on no issue that it finds in Todo: that is yours to do. hive puts it only on the issues that it makes itself, from a breakdown, a routine or a flaky test. An issue with the label of another space is left alone, and the watch says nothing of it, since that space's watch starts it. An issue with no `Space` label isn't started, and the watch says why once, and again only when that changes, as in `hive didn't start LAB-5 from Todo, since it has no Space label: give it Space/acme to start it: …`. That is after the rules below, so a blocked issue gets no such line. [`hive watching`](#watching-the-cards) names the label. `hive run` needs neither this label nor the next one to start an issue, but it refuses one whose `Repo` label names another repo, or none of the space, as [Spaces](spaces.md#spaces) says.

Where the space has several repos, an issue also needs the label of the one that it is for: `Repo/<name>`, after [the repo's link in the space](spaces.md#spaces), as in `Repo/api`. So repos of one space that share a team each start only their own cards. Each repo's watch makes its own label, with the group `Repo` where that is missing, in the same way as the space's, and says so in the same words. When it can't, it starts no issue from Todo either. In a space with one repo it makes none, and an issue needs none. Of the issues with the space's label, the watch leaves alone one that:

- **has the label of another repo of the space.** It says nothing of it, since that repo's watch starts it.
- **has no `Repo` label, where the space has several repos.** Each repo's watch says so once, as in `hive didn't start LAB-5 from Todo, since it has no Repo label, and the space acme has several repos: give it Repo/api to start it here: …`.
- **has a `Repo` label that names no repo of the space,** also where the space has one repo. The watch says so once, as in `hive didn't start LAB-5 from Todo, since it has the label Repo/app, and the space acme has no repo of that name: …`.

It starts each one as `hive run` would, in the factory that the repo's [space](spaces.md#spaces) names, and moves it to In Progress. It reads the space on each pass, so a change there counts for the next start, with no restart of the watch. It says so, as in `LAB-5 has started, since it is in Todo and nothing blocks it. It runs in …, on the branch …, through the space acme's factory small.` It leaves one alone, and says nothing of it, that:

- **is blocked by an open issue,** or is part of an issue that is. It starts on the first pass after its last blocker is closed, whoever closed it. A blocker that is canceled counts as closed, except while [its card is stopped from Linear](#stopping-a-card-from-linear), or is about to be. A card that you stopped with `hive stop` or in Herdr doesn't keep it back.
- **has sub-issues of its own.**
- **has a card already,** or is part of an issue that has one. That one is being broken down, and its breakdown starts its sub-issues. A card that was [stopped from Linear](#stopping-a-card-from-linear) isn't started anew either, but goes on from where it stopped.
- **is being started by something else at that moment,** such as by the routine that made it.

**Only the owner of hive's Linear key starts an issue from Todo,** which is you. Before it starts one, the watch asks Linear who made the newest move of it, and when it was never moved, who made it. So an issue that you moved to Todo starts, and so does one made there with your account, such as a sub-issue from [a breakdown](breaking-a-card-down.md#breaking-a-card-down) or [a routine's card](routines.md#where-a-routines-card-goes). One that someone else, or an integration, moved there or made there doesn't, and the watch says so once, as in `hive didn't start LAB-5, since someone other than the owner of hive's Linear key moved it to Todo or made it there. Only that owner starts it: move it to Todo with that account, or start it with hive run: …`. It reads that issue again only once it has changed, so move it out of Todo and back yourself to start it, or start it with `hive run`. When Linear names no one for the move, or who made it can't be read, the watch doesn't start it either, says why once, and asks again on each pass. The same holds for what [a merge starts](#what-a-merge-starts), and an issue in In Progress that a merge frees starts only when you moved it there or made it there. A merge tries once, though: when it can't tell that it was you, it says why, and you start the issue with `hive run`, or move it to Todo yourself. Who changed its text after your move doesn't count, so read an issue before you move it.

None starts twice. A new issue gets no time of grace, so when another issue has to come first, mark it as blocked by that one before you move it to Todo. When the team's issues can't be read, or one can't be started once it is read in full, the watch says why once, and again only when the reason changes.

When hive can't tell the factory, since the repo is in no space or in more than one, or the space's `hive.yaml` can't be used, the watch starts no issue from Todo. It says why and what to do, once and again only when the reason changes, and goes on with all else that it does. Once that is put right, the next pass starts them.

This is for Linear only. With `issues: github`, or no `issues` at all, the watch reads no issues in Todo, since a GitHub issue has only open and closed.

## What the watch archives

Linear's free plan takes no new issue once a workspace has more than 250 that aren't archived. So with a team's key in `hive.yaml` on origin's default branch, as in `issues: LAB`, the watch archives that team's issues that were completed or canceled more than a day ago, whoever made or closed them. It does so on its first pass and then about once an hour, up to 250 each time, and the Services tab notes how many.

**Archiving deletes nothing.** You find an archived issue in Linear among the team's archived issues, or by a search, and can restore it there. One that you restore and leave closed is archived again within about an hour, so reopen it to keep it. hive still reads archived issues, such as a closed blocker or sub-issue.

It leaves these alone:

- **An open issue, and any of another team.** So is one in a status of Linear's type duplicate.
- **A closed issue with an open sub-issue,** until the last of those is closed, since hive gives the parent's text to each sub-issue's card.
- **A closed issue whose card still has its worktree in the repo,** such as one that you [stopped from Linear](#stopping-a-card-from-linear), so that a move to Todo can still have it go on. It is archived within about an hour once the worktree is gone. A card in another repo doesn't count.

When Linear can't be reached or refuses, the watch says why once, goes on with all else that it does, and tries again an hour later. It says so again only when the reason changes, or after a try that went well. An issue that Linear refuses doesn't keep the others from being archived, but after three refused in a row the watch leaves the rest to the next try.

This is for Linear only. With `issues: github`, or no `issues` at all, the watch archives nothing.

## A card's question on its Linear issue

When a card from a Linear issue stops to ask you something, at a gate in its factory, or before a step sends it back to the same earlier step a 4th time since your last word on it or the watch's last send-back, hive posts the question in full as a comment on the issue, and moves the issue to Needs Human. So the board, such as in Linear's app on your phone, shows which cards wait for you, and what they ask. Whoever runs the card does this, `hive run`, `hive answer`, `hive resume` or the watch, and the card waits for you in Herdr and its worktree as before.

- **Make the status yourself.** In the team's settings, under Issue statuses, add one called Needs Human among those that are Started. Its case doesn't matter. hive never moves a card's issue there when it starts, also when it comes first among them.
- **The comment says it is hive's.** hive posts it with your own key, so Linear shows it as written by you. Its last line is `Asked by hive for LAB-12, at its plan step. Reply in this thread to answer. Only a reply by the owner of hive's Linear key counts.` For a gate in the factory, or a 4th send-back, it has what you are asked there too, after the step's hand-off.
- **A question longer than 20,000 characters is cut** at its last line break before that, with a line that says it is whole in Herdr's Dashboard, or with `hive resume` in the card's worktree, whose path it gives.
- **It is posted once for each question.** A card that stops at the same question again, as after `hive resume`, posts nothing new.
- **While `hive watch` runs, a reply in the comment's thread is your answer,** as `hive answer` would take it, so you can answer from your phone. The watch reads the thread of each card that waits at a question once a pass, about each minute, so the step runs again within about a minute of your reply. Only the first reply counts, and only one written by the owner of hive's Linear key, which is you: a reply becomes an instruction to the card's agent, so a reply by anyone else, or a comment on the issue outside the thread, is never an answer. A reply left while no watch runs is taken by the first pass of the next one, since the watch goes by what the thread holds. A card that you have stopped is left alone until you go on with it. When the thread can't be read, the watch says why once, and tries again on the next pass.
- **Once you answer, in the thread, in Herdr or with `hive answer`,** hive resolves the comment's thread and moves the issue back to In Progress, and the step runs. The Services tab notes `Answered in Linear` for an answer in the thread. A card that asks again gets a new comment, and goes to Needs Human again.
- **With no Needs Human in the team,** the comment is posted all the same, and the issue stays where it is. hive says once for each card how to make the status.
- **When hive can't post the comment, move the issue, or resolve the thread,** such as with a key that may not write, it says so in one line, with the issue's link, and the card goes on as it would without. A comment that couldn't be posted is tried again the next time the card stops there.

This is for Linear only. A card from a GitHub issue, or from text, asks only in Herdr and its worktree. Without a watch, a reply in the thread waits for the next one: answer in Herdr or with `hive answer` to go on at once.

## Stopping a card from Linear

While `hive watch` runs, move a card's Linear issue to Canceled to stop the card, such as in Linear's app on your phone. Any status of the type Canceled counts, whatever its name. A move to Duplicate, to the backlog or to triage stops nothing.

- **It does what `hive stop` does, within about a minute.** It interrupts what runs the card, also when your own `hive run` started it, and no watch runs the card again until you go on with it. It turns [auto-merge](merging-without-you.md#merging-without-you) off on the open pull request. The worktree, the branch and the pull request stay.
- **It stops a card wherever it has got to,** also one that asks you something or whose step failed, which `hive stop` refuses. A card whose pull request has merged is cleared away as ever.
- **A move made while no watch runs counts too.** The first pass of the next watch stops the card.
- **The watch lists the card as stopped from Linear,** and the Services tab notes `Stopped from Linear` once. When what runs the card hasn't ended after 20 seconds, the note says so, and how to stop it. The card takes no further step all the same.
- **Move the issue to Todo to go on with it,** also from your phone. Any status of the type unstarted counts, in any team, whatever `issues` in `hive.yaml` says. Within about a minute, or on the first pass of the next watch when none runs, the card goes on from the step it was at, as with `hive resume`, and the issue moves to In Progress. The Services tab notes `Goes on, since its issue was moved to Todo`. From then on the watch sees the card through, also one that your own `hive run` started. A card that had no step to run goes on as it stood: the watch sees to its pull request again, or it waits at its question again, where a reply in the thread counts. When the issue can't be moved to In Progress, the watch says so in one line, and the card goes on all the same.
- **Only a move to Todo by the owner of hive's Linear key counts,** which is you. The watch goes by the newest move in the issue's history. After one by anyone else, or one that Linear names no one for, the card stays stopped, and the watch says so once. When it can't read who made the move, it says why once, and tries again on the next pass.
- **You can also go on with it** with `hive resume` or `hive answer` in its worktree, or in Herdr. The issue then stays where it is, unless you answer a question that hive had posted on it, which [moves it to In Progress](#a-cards-question-on-its-linear-issue). The same cancellation doesn't stop the card again. Once the issue has left Canceled, another move there does.
- **The watch doesn't [archive](#what-the-watch-archives) the issue** while the card has its worktree.
- **The watch starts nothing that the issue blocks,** though the issue is canceled, as long as the card is in the repo and hasn't merged. To give the card up and have the rest go on, remove its worktree and branch. What it blocked in [Todo](#what-todo-starts) then starts on the next pass, and you start any other with `hive run`, which doesn't wait for a canceled issue.
- **A card that you have stopped already stays as it is,** as stopped by you, also when its issue is moved to Todo later, and what its issue blocks doesn't wait for it once the issue is canceled.
- **A card whose worktree is on no branch is stopped too,** but the watch doesn't look at its pull request, so auto-merge there is turned off only once the worktree is back on its branch. A move to Todo has it go on only then too.
- **A card whose run [something other than hive changed](what-an-agent-can-do.md#what-an-agent-can-do) is stopped while it runs,** as long as its run still names the issue. When Linear can't be asked, the watch says so in that card's line. When the run is gone or can't be read, use `hive stop` or Herdr. A card in whose worktree [hive runs no git](what-an-agent-can-do.md#what-an-agent-can-do) isn't stopped from Linear until you have put that right.
- **When the statuses can't be read,** the watch says why once, sees to the cards as it would without, and tries again on the next pass. It reads those of all cards that haven't merged with one query each pass. An issue that Linear doesn't list, such as one that has moved to another team since, stops nothing, and has no card go on.

This is for Linear only. Stop a card from a GitHub issue, or from text, with `hive stop` or in Herdr.
