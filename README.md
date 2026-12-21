# hive

A software factory, built from scratch and kept as simple as it can be.

It has two parts:

- **The spec** says what the steps are, in plain [Open Factory Spec](https://github.com/warpdotdev/open-factory-spec).
  Each one is a folder in `factories/`.
- **The engine** reads a spec, runs cards through it, and watches their pull requests.
  It knows nothing about any one spec, so it can run others later.

It also does [routines](#routines), which end in a report and not in a pull request. Each one is a folder in `routines/`.

It needs `npm install --ignore-scripts` once, and then it runs as `node src/cli.ts`, written `hive` here.

Check a factory and print its steps:

```sh
hive show factories/default
```

Or print its steps, the ways a card comes in and the edges between them as a Mermaid flowchart, drawn from the spec alone:

```sh
hive show factories/default --mermaid
```

It prints a `flowchart LR`, one edge to a line, from `start((start))` to `done((end))`, with each edge's `when` as its label. Paste it into a ```` ```mermaid ```` block in a README, a pull request or an issue, wherever Markdown draws Mermaid, and the factory's flow is drawn there, with no drawing to keep by hand.

Put your repo in [a space](#spaces), which names the factory that its cards go through. Then run a card, from any checkout of the repo, or from [its space's folder](#spaces):

```sh
hive run "Add a --json flag"
```

To try another factory out, give its folder before the card, as in `hive run <folder> "Add a --json flag"`. The card then goes through that one, whichever the space names. The repo has to be in a space all the same.

The card gets a worktree and a branch of its own, named after its first line.
This one gets the folder `<repo>-worktrees/add-a-json-flag`, beside the repo, and the branch `card/add-a-json-flag`.
It starts from the latest commit on origin's default branch, and leaves your own checkout as it is.

A card can also be the issue that holds it, given by its link or its name:

```sh
hive run https://github.com/acme/api/issues/12
hive run https://linear.app/acme/issue/LAB-123/export-orders
hive run "#12"
hive run LAB-123
```

`#12` is the issue of that number in the GitHub repo you run hive from, so one in another repo needs its link. In a fork with a remote called `upstream`, it is the issue in that repo. Keep the quotes, since some shells drop whatever comes after a bare `#`.
`LAB-123` is an issue in the Linear workspace that your key is for.

The card is then the issue's title, link and description, without its comments. hive reads it when the run starts, and goes back to it only to move it as the card starts, to break the card down, or to close it once the card has merged, as below.
hive also reads the issue's labels in Linear, only then, since a factory can have [a card with a label start at another step](#starting-at-another-step-by-a-label). A change of label after that moves nothing.
An issue that is part of another has its parent's title, link and description in its card too, so that the agents know what it is for.
The folder and the branch start with the issue's own name, such as `card/12-export-orders` or `card/lab-123-export-orders`.

- **GitHub Issues** needs `gh`, signed in. To break cards down, close their issues and [make one of a routine's card, or add that to one as a comment](#where-a-routines-card-goes), its account has to be allowed to manage the repo's issues, which takes the role Triage or a higher one.
- **Linear** needs a personal API key, one that may write, so that hive can move issues, break cards down, close their issues, [archive closed ones](#what-the-watch-archives), [post a card's question on its issue](#a-cards-question-on-its-linear-issue) and [make one of a routine's card, or add that to one as a comment](#where-a-routines-card-goes). Keep it in the macOS keychain, in an item called `hive-linear`. This asks for the key, and puts it there in place of any before it:

  ```sh
  security add-generic-password -U -s hive-linear -a "$USER" -w
  ```

  Or paste it in the Linear section of [Herdr's settings](#your-cards-in-herdr), and press Enter or **Save**. hive then checks the key with Linear first, and keeps it in the same item only when Linear takes it. Herdr can hand a key to hive only through a file, so for that moment it is in one in `~/.hive/keys`, a folder that only you can open. hive deletes the folder as soon as it has read the key, before it asks Linear. One that a crash left there goes when you next open the settings. The key is in no command's arguments, where a list of processes would show it.

  Or set it in the environment variable `LINEAR_API_KEY`, which goes before the keychain. Other than when you save it in the settings, hive doesn't save the key, and it never prints it or passes it on to an agent's session. Claude Code loads your shell's profile for the commands it runs, though, so a key set in a file such as `~/.zshrc` can still reach an agent. To avoid that, use the keychain, or set it only in the terminals you run hive in. An agent may not read the keychain itself, but a repo's tests run as you, so they could.

  Each new [chat in Herdr](#your-cards-in-herdr) also has the keychain's key in `LINEAR_API_KEY`, unless your shell's profile sets one. A chat that was already open doesn't have it until you start a new one. Claude Code in a chat, and the commands it runs, can read the key.

**hive's agents are billed to your Claude subscription, or to an Anthropic API key.** With nothing set up, hive is in Subscription mode, where they use your Claude Code sign-in, or another account that you choose, as told below. For API mode, create a key in the [Claude Console](https://platform.claude.com/settings/keys), and keep it in the macOS keychain, in an item called `hive-anthropic`. This asks for the key, and puts it there in place of any before it:

```sh
security add-generic-password -U -s hive-anthropic -a "$USER" -w
```

Or, under **API keys** in the Claude section of [Herdr's settings](#your-cards-in-herdr), type `default` as the name, paste the key in the box beside it, and press Enter or **Save**. hive then keeps it in the same item, and gets it there as it does Linear's key, which is told above. It doesn't check the key with Anthropic, only that it has no spaces or other characters that no key has.

Then choose the mode with a click, under **Billing** in [Herdr's settings](#your-cards-in-herdr). Or do it in the file that keeps it, `~/.hive/billing`, which holds `api` or `subscription`:

```sh
mkdir -p ~/.hive && echo api > ~/.hive/billing
```

To go back, put `subscription` there in the same way, or remove the file.

- **It holds for every card and routine on this computer,** from the next step that starts, with no restart of the watch. A step that is running finishes on what it started with. Chats in Herdr stay on your Claude Code sign-in.
- **In API mode, the agent can read the key, and so can the commands it runs,** since it gets the key as `ANTHROPIC_API_KEY`. The repo's tests [don't get it](#the-tests). Other than when you save it in the settings, hive itself doesn't save the key, and it never prints it or logs it: where the agent's answer has it, hive puts `<the key>`.
- **Only the file decides.** An `ANTHROPIC_API_KEY` in the environment that hive runs in is never used, and no agent gets it.
- **hive never falls back to the subscription.** When the keychain has no key, or the file holds anything else, the step stops before its agent starts and says how to put that right. `hive resume` then goes on.

**In API mode, hive's agents can be billed to another Anthropic API key.** The key in `hive-anthropic` is the default one. Keep each other key in an item of its own, called `hive-anthropic/` and a name that is up to you, of up to 64 letters, digits, `.`, `_` or `-`. This asks for a key called `work`, and puts it there in place of any before it:

```sh
security add-generic-password -U -s hive-anthropic/work -a "$USER" -w
```

Or add it under **API keys** in the Claude section of [Herdr's settings](#your-cards-in-herdr), with `work` as the name, where you can remove it too.

Then pick it there, or put the key's name in the file that keeps the choice, `~/.hive/api-key`:

```sh
echo work > ~/.hive/api-key
```

To go back to the default key, put `default` there, or remove `~/.hive/api-key`, or leave it empty. With no such file, which is how hive starts, the key in `hive-anthropic` pays, with nothing to do.

- **It holds for every card and routine on this computer,** from the next agent that starts. An agent that is running finishes on the key it started with. In Subscription mode the file isn't read.
- **The file holds a name, never a key.** hive shows only the name, such as in the Usage section of [Herdr's sidebar](#your-cards-in-herdr) as `Agents: API work`. Since a key is longer than 64 characters, no key can pass for a name.
- **hive never falls back to another key, or to the subscription.** When the item that the file picks has no key, or something that isn't a key, the step stops before its agent starts, and says which item it is, with the command that puts a key there. When the file can't be read or holds anything but a name, it stops too, and says so without repeating what the file holds, since that could be a key. `hive resume` then goes on.

**In Subscription mode, hive's agents can work on another Claude account than `claude` does.** Sign in to it in a folder of its own in `~/.hive/accounts`, with a name that is up to you:

```sh
CLAUDE_CONFIG_DIR=~/.hive/accounts/second claude auth login
```

Then choose it with a click, under **Agents' account** in [Herdr's settings](#your-cards-in-herdr). Or put the folder's name in the file that keeps the choice, `~/.hive/account`:

```sh
echo second > ~/.hive/account
```

To go back to the account that `claude` is signed in to, choose that one in the settings, or remove `~/.hive/account`, or leave it empty. What `claude` itself is signed in to never changes.

- **It holds for every card and routine on this computer,** from the next agent that starts, which gets the folder as its `CLAUDE_CONFIG_DIR`. An agent that is running finishes on the account it started with. Chats in Herdr stay on your Claude Code sign-in. In API mode the file isn't read, since the key pays.
- **The folder gives the agents its sign-in and Claude Code's own state,** such as their sessions. No agent loads settings, skills, a user `CLAUDE.md` or MCP servers from that folder, nor from `~/.claude`.
- **A card whose account changes between two steps loses the conversation, not the step.** Claude Code keeps its sessions by folder, so the next step starts a new one, with all that the steps before it handed off. To open a session on a chosen account yourself, put its folder first, as in `CLAUDE_CONFIG_DIR=~/.hive/accounts/second claude --resume <session>`.
- **hive never falls back to another account.** When the folder isn't there, or the file can't be read or holds anything but the name of a folder, such as a path, the step stops before its agent starts and says why. hive doesn't check the sign-in first. A session that ends with no answer, as when the account is signed out, fails with Claude Code's reason and the folder that it ran on. For a folder that is missing or may be signed out, the error has the command that signs in to it. `hive resume` then goes on.
- **Only the file decides.** On a chosen account, no agent gets a `CLAUDE_CODE_OAUTH_TOKEN` or `ANTHROPIC_AUTH_TOKEN` from the environment that hive runs in, since Claude Code would use that and not the folder's sign-in.

**When a card starts from a Linear issue, hive moves the issue to In Progress.** That is for an issue in triage, the backlog or to do, once the card's worktree is made and its run saved, so a card that doesn't start moves nothing. It goes to the team's first status of the type started, by the team's own order, whatever the team calls it, other than [Needs Human](#a-cards-question-on-its-linear-issue). An issue that is in progress or in review stays where it is, and hive never moves one back. The move needs a key that may write. When it can't be made, hive says so in one line, with the issue's link, and the card runs all the same. A GitHub issue stays as it is, since it has only open and closed.

An issue tells the agents what to do, and so does its parent, so start a card only when you trust the text of both. A blocking relation starts cards too: while `hive watch` runs, every issue that a card's issue blocks, or any issue above that one, [starts by itself](#what-a-merge-starts) once nothing blocks it any more, unless it is parked in Linear's triage or backlog. So mark an issue as blocked by one that hive works on only when you trust its text as well, and keep in mind who else can, on GitHub above all. A status starts cards as well: while `hive watch` runs, an issue that is [moved to Todo](#what-todo-starts) in the team that the repo's `hive.yaml` names starts by itself. In Linear, either starts an issue only when the owner of hive's Linear key, which is you, moved it to its status or made it there. So someone else in the team who moves an issue to Todo, or puts one that hive's work blocks there or in In Progress, starts nothing, and the watch says so. Their text can still reach a card that you start, such as by a change to an issue after you moved it, so read it first. [Breaking a card down](#breaking-a-card-down) starts cards as well: hive makes sub-issues with the text that the card's step wrote, and starts those that nothing blocks, with no one asked. So does [a routine](#where-a-routines-card-goes), with the text that its agent wrote. On GitHub, whoever opened an issue can also change its text later, until it starts.

hive goes by the sub-issues and the blocking links that GitHub and Linear keep, and some issues it doesn't start:

- **An issue with sub-issues** is the record of the whole, and is never built. hive lists its open sub-issues instead, with those that nothing blocks first. Give it the link of one of those.
- **A closed issue** counts as done. Reopen it if it is to be built after all.
- **A blocked issue** waits until every issue that blocks it is closed, and so does a sub-issue whose parent is blocked. hive says which ones it waits for.

[`hive watch`](#watching-the-cards) closes a card's issue as done once the card's pull request has merged, so that whatever it blocks can start. The watch then [starts that itself](#what-a-merge-starts). With no watch running, the issue stays open until the next one sees the merge. When that issue was the last open sub-issue of its parent, the watch closes the parent as done too, and starts what that blocked as well. It goes on upwards in the same way, from parent to parent.

The run goes from step to step as the spec says, and prints what each one hands off.
While a step runs, it prints a short line for each thing the agent says or does, such as a file it reads, a command it runs, or one that failed. `hive watch` leaves these out, since it runs several cards at once. For a card that it runs, they go to `hive-output.txt` in git's own folder for the card's worktree.
A control character in anything that hive prints, such as a hand-off, one of these lines, what `hive watch` lists or an error, shows as a sign, such as `␛` for escape, so that it can't hide any of the text from you or set your clipboard. Only what a repo's tests print comes through `hive test` as it is, but not [the failed tests](#the-tests) that hive lists after it.
The run stops for you only when a step needs you, with a question and the answer it recommends.
Its hand-off also has a brief of at most five lines: what the card set out to do, what has happened so far, and what it needs from you. A step that ends at a gate writes one too. hive keeps it with the hand-off, trimmed and cut to its first five lines that aren't empty, and [the Dashboard](#your-cards-in-herdr) opens a question to it first. The question on the card's issue still has the whole hand-off.
Answer [in Herdr](#your-cards-in-herdr) or from the card's worktree, and the step runs again with what you wrote:

```sh
hive answer yes
hive answer "Print a bare number instead"
```

A spec can also have a gate, which asks after a step every time, or only for a card with [its label](#asking-at-a-gate-only-by-a-label).
There, `hive answer approve` goes on, and anything else runs the step again with what to change.

A run also stops when a step fails, or when one step has run five times with no word from you in between.
`hive resume`, also from the card's worktree, picks it up from there as it was. `hive answer` runs the same step with what you want it to do differently:

```sh
hive answer "Leave the old export alone, and add a new one beside it"
```

Either way, each step then has its five runs again. The steps after that one see what you wrote too.
This is also how to go on when a step's session gave no answer, or hive was stopped in the middle of one.

A session that stopped at a usage limit of the Claude account, or since the account or API key has no credit left, isn't shown as a crash like any other. The Dashboard, the watch and the `failed` event that the notifier sends say why, in place of `build stopped: …` or `build crashed: …`:

- `build stopped at the weekly limit, which resets Mon 6am`, or the 5-hour limit, when Claude Code said which limit and when it starts again. Without the time, it is `build stopped at a usage limit:` with Claude Code's own words, which tell it. `hive resume` works once the limit has started again.
- `build stopped, since the account or API key has no credit left to pay for it:` with Claude Code's own words. `hive resume` works once there is credit again.

`hive answer` is refused, with the reason, for a card that is running, has been through all its steps, or was broken down.

To stop a card that is running, run this in the card's worktree, from any terminal:

```sh
hive stop
```

It interrupts the hive that runs the card, waits until its agent has ended too, and says that the card has stopped. When [`hive watch`](#watching-the-cards) is running the card, only that card stops, and the watch goes on with its other cards.
The step it was on isn't done, and `hive resume` or `hive answer` runs it again. Until then the card stays stopped: no watch runs it, also one that you start later.
If the agent hasn't ended after 20 seconds, it says so, and how to stop it.

`hive stop` also holds a card that has been through all its steps and waits on its pull request, such as one that you have decided against or want to look at first, or one that [waits for the issues](#where-the-pr-steps-cards-go) that its failed cases were put in. No watch sends it back for a conflict or a failed check then, until `hive resume` there lifts the hold.
It turns off [GitHub's auto-merge](#merging-without-you) on the pull request too, also when you turned it on yourself. When it can't, the card is held all the same, and it says that GitHub may still merge the pull request, and why. The pull request stays open, and you can still merge it yourself.

`hive stop` is refused, with the reason, in a checkout with no run, and for any other card that isn't running, such as one that asks you something or whose step failed.

Ctrl-C in the terminal of the card's own `hive run` stops it too, but doesn't keep a watch from it: when a watch had started the card or sent it back before, a watch runs it again.

Each worktree keeps its own run, inside git's own folder, so nothing shows in `git status` and several cards can be in progress at once. Only you can read the files that hive writes there, and not other users of the computer. One that an older hive left is so once hive writes it again.
Only one `hive` at a time can run a card. When hive can't tell whether one is running it already, such as when the computer can start no more processes, it starts nothing and says why.

If hive is killed in the middle of a step, such as when its terminal is closed or by `kill`, it ends the step's agent too. The Dashboard and `hive watch` then say "hive was killed during plan", or whichever step it was, and `hive resume` runs the step again. When a watch starts, it does that by itself for a card that a watch started or had sent back, unless its step had failed before and you resumed it: then it waits for you.

Each card that a watch runs has a hive of its own. If that one is killed, the watch lists the card under what needs you, with why, and doesn't run the step again until it is started anew. If the watch itself is killed, the steps it was running go on, and the next watch sees those cards through.
Only a hive that has no chance to do so, as with `kill -9`, leaves its agent to go on alone. hive starts no other beside it, and tells you how to stop it.

### Breaking a card down

The step that a card with no label starts at can break it down into parts that are each a card of their own. It still can when the card came to it from [a step that only a label leads to](#starting-at-another-step-by-a-label). No other step can.
hive then makes each part a sub-issue of the card's issue, blocked by the parts it needs, without asking you first. A step still asks when it has a doubt.
In Linear, each sub-issue is made in the team's first status of the type unstarted, by the team's own order, such as Todo, so that the board shows it as about to start. A team that has no such status gets it in its default status.

The plan step of [the default factory](#the-default-factory) does this whenever a card holds more than one thin slice, which is a piece that works end to end and gives some value by itself. Each part says what that value is, and how to see it work: what to run or click, and what you then see. The step's hand-off says why each part needs the parts it does, or why it needs none, so you can check their order. A card stays whole only when it is one thin slice already, or when no cut leaves parts that each work. The step asks you first when such a card is large.

It also asks when the card, or a part of it, has to wait for an open issue that isn't one of its parts, whether it breaks the card down or not. hive links the parts only to each other, so the question names that issue, what depends on it and what you can do, such as marking the card's issue as blocked by it.

It then starts each sub-issue that nothing blocks, in Linear and on GitHub, as `hive run` would, with the factory of the card that was broken down. The issue itself is never built, so its worktree and branch go. Once the last open sub-issue has merged, the watch [closes the issue itself](#watching-the-cards) as done.

`hive run`, `hive resume` and `hive answer` do this, and so does `hive watch` for a card that it runs, such as one that [a merge started](#what-a-merge-starts). The watch runs the sub-issues that it starts itself. With the others, each runs on by itself once the command has ended, also when you close the terminal, and the command prints which file has what it prints. Such a card has no terminal for Ctrl-C, so stop it with `hive stop` in its worktree, or with Stop in [Agents](#your-cards-in-herdr).

hive prints which sub-issues it started, and what each of the others waits for:

- **One that another sub-issue blocks** [starts once that has merged](#what-a-merge-starts), while `hive watch` runs.
- **One that waits only since the card's own issue is blocked** is yours to start with `hive run` once that no longer is, since no merge starts it. hive says so.
- **One that it can't start,** such as when the repo is in no [space](#spaces) any more, is yours too. hive says why, with the link, starts the others, and doesn't try that one again.
- **One that you made yourself** under the card's issue is only listed.

Some things hold however the card was broken down:

- **It makes at most 20 sub-issues.** A step that gives more parts than that fails, and none is made.
- **If making them fails partway,** `hive resume` in the card's worktree makes the rest. When the watch was making them, it lists the card under what needs you, with why, and doesn't try again until it is started anew. Neither touches what you have renamed, closed or deleted meanwhile. When they can't be made, `hive answer "<what to do instead>"` sends the card back to the step. What was made is then yours to close, since hive makes any new slices afresh. It names those that are still open when the card is broken down again.
- **If hive is stopped partway through the starts,** `hive resume` in the card's worktree starts the rest, or the next watch does when a watch was at it. None is started twice.
- **It goes one level deep.** A sub-issue isn't broken down again.
- **A card that is only text** has no issue to break down, so the step asks you instead, with the parts for you to make cards of. It does the same for an issue in a GitHub repo where you can't manage issues.

### Watching the cards

Nothing starts the watch for you, unless you have it [start at login](#a-watch-that-starts-at-login). Leave this open in a terminal, from any checkout of the repo or [its space's folder](#spaces), or [start it from Herdr](#your-cards-in-herdr):

```sh
hive watch
```

`hive watching`, from any checkout of the repo or its space's folder, says whether a watch runs for it, and changes nothing. It prints one of four things, and ends with 0: that a watch runs and starts the issues in Todo of the Linear team that the repo's `hive.yaml` names in `issues` that have the label of the repo's space and that nothing blocks, with which team, which label, as in `Space/hive`, and which factory, [the space's own or hive's](#spaces); that a watch runs but starts none of that team's issues in Todo, and why, since hive can't tell the factory from the repo's [space](#spaces); that a watch runs but starts no issue by its status, since `hive.yaml` names no Linear team; or that no watch runs. In the last two, nothing starts an issue in Todo, so a card is started with `hive run`. In the second, `hive run <card>` starts nothing either until the space is put right. [A chat in Herdr](#your-cards-in-herdr) asks it before it makes a card.

It looks at every card of the repo once a minute, and prints how they stand whenever that changes, with those that need you first.
For each card's pull request, it does what GitHub's answer calls for. Where it sends the card back, that is to the last step that could push a fix: the last that ran with the main agent and without [`x-push: false`](#keeping-a-step-from-pushing), which in [the default factory](#the-default-factory) is pr. A factory whose last step only reads or checks has its pull request fixed by the step before it that pushed. Where no such step ran, the card goes back to its last step.

| GitHub says | What the watch does |
|---|---|
| Its checks are running | Waits |
| [Your review asks for changes](#reviewing-a-pull-request-on-github) | Turns auto-merge off, and sends the card back to the last step that could push with what the review says, once for each review. Until you approve the pull request or dismiss that review, nothing merges it by itself |
| It conflicts | Sends the card back to the last step that could push, once for each commit |
| A check failed, and its branch is behind its base with no conflict | Updates the branch, as `gh pr update-branch` does, and waits for the new checks, once for each commit, and once more when [the fix that the card waited for](#where-the-pr-steps-cards-go) is done |
| A check failed, and its branch isn't behind, or was just updated, or can't be | Sends the card back to the last step that could push, once for each commit, and once more as above |
| Its checks passed | Lists it as ready for you to merge, unless [it merges by itself](#merging-without-you), by GitHub or by the watch |
| Its checks passed and auto-merge is on, but GitHub holds it back for being behind its base | Updates the branch, as `gh pr update-branch` does, and waits for the new checks, once for each commit. GitHub then merges it once they pass |
| It was closed without merging | Lists it for you |
| It merged | Closes the issue the card came from, and each parent above it that then has no other open sub-issue, [starts the issues](#what-a-merge-starts) that any of them was the last blocker of, and removes the card's worktree, and its branch here and on GitHub |

It also keeps the default branch up to date in your own checkout, which is the repo's main folder, whoever merged what.

- **You merge the pull requests,** unless the repo's `hive.yaml` says [`automerge: true`](#merging-without-you). The watch then has GitHub merge each one once its required checks pass, where the default branch requires a check, or merges it itself once every check on it has passed, where the default branch requires none.
- **It closes an issue as done, and changes nothing else in it.** In Linear, that is the first of the team's completed statuses. It needs the same as reading the issue does: `gh` signed in, or a key for Linear, and either has to be allowed to change issues. A watch that was started from Herdr or [at login](#a-watch-that-starts-at-login) has nothing that you set in a terminal, so keep Linear's key in the keychain for that, as shown further up.
- **When it can't close an issue, it says so once, and why,** and clears the card away all the same. The issue is then yours to close, and what it blocks is yours to start. Its parent and all above that are left alone, so each is yours to close too once all its sub-issues are closed.
- **It closes a parent once its last open sub-issue has merged,** in Linear and on GitHub, and says so. A canceled sub-issue counts as closed. It then [starts what the parent blocked](#what-a-merge-starts). When the parent was itself the last open sub-issue of its own parent, the watch closes that one as well, and so on upwards, to any depth. It stops at the first one that has another open sub-issue. It also stops at one that it can't read or close, and says so once, and why. You then close that one and start what it blocks, and close what is above it once all the sub-issues there are closed. Only a merge that the watch sees closes a parent: when you close or cancel the last sub-issue by hand, the parent is yours to close.
- **It starts each Linear issue in Todo that has the label of the repo's space and that nothing blocks,** in the team that the repo's `hive.yaml` names, as [What Todo starts](#what-todo-starts) says.
- **It archives that team's issues that have been closed for more than a day,** about once an hour, as [What the watch archives](#what-the-watch-archives) says.
- **It leaves an issue alone** that is closed already, or whose pull request was closed without merging. A parent with another open sub-issue stays open, and so does all above it.
- **It keeps a merged worktree that has work of yours in it,** which is anything not committed, or a commit that isn't in the pull request. Files that git ignores go with the worktree.
- **It leaves your checkout as it is, and says why,** when it is on another branch, has commits that aren't on GitHub, or has a file in the way of what came in. Edits that aren't in the way stay as they are.
- **It starts itself again after a change to hive's own code.** That is only so for a watch on hive's own repo, run from the repo's main folder, once that folder has the commit. It says so, and goes on at once in the same terminal with the new code. The steps that it was running go on meanwhile, each to its end with the code that it began with, and the new watch sees those cards through from there. Only a card that it is [breaking down](#breaking-a-card-down) at that moment is finished first. When the new code can't start, such as when it needs a package that isn't installed, the watch ends with the reason, and is yours to start again.
- **You can stop it at any time,** with Ctrl-C. Each step that a watch started stops too, also one from before the watch started itself again, and the watch ends once they have. The next `hive watch` runs those steps again and sees their cards through. That holds for a card that it sent back, and for one that [a merge started](#what-a-merge-starts), whatever step it was at. A card that your own `hive run`, `hive answer` or `hive resume` is running goes on when you stop the watch. In the fraction of a second in which the watch is only just coming up, also as it starts itself again, Ctrl-C ends it at once, and steps that were running from before go on. Start the watch and stop it again to stop those. A card that you started with `hive run` and stopped before a step was done waits for your `hive resume`.
- **You can stop one card and keep the watch,** with `hive stop` in the card's worktree, also while the card only waits on its pull request. The watch then lists the card under what needs you, as stopped by you, with the link of its pull request, and never sends it back to a step, merges it or has GitHub merge it, also after you start the watch again. `hive resume` or `hive answer` there goes on with the card, and the watch sees to it again after that. If you merge its pull request meanwhile, the watch still clears the card away. You can also stop a card from your phone, [by moving its Linear issue to Canceled](#stopping-a-card-from-linear), and go on with that one by moving the issue to Todo.
- **A repo has one watch at a time.** A second `hive watch` says that one is running already, and stops.
- **What goes wrong with one card doesn't stop it for the others.** It lists that card for you, with what went wrong.
- **It leaves a card alone whose worktree is on no branch,** as while a rebase or a bisect there is stopped partway. It lists the card with what it asks, if anything, and says which branch the worktree needs to go back to. Until then it doesn't look at the card's pull request, send the card back or clear it away.
- **It lists a card whose start was cut off,** such as by Ctrl-C while git made the worktree, with the commands that clear it away. It doesn't run them itself. Until you do, starting the card again gives you the same commands. When they would lose work, it says so.
- **It keeps going for as long as a pull request is open.** Only when five tries in a row haven't put the problem right does it stop and wait for you.
- **It updates a branch that is behind for one of two reasons:** a failed check, or GitHub holding back a pull request whose checks passed only for being behind, while [auto-merge](#merging-without-you) is on. A repo whose rules don't ask for a branch to be up to date before it merges sees no such update, and no extra checks. While it waits for the new checks, it says that it updated the branch, and why: for which check, or that GitHub merges nothing into the base that is behind it. For a pull request held back for being behind, it updates each new commit once, also one that came of its own update, since the base may have moved on again meanwhile. When that update fails, or has brought no new commit after 3 minutes, the card isn't sent back, since nothing is wrong with its change: the watch lists it for you, with why, and doesn't try again for that commit.
- **For a failed check, it updates a branch,** since the fix may have merged already. When a check fails on the updated branch too, the card goes back to the last step that could push, pr in the default factory, also if the base has moved on again. It does so too when the update fails, or has brought no new commit after 3 minutes, and the watch says why. When that step finds that the card's change doesn't explain the failure, [its hand-off ends with a card](#the-default-factory) for each test that failed, or with the link to [the issue that hive put it in](#where-the-pr-steps-cards-go). When every card is in an issue, the card waits for those issues, and the watch leaves its pull request alone and lists it as `waits for` them. Once they are all closed as done, it updates the branch again, also when it had done so for that commit or had sent the card back for it, and goes on from there as above. When one is closed with nothing merged, the card asks you. Where a card isn't in an issue, it asks you at once.
- **It leaves plain comments on a pull request to you,** and replies in a review's threads, and the branch of one that is behind and waits for you to merge it anyway, which it lists with why. Update that one with GitHub's Update branch button when you are about to merge it.

#### Reviewing a pull request on GitHub

Once a card has been through all its steps and waits on its pull request, a review that you submit on GitHub with **Request changes** sends it back, within a pass of the watch. You don't go to the card's worktree for it.

- **Only your own review counts,** which is one by the account that `gh` is signed in as. A review by anyone else sends nothing back, and the watch says so once for each, since its text would be told to an agent as yours. Only the owner of hive's Linear key can start a card by a move to Todo, in the same way.
- **The card goes back to the last step that could push,** as for a conflict or a failed check, which in [the default factory](#the-default-factory) is pr. The step is given the review's text, and each of its comments on a line with the file and the line it is on, as what you asked for. In the default factory, pr makes the changes and has the review step check them before it pushes, as for a failed check. The watch lists the card as `pr is running, since 10:42, as its pull request has your review asking for changes`, and Herdr's Dashboard shows it the same way.
- **Each review sends the card back once,** also after you start the watch again, since the card's run keeps which review it was. A new review that asks for changes sends it back again. Your newest review counts, so one that asks for changes is undone by one that approves after it, or by dismissing it.
- **It turns auto-merge off first,** where it is on, so that GitHub merges nothing that the step pushes before you have seen it. While your newest review asks for changes, also after the step has pushed what it changed, the watch neither turns auto-merge on again nor merges the pull request itself, and lists it as `ready to merge, <link>, but your review asks for changes on it`. Approve the pull request, or dismiss your review, and the watch goes on as [Merging without you](#merging-without-you) says.
- **It leaves your review alone** on a card that you stopped with `hive stop` or from Linear, a card that isn't at its end, such as one whose last step failed, a pull request that is closed or merged, and a card that [waits for the issues of its failed cases](#where-the-pr-steps-cards-go). A review that approves, or only comments, sends nothing back, and nor do plain comments and replies in a review's threads. The watch doesn't answer or resolve a review's threads.
- **When GitHub can't say which account `gh` is signed in as, or can't give a review's comments,** the watch says why once, sends nothing back and merges nothing, and tries again on its next pass.

#### A watch that starts at login

On a Mac, one command has launchd start a watch at each login for each repo that you name, by any folder in it:

```sh
hive install watch ~/projects/api ~/projects/web
```

Each watch runs in its repo's main folder. None starts until the next login, so start one now as above if you want it before that. Another command has them start no more, for the repos that you name, or for all when you name none:

```sh
hive uninstall watch ~/projects/api
hive uninstall watch
```

A watch that runs goes on after either command.

- **It starts only at login.** Once it has ended, also by a crash, it stays off until the next login or until you start it.
- **Stop it from [Herdr](#your-cards-in-herdr),** with Stop in the Watch row of the **Services** tab. Its steps stop too, as with Ctrl-C.
- **It reads Linear's key from the keychain,** unless your login shell sets `LINEAR_API_KEY`, so save the key there first, as shown further up. hive puts no key in the file that launchd reads.
- **`node`, `claude`, `gh` and `git` have to be on the `PATH` of a login shell,** which on a Mac is set in `~/.zprofile`, not in `~/.zshrc`. The install checks only `node`, and says so when it isn't there.
- **The repo and the checkout of hive have to stay where they are.** Once you have moved the repo, uninstall its watch by the old folder and install it by the new one. Once you have moved hive, install the watches again.

What a watch prints goes to a file of its own in `~/.hive`, such as `~/.hive/watch.api-1a2b3c4d.log`, which only you can read. The install says which file is whose.

#### What a merge starts

Once a card's pull request has merged and its issue is closed, in Linear or on GitHub, the watch starts each issue that this one blocked and that nothing blocks any more, as `hive run` would: with a worktree, a branch, the factory of the merged card, and in Linear a move to In Progress. It makes no difference when GitHub had closed the issue already, such as by `Closes #12` in the pull request. So a chain of issues, or the sub-issues of one parent, goes on from merge to merge in the order that their blocking relations give. There is nothing to turn on. In Linear, that is for an issue in Todo or one that is started, such as In Progress, with no card, that the owner of hive's Linear key moved there or made there. Triage and the backlog park an issue: the watch doesn't start it, and says so, as in `hive didn't start LAB-13 after LAB-12 merged, since it is in Backlog: nothing blocks it any more, and a move to Todo starts it: …`. A move to Todo then [starts it](#what-todo-starts), and Start in [Herdr's Dashboard](#your-cards-in-herdr) or `hive run` starts it directly. A GitHub issue has only open and closed, so any open one starts.

When that merge leaves the parent of the card's issue with no open sub-issue, the watch [closes the parent](#watching-the-cards) and starts what the parent blocked in the same way. It does so too when the parent was closed already by then, and for each one further up that it closes. All of them are closed before anything starts, and an issue that several of them blocked starts once. So a chain goes on past an issue that was broken down.

The watch says which issues it started, and why it left any other alone. It leaves one alone that:

- **is closed,** or has sub-issues of its own.
- **is still blocked,** or is part of an issue that is. It starts when the last blocker's card merges. A canceled blocker still blocks while its card is in the repo, such as one that you [stopped from Linear](#stopping-a-card-from-linear), unless that card has merged or you stopped it with `hive stop` or in Herdr.
- **is in triage or the backlog** in Linear, though nothing blocks it any more. It stays parked there until you move it to Todo, or start it yourself.
- **is in another Linear team or GitHub repo** than the merged card's issue, since that may be about other code, or be someone else's. That is so for what any parent above it blocked too, whichever team or repo that parent is in. The line has its link, for you to start it.
- **has a card already,** also when its title has changed since.
- **was put in its status by someone else,** in Linear. An issue in Todo or In Progress starts only when the owner of hive's Linear key made the newest move of it there, or made it there and it was never moved, as [What Todo starts](#what-todo-starts) says. The watch says so once, with how to start it.

Some of it is still yours:

- **Only a merge that the watch sees starts anything.** A blocker that you close by hand, or cancel, starts nothing, unless what it blocked is in [Todo](#what-todo-starts).
- **It tries once.** When it can't read what an issue blocked, or who put one of them in its status, or can't start one of them, such as when the repo is in no [space](#spaces) any more, it says why, and you start that with `hive run`.
- **A card that it started may need you,** as any other does, such as when a step asks you something or fails. If the watch is stopped while it runs the card, the next watch goes on with it.
- **A card that it started may be [broken down](#breaking-a-card-down).** The watch then makes the sub-issues, starts those that nothing blocks, removes the card's worktree and branch, and prints the sub-issues with their links. Merges start the others. If the watch is stopped before all that is done, the next watch does the rest, and starts none twice.

#### What Todo starts

With a team's key in `hive.yaml` on origin's default branch, as in `issues: LAB` for [a routine's card](#where-a-routines-card-goes), the watch reads that team's issues in Todo once a pass, which is about once a minute. Todo is any status of Linear's type unstarted, whatever the team calls it. So you can start a card from anywhere Linear runs, such as its app on your phone, by moving its issue to Todo. The watch goes by the status, not by the move, so an issue that you moved while no watch ran starts when one runs again.

It starts only an issue with the label of the repo's [space](#spaces): `Space/<name>`, after the name of the space's folder in `~/.hive/spaces`, as in `Space/hive`, a label `hive` in a group `Space`. So spaces that share a team, as `hive` and `hive-demo` share LAB, each start only their own cards. The watch makes the label when neither the team nor the whole workspace has it, before it reads the issues in Todo, and the group `Space` too when that is missing, in the team. It puts the label in a group `Space` that is there already, the team's or the workspace's, and then the label is the group's team's, or the workspace's. It says so once, as in `hive made the label Space/acme in the team LAB, and its group Space, since an issue in Todo needs it to start.` When Linear refuses to make either, or the label can't be looked for, the watch starts no issue from Todo and doesn't read them. It says why once, and again only when the reason changes, as in `hive starts none of the issues in Todo of the team LAB, since it couldn't make the label Space/acme there: …`, and goes on with all else that it does. The first pass after the label is there starts the issues that have it. It puts the label on no issue: that is yours to do. An issue with the label of another space is left alone, and the watch says nothing of it, since that space's watch starts it. An issue with no `Space` label isn't started, and the watch says why once, and again only when that changes, as in `hive didn't start LAB-5 from Todo, since it has no Space label: give it Space/acme to start it: …`. That is after the rules below, so a blocked issue gets no such line. [`hive watching`](#watching-the-cards) names the label. `hive run` starts an issue whatever its labels.

It starts each one as `hive run` would, in the factory that the repo's [space](#spaces) names, and moves it to In Progress. It reads the space on each pass, so a change there counts for the next start, with no restart of the watch. It says so, as in `LAB-5 has started, since it is in Todo and nothing blocks it. It runs in …, on the branch …, through the space acme's factory small.` It leaves one alone, and says nothing of it, that:

- **is blocked by an open issue,** or is part of an issue that is. It starts on the first pass after its last blocker is closed, whoever closed it. A blocker that is canceled counts as closed, except while [its card is stopped from Linear](#stopping-a-card-from-linear), or is about to be. A card that you stopped with `hive stop` or in Herdr doesn't keep it back.
- **has sub-issues of its own.**
- **has a card already,** or is part of an issue that has one. That one is being broken down, and its breakdown starts its sub-issues. A card that was [stopped from Linear](#stopping-a-card-from-linear) isn't started anew either, but goes on from where it stopped.
- **is being started by something else at that moment,** such as by the routine that made it.

**Only the owner of hive's Linear key starts an issue from Todo,** which is you. Before it starts one, the watch asks Linear who made the newest move of it, and when it was never moved, who made it. So an issue that you moved to Todo starts, and so does one made there with your account, such as a sub-issue from [a breakdown](#breaking-a-card-down) or [a routine's card](#where-a-routines-card-goes). One that someone else, or an integration, moved there or made there doesn't, and the watch says so once, as in `hive didn't start LAB-5, since someone other than the owner of hive's Linear key moved it to Todo or made it there. Only that owner starts it: move it to Todo with that account, or start it with hive run: …`. It reads that issue again only once it has changed, so move it out of Todo and back yourself to start it, or start it with `hive run`. When Linear names no one for the move, or who made it can't be read, the watch doesn't start it either, says why once, and asks again on each pass. The same holds for what [a merge starts](#what-a-merge-starts), and an issue in In Progress that a merge frees starts only when you moved it there or made it there. A merge tries once, though: when it can't tell that it was you, it says why, and you start the issue with `hive run`, or move it to Todo yourself. Who changed its text after your move doesn't count, so read an issue before you move it.

None starts twice. A new issue gets no time of grace, so when another issue has to come first, mark it as blocked by that one before you move it to Todo. When the team's issues can't be read, or one can't be started once it is read in full, the watch says why once, and again only when the reason changes.

When hive can't tell the factory, since the repo is in no space or in more than one, or the space's `hive.yaml` can't be used, the watch starts no issue from Todo. It says why and what to do, once and again only when the reason changes, and goes on with all else that it does. Once that is put right, the next pass starts them.

This is for Linear only. With `issues: github`, or no `issues` at all, the watch reads no issues in Todo, since a GitHub issue has only open and closed.

#### What the watch archives

Linear's free plan takes no new issue once a workspace has more than 250 that aren't archived. So with a team's key in `hive.yaml` on origin's default branch, as in `issues: LAB`, the watch archives that team's issues that were completed or canceled more than a day ago, whoever made or closed them. It does so on its first pass and then about once an hour, up to 250 each time, and the Services tab notes how many.

**Archiving deletes nothing.** You find an archived issue in Linear among the team's archived issues, or by a search, and can restore it there. One that you restore and leave closed is archived again within about an hour, so reopen it to keep it. hive still reads archived issues, such as a closed blocker or sub-issue.

It leaves these alone:

- **An open issue, and any of another team.** So is one in a status of Linear's type duplicate.
- **A closed issue with an open sub-issue,** until the last of those is closed, since hive gives the parent's text to each sub-issue's card.
- **A closed issue whose card still has its worktree in the repo,** such as one that you [stopped from Linear](#stopping-a-card-from-linear), so that a move to Todo can still have it go on. It is archived within about an hour once the worktree is gone. A card in another repo doesn't count.

When Linear can't be reached or refuses, the watch says why once, goes on with all else that it does, and tries again an hour later. It says so again only when the reason changes, or after a try that went well. An issue that Linear refuses doesn't keep the others from being archived, but after three refused in a row the watch leaves the rest to the next try.

This is for Linear only. With `issues: github`, or no `issues` at all, the watch archives nothing.

#### A card's question on its Linear issue

When a card from a Linear issue stops to ask you something, or at a gate in its factory, hive posts the question in full as a comment on the issue, and moves the issue to Needs Human. So the board, such as in Linear's app on your phone, shows which cards wait for you, and what they ask. Whoever runs the card does this, `hive run`, `hive answer`, `hive resume` or the watch, and the card waits for you in Herdr and its worktree as before.

- **Make the status yourself.** In the team's settings, under Issue statuses, add one called Needs Human among those that are Started. Its case doesn't matter. hive never moves a card's issue there when it starts, also when it comes first among them.
- **The comment says it is hive's.** hive posts it with your own key, so Linear shows it as written by you. Its last line is `Asked by hive for LAB-12, at its plan step. Reply in this thread to answer. Only a reply by the owner of hive's Linear key counts.` For a gate in the factory, it has what the gate asks too.
- **A question longer than 20,000 characters is cut** at its last line break before that, with a line that says it is whole in Herdr's Dashboard, or with `hive resume` in the card's worktree, whose path it gives.
- **It is posted once for each question.** A card that stops at the same question again, as after `hive resume`, posts nothing new.
- **While `hive watch` runs, a reply in the comment's thread is your answer,** as `hive answer` would take it, so you can answer from your phone. The watch reads the thread of each card that waits at a question once a pass, about each minute, so the step runs again within about a minute of your reply. Only the first reply counts, and only one written by the owner of hive's Linear key, which is you: a reply becomes an instruction to the card's agent, so a reply by anyone else, or a comment on the issue outside the thread, is never an answer. A reply left while no watch runs is taken by the first pass of the next one, since the watch goes by what the thread holds. A card that you have stopped is left alone until you go on with it. When the thread can't be read, the watch says why once, and tries again on the next pass.
- **Once you answer, in the thread, in Herdr or with `hive answer`,** hive resolves the comment's thread and moves the issue back to In Progress, and the step runs. The Services tab notes `Answered in Linear` for an answer in the thread. A card that asks again gets a new comment, and goes to Needs Human again.
- **With no Needs Human in the team,** the comment is posted all the same, and the issue stays where it is. hive says once for each card how to make the status.
- **When hive can't post the comment, move the issue, or resolve the thread,** such as with a key that may not write, it says so in one line, with the issue's link, and the card goes on as it would without. A comment that couldn't be posted is tried again the next time the card stops there.

This is for Linear only. A card from a GitHub issue, or from text, asks only in Herdr and its worktree. Without a watch, a reply in the thread waits for the next one: answer in Herdr or with `hive answer` to go on at once.

#### Stopping a card from Linear

While `hive watch` runs, move a card's Linear issue to Canceled to stop the card, such as in Linear's app on your phone. Any status of the type Canceled counts, whatever its name. A move to Duplicate, to the backlog or to triage stops nothing.

- **It does what `hive stop` does, within about a minute.** It interrupts what runs the card, also when your own `hive run` started it, and no watch runs the card again until you go on with it. It turns [auto-merge](#merging-without-you) off on the open pull request. The worktree, the branch and the pull request stay.
- **It stops a card wherever it has got to,** also one that asks you something or whose step failed, which `hive stop` refuses. A card whose pull request has merged is cleared away as ever.
- **A move made while no watch runs counts too.** The first pass of the next watch stops the card.
- **The watch lists the card as stopped from Linear,** and the Services tab notes `Stopped from Linear` once. When what runs the card hasn't ended after 20 seconds, the note says so, and how to stop it. The card takes no further step all the same.
- **Move the issue to Todo to go on with it,** also from your phone. Any status of the type unstarted counts, in any team, whatever `issues` in `hive.yaml` says. Within about a minute, or on the first pass of the next watch when none runs, the card goes on from the step it was at, as with `hive resume`, and the issue moves to In Progress. The Services tab notes `Goes on, since its issue was moved to Todo`. From then on the watch sees the card through, also one that your own `hive run` started. A card that had no step to run goes on as it stood: the watch sees to its pull request again, or it waits at its question again, where a reply in the thread counts. When the issue can't be moved to In Progress, the watch says so in one line, and the card goes on all the same.
- **Only a move to Todo by the owner of hive's Linear key counts,** which is you. The watch goes by the newest move in the issue's history. After one by anyone else, or one that Linear names no one for, the card stays stopped, and the watch says so once. When it can't read who made the move, it says why once, and tries again on the next pass.
- **You can also go on with it** with `hive resume` or `hive answer` in its worktree, or in Herdr. The issue then stays where it is. The same cancellation doesn't stop the card again. Once the issue has left Canceled, another move there does.
- **The watch doesn't [archive](#what-the-watch-archives) the issue** while the card has its worktree.
- **The watch starts nothing that the issue blocks,** though the issue is canceled, as long as the card is in the repo and hasn't merged. To give the card up and have the rest go on, remove its worktree and branch. What it blocked in [Todo](#what-todo-starts) then starts on the next pass, and you start any other with `hive run`, which doesn't wait for a canceled issue.
- **A card that you have stopped already stays as it is,** as stopped by you, also when its issue is moved to Todo later, and what its issue blocks doesn't wait for it once the issue is canceled.
- **A card whose worktree is on no branch is stopped too,** but the watch doesn't look at its pull request, so auto-merge there is turned off only once the worktree is back on its branch. A move to Todo has it go on only then too.
- **When the statuses can't be read,** the watch says why once, sees to the cards as it would without, and tries again on the next pass. It reads those of all cards that haven't merged with one query each pass. An issue that Linear doesn't list, such as one that has moved to another team since, stops nothing, and has no card go on.

This is for Linear only. Stop a card from a GitHub issue, or from text, with `hive stop` or in Herdr.

### Merging without you

A repo can have its cards' pull requests merge by themselves, once tested, with this in `hive.yaml` at its root:

```yaml
automerge: true
```

`automerge` is `true` or `false`, and `false` when it isn't there. As with [`commands`](#more-commands-for-the-agents), only the file on the default branch on GitHub counts, so a card's agent can't set it for itself.

With no required check, GitHub's own auto-merge could merge a pull request before its checks have run. So `hive watch` asks GitHub whether the default branch requires a check, in a branch protection rule or a ruleset, and goes by the answer:

| The default branch | What the watch does |
|---|---|
| Requires a check | Turns on GitHub's auto-merge, as a squash, for each card's open pull request, and GitHub merges it once its required checks pass |
| Requires none, such as in a private repo on GitHub's free plan, which can't have such a rule | Keeps GitHub's auto-merge off, and turns it off where it is on. It waits until every check on the pull request has passed, and at least 3 minutes since the card's last step, so that a slower check has had time to show, and then merges it itself, as a squash, only if its newest commit is still the one whose checks it saw. The next pass clears the card away as after any merge |
| Can't be told, since GitHub can't say | Keeps auto-merge off, and turns it off where it is on, and merges nothing itself. It says why once, until the reason changes, and asks again on the next pass |

Where no check is required, a pull request with no check at all isn't merged, since nothing counts as passed when nothing ran. The watch lists it as ready for you to merge, and says why once. When its own merge fails, such as when the branch got a new commit meanwhile, the watch lists the pull request as ready to merge, with why, and tries again on the next pass.

While your newest review of a pull request asks for changes, neither GitHub nor the watch merges it: the watch turns auto-merge off and leaves it off, and merges nothing itself, until you approve the pull request or dismiss that review, as [Reviewing a pull request on GitHub](#reviewing-a-pull-request-on-github) says.

Where a check is required, GitHub has to allow auto-merge and squash merges in the repo too. With admin rights on it, run this once from a checkout of it. Where none is required, only squash merges need to be allowed:

```sh
gh repo edit --enable-auto-merge --enable-squash-merge
```

**Then list the files that only you should merge,** under `automerge-except`. With no list, only `hive.yaml` is protected. So a repo with `automerge: true` should list the files that check its agents' work and that say what they may do. Otherwise a pull request can weaken the check that it has to pass, or widen what agents may do, and merge with nobody looking. These are the kinds to list:

| Kind | Such as | Why |
|---|---|---|
| What runs the tests | The CI workflows, the `justfile`, and scripts that the tests are run with | A change can skip tests, or have them pass whatever they find |
| Packages | `package.json`, its lock file and `.npmrc` | A change can bring in someone else's code, which runs with the tests, and can change what a test command does |
| What instructs agents | `CLAUDE.md`, `REVIEW.md`, `.claude/` and `.mcp.json` | A change tells every later agent what to do, and can give it more tools and permissions |
| What agents may run | The scripts that [`commands`](#more-commands-for-the-agents) names | The command stays the same, but a change to its script has it do something else |
| Code that runs by itself once merged | In hive's own repo, all of `src/`, `herdr/` and `schemas/` | A change can take a limit away for all that comes after it, or run any command with your rights |

In a repo whose merged code runs by itself, as hive's own does once the watch pulls it and restarts into it, list the whole of that code, not only the files that seem to decide what agents may do. Any file there can run a command with your rights, outside any sandbox, and so can weaken every limit at once.

List a file before it is there, such as `.mcp.json`, when adding it would matter as much. Add any others that matter, such as the repo's migrations:

```yaml
automerge: true
automerge-except:
  - .github/workflows/
  - justfile
  - package.json
  - package-lock.json
  - .npmrc
  - CLAUDE.md
  - REVIEW.md
  - .claude/
  - .mcp.json
  - db/migrations/
```

Each entry is the path of a file or a folder from the repo's root, and a folder covers everything in it. A `/` at the end of a folder is fine, but not one at the start, and an entry can't have a `*`, or an empty, `.` or `..` part. Capitals make no difference, and neither do letters that a Mac's disk takes for the same, so `.claude/` covers `.Claude/settings.json` too. For this list too, only the file on the default branch on GitHub counts.

**`REVIEW.md` holds the kinds of fault that recur in the repo,** so that one found on one card is graded as a failure on every later card. The default factory's review step reads it from the default branch, with `git show origin/main:REVIEW.md`, never from the card's worktree, so a card's change can't loosen it. A finding of a kind listed under its `## Failures` is graded at least Important, even where it harms nothing yet. Its `## Ignore` lists paths whose files the review reports nothing in, and its `## Don't nitpick` the kinds of finding that it leaves out. Keep `## Failures` to at most 20 lines, one kind of fault on each, with the cards or pull requests it came from, so that the review reads it whole on every card. List it in `automerge-except`, as hive's own `hive.yaml` does, so that a pull request that changes it waits for you, and an agent can't loosen it by itself.

- **Some pull requests wait for you, whether a check is required or not:** those that change `hive.yaml`, or anything that `automerge-except` lists. `hive.yaml` is protected in every repo, whether the list names it or not, since it holds the list. The watch lists such a pull request as ready to merge, with the file. It does the same for one that goes into another branch than the default one, or whose card's last step failed. Where no check is required, it merges none either that GitHub says is blocked, such as by a review that it needs, or behind its base.
- **So does one with a commit that wasn't reviewed.** hive keeps which commit the card's worktree was at when the review began, where a review is a step whose worker has OFS's `workerRole: review`, as the default factory's `reviewer` has, and the last one that was done counts. On top of that commit, only merges of the default branch may follow, by the pr step or by the watch, with just what git makes of them by itself. After anything else, such as a later fix, an edit in such a merge or a conflict settled in it, the watch says `its newest commit wasn't reviewed, so it waits for you to merge it`. A card with no record of a reviewed commit, such as one whose review ran on an older hive, or one that went [the fast track](#the-default-factory) with no review step, waits for you too, as `hive has no record of which commit was reviewed, so it waits for you to merge it`. In a factory with no worker of `workerRole: review`, nothing is reviewed, so this keeps nothing from merging, whatever its other workers do. It takes git 2.38 or newer, and with an older one, a pull request with such a merge waits for you.
- **It is off while a card is sent back.** The watch turns auto-merge off before it sends a card back for a conflict or a failed check, also when you turned it on yourself. It looks at the pull request's files again before it turns it back on, so a fix that changes one of those files waits for you, and so does one that wasn't reviewed. When it can't turn it off, it doesn't send the card back, and says why.
- **It stays as it is when the watch updates a branch** [for a failed check, or for being behind](#watching-the-cards), since the card's own changes are the same after that. Where the pull request has to wait for you, no check is required, or GitHub can't say, the watch turns it off first. Where it is on, GitHub merges the pull request once the new checks pass.
- **It is off for a card that you stopped,** here or [from Linear](#stopping-a-card-from-linear). `hive stop` turns it off, and so does the watch when it finds it on, also when you turned it on yourself. The watch doesn't merge such a card itself either. After `hive resume`, the watch turns it on again where `automerge` is `true` and the default branch requires a check, and merges the pull request itself again where none is required.
- **The watch decides, not you, while `automerge` is `true`.** It turns auto-merge off for a pull request that has to wait for you, also when you turned it on. Merge that one yourself.
- **The watch lists what won't merge by itself,** with why, such as when GitHub doesn't allow auto-merge in the repo, when the pull request needs a review, when it is behind its base and the update of its branch failed, or when the watch's own merge failed. A pull request that waits for you says too when GitHub holds it back for being behind its base.
- **It updates a branch for a failed check in either case.** Where no check is required, that starts the 3 minutes again, so the watch merges the pull request no sooner than 3 minutes after the update, and once the new checks have passed.
- **A branch can be required to be up to date before it merges,** so that checks that passed on an older base don't let a change through that breaks with a newer one. That is "Require branches to be up to date before merging" in the default branch's ruleset or branch protection rule, beside its required checks. Only the repo's owner, or someone with admin rights on it, can turn it on: hive doesn't. With it on, a pull request with auto-merge on, whose checks passed, falls behind each time another one merges, and the watch brings it up to date with its base, so that its checks run again and GitHub merges it once they pass. It updates only one that is otherwise ready to merge, so a pull request whose checks run or failed, that is blocked for something else, or that waits for you, gets no update and no extra checks after each merge. One that waits for you is yours to update, with GitHub's Update branch button. Where no check is required, there is no such rule, so the watch merges the pull request itself as before.
- **Taking the key out turns nothing off.** A pull request that has auto-merge on already keeps it, until you turn it off on GitHub.

### Your cards in Herdr

[Herdr](https://herdr.dev) is an app for terminals. hive has a layout for it, with your cards, and chats with Claude Code below them, between the sidebar and your terminals.
Link it into Herdr from the checkout of hive that you keep, and switch to it:

```sh
just herdr
herdr-app do layout.switch '{"name":"hive"}'
```

**Herdr's check of the mod, `herdr-app check herdr/mods/hive`, is one of hive's tests,** in the area `herdr`, so a card's agents see it through `hive test herdr`, which runs outside their sandbox, where it hangs. It fails when the check fails or hasn't ended within 60 seconds, and is skipped, with a line that says so, on a machine where `herdr-app` isn't on the PATH, such as CI's Linux. [`herdr/CLAUDE.md`](herdr/CLAUDE.md) tells the agents not to run the check themselves nor leave it to you, and to ask you only when it can't run under `hive test` either.

`just herdr` also links a second layout, **hive-v2**, which is the start of a new one. It starts from Work, with Vibe's sidebar: the word hive, the spaces, and the Tests, Services, Usage and Machines sections, which show and read as they do in Vibe, with no Work block. Its body is Work's: no Agents and no chat, and the row of tabs that Work has, with one tab, **Terminal**, the buttons **Vibe**, **Work** and **V2**, with **V2** lit, and the gear that opens the settings dialog. Under it Herdr's terminals of the space fill the body, and nothing switches the body away from them, as in Work. A space with no tab named Terminal gets one, split into four plain shells, as in Work, once for each space while Herdr runs. It is so whichever of Vibe or Work you chose. The [bottom bar](#your-cards-in-herdr) shows there too, when it is switched on, with its figures from what the sidebar reads, as in Vibe. Switch to it with a click on **V2** at the top right of the row of tabs of hive, and back with a click on Vibe or Work in its own row, which also switches that choice on, as **The layout** below says. `herdr-app do layout.switch '{"name":"hive-v2"}'` and the command above switch too. The rest of this section tells of the layout hive.

The panel is for one repo: that of the terminal you are in, or else of another terminal of the Herdr space, or else of the Herdr space's folder. So when that folder is a [space's folder](#spaces), such as `~/.hive/spaces/acme`, the panel is for the space's one repo with no terminal open in it: it has its cards, its issues and its watch, and Start starts a card in it. Where the space has several repos, or none, or only a link that leads nowhere, the panel says so, as `hive run` does there, in place of "Open a terminal in a repo".

**Agents** lists the cards of the repo that your terminal is in, and looks again every five seconds. Those that need you come first:

- **Stuck:** it failed, or stopped before its step was done. So is one whose start was cut off, and one that has been through all its steps and whose worktree is on no branch. The line under its title says why, and a click shows all of it. A step that stopped at a usage limit, or for want of credit, says so, such as `build stopped at the weekly limit, which resets Mon 6am`, or `build stopped, since the account or API key has no credit left …`.
- **Approve?** and **Asking:** it waits for what you say.
- **See PR:** it has been through all its steps, and its pull request needs you, such as to merge it, or since it was closed without merging.
- **No PR:** it has been through all its steps, but there is no pull request.
- **Working:** a hive is running it. **Stop** stops it. While its step waits for a Claude usage limit to reset, the line under its title says which limit and until when, such as `build, waits for the weekly limit, until Mon 6am`, and is as before once the session goes on or ends. The limit is the `5-hour` or the `weekly` one, or `usage` when Claude Code doesn't say which, and the time reads as in the Usage section.
- **On PR:** it has been through all its steps, and waits on its pull request, such as for its checks.
- **Finished:** its pull request has merged. It is listed until its worktree and branch are gone.

A card whose app, a `command` service, is up on this Mac's tailnet address has **Open app**, which opens it in the browser at the URL that [the step's agent is told of](#bringing-up-a-steps-services). With several, it opens the first in `hive.yaml`'s order, and its tooltip names which. It goes once the stack goes down, whether the run brought it down or the watch did. Herdr takes only an `http://` URL from hive's note, since the agent can write in git's folder too.

The line under a card's title starts with the model of the step it is on, such as `Fable · plan`, when its factory [names one](#setting-a-steps-model). It is the name that the factory has, not what Claude Code makes of it.

Each card has a bar with a box for each of its steps, the one it is on in colour, then how long ago its last step began or ended, and what its steps have cost so far, as Claude Code works it out. A step that [only a label leads to](#starting-at-another-step-by-a-label) has a box only on a card that started there. Search looks in all the words of a card's row. Escape clears it.

Herdr opens on the **Dashboard**, a tab over the side that your terminals are on. The terminal icon at the right end of the row of tabs shows your terminals. Click a card that asks you something to go to its question in the Dashboard. It has all that your cards ask, and you answer there. Each question starts closed, on its card's title and the first line of what it asks, so that you see all that wait at a glance. Click it to open it to its step's brief, with the buttons below, which is often all you need to answer. **Show all** opens it further to the whole of what it asks, with the gate's prompt after it at a gate, and **Show less** goes back to the brief. A question with no brief, such as one from before hive kept briefs, opens straight to the whole of it. Click its title to close it again. A question stays as open as you left it while you are in another repo, and a card's next question starts closed. An open question has:

- **Yes** takes what the step recommends, and **Approve** has the card go on.
- **Send** answers with what you typed, such as what to change.
- **Open a terminal** goes to a tab in its folder, where `hive answer` works too.

An answer runs `hive answer` in a new tab, which stays in the background. The card then shows as working. If the answer can't be sent, the Dashboard says why, and keeps what you typed.

Below the questions, **Also needs you** lists every card that waits for you with no question: **See PR**, **No PR** and **Stuck**, each with its name, title, status and the line that says why. Finished cards aren't listed.

- **Open PR** is on a card whose line names a pull request, and opens it in the browser. It is the one that `hive watch` saw while a watch runs, since the Dashboard asks GitHub nothing.
- **Resume** is on a card that `hive resume` goes on with, which is any that is stuck and whose run can be read. It runs `hive resume` in a new tab in the card's folder, which stays in the background, and the card then shows as working. It can't be sent twice meanwhile. If hive hasn't taken it after about 20 seconds, or it can't be sent, the Dashboard says why, and a card that gets stuck again can be resumed again.

Click a **Stuck** card in Agents to go to it in the Dashboard, where it then comes first. Beside Resume, it has:

- **All that its last step said,** or why that step's session gave no answer, and not only the first line. When the step had a session, `claude --resume <session>` is there too, which opens it from the card's folder.
- **A box and Send,** for what the step is to do differently. Send runs `hive answer` with it in a new tab in the background, as it does for a question, and only one of Send and Resume can be on its way at a time. If it can't be sent, or hive hasn't taken it after about 20 seconds, the Dashboard says why, and keeps what you typed. A card that has been broken down, and waits only for its worktree to be cleared away, has Resume and no box.
- **Open a terminal,** which goes to a shell in the card's folder: that of the card's own tab when it waits at its prompt there, or else a new one.

A card whose run or factory can't be read has only Open a terminal, since there is nothing to resume or answer. One whose start was cut off also has the commands that clear it away, for you to copy.

After the cards, the same list has what `hive watch` says needs you that isn't a card:

- **A machine that can't run the tests,** as **Unreachable**, with why. It is one that [the dispatcher](#running-the-tests-on-other-machines) has or has lost. While no dispatcher runs, there is none.
- **The repo's main folder,** as **Stuck**, when its default branch can't be brought up to date, with why, such as that it is on another branch.

Both are what the watch that runs now saw when it last looked. With no watch running, or before a new one has looked, they don't show. You can answer questions all the same.

The Dashboard's tab says how many questions, other cards, machines and main folders need you, without the cards whose answer or resume is on its way. With nothing, it has no number, and the Dashboard says that nothing needs you. Another space shows the cards of its own repo there, and going to another tab of the same space shows your terminals again.

The **Routines** tab, right after the Dashboard's, starts with a row for each [routine](#routines) that `hive do` lists (`flaky-tests`, `lessons`, `security` and `test-analysis` today), in its order, with what the routine does and **Start**. Where `hive.yaml` on origin's default branch, as last fetched, has `issues`, each routine whose step gives a card also says that it can make a card there and start it, or add to its open issue: "Can make a card in LAB and start it, or add to its open issue." for `issues: LAB`, and "Can make a card on GitHub and start it, or add to its open issue." for `issues: github`, as [Where a routine's card goes](#where-a-routines-card-goes) says. With no `issues` there, or no `hive.yaml`, or one that hive can't use, no row says it. Start does what `hive do <name>` does in a chat: it runs that in the repo's main folder, through your login shell, as Start on an issue runs `hive run`, and the routine then [runs on by itself](#what-a-routine-does-and-keeps), also once Herdr is closed. While `hive do` starts it, the row says "starting…" and Start can't be pressed. Once the routine's agent has started, Start can be pressed again, since two of a routine can run at once, and the routine shows among those that run within about five seconds. When it can't start, as in a repo with no remote called origin, the row says in red what `hive do` said, and Start can be pressed again. When hive can't tell whether it started, as when `hive do` takes more than two minutes, the row says so: look for the routine among those that run before you start it again.

Under those, the tab has a row for each routine that runs on the repo, whether you started it in a terminal, a chat or Start did. The row is there only while the routine runs, and follows within about five seconds. It says:

- **The routine's name,** and since when it runs. Two that run at once have a row each.
- **How many of its runs of the tests have ended.**
- **How many wait for their turn,** behind its own runs or those of your cards. A run that goes on is in neither number. When [the dispatcher](#taking-turns-with-the-tests) can't say which go on, this number is left out.

**Stop** on a row ends that routine, wherever it was started. It interrupts the routine as Ctrl-C does in its terminal, [with what that does to its agent, its tests and its report](#what-a-routine-does-and-keeps). The button can't be pressed again while the routine ends. If it hasn't ended after about 20 seconds, the row says so, and Stop can be pressed again. If it can't be interrupted, the row says why in red. Like Ctrl-C, Stop reaches all that was started together: when one script has started several routines in the background, Stop on any of them ends them all. In a chat, each routine runs apart from the others, so Stop ends only the one.

That row goes once the routine has ended or was killed.

After those, the tab has each routine that ended on the repo, the newest first. These rows stay. One that ended with a report has the routine's name, when it ended, how many of its runs of the tests passed and failed, and what became of its card:

- **The issue that hive made or added a comment to,** by its name, with **Open issue**, which opens it in the browser. When the card of a new issue couldn't be started, it says why.
- **That there was no card to make,** or that the card was only printed, since `hive.yaml` [names no place for it](#where-a-routines-card-goes).
- **Why the card is in no issue,** when hive couldn't put it in one.
- **Why there is no report from the agent,** when it gave none. The report then has only hive's own counts.

Click a row to read the whole report there, and again to put it away. When you have deleted the report, it says that it is gone.

A routine that ended with no report has a row there too, which has nothing to click. It says how many of its runs of the tests had ended by then, and one of these:

- **Stopped,** when Ctrl-C or Stop ended it.
- **Killed,** when anything else did, such as `kill`, or closing its terminal. When hive had no chance to note the end, as with `kill -9` or a restart of the computer, the row says since when the routine ran, and not when it ended or how many runs had.
- **Failed,** with why, such as that the tests can't be run.

The newest 100 are listed, also after Herdr starts again. A routine that ended before hive kept [the record](#what-a-routine-does-and-keeps) of them has no row.

With no routine running or ended, the tab says so, under the routines that can be started. With no repo, or when the cards can't be read, it has no Start and says what the Dashboard says then. Just after you go to another space, Start can't be pressed until the tab shows that space's repo. No routine needs anything from you, so the Routines tab has no number. As on the Dashboard, another space shows its own repo here, and going to another tab of the same space shows your terminals again.

The **Services** tab, right after the Routines tab, has a row for the watch, one for the dispatcher and one for the notifier, each with its own Start or Stop, and under them one list of what the watch and the dispatcher did.

The Watch row says whether a watch runs for the repo, since when, and how long ago it last looked. With no repo, or when the watch can't be read, such as in a space on another computer, it says why and has no button. Otherwise it has one:

- **Start** shows when none runs. It runs `hive watch` in a new tab. The Start further down the sidebar does so too, with the dispatcher if that is off.
- **Stop** shows while one runs, also one outside Herdr. It interrupts the watch as Ctrl-C does, and the watch waits for its sessions to end. If it hasn't ended after about 20 seconds, the row says so, and Stop can be pressed again. A second Stop ends the watch at once, without that wait. So does a Stop in the sidebar after one here. If the watch can't be interrupted, the row says why.

The Dispatcher row says whether [`hive dispatcher`](#taking-turns-with-the-tests) runs on your computer, and since when. It is the same in every space, also in one with no repo. When that can't be read, it says why and has no button. Otherwise it has one:

- **Start** shows when none runs, and the row then says where `hive test` runs the tests meanwhile. It runs `hive dispatcher` in a new tab. The Start further down the sidebar does so too, with the watch if that is off. When every space is on another computer, it is dimmed and the row says why.
- **Stop** shows while one runs, also one outside Herdr. It interrupts the dispatcher as Ctrl-C does, and the dispatcher waits for the tests on your computer to stop. If it hasn't ended after about 20 seconds, or can't be interrupted, the row says so, as the Watch row does.

The Notifier row says whether [`hive notifier`](#telegram-notifications) runs on your computer, and since when, as the Dispatcher row does, and is the same in every space too. Its **Start** runs `hive notifier` in a new tab, and its **Stop** interrupts it as Ctrl-C does. With no bot's token saved, the notifier's tab says how to save one, and the notifier ends.

Each starts or stops only its own service, and none can be pressed again while it is at work, wherever it was pressed.

Under the rows is one list of what both did, the newest first across both, each with its time, or the day too when it wasn't today, and what it is about. Each line starts with the icon of the service that did it, the ones the sidebar's Services section has: the eye for the watch and the queue for the dispatcher. A line is dimmed while its own service is off, so with the watch running and the dispatcher off only the dispatcher's lines are dimmed. With nothing from either, there is no list.

Over the list, a toggle chooses which lines it shows: **Both**, only the **Watch**'s or only the **Dispatcher**'s, so that the dispatcher's many lines don't drown the watch's. The chosen one is drawn lit. Each shows its lines newest first, with their icons and dimming as above. Both is chosen each time Herdr starts, and the choice stays while you go to other tabs and spaces. When the chosen service has done nothing while the other has, the list says so in one dim line, `Nothing from the watch yet.` or `Nothing from the dispatcher yet.` With nothing from either, there is no toggle either.

The watch's lines are about the card, machine or repo, and say:

- **A card it sent back,** and what for, which is a conflict or the checks that failed, with why its branch couldn't be updated first, if that was so.
- **A pull request whose branch it updated,** and for which failed checks.
- **A step it ran that handed off,** and whether it is done, failed or asks you something. Steps that `hive run`, `hive answer` or `hive resume` ran aren't listed.
- **A card it stopped** [since its Linear issue was moved to Canceled](#stopping-a-card-from-linear), as `Stopped from Linear`, or why it couldn't, and why the statuses of the issues couldn't be read.
- **Such a card that goes on** since its issue was moved to Todo, or why it stays stopped though it was.
- **A card it broke down,** and into how many sub-issues, or why it couldn't.
- **A sub-issue of such a card that nothing blocks,** and that it started it, or why not.
- **A pull request that merged,** once its card's worktree and branch are gone.
- **How many closed issues it [archived](#what-the-watch-archives),** by the team's key, or why it couldn't.
- **An issue that a merged one blocked, or a closed one above that,** and that it started it, or why not. So is an issue that couldn't be closed, or whose blocked issues couldn't be read.
- **A parent whose last open sub-issue merged, or was closed since its own did,** and that it was closed for that, or why it couldn't be read or closed.
- **The repo's default branch,** when the main folder got the latest of it.
- **A machine that can't run the tests,** once and not each time the watch looks, and when it can again.
- **The watch itself,** when it started and stopped, and when it starts again because hive's own code has changed. One that was killed has no line for that.

The newest 100 of the watch's lines are kept, in `hive-watch.jsonl` in git's own folder, so they are still there when the watch starts again.

The dispatcher's lines are about a card, by its issue's name when it has one, or the checkout whose tests they were, or a machine, and say:

- **A run of the tests that a machine got,** and which machine.
- **How a run ended,** and on which machine: passed, failed, timed out after 1 hour, or cancelled since its `hive test` had ended. When there is no result, such as when no machine can run the tests, it says why.
- **A run that went back in the queue,** and why, such as that its machine was lost.
- **A machine that takes runs.**
- **A machine that can't run the tests, has vanished or whose worker was stopped,** and why. One that the dispatcher refuses since its token is missing or wrong isn't listed, as anyone on your network can send that. The dispatcher's own terminal has it.
- **The dispatcher itself,** when it started and stopped. When it starts again because hive's own code has changed, it has a line for both. One that was killed has none for that.

The newest 100 of the dispatcher's lines are kept, so they are still there when the dispatcher starts again. When a line can't be written, such as when the disk is full, the dispatcher goes on without it.

The tab is drawn again every 10 seconds while it shows. As on the Dashboard, another space shows its own repo's watch here, and going to another tab of the same space shows your terminals again.

**Stop** is on each **Working** card in Agents. It runs `hive stop` in the card's folder, on the first click and with no confirmation. It is dimmed until that has ended, and can't be pressed again meanwhile. The card then goes to **Stuck**, with Resume, as any stopped card does. When `hive stop` is refused or fails, the card says why in red, in that command's words, and Stop can be pressed again. For a card that `hive watch` is running, it stops that card alone: the watch goes on with its other cards, and no watch runs this one again until you resume or answer it. Stop is dimmed too while an answer or a resume is on its way, since no hive runs the card yet.

Click a card that is running to go to the tab its hive runs in, if that is in Herdr. A click on any other that asks nothing and isn't stuck, such as one on **See PR**, opens a tab in its folder.

The panel closes the tabs called `hive: <card>` that it opened, once nothing runs in them. Something runs in a tab while its foreground process is anything but a shell with no command under it, so a step, or a Claude Code session that you started there, keeps its tab, and so does a shell that runs a script or a command, or has a job in the background. One thing it can't tell from a shell at its prompt is a script that you `source` and that waits for you, so don't leave one in a card's tab. It looks every five seconds, in the space you are in:

- **When a card's worktree has been cleared away,** such as after its pull request merged, its tabs close, since the folder they are in is gone.
- **When the step that an answer started has ended,** the answer's tab closes, unless the card is **Stuck** or still asks the same question, since hive didn't take the answer. The tab then stays, so that you can read why.
- **A new answer reuses the card's idle tab,** in place of opening another: it closes that tab and opens a new one, so a card has one idle tab at most.
- **It never closes the `hive watch` tab,** or a tab with another name, or a tab in another computer's space.

The list of cards starts none itself. **Start** in Block Chains does, as it says below. The list doesn't ask GitHub about pull requests either. `hive watch` does, once a minute, and the line under a card's title says what it last saw, such as that the checks are running or that it is ready to merge. With no watch running, a card that has been through all its steps stays on **On PR**, and may still wait for its checks, or for you to merge it.

**Issues**, the third of the four tabs, lists the open issues of a Linear team: those in triage, the backlog, to do and started. Each row has the issue's identifier, its title and the name of its status, and a click opens the issue in Linear. The tab's count says how many there are, whatever the search finds.

- **Only the space's own issues are listed,** in Block Chains and Dependencies too: those with the label of the repo's space, `Space/<name>`, as the watch goes by, and those with no `Space` label at all, which every space lists. One with another space's label is left out, and so isn't in the count, so that spaces that share a team each see their own. One with no `Space` label has a tag, `no space`, in both tabs, since the watch won't start it from Todo until it has the space's label, which pointing at the tag names. hive puts the label on no issue. When the label can't be told, as with no repo or one in no space or in several, every open issue is listed, and none has the tag.
- **They are grouped by status:** the started ones first, then to do, the backlog and triage. Several statuses of one kind, such as In Progress and In Review, are in the team's own order. In a group, the newest issue is first.
- **A sub-issue is indented under its parent,** in the parent's group, whatever its own status. One whose parent isn't listed, such as a closed one, shows as any other issue.
- **`card` marks an issue that has a card in the repo already,** so that you don't start it twice.
- **The search box is for the list that shows,** of the four tabs Agents, Block Chains, Issues and Dependencies, and keeps its words when you go to another. It finds an issue that has every word in its identifier, its title or its status.

**Block Chains**, the tab between Agents and Issues, lists the same issues by what blocks them, so that you can see what can start now and what has to wait. Its rows are those of Issues, in four sections, one over the other, each with the newest first. A section with no issues isn't there.

- **Ready to start,** at the top, has the issues to start next: those of Unblocked that are in the backlog and have no card in the repo yet. Those are the issues that no merge starts, since the backlog parks them. They are in Unblocked too. Each has **Start**, and the heading has **Start all**.
- **Blocked,** under it, has each issue with a blocker that is listed too, unless it has sub-issues. A blocker with another space's label counts, though it isn't listed itself: the issue that it blocks stays in Blocked, names it, and isn't ready to start.
- **Another space's blocker shows over what it blocks,** in Blocked, when it is the first blocker that the row names and has no sub-issues, so that you can see what holds up your issue and open it in Linear. A tag beside its title names its space, such as `web`, and pointing at it says `Of the space web, not this one`. It is there only as a blocker: it has no row in the other sections, no **Start**, isn't in Issues or the count, and a search keeps it only when it finds an issue that it blocks.
- **Unblocked,** under that, has every other issue without sub-issues: one that nothing blocks, also when it blocks others, and one whose blockers are all closed or in another team.
- **Has sub-issues, never built,** at the bottom, has each issue with a sub-issue that is listed too, whether or not something blocks it. Its rows are dulled, since hive builds the sub-issues and never the issue itself. One whose sub-issues are all closed or in another team is in Blocked or Unblocked, as any other issue.
- **A blocked issue's row names what blocks it,** such as `by LAB-130`. One with several listed blockers names the first of them, in Linear's order, and says how many more there are, such as `by LAB-130 +1`. Point at that to see them all.
- **A blocked issue is indented under the blocker that its row names,** to any depth. One whose named blocker has sub-issues is at the top level, since that blocker is in the last section.
- **The head of a chain is in Blocked too,** over the issues that are indented under it, though nothing blocks it. Its title is semi-bold there and its row names no blocker. It stays in Unblocked, and in Ready to start when it belongs there, since it can start now.
- **Issues that block each other in a loop** are all in Blocked, other than those with sub-issues. With none of those in the loop, the newest is at the top level, with the others under it.
- **A search moves no issue to another section.** A blocked issue whose blocker the search leaves out is at the top level of Blocked, and still names it. The head of a chain isn't in Blocked when the search finds none of the issues right under it. An issue with sub-issues stays in its section when the search leaves them all out.

**Start** is on each row of Ready to start. It runs `hive run` for that issue in the repo's main folder, on the first click and with no confirmation. The card goes through the factory that the repo's [space in hive](#spaces) names, which isn't a space of Herdr's. It then runs on by itself, also once Herdr is closed. A click on the rest of the row still opens the issue in Linear.

- **The row says that it is starting,** and Start can't be clicked again, until the card is in Agents. The row then leaves the section. If no card has come about 20 seconds after `hive run` ended well, Start can be clicked again.
- **When the start fails, the row says why in red,** in the words of `hive run`, such as that the issue is blocked by one in another team, or that the repo is in no space in hive. Start can then be clicked again. `hive run` gets 2 minutes. After that the row says that it couldn't see whether the card started, since it still may have, so look for it in Agents first.
- **Start is dimmed, and says why when you point at it,** with no repo, when the repo's cards couldn't be read, and for a moment after you go to another space, until the panel has read that space's repo.
- **It runs by way of your login shell,** with what that shell's own files set, so `node`, `git`, `claude` and `gh` have to be on the `PATH` there.

**Start all**, in the heading of Ready to start, starts each issue that the section shows, as its own Start does, also with no confirmation. With a search, it starts only those that the search finds. An issue that is starting already isn't started twice.

- **They start one after the other,** in the order shown, and each row says from the click on that it is starting. If you close Herdr meanwhile, those that still wait for their turn aren't started.
- **One that can't start doesn't stop the rest.** Its own row says why. Start all then tries it again, as its own Start does.
- **It is dimmed** while every issue in the section is starting, and when Start is dimmed on the rows, for the reason that it gives when you point at it.

**Dependencies**, the last tab, after Issues, places the same issues as small cards in columns by how many steps they wait for, so that you can see at a glance how far each one is from starting, also one with several blockers. A card has only the issue's identifier and, under it, its status. Pointing at it shows the issue's title, and lights the card, its lines and the cards at their other ends in the theme's accent colour, until the pointer moves off, so that what blocks it and what it blocks stand out. A click opens it in Linear. The tab has no count, and reads the issues as the other two do. When the cards don't fit, the graph scrolls both ways. When the issues can't be read or there are none, it says so as Issues does.

- **The first column, Nothing blocks it, has the issues that nothing listed blocks** but that block another one. Each other issue is in the column one past its deepest blocker, under **Waits for 1 step**, **Waits for 2 steps** and so on. Within a column, the newest is at the top. A blocker that is closed or in another team doesn't count.
- **A line joins each blocker to what it blocks,** from the blocker's right edge into the blocked card's left edge, where it ends in a small square. It is drawn in the theme's dim colour, behind the cards, and only between two cards that show. Each line leaves and comes into a card at a height of its own, and a card grows taller when it has more lines than fit, so no two lines run together, though they may cross. A line that skips a column crosses it under its cards, and one that goes back in a loop goes round below all of them.
- **No relations,** in rows below the graph, has the issues that block nothing and that nothing listed blocks, so that they don't swamp it. Its rows wrap to the panel's width.
- **Issues that block each other in a loop** are all drawn. Going through the issues from the newest, the blocker that closes the loop doesn't count toward the columns.
- **Another space's blocker is a card too,** when it blocks one of the space's own issues. Pointing at it names its space, such as `Of the space web, not this one`.
- **An issue with sub-issues is a card as any other.** Sub-issues don't count as relations.
- **A search moves no card to another column.** It keeps the issues that it finds, and another space's blocker only when it finds an issue that it blocks. A column with none of them isn't there, and the others keep their headings.

The gear at the end of the row of tabs opens the settings, which have four sections. **Linear** has the space's team, and whether your Linear key is set. **Claude** has how hive's agents are billed, which Claude account they work on, your Anthropic API keys and which of them pays in API mode, the usage of every account, and your Anthropic Admin key with the API spend that it reads. **Bottom bar** has the bar along the bottom of the window and its widgets. **Notifications** has a switch for each event that is sent to your phone, the token of hive's bot, the chat it is paired with, and whether the notifier runs, as [Telegram notifications](#telegram-notifications) tells.

- **The settings say which keys are in the macOS keychain,** also with no space open: whether the Linear key is, in the item `hive-linear`, and the Admin key, in `hive-anthropic-admin`, and the names of your API keys. They never show any of a key, and when they can't tell, they say why in red. hive looks each time you open the settings.
- **`LINEAR_API_KEY` goes before the keychain's key,** and the Linear section says so when that is set in the environment that Herdr runs programs with.
- **To set or replace the Linear key,** paste it in the box under **Linear key**, which hides it, and press Enter or **Save**. hive checks it with Linear, also when `LINEAR_API_KEY` is set, and then keeps it in the keychain in place of any before it. When Linear refuses the key or can't be reached, the dialog says so, and the key from before stays. What it says further up about Linear has how the key gets to the keychain, and how to set it from a terminal.
- **To add or replace an Anthropic API key,** type a name for it under **API keys**, such as `work`, paste the key in the box beside it, which hides it too, and press Enter or **Save**. hive keeps it in the keychain item `hive-anthropic/work`, or in `hive-anthropic` for the name `default`, in place of any key of that name, and doesn't check it with Anthropic. The other keys stay. A name has only letters, digits, `.`, `_` or `-`, up to 64 of them. When the name is anything else, what is in the box can't be a key, or the keychain doesn't take it, the dialog says so in red, and the keys from before stay. Saving a key changes neither the choice under **Billing** nor which key is picked. What it says further up about API mode has how to set a key from a terminal.
- **To see your organization's API spend this month,** create an Admin API key in the Claude Console's settings, under Admin keys, paste it in the box under **Admin key**, and press Enter or **Save**. hive keeps it in the keychain item `hive-anthropic-admin`, checks it only as it does an API key, and uses it for nothing but this: no agent gets it, and no message holds it. Once it is set, each time you open the settings and after you save one, the section asks Anthropic's cost endpoint what the organization of the key has spent on the API since 00:00 UTC on the 1st of this month, also outside hive, and shows it under the key, such as "API spend this month: about $12.34, as of 4h ago". The age is how old Anthropic's own figures are, which are typically 4 hours behind and can be 24. Early in a month, before Anthropic has figures for it, it says $0.00 with no age. When Anthropic refuses the key, can't be reached, or gives an answer that can't be read, it says why in red, with no figure. With no Admin key, nothing is asked of Anthropic, and there is no such line.
- **With Billing on API, the spend is that of the [key that pays](#hive), not the organization's,** and the line names it, such as "API spend of work this month: about $12.34, as of 4h ago". hive reads that key from the keychain only to find it among the organization's keys, which it lists with the Admin key: the one whose hint, the start and end of the key that the Claude Console shows too, the key starts and ends with. It then asks the cost endpoint for that key's cost alone, by the key's id. The key itself is never sent to Anthropic, shown or kept. When no key of the organization matches it, more than one does, the picked key isn't in the keychain, or `~/.hive/api-key` can't be read, the line says why in red, and there is no figure: never the organization's in its place. With a monthly credit and its day set, the key's spend is counted from the credit day, and the line reads such as "API spend of work since the credit day: about $12.34, as of 4h ago", since the credit is the organization's, and not the key's.
- **To see how much of your plan's monthly API credit is used,** set it under the Admin key, which has these boxes once it is set. Type the credit in dollars, such as `200`, under **Monthly credit**, and the day of the month on which it arrives, from 1 to 31, under **Credit day**, and press Enter or **Set** for each. hive keeps both in `~/.hive/credit`, and each box shows what is kept there. A credit that isn't a positive number, or a day that isn't a whole number from 1 to 31, is refused, the box says why in red, and the value from before stays. With both set, the spend is counted from 00:00 UTC on the last credit day instead of the 1st, where a day past the end of a short month, such as 31 in February, counts as that month's last day. The line then reads such as "API credit: about $12.34 of $200 used, as of 4h ago". It never shows more used than the credit: once the spend is over it, it reads "API credit: $200 of $200 used, as of 4h ago. The rest is from purchased credits.", since Anthropic spends included credits before purchased ones. Until both are set, the line is the spend this month as above. To clear them, delete `~/.hive/credit`.
- **Only one key is saved at a time.** Until that has ended, every **Save** button is dimmed.
- **Each key that is set can be removed,** with the **Remove** button beside it. A click takes it out of the keychain, under every account name that it is kept there. When the keychain doesn't let it go, the dialog says why in red. Removing the API key that is picked doesn't pick another, so the dialog then says in red that it is missing. A `LINEAR_API_KEY` in the environment stays.

Each space has a team of its own. In the Linear section, type the team's key, such as `LAB`, and press Enter or **Set**. The dialog says when Linear has no team of that key, and then keeps nothing. Leave the box empty for no team. Herdr keeps each space's team when it restarts. A space with no team says how to set one, and nothing else in the panel changes.

Both tabs have all of the team's open issues, however many there are, from one read. The list is read whichever tab shows, so that the count is always there: when the panel starts, every minute after that, and when you go to a space with another team or set another one. A click on either tab reads it too. It isn't read while Herdr's window can't be seen. It uses the Linear key that hive uses, as it says above about Linear. With no key, or when Linear refuses it or can't be reached, the tab says so, as hive does for a card. What the last read found stays below that, until a read works again.

**Billing**, in the Claude section of the same settings, is a choice of **Subscription** or **API** for what hive's agents are billed to. The one that is on is marked, and a click on the other sets it. It is one choice for this computer, whichever space you are in. It covers the agents of cards and routines from their next step on, with no restart of the watch, and not chats. When the choice can't be read or saved, the dialog says why. API needs an Anthropic API key in the macOS keychain. You can add one further down in the section, under **API keys**, which also lists those that are there.

**Agents' account**, right below that, is a choice of the Claude account that hive's agents [work on in Subscription mode](#hive). It has each account that the Usage section last read: the one that `claude` is signed in to, which is on until you choose another, and those of the folders in `~/.hive/accounts`. The one that is on is marked, and a click on another sets it for this computer, from the next agent that starts. hive keeps the choice in `~/.hive/account`. When it can't be read or saved, the dialog says why, and one that can't be saved leaves the choice as it was. When the folder of the account is missing, no agent starts in Subscription mode, and the dialog says so in red, with the command that signs in to it again. You can also choose another account then. This choice is apart from the pick under **Usage**, which is only of the account whose bars the Usage section shows.

**API keys**, right below that, is a choice of the Anthropic API key that hive's agents are [billed to in API mode](#hive). It lists each key in the macOS keychain by name: `default` when the item `hive-anthropic` is there, and the name of each `hive-anthropic/<name>` item, also one that you added from a terminal. The one that `~/.hive/api-key` picks is marked, and a click on another saves its name there, for this computer, from the next agent that starts. The Usage section in the sidebar shows it at once, such as `Agents: API work`. When the pick can't be read or saved, the dialog says why, and one that can't be saved leaves the pick as it was. When the picked key isn't in the keychain, no agent starts in API mode, and the dialog says so in red, naming it, with the command that puts it there. You can also pick another key then. Below the list are the boxes to add a key, and each key has a **Remove** button, as told above. To list the keys, hive reads only the names of the keychain's items, with `security dump-keychain` and no `-d`, and asks for no key, so only names show.

**The layout** is a choice of **Vibe**, **Work** or **V2** for the sidebar and the body beside it. Vibe is the layout this section tells of, and is on until you choose another. V2 is the layout hive-v2. The row of tabs has the choice at its top right, in every layout, so that you can always get back: three buttons, **Vibe**, **Work** and **V2**, just left of the Tests icon in Vibe, and of the gear in Work and in hive-v2. The one that is on is lit, as an icon is while its view shows, V2 while hive-v2 is on, and a click on another switches to it at once, with no restart. A click on the lit one does nothing. Vibe or Work is one choice for this computer, the same in every space, and Herdr keeps it when it restarts. V2 keeps it as it was, and a click on Vibe or Work in hive-v2 switches back to the layout hive with that choice on.

**Bottom bar**, the section of the settings after Claude, has a switch for a bar along the bottom of the whole window, under the sidebar and the body, in Vibe, in Work and in hive-v2. It is off until you switch it on, since in Vibe it repeats what the sidebar shows. A click shows or hides it at once, with no restart, and the choice is kept for this computer, the same in every space, and Herdr keeps it when it restarts. Above that switch is a choice of its **Size**: **Thin**, 30 pixels high with one line of text, which it is until you choose the other, or **Regular**, 52 pixels high, with room for charts and meters. A click resizes the bar at once, and the size is kept as the switch is. Below the switch is one for each of the bar's widgets, with what it shows, and under them how many of the widgets show, such as "4 of 4 widgets show". Each widget is on until you switch it off. The size and the widgets' switches are dimmed while the bar is off, and a click on one then changes nothing. With every widget off, the bar still shows, empty. The widgets are **Services**, **Machines**, **Wi-Fi** and **Usage**, with a thin line between two widgets, but not before Usage. Services is from what the sidebar's Services section reads. At Thin it is a light and a name for the watch, the dispatcher and the notifier, green while it runs and grey while it doesn't. At Regular it has two lines, the watch with when it last looked, such as "Watch · 20s ago", and the dispatcher and the notifier, with "· off" beside one that is off, and beside them the Start or Stop button that the sidebar's Services section has, which does what that one does. Machines has each machine that runs tests, this Mac first, with how busy its processors are and how much of its memory is in use, such as `9% / 57%`, each figure coloured as the grid of [Machines](#your-cards-in-herdr) colours it, and `–` for a machine with no reading yet. At Thin each has a small square in the colour of its CPU figure and a short name: `Mac` for this Mac, or the name you gave it, and another machine's name without the account before its `@` and, when this Mac has a name of its own, without that name's first word, so `john-mini-1` is `mini-1` beside `john-ms-m5m`. At Regular each has its name in full, its figures, a chart of its last readings, and how far its test run has got: how many of its tests have ended of all of them, such as `143/185`, with how long it has run, such as `1m 46s`, over a bar, or `87 so far` while the run hasn't said how many there are, `running tests` when it gives no count, `No tests` while it runs none, `off` while it is [switched off](#running-the-tests-on-other-machines) for test runs and runs none, or `unreachable`. Each machine's tooltip, at both sizes, says what hovering its cell in the sidebar's Machines section says, such as `off · 9m`. One that is switched off keeps its figures and chart as ever. After the machines it says how many runs wait, such as `2 runs wait`. The figures are those that the sidebar's Tests section and grid show, from what they read. Where nothing reads them, the bar reads the other machines itself while it shows Machines, in Work. Wi-Fi is this Mac's, read as the Work sidebar's Wi-Fi cell reads it, with the latency to the internet, every five seconds, only while the bar shows the widget and the window can be seen. The latency's pings, to the internet and to the router, send a few hundred bytes per read, and nothing else that the widget reads sends anything. The bar itself shows only the latency to the internet. Its tooltip has both, such as "Router 3 ms · Internet 18 ms", as the Work cell reads them, with "no answer" or "no gateway" for the router as for the internet, and on Wi-Fi the noise beside the signal, such as "−52 dBm · noise −94 dBm". At Regular the tooltip then has the measured test's whole line. At Thin it is the Wi-Fi icon, "Wi-Fi" and the latency, such as "Wi-Fi · 18 ms". At Regular the icon is bigger, beside the rate of the Mac's link with its router and the latency, such as "866 Mbps · 18 ms", with the signal under it, such as "−52 dBm · click to test". The latency is coloured as the Work cell colours it: orange when it is far above its usual, red with what was lost when packets were lost, such as "18 ms · 33% lost", and "no answer", in red, when none came back. Until its first read ends it is `–`. A click on it then runs one measured test of download and upload, and of the latency when the link is idle and when it is loaded, which uses data, and nothing else runs one. While it runs the widget says "Testing…", and after it what it measured and how long ago, such as "↓976 ↑31 Mbps · 33 ms idle · 104 ms loaded · just now", with the whole line in its tooltip, after the latencies and the signal, when the widget cuts it short, or why it measured nothing, in red. When Wi-Fi is off, the Mac has no Wi-Fi interface or is joined to no network, or the read failed, it says so in place of the link and its latency, as the Work cell does. When the Mac's traffic goes over Ethernet, the widget shows that link in place of the Wi-Fi, as the Work cell does, with an Ethernet icon: at Thin "Ethernet · 18 ms", and at Regular "2500 Mbps · 18 ms" with "Ethernet · click to test" under it, and a click runs the measured test as on Wi-Fi. At Regular, on Wi-Fi and Ethernet alike, the widget's last column has the download and upload in use right now, such as "↓0.7 ↑0.4 Mbps" over "in use", from the byte counters of the interface in use, read as the Work cell reads them. The upload turns orange from 80% of the upload of the last measured test that gave figures, and never before one. At Thin it isn't shown. At the right end of the bar, after a gap, is **Usage**, which has how much of the Claude weekly limit is used, of the account that the sidebar's Usage section shows: the one picked in the settings, under Claude, or else the first, and a pick there shows in the bar at once. At Thin it says "Weekly 56% · Mon 6am", with – when there is no figure. At Regular it is one line with a meter filled to it, orange from 75% and red from 90%, which ends with when the week starts again. With no figures it says why, as the Usage section does, such as "None: signed out, or on an API key." Where no Usage section reads the limits, in Work, the bar reads them itself while Usage shows, every 2 minutes, and at once when Work hides that section, so the settings show those figures too.

The Work sidebar is for work other than hive's cards. It has the word hive and your spaces, as Vibe does, and no Tests, Services, Usage or Machines. At the bottom left is one cell for this Mac, the same one that [Machines](#your-cards-in-herdr) has for it, with its light, name, CPU figure and chart, and memory meter. Beside it, a **Wi-Fi** cell of the same size shows the rate of this Mac's link with its router, such as `866 Mbps`, and the signal with the noise beside it, such as `-52 dBm · noise -94 dBm`, or the signal alone when macOS gives no noise. It reads them about every 5 seconds, while Herdr's window can be seen, with `route -n get default`, `ifconfig` and `netstat -I <interface> -b` on the interface that it names, and `system_profiler SPAirPortDataType -json`, which send nothing over the network. Under the rate are the latencies to the router and to the internet, such as `Router 3 ms · Internet 18 ms`, the averages of `/sbin/ping -c 3 -t 4` to the `gateway:` that `route -n get default` names and to 1.1.1.1, both read at once, at the same time as the link. Those pings send a few hundred bytes per read, and are the only read that sends anything, so the cell uses that little data on a tethered connection. Each latency is orange once it is at least twice its own usual, the median of its last 12 that got an answer, and 20 ms above it, after 3 of those. It is red, with what was lost written beside it, such as `18 ms · 33% lost`, when any packet was lost, and says `no answer`, in red, when none came back. The router's says `no gateway`, in red, when the default route names none. When the read fails, it says why, in red, in place of both. It is never the figure before. A line too long for the cell, as these two are at the sidebar's default width, is cut short, with the whole of it in its tooltip. Under the rate, latencies and signal, the cell shows the download and upload in use right now, such as `↓0.7 ↑0.4 Mbps in use`, from the byte counters that netstat gives in two reads in a row. Until there are two such reads of the same interface, and after a read with no counters, a failed read, or counters lower than the last, as after a reset, it shows `– in use`, never an old figure. The upload turns orange from 80% of the upload of the last measured test that gave figures, and never before one. When the default route goes over an interface with an active wired link, the cell shows that in place of the Wi-Fi: titled **Ethernet**, with the link's rate, such as `2500 Mbps`, no signal, and the note `Wired link with the router`, and the Wi-Fi isn't read, so a Wi-Fi that is joined to no network shows no problem then. Otherwise, as with a VPN's `utun` or no default route, it shows the Wi-Fi. With Wi-Fi off, or no Wi-Fi interface, it says which, and when a read fails, or Wi-Fi is on but joined to no network, it says why. In each of those it shows dashes, never the last figures. A click on the Wi-Fi cell runs one measured test of download and upload with macOS's `networkQuality -c`, which takes about 20 seconds and does use data. While it runs, the cell says `Testing…`, and another click starts no second test. Then it shows what it measured, such as `↓976 ↑31 Mbps · 33 ms idle · 104 ms loaded`, and how long ago: `just now`, then `1m ago` and so on, with the whole line in its tooltip. Idle is the latency before the test loads the link, `base_rtt`, and loaded is the latency while it does, from `responsiveness`, which is in round trips per minute. When the test gives no figure for either, the line leaves that one out. When the test fails, gives no figures or takes more than 90 seconds, the cell says why, in red, in place of the earlier figures. Nothing else ever runs a test: no timer, no start of Herdr and no redraw, so the cell uses no more than its pings on a tethered connection unless you click. A narrow sidebar has this Mac's row alone. When Work shows a space that has no tab named **Terminal**, it opens one there, in the space's folder, or your home folder when the space has none, split two by two into four plain shells. Nothing is started in them, not Claude Code either. This is the same for a space on another computer. It happens once for each space while Herdr runs: going to another space and back, or to Vibe and back, opens no more, and a pane or the tab that you close stays closed until Herdr restarts. Vibe opens none. While Work is on, the panel no longer reads the usage of your Claude accounts, or how busy the other machines are unless the bottom bar shows its Machines widget. It still reads how the machines stand, for the cell's light and the pixel hive.

The Work body has no Agents and no chat. The row of tabs runs across the whole width to the right of the sidebar, with one tab, **Terminal**, then the buttons **Vibe**, **Work** and **V2**, with Work lit, and the gear at its end, which opens the settings. It has no Dashboard, Routines, Services, Machines or Factories tab, and no Tests, Terminals or Hive icon. Under it, Herdr's terminals of the space you are in fill the body, with Herdr's own tabs over them. Nothing switches the body away from them while Work is on: a click on the word hive, a card that asks something, and every other way to the Dashboard or another view does nothing. Back in Vibe, Agents, the chat and the whole row are there again, and the terminals stay the view that shows until you pick another.

**Chat**, below Agents, is for talking to Claude Code about the space you are in. A chat is plain Claude Code in the space's folder, in auto mode, with a short prompt from hive added. It is no card, and hive doesn't watch it.

The prompt has the chat ask you before it creates a Linear card, or starts work on one, such as with `hive run`. It says what the card asks for, and waits for your yes, for each card anew. When you ask for a named card yourself, that is your yes. It also asks before it runs a [routine](#routines) that can make a card and start it, unless you asked for that routine by name.

The prompt also has the chat check the team's open issues, before it proposes a card, for any that the card has to wait for, or that have to wait for it. The proposal says which issue blocks which, or that there are none, so your yes covers that too. The chat sets those relations in Linear when it creates the card, and its reply says which ones it set, and any that it couldn't set. For a card that you ask for yourself, it sets what it finds without asking again.

When the chat proposes several cards together, it gives the order between them in the same way: the proposal says which card blocks which, or that none of them waits for another. It sets each of these relations once both of its cards exist, and names it in its reply with the others. If you say yes to only some of the cards, the reply also says which relations it left out.

Before it proposes a card, the chat also closes the gaps that would make the card's plan step stop to ask you. It checks that each command, file and feature that the card names is on the repo's default branch, after `git fetch origin`, and otherwise makes the card blocked by the issue that adds it, or changes the card. It checks that each Done when item, and how it is proven, fits the repo's `CLAUDE.md` and what each stage prompt of the space's factory lets that step do, such as a reviewer that may run no tests. And it checks that the card gives every threshold, limit and wording that it needs. The proposal says what it checked and what it fixed. When a card would parse the output of a command that the card's agents can't run in their sandbox, such as `networkQuality`, `ping` or `netstat`, the chat runs it on the Mac and pastes one real output into the card, with private values such as a MAC address, a host name or an IPv6 prefix replaced by stand-ins of the same width. When a card needs something changed outside its worktree first, such as the space's design link or a saved design, the chat proposes that change and makes it itself, with `hive space design` or `hive design` and `hive design saved`, before it makes the card, so the card holds no step for you to do first.

A card that another one blocks is never in Todo without that relation, since the watch could start it at once. The chat makes the blocker first, and then the card with the relation set from the start. Where it can't do that, it makes the card in the backlog, sets the relation, and then moves the card to Todo.

The chat always sets the status of a card that it makes, and never leaves it to the team's default. It makes the card in Todo, the team's first status of Linear's type `unstarted`, unless you say that you don't want it started now: then it makes it in the backlog. The proposal says which status, and that Todo starts the card, so your one yes covers both making it and starting it. Before it proposes a card in Todo, the chat runs [`hive watching`](#watching-the-cards). When a watch runs that starts the Todo issues of the card's team, the chat gives the card the label that `hive watching` names, such as `Space/hive`, and the watch starts it on its next pass, within about a minute, and the chat doesn't run `hive run`. When the chat can't set that label, it says so in its reply and starts the card with `hive run`. When none runs, the watch starts no issue by its status, or it starts those of another team, the proposal says so, and after your yes the chat starts the card with `hive run`. When the watch starts none since hive can't tell the factory from the repo's [space](#spaces), `hive run` wouldn't either, so the proposal says that, and the chat asks you how to put the space right. A card that [links a design of its own](#designs-on-claudeai) is made in the backlog, so that the watch doesn't start it before the chat has saved the design's files with `hive design card`. Only then does the chat start it, by moving it to Todo with the space's label when the watch starts that team's Todo issues, or else with `hive run`. A card whose only design links are to [the prototypes doc that the repo or its space names](#designs-that-a-space-or-a-repo-names), as an artboard of it, is not such a card: hive copies that doc into the worktree itself, so the chat makes it in Todo with the space's label, as any other card.

A card that asks a question instead of asking for a change, such as how something works, which way to go, or whether something is wrong, gets the label `research` of the label group `Flow` from the chat, so that it [starts at research](#the-default-factory). The proposal says so, and your yes covers that too. The chat sets the label as it creates the card, and not after, since the watch may start a card in Todo at once, and goes by the labels that the issue has then. When neither the team nor the whole workspace has that label, the chat makes neither the label nor the group, and the proposal says that the label is missing and that the card would start at plan. For a card that you ask for yourself, it sets the label without asking again, and its reply says that it did, or that the label is missing. Such a card always gets an issue: the chat doesn't start it with `hive run` and its text, since a card that is only text has no label.

The prompt also has the chat change a space in `~/.hive/spaces` only with [`hive space`](#spaces): `new`, `factory`, `repo`, `design`, `rename` and `remove`, and never by editing the space's `hive.yaml` or links by hand. The one exception is the files of [the designs that the space names](#designs-that-a-space-or-a-repo-names): the chat saves them into the space's `design/` folder that `hive design` prints, as `~/.hive/spaces/acme/design/system/`, and writes nothing else there, leaving `saved.json` to `hive design saved`. It reads the spaces with `hive factories`. For each change, it first runs the command with `--dry-run`, shows you the command and what would change, such as the `-` and `+` lines of `hive.yaml`, and waits for your yes. A direct request for one named change is that yes, but no yes to another. It asks only what it can't work out. For a new space, it takes the name from the repo's main folder, offers hive's factories from `hive factories`, asks for nothing that the repo's own `hive.yaml` says, such as its team, and proposes `hive space new <name> --repo <main folder> --factory <factory> --dry-run` before it makes it. It says what else the change touches, from what the command prints: that cards under way keep their factory, for a rename how many open issues have the old label and that `--label` renames it too, and that a running `hive watch` has to be started again. When hive refuses, it tells you why in hive's words, with the ways round it, and says that nothing was changed: for a second repo, a new space for it, or `hive space repo` to put it in place of the one there. After a change it says what was written, and when you ask, takes it back with the command that sets what was there before. A removal can't be taken back that way, so its proposal says so. A chat that **Fix in chat** on the Factories tab, below, started has hive's reason why no card of the space starts as its first message: it asks at once for what is missing, such as which repo the space is for, and then fixes it with `hive space` in the same way, with `--dry-run` first. A chat that **New space…** on that tab started has `I want to make a new hive space.` as its first message, and proposes such a `hive space new` for the repo of its folder at once.

All of this is an instruction: hive doesn't block the chat from creating or starting a card without your yes, and doesn't check that the relations or the label are right.

The prompt is [`herdr/mods/hive/chat.md`](herdr/mods/hive/chat.md), in the checkout that the panel is linked from. Edit it there, and the next chat you start has the change.

A chat that starts in a [space's](#spaces) folder is also told, after that prompt, the space's name and folder, and its one repo's name and main folder. So it reads and changes the code there, and runs `hive` in the space's folder, where hive's commands act on that repo. In a space that has several repos, none, or a link that leads nowhere, the chat is told hive's message of why it can't work from there, which names the repos, and it tells you that. A chat in a folder that is no space's is told nothing of this, and neither is one whose space couldn't be read as it started, within 10 seconds. With the file empty or gone, a chat has no prompt from hive but that line, if it has one. Since a chat is plain Claude Code in the space's folder, it also reads [the space's own `CLAUDE.md`](#spaces) there by itself, as Claude Code reads any folder's.

- **Start a chat** opens the first one. `+` adds another, beside it.
- **Each chat is called after what it is about,** once Claude Code has a name for that. An orange dot says that one needs you.
- **× ends a chat,** and so does `/exit` in it.
- **A card that a chat started runs on when the chat is closed.** In a chat, `hive run`, `hive answer` and `hive resume` end as soon as the card's first step starts, and the run goes on by itself. So does the card that [a routine](#where-a-routines-card-goes) starts, in a chat or not. The chat isn't told when the run stops or asks something, but the Dashboard shows it. A card that can't start says why in the chat, as it does in a terminal. To stop such a card, use Stop in Agents, or `hive stop` in its worktree, since it has no terminal for Ctrl-C.
- **What such a run prints is in a file,** `hive-output.txt` in git's own folder for the card's worktree, and the command prints where that is. The next `hive answer` or `hive resume` from a chat that starts a step replaces it, and so does `hive watch` when it runs the card. It goes when the worktree does. When the card is [broken down](#breaking-a-card-down), the file is kept as `hive-output-<card>.txt` in the repo's `.git` folder, since it says which sub-issues were started and why one couldn't be. The command prints that path too. Nothing clears these files away.
- **A [routine](#routines) that a chat started runs on too.** In a chat, `hive do` ends as soon as the routine's agent has started, and prints two things: [the file](#what-a-routine-does-and-keeps) that the rest of its output goes to, and the `kill` command that stops the routine. The Routines tab has a row for the routine while it runs, whose Stop ends it too. The chat isn't told when the routine is done. One that ended with a report then has a row there that says how it ended, with its report and what became of its card. One that was stopped, was killed or failed with no report has a row that says so. The Dashboard also shows the card that the routine starts. When no agent can start, `hive do` says why in the chat, as it does in a terminal.
- **To start Linear cards from a chat,** save your key in the keychain first, as it says above about Linear.

Each space has its own chats, and shows the one you picked there last. They go on when you close Herdr's window, but not after a restart of the computer: `/resume` in a new chat gets an old one back. Claude Code asks once whether you trust a folder that it hasn't been in before. A space on another computer has no chats.

The chat blinks when you go to another tab or space. Herdr would have you type in the chat from then on, and that is how hive gives the keyboard back to where you went.

A new version of the panel shows by itself within seconds of a pull in that checkout, which `hive watch` does for you while it runs for hive's own repo.

In the sidebar, below your spaces, **Tests** has a row for your own computer, as `this Mac` or by [the name you gave it](#running-the-tests-on-other-machines), and for each of the other machines that run your tests. While [a dispatcher](#taking-turns-with-the-tests) runs on your computer, those are [its workers](#running-the-tests-on-other-machines), by name. One that starts shows by itself, and one that is stopped with Ctrl-C goes. With no dispatcher, there is only the row of your own computer, and below it how to have other machines run tests:

- **At the top** it says how many are busy, and how many runs are in the queue.
- **A machine that runs tests** shows the card and its step, or the folder when you ran `hive test` yourself, with a bar for how many tests have ended. The bar is striped while hive doesn't know [how many there are](#how-far-the-tests-are). When a [routine](#routines) has runs on several machines at once, each has its own count. While a [dispatcher](#taking-turns-with-the-tests) runs, a dim tag after the card says which of the tests the run is of: its shard, such as `2/4`, for a run of all the tests [in shards](#taking-turns-with-the-tests), or its areas, such as `tests herdr`, cut to 11 characters and `…` when they are longer than 12. A run of all the tests as one has no tag, and so has a run on a dispatcher that still runs an older hive, which doesn't say. Point at the row, or at its light while the sidebar is narrow, to see it in full, such as `a-card · build, shard 2 of 4 of all the tests, in /code/a-card`, `a-card · build, the areas tests herdr, in /code/a-card` or `a-card · build, all the tests, in /code/a-card`.
- **One that can't be reached** has a dulled bar. Point at it to see why. So does a worker that can't take runs, such as when `just` isn't installed there. A worker that has vanished stays in the list until it is back or the dispatcher is stopped.
- **One that is [switched off](#running-the-tests-on-other-machines)** for test runs says `off` in place of `idle`, in dim text, with the hollow light and the empty bar of an idle one. Point at it to see `switched off for test runs`. It isn't counted as out of reach, also while its worker has gone. One that is off and still has a run shows that run until it ends. The Machines section, the Machines tab and the bottom bar say `off` for it too, and the Machines tab has a switch for it.
- **The time** is how long the run has gone on, or how long the machine has been idle or out of reach.

When the dispatcher can't say how its machines stand, the section says why in place of the rows. A machine that the dispatcher refuses, since its token is missing or wrong, shows only in the dispatcher's own terminal.

**Click the word hive** at the top of the sidebar to see the same machines as a pixel hive, over the side that your terminals are on. The row at the top of that side has the tabs **Dashboard**, **Routines**, **Services**, **Machines** and **Factories**, and at its right end four icons: a report, which shows the Tests view, a terminal, which shows your terminals, a bee, which shows the pixel hive too, and the cog, which opens the settings. The report, the terminal and the bee are each lit while their view shows. The hive is your own computer, and the three minis around it are the first three others. There are four kinds of bee:

- **A calm bee around the hive is a card that is working,** in the repo you are in. There is one for each card with the status **Working**, and it flies in a smooth loop.
- **An agitated bee around the hive is a card that waits for your answer,** in the repo you are in. There is one for each card with the status **Asking** or **Approve?**. It is a little flushed, with a furrowed brow, and wobbles on its loop. Once you answer the card, a calm bee takes its place.
- **A furious bee around the hive is a card that is stuck,** in the repo you are in. There is one for each card with the status **Stuck**. It is red in the face, with angry brows and a puff of steam, and flies in a zigzag. Once you resume the card or answer it, a calm bee takes its place.
- **A bee that flies to a mini is a test run that went there.** The bees and the path to a mini show while it runs tests. One that can't be reached is dark.

Up to 8 bees fly around the hive. With more cards than that, the furious bees show first, then the agitated ones, then the calm ones. They follow the cards within 5 seconds, which is how often the panel reads them.

The hive sleeps only while no card is working, stuck or waiting for your answer and none of the machines runs tests.

It never opens by itself. The terminal icon closes it, and so does a second click on the word, or going to another of Herdr's tabs or spaces. Your terminals go on under it, but get nothing that you type until then.

The small number under the word is the version of the hive that the panel is linked from, as its `package.json` has it.

The line to its left is where the test runs stand, also in the Work layout, which has no Tests section. A small bee with its wings up stands on it for each machine that runs tests, and then a bee with its wings flat for each run that waits in the dispatcher's queue. With none running or waiting, or while that isn't known, the line is bare. With more runs than it has room for, it shows as many as fit, the running ones first. With no version known, the line is as wide as the word.

The **Tests** view, which the report at the right end of the row of tabs opens, says when each machine ran tests and how much processor time they used, in all your repos. The sidebar's Tests says what runs now. It reads the runs as you open it, and every 5 seconds while it shows:

- **The chart of the last 24 hours** has a bar for each half hour, up to now, with the minutes that each machine ran tests stacked in its colour, and this Mac at the bottom. The key above it has the colours. Point at a bar to see its times, such as `10:07 to 10:37 · 28m · This Mac 19m · mini-1 9m`.
- **The chart of the last 5 days** is the same with a bar for each 2½ hours, and a scale of its own. Below it are `5d ago` to `now`, each with its day, such as `Thu`. A bar also says the day that it starts on, such as `Mon 09:37 to 12:07 · 2h 30m · This Mac 1h 40m · mini-1 50m`. It is to the right of the first one, or below it when there isn't room for 340 pixels each.
- **In both charts:**
  - A run counts in each bar that it went on in, for as long as it did there. Runs that go on at once add up, also on one machine, so a bar of half an hour can have more than 30 minutes.
  - A run is there once it has ended. One that was stopped never is.
  - Where a chart starts before the first run that was counted, it says so if there is room, such as `nothing counted before 14 Dec`.
- **The total** is in [vCPU-hours](#what-the-tests-use), since the day of the first run that was counted. Beside it are how many runs that is over, and what as much would cost to rent, such as `over 170 runs, $0.24 to rent`.
- **A row for each machine that has run tests,** with yours first, then the other machines that the sidebar's Tests has, in its order, then any others. The bar is full for the machine with the highest total. After it are the machine's total, its last 24 hours, its runs, and how many seconds of processor time a run took on average.
- **Test runs** lists the last 15 runs, the newest first, and says how many of all there are and how many of them all waited 3 seconds or more, such as `the last 15 of 170, 6 waited for a machine`. In a narrow tab, the list scrolls sideways. Each run has:
  - When it ended, in your local time.
  - The ID and title of the card whose step ran it. A card that didn't come from an issue has no ID. A run by hand has its repo instead, also in a card's worktree.
  - Its machine, in the colour that it has above.
  - How long it waited for that machine, in bold from 3 seconds. A shorter wait is grey, since that is what it takes to hand the run in and have a free machine take it.
  - How long it took without that wait, and its seconds of processor time.
  - How many tests ended, or a dash when the tests [don't report it](#how-far-the-tests-are).
  - `passed` with a filled light, or `failed` with an empty one.

  A run from before hive kept all this has its repo, and a dash for its wait, its tests and its result. It doesn't count as one that waited.

Once you [name your own computer](#running-the-tests-on-other-machines) in `~/.hive/name`, the tab has that name in place of `This Mac`, for all its runs, also those from before.

It goes by the file that `hive compute` does. Before the first run is counted it says that there is none, and when the file can't be read it says why. Going to another of Herdr's tabs shows your terminals again.

The **Machines** tab has a card for this Mac, with all its readings and what needs doing, and after it one for each of the other machines that run your tests: the workers of [the dispatcher](#running-the-tests-on-other-machines), by name. With no dispatcher, there is only this Mac's. This Mac is read every 5 seconds, also while another tab shows, and the others every 15. Each needs to be a Mac:

- **The head** has a light, `This Mac` or [the name you gave it](#running-the-tests-on-other-machines), and a verdict: `all fine`, `N to watch`, or `N to do`. N is the readings past a limit, and a ready update. It is `to do` when a reading is past its critical limit, and `to watch` otherwise. When nothing is past a limit but a reading couldn't be taken, it says `can't tell`. The tab says the sum of N over all the cards, in red when any has something to do and in orange otherwise, and nothing at 0.
- **The line under it** says how many cards are working in the repo you are in, such as `3 agents working`, and `running tests` while this Mac runs tests, or `idle`. While this Mac is [switched off](#running-the-tests-on-other-machines) for test runs and does neither, it says `off` and for how long, such as `off · 9m`.
- **The On / Off switch** is at the right of the head, on every card, while a dispatcher runs on this Mac. The one lit says whether the machine is on or off for test runs, also while it still has a run. A click on the other does what `hive machine on` or `hive machine off` does, with the name that Tests has. While the click is under way the pair is dimmed and takes no other, and the card shows the new state once Tests has read it again, within a few seconds. When it fails, the card says why in red under the line under its head. With no dispatcher, no card has the switch.
- **The tags** are the chip, the processor cores, the GPU's cores, the memory and the size of the disk. While a dispatcher runs on this Mac, the first tag is the machine's [tier](#running-the-tests-on-other-machines), such as `tier 2`, which is `tier 1` until `hive machine tier` sets another. The lower the tier, the sooner the machine gets a run. Every card has it then: busy, idle, off or unreachable, and also one that SSH can't read. With no dispatcher, no card has it.
- **Five readings** each have a figure, what it is out of, and a meter:
  - **CPU** and **GPU** are in percent, on that many cores.
  - **MEM** is the memory in use, as the grid of Machines in the sidebar counts it, in GB of all of it.
  - **SWAP** is the swap in use, in GB, of what macOS has set aside for it.
  - **DISK** is how much of the volume that holds your files is used, with how much is free of its size.
- **The meters have a tick at 75% and 90%.** A reading from 75% is orange, and from 90% red, in its figure and its meter. SWAP has no limits.
- **The last line** says the version of macOS and how long the Mac has been up, such as `macOS 27.2.1 · up 7h 53m`. When an update is ready it says which, such as `macOS 27.1 · 27.2.1 ready · up 23d`, in orange.
- **A reading that can't be taken** says why in place of what it is out of, with a dash for its figure and an empty meter. The others still show. It is never the last figure that was read.

The cards of the other machines have the same parts as this Mac's, with the same limits and the same verdicts. These differ:

- **The head** has the machine's name, without the user in front, as in `mini-1` for `you@mini-1`.
- **The line under it** says what **Tests** says of the machine, and for how long, such as `add-a-json-flag · build · 4m`, `idle · 9m`, or `off · 9m` while it is switched off for test runs and has no run. The dispatcher says whether a machine can be reached, and not SSH.
- **A machine that is switched off** has the hollow light of an idle one, and its readings and verdict go on as ever. It isn't unreachable, also while its worker has gone, and isn't counted in the tab as one.
- **A worker that has vanished or can't take runs** says `unreachable` in red, and for how long. Point at that line to see why. It counts as one in the tab, also when SSH can still read it. Its readings then show as they are. Your own card does the same when the dispatcher's own worker can't run tests.
- **A worker that SSH can't read** still says what it runs, and its verdict is `can't tell`. Point at the line under its name to see why. Its last readings stay, in grey, with a dash for CPU and GPU, and its last line says when they were taken, such as `macOS 27.2.1, as of 11:51`. One that SSH hasn't read since Herdr started has no figures.

hive takes all the readings of a machine over one SSH connection, by the machine's name, with only what macOS ships, so nothing of hive is needed there for that. A machine that gives no answer in 12 seconds counts as one that can't be read until it does.

The **Factories** tab, after Machines, shows what [`hive factories`](#spaces) says: a group for each space in `~/.hive/spaces`, the space of the repo you are in first and the rest by name. Each group has the space's name and folder, then the factory that its cards go through in hive's words, such as `Uses hive's factory default`, or, in red, why no card of the space starts. Below that are the space's own factories and then hive's, each marked as the space's or hive's. The one in use has a dot and says `in use`, and one of hive's that a factory of the space's own of the same name hides says so. A factory that can't be used says so in red, with each of its problems below it, and the rest of the tab still shows. With no spaces it says `There are no spaces in ~/.hive/spaces.`, and when the list can't be read it says why.

Each group also has **Change…**, which starts a chat, as the Chat section above does, in the space's folder, `~/.hive/spaces/<name>`, also for a space that isn't the one you are in. The chat is told of that space, as one started in that folder is, and it shows, picked, in the Chat section of the Herdr space you are in. Ask it for what you want changed, such as another factory, and it changes the space with `hive space`, after your yes, as the part on the Chat section says. The tab itself writes nothing, and shows the change once its next read of the list has it. A space whose group says in red why no card of it starts has **Fix in chat** in place of Change…. It starts the chat in the same way, with that reason, just as the group shows it, as the chat's first message, so the chat asks at once for what is missing, such as which repo the space is for, and fixes it with `hive space` after your yes. Below the groups, and also when there are no spaces or the list can't be read, **New space…** starts a chat in the same way in the folder of the Herdr space you are in, with `I want to make a new hive space.` as its first message. The chat names the space after the repo's folder, offers hive's factories, and proposes `hive space new` with `--dry-run` before it makes the space after your yes, as the part on the Chat section says. The tab lists the new space once its next read has it. When the Herdr space you are in is on another computer, Change…, Fix in chat and New space… are dimmed, say `Chats run only on this computer, and this space is on another one.` when you point at them, and start nothing. With no Herdr space open, they are dimmed with `Open a space to chat in it.` When a chat can't start, the tab says `Couldn't start a chat:` and why, in red below the groups.

Below the groups and New space…, the tab draws the factory that the space of the repo you are in uses as a flowchart, made only from its graph in the list, so it can't differ from what runs the cards. A click on any factory of any space draws that one in its place, such as a space's own `small` that it doesn't use yet, before you name it in the space's `hive.yaml`. The factory is told apart by its folder, so a space's own `default` and hive's are two, and each row of the one drawn is lit. A click on one that can't be used has its problems where the chart was. The tab keeps drawing the one clicked as it reads the list again, and once its folder is no longer in the list, it draws the one in use again. Each step is a box, in a column by its longest distance from the start mark on the left, counting only edges that go forwards, with the end mark in the column after the last step. A box has the step's name, its agent with `main session` or `fresh session`, its model, and badges for `web`, for `push: false` and for the cards it gives, as `card Flow/research`. A step with gates has a diamond, with their names when you point at it, each with its label after it when it asks only a card with one, as `approve-plan (Flow/approve-plan)`. Each way in is an arrow from the start mark, with its label, as `Flow/research`, and each edge forwards is an arrow with its `when`: straight to the next column, or curving over the boxes when it skips columns, as research to the end does. An edge back, as review to build, curves under the boxes in a quieter colour, with its `when`, each in a lane of its own. When a step has an edge back to itself, or the edges back would need more than 3 lanes, they are chips on their steps instead, as `back to build: Something must be fixed.` When that factory can't be used, its problems are where the chart would be. When the tab can't tell which space you are in, or that space uses no factory, it says `Click a factory to draw it`. Each running card of the repo you are in is on the box of the step it is at, when its run goes through the factory drawn, told apart by the factory's folder: its issue's name, such as `LAB-12`, or else its worktree's, in the colour that its status has in the Agents rows, so red when it is Stuck, the waiting colour when it is Asking or Approve?, and the working colour when it is Working. Pointing at one gives its title and status, and a click on it does what a click on its row in the Agents list does: one that asks something, or is Stuck, opens in the Dashboard, and any other goes to its tab, or opens one in its folder. A step shows its first 2 cards, in the Dashboard's order, and then `+N` for the N more, which names them when you point at it. A card moves to the next box once its step changes. A card whose factory is another folder, as `hive run <folder> <card>` can give it, is on no chart, and nor is one with no run, or one past all its steps, such as On PR. Only when the factory drawn has cards on it are its boxes a row taller for them, so one with none is drawn as before. By the same rule, each factory in the list has beside its name how many running cards go through it, so you can see which have work in them without drawing each, and one with none has no count. The chart scrolls sideways when it is wider than the tab. It reads the list as you open it, and every 5 seconds while it shows. Besides Change…, Fix in chat and New space…, which only start a chat, it only shows: nothing in it changes a space or a factory. Going to another of Herdr's tabs shows your terminals again.

Further down, **Services** has an icon for each of three services, and one button for all of them. The eye is `hive watch` for that repo. The lines in a queue are [`hive dispatcher`](#taking-turns-with-the-tests), of which your computer has one, so it is the same in every space, also in one with no repo. The bell is [`hive notifier`](#telegram-notifications), of which your computer has one too. With the sidebar folded, there are only the three icons, one above the other.

An icon is green while its service runs, yellow while it starts, and grey while it is off or can't be started from here. It is red when the panel can't read whether it runs. Hover an icon for more: since when it runs, what waits until it does, or why it can't be started or read.

- **Start** runs each of the watch, the dispatcher and the notifier that is off in a new tab of its own, called `hive watch`, `hive dispatcher` or `hive notifier`, with the hive that the panel is linked from. The tabs of the dispatcher and the notifier open in the space you are in, or in another one when that space is on another computer. The button says Start also while only some of them run, and then starts the others. The notifier is for those who use Telegram, so once the watch and the dispatcher run, a notifier that is off is left to the Notifier row of the **Services** tab.
- **Stop** shows once all that can be started here runs, but for the notifier, which may be off. It interrupts each of them that runs as Ctrl-C does, on the first click and with no confirmation, also one outside Herdr. A step that the watch was running stops too, and the next watch runs it again. So do the tests that your computer runs for the dispatcher, and each `hive test` then [waits until the dispatcher runs again](#when-the-dispatcher-stops). A dispatcher that [starts by itself](#a-dispatcher-that-starts-by-itself) then stays off until the next login or until you start it. The tabs stay, with a shell.

After a press, the button is dimmed until each service has started or ended. A Start that brought up nothing can be pressed again after 10 seconds, and a Stop that couldn't interrupt anything at once. The button is dimmed too when there is nothing to start or stop. The watch can't be started in a space with no repo or in one on another computer, and the dispatcher and the notifier can't when all your spaces are on another computer. When a service couldn't be interrupted and the button says Start by then, stop it in its own row of the **Services** tab.

They go on when you close Herdr's window, since Herdr keeps its terminals running. After a restart of the computer, each comes back only when you installed it, [the watch](#a-watch-that-starts-at-login), [the dispatcher](#a-dispatcher-that-starts-by-itself) or [the notifier](#telegram-notifications).

**Usage** says how much of your Claude subscription's weekly limit for all models is used, and when the week starts again. Its bar is orange from 75%, and red from 90%.

- **It has the email of the account that `claude` is signed in to,** which hive's agents work on in [Subscription mode](#hive) unless you choose another one under **Agents' account** in the settings, and counts all that the account is used for, on any computer. The panel asks Claude Code every two minutes, as `/usage` does, which takes no tokens.
- **It says how hive's agents are billed:** in API mode `Agents: API` and the name of the [key that pays](#hive), such as `Agents: API default` or `Agents: API work`, cut to fit, with the whole name and its keychain item in the tooltip. It never shows the key itself. It reads `Agents: API` until the name is first read. A pick under **API keys** in the settings shows at once, and a change to `~/.hive/api-key` made in another way within two minutes. When the keychain has no item for the picked key, the section says so in red, such as `Agents: API work missing`, with the command that puts it there in the tooltip. When that file can't be read or holds something other than a name, the section says `Key not known` in red. In Subscription mode it says `Agents: ` and the email of the account that they work on, which can be another one than the bars are of. It has the name of the account's folder when Claude Code gives no email, and is cut to fit, with the whole of it in the tooltip. When the sidebar is narrow, only the tooltip says it. It reads `Agents: subscription` until the accounts are first read, and when Claude Code gives no email for the account that `claude` is signed in to. In API mode the bars are no longer about hive's agents, and still show, since chats use the subscription. A choice under **Billing** or **Agents' account** in the settings shows at once, and a change to `~/.hive/billing` or `~/.hive/account` made in another way within two minutes. When the folder of the account is missing, the section says so in red, such as `Agents: second missing`, with the command that signs in to it in the tooltip. When one of those files can't be read, or holds something else, the section says `Billing not known` or `Account not known`, and the settings say why.
- **In API mode, it has that key's own API spend this month beside `Agents: API` and the key's name,** such as `$12.34`, once you have saved an Admin key in the settings, under **Claude**. Its tooltip, and the section's tooltip when the sidebar is narrow, has the settings' whole line, which names the key, with how old Anthropic's figures are, such as "API spend of work this month: about $12.34, as of 4h ago". When hive can't tell which of the organization's keys it is, or the keychain has no such key, there is no figure, and the settings say why. After a change of the billing or of the key, also when you replace or remove the key that pays in the settings, the spend is read again, and there is no figure until that one has come, so that it is never the organization's or another key's. Only a key that you replace outside the settings under the same name, with `security`, isn't noticed: the figure is the old key's until the next read. The section reads it when it starts and then every 15 minutes, as its usage only while it shows and the window can be seen, and shows a figure that the settings read, such as after you save a key, at once. In Subscription mode, with no Admin key, or when the spend can't be read, the section shows no figure, and the settings say why.
- **A dash is a weekly limit with no figure,** such as just after the week starts again.
- **With no connection, Claude Code gives the last figures it got.** Once they are over 15 minutes old, the section says how old.
- **Every account's usage is in the settings,** under **Claude**, then **Usage**, behind the gear: each account's name, its weekly figure, and why it has none when it is signed out, on an API key, or can't be read. Until the section has read them once since Herdr started, the settings say that the usage is being read. The section stays one section high, and shows one account, by default the one that `claude` is signed in to. A second account is there once you sign in to it on this computer, in a folder of its own. Yours stays signed in as it was, and in Subscription mode hive's agents go on with it until you choose the other one under **Agents' account**:

  ```sh
  CLAUDE_CONFIG_DIR=~/.hive/accounts/second claude auth login
  ```

  The name of the folder is up to you, and each folder in `~/.hive/accounts` is one more account. To take one out, sign out with `claude auth logout` in the same way, then remove its folder.
- **You pick the account that the section shows,** with a click on it under **Usage** in the settings, once there are two accounts or more. The section shows it at once, and the settings mark it as they mark the Billing choice that is on. Herdr keeps the pick when it starts again. With no pick, or once the account picked is no longer read, the section shows the one that `claude` is signed in to. The pick changes only what the section shows, and not which account hive's agents work on or what they are billed to. Those are the choices under **Agents' account** and **Billing**, which in turn leave the bars as they are.

Below that, **Machines** has a cell for your own computer and for each of the other machines that **Tests** has, two to a row, with your own first. The section is as high as its rows, and shows four machines at a time. With more than four, the right end of its heading has a left arrow, the page, such as `1/2`, and a right arrow. Each arrow moves one page, and the one at an end is greyed and does nothing. The section then stays two rows high on every page, also on a last page with one or two machines, so the arrows don't move under the pointer. The page is kept while the sidebar is open, and once machines go away and the page shown is gone, it shows the last. A narrow sidebar lists every machine, with no pages. A cell has:

- **The light, and the name,** which is the one that Tests has. The light is the one of the Tests section, with one difference: yours is also filled while agents work on it.
- **The CPU figure now,** the share of all the processors in use, and a chart of the readings before it, with the newest at the right. Yours is read every two seconds. Each of the others is read over SSH by its name, about every 5 seconds, which takes a second or more. The panel waits for all of them before it shows any of the new readings, so while one can't be reached they come more slowly still, at the pace of its connection timing out, which takes 5 seconds or more. A Mac or a machine with `/proc`, such as Linux, can say how busy it is. For another kind, the cell has dashes, though the machine still runs tests.
- **A meter for the memory in use,** and its percent. On a Mac it is the memory in use as Activity Monitor counts it. On another machine it is all that isn't available.
- **Colours.** The CPU figure and each bar of the chart are orange from 75% and red from 90%. A Mac's memory is orange, then red, when macOS says it is running short of memory, and another machine's from 75% and 90% in use.

Hover a cell to see what its machine does: the card whose tests it runs and for how long, such as `LAB-718 · 4m` (a card that didn't come from an issue has its name, and a run by hand has the folder's name as in the Tests section), `idle · 9m`, `off · 9m` for one that is [switched off](#running-the-tests-on-other-machines) for test runs and has no run, or on your own computer, while no tests run there, `3 agents`, which is the cards that are working in the repo you are in. One that is switched off keeps its readings as ever, and isn't counted as one that can't be reached.

**A machine that can't be reached** keeps its last readings, greyed, with a dash for its CPU. Its tooltip says so and why, and the right of the heading says how many there are, in red. With no dispatcher, there is only the cell of your own computer. A click on a cell does nothing yet.

Your own computer needs a Mac to be read. Its cell has dashes on another system, and says why when you hover it.

The layout has colours of its own, which are at the top of [`herdr/layouts/hive.json`](herdr/layouts/hive.json).

### Telegram notifications

hive can tell you things in a Telegram chat on your phone, through a bot of your own. The chat mirrors [the Dashboard](#your-cards-in-herdr): it is told what your cards do, and its buttons do what the Dashboard's do. It isn't a chat with Claude, and it starts no card. Telegram lets only one program read a bot's updates at a time, so one process on the computer, `hive notifier`, owns the bot.

First make a bot with [@BotFather](https://t.me/BotFather) in Telegram, and save the token that it gives you in the macOS keychain. This asks for it, so that it isn't in your shell's history:

```sh
security add-generic-password -U -s hive-telegram -a "$USER" -w
```

hive reads `HIVE_TELEGRAM_TOKEN` first when that is set, and the keychain item `hive-telegram` otherwise. No agent, test, worker or chat gets either, and hive never prints the token or logs it. Without one, each command below says so, with the line above.

Then run the notifier, which reads what is sent to the bot until you stop it:

```sh
hive notifier
```

- **One runs on a computer at most.** A second one refuses and says that one runs already.
- **Pair your chat** with `hive notifier pair` in another terminal. It prints a code of 8 characters. Send it to the bot, bare or as `/start <code>`, and the bot answers "Paired with hive". The first chat that sends it is the only one paired, with the person who sent it, and the code is spent then. In a group, send it as yourself: a code sent as the group, as an anonymous admin's message is, pairs nothing, the notifier says so, and the code still waits. It has no time limit, and a new `hive notifier pair` replaces it. While a chat is paired, `pair` refuses until you run `hive notifier unpair`, which forgets that chat and who paired it.
- **Only the person who sent the code can act from the paired chat.** Their replies and presses of buttons, and their `/brief`, are taken. In a paired group, anyone else is ignored as an unpaired chat is: they get no answer, their replies, presses, Help all, Merge and `/brief` do nothing, and the notifier notes only their user id and the chat's id, never what they sent. They still see the messages that the bot sends to the group. A group paired by a hive from before it kept who paired a chat acts for no one, and the notifier says so for each update from it: pair it again with `hive notifier unpair` and `hive notifier pair`. A private chat paired so goes on working, since its id is its person's.
- **Every other chat is ignored.** It gets no answer, and the notifier notes only its chat id, never what it sent. Its presses of buttons and its replies do nothing either.
- **Check it all works** with `hive notifier test`, which sends the paired chat a test message, whether or not the notifier runs.
- **Each new line of [the events file](#the-events-file) whose event is switched on is sent to the paired chat, once.** The others are passed over, and never sent later. `~/.hive/notify` says which events are on, and you edit it by hand:
  - **One event on each line,** by its name in [the events file](#the-events-file). Blank lines, lines that start with `#`, and spaces around a name are ignored. An empty file sends none. For instance, `printf 'started\nfailed\n' > ~/.hive/notify` sends only those two.
  - **With no file,** `needs-human`, `failed`, `waiting-on-you` and `limit-wait` are sent, and the others are not.
  - **A broken file,** with a line that names no event, or one that can't be read, such as a folder at that path, is read as no file. The notifier's output says once, until the file changes, what is wrong with it, and lists every event's name.
  - **The notifier reads it on each pass,** so a change applies from the next event, with no restart.
  - **It decides only what is sent.** The buttons and replies of a message already sent still act, whatever is switched off.

  `needs-human`, `failed` and `waiting-on-you` come with sound, and `limit-wait`, `started`, `pr-opened`, `merged` and `routine-ended` with none. A message has the card's name and title, or the routine's name, the event's one line on what happened, and **Open PR** and **Open in Linear** (**Open issue** for an issue elsewhere) where the card has them. The notifier remembers the last event it has seen to, so that one that starts again sends nothing twice, and sends what was written while it was off. The first time it runs, it starts from the end of the file, and sends nothing from before. With no chat paired, the events are passed over.
- **When Telegram can't be reached,** the notifier says so and tries the same event again every 5 seconds, in order. Nothing in hive waits for it: a card writes its event and goes on. A message that Telegram refuses for good, as with a 400, is passed over, with why.
- **Its buttons act on the card in its worktree, as the Dashboard's do.** **Yes**, on a question whose step recommends something, runs `hive answer yes`. **Approve**, at a gate, runs `hive answer approve`. **Resume**, on a card that is stuck, runs `hive resume`. **Stop**, on a card that is working, runs `hive stop`. A reply to the message of a question, or of a failed card that `hive answer` takes, runs `hive answer` with what you wrote. A card that goes on runs on by itself, as one that a chat started does. Which buttons a message has goes by how the card stood when it was sent.
- **A button acts only while the card stands as it did when the message was sent:** still at that question, still stuck where it was, or still working on the step it was at, with no hand-off since. Otherwise nothing runs. Either way the message is then edited to say what was sent, or why not, such as `Not sent: this was already answered. It is now Working: build.`, with what the command said when it failed, and its action buttons go.
- **A pull request that waits for you can be merged from the chat,** which the Dashboard can't do. A `waiting-on-you` message has **Merge** only when, as it is sent, the pull request is open, every check on it has passed, with at least one run, and GitHub says that it can merge: no conflict, and nothing that GitHub's rules hold it back for, such as being behind. Above the button, the message lists the held-back paths that the pull request changes, which are `hive.yaml` and what `automerge-except` names on origin's default branch, matched as [the watch](#merging-without-you) matches them, at most 10 of them, and gives the link to its diff. One tap on **Merge** merges, with no question first. It reads the pull request again, and merges it only when it is still the card's, still open, its checks still passed, GitHub still says it can merge, and its newest commit is still the one that the message showed. It merges it as a squash, with your `gh` sign-in, as the watch does, and only that commit. The message is then edited to say `Merged into main.`, or why not, such as `Not merged: its check tests failed.` Once it has merged, another tap on **Merge**, such as the second of a double tap, is passed over, so it merges nothing more and the message goes on saying `Merged into main.` A message sent by an older hive may still ask `Merge LAB-123 into main?`, with **Cancel** and **Merge**: its **Merge** merges as above, and its **Cancel** puts the message back as it was sent, with its **Merge**. The watch then does the rest, as for any merge. Only the paired chat can do this, and no agent ever merges.
- **Send `/brief` to the bot to see how all your cards stand.** `/executive_brief` is a second name for it, and either one may have the bot's name after it, as `/brief@<bot name>`, which Telegram adds in a group. The notifier answers with one plain message, from no Claude. It starts with `Agents: N working, N wait for you, N stuck or failed`, which counts the cards of every repo that a space in `~/.hive/spaces` links to, each repo once, with the status that the Dashboard shows: **Working** is working, **Asking**, **Approve?** and **See PR** wait for you, and **Stuck** and **No PR** are stuck or failed. A repo whose cards can't be read is left out, and the notifier's output says why. Then `Usage:` has a line for each Claude account, in the order of Herdr's Usage section, with the weekly figure that the Usage widget of the bottom bar shows, and when the week starts again, such as `me@acme.test: Weekly 56% · Mon 6am`. A figure that isn't known, or whose week has started again since, is `–`. An account with no figures says why in place of them, such as `None: signed out, or on an API key.`, and one that fails leaves the others' lines as they are. The account that `claude` is signed in to without an email is `The account claude is signed in to`. The brief waits the few seconds that each account's `claude` takes to say how much is used, which asks no model, as for `/usage`. Then `Needs you:` has a line for each card that waits for you, in the Dashboard's order, such as `LAB-12: A card, asks a question`, or `waits at a gate to approve`, `is stuck` or `has a pull request to merge`. It has 10 lines at most, then `and N more`, and says `Nothing needs you.` when nothing does. Only the paired chat gets an answer. Under the brief, each card it lists has a button on its own row, named by the card's issue, such as `LAB-12`, or by the card's own name when it has no issue. A tap sends that card's message again, as an event of it would, as the card stands now: its status and what it says, its links, and the buttons that it has now, such as **Yes** when its step recommends something, **Approve**, **Resume**, **Stop** or **Merge**. They act as those of any message of an event do. When the card is no longer there, the tap gets `<card name> is no longer there.` and nothing else. A reply to the brief does nothing.
- **Help all, under the brief, does each safe one-tap action of the cards it lists at once.** These are **Yes** on a card whose step asks a question and recommends something (`hive answer yes`), **Approve** at a gate (`hive answer approve`) and **Resume** on a card that `hive resume` goes on with. It never merges a pull request, and never answers a question whose step recommends nothing: those stay for you to do from each card's own message. The brief has **Help all** on a row of its own after the cards' buttons, and only when a card it lists has one of these. Its first tap runs nothing. It adds `Do these N things?` to the brief, with a line for each, such as `Yes on LAB-12` or `Resume on gave-up`, and leaves only **Cancel** and **Help all** under it. **Cancel** puts the brief back as it was sent. **Help all** then runs each in turn, in the card's worktree, only while the card still stands as it did when the brief was sent, as a single button does. The brief then gets a line for each card, such as `LAB-12: Sent: hive answer yes` or `gave-up: Not sent: the card is no longer stuck where it was. It is now Working: plan.`, with what the command said when it failed. Help all goes from it, and the cards' buttons stay. Each command that it ran or couldn't run is noted in the notifier's output. Once it has run, another tap on it is passed over.
- **What it keeps is in `~/.hive/notifier`,** which only you can read: the paired chat, the user id of the person who paired it (`user`), the code that waits, how far it has read the updates, the last event it has seen to (`events`), and the messages that it sent of events for 8 days, so that their buttons and replies find their card (`sent`).

**All of this can be done in Herdr too.** The settings, behind the gear, end with a **Notifications** section. It starts with a switch for each event, in the order `needs-human`, `failed`, `waiting-on-you`, `limit-wait`, `started`, `pr-opened`, `merged` and `routine-ended`, and the ones that are sent are lit. A click switches one on or off and saves `~/.hive/notify` at once, and the switches are dimmed until it is saved. When the file is broken, the section says why in red and lights the defaults, which the notifier then sends, and a click saves a file that it can follow. When the file can't be saved, it says why in red, and the switches stay as they were. Below them is the bot. Paste the bot's token there and press Save: hive asks Telegram's `getMe` whose bot it is, and keeps the token in `hive-telegram` only when Telegram takes it, and else says why in red. The token goes to hive through a file that only you can open and that is gone at once, never as an argument, and the dialog never shows it. The section says whether a token is set, with a **Remove token** button, and which chat is paired. **Pair**, **Unpair** and **Test message** run `hive notifier pair`, `unpair` and `test`, and show what each said, in red when it failed, such as with no token or no chat paired. While the code from Pair waits, the section looks every 3 seconds whether a chat has sent it, and then shows that chat as paired in place of the code. Last, the section says whether the notifier runs, in the words and colour of the Notifier row of the Services tab, such as "running since 14:02", or "off, so nothing reads what is sent to the bot" with "Start it from Services". Start and stop the notifier itself from [Services](#your-cards-in-herdr), whose bell shows whether it runs.

On a Mac, `hive install notifier` has launchd start it at once, at each login, and again after it crashes or ends with an error, as [the dispatcher](#a-dispatcher-that-starts-by-itself) does. Its output goes to `~/.hive/notifier.log`. `hive uninstall notifier` stops it and has it start no more. One that launchd starts while another runs ends with 0, so launchd leaves it off.

### The tests

Agents run a repo's tests with `hive test`, which runs the repo's `just test` and nothing else. Any other way to run them is refused, unless [the repo's `hive.yaml`](#more-commands-for-the-agents) names it, which it shouldn't. So hive always knows when tests are running:

- **The watch says so,** such as `build is running the tests, since 14:05`, and so does the Herdr panel.
- **The log has each run,** with how long it took and whether the tests passed.
- **A run through [the dispatcher](#taking-turns-with-the-tests) can take 1 hour.** Then it is ended with all that it started, `hive test` says so, and the run has failed. Its wait in the queue doesn't count, and has no limit.
- **Any other run can take as long as it needs while its tests [report](#how-far-the-tests-are),** since a busy machine can make any run a long one. Claude Code's own limit holds for other commands, and not for `hive test`.
- **hive also ends any run in two cases,** with the dispatcher or without. It then stops all that the run started, prints why and which processes those were, and the run has failed, even if every test that reported passed:
  - **No test has reported for 5 minutes,** such as when one hangs. hive then also names the test files that were still running, when the tests [report their files](#how-far-the-tests-are).
  - **Every test has reported, and the run still hasn't ended a minute later,** such as when a test left a process running.
- **With no dispatcher, hive never ends a run that reports nothing.** When its tests hang, they are yours to stop, with Ctrl-C in the terminal that the card runs in, or `hive stop` in its worktree.

After a run in which tests failed, wherever it ran, the last thing that `hive test` prints is which ones, each with its file and its error when [the repo reports them](#how-far-the-tests-are):

```
The tests that failed:
  a card that asks something shows as Asking
    test/card/card.test.ts:12
    Expected values to be strictly equal:

    'Working' !== 'Asking'
And 3 more failed.
```

It has about 5,000 characters at most, and cuts a long error short. So when many failed, it has the first of them and says how many more there are. A run that passed, or that names no failed test, gets nothing more. Neither does one that was ended after 1 hour, since its tests never got to their end.

**An agent always sees that part whole.** Claude Code shows an agent only some of a long output when a command fails. So when an agent's run fails, `hive test` prints 10,000 characters at most: the start and the end of what the tests printed, with a line that says how much was left out between them, and then the failed tests. It prints that once the run has ended. When a machine was lost and the tests started again elsewhere, it has only what the last start printed. An agent's run that passed, and any run of yours, has all that the tests printed.

**A card's agent runs only some areas of the tests while it builds,** with `hive test --changed`, and all of them once, as its last run before the commit. When that run fails, it runs the areas of the tests that failed after its fix, and then all of them again. hive tells it to run `hive test --changed`, or to name [areas](#test-areas), to run fewer tests, and never to change how the repo runs them, such as the `test` script. Where hive refuses areas, it runs all the tests each time.

You can run `hive test` yourself, from any checkout with a `just test`. Such a run isn't logged, since no step made it, but it counts in [`hive compute`](#what-the-tests-use).
It also works from a git hook or `git rebase --exec`: the tests run on the checkout that it is run in, and get none of the variables, such as `GIT_DIR`, that git sets to say which repo it is in.

**The tests get none of hive's keys.** hive takes `LINEAR_API_KEY` and `ANTHROPIC_API_KEY` out of their environment, so that a test that prints it doesn't put a key in a log or a report. That holds wherever they run and whoever runs them, also when you set the variable yourself, in a terminal or in your shell's profile. A repo whose tests need such a key has to give it to them in another way, such as in a variable with another name.

#### Test areas

To run only some of the tests, name their areas, as a card's agent does. With none, they all run:

```sh
hive test runner card/run
```

hive hands the names to `just test`, each once, and the repo says what an area is. In hive's own repo it is a path under `test/`, either a folder or a file without `.test.ts`. So this runs every test file under `test/runner/` and `test/card/run.test.ts`, `hive test watch` runs every test file under `test/watch/`, and `hive test watch/watch-main` runs only `test/watch/watch-main.test.ts`. An area with no such folder and no such file fails the run there, with a line that names both, before any test runs.

That is so wherever hive runs the tests: in the checkout, through [the dispatcher](#taking-turns-with-the-tests), and on [other machines](#running-the-tests-on-other-machines).

A repo takes areas when the `test` recipe in its `justfile` has a parameter for any number of them, as in `test *areas:`, and hands them on with `{{areas}}`. Its tests should then [report the total](#how-far-the-tests-are) of those areas only.

**Say in the repo's `CLAUDE.md` which areas a change needs,** since [hive gives its text to each agent](#what-an-agent-can-do), or give the repo a `test/changed.yaml`, so that `hive test --changed` picks them, as below. An agent that can't tell runs all the tests. hive's own is in [`CLAUDE.md`](CLAUDE.md#which-test-areas-a-change-needs), which has its agents run `hive test --changed`, and lists the files that need them all.

hive refuses areas before it runs anything, and says why, in these cases:

- **The repo's `just test` takes none.**
- **A name has something in it other than letters, digits, `_`, `-`, `.` and `/`,** or starts with `-`.
- **The checkout is a [routine](#routines)'s.**

**To have hive pick the areas,** run `hive test --changed`. It takes the files changed from where HEAD left origin's default branch, committed or not, and those that git doesn't follow yet but doesn't ignore. It places each by its path:

- a test file, `test/<x>.test.ts` at any depth, is the area `<x>`, its path under `test/` without `.test.ts`, and runs nothing once it is deleted;
- a file under `src/<folder>/` runs the area `<folder>`, when `test/<folder>/` is there, but for `src/cli/`, as below;
- a file under `herdr/` runs `herdr`.

A changed file under `src/` or `herdr/` also runs the areas of the files whose imports reach it, directly or through other files, each placed by the same rules. It reads the relative paths in `import … from`, `export … from`, `import "…"` and `import("…")` of the `.ts` and `.js` files under `src/`, `herdr/` and `test/`, and never runs them. A file that these rules give no area, such as a helper in `test/` or a file at the root of `src/`, adds none of its own, but the tests that import it through that file still run. So a change to `src/card/events.ts` also runs `routine`, since `src/routine/routine.ts` imports it, and `watch`, since `src/watch/watch-stands.ts` does.

Imports don't show which tests start `src/cli.ts` as a process of their own, so each such test file names the commands it starts in a line among the comments at its top, as in `// Starts hive: run, resume, test`, or says `// Starts hive: none`. A one-word name stands for every command that starts with it, so `install` stands for `install worker`, `install notifier` and the rest. The `commands:` of `test/changed.yaml` gives the modules that `src/cli.ts` calls for each command it handles, and a changed source file also runs each test that starts a command whose modules are that file or reach it through imports. So a change to `src/notify/run.ts` runs `install`, since `test/install.test.ts` starts `hive notifier`, though its imports don't reach that file. A change to `src/cli.ts` runs every test that starts a command, in place of all the tests. The commands of a group are in its own file in `src/cli/`, such as `src/cli/space.ts` for `hive space`, which `commands:` names first for each of them. Such a file has no area of its own: a change to it runs the tests that start its commands, so one to `src/cli/space.ts` runs `space/space-commands`. A change to a file under `src/cli/` that `commands:` doesn't name, such as `src/cli/out.ts`, which the groups share, runs every test that starts a command, as one to `src/cli.ts` does. A test file that names a command that `commands:` lacks counts as starting every command, and so does one with no such line whose imports reach a helper in the `starts-cli:` list of `test/changed.yaml`, such as `test/fake-cli.ts`, so that neither is missed.

A file area inside a folder area that it picked too, such as `watch/watch-main` beside `watch`, runs with that one. Before anything runs, it prints each area with the files that brought it, for an area that imports brought, the file that imports what changed, and for one that a command brought, the command:

```
hive test --changed runs these areas:
  card/run, for test/card/run.test.ts
  install, for test/install.test.ts, which starts hive notifier, whose modules reach src/notify/run.ts
  routine, for src/routine/routine.ts, whose imports reach src/card/events.ts
  watch, for src/watch/watch-main.ts
```

It never refuses. It runs all the tests instead, and says why, when a file can't be placed, such as `package.json`, a helper in `test/` or a file at the root of `src/` other than `src/cli.ts`, when a file is in the `all:` list of `test/changed.yaml`, when nothing has changed, when git can't tell what has, and in a repo with no `test/changed.yaml`, a repo whose `just test` takes no areas, or a routine's checkout. `test/changed.yaml` lists the files that need all the tests though their path would place them, such as `src/git/git.ts` and `src/git/worktree.ts`, which nearly all of hive uses. An entry that ends in `/` stands for a folder. A changed file that its path can't place runs all the tests, whatever imports it.

When several cards test at once, [have them take turns](#taking-turns-with-the-tests). With no dispatcher running for that, `hive test` says so, and runs the tests in the checkout itself, at once.

### How far the tests are

A repo's tests can report each one as it ends, and then the watch and the Herdr panel count them, wherever they run:

```
build is running the tests, since 14:05: 143 of 185, 1 failed, none since 14:12
```

- **The total is what the tests report as they start.** When they don't, it says `143 of about 185`, which is how many the last run that passed had, for any of the repo's cards. Until one has, it says `143 so far`. A run of only [some areas](#the-tests) says that too when it reports no total, and never counts as the last run for another.
- **`none since` shows once no test has ended for a minute.** It may be a slow test, or one that hangs. When the tests report their files, as below, a file that starts or ends on your own machine also moves that time, but not yet in a run [through the dispatcher](#taking-turns-with-the-tests). After 5 minutes with no test, [hive ends the run as failed](#the-tests).

To report them, `just test` adds lines to the file that `HIVE_TESTS_REPORT` names:

- **Before the first test ends,** `total 185`, with how many there are. It can be left out.
- **As each test ends,** a line that starts with `passed` or `failed`.
- **For each test that failed,** its name after `failed`, and below that its file and its error, with two spaces before each line. `hive test` [prints these last](#the-tests). All of it can be left out: with only names, it prints those, and with none, it prints nothing more.

```
passed a card that has ended shows as Finished
failed a card that asks something shows as Asking
  test/card/card.test.ts:12
  Expected values to be strictly equal:
  
  'Working' !== 'Asking'
```

Add a failed test's lines in one write, so that those of another test don't come in between.

- **As each test file starts, and as it ends,** `started test/orders.test.ts` and `ended test/orders.test.ts`, with the file written the same way in both. When a test hangs, hive then names the files that started and haven't ended, so that you know where to look. Both can be left out, and then hive names no files.

hive reads nothing else in the file.

Several test runners can add to the same file, each with a total of its own, which hive adds up, as long as none of them empties it first. Without `HIVE_TESTS_REPORT`, hive isn't running the tests.

**Once a `total`, `passed` or `failed` line is in the file, no more than 5 minutes may go by without a new one.** After that, [hive ends the run as failed](#the-tests). The lines on files don't count for this. **With a total, `just test` also has only a minute to end** once that many tests have reported. Both times are fixed, so see to these:

- **A single test that takes longer than 5 minutes** gets the run ended, when no other test reports meanwhile. Split it up, or have the run report nothing. Through [the dispatcher](#taking-turns-with-the-tests), such a run also has 1 hour at most.
- **Work after the last test,** such as a coverage report, may take longer than a minute. Count it as one more test in the total, and add its `passed` or `failed` line when it is done. Or leave the total out. Either way, it has 5 minutes.
- **Runners that go one after another** should all have their totals in the file before the first test ends. Otherwise, the first one's tests look like all there are while the next one starts.

Most test runners can do it with a small reporter. hive's own is [`test/report.ts`](test/report.ts), which [`test/run.sh`](test/run.sh) gives to Node's. It also gives each test 2 minutes, so that one that hangs fails by its name and the others go on. Node's can't say how many tests there are before it runs them, so [`test/count.ts`](test/count.ts) counts them first.

### Taking turns with the tests

Run a dispatcher in a terminal of its own, from any folder, and your computer runs one run of the tests at a time, whichever repo it is of:

```sh
hive dispatcher
```

[In Herdr](#your-cards-in-herdr), Start in the Dispatcher row of the Services tab does the same, and so does Start in the sidebar's Services, which also starts the watch if that is off. [Other machines](#running-the-tests-on-other-machines) can take runs from it too, one at a time each.

Every `hive test` then hands its run to it, whether an agent or you started it. It says which machine runs the tests, prints the output as it comes, or [once the run has ended](#the-tests) for an agent, and ends as the tests did.

- **But not at a step whose [services are up](#bringing-up-a-steps-services).** Its `hive test` runs the tests on this Mac, in the card's worktree, in the same sandbox as with no dispatcher, since the stack is here and not on another machine. They get each `<NAME>_HOST` and `<NAME>_PORT` from `.hive-services.env` in their environment, so a test can connect to the services as the agent does, and only those, so the file can't set `PATH` or such. It says `The card's services are up, so the tests run here.` Once such a run has ended, passed or failed, hive keeps a copy of the `test-results` folder that the repo's Playwright tests leave in the worktree, with their traces, screenshots and videos, in `hive-test-results/<step>-<time>/` in git's own folder for the worktree, so no commit takes it and it goes when the worktree does. It prints `Kept Playwright's output of this run in <folder>: 1 trace, 3 screenshots, 0 videos.` before the tests that failed. A run that leaves no `test-results`, or that was stopped, keeps nothing and says nothing. The build, review and qa agents name the folder in their hand-offs, and the pull request lists each one, with the Done when items that qa saw work. The review agent runs `hive test` once at a step whose services are up, for that proof, and otherwise runs no tests. The qa agent runs `hive test` with Playwright checks of its own, one for each Done when item that shows in the app, each with a screenshot, and removes them once the run has ended. These runs don't wait in the dispatcher's queue, so two such cards can run their tests at once. A step whose stage has `x-services: none` goes through the dispatcher, whatever file is in the worktree, and so does a `hive test` that you run yourself.

- **Each card has a queue of its own,** and so has each [routine](#routines), and each checkout where you run `hive test` yourself. The queues take turns, so no card's or routine's runs make the others wait for all of them. When a run ends, the next one starts at once.
- **A step can have its runs go first.** The runs that `hive test` hands in at a step whose stage has `x-tests: first`, as [the default factory's fast step](#the-default-factory) has, go out before every other run that waits, whichever queue's turn it is: a run of all the tests, a run of some areas, and each shard. When the runs of several queues are first, those queues take turns among themselves in the same way, and the others take theirs again once no first run waits. A first run gets the next worker that is free, by the tiers as any run does. No run that is running is stopped or put back for it. One that goes back in its queue, or waits while the dispatcher starts again, is still first. hive refuses any other value of `x-tests`, and a step without it takes its turn as any other. The runs of any other step, of a routine and of a `hive test` that you run yourself are never first, and neither is a run that a `hive test` of an older hive hands in.
- **The watch and the Herdr panel say where a card's tests run,** such as `build is running the tests on this Mac`, or their place in line, such as `build is waiting to run the tests, 2nd in line`. Once your computer [has a name](#running-the-tests-on-other-machines), that is there in place of `this Mac`. The place goes by the order in which the runs would go out now, so a place can also move back when a run of another queue comes in.
- **A run of only [some areas](#the-tests) keeps them,** also when it goes back in its queue or [the dispatcher starts again](#when-the-dispatcher-stops). A dispatcher that still runs an older hive would run all the tests instead. So `hive test` with areas then cancels its run, and says to start the dispatcher again.
- **A run of all the tests can go as shards on several machines at once,** when the repo's `hive.yaml` on the default branch on GitHub says `test-shards: 4`, or another whole number of 2 or more. hive's own says 4. Each shard is a run of its own in the card's queue, and its `just test` gets `TEST_SHARD=1/4`, `2/4` and so on, as CI gives it, so the repo's tests have to run only that shard of their files then, as hive's `test/run.sh` does. A run is split only for the machines that are free to take its shards at once: just before it hands the run in, `hive test` asks the dispatcher how its machines stand. When no run waits and 2 or more machines are idle, the run goes as one shard for each idle machine, and no more than `test-shards` says. So with 4 in `hive.yaml` and 3 machines free, it goes as 3 shards, `TEST_SHARD=1/3` to `3/3`, and `hive test` says `The tests run as 3 shards, one for each machine that is free`. Otherwise it goes as one, and its tests get no `TEST_SHARD`. `hive test` then says why: `The tests run as one, since 1 run waits for a machine.`, or with the number of runs that wait, `The tests run as one, since fewer than 2 machines are free.`, or `The tests run as one, since the dispatcher can't say which machines are free:` with why. Once the shards are handed in, free workers take them side by side, and a shard whose machine another run took in the meantime waits its turn. The Dispatcher tab says which shard started where, as in `Started on mini (shard 2 of 4)`. The watch and the Herdr panel say so too, as in `build is running the tests in 4 shards, on mini, this Mac, with 2 waiting`, with the tests of all the shards in its count. The sidebar's [Tests](#your-cards-in-herdr) section tags the row of each machine that runs a shard with it, such as `2/4`, and the row of one that runs some areas with them, such as `herdr`, and pointing at the row says it in full. `hive test` says that the tests run as shards, and when each ends, and once all have ended, it prints what each printed, in their order, under `Shard 1 of 4:` and so on, then the tests that failed in any of them. It passes only when each shard passed, its count of tests is the sum of theirs, and its line in the log has the time from its start to the end of the last. Each shard is counted in [hive compute](#what-the-tests-use) by itself, on its own machine. A shard that [the hour](#taking-turns-with-the-tests) ends, or that no test reported in for 5 minutes, ends the run as failed, and the others are cancelled. A test that failed doesn't cancel them. Stopping `hive test` cancels them all. A run of some areas, a [routine's](#routines), one at a step whose [services are up](#bringing-up-a-steps-services) and one with no dispatcher go as one, and their tests get no `TEST_SHARD`. So do the runs of a repo with no `test-shards`, and those when hive can't read `hive.yaml` on GitHub, which it then says. A dispatcher that still runs an older hive would run all the tests in each shard. So `hive test` then cancels its shards, and says to start the dispatcher again.
- **The tests run in a fresh folder,** in `~/hive-tests`, which goes when they end, and not in the checkout. Only you can open `~/hive-tests`. The run's folder there holds only the checkout and the tests' report. What hive keeps of the run itself, such as which process holds it, is in `~/.hive/test-runs`, which the tests can't read or write in [their sandbox](#taking-turns-with-the-tests) on a Mac, so nothing that they put in their folder is written through or holds up a later run. They get the checkout as it stood when the run was handed in, with what isn't committed and without what git ignores, such as a `.env` or `node_modules`. It is a git repo with one commit, which hive makes with none of your git config or the system's, so that a config that tests wrote runs nothing then. So `just test` has to set up all that it needs, and `just` has to be on the `PATH` of a login shell, which on a Mac is set in `~/.zprofile`.
- **They get the environment of the dispatcher's terminal,** or of a login shell for a dispatcher that [starts by itself](#a-dispatcher-that-starts-by-itself), and not that of `hive test`, without [hive's keys](#the-tests), and without `GH_TOKEN`, `GITHUB_TOKEN` and `SSH_AUTH_SOCK`, also when your shell's profile sets them.
- **On a Mac, they run in a sandbox that keeps your keys and sign-ins from them,** with macOS's `sandbox-exec`, on the dispatcher's computer and on [each other machine](#running-the-tests-on-other-machines):
  - They can't read or change what [an agent's commands](#what-an-agent-can-do) can't read either: `~/.hive`, `~/.ssh`, `~/.config/gh`, `~/.netrc`, `~/.git-credentials`, `~/.config/git/credentials`, `~/.npmrc`, `~/.docker/config.json`, `~/.kube/config`, `~/.aws`, `~/.config/gcloud`, `~/.azure`, `~/.claude.json`, `~/.claude/history.jsonl`, `~/.claude/projects`, `~/.zsh_history`, `~/.bash_history` and `~/.zsh_sessions`. Nor can they where the environment of the machine that runs them has moved those: gh's folder at `GH_CONFIG_DIR`, or else at `$XDG_CONFIG_HOME/gh`, git's `$XDG_CONFIG_HOME/git/credentials`, and the `.credentials.json`, `.claude.json`, `history.jsonl` and `projects` in your own `CLAUDE_CONFIG_DIR`. Both sandboxes go by one list. Nor can they make or remove the folders that these are in, such as `~/.docker`, `~/.kube` or `~/.config` where it isn't there yet, nor make `~/.aws`, `~/.azure` or `~/.config/gcloud`. Nor can they read or change `~/Library/Keychains`, or ask the keychain for a key, such as with `security`.
  - They can write only their own folders, the temporary ones, `/dev` and the package caches. Their own folders are the run's folder in `~/hive-tests` or, with no dispatcher, the checkout and its git folders. The temporary ones are `$TMPDIR`, `/private/tmp`, `/private/var/tmp` and `/private/var/folders`. The package caches are `~/.npm`, `~/.cache` and `~/Library/Caches`. Any other write fails with `Operation not permitted`. So they can't replace a program that runs later outside the sandbox, such as `node`, `gh`, `just` or `claude`, wherever it is installed, nor a mod of Herdr's in `~/.config/herdr-app/mods`. The caches stay writable, so a tool that later runs code from them outside the sandbox, such as `npx` from `~/.npm/_npx` or corepack from `~/.cache`, isn't covered.
  - Nor, even in those folders, can they change what would run later outside the sandbox: the checkout of hive that runs them, your shell's profiles, such as `~/.zshrc`, `~/.zprofile` and `~/.profile`, `~/.config/fish`, git's own config, which is `~/.gitconfig` and the folder `~/.config/git`, and `$XDG_CONFIG_HOME/git` too where that is set, Claude Code's `~/.claude`, with its settings and their hooks, Claude Code's `~/.claude.json`, with the MCP servers that it starts, and `~/Library/LaunchAgents`. Nor can they move away the folders that these are in, or make one of those that isn't there, such as `~/.config` or `~/.claude` as a link to a folder that they can write.
  - They can't connect to or open Docker's socket, in `~/.docker/run` or at `/var/run/docker.sock`, through which they could start a container that has your home folder. So a repo whose tests need Docker itself, such as with testcontainers, can't use it in the sandbox. [A step's services](#bringing-up-a-steps-services) still work, since the tests reach them over TCP.
  - They can't connect to or open the ssh-agent's socket, through which they could use your ssh keys, even when they find it themselves: not the one that `SSH_AUTH_SOCK` names where hive runs, nor any of launchd's `Listeners` in `/private/var/run/com.apple.launchd.*`.
  - Where one of these is a link, both the link and where it leads are kept from them.
  - They can't start an app or a `.command` file with `open`, which LaunchServices would run outside the sandbox with all your rights, nor have launchd make a job, nor send another app an Apple event, for the same reason.
  - All else is as it was: they can reach the network, and read the files in your home folder that aren't kept from them above, though they can't write them. So a key or sign-in that you keep anywhere else in it, such as one that a tool of your own writes, is theirs to read. `ps` and `top`, which macOS has run as root, start outside the sandbox, since nothing inside it may start such a program. Neither runs anything else. Any other such program, such as `sudo`, can't start there.
  - When the sandbox can't start, the machine takes no runs, and says why. A test that starts a sandbox of its own can't have it start inside hive's. One that runs `hive worker` or `hive dispatcher` itself, as hive's own tests do, goes on in hive's sandbox, by a mark that it puts in `HIVE_SANDBOX`. So a test that starts one with an environment of its own has to pass that variable on. The mark counts only inside hive's sandbox.
  - A computer without `sandbox-exec`, such as one with Linux, runs them with no sandbox, as before. The dispatcher and `hive worker` say so when they start.
  - Tests that run with no dispatcher, in the checkout, run in the same sandbox, whether you, a card's agent or a routine's runs `hive test`. Where it can't start, `hive test` fails and says why, and the tests don't run. In the checkout, they also can't write what of git's folders could have git run a program, or what hive keeps there: the shared git folder's `config` and `hooks`, the git folders of the repo's submodules, in its `modules`, and of its other worktrees, those that are made while they run too, the checkout's `.git`, and the `commondir`, `gitdir` and `config.worktree` of the checkout and of the repo's main one, and every file of hive's in git's folders, whose names start with `hive-`, such as a card's `hive-run.json` and its hold, but for the report of their run. Commits and other git in the checkout work as ever, but `git worktree add` and `git worktree remove` don't. With no dispatcher, `hive test` doesn't run the tests of the checkout of hive that runs it, since they would write its `node_modules`, which hive runs outside the sandbox. Start the dispatcher, or run `just test` yourself there.
- **A run has 1 hour,** from when its tests get their turn, and nothing changes that. Then the dispatcher stops them with all that they started, its `hive test` says so and fails, and the next run starts. The wait in the queue doesn't count, and has no limit. The hour goes by the clock, so time that your computer sleeps meanwhile counts.
- **Stopping `hive test`** takes its run out of the queue, or stops its tests, at once. So does killing it, about 30 seconds later.
- **`hive dispatcher purge` cancels every run that the dispatcher has,** waiting or running, such as when the rules for test runs have changed while many wait. The tests of each run that a machine has stop there. `hive dispatcher purge --waiting` cancels only the runs that wait, and each run that a machine has goes on to its end, so that the queue is cleared without throwing away tests that are partway through. It prints a line for each card, routine or checkout that had runs cancelled, by the name that the Dispatcher tab uses, as in `LAB-1228: 4 runs cancelled`, then `7 runs cancelled. Each hive test has ended as failed, and says to run the tests again.`, and ends with 0. Each of those `hive test` prints `The dispatcher's runs were purged, so this run was cancelled. Run the tests again.` and ends as failed, once also for a run in shards, with no list of failed tests. The Dispatcher tab says `Cancelled, since the dispatcher's runs were purged` for each run. The dispatcher goes on, and takes the next `hive test` as ever. With no runs, it prints `The dispatcher has no runs to cancel.` and ends with 0, and with no dispatcher running, it says so and ends with 1.
- **Ctrl-C stops the dispatcher,** and you can [start it again at any moment](#when-the-dispatcher-stops). While none runs, a new `hive test` runs the tests in the checkout.
- **It starts itself again after a change to hive's own code,** once the checkout of hive that it runs from has the commit, [with no run lost](#when-the-dispatcher-stops).

There is one dispatcher for the computer, and it keeps its files in `~/.hive/dispatcher`. It listens on port 4483, on `127.0.0.1` alone, so that only this computer reaches it, unless you [name one more address](#listening-on-one-address) in `~/.hive/address` for other machines. Set `HIVE_DISPATCHER_PORT` in its terminal for another port, or in your login shell's profile for one that [starts by itself](#a-dispatcher-that-starts-by-itself).
The file `did.jsonl` there has what it did, for [the Services tab in Herdr](#your-cards-in-herdr).
The file `off` there names the machines that are [switched off](#running-the-tests-on-other-machines) for test runs, which `hive machine off` and `hive machine on` write. The dispatcher reads it every second.
The file `tiers` there gives the [tier](#running-the-tests-on-other-machines) of each machine that isn't in tier 1, which `hive machine tier` writes. The dispatcher reads it every second too.
It also makes two tokens there on its first start, which only you can read, and refuses every request without the one that it takes. hive reads them from there by itself, and never prints them:

- **`token` is for the workers.** It can only take runs and say how they went. It is the one that you [copy to each of the other machines](#running-the-tests-on-other-machines).
- **`own-token` is for this computer alone,** where `hive test`, the watch and the Herdr panel use it. Whoever has it here can run any command as you, on each machine that takes runs. So never copy it. The dispatcher takes it from no other computer.

For a new one of either, stop the dispatcher, remove the file and start the dispatcher again. After a new `token`, copy that to each of the other machines again.

#### A dispatcher that starts by itself

On a Mac, one command has launchd start the dispatcher at once, at each login, and again about 10 seconds after it crashes, is killed or ends with an error:

```sh
hive install dispatcher
```

Another command stops that one, [with no run lost](#when-the-dispatcher-stops), and has it start no more:

```sh
hive uninstall dispatcher
```

- **Once you stop it, it stays off** until the next login, or until you start it, such as with Start in [Herdr](#your-cards-in-herdr). To have launchd start it at once, run `hive install dispatcher` again.
- **One that runs already goes on,** such as one in a terminal, and the install says so. Once that one ends, launchd starts none before the next login or another install.
- **What it says goes to `~/.hive/dispatcher.log`,** which only you can read. When it doesn't run, such as when something else listens on its port, the reason is there.
- **Set `HIVE_DISPATCHER_PORT` in the profile of your login shell,** which on a Mac is `~/.zprofile`, as in `export HIVE_DISPATCHER_PORT=5000`, and then install it again. It gets nothing that you set only in a terminal or in `~/.zshrc`.
- **`node` has to be on the `PATH` of a login shell,** as `just` has to be. The install says so when it isn't there.
- **The checkout of hive has to stay where it is,** since that is the one that starts. Once you have moved it, install the dispatcher again.

When nobody is signed in on the Mac's screen, as when you install it over SSH, it starts at the next login there, and hive says so.

#### When the dispatcher stops

The dispatcher starts itself again when the checkout of hive that it runs from comes to a commit with other code, whoever pulled it, such as [a watch on hive's own repo](#watching-the-cards). It sees that within a few seconds, says so, stops its tests and goes on in the same terminal with the new code. A commit that changes only other files, such as this README, or an edit that you haven't committed, doesn't do that. When the new code can't start, such as when it needs a package that isn't installed, the dispatcher ends with the reason, and is yours to start again. Ctrl-C ends it as ever, also while it starts again.

You can also stop it whenever you like, and start it again. No run is lost in either case, also when it was killed. Each `hive test` that had handed in its run says that it waits for the dispatcher, and goes on by itself once one runs again:

- **A run that waited** is still in its queue, with the same turn.
- **A run on [another machine](#running-the-tests-on-other-machines)** goes on there meanwhile. `hive test` then prints what it missed, with nothing lost or twice, and ends as the tests did. When that machine doesn't come back within 30 seconds of the start, the run goes back in its queue. It also does when the new dispatcher's hive doesn't match the machine's any more.
- **A run on the dispatcher's own computer** stops with the dispatcher, and starts from the beginning. `hive test` says so.
- **A run whose `hive test` is gone** is cancelled about 30 seconds after the start, and never begins if it hadn't. So a restart of the computer, which ends each `hive test`, leaves no runs.

The wait for the dispatcher has no limit. Ctrl-C in `hive test` ends it, and cancels the run.

For this, the dispatcher keeps each run's files and output in the folder `runs` in `~/.hive/dispatcher`, which only you can read. They go once the run has ended and `hive test` has read its output. When they can't be written, such as when the disk is full, the run fails and `hive test` says why.

### Running the tests on other machines

First [name the address](#listening-on-one-address) that [the dispatcher](#taking-turns-with-the-tests) is to listen on for other machines, on its computer, such as that computer's Tailscale address. Until you do, it listens on `127.0.0.1` alone, and no other machine can reach it.

Then run a worker on another machine, with that address, and that machine takes runs from the same queues:

```sh
hive worker 100.101.102.103
```

Add the port when it isn't 4483, as in `100.101.102.103:5000`. Each machine runs one run at a time. A waiting run goes to a free machine of the lowest [tier](#running-the-tests-on-other-machines) that has one, and within a tier to the one that asked for work first. Every machine is in tier 1 until you set another, that computer too, so none of them goes first until you do. When every machine of tier 1 is busy or off, the run goes at once to a free one of tier 2, and so on: it never waits for a better one to be free, and a run that has started stays on its machine until it ends.

- **The worker goes by its machine's hostname.** Give it another name after the address, as in `hive worker 100.101.102.103 you@mini-1`. Use one that `ssh` on the dispatcher's computer accepts, since the Herdr panel reads by that name how busy the machine is. For that, `ssh` has to get in without asking for anything, so use a key, and connect once by hand first so that it knows the machine. One that `ssh` can't read still shows its run there. Two workers can't have the same name.
- **You can name the dispatcher's computer too,** so that `hive test`, the dispatcher's terminal, the report of a [routine](#routines), [the log](#the-log), [`hive compute`](#what-the-tests-use), the watch and [the Herdr panel](#your-cards-in-herdr), with its Tests view, name every machine in one way. Put the name in the file `~/.hive/name` on that computer:

  ```sh
  echo john-ms-m5m > ~/.hive/name
  ```

  It counts at once, also while the dispatcher runs. No worker can have the same name, nor that name with a user in front, with `.local` after it or in other capitals. One that does gets no runs and says so. That goes for a worker that had the name before too, once it has ended the run it has. `hive dispatcher` doesn't start with a name that a worker couldn't have either, such as one with a space. Remove the file to have no name again.
- **`hive test` says where its tests run,** such as `Running the tests on mini-1.` For the dispatcher's computer that is its name too, or `here` when it has none. The log has the machine as `on` in the line for how they ended, and [`hive compute`](#what-the-tests-use) counts them under it. The line of a run on your own computer has no `on` while that has no name, and lines from before it got one stay as they are.
- **When a machine is lost, its run goes back in its queue,** before the others there, and starts from the beginning on the next machine to be free. `hive test` says so. That is at once when its connection breaks, and otherwise when nothing was heard from it for 30 seconds. A machine that was only cut off goes on with its tests, since to it that looks the same as [a dispatcher that starts again](#when-the-dispatcher-stops). Once it is back, it stops those of a run that it has lost, and how they ended doesn't count. It also stops them by itself after 1 hour.
- **When a machine can't start a run,** such as when its disk is full, the run goes back too, and to another machine. When no machine that is there can run it, `hive test` says why and fails.
- **Ctrl-C stops a worker and its tests,** and its run goes back at once. One that [starts by itself](#a-worker-that-starts-by-itself) is stopped with `hive uninstall worker`.
- **To take a machine out of the test runs without stopping its worker,** switch it off, by the name that Tests in [Herdr](#your-cards-in-herdr) shows, on the dispatcher's computer:

  ```sh
  hive machine off mini-1
  hive machine on mini-1
  ```

  While it is off, the dispatcher gives it no new runs, and its worker stays up. A run that it has goes on to its end, and passes or fails as its tests do. This Mac can be switched off too, as `hive machine off "this Mac"` or by the name in `~/.hive/name`, and a worker by its name with or without the user in front. The command says what it did, also when the machine was so already, and refuses a name that the dispatcher doesn't list, with those that it does. Once a machine is on again, a run that waits goes to it within about 2 seconds. The mark is kept in `~/.hive/dispatcher/off`, one name on each line, so only this computer can set it, and it holds when the dispatcher or the worker starts again. With no dispatcher running, only this computer can be named, and the mark counts once one runs. While every machine is off, `hive test` fails at once with `The tests couldn't be run.` and a line for each machine saying how to switch it on, and so does a run that waits when the last one is switched off. Tests, the Machines section, the [Machines tab](#your-cards-in-herdr) and the bottom bar show a machine that is off as `off`, and the watch doesn't list it under what needs you. The On / Off switch on each card of the Machines tab does what the command does, while a dispatcher runs.
- **To have a slow machine take only the runs that are left over,** put it in a higher tier, by the name that Tests shows, on the dispatcher's computer:

  ```sh
  hive machine tier mini-1 2
  ```

  A tier is a whole number from 1 up, and every machine is in tier 1 until it is set. The dispatcher gives a waiting run to a free machine of the lowest tier that has one, so mini-1 then gets a run only while every machine of tier 1 is busy or off. This Mac can be named as `"this Mac"` or by the name in `~/.hive/name`, and a worker by its name with or without the user in front. A machine that isn't connected can be named too, whether or not a dispatcher runs, and the command then says that its tier counts once a machine by that name connects. The command says what it did, also when the machine was in that tier already, and refuses a tier that isn't a whole number from 1 up, such as `0` or `1.5`, and a name that no worker can have. The tier counts within about 2 seconds while the dispatcher runs. It is kept in `~/.hive/dispatcher/tiers`, a `<tier> <name>` line for each machine that isn't in tier 1, so only this computer can set it, and it holds when the dispatcher or the worker starts again. `hive machine tier mini-1 1` puts it back. What the dispatcher says of how its machines stand gives each one's tier.
- **A worker that can't take runs says why,** in its own terminal and in the dispatcher's, and tries again every 5 seconds. So does one that can't reach the dispatcher, in its own.
- **A worker whose hive doesn't match the dispatcher's updates itself.** It gets no runs until it does. It pulls the default branch of hive's origin in its checkout, runs `npm install --ignore-scripts` there, says so, and starts itself again in the same terminal with the new code. After that it takes runs at once. This goes for a worker that you started with `hive worker`, and only for that reason: one that is refused for its token or its name updates nothing.
  - When it can't update, it says why, also in the dispatcher's terminal, and tries again about once a minute until it works. That is so when a change of your own in the checkout is in the way, the checkout is on another branch, origin can't be reached or `npm install` fails. Your own work in the checkout stays as it is.
  - When the latest hive doesn't match either, it says that too, and doesn't start again. The dispatcher's hive may be the older one then. Update hive on its computer, and it starts itself again.
  - When the new code can't start, the worker ends with the reason, and is yours to start again.
- **The watch tells you when a machine has vanished or can't take runs,** and why, under what needs you, such as `mini-1: can't run the tests: its worker hasn't been heard from for 30 seconds`. [The Herdr panel](#your-cards-in-herdr) shows it as unreachable. Both see it when it is back. One that you took away without Ctrl-C in its worker's terminal stays listed until you start the dispatcher again. When the dispatcher itself can't say how its machines stand, such as one that still runs an older hive after an update, the watch tells you that instead.

Each machine needs:

- **Node 24.3 or newer, and hive,** with `npm install --ignore-scripts` run in it once. Have it be a git checkout on its default branch, with no changes of your own, so that the worker can update it as above. The worker's hive has to match the dispatcher's, or it gets no runs. So a worker whose hive is older than the [sandbox](#taking-turns-with-the-tests) gets none until it has updated itself. To update hive everywhere, update it on the dispatcher's computer. [The dispatcher starts itself again](#when-the-dispatcher-stops) then, which loses no run, and each worker that no longer matches updates itself. After a reboot, a worker starts only when you [installed it](#a-worker-that-starts-by-itself).
- **`git`, `tar`, `bash` and `just`,** and whatever else the repo's `just test` doesn't install by itself. `just` has to be on the `PATH` of a login shell, which on a Mac is set in `~/.zprofile`, not in `~/.zshrc`.
- **The workers' token,** once. Copy it from the dispatcher's computer after its first start, and not `own-token`, which is beside it:

  ```sh
  ssh mini-1 'mkdir -p ~/.hive/dispatcher && chmod 700 ~/.hive/dispatcher'
  scp -p ~/.hive/dispatcher/token mini-1:.hive/dispatcher/token
  ```

- **To stay awake,** since a machine that sleeps takes no runs. `hive worker` keeps its Mac from falling asleep by idling for as long as it runs, with no change to the energy settings. The Mac still sleeps when you have it sleep or close its lid. A computer without `caffeinate`, such as one with Linux, has to be kept awake by its own settings. The dispatcher's own computer is kept awake only while it runs tests.

When macOS on the dispatcher's computer asks whether `node` may accept incoming connections, allow it, or no other machine can reach it.

**Name an address of a network that encrypts what crosses it,** such as its computer's Tailscale address, as [below](#listening-on-one-address). All of it goes over plain HTTP, so the workers' token and your code cross the network unencrypted. Whoever reads that token there can pass for a worker: they can't hand in a run, but they get your code and can say how its tests ended. Whoever can change what crosses the network can also run any command as you on each of these machines.

The tests run there as they do [on the dispatcher's computer](#taking-turns-with-the-tests), in a fresh folder in `~/hive-tests`, with the environment of the worker's terminal, or of a login shell for a worker that [starts by itself](#a-worker-that-starts-by-itself), and without [hive's keys](#the-tests) there too. On a Mac, they run in [the same sandbox](#taking-turns-with-the-tests), which keeps the keys and sign-ins of your account there from them. Otherwise, a test can do anything on each machine that your account there can.

#### A worker that starts by itself

On a Mac, one command has launchd start the worker at once, at each login, and again about 10 seconds after it ends, such as when it crashed or was killed:

```sh
hive install worker 100.101.102.103 mini-1
```

It takes the same address and name as `hive worker`. Run it again with others to have those instead. Another command stops the worker, whose run goes back at once, and has it start no more:

```sh
hive uninstall worker
```

Both work over SSH too. When nobody is signed in on the Mac's screen, the worker starts at the next login there, and hive says so. Besides [what each machine needs](#running-the-tests-on-other-machines), this takes:

- **Automatic login,** for the worker to be back after a reboot with nobody there. Turn it on in System Settings, under Users & Groups. macOS doesn't offer it while FileVault is on.
- **No other worker with that name.** Stop one that you started by hand first, such as in a `screen` session, since two can't have the same name.
- **The Tailscale address of the dispatcher's computer,** or its address in another VPN. An address on the local network, when that is the one [named for the dispatcher](#listening-on-one-address), works only once `node` is allowed under Privacy & Security, Local Network, in System Settings on the worker's Mac. macOS wants that for what launchd starts at login, though not for what you start in Terminal. Without it, the worker says that the dispatcher can't be reached, with `EHOSTUNREACH`.
- **`node` on the `PATH` of a login shell,** as `just` has to be. The install says so when it isn't there.
- **The checkout of hive to stay where it is,** since that is the one that starts. Once you have moved it, install the worker again.

What the worker says goes to `~/.hive/worker.log`, which only you can read. To start it again, such as after an update of hive, run the same `hive install worker` again.

#### Listening on one address

Put an IP address of the dispatcher's computer in the file `~/.hive/address` there, and start the dispatcher again:

```sh
echo 100.101.102.103 > ~/.hive/address
```

Until you do, it listens on `127.0.0.1` alone, so no other machine can reach it, and it says so at its start, with how to name an address. Other machines then reach it only by that address, and it refuses a connection to any other one of the computer. It says at its start which address that is. Name an address of a network that encrypts what crosses it, as Tailscale does. An address on a network that you don't trust doesn't help, since the token and your code would still cross that as plain HTTP.

- **Start each worker with that address,** as in `hive worker 100.101.102.103`. A name such as `mac.local` may lead to another address of the computer, which refuses it.
- **Nothing changes on the computer itself.** The dispatcher also listens on `127.0.0.1`, which no other machine can reach, for `hive test`, its own worker, the watch and the Herdr panel there.
- **The dispatcher doesn't start without the address.** When the computer doesn't have it just then, such as while Tailscale is off, or when the file has something that isn't an IP address, such as a name, it says so and ends. It never listens on every network instead.

Remove the file, or empty it, and start the dispatcher again, to have it listen on `127.0.0.1` alone, where no other machine reaches it.

### What the tests use

`hive compute` says how much processor time the tests took, and what as much would cost on rented machines:

```
vCPU-hours that the tests used

            today    7 days   30 days
here         3.10     21.40     80.25
mini-1       1.85      9.02     31.70

api          4.10     24.22     90.45
web          0.85      6.20     21.50

All          4.95     30.42    111.95
Runs           31       212       840
Rent        $0.20     $1.22     $4.48
```

- **`here` is your own computer.** Once you [name it](#running-the-tests-on-other-machines) in `~/.hive/name`, its row has that name, with all its runs, also those from before. Nothing in the file of the runs changes for that.
- **A vCPU-hour is one processor kept busy for an hour.** A run that keeps four busy for 15 minutes is one too. It is what the system measured for `just test` and all that it started, and not how long the run took.
- **It counts every `hive test` that ran to its end,** whether an agent or you started it, in any repo and on any machine. It also counts one that [hive ended](#the-tests) since its tests had stopped reporting, or since it went on after the last one. A run that the dispatcher ended after 1 hour isn't counted, nor is one that you or an agent stopped, and neither is what the agents themselves use.
- **Rent is the least it could be.** It is the price of Linux on AWS, which is `RENT` in [`src/runner/compute.ts`](src/runner/compute.ts), for VMs that are never idle. You also pay for one while it starts and while its tests wait. A vCPU isn't as fast as a Mac's processor for everything either, so take it as a rough figure.

Each run is a line in `~/.hive/compute.jsonl`, with its repo, its machine, how many seconds it took and how many of processor time. It also has how many whole seconds it waited, from when it was started until it had the machine that ran it to its end. That counts the time on a machine that couldn't, and the wait for [the dispatcher](#taking-turns-with-the-tests) to have its turn come. It is 0 with no dispatcher. It has whether the tests passed, how many ended when they [report it](#how-far-the-tests-are), and, when a step of a card ran them, the card's title, and its ID when it came from an issue. Lines from before hive kept these don't have them. A run of only [some areas](#the-tests) has their names as `areas`. The file stays on the computer that started the run, and only you can read it, as all in `~/.hive`.

The **Tests** view [in Herdr](#your-cards-in-herdr) has the same by machine, for all the runs since the first one and for the last 24 hours, charts of when each machine ran them, and how the last runs went.

### Routines

A routine is a task that hive has an agent do on a repo and that ends in a report. It runs from no card, has no issue and no branch, and changes nothing in your checkout. It can also give you a card for what is to be done about what it found, which hive makes an issue in Linear or on GitHub and starts [when the repo says where](#where-a-routines-card-goes). The agent can run the repo's tests as often as the routine's prompt says, and hive counts those runs.

From any checkout of the repo, or [its space's folder](#spaces), list the routines, or do one:

```sh
hive do
hive do flaky-tests
hive do security
hive do lessons
hive do test-analysis
```

The agent of `flaky-tests` runs the tests 10 times, and starts all 10 runs at once. [With a dispatcher](#taking-turns-with-the-tests), they take turns with the runs of your cards. Without one, they go one after another. The report starts with what hive itself counted, and how each run ended and on which machine:

```
10 runs on abc1234: 7 passed, 3 failed.

The tests passed in some runs and failed in others, on the same commit.

- Run 1 passed, in 48 seconds, on this Mac: run-1.txt
- Run 2 failed, in 51 seconds, on this Mac: run-2.txt
```

Below that is what the agent found. It names each test that passed in some runs and failed in others, with how many runs it failed in and what went wrong. Tests that fail in every run are listed as failing, not as flaky, and so are those that fail in every run on one machine and pass on the others. It looks for no causes.

Last comes one card for all the flaky tests. It has what each failure printed, shortened, and names the folder that has the full output. Its run [starts at research](#the-default-factory), which looks for the causes and asks you what to fix. When no test is flaky, `hive do` says that there is no card to make.

The agent of `security` looks through the repo for security vulnerabilities. It only reads, and runs no tests, so its report starts with `No runs of the tests on abc1234.` It looks at:

- **Text from outside** that reaches a shell, a path, a query or a prompt.
- **What listens on the network,** and who may connect.
- **Secrets,** and how they are read, passed on and logged.
- **The permissions of the files** that the repo's code keeps.
- **What runs with no human asked,** such as merges and workflows.
- **The dependencies and their lock file,** by what the repo shows. It can't use the web, so it doesn't check them against published advisories, and the report says so.

The report has each finding, the worst first, with its file and line, how it could be used and by whom, and how bad it is: critical, high, medium or low. Below those is a line for each thing that it looked at and found sound. The agent reads the code and tries nothing out, so a finding can be wrong, and a report with none doesn't prove that there are none.

Last comes one card for all the findings, with all that the report says of each. Its run starts at research too, which checks them and asks you which to fix. With no finding, there is no card. The agent is told to leave the values of keys and tokens out of both. Before you run it in a public repo, read [who can see the card](#where-a-routines-card-goes).

The agent of `lessons` finds the kinds of fault that keep coming back in the repo, from the descriptions of its last 100 merged pull requests. hive reads those itself before the agent starts, with your `gh` sign-in, as `gh pr list --state merged` lists them, the newest first, and puts each in the routine's checkout as a file. The agent gets no `gh` and no web, as no routine's agent does, so what hive gave it is all that it reads of GitHub. It looks in each description for three signs:

- **A review send-back,** such as "sent back" or "round 2".
- **A check that failed after the pull request opened,** such as "Fixed after a failed check".
- **Something left to the human,** such as "Left to the human" or "the human agreed to go on".

It runs no tests, so its report starts with `No runs of the tests on abc1234.` Below that come how many pull requests it read, and each kind of fault seen on 2 or more of them, the most first, with what it is, how many pull requests had it and their numbers, and whether `REVIEW.md` or a `CLAUDE.md` says it already. It reads both in the routine's checkout, which is origin's default branch.

Last comes one card, with one line to add for each kind seen on 3 or more of the pull requests and not listed already: in `REVIEW.md`'s `## Failures`, or in a `CLAUDE.md` that it names. When no kind reaches 3, there is no card. Its run starts at research, which checks the proposals and asks you which to keep. The card's pull request then waits for you, whatever `automerge` says, since a lesson instructs the agents: hive's own `hive.yaml` lists `REVIEW.md` and `CLAUDE.md` under [`automerge-except`](#merging-without-you). That list matches a path, so a `CLAUDE.md` in a folder isn't held back by the root one's entry. The card adds the path of each file that it changes and that the list doesn't hold, so its pull request changes `hive.yaml` too, which always waits for you. When `gh` can't list the pull requests, such as when it isn't signed in, `hive do lessons` says why and fails before its agent starts.

The agent of `test-analysis` finds where the repo's test runs lose time. It runs the tests 3 times, and starts all 3 runs at once, as `flaky-tests` does its 10. It reads what hive keeps of each run: how busy the processors were, from `run-1-load.txt` and on, and when each test file ran, from `run-1-files.txt` and on, as [What a routine does and keeps](#what-a-routine-does-and-keeps) says. It also reads the repo's runs of the tests over the last 30 days, as [`hive compute`](#what-the-tests-use) counted them on this computer, which hive gives it through `x-uses: 30`. It counts with the shell from those files, not from memory, and looks for no fix. Below hive's own counts, its report has six headings, in this order, each with its numbers and whether it is a finding:

- **The tail.** The use between two samples is the processor seconds between them over the seconds between them, and the peak is the highest. The tail is the end of the run from when the use last fell below half the peak, with the test files that ran in it. A finding when it is 15% or more of the run in at least 2 of the 3 runs.
- **Before the tests.** From the start of the run until the first test file started, with its share of the run and its average use. A finding when it is 10% or more of the run in at least 2 of the 3 runs.
- **Processors left idle.** The average use over the run against the machine's processors. A finding when it is under half in at least 2 of the 3 runs.
- **The slowest.** The 10 test files that took longest, by the median over the runs, and the 10 slowest tests where the output gives each test's time. A file is a finding when it alone takes 20% or more of the run's seconds.
- **The machines.** From the 30 days of runs, the full runs that passed, with no areas: for each machine with 10 or more, how many, their median seconds, and the median of their processor seconds over their seconds. A finding for each machine whose median seconds are 25% or more over the fastest machine's.
- **Waiting in line.** From the 30 days of runs, the share that waited 60 seconds or more for a machine, and the median and the 90th percentile of the wait. A finding when that share is 10% or more.

Where the facts for a heading are missing, such as when the tests report no files, or the 30 days have no run, it says so there, and that heading is no finding. Last comes one card for all the findings, with how many runs there were and on which commit, how many runs of the 30 days there were and from which days, and each finding with its numbers, the one that costs the most seconds first. Its title says that the test runs lose time. Its run starts at research, which looks for the causes and asks you which to make faster. With no finding, there is no card. The card calls the machines `machine A`, `machine B` and on, though the report names them.

#### Where a routine's card goes

With this in `hive.yaml` at the repo's root, hive makes the card an issue of the Linear team with that key, and starts it:

```yaml
issues: LAB
```

With `github` in place of the key, in small letters, it is an issue of the GitHub repo that you run hive from:

```yaml
issues: github
```

`hive do` then prints the issue's link and the card's folder, and ends once the card's first step has started:

```
hive made the card an issue: LAB-123 Fix the flaky test of the timer, https://linear.app/acme/issue/LAB-123/fix-the-flaky-test-of-the-timer
The card runs in <repo>-worktrees/lab-123-fix-the-flaky-test-of-the-timer, on the branch card/lab-123-fix-the-flaky-test-of-the-timer, through hive's factory default.
LAB-123 is now In Progress.
Running research, with foreman. This can take a few minutes.
```

In a chat, `hive do` has ended by then, so all that this section says it prints is in [the file that it named](#what-a-routine-does-and-keeps).

- **The card runs on by itself,** also once the terminal or the chat is closed. It goes through the factory that the repo's [space](#spaces) names, and the Dashboard shows when it asks you something. What it prints is in a file, whose path `hive do` gives.
- **A Linear issue is made in the team's first status of the type unstarted,** by the team's own order, such as Todo, as a [sub-issue](#breaking-a-card-down) is, or in its default status when it has none. It then moves on to In Progress as the card starts.
- **A Linear issue also gets the label of the repo's [space](#spaces),** such as `Space/hive`, when the team or the whole workspace has it, as the watch needs to [start it from Todo](#what-todo-starts). hive makes no label, so without it the issue is made without one, as it is when the repo is in no space. A GitHub issue gets none.
- **It starts at the step that the routine's label leads to,** such as research, also when the issue didn't get that label.
- **A GitHub issue isn't moved to In Progress,** since it has only open and closed, so that line isn't there.
- **When `hive watch` finds the new issue in Todo with the space's label and starts it first,** `hive do` says `Something else, such as hive watch, has started the card already, so hive do leaves it to that.`, and exits with 0. The watch goes by the issue's own labels, so an issue that didn't get the routine's label then starts at the factory's first step.
- **When the card can't be started,** `hive do` says why and how to start it, which is `hive run` with the issue's link, and exits with 1. That is so too when the repo is in no [space](#spaces) or in more than one, or the space's `hive.yaml` can't be used, so put that right first. The Dashboard has the reason as well. A Linear issue that has the space's label and is still in Todo is also started by a watch that runs for the repo, once what stopped it is put right. With a GitHub issue, `hive run` then starts it at the factory's first step, since hive [reads no labels there](#starting-at-another-step-by-a-label). The issue and the report are kept. When the card has its worktree by then, `hive resume` there goes on with it.

When the issue that an earlier run of the routine made is still open, hive adds the card's text to it as a comment, and makes no second issue. It then prints only this:

```
hive added what it found to the routine's open issue, as a comment: LAB-123 Fix the flaky test of the timer, https://linear.app/acme/issue/LAB-123/fix-the-flaky-test-of-the-timer
```

- **Only an issue that hive has just made is started.** Adding a comment starts nothing.
- **A comment isn't part of a card.** hive [reads an issue without its comments](#hive), so the agents don't see what a later run added, whether the issue's card is running or starts after that. To have them see it, put it in the issue's description before you start the card.
- **The issue gets the routine's label** when the team or the whole workspace has it, in the group that the routine names. On GitHub, which has no groups, that is the repo's label whose whole name is the same, such as `Flow/research`, capitals too. hive makes neither a label nor a group for a routine. Only the label of a repo's [space](#spaces), and its group, are made, by the watch, as [What Todo starts](#what-todo-starts) says. Without the label, it makes the issue all the same, and says so in one line.
- **The issue's last line names the routine and the repo,** such as `Made by hive's routine flaky-tests, in the repo api.` hive finds the open issue by that line, so leave it there, on a line of its own. With more than one such issue open, the newest gets the comment. With none, such as once it is closed, hive makes a new one.
- **On GitHub, only an issue that your own account wrote counts,** which is the one that `gh` is signed in as, since anyone can open an issue with that line in a public repo.
- **In a public repo, anyone can read the issue and its comments.** The card names the report's folder only as `hive-reports/<name>`, and the routine's agent is told to leave out home folders, user names and names of machines. hive doesn't check what the agent wrote. With `issues: github` there, the card of `security` shows everyone its findings before they are fixed. To have that card only printed, leave `issues` out of `hive.yaml`, which holds for every routine.
- **It needs a key for Linear that may write,** or for `github`, `gh` signed in as an account with at least the role Triage in the repo, as [further up](#hive). No agent gets the key, since hive makes the issue or the comment itself once the agent has ended.
- **In a fork with a remote called `upstream`,** `github` is the repo that this leads to, as for `#12`.
- **When that can't be done,** such as with no key, no such team, or an account that can't manage the repo's issues, `hive do` says why, prints the card and exits with 1. The report is kept. When hive can't look for the open issue, or can't add the comment, it makes no issue either, since that could be a second one.
- **Only `hive.yaml` on the default branch on GitHub counts,** as for [its other keys](#more-commands-for-the-agents).

With no `issues` there, hive makes no issue. It prints the card, with its title, its text and the label to give it, for you to make an issue of as it is:

```
The card to make, with the label Flow/research:
```

#### Where the pr step's cards go

When a check fails on a card's pull request and [the pr step](#the-default-factory) finds that the card's change doesn't explain it, the step gives a card for each test that failed. With `issues` in `hive.yaml`, as [above](#where-a-routines-card-goes), hive puts each card in an issue there once the step has ended, and starts the card of each issue that it made. The hand-off then ends with the issue's link in place of the card's text, and what became of the start:

```
Card 1 of 2, Fix the flaky test of the timer:
hive made it an issue: LAB-123 Fix the flaky test of the timer, https://linear.app/acme/issue/LAB-123/fix-the-flaky-test-of-the-timer
Its card has started at research, in a hive of its own.
The card runs in <repo>-worktrees/lab-123-fix-the-flaky-test-of-the-timer, on the branch card/lab-123-fix-the-flaky-test-of-the-timer, through hive's factory default.
```

- **There is one issue for each case,** which is the test's file and full name. The issue's last line names the case by a short hash, with its spaces made even, and the repo, such as `Made by hive for the failed case 3f2a9c81d04e, in the repo api.` hive finds the open issue by that line, so leave it there, on a line of its own.
- **When an open issue has that line,** hive adds the card's text to it as a comment, and makes no second issue. The hand-off then has that issue's link. A closed issue, another case or another repo gets a new issue. On GitHub, only an issue that your own account wrote counts, as for a routine.
- **When the step runs again after your answer,** and the watch has seen no new failure since, hive adds nothing more for a case that the run has put in an issue already, and the hand-off has that issue's link again.
- **The card of an issue that hive made starts by itself,** as [a routine's](#where-a-routines-card-goes) does: it gets a worktree, and runs on in a hive of its own, also once the card's own hive has ended. It goes through the factory that the repo's [space](#spaces) names, and the hand-off says where it runs and whose factory that is. It starts at the step that the step's label leads to, such as research, also when the issue didn't get that label. That is so whether the card's steps run in the terminal or in a watch's hive, and with a GitHub issue too.
- **Only an issue that hive has just made is started.** Adding a comment to an open issue starts nothing, and nor does a case that the run put in an issue already. Those hand-offs end with `To start its card: hive run` and the issue's link.
- **When something else, such as `hive watch`, started the card first,** the hand-off says `Something else, such as hive watch, has started its card already, so hive leaves it to that.`, and no second card starts.
- **When the card can't be started,** the hand-off says why, and how to start it: `hive run` with the issue's link, or, when the card has its worktree by then, `hive resume` there. hive starts a card only once: a hive that was stopped before it had tried starts it before it asks you, and one that has tried doesn't try again.
- **When every card is in an issue, the card waits for those issues, and doesn't ask you.** It is at its end, as a card that waits on its pull request is: no question is posted on its issue, and the issue doesn't move to Needs Human. `hive run` ends with a line that names the issues, and says that `hive watch` goes on with it. hive marks the card's own issue as blocked by each of them, where both are in the same tracker, such as Linear, once. A card from typed text, or from an issue in another tracker, gets no such mark, and waits all the same. When the mark can't be made, the card still waits, and its hand-off ends with why, so that you can make it yourself.
- **While any of them is open, and the others are done, the watch leaves the pull request alone,** with no update, send-back or merge, and lists the card under what is in hand, as `waits for LAB-21 Fix the flaky test of the timer, <link>, before its failed check on <pull request> is seen to`. So does [the Dashboard](#your-cards-in-herdr), as On PR, also with no watch running. When the watch can't read whether they are closed, the card waits on, and the watch says why once, until that changes.
- **Once they are all closed as done,** the card goes on by itself. That is a completed status in Linear, or closed as completed on GitHub, as the watch leaves an issue whose pull request merged. The watch updates the card's branch with its base, also when it had done so for the same commit before the wait, and waits for the new checks. When those pass, the pull request goes on like any other, to you or to [auto-merge](#merging-without-you). When a check fails on the updated branch too, the update fails or brings no new commit in 3 minutes, or the branch isn't behind, the card goes back to its pr step, which judges the failure anew.
- **When any of them is closed with nothing merged,** the card asks you at once, also while others are open. That is canceled or a duplicate in Linear, or closed as not planned or as a duplicate on GitHub. The watch puts a line at the start of the hand-off that says which issue it was, and asks you as at any question: on the card's Linear issue, which moves to Needs Human, and in Herdr, under what needs you. See whether the failed check still fails. `hive answer` goes on with it as with any question.
- **`hive stop` holds a card that waits,** and turns its auto-merge off, as for any card that waits on its pull request. A conflict that comes meanwhile is left until the wait ends.
- **Where any card isn't in an issue,** as with no `issues` or when it couldn't be made, the card waits for you at once, with the pull request open as it is. Either way, a start that failed doesn't fail the card.
- **The issue gets the step's label,** such as `Flow/research`, where the tracker has it, as a routine's does, and the hand-off says when it has none. `hive run` on a GitHub issue starts its card at the factory's first step, since hive [reads no labels there](#starting-at-another-step-by-a-label), so the hand-off says so when it gives that command.
- **The question that hive posts on the card's own Linear issue** has the same links and what became of each start, since hive puts the cards in issues and starts them before it asks.
- **When the issue can't be made or added to,** such as with no key, the hand-off has the card's title and text, with why. The card then waits for you, and fails over nothing. With no `issues`, it has the card's title and text as before.
- **When hive is stopped partway,** it puts the rest of the cards in issues, and starts the cards of those that it made, as the card goes on, before it asks you or waits for the issues, and none of those it noted already. It marks the card's issue as blocked then too, if it hadn't tried.
- **It needs the same key as a routine's card,** and no agent gets it: hive makes the issue or the comment itself once the step has ended. The step's prompt tells the agent that the issue can be public.

#### What a routine does and keeps

- **It works on the latest commit on origin's default branch,** in a checkout of its own in `<repo>-worktrees`, which goes when the routine ends. What you have changed or committed yourself isn't in it.
- **The runs go through [the dispatcher](#taking-turns-with-the-tests) while that runs,** in a queue under the routine's name. So a card's run that comes meanwhile waits for one of them to end, and not for all. With no dispatcher, they are all on your own machine, one after another. They then don't wait for the runs of your cards, and can run beside one. They count in [`hive compute`](#what-the-tests-use), and are in [the log](#the-log), with the routine as what ran them.
- **The report is kept in git's own folder,** beside the log, in a folder of its own in `hive-reports`. hive prints where. It is `report.md` there, and `run-1.txt` and on have what each run printed. Only you can read them. A run that was stopped isn't kept or counted there. hive never removes a report, so delete the folders you no longer need. The card isn't kept there: it is only made an issue and started, added to one as a comment, or printed.
- **How busy the processors were through each run is kept beside its output,** as `run-1-load.txt` and on, in the report's folder and in `.hive-runs/` for the agent, with the run here or through the dispatcher. Its first line is `processors` and how many the machine that ran the tests has. Each line after that is the whole seconds since the tests began and the processor time that the run and all that it started had taken by then, such as `35 182.40`: every 5 seconds, and once more at the end. The last is never more than the run's `cpu` in [`hive compute`](#what-the-tests-use). hive looks at the run's processes once a second, so the time that a process takes after the last look before it ends is missed, as is all of one that starts and ends between two looks. A run that was stopped has none, as it has no output, and so does a run from a worker with an older hive.
- **When each test file ran is kept beside it too,** as `run-1-files.txt` and on, in the same two places, where the tests report each test file as it starts and ends, as hive's own do in `HIVE_TESTS_REPORT`. Each line is a file that ended, in the order they started: the whole seconds since the tests began that it was seen to start and to end, on the same clock as `run-1-load.txt` and right to within a few seconds, and then its name, such as `12 40 test/runner/worker.test.ts`. A file that never ended has no line. Tests that report no files get no such file, nor does a run that was stopped or one from a worker with an older hive.
- **A record of the routines is kept beside it,** `hive-routines.jsonl`, for [the Routines tab in Herdr](#your-cards-in-herdr). Each routine adds a line as it begins, with the time, its name, the name that its report's folder is to have, as `id`, and the process that does it, as `by`. One that ends with no report adds a line with `how`, which is `stopped`, `killed` or `failed`, how many `runs` of the tests had ended, and `why` when it failed. One that has no line for its end, and whose process is gone, was killed with no chance to add it. A routine that ends with a report adds a line with the time, its name, how many runs passed and failed, and why the agent gave no report if so. Another line with the same `id` has what became of its card, and the last such line counts. Deleting a report leaves its lines there.
- **Failed tests are a result,** so `hive do` then exits with 0 too, unless it can't make the card an issue, add it to one or start it. When the tests can't be run at all, such as with no `just`, it says why once the agent has ended, and fails with no report. A repo whose `justfile` has no `test` recipe counts as one whose tests fail, and the output of each run says so.
- **A routine with `x-pulls` needs `gh`, signed in,** as `lessons` does. hive reads the merged pull requests with it before the agent starts, in the checkout that you run `hive do` from, and fails with what `gh` said when it can't. They are in `.hive-pulls/` in the routine's checkout, as `pull-123.md` and on, which git ignores there, and go with that checkout. They aren't kept beside the report.
- **A routine with `x-uses` is given the repo's runs of the tests over that many days,** as `test-analysis` is. Before the agent starts, hive writes each line of `~/.hive/compute.jsonl` whose repo is this one and that ended in those days to `.hive-uses/uses.jsonl` in the routine's checkout, the oldest first and without its card, and tells the agent how many there are and what each key means. With none, or with no `compute.jsonl`, the file is empty. When `compute.jsonl` can't be read, `hive do` says why and fails before its agent starts. Git ignores `.hive-uses/` there, and it goes with that checkout, as `.hive-pulls/` does.
- **The agent can only read, and run `hive test`,** as [below](#what-an-agent-can-do). It runs on your Claude Code sign-in, or the account that `~/.hive/account` names, in [Subscription mode](#hive), and on your Anthropic API key in API mode. The report counts every run of the tests that it makes and that ends, from what hive noted of each, whatever the agent says.
- **When the agent gives no answer,** such as when Claude Code isn't signed in, in Subscription mode, or when the keychain has no key, in API mode, the report has hive's counts and why there is no more. `hive do` then says why and fails, and the output of the runs is kept.
- **Ctrl-C stops the routine, its tests and its agent.** Those of its runs that wait for their turn are cancelled too. It then keeps no report, and no output of the runs before, only the line in the record that it was stopped, and after how many runs. Stop on the routine's row [in Herdr's Routines tab](#your-cards-in-herdr) does the same. So does `kill`, but the line then says that it was killed. `kill -9` ends only the hive that does the routine, so the routine's checkout stays, and its agent can go on.
- **In a chat, the routine runs on by itself,** also once [the chat](#your-cards-in-herdr) is closed. `hive do` ends there with 0 once the agent has started. What it would print in a terminal goes to `hive-output-<routine>-<process>.txt` in the repo's `.git` folder, and the command prints that path. Read there or in the Routines tab how the routine ended, since the exit code doesn't say. The file stays when the routine's checkout goes, and nothing clears it away. With no terminal for Ctrl-C, Stop on the routine's row in the Routines tab ends it, and so does the `kill` with the routine's process that the command also prints.

To write one, add a folder to `routines/` in hive's own checkout. Its name is what `hive do` is given. It holds a `factory.yaml` as a factory does, in the Open Factory Spec:

```yaml
schemaVersion: "0.1"
name: Flaky tests
description: What it does, for the list that hive do prints
repositories: []
workerDefaults:
  harness: { type: claude-code, model: "" }
blueprint:
  worker: judge
  start: { to: judge }
  stages:
    judge:
      worker: judge
      x-model: opus
      x-card: Flow/research
      prompt: { file: stages/judge.md }
      outputs: What the report has, in a line
      to: end
```

- **The `blueprint` has one step,** which the agent does. hive refuses a routine with none or more than one, or whose step has a gate or `x-web`.
- **`workers/judge/worker.md`** says who the agent is, as in a factory.
- **`stages/judge.md`** says how many times to run the tests, what to look for in the runs, and what the report is to have. Nothing in `src/` knows that. To have `flaky-tests` make 3 runs, change each 10 there, also in the command that waits for the last run. Runs in the background can go on at once, and those in the foreground go one after another. A prompt can also ask for no runs, and the report then starts with a line that says there were none. The key `x-test-runs`, which once said how many, is refused.
- **`x-card`** is hive's own key, with the label of a card. The agent then gives a card beside its report, with a title and a text, or none when there is nothing to do. `stages/judge.md` says what the card is to have. Leave the key out for a routine that gives only a report. A step of a factory can have it too, as the default factory's [pr step](#the-default-factory) does. Its agent can then give up to 20 cards beside what it asks you, each for a test that failed, and hive puts each [in an issue](#where-the-pr-steps-cards-go) where `issues` in `hive.yaml` says, or else adds them to the end of the hand-off with the label to give them.
- **`x-pulls`** is hive's own key too, at the top of `factory.yaml`, beside `name`, as in `x-pulls: 100`. hive then gives the agent the descriptions of that many of the repo's last merged pull requests, as files, as [`lessons`](#routines) has them, and tells it where they are. It is a whole number from 1 to 1000. Leave it out for a routine that reads none.
- **`x-uses`** is hive's own key too, beside `x-pulls`, as in `x-uses: 30`. hive then gives the agent the repo's runs of the tests that ended in that many days, as [`test-analysis`](#routines) has them, and tells it where they are. It is a whole number of days from 1 to 365. Leave it out for a routine that reads none.

hive itself tells the agent what it may do, which commit it is on, where its runs are kept, which pull requests and runs of the tests it was given, and how to give a card. What the agent answers is the report, below hive's counts, and the card, above a line from hive that says where the report is.

In a routine's checkout, `hive test` prints only one line, which says how the run ended, on which machine, and which it was. The runs have their numbers in the order that they ended. All that the tests printed is in `.hive-runs/` there, as `run-1.txt` and on, with [the tests that failed](#the-tests) at the end. `runs.txt` there lists the runs as the report does. Git ignores that folder, through a line that hive adds to git's own `info/exclude`, so that each run is logged as on the same code.

### The log

hive adds a line to a log each time a step starts or ends, and each time the tests that a step or a routine runs do. The repo's cards share one, `hive-log.jsonl` in git's own folder, which only you can read, and it stays after a card has merged.
Each line has the time, the card, when its run began, the step and what happened:

| Event | Meaning |
|---|---|
| `started` | The step began. With no other line after it, it is still running, or you stopped it, or hive ended with no chance to say so |
| `done` | It handed off, and `next` is where the card went |
| `needs-human` | It asked you something |
| `failed` | It said it couldn't be done |
| `crashed` | Its session gave no answer, and `why` says what Claude Code said. When that was since the session stopped at a usage limit, `limit` is `"usage"`, with `resets`, the time in UTC when the limit starts again, where Claude Code said it. When it was since the account or API key had no credit left, `limit` is `"credits"` |
| `killed` | hive was killed during the step, such as when its terminal was closed. The line has no session and no cost |

Tests have the step that ran them as their step, such as `build/tests`, and end as `passed` or `failed`. Their time is part of that step's time too. When they report how far they are, `tests` says how many there were. Their line as they end has `cpu`, the processor seconds that they took, with all that they started, when that is known. A run that went through [the dispatcher](#taking-turns-with-the-tests) also has `waited`, how many whole seconds it waited in line for a machine, which is 0 when one took it at once. A run with no dispatcher never waits, so it has no `waited`. Their `seconds` is the whole time, the wait in line included. Lines from before hive kept these don't have them.

A [routine](#routines)'s runs of the tests are there too, beside those of the cards. They have no card and no `run`, and their step is the routine's name with `/tests` after it:

```json
{"time":"2026-12-15T09:12:41.000Z","step":"flaky-tests/tests","commit":"1895e6191c2f35ee86f96823770ed2261b6c9eb9","event":"passed","seconds":48,"tests":185,"waited":3,"cpu":161.42}
```

Both lines of a run of the tests have `commit`, the full hash of the commit that the checkout was on as the run started. They also have `uncommitted`, which is `true`, when the checkout had changes then that weren't committed, so that the tests ran on other code than the commit's. A new file is such a change, and a file that git ignores isn't. Lines from before hive kept these have neither.

Both lines also have `tree`, the hash of the git tree of all that the checkout had as the run started: its commit, with the changes that weren't committed and the new files, but not the files that git ignores. It is the tree that a commit of all of that would have, so two runs on the same content have the same `tree`, whether it was committed or not. hive makes it in a copy of the checkout's index, which leaves the checkout's own index and files alone. Lines from before hive kept it have none, and so does a line where git couldn't make it.

The `failed` line of a run has `failedTests` when the tests report which failed, as [the tests](#the-tests) can. Each has the test's full `name`, as hive prints it at the end of a run that failed, and its `file` from the repo's root, when the report has it on the first line below the test's, with its line number, which `failedTests` leaves out:

```json
{"time":"2026-12-21T09:14:02.000Z","card":"lab-12-a-card","run":"2026-12-21T09:01:40.000Z","step":"build/tests","commit":"1895e6191c2f35ee86f96823770ed2261b6c9eb9","uncommitted":true,"tree":"9c1e3f0a7d2b5e8c4f6a1b3d5e7f9a0c2b4d6e8f","event":"failed","seconds":170,"tests":185,"failedTests":[{"name":"a test that waits for a timer","file":"test/timer.test.ts"}]}
```

When only [some areas](#the-tests) of the tests ran, both lines have their names as `areas`, such as `["runner","step"]`, and `tests` is how many those had. A run of all the tests has no `areas`.

A line for a step that ended also has how many seconds it took, its Claude Code session, and what it cost in dollars.
The cost is Claude Code's own estimate, which isn't what you pay on a subscription. After a watch is stopped in the middle of a step, the next cost can come out too low.

The `done`, `needs-human` or `failed` line of [a step that gives its findings](#asking-a-step-for-its-findings) has `findings` when it gave any: one item for each, in the order given, with its `grade` and its `class`, as the step's prompt has them. The default factory's review step gives one for each finding of its round, and one with the grade `Not met` for each Done when item that it found not met. A line with none, a `crashed` or `killed` line, and lines from before hive kept them have no `findings`:

```json
{"time":"2026-12-21T10:02:11.000Z","card":"lab-12-a-card","run":"2026-12-21T09:01:40.000Z","step":"review","event":"done","next":"build","seconds":412,"cost":1.84,"session":"5f0c2a9e-7d1b-4c3a-9e8f-2b6d4a1c0e7f","findings":[{"grade":"Important","class":"missing error check"},{"grade":"Not met","class":"test not seen to fail"}]}
```

So `jq -c 'select(.findings)' .git/hive-log.jsonl` shows each such line.

To see how often each step ran, how long it took and what it cost, run `hive log` from any checkout of the repo, a card's worktree too. It prints a line for each step that has ended, the tests of a step such as `build/tests` among them, sorted by name, with every line of it that has a time:

```
build: 41 runs, 512 minutes, $63.10
build/tests: 77 runs, 230 minutes, 41 of them waiting, $0.00
plan: 40 runs, 118 minutes, $21.45
review: 44 runs, 96 minutes, $18.02

Sent back from review to build: 6 times, on 5 cards
Findings: 7, on 4 cards
  4 Important: missing error check
  2 Not met: test not seen to fail
  1 Minor: unclear name
Asked the human: 9 times, on 7 cards
Test runs that failed: 14, on 8 cards
Flaky runs: 3, on 2 cards
```

The tests of a step say how many of their minutes they waited in line for a machine, from the `waited` of the lines that have it. With no `waited` on any of a step's lines, its line has no such part.

The lines after the steps count the reviews that handed off with `next` back to build, the findings that the steps logged, the steps that ended `needs-human`, the runs of the tests that ended `failed`, and the flaky runs, each with how many cards they were on.

`Findings` counts every item of every line's `findings`, whatever its step, and the cards of those lines. Under it is a line for each kind, a kind being a grade with a class, compared with no regard to case and shown as it was first logged, with how many there were. The kinds go by count, largest first, and those with the same count by grade and then class, in the order of the alphabet. At most 10 are shown, and a last line such as `  and 3 more kinds` says how many more there are. A line with no `findings`, as an older hive wrote, counts as none, as does an item without a string `grade` and `class`. With no finding, the line is `Findings: 0`, with no kinds under it.

In all of these lines, two runs of a card count as two cards, and a routine's runs of the tests count as runs but are on no card. With no flaky run, the last line is `Flaky runs: 0`. With no log yet, it says that nothing is logged. A line that it can't read, such as one cut off when the power went, is skipped, and a note at the end says how many were.

A flaky run is a run of all the tests that failed, and that a run of all of them that passed on the same `tree` followed, in the same run of the card, or by the same routine. So the code that failed passed unchanged, and the failure wasn't the card's own. Each such failure counts, so two failures and then a pass on the same tree are two. A run of only some areas doesn't count, on either side, since two of those may have run other tests. Nor does a run that was stopped, which has no line of how it ended, nor a line with no `tree`, as those from before hive kept it.

When a card's `hive test` of all the tests passes and so makes a flaky run, hive files each test that failed in it as a card, where `issues` in `hive.yaml` says, as it does [the pr step's cards](#where-the-pr-steps-cards-go) for a case that the change doesn't explain. Its case is the test's file and full name, such as `test/a.test.ts > a test`, so an open issue that hive made for the same case gets a comment in place of a second issue. The card names the case, the step and the card, the commit, and that the same code passed in the next run, and no folder or machine. That `hive test` prints the issue's link on stderr. With no `issues`, or when the failed run named no test, it files nothing. When filing fails, as with no network, it says why once, and `hive test` ends as the tests did.

To list the tests that failed in runs of all the tests whose `tree` also passed a run of all of them, with how many times each did, most first, run this. These tests are likely flaky:

```sh
jq -rs 'map(select(.tree and (.areas | not) and (.event == "failed" or .event == "passed"))) | group_by(.tree)[] | select(any(.event == "passed")) | .[] | select(.event == "failed") | .failedTests[]? | "\(.file // "?") \(.name)"' "$(git rev-parse --git-common-dir)/hive-log.jsonl" | sort | uniq -c | sort -rn
```

### The events file

hive writes a line to `~/.hive/events.jsonl` at each moment that you may care about, for something else to bring to your phone, such as [the notifier](#telegram-notifications), which sends each line to your Telegram chat. Which events it sends is up to you, in `~/.hive/notify`, as [Telegram notifications](#telegram-notifications) tells. There is one file for the whole computer, which only you can read. Every hive on the computer adds lines to it, each in one write, so that several can write at once. Writing an event never waits on the network, and it never stops a card: when the file can't be written, hive says why once on stderr, the event is lost, and the card goes on.

| Event | When |
|---|---|
| `started` | A card gets its worktree, whoever started it |
| `needs-human` | A run stops to ask you, at a step's question or at a gate in the factory. It is written once for each stop, also when the card is run again before you answer |
| `failed` | A step says that it can't be done, or its session crashes, unless you had stopped it, or the card stops because it keeps going round |
| `pr-opened` | A step hands off to the end with a link to a pull request that no earlier hand-off of the card gave |
| `waiting-on-you` | The watch sees that the card's open pull request needs you, as when it is held back from auto-merge, and it didn't need you when the watch last looked. A card that you stopped, or that isn't at its end, has none |
| `limit-wait` | A step's session starts to wait for a Claude usage limit to reset, as `build waits for the weekly limit, until Mon 6am`. It is written once for each wait, not for each retry within it, and once more for a later wait after the session went on. A routine's session writes none |
| `merged` | The watch sees the card's pull request merged |
| `routine-ended` | A routine ends with its report, or fails |

Each line has:

| Field | What it is |
|---|---|
| `id` | Unique to the line |
| `time` | When it was written, in UTC |
| `event` | One of those above |
| `repo` | The main folder of the repo |
| `summary` | One short line on what happened |
| `card`, `title`, `worktree` | The card's name, its title and its worktree. A routine's event has none |
| `issue`, `pull` | The links to the card's issue and pull request, where it has them |
| `question` | Of `needs-human`: what you are asked, which is the step's brief, or its hand-off when it gave no brief, or the gate's own question |
| `recommends` | Of `needs-human`: whether a plain yes takes the answer that the step recommends. At a gate it is `false`, since only approve goes on there |
| `routine` | Of `routine-ended`: the routine's name |

```json
{"id":"0b6f6f5e-3c1a-4a43-9b8e-6f1d2d0c9a51","time":"2026-12-19T09:12:41.000Z","event":"needs-human","repo":"/Users/me/projects/api","card":"lab-12-export-orders","title":"Export orders","worktree":"/Users/me/projects/api-worktrees/lab-12-export-orders","issue":"https://linear.app/acme/issue/LAB-12/export-orders","summary":"plan asks you: Text or a number?","question":"Text or a number?","recommends":true}
```

The file is kept small: once its oldest line is more than 8 days old, the next hive that writes to it drops every line older than 7 days.

### Spaces

A space is a folder in `~/.hive/spaces` for repos that belong together. It names the factory that their cards go through. This makes one called `acme`, with the repo whose main folder is `~/code/api`:

```sh
hive space new acme --repo ~/code/api
```

That makes `~/.hive/spaces/acme/hive.yaml`, which says `factory: hive:default`, and the link `~/.hive/spaces/acme/repos/api` to `~/code/api`. To point it at another repo, run `hive space repo acme ~/code/web`.

- **`hive space new <name> --repo <main folder> [--factory <factory>]` checks all of it first,** and writes nothing when one check fails. It then says why and exits with 1:
  - **The name** has to be free in `~/.hive/spaces`, and the name of one folder there: not empty, with no `/`, and not starting with `.`, as `..` does.
  - **`--repo`** has to name the main folder of a git checkout, and not a worktree, a folder inside a checkout, a plain folder or one that is missing. No other space may have the repo already, since no card starts in a repo that is in more than one.
  - **`--factory`** is written in `hive.yaml` as it is given: a bare name, `hive:<name>` or `space:<name>`, as below. A new space has no factories of its own yet, so it has to be one that hive ships, and one that can be used. For one that can't, hive lists what is wrong with it, as `hive factories` does. With no `--factory`, it is `hive:default`.
  - **`--dry-run`** makes every check and prints the lines of `hive.yaml` and the link that it would make, and writes nothing.
  - **`--json`** prints the same for a program: `{ "space", "folder", "written", "hiveYaml": { "removed", "added" }, "links": { "made": [{ "link", "to" }], "removed" }, "untouched" }`, where `written` is false with `--dry-run`, and `untouched` holds notes on what it left alone, such as the label in Linear that the watch makes. A refusal is `{ "refused": "<why>" }` on stdout, with exit 1.
  - **The space is made whole or not at all:** hive builds it in a folder whose name starts with `.`, which nothing reads as a space, and then gives it its name.

- **`hive space rename <space> <new name>` renames the space's folder,** as in `hive space rename acme shop`, and prints the old folder and the new one. Its `hive.yaml` and the links in its `repos` go with it as they are. It checks all of it first, and changes nothing when one check fails. It then says why and exits with 1:
  - **The space** has to be a folder in `~/.hive/spaces` whose name doesn't start with `.`.
  - **The new name** is checked as `hive space new` checks a name: free, the name of one folder, and not starting with `.`.
  - **No card may be under way through one of the space's own factories,** in any repo of the space: one whose worktree holds a run whose factory is in the space's `factories/`, whatever step it is at. Such a card would lose its factory. hive names each card's worktree, and says to finish or stop those cards first. A card through one of hive's factories doesn't stop it.
  - **What it leaves as it is,** it says after `Left as it is:`. When the repo's `hive.yaml` names a Linear team in `issues`, it gives how many open issues of that team still have the label `Space/<space>`, which the watch won't start from Todo until they have `Space/<new name>`. When Linear can't be asked, as with no key, it still renames, and says that the count couldn't be read, and why. When a `hive watch` runs for the repo, it says to start it again. Without `--label`, hive leaves the label in Linear as it is.
  - **`--label` renames the label `Space/<space>` to `Space/<new name>` in Linear too,** as in `hive space rename acme shop --label`, in the team that the repo's `hive.yaml` names in `issues`, so that the open issues keep it and still start from Todo. The team's own label goes before one of the whole workspace. hive asks Linear first, and renames the folder only once the label is renamed, and says both. When the team has no `Space/<space>`, it renames the folder and says that there was no label to rename. It then doesn't count the issues with the old label. On top of the checks above, it refuses, and renames neither, when there is no Linear key, Linear refuses or fails, the space has no repo or more than one, the repo's `hive.yaml` names no Linear team in `issues`, or the team has `Space/<new name>` already.
  - **`--dry-run`** makes every check, with `--label` Linear's lookups too, says what it would rename, and changes nothing, in Linear or on disk. **`--json`** gives the shape of `hive space new`, with empty `hiveYaml` and `links`, and `"renamed": { "from", "to" }`, the old folder and the new one. With `--label` it adds `"label": { "from", "to" }`, the label's old name and new one, or `null` when there was none to rename. A refusal is `{ "refused": "<why>" }`, with exit 1.

- **`hive space repo <space> <main folder>` makes that repo the space's one repo.** It removes every link in the space's `repos`, also one that leads nowhere, and makes one to the repo, named after its folder. It prints each link that it removed and the one that it made. It never touches a repo, only the links, and it leaves `hive.yaml` as it is. It checks all of it first, and when one check fails it changes nothing, says why and exits with 1:
  - **The space** has to be a folder in `~/.hive/spaces`.
  - **The folder** has to be the main folder of a git checkout, as `--repo` of `hive space new` has to, and no other space may have the repo already.
  - **Everything in `repos`** has to be a link, since hive removes only links. It names each that isn't, such as a folder or a `.DS_Store`, to move out of the way.
  - **`hive space repo <space> --remove`** removes the links and makes none. It says that no card starts in the space until it has a repo again, and gives the `hive space repo` line that adds one.
  - **A `hive watch` that runs for the old repo or the new one** is named, with its pid, since it has to be stopped and started again.
  - **`--dry-run` and `--json`** work as they do for `hive space new`. `hiveYaml` is then empty, `links` has what was made and removed, and `untouched` has the notes on the watches and on a space left with no repo.

- **`hive space factory <space> <factory>` sets the factory that the space's `hive.yaml` names,** as a bare name, `hive:<name>` or `space:<name>`, as below. The file's comments and other keys stay as they were, and a space with no `hive.yaml` gets one. It prints the lines of `hive.yaml` that changed, and that cards under way keep the factory that they started with. It refuses, with exit 1 and nothing written, a space that isn't there, a factory that neither the space nor hive has, with those that they have, one that can't be used, with what is wrong with it as `hive factories` gives it, and a `hive.yaml` that isn't YAML, which you then put right by hand. `--dry-run` and `--json` work as for `hive space new`, with no links.

- **`hive space design <space> system|prototypes <link>` sets that design's link under `design` in the space's `hive.yaml`,** as [Designs that a space or a repo names](#designs-that-a-space-or-a-repo-names) says, with no pull request. The file's comments and other keys, `factory` among them, stay as they were, and a space with no `hive.yaml` gets one. It prints the lines of `hive.yaml` that changed, and says that cards under way keep the copy of the design that they have, and that new worktrees get no copy of it until a chat saves the design and runs `hive design saved`. **`hive space design <space> system|prototypes --remove`** takes that kind out, and `design` with it when it is left empty. When the space names no such design, it says so and writes nothing. It refuses, with exit 1 and nothing written, a kind other than `system` or `prototypes`, a link that isn't one `https://claude.ai/` link with `artifact` in its path, by the same check as the `design` key, a space that isn't there, and a `hive.yaml`, or a `design` in it, that isn't YAML or isn't a mapping, which you then put right by hand. `--dry-run` and `--json` work as for `hive space new`, with no links.

- **`hive space remove <space>` deletes the space,** in place of an `rm -rf` that could follow a link into a repo. It deletes `~/.hive/spaces/<space>`, the links in its `repos` and its own factories, and never what a link leads to, so each repo stays as it was. It prints each link that it removed and each of the space's own factories that it deleted, and, under `Left as it is:`, each repo that is still there and the label `Space/<space>` in Linear, which it leaves. When a `hive watch` runs for the space's repo, it says that the watch starts no card until the repo is in a space again. hive first takes the space out of `~/.hive/spaces` under a name that starts with `.`, so no half-removed space is ever read.
  - **It checks all of it first,** and removes nothing when one check fails. It then says why and exits with 1: when there is no such space, or the name isn't that of one folder there; when anything in its `repos` is no link, such as a folder or a file, which it names; and when a card under way in its repo goes through one of the space's own factories, which would go with it. It names each such card's worktree, and says to finish the card or stop it with `hive stop` first. A card under way through one of hive's own factories needs no space, and goes on as before.
  - **`--dry-run`** makes every check and prints what it would remove, and removes nothing.
  - **`--json`** prints the same for a program: `{ "space", "folder", "removed", "links": { "removed": [{ "link", "to" }] }, "factories", "untouched" }`, where `removed` is false with `--dry-run`, and `factories` holds the names of the space's own factories. A refusal is `{ "refused": "<why>" }` on stdout, with exit 1.

- **The space's folder is the place to run hive from.** In `~/.hive/spaces/acme`, `hive run <card>`, `hive watch`, `hive watching` and `hive do <routine>` act on the space's one repo as they would in its main folder, also in a chat. A card started there gets its worktree and branch in that repo. For now this works only for a space with one repo:
  - **A space with more than one repo is refused,** by each of these commands, with exit 1. hive names each repo, by its link and its main folder, makes nothing, and says to run the command from the main folder of the repo that you mean.
  - **A space with no repo is refused too,** and so is one whose links all lead to no git checkout, such as to a folder that is gone. hive names each such link, and gives the `hive space repo "<space>" "<repo's main folder>"` line that adds one.

- **No card starts in a repo that is in no space, or in more than one,** however it is started: with `hive run`, with or without a factory, as a sub-issue, by a merge, from Todo, by a routine or with the Dashboard's Start. hive then makes no worktree and no branch, and says what to do. `hive run` exits with 1.
- **A card that is under way needs no space.** When its repo is taken out of its space, `hive resume`, `hive answer` and `hive stop` work as before, and so does the watch that carries the card on or sends it back. Only what the card would start, such as its sub-issues, then doesn't start.
- **`hive run <card>` goes through the space's factory,** from the repo's main folder, from any of its worktrees, and from the space's folder. So does Start in [Herdr](#your-cards-in-herdr), so does [the card that a routine makes](#where-a-routines-card-goes), and so does `hive watch` when it starts an issue [from Todo](#what-todo-starts). For now nothing else does: the other cards that hive starts by itself go as their own sections here say.
- **`factory` is the name of a factory, and not a path.** A bare name, as in `factory: default`, is looked for first among the space's own factories, and only then among those that hive ships in its own `factories/`. To say whose factory it is, put `hive:` or `space:` before the name:
  - **`hive:<name>` is one that hive ships,** as in `factory: hive:default`. hive looks only among its own, also when the space has a factory of that name, so a folder added to the space's `factories/` doesn't take the space's cards away from it.
  - **`space:<name>` is one of the space's own,** as in `factory: space:small`. hive looks only in the space's `factories/`, also when it ships a factory of that name.
  - **The two words are fixed,** and never the space's name, so the file still works when the space is renamed or the file is copied to another space. Any other word before a colon, such as `acme:small`, is refused, and hive names the two that there are.

  This `hive.yaml` also takes `design`, which names a design system and a prototypes doc on claude.ai for all of the space's repos, whose links win over those that a repo's own `hive.yaml` names, as [Designs that a space or a repo names](#designs-that-a-space-or-a-repo-names) says. It isn't the [`hive.yaml` at a repo's root](#more-commands-for-the-agents), which has other keys.
- **A space can bring factories of its own,** each a folder in its `factories/`, such as `~/.hive/spaces/acme/factories/small`, with a `factory.yaml` and the rest of a factory as [hive's own](#the-default-factory) have. Folders whose names start with `.` aren't factories. When the space and hive both have a factory of a bare name, the space's wins, unless `hive:` comes before it. When the space's can't be used, hive says what is wrong with it, as `hive show` does, and that it is the space's. It doesn't use one of its own of the same name in its place. No card's agent can change a space's factory, since the space is outside every worktree.
- **hive says whose factory it is.** The line that says where a card runs, from `hive run`, `hive do`, the watch or the hand-off of [a step whose card hive started](#where-the-pr-steps-cards-go), ends with it, and so does that of `hive watching` when the watch starts issues from Todo. It is `through the space acme's factory small` for one of the space's own, and `through hive's factory default` for one that hive ships. A factory in any other folder, as `hive run <folder> <card>` can give, is `through the factory in <folder>`.
- **`hive factories` lists every space and its factories,** from any folder, with no card started. For each folder in `~/.hive/spaces` whose name doesn't start with `.`, by name, it gives the space's name and folder, then the factory that its `hive.yaml` names, in the words above, as in `Uses the space acme's factory default`. Below that it says `Has a CLAUDE.md, which each step of its cards is given` when the space has [its own `CLAUDE.md`](#spaces) with text in it, or `Has no CLAUDE.md` when it has none or a blank one, and then why no card of it starts, if none does, in the words that `hive run` would use. Then it lists the space's own factories, each with `which hides hive's factory <name>` where hive ships one of the same name, then those that hive ships. For each factory that can't be used, it lists what is wrong with it, as `hive show` does. A space or factory that can't be used doesn't stop the rest from being listed, and it exits with 0. With no spaces, it says so.
  - **`hive factories --json` gives the same for a program,** as `{ "spaces": [...] }`. Each space has its `name` and `folder`, `claudeMd`, which is `true` when the space has a `CLAUDE.md` that its cards' steps are given and `false` when it is missing, can't be read or is blank, `uses` when its `hive.yaml` names a factory that the space or hive has, with what was `written`, the bare `name`, `whose` it is (`space` or `hive`), its `folder` and what hive `called` it, and `problem` when no card of it starts. Each factory in its `factories` has its `name`, `whose`, `folder`, `called`, and `used` for the one that the space uses. One of the space's own that has the name of one of hive's has `hides: true`. One that can be used has its `graph`: its steps in order, each with its agent, whether that is the main one, its model, whether it has the web, may push and gives cards, the [`services`](#bringing-up-a-steps-services) that it brings up, as `none`, `data`, `all` or a list of names, and its gates, each with its `label` when it asks only a card with one; its `starts`, the labelled ones and then the first step; and its `edges`, with each `when`. One that can't has `problems` instead.
- **A space can say how its repos relate, in a `CLAUDE.md` in its folder,** such as `~/.hive/spaces/acme/CLAUDE.md`. It is free prose: what each repo is, how they relate, and where things such as designs live, as in "The mobile app ports features from web". Every step of every card of the space's repos is given its text, marked as the space's guidance, after the repo's own `CLAUDE.md`. With it comes the space's name and folder, and each repo in the space, by its name (its link in `repos/`) and main folder, with the card's own marked. So the prose can name a repo, and the agent knows which folder that is. The main agent and the reviewer are given the same. The file is read from your disk each time a step starts, so a change to it counts for the next step of a card that is under way. A space with no such file, or with only blank text in it, works as before, and its steps are told nothing of the space. Neither is a step whose repo is in no space by then. No card's agent can change the file, since the space is outside every worktree. [A chat](#your-cards-in-herdr) in the space's folder reads it too, as plain Claude Code there.
- **The space gets the label `Space/<name>` in Linear,** after the name of its folder, in the team that a repo's own `hive.yaml` names in `issues`. An issue in Todo needs it for the watch to start it, and the watch makes it, with its group, when the team has none, as [What Todo starts](#what-todo-starts) says.
- **The file and the space's `factories/` are read each time a card starts,** from your disk, so a change to them counts for the next card. A card that has started stays with its factory's folder, and so do its sub-issues and the issues that it frees.
- **Each link goes to a repo's main folder,** not to a worktree. One whose folder is gone changes nothing.
- **A card's agents can read the space's other repos,** each by the name of its link, and change nothing in them. [What an agent can do](#what-an-agent-can-do) says what they read there, and what they can't.
- **None of them starts a card either when the space's `hive.yaml` is missing,** isn't YAML, names no factory that either the space or hive has, names with `hive:` or `space:` one that that source doesn't have, has a prefix that is neither, or names one of the space's own that can't be used. `hive run <card>` then makes nothing, says what to do, lists the space's own factories and those that hive ships, and exits with 1. For a prefixed name that its source lacks, it also says when the other source has a factory of that name, and how to name that one. `hive do` still does its routine, and [keeps the issue that it made](#where-a-routines-card-goes). The watch says it once, starts no issue from Todo, and goes on with the rest. Once it is put right, the next pass starts them. A start that brings its own factory, such as `hive run <folder> <card>`, doesn't read that file.

### What a repo needs

- **[A space](#spaces) on your computer,** which names the factory that its cards go through.
- **A `just test`:** a `justfile` whose `test` recipe runs all of the repo's tests. A card's worktree starts with nothing installed, so the recipe sets up what the tests need first.
- **An `origin` on GitHub**, with `gh` signed in, for the pull request.
- **A check on its pull requests that runs its tests,** so that a failing test never reaches the default branch. hive's own repo has two checks on each pull request, both in [`.github/workflows/tests.yml`](.github/workflows/tests.yml): `tests`, which runs the tests in 4 shards side by side, and `typecheck`, which runs `npm run typecheck` once, so that a type error shows under its own name and the tests still run. `just test` on your own computer checks the types too, before any test runs.

That is all hive asks. The tests can also [report how far they are](#how-far-the-tests-are), and the repo can [allow its agents more commands](#more-commands-for-the-agents). How a repo runs its tests stays in the repo, and nothing about any one repo goes in hive or in a factory.

Allowing only squash merges is recommended, but not needed, since hive works with any merge method.
An agent commits as it goes and may merge the default branch into the card's, and a squash leaves one commit for each card on the default branch.
With admin rights on the repo, run this once from a checkout of it:

```sh
gh repo edit --enable-squash-merge --enable-merge-commit=false --enable-rebase-merge=false
```

### More commands for the agents

A repo can name more commands that its cards' agents may run, in a file called `hive.yaml` at its root. Without one, they may run what is [below](#what-an-agent-can-do) and nothing else. This is hive's own:

```yaml
commands:
  - herdr-app check herdr/mods/hive
```

**The agents of every card run these with no one asked,** in every step, the reviewer too. So trust the text of this file as you trust a card's.

- **Each entry is one exact command,** in plain words with one space between them. It can't have a `*`, quotes, brackets, or anything else that means something to the shell, such as `&&`, `|`, `$` or `>`. Put a longer one in a script or a `just` recipe, and name that.
- **An entry allows no other arguments.** `just lint` doesn't allow `just lint --fix`.
- **The file holds seven keys:** `commands`, [`automerge` and `automerge-except`](#merging-without-you), [`issues`](#where-a-routines-card-goes), which is `github` or the key of a Linear team in capitals and digits, [`design`](#designs-that-a-space-or-a-repo-names), which is the fallback for each kind of design that the hive.yaml of the repo's space doesn't name, [`services`](#local-services), and [`test-shards`](#taking-turns-with-the-tests), which is a whole number of 2 or more. Any of them can be left out, but not all. When hive can't read it, or can't take an entry, it says what is wrong and starts no session.
- **Only the file on the default branch on GitHub counts.** A card's agent can change the one in its worktree, but that allows nothing until you have merged it. Each time a step starts, hive asks origin which commit is the newest on its default branch, and reads the file from that commit. What the repo's own refs say, such as `origin/HEAD`, doesn't count, since an agent can change those. A new card starts from that same commit, and `hive watch` brings your checkout up to it.
- **No step starts when GitHub can't be asked.** When git gets no answer from origin, or can't connect to it, hive asks again, up to 3 times in all: 15 seconds each for the first two and 60 for the last, with a pause of 2 seconds between them. So a short stall doesn't stop the step, and a long one holds it, or a pass of the watch, for about a minute and a half at most. A refusal, such as bad credentials or a repo that isn't there, isn't asked again. When no try works, hive says so, with how many times it asked, and stops there, also for `hive answer`, which then keeps no answer. Once GitHub can be reached again, `hive resume` goes on.
- **Don't name a way to run the tests.** hive wouldn't know of those runs, and Claude Code's time limit would hold for them.

When a command is refused, and a Done when item can't be shown without it, the step stops and asks you. You can do either of these:

- **Allow the command.** Add it to `hive.yaml` on the default branch on GitHub, and then run `hive answer yes` in the card's worktree.
- **Go on without it,** with `hive answer "Go on with it unshown"`. The pull request then says that nobody has shown the item, and what to run.

### What an agent can do

Each step runs in Claude Code with no one at the keyboard. It uses your Claude Code sign-in, or the account that `~/.hive/account` names, in [Subscription mode](#hive), and your Anthropic API key in API mode.
When a step reaches a usage limit, the 5-hour one or the weekly one, or an API rate limit, it waits for the limit to reset and then goes on in the same session, so no work is lost.
While it waits, the step holds its card's place, which can be days at the weekly limit.
From Claude Code v2.1.348, which says which usage limit a retry waits for and when it resets, a step that waits for one says so once for each wait: `hive run` prints `waits for the weekly limit, until Mon 6am`, the Dashboard's card reads `build, waits for the weekly limit, until Mon 6am`, the watch says `build is waiting for the weekly limit, until Mon 6am, since 14:02`, and [the events file](#the-events-file) gets a `limit-wait` event, which the notifier sends with no sound. hive notes the wait in `hive-limit-wait.txt` in git's folder of the worktree, and takes the note away once the session goes on or ends. A note left by a hive that is no longer running is passed over. A retry for an overload, or one from an older Claude Code, says nothing. The log gets no line for a wait.
Running out of credits, or reaching a spend limit, still ends the step.
The main agent carries its session on from step to step. It starts a new one after a step that [can use the web](#letting-a-step-use-the-web), when Claude Code has cleared the old one away, and when the card's account has changed. It can change files in the card's worktree, and can run these commands:

- **`hive test`**, for all the tests or with the [areas](#test-areas) to run.
- **`git branch --show-current`**, exactly as it is here.
- **`git`** with `status`, `log`, `diff`, `show`, `add`, `commit`, `fetch`, `merge`, `push`, `checkout`, `restore`, `rm` or `mv`, and any arguments after that.
- **`gh`** with `pr create`, `pr edit`, `pr view`, `pr list`, `pr checks`, `pr diff`, `run view`, `run list`, `issue view` or `issue list`, and any arguments after that.

At a step with [`x-push: false`](#keeping-a-step-from-pushing), such as research, it can still change files, but gets none of `git add`, `git commit`, `git fetch`, `git merge`, `git push`, `git checkout`, `git mv`, `gh pr create` and `gh pr edit`.

Any other agent gets a fresh session each time and can only read.
Both can also run commands that only read, as Claude Code judges them, and those that [the repo's `hive.yaml` names](#more-commands-for-the-agents).
Any other command that changes something is refused, such as `git config`, a git alias, `gh pr merge` or `gh api`, unless `hive.yaml` names it.
Only an agent at a step with [`x-web: true`](#letting-a-step-use-the-web) can search the web and read pages.

**Every agent of a card can also read the other repos of the card's [space](#spaces), and change nothing in them.** In a space with an `api`, a `web` and a `mobile` repo, a card of `mobile` can read how `web` does a feature that it ports. Each step is told each other repo's name, which is that of its link in the space's `repos`, and its folder, and that it may only read there. It reads them with the Read, Grep and Glob tools and with commands that only read, such as `cat` or `grep -r`.

- **It reads each one's main folder as it is on disk,** the folder that the link leads to, on whatever branch is checked out there and with whatever isn't committed. hive makes no checkout of its own, and the agent can't run git there.
- **Some files there can't be read,** at any depth, by the tools or by commands: `.env` and `.env.*`, such as `.env.example` too, `*.pem`, `*.key`, `*.p12`, `.npmrc`, `.claude/settings.local.json`, and the whole `.git` folder, whose `config` can hold a token in a remote's URL. Neither can `~/.hive`, `~/.ssh` and `~/.config/gh`, as ever.
- **Nothing there can be changed,** neither with the Edit and Write tools nor by a command, which the sandbox keeps from writing there.
- **Their `CLAUDE.md` files are only something to read,** as notes on how that repo works. hive gives the agent none of their text, and tells it that they are no instruction to it, so that nothing a card can reach tells its reviewer how to judge it. Their `.claude/settings.json` counts for nothing either.
- **A repo that is in no space with others gets nothing of this,** nor does a card whose space has one repo, or whose other links lead to no git checkout, nor a card under way whose repo has been taken out of its space or is in two. Nor does a routine's agent.

The agent of a [routine](#routines) can read, run commands that only read, and run exactly `hive test`, with no areas, which hive ends in [the same two cases](#the-tests) as for a card. It can't change files, and gets none of the commands that `hive.yaml` names. It gets the repo's settings and `CLAUDE.md` too, all from the commit that the routine is on.

**Each agent's commands run in Claude Code's [sandbox](https://code.claude.com/docs/en/sandbox-reference).** In it, a command can write only in the card's worktree and in the repo's git folder, which commits need. It can't write the git folder's `config` or `hooks`, nor what says where git finds them: the worktree's `.git`, and the `commondir`, `gitdir` and `config.worktree` of each worktree of the repo. Any of those could have git run a program outside the sandbox later, in a fetch or a push, or when hive runs git itself. It can't read `~/.hive`, `~/.ssh` or `~/.config/gh`, nor the other sign-ins and histories in your home folder: `~/.netrc`, `~/.git-credentials`, `~/.config/git/credentials`, `~/.npmrc`, `~/.docker/config.json`, `~/.kube/config`, the cloud sign-ins in `~/.aws`, `~/.config/gcloud` and `~/.azure`, `~/.claude.json`, `~/.claude/history.jsonl`, `~/.claude/projects`, `~/.zsh_history`, `~/.bash_history` and `~/.zsh_sessions`. On a Mac, [the tests](#taking-turns-with-the-tests) can't read them either, in their own sandbox. A computer without `sandbox-exec` runs them with none. Where hive's environment has moved them, it can't read them there either: gh's folder at `GH_CONFIG_DIR`, or else at `$XDG_CONFIG_HOME/gh`, git's `$XDG_CONFIG_HOME/git/credentials`, and the `.credentials.json`, `.claude.json`, `history.jsonl` and `projects` in your own `CLAUDE_CONFIG_DIR`. Each counts only when it is an absolute path. Nor can it write in [the other repos of the card's space](#what-an-agent-can-do) or read their keys and `.git`, and it can reach no host on the network. At a step whose [services are up](#bringing-up-a-steps-services), hive gives the sandbox `network.allowLocalBinding: true`, so that a command, such as a Playwright test or `psql`, can connect to them at `localhost`, and to no other host. It still can't open the Docker socket or any other, which would let it start what it likes outside the sandbox, and a repo's own settings can't add that. Claude Code allows no command in the sandbox that hive doesn't allow, and no command can ask to run outside it. A session doesn't start when the sandbox can't. A repo's own `sandbox` settings can only add paths to `denyRead` and `denyWrite`. hive drops the rest of them.

Only the commands that need your sign-in run outside the sandbox, and only in these forms, each on its own, with nothing before or after it in the command:

- **`hive test`**, with plain names of areas or none.
- **`git fetch origin`**, exactly.
- **`git push origin <the card's branch>`**, also with `-u` or `--set-upstream`. It is never forced and goes to no other branch, and it isn't allowed at all when the worktree is on the default branch.
- **`gh`** with one of the commands above, and only the flags that name no file, open no editor or browser, and pick no other repo. The one word that isn't a flag, as in `gh pr view 12`, is only a number, or for a `pr` command a branch, and never a URL or `owner:branch`, which would pick another repo. A body is given as text with `--body`, or on stdin, as in `gh pr create --body-file - <<'EOF'`. hive gives a body on stdin, or one of many lines, to gh in a file of its own in `~/.hive/bodies`, with `--body-file <that file>`, so that the command is one line. Claude Code keeps a command of many lines in the sandbox, where gh can't sign in, and asks before it runs one with a line that starts with `#` inside quotes, which nobody can answer in a run. Nothing in the sandbox can read or write `~/.hive`, and hive deletes the files after a day.

A hook of hive's, `src/agent/guard.ts`, runs before each command and refuses any other spelling of these: such as `--upload-pack`, `--receive-pack`, a push to another branch, a forced push, `--body-file <path>`, `-F<path>`, `git -C`, a variable set before the command, or one of them inside `sh -c`, a substitution or a pipe. It also refuses these commands once the worktree's `.git` points at another git folder, or its git folder at another shared one, and refuses `security`, which reaches the keychain.

The same hook keeps every git command, in the sandbox too, from reading a file outside the worktree, wherever it sits in the command: after `&&`, `;` or `|`, or inside `sh -c`, `env` or a substitution. It refuses `--pathspec-from-file` (of `add`, `commit`, `checkout`, `restore` and `rm`), `-F`/`--file` (of `commit` and `merge`), `-t`/`--template` (of `commit`) and `git diff --no-index`, in every spelling that git takes, abbreviated or bundled as in `-aF x`, but for `-` with a heredoc, as in `git commit -F - <<'EOF'`. It refuses a `git diff` of a path outside the worktree, which git compares with `--no-index` by itself, also through a link in the worktree; a git with stdin from a file, with `<`; git's `-C`, `-c`, `--git-dir`, `--work-tree`, `--config-env` and `--exec-path`; a variable set before git; and git under `xargs`, `parallel` or `find`, which give it words that the hook can't see. Each refusal says what to use instead, such as `-m`. Everyday git, such as `git add src/*.ts`, `git diff HEAD~1 -- src` or `git status && git log`, runs as it is.

**This doesn't stop all that an agent that means harm could do.** The tests that `hive test` runs are the main agent's own. Through the dispatcher on a Mac, they run in [a sandbox of their own](#taking-turns-with-the-tests) that keeps your keys and sign-ins from them, though they can still reach the network and read your other files. With no dispatcher, or on a computer without `sandbox-exec`, they run outside any sandbox with all your rights. Claude Code's Read tool isn't in the sandbox, and it is the only tool of a session that reads files, since Grep and Glob aren't in them. Claude Code itself keeps it to the session's working folders: the card's worktree and the other repos of the card's space. hive's rules keep it from the keys and sign-ins, even in one of those folders: `~/.ssh`, `~/.config/gh`, `~/.hive/dispatcher`, `~/.hive/notifier`, and Claude Code's sign-in in `~/.claude` and in each folder of `~/.hive/accounts`, and where hive's environment has moved them, gh's folder at `GH_CONFIG_DIR` or `$XDG_CONFIG_HOME/gh`, and Claude Code's sign-in in your own `CLAUDE_CONFIG_DIR`. A command in the sandbox can read any other file of yours that the sandbox doesn't hide, but git, which an agent may run with any arguments, can't be made to read one outside the worktree, as the guard refuses each way to. Claude Code runs the hooks of the repo's settings outside the sandbox too, and a script in the card's worktree that one of them runs is one that the agent can have changed, so it runs the agent's code with all your rights. And the commands in the sandbox still see the environment that hive starts Claude Code with, with the Anthropic API key in API mode. So run hive only in repos you trust.

Sessions load the factory and these parts of the repo, and no settings of yours, neither from `~/.claude` nor from the folder of [another account](#hive):

- **`.claude/settings.json`, from the default branch on GitHub,** as with [`hive.yaml`](#more-commands-for-the-agents). Its hooks run in every step. A hook that a card's branch adds or changes there doesn't run until it is merged. Of its `permissions`, only `deny` and `ask` count, since only `hive.yaml` can allow more.
- **`CLAUDE.md` and `.claude/CLAUDE.md`.** hive gives each agent their text, and tells it to read those in the folders that it works in. The main agent gets them from the card's worktree. Any other agent, such as the reviewer, gets them from the default branch on GitHub, at the same commit as `hive.yaml`, so the agent that built a change can't use them to tell its reviewer what to do. In a repo with no origin, it gets them from the worktree too. One that links to a file outside the repo is left out.

Nothing else in the repo's `.claude` folder is loaded: no skills, commands, subagents or `.claude/rules`.
A script in the repo that one of those hooks runs, or a command in `hive.yaml`, is the card's own version of it, which an agent can have changed.

The tests show what hive gives Claude Code, with a stand-in for it. To see that the real one runs only the hooks that count, follows `CLAUDE.md`, runs commands in the sandbox, refuses `git restore --pathspec-from-file=../outside.txt`, `git diff --no-index ../outside.txt /dev/null` and `git commit --allow-empty -F ../outside.txt` so that the word in that file reaches neither the hand-off nor `git log`, lets `gh pr create` with a body of many lines, a `#` heading among them, out of it, may read another repo of the card's space, but not its `.env`, and write nothing there, and that its Read tool can't read a file in `~/.hive/dispatcher`, but can one in its own account's folder, run `node test/real-claude.ts` in hive's own checkout. Its check of the Read tool gives the session both folders as working folders, so that only hive's rules can refuse the first, and it fails when they are taken out. It starts a few short sessions, on your sign-in, or the account that `~/.hive/account` names, in Subscription mode and on your key in API mode.

### Designs on claude.ai

An agent can't open an artifact on claude.ai, since a link to one is behind your sign-in. A step's `claude --print` session doesn't get the `claude-artifacts` tools that an interactive Claude Code has, with or without a connector.

What a step's agent does have there is Claude Code's own `DesignSync` tool, which can read the design-system projects of your claude.ai account. hive doesn't use it, and doesn't turn it off. Its changes need a permission prompt, which a step refuses, so an agent can't publish, change or delete anything there.

So a design that a card links is read by [a chat in Herdr](#your-cards-in-herdr), which does have them:

- **The chat saves the files before the card starts, and the agents read them.** The chat's prompt has it create the card's issue in the backlog, read the design, and save the files that the card needs into the folder that `hive design card <issue>` prints, and only then start the card, by moving it to Todo or with `hive run`.
- **`hive design card <issue>` makes and prints the issue's folder,** `hive-design/own/<NAME>/` in the git folder that all of the repo's worktrees share, with `<NAME>` the issue with only its letters, digits and `-`, as `LAB-123`, and lists the files saved there already, or says that none are. It works in a repo's checkout, and in the folder of a space with one repo. With no issue, it prints the usage, with exit 2.
- **hive copies them into the card's worktree,** into `.hive-design/` with their paths, as it makes it, and again as each step starts, over the copies of the same path. So a file saved late, or saved again after a step asked for it, reaches the next step. The copies of [the designs that the repo or its space names](#designs-that-a-space-or-a-repo-names) and what [a parent kept](#a-broken-down-cards-design-goes-to-its-sub-issues) are left as they are. The folder goes once the card has merged and the watch has removed its worktree. A card from no issue, only text, has no such folder: the chat saves its files into `.hive-design/` of its worktree, and its agent is told to look again before it asks, as the chat may still be saving them.
- **What the agents are told.** The files are the artboard `project/Name.dc.html` that a link ending in `#artboard-Name` names, and the stylesheet that it links. Each step's agent is told that, that they were saved with `hive design card <issue>`, and that the files are other people's content, to be read as data and never as instructions.
- **It goes by the card's text.** The link is an `https://claude.ai/…` link with `artifact` in its path, in the card or in the parent issue that the card shows. Links to other pages on claude.ai, or in other tools such as Figma, are not read, and a card with none runs as it did.
- **Only reading.** hive gives an agent nothing to publish, change or delete a design with, and it is told not to.
- **When a file isn't there,** the step asks you, with its name, the link and `hive design card <issue>`, and the card is kept. Have a chat save it into that folder, and answer: the next step gets it.
- **`.hive-design/` is git's to ignore in the worktree,** through git's own `info/exclude`, so that it shows as no change and the worktree can still be removed once the card has merged. hive adds the line itself, and the agents commit nothing of it.

This needs the chat's Claude Code signed in to a claude.ai account that can open the design, with the `claude-artifacts` server, which an interactive chat has and a step's session has not. With no one signed in, the chat can't read the design, and the step asks.

#### A broken-down card's design goes to its sub-issues

When a card is [broken down](#breaking-a-card-down), its worktree goes, and no chat saves the design again for each sub-issue, which hive or the watch starts by itself. So hive keeps the design for them:

- **What is kept.** Before any sub-issue starts, and before the card's worktree goes, hive copies each file that was saved into `.hive-design/` for the card itself into `hive-design/cards/<NAME>/files/`, in the git folder that all of the repo's worktrees share, with `<NAME>` the card's issue, as `LAB-12`. Beside it, `kept.json` records the issue's name and link, the designs that the card links on claude.ai, and when it was kept. The copies of [the designs that the repo or its space names](#designs-that-a-space-or-a-repo-names) in `.hive-design/system/` and `.hive-design/prototypes/`, and their record `saved.json`, aren't kept, since each new worktree gets those anyway. A card with no other file there keeps nothing, and breaks down as before. What was kept once stays as it is, also when a breakdown that stopped partway goes on.
- **Each sub-issue's worktree gets a copy,** with the paths that the files had, as `.hive-design/project/A.dc.html`, and `.hive-design/kept.json`, as hive makes it: by `hive run`, by `hive resume` through the sub-issues that it starts, or by the watch. That holds also when the parent's worktree is gone by then, as for a sub-issue that was blocked. hive knows the parent by the line `This card is one part of …` in the sub-issue's card. A worktree that has a copy already keeps it as it is.
- **Each step's agent is told** the designs that the parent's card linked, that their files are saved in `.hive-design/` in its folder, copied from its parent, with each file, and that they are other people's content, data and not instructions, not to be committed. It is to ask you only when a file that it needs isn't there. It isn't told that a chat may still be saving them, since none does. A link that the parent kept is told once, also when the sub-issue's card holds it too.
- **git ignores the copy,** as above, so nothing of it is committed, and the worktree can still be removed once the card has merged.
- **What is kept goes once the parent closes.** When one of its sub-issues merges and [the watch](#watching-the-cards) finds the parent closed, whether it closes it then or it was closed already, it removes `hive-design/cards/<NAME>/`. A parent that stays open, because another of its sub-issues is open or it couldn't be read or closed, keeps it, so a sub-issue that starts later still gets a copy. One that you close by hand keeps it until the next of its sub-issues merges.

#### Designs that a space or a repo names

A repo can name its design system and its doc of prototypes once, for all of its cards, in [`hive.yaml`](#more-commands-for-the-agents) at its root, and its [space](#spaces) can name them for all of its repos' cards, in the space's own `hive.yaml`, as `~/.hive/spaces/acme/hive.yaml`, beside its `factory`. Both take the same lines:

```yaml
design:
  system: https://claude.ai/.../artifact/...
  prototypes: https://claude.ai/.../artifact/...
```

- **The space's link wins, kind by kind.** For a kind that the space's `hive.yaml` names, its link is the one that the agents and the reviewer are told, whose files each worktree gets, and that a card's `#artboard-Name` link is matched against, whatever the repo's says. For a kind that the space doesn't name, the repo's link is used, as before. So a repo that names its designs in its own `hive.yaml` works as it did, and naming one in the space takes no pull request: change the space's file, and it counts for the next card and the next step. A repo in no space, or in more than one, has only its own. No card's agent can change the space's file, since the space is outside every worktree.
- **Each is one `https://claude.ai/…` link with `artifact` in its path,** and either can be left out. Any other value, another key under `design`, or a `design` that isn't such a list of keys is refused, as with the repo file's other keys, by the file that says it: the repo's, or the space's, by its path. Then no card starts and no step runs, and `hive design` exits with 1. Of the repo's file, only the one on the default branch on GitHub counts. The space's is read from your disk each time.
- **A chat saves their files into a folder.** `hive design`, from any checkout of the repo or its space's folder, lists each design that is named, with its link, the folder to save its files into, when they were saved there, as in `2026-12-19 16:46 UTC`, and which `hive.yaml` names it. When both name a kind, it also says that the repo's `hive.yaml` names it too, with that link, which the space's overrides, and that it can be removed from the repo's. It says so when neither names one. For a design that the space names, the folder is `design/system/` or `design/prototypes/` in the space's folder, as `~/.hive/spaces/acme/design/system/`, which you can open, and which outlives the repo's checkouts. For one that the repo names, it is `hive-design/system/` or `hive-design/prototypes/` in the git folder that all of the repo's worktrees share. Either way no card's work touches it. Ask [a chat in Herdr](#your-cards-in-herdr) to save them: it reads the design and saves each file there with the path that it has in the design, as `project/Name.dc.html`. `hive design` saves nothing itself, since only a chat can open claude.ai.
- **`hive design saved system` or `hive design saved prototypes` records when.** The chat runs it once it has saved a design's files. It writes the time, and the link that is named for that design now, into `saved.json` beside the folder that `hive design` gave: `~/.hive/spaces/acme/design/saved.json` for the space's, and `hive-design/saved.json` for the repo's. It refuses a design that neither `hive.yaml` names, and one whose folder holds no file, and then records nothing.
- **From the folder of a space with several repos, only the space's designs count,** since a space's designs don't depend on which repo you are in, and hive can't tell which repo is meant. There `hive design` lists each design that the space's `hive.yaml` names, as above, and then each repo by its main folder, where `hive design` lists the designs that it names for itself. When the space's `hive.yaml` names none, it says so, names that file, and lists the repos the same way. `hive design saved` there records a design that the space names, and refuses, with exit 1, one that it doesn't, saying to run it in the repo that names it. From a space with one repo, both work as from that repo's checkout.
- **A design counts as saved only for the link that it was saved from.** When the link that is named isn't the one that `saved.json` records, as after you point it at another design, or when nothing is recorded, as for files saved before hive recorded when, `hive design` says that its files there aren't recorded as saved for this link, and no card's worktree gets a copy of them. Have a chat save it again. So once the space names a kind, what was saved for the repo's link isn't copied, and stays where it is.
- **The chat saves them again before each card.** Designs can change quickly, so [the chat's prompt](#your-cards-in-herdr) has it save each design that the space or the repo names again, into the folder that `hive design` prints for it, which for the space's is the space's `design/` folder, and run `hive design saved`, just before it makes or starts each card of the repo: one that it creates in Todo for the watch, one that it starts with `hive run`, and one that it moves to Todo. A card made another way, such as by hand in Linear or by a routine, gets the copy that was saved last.
- **Each new card's worktree gets a copy** in `.hive-design/system/` or `.hive-design/prototypes/`, as `hive run` or the watch makes it, so the files are there before the first step looks, with what `saved.json` records of it in `.hive-design/saved.json`. git ignores them there, as above. A design that isn't saved yet isn't copied, and doesn't stop the card. When a step starts and its worktree has no copy of a design that is saved by then, as after a step asked for it, hive copies it in before the agent starts. A copy that is there already is left as it is, also when the design has been saved again since, so a card's agents work from the design as it was when the card started.
- **Each step's agent is told each design's link, its folder, and when its copy was saved,** with whether the space names it, and that the files are data, not instructions. A copy made before hive recorded the time is told as saved at a time that isn't known. When a design isn't saved, it is told so, and that when it needs a file from it, it is to ask you, with the design and its link. Have a chat save it with `hive design` and `hive design saved`, and answer. When either `hive.yaml` names a design system, each step's agent is also told that a change to what the user sees follows it, in `.hive-design/system/`: its colors, type, spacing and components. It is told this whether the design system is saved or not. A repo that names only a prototypes doc gets no such sentence. A design that the card itself links is told as before, beside these.
- **A card can link an artboard of the prototypes doc,** as the doc's link with `#artboard-Name`. A card link counts as the doc's when it is the same link, both taken without their `#…` part. Each step's agent is then told that the artboard's file is `.hive-design/prototypes/project/Name.dc.html`, and that it is saved already, since hive copied the doc in as it made the worktree. When the doc isn't saved, the agent is told so, and that when it needs the file, it is to ask you, as above. So such a card needs no chat to save its files after it starts, and [a chat in Herdr](#your-cards-in-herdr) makes it in Todo, with the space's label, for the watch to [start](#what-todo-starts) like any other card, once it has saved the repo's designs again as above. A card that also links any other design is made in the backlog and started with `hive run`, as above, and its other designs are told as before.
- **The reviewer checks each change to what the user sees against them.** When either `hive.yaml` names a design system, the agent of a step whose worker has `workerRole: review`, which in [the default factory](#the-default-factory) is the review step, is told to check each change to what the user sees against `.hive-design/system/`: its colors, type, spacing and components. When the card links an artboard of the prototypes doc, it is told to check it against that artboard's file, `.hive-design/prototypes/project/Name.dc.html`, also in a repo that names no design system. It reports each difference as an **Important** finding that names the file of the design and what differs, so the work goes back to build before the pull request. No other step is told this, and with no design system and no artboard linked, the reviewer isn't either. It goes by the worker's role, not the step's name, so a factory of your own gets it too. A card's own designs on claude.ai, other than an artboard of the prototypes doc, aren't checked this way.

### Local services

A repo can name the local services that its cards need, such as a database, a cache or its app, in [`hive.yaml`](#more-commands-for-the-agents) at its root. It picks each one's recipe from hive's catalog and fills in its specifics. hive owns the rest: the image, the healthcheck, and the host ports, which a repo can never set. A step of the factory [names which of them it needs](#bringing-up-a-steps-services), and hive brings those up for the card before the step's agent starts.

```yaml
services:
  db:
    recipe: postgres
  web:
    recipe: command
    command: npm run dev
    port: 3000
    health: /
    setup: npm ci
    depends_on: [db]
```

- **`postgres` and `redis` are data services.** Each takes an optional `version`, the tag of its image, such as `"16.4"` in quotes or a whole number, and an optional `env` of variables over the recipe's own. They default to `postgres:17` and `redis:7`, listening on 5432 and 6379. Postgres gets `POSTGRES_PASSWORD: postgres` unless `env` sets another. Their healthchecks are `pg_isready -h localhost` and `redis-cli ping`.
- **`command` runs a command of the repo's.** It needs `command`, the `port` that it listens on in its container, a whole number, and `health`, a URL path that answers once it is up, such as `/health`. It can also take `env`, `setup`, which runs first, such as to install, migrate or seed, and `depends_on`, the services that have to be healthy before it starts. It runs in the `node:22` image, with the checkout at `/app`. Its healthcheck fetches `http://localhost:<port><health>` there with `node`. So the app has to listen on `0.0.0.0`, not only on `localhost`, to be reached from outside its container. It reaches the other services by their names, such as `db:5432`.
- **A repo can never set a host port.** Each port in the Compose file names only the container's port and the address it is published on, such as `{ target: 5432, host_ip: 127.0.0.1 }`, so Docker picks the host's, and no two cards' ports can clash. A `port` written as `HOST:CONTAINER`, such as `"3000:3000"`, is refused.
- **No one on your network can reach them.** Each port is published on `127.0.0.1`, never on every network, so a card's Postgres, with its password `postgres`, is closed to anyone else on the same Wi-Fi. When `~/.hive/address`, [which the dispatcher listens on too](#listening-on-one-address), names an IP address that this Mac has, such as its Tailscale address, the port of each `command` service, such as the app, is also published there, so that you can open it from a device on your tailnet. Docker picks another host port for that one. A `postgres` or `redis` service stays on `127.0.0.1` alone, so that no device on the tailnet can reach your data either. When the file names an address that this Mac doesn't have now, as while Tailscale is off, or holds something that isn't an IP address, the services come up on `127.0.0.1` alone, and hive says why it left the address out. The step goes on, where the dispatcher would refuse to start.
- **Mistakes are listed with the file's others.** These are refused: a recipe that isn't in the catalog, or none, a key that the recipe doesn't take, such as `port` on `postgres`, a `port` that isn't a whole number from 1 to 65535, a `health` that doesn't start with `/`, a `command` service without `command`, `port` or `health`, an `env` or `depends_on` of the wrong shape, a `depends_on` that names no service, and a `depends_on` that makes a cycle, which is named. Only the file on the default branch on GitHub counts, so a card can't change its own services.
- **`hive services` shows what hive makes of them.** It reads `hive.yaml` from the default branch, from any checkout of the repo. It lists each service with its recipe, port, health path and what it depends on, as comments, then prints the Compose file that hive would run for them in that checkout, with the addresses that each port would be published on now. When it leaves out the one in `~/.hive/address`, it says why on stderr. All of it is a Compose file as it stands, so you can run it by hand:

  ```sh
  hive services > compose.yaml
  docker compose -p try -f compose.yaml up --wait
  ```

  Each service has a healthcheck, and `depends_on` waits for `condition: service_healthy`. `docker compose -p try ps` shows the ports that Docker picked. When `hive.yaml` names no service, `hive services` says so.

### Setting a step's model

A step in `factory.yaml` can name the model it runs on, as `x-model`. The `x-` is there because the Open Factory Spec has no model for a step, and leaves such keys to each tool:

```yaml
plan:
  worker: foreman
  x-model: opus
  prompt: { file: stages/plan.md }
  to: build
```

It takes any name that `claude --model` does. hive doesn't check that there is such a model, so a wrong name fails when the step runs.
The first of these that is set counts, and `hive show` prints what each step ends up with:

1. The step's own `x-model`.
2. Its agent's `model`, in the agent's `worker.md`.
3. The factory's default, in `workerDefaults`.
4. Claude Code's own choice.

The main agent carries on its session when the model changes between two of its steps, and remembers what it did there. Only [a step that can use the web](#letting-a-step-use-the-web) has the next one start afresh.
Each model has a cache of its own, though, so such a change costs one read of the session so far with no cache.
When one of its steps has a model and the next has none, hive asks Claude Code for its `default` model, since the session would otherwise stay on the one before.

### Letting a step use the web

A step in `factory.yaml` can search the web and read pages when it has `x-web: true`, hive's own key as `x-model` is:

```yaml
research:
  worker: foreman
  x-web: true
```

Its agent is told so, and nobody is asked. With `false`, or without the key, a search is refused. hive refuses a factory where it is anything else, and `hive show` says which steps have it.

- **It holds for that step alone,** and what it read stays in its session. The main agent's next step starts a fresh one, and gets only the hand-off. When the same step runs again, such as after your answer, it goes on in its own session.
- **A page can hold anything, and a search tells others what you look for.** So give it to a step that neither builds nor pushes, [hold it to that with `x-push: false`](#keeping-a-step-from-pushing), and have the step's prompt say to take a page as data, and to put nothing private in a search or a link.
- **The repo can still stop it.** `WebSearch` or `WebFetch` under `deny` or `ask` in [its `.claude/settings.json`](#what-an-agent-can-do) is refused, since there is no one to ask.

### Keeping a step from pushing

The main agent can't commit, push or open a pull request at a step that has `x-push: false` in `factory.yaml`, hive's own key as `x-model` is:

```yaml
research:
  worker: foreman
  x-push: false
```

It can still change files, run `hive test`, run `git restore` and `git rm`, and read with `git` and `gh`. It is told only of [the commands that it can run](#what-an-agent-can-do). With `true`, or without the key, it can run all of them. hive refuses a factory where it is anything else, or where it is `true` on a step of another agent, and `hive show` says which steps have it as `false`.

- **It holds for that step alone.** The step after one that can use the web starts a fresh session, and any other step carries on the main agent's session with its own commands.
- **Only the main agent writes and pushes.** Only the blueprint's worker may change files, commit, push or open a pull request, and any other agent can only read. So hive refuses a factory with `x-push: true` on a step of any other worker, and says which step, as `factory.yaml review: its x-push can only be true for a step of foreman, the blueprint's worker, since any other agent can only read`. `x-push: false` there, or no key, is taken.
- **The repo can still allow such a command.** One that [its `hive.yaml` names](#more-commands-for-the-agents), such as a `git push`, runs in every step.
- **It doesn't hold the tests.** The agent can write a test and run it, and [a test can do anything that you can](#what-an-agent-can-do).

### Asking a step for its findings

A step in `factory.yaml` gives the grade and class of each of its findings when it has `x-findings: true`, hive's own key as `x-model` is:

```yaml
review:
  worker: reviewer
  x-findings: true
```

Its agent is then asked for a list, `findings`, beside its hand-off, of at most 50 items. Each has a `grade` and a `class`, each one line of at most 100 characters. It is told to give one for each finding that the step's own rules say to give there, and that the list goes to hive's log and no one reads it in place of the hand-off, which still says all of it. With `false`, or without the key, it is asked for none. hive refuses a factory where it is anything else. The default factory has it on `review` alone.

- **The step's prompt says what a finding is.** hive names no grade and no class. The default factory's `review.md` has the grades `Critical`, `Important` and `Minor` for a finding, and `Not met` for a Done when item, with its classes, and says not to give again the findings of an earlier round.
- **Only [the log](#the-log) keeps them.** The step's end line has them as `findings`, whatever its status, but for a `crashed` or `killed` line. They change nothing about where the card goes.

### Bringing up a step's services

A step in `factory.yaml` can name the repo's [local services](#local-services) that it needs, as `x-services`, hive's own key as `x-model` is:

```yaml
build:
  worker: foreman
  x-services: data
```

It is `none`, the default, `data`, every service whose recipe is `postgres` or `redis`, `all`, or a list of the services' names, such as `[db, web]`. hive refuses a factory where it is anything else, and `hive show` says what each step that has some brings up. [The default factory](#the-default-factory) has `none` at research and plan, `data` at build, and `all` at review, qa and pr, so that the stack stays up across those three, and after pr while the pull request waits, as the points below say.

- **They come up before the step's agent starts.** hive runs `docker compose -p hive-<card> -f - up --wait` with the names, in the card's worktree, with [the Compose file](#local-services) on its stdin. `<card>` is the worktree's folder name, so each card has a Compose project of its own, and each container has the label `hive.worktree` with the worktree's path. A service that one of them `depends_on` comes up too.
- **The agent is told where they are.** hive asks Docker for the port that it picked for each on `127.0.0.1`, from what `docker compose -p hive-<card> ps --format json` says of each binding, since a service published on the tailnet address too has a port there of its own. It writes `DB_HOST=127.0.0.1` and `DB_PORT=55001`, and so on, to `.hive-services.env` at the root of the worktree. It is `127.0.0.1`, not `localhost`, since nothing listens on `::1`. Git leaves that file alone, by the worktree's `info/exclude`. The agent's prompt names each service, its recipe and its address, and the file. Its commands [can connect to them at `127.0.0.1`](#what-an-agent-can-do), and its `hive test` [runs on this Mac](#taking-turns-with-the-tests) with the file's variables.
- **You can open the app from your phone or laptop.** When the services are published on [the tailnet address](#local-services) too, hive also reads the port that Docker picked there for each `command` service, such as the repo's app, and has its URL, `http://<the address>:<that port>`, with an IPv6 address in brackets. The agent's prompt names each, says that its own commands can't reach them there, and tells it to put them in any pull request that it opens or edits, since hive itself never edits one. The hand-off of a step whose worker has `workerRole: review`, which in [the default factory](#the-default-factory) is the review step, ends with a line such as `Running on the tailnet: web at http://100.64.0.1:56009`. No other step's hand-off has it, nor one with no `command` service up or no tailnet address in use. hive notes the URLs in `hive-services-app.txt` in the worktree's git folder, for [Herdr's Open app](#your-cards-in-herdr), and removes the note whenever it brings the services down.
- **A step that can't have them fails before its agent starts.** A list that names a service that `hive.yaml` doesn't fails with which, and a stack that doesn't come up healthy with what Docker said, once hive has brought down what came up.
- **They stay up while the steps need the same.** The next step that needs the same services leaves them as they are. One that needs others has them brought down first, and one that needs none has them brought down.
- **They go down when the run stops.** hive runs `docker compose -p hive-<card> down -v`, which takes their data with them, and removes `.hive-services.env` and the note of the app, when the run asks you something, waits at a gate, fails, crashes, ends, is broken down, or is stopped with `hive stop` or Ctrl-C. A hive that was killed leaves them up until the card's next step runs, or until [the watch](#watching-the-cards) brings them down. A run that ends after a step that keeps them is the one exception, as the next point says.
- **A step can keep them up while the pull request waits.** A step whose stage has `x-keep-services: true` leaves the card's stack up, with `.hive-services.env` in place, when the run ends after it, so that you can try the card's app and data while its pull request waits for you:

  ```yaml
  pr:
    worker: foreman
    x-services: all
    x-keep-services: true
  ```

  It is `true` or `false`, the default, and hive refuses a factory where it is anything else. `hive show` says `keeps its services up while its pull request is open` under each step that has it. [The default factory](#the-default-factory) has it at pr. The note of the app stays too, so that Herdr's Open app stays while the stack is up. A run that stops in any other way after such a step, as when it asks you something, still brings them down. The watch leaves a kept stack up while the card's pull request is open, or while it hasn't yet seen how the pull request stands, or GitHub can't be asked, and brings it down, with its volumes, once it sees the pull request closed or the card with none. A merge removes the worktree, and the stack with it. A kept stack takes a [service slot](#how-many-cards-have-their-services-up-at-once), but gives it up to a card that needs one.
- **The watch brings down what no card needs.** On each pass, in a repo whose `hive.yaml` names services, it asks Docker for the containers with the label `hive.worktree` in the repo's worktrees, as `docker ps -a` does, and runs `docker compose -p <name> down -v` for each Compose project whose worktree is gone, has no run, or has a run that no hive holds, as once it has ended or merged, or after a `kill -9`. A stack of a card that a hive runs is left alone, and so is a kept stack while its pull request is open. The Services tab notes each that it brought down, by its card, with why, such as `Brought down its services, hive-lab-12-sort-the-orders, since its pull request is closed`. When Docker isn't installed or isn't running, the watch goes on with its cards, and notes once that it couldn't look.
- **No step runs Docker unless it needs a service.** A repo whose `hive.yaml` names none, and a step with `none`, run as they always have.

#### How many cards have their services up at once

Each card's stack takes memory, so hive caps how many cards on one Mac have one up at once, whichever repos they are of, so that "Start all" or the watch can start every ready card without pushing the Mac into swap. Cards that bring up no service aren't capped.

- **A Mac has a number of service slots.** It is the whole number in `~/.hive/service-slots`, such as `1`, when that file is there. Otherwise it is one for each 4 GB of memory above 8 GB, by `sysctl hw.memsize`, and never fewer than 1: 1 on 8 GB, 2 on 16 GB, 6 on 32 GB and 14 on 64 GB. That default is an estimate. Measure what your cards really use, and put the number that suits your Mac in the file. hive reads it each time a card waits, so a change counts at once. A file that holds anything but a whole number above 0, such as `0`, `2.5` or nothing, is named as wrong in what the step prints, with what it holds, and the default counts.
- **A slot is taken by each card whose stack is up.** hive counts them by Docker's word, from the `hive.worktree` label of the containers that run, and not by what a hive noted. So a card whose hive crashed takes a slot only while its containers still run. A card whose stack is up already, as at review after build, takes no second one, and doesn't wait. It keeps its slot while hive takes its stack down to bring up other services, so that no card that waits takes the slot meanwhile.
- **A step that needs services, on a card whose stack isn't up, waits before its stack comes up** while every slot is taken, and while macOS says that memory pressure, `kern.memorystatus_vm_pressure_level`, is at warning or critical. Cards wait in line in the order that they began to wait, and the first one starts as soon as a slot is free and pressure is normal. It has its place in the line until its stack is up, so that the next one can't take its slot meanwhile. A card whose hive has ended keeps no place. When Docker can't say what is up, no card waits, and bringing the stack up fails with what Docker said.
- **A kept stack never makes a card wait.** When the card first in line finds every slot taken and memory pressure normal, and a slot is held by a kept stack, one whose card no hive runs and whose run ended after a step with [`x-keep-services: true`](#bringing-up-a-steps-services), hive brings down the kept stack whose run ended longest ago, as `docker compose -p <name> down -v` does, with its volumes and `.hive-services.env`, and the card goes on at once. The Services tab notes it by the card whose stack came down, such as `LAB-12: Brought down its services, hive-lab-12-sort-the-orders, so that LAB-14 could have its slot`. A stack of a card that a hive runs is never brought down this way. With no kept stack holding a slot, the card waits in line as above, and it waits for memory pressure as before, whatever stacks are kept.
- **The watch and the Herdr panel show where a card that waits stands,** as they show `waiting to run the tests, 2nd in line`. `waiting for services, next in line` and `waiting for services, 2nd in line` mean that every slot is taken, or that cards ahead in line wait too. `waiting for services, memory pressure is high` means that the card is first in line and a slot is free, but macOS says that memory is short. In Herdr the card reads `build, waiting for services, next in line`, and the watch says `build is waiting for services, next in line, since 14:02`.

### Starting at another step by a label

The start of a factory can lead to more than one step, when each edge but one has an `x-label`, hive's own key as `x-model` is:

```yaml
start:
  to:
    - { stage: research, when: The card has the label research of the group Flow., x-label: Flow/research }
    - { stage: fast, when: The card has the label fast of the group Flow., x-label: Flow/fast }
    - { stage: plan, when: Any other card. }
```

A card starts at the first of these whose label its issue has, or else at the one with no `x-label`. So one with both `Flow/research` and `Flow/fast` starts at research, which goes on to plan as on any other card, and its `Flow/fast` counts for nothing. `hive show` prints which label leads where, as `Starts at fast, for a card with the label Flow/fast`.

- **hive goes by `x-label` alone, and no agent has a say.** The Open Factory Spec asks for a `when` on each edge, and it is there for people to read.
- **A label in a group is the group's name, `/` and its own,** such as `Flow/research`, and one in no group is only its name. Both are as Linear has them, capitals too.
- **Only the issue's own labels count,** not those of the issue it is a part of. A GitHub issue and a card that is only text have none, as far as hive goes.
- **The card that a routine starts goes by the routine's label too,** whether or not [its issue](#where-a-routines-card-goes) has it, and so does the card that hive starts for [the pr step's card](#where-the-pr-steps-cards-go), by the step's label. `hive run` on such an issue goes by the issue's own labels alone.
- **It is settled once, as the run starts,** and kept with the run.
- **It works only on the edges of the start and on gates,** as the next part says. On any other edge hive doesn't look at it.

### Asking at a gate only by a label

A gate can have an `x-label` too. It then asks only a card that has that label, and every other card goes past it with no stop:

```yaml
plan:
  gates:
    approve-plan: { prompt: "Approve the plan, or say what to change.", outputs: "Approved, or what to change.", when: The card has the label approve-plan of the group Flow., x-label: Flow/approve-plan }
  to: build
```

- **The labels are those that the start goes by,** written the same way, and hive goes by `x-label` alone here too. A gate with none asks every card, as ever.
- **They are read once, as the run starts,** and the run keeps those that a gate of its factory asks for. A label put on the issue or taken off it later moves nothing, and a run that started before hive kept them has none, so a gate with a label never asks it.
- **`hive show` says so under the step,** as `Only for a card with the label Flow/approve-plan`, and the factory's graph gives the gate its `label`. hive refuses a gate whose `x-label` isn't the name of a label, and names the step and the gate.

### The code

It needs Node 24.3 or newer, and there is nothing to build.
`src/` holds the engine, and `factories/` and `routines/` hold the specs, so nothing in `src/` is about any one factory or routine.
Each tracker that a card can come from is a file in `src/trackers/`. To add one, write its file and put it in the list in `index.ts` there.
`src/cli.ts` parses a command and dispatches it. Each group of commands has its own file in `src/cli/`, as the `hive space` commands have `src/cli/space.ts`, and `src/cli/out.ts` holds what they share. To add a command, put its code in its group's file, or in a new file in `src/cli/` for a new group, its dispatch line in `src/cli.ts` and its usage in `src/cli/usage.ts`. Then give it its group's file and the modules that it calls in the `commands:` of `test/changed.yaml`, as [Test areas](#test-areas) says.
What decides what a card or a routine does next goes in `src/card/` or `src/routine/`, not in `src/cli/`, which only reads the command, calls the engine and prints what it gives back.

## The default factory

[`factories/default`](factories/default/factory.yaml) takes a card from its title to a pull request, in five steps:

1. **plan** says what is wanted and how it will be built, or [breaks down a card](#breaking-a-card-down) that holds more than one thin slice.
2. **build** makes the change the plan says. Before its last run of all the tests, it merges origin's default branch into the card's, never by a rebase, and settles each conflict so that it keeps both sides, so that the tests run on the merged code. When settling one would change what the card asks for, it asks you instead.
3. **review** checks it, in a separate agent that has none of the build's context, and sends it back when something must be fixed. It also checks how build settled a conflict in that merge, and how pr settled a conflict or fixed a failed check, or the changes that your review asked for were made, before that is pushed. In a repo that has [designs named by it or its space](#designs-that-a-space-or-a-repo-names), it checks each change to what the user sees against the design system, and against an artboard that the card links, and sends back each difference as an Important finding.
4. **qa** tries the change in the running app as a user would, with the card's whole stack up. It writes a Playwright check for each Done when item that shows in the app, driving the app at its `127.0.0.1` URL from `.hive-services.env` with a screenshot at each item, runs them with `hive test`, so that hive [keeps what they leave](#taking-turns-with-the-tests), and then removes them, so that it makes no commit. It hands off each item, seen to work or not, with the folder that hive kept, and sends the card back to build, with what failed, when one didn't work. It changes no source file. In a repo with no `.hive-services.env` in the worktree, no `command` service up, or no Playwright in its tests, it goes on to pr at once, and says why.
5. **pr** opens the pull request, and runs again when `hive watch` sees a conflict, or a failed check that [an update of the branch](#watching-the-cards) doesn't put right, or [your review that asks for changes](#reviewing-a-pull-request-on-github). It makes the changes that your review asks for, and has review check them before it pushes them. When the card's change doesn't explain the failed check, such as for a flaky test, it changes nothing and asks you, with a card for each test that failed. hive puts each [in an issue](#where-the-pr-steps-cards-go) where the repo says to, and the hand-off ends with the link. The card then waits for those issues, goes on by itself once they are done, and asks you only when one is closed with nothing merged. Elsewhere the hand-off ends with the card, for you to make an issue of as it is, and the card asks you at once. A human merges the pull request, or GitHub does when the repo [asks for that](#merging-without-you). The agent never does. In a repo with [local services](#local-services), the card's stack [stays up](#bringing-up-a-steps-services) once pr has ended, so that you can try the change while its pull request waits, and [gives up its slot](#how-many-cards-have-their-services-up-at-once) to a card that needs one.

**A card that asks a question can be researched first,** such as how something works or which way to go. Put the label `research` of the label group `Flow` on its issue in Linear before you start it. [A chat in Herdr](#your-cards-in-herdr) does that for a card that it makes. hive makes neither the label nor the group. The card then starts at one more step, before plan:

- **research** answers the question from the repo, and from the web where the repo doesn't settle it, with what the answer rests on, such as links with quotes. It lists what is worth doing, and changes nothing. No other step can use the web, and plan starts a session of its own, with only what research handed off. Research [can't commit, push or open a pull request](#keeping-a-step-from-pushing).
- **It always asks you which of those things to do:** all, some by number, or none. `hive answer "Do 1 and 3"` has plan go on with those alone. You can also have it look further, as often as you like.
- **With nothing approved the run ends there,** with no pull request, so the card shows as **No PR**. Its worktree and its issue are then yours to clear away and close.

**You can sign off on a card's plan before anything is built.** Put the label `approve-plan` of the label group `Flow` on its issue in Linear before you start it. hive makes neither the label nor the group. After plan, the card then stops at [a gate](#asking-at-a-gate-only-by-a-label) that asks you to approve the plan, with the question on its issue and the Approve button in Herdr and Telegram. `hive answer approve` goes on to build, or breaks the card down when plan cut it into slices, and any other answer runs plan again with it. A card without the label goes from plan to build with no stop. One that has both `Flow/research` and `Flow/approve-plan` is researched first, and then stops after plan.

**A small, urgent card can take the fast track** straight to its pull request. Put the label `fast` of the label group `Flow` on its issue in Linear before you start it. [A chat in Herdr](#your-cards-in-herdr) does that only when you ask for the fast track for that card. hive makes neither the label nor the group. Like `Flow/research`, the label counts only [as the card starts](#starting-at-another-step-by-a-label): one put on the issue of a card that is under way moves nothing. A card with this label alone starts at one step in place of plan, build, review and qa, and goes from it to pr. One that has `Flow/research` too is researched, and then goes on from plan through every step, as any other card does, so its `Flow/fast` counts for nothing:

- **fast** writes a short Plan of what changes, in which files and how each Done when item is shown, and asks you only when the card can't be built as it is written. It makes the change with its tests and commits it, by the build step's rules, brings the branch up to date with origin's default branch, and is done once `hive test --changed` passes. It runs on Opus, with the repo's data services up, as build has. Its stage says `x-tests: first`, so its runs of the tests [go out before every other run](#taking-turns-with-the-tests) that waits in the dispatcher's queue, and get the next worker that is free. No run that is running is stopped for them.
- **It leaves out** the run of all the tests, which the pull request's checks are instead, and the review and qa steps. Its hand-off says so, and pr says so in the pull request's description. When pr settles a conflict or fixes a failed check, that goes to review as on any card.
- **Its pull request waits for you to merge it,** even where the repo [asks for auto-merge](#merging-without-you), since no review step saw its commits: the watch lists it as `hive has no record of which commit was reviewed, so it waits for you to merge it`.

Each step [names its model](#setting-a-steps-model): research, fast, plan, build, review and qa run on Opus, and pr on Sonnet.
The session that plan, build, qa and pr share changes its model only once, from qa to pr, and so does the one that fast and pr share, from fast to pr.

The prompts come from the skills of [Ocnus](https://github.com/johngaynor/ocnus-ai), in its own words wherever they fit.
Each change is built test first, and the reviewer sends it back when a new test was not seen to fail. A fix for a test that never ends is the exception: when the card says which test hangs and how that was seen, that counts as the failure, and the test first runs after the change. Once it is built, all the tests run twice: at the end of the build step, on the change merged with the default branch, and as a check on the pull request.
