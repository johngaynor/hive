# hive

A software factory, built from scratch and kept as simple as it can be.

It has two parts:

- **The spec** says what the steps are, in plain [Open Factory Spec](https://github.com/warpdotdev/open-factory-spec).
  Each one is a folder in `factories/`.
- **The engine** reads a spec, runs cards through it, and watches their pull requests.
  It knows nothing about any one spec, so it runs others too, such as [the docs factory](docs/the-docs-factory.md#the-docs-factory).

It also does [routines](docs/routines.md#routines), which end in a report and not in a pull request. Each one is a folder in `routines/`.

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

Put your repo in [a space](docs/spaces.md#spaces), which names the factory that its cards go through. Then run a card, from any checkout of the repo, or from [its space's folder](docs/spaces.md#spaces):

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

The card is the issue's title, link and description, not its comments. hive reads the title, description and, in Linear, labels once, as the run starts, so no later change reaches the card. It goes back to mark what blocks the issue, break the card down, add a routine's card as a comment, and close it once the card merges. In Linear, it also moves it as the card starts or goes on, posts questions, reads replies and, on each pass of the watch, the status, and archives closed issues of the team in `hive.yaml`.
A label can [start a card at another step](docs/step-keys.md#starting-at-another-step-by-a-label).
An issue that is part of another has its parent's title, link and description in its card too, so that the agents know what it is for.
The folder and the branch start with the issue's own name, such as `card/12-export-orders` or `card/lab-123-export-orders`.

- **GitHub Issues** needs `gh`, signed in. To break cards down, close their issues and [make one of a routine's card, or add that to one as a comment](docs/routines.md#where-a-routines-card-goes), its account has to be allowed to manage the repo's issues, which takes the role Triage or a higher one.
- **Linear** needs a personal API key, one that may write, so that hive can move issues, break cards down, close their issues, [archive closed ones](docs/watching-the-cards.md#what-the-watch-archives), [post a card's question on its issue](docs/watching-the-cards.md#a-cards-question-on-its-linear-issue) and [make one of a routine's card, or add that to one as a comment](docs/routines.md#where-a-routines-card-goes). Keep it in the macOS keychain, in an item called `hive-linear`. This asks for the key, and puts it there in place of any before it:

  ```sh
  security add-generic-password -U -s hive-linear -a "$USER" -w
  ```

  Or paste it in the Linear section of [Herdr's settings](docs/your-cards-in-herdr.md#your-cards-in-herdr), and press Enter or **Save**. hive then checks the key with Linear first, and keeps it in the same item only when Linear takes it. Herdr can hand a key to hive only through a file, so for that moment it is in one in `~/.hive/keys`, a folder that only you can open. hive deletes the folder as soon as it has read the key, before it asks Linear. One that a crash left there goes when you next open the settings. The key is in no command's arguments, where a list of processes would show it.

  Or set it in the environment variable `LINEAR_API_KEY`, which goes before the keychain. Other than when you save it in the settings, hive doesn't save the key, and it never prints it or passes it on to an agent's session. Claude Code loads your shell's profile for the commands it runs, though, so a key set in a file such as `~/.zshrc` can still reach an agent. To avoid that, use the keychain, or set it only in the terminals you run hive in. An agent may not read the keychain. On a Mac, a repo's tests run in [a sandbox](docs/tests.md#taking-turns-with-the-tests) that keeps it from them, with a dispatcher or without. Only a computer without `sandbox-exec` runs them outside any sandbox.

  Each new [chat in Herdr](docs/your-cards-in-herdr.md#your-cards-in-herdr) also has the keychain's key in `LINEAR_API_KEY`, unless your shell's profile sets one. A chat that was already open doesn't have it until you start a new one. Claude Code in a chat, and the commands it runs, can read the key.

**hive's agents are billed to your Claude subscription, or to an Anthropic API key.** With nothing set up, hive is in Subscription mode, where they use your Claude Code sign-in, or another account that you choose, as told below. For API mode, create a key in the [Claude Console](https://platform.claude.com/settings/keys), and keep it in the macOS keychain, in an item called `hive-anthropic`. This asks for the key, and puts it there in place of any before it:

```sh
security add-generic-password -U -s hive-anthropic -a "$USER" -w
```

Or, under **API keys** in the Claude section of [Herdr's settings](docs/your-cards-in-herdr.md#your-cards-in-herdr), type `default` as the name, paste the key in the box beside it, and press Enter or **Save**. hive then keeps it in the same item, and gets it there as it does Linear's key, which is told above. It doesn't check the key with Anthropic, only that it has no spaces or other characters that no key has.

Then choose the mode with a click, under **Billing** in [Herdr's settings](docs/your-cards-in-herdr.md#your-cards-in-herdr). Or do it in the file that keeps it, `~/.hive/billing`, which holds `api` or `subscription`:

```sh
mkdir -p ~/.hive && echo api > ~/.hive/billing
```

To go back, put `subscription` there in the same way, or remove the file.

- **It holds for every card and routine on this computer,** from the next step that starts, with no restart of the watch. A step that is running finishes on what it started with. Chats in Herdr stay on your Claude Code sign-in.
- **In API mode, the agent can read the key, and so can the commands it runs,** since it gets the key as `ANTHROPIC_API_KEY`. The repo's tests [don't get it](docs/tests.md#the-tests). Other than when you save it in the settings, hive itself doesn't save the key, and it never prints it or logs it: where the agent's answer has it, hive puts `<the key>`.
- **Only the file decides.** An `ANTHROPIC_API_KEY` in the environment that hive runs in is never used, and no agent gets it.
- **hive never falls back to the subscription.** When the keychain has no key, or the file holds anything else, the step stops before its agent starts and says how to put that right. `hive resume` then goes on.

**In API mode, hive's agents can be billed to another Anthropic API key.** The key in `hive-anthropic` is the default one. Keep each other key in an item of its own, called `hive-anthropic/` and a name that is up to you, of up to 64 letters, digits, `.`, `_` or `-`. This asks for a key called `work`, and puts it there in place of any before it:

```sh
security add-generic-password -U -s hive-anthropic/work -a "$USER" -w
```

Or add it under **API keys** in the Claude section of [Herdr's settings](docs/your-cards-in-herdr.md#your-cards-in-herdr), with `work` as the name, where you can remove it too.

Then pick it there, or put the key's name in the file that keeps the choice, `~/.hive/api-key`:

```sh
echo work > ~/.hive/api-key
```

To go back to the default key, put `default` there, or remove `~/.hive/api-key`, or leave it empty. With no such file, which is how hive starts, the key in `hive-anthropic` pays, with nothing to do.

- **It holds for every card and routine on this computer,** from the next agent that starts. An agent that is running finishes on the key it started with. In Subscription mode the file isn't read.
- **The file holds a name, never a key.** hive shows only the name, such as in the Usage section of [Herdr's sidebar](docs/your-cards-in-herdr.md#your-cards-in-herdr) as `Agents: API work`. Since a key is longer than 64 characters, no key can pass for a name.
- **hive never falls back to another key, or to the subscription.** When the item that the file picks has no key, or something that isn't a key, the step stops before its agent starts, and says which item it is, with the command that puts a key there. When the file can't be read or holds anything but a name, it stops too, and says so without repeating what the file holds, since that could be a key. `hive resume` then goes on.

**In Subscription mode, hive's agents can work on another Claude account than `claude` does.** Sign in to it in a folder of its own in `~/.hive/accounts`, with a name that is up to you:

```sh
CLAUDE_CONFIG_DIR=~/.hive/accounts/second claude auth login
```

Then choose it with a click, under **Agents' account** in [Herdr's settings](docs/your-cards-in-herdr.md#your-cards-in-herdr). Or put the folder's name in the file that keeps the choice, `~/.hive/account`:

```sh
echo second > ~/.hive/account
```

To go back to the account that `claude` is signed in to, choose that one in the settings, or remove `~/.hive/account`, or leave it empty. What `claude` itself is signed in to never changes.

- **It holds for every card and routine on this computer,** from the next agent that starts, which gets the folder as its `CLAUDE_CONFIG_DIR`. An agent that is running finishes on the account it started with. Chats in Herdr stay on your Claude Code sign-in. In API mode the file isn't read, since the key pays.
- **The folder gives the agents its sign-in and Claude Code's own state,** such as their sessions. No agent loads settings, skills, a user `CLAUDE.md` or MCP servers from that folder, nor from `~/.claude`.
- **A card whose account changes between two steps loses the conversation, not the step.** Claude Code keeps its sessions by folder, so the next step starts a new one, with all that the steps before it handed off. To open a session on a chosen account yourself, put its folder first, as in `CLAUDE_CONFIG_DIR=~/.hive/accounts/second claude --resume <session>`.
- **hive never falls back to another account.** When the folder isn't there, or the file can't be read or holds anything but the name of a folder, such as a path, the step stops before its agent starts and says why. hive doesn't check the sign-in first. A session that ends with no answer, as when the account is signed out, fails with Claude Code's reason and the folder that it ran on. For a folder that is missing or may be signed out, the error has the command that signs in to it. `hive resume` then goes on.
- **Only the file decides.** On a chosen account, no agent gets a `CLAUDE_CODE_OAUTH_TOKEN` or `ANTHROPIC_AUTH_TOKEN` from the environment that hive runs in, since Claude Code would use that and not the folder's sign-in.

**When a card starts from a Linear issue, hive moves the issue to In Progress.** That is for an issue in triage, the backlog or to do, once the card's worktree is made and its run saved, so a card that doesn't start moves nothing. It goes to the team's first status of the type started, by the team's own order, whatever the team calls it, other than [Needs Human](docs/watching-the-cards.md#a-cards-question-on-its-linear-issue). One in progress or in review stays there then. A question moves it to Needs Human, if the team has that, and the answer to In Progress, even from In Review. The move needs a key that may write. When it can't be made, hive says so in one line, with the issue's link, and the card runs all the same. A GitHub issue stays as it is, since it has only open and closed.

An issue tells the agents what to do, and so does its parent, so start a card only when you trust the text of both. A blocking relation starts cards too: while `hive watch` runs, every issue that a card's issue blocks, or any issue above that one, [starts by itself](docs/watching-the-cards.md#what-a-merge-starts) once nothing blocks it any more. It leaves one that is parked in Linear's triage or backlog, has sub-issues, or is in another team or repo, and in Linear one whose `Repo/` label is for another repo, names no repo of the space, or is missing where the space has several. So mark an issue as blocked by one that hive works on only when you trust its text as well, and keep in mind who else can, on GitHub above all. A status starts cards as well: while `hive watch` runs, an issue that is [moved to Todo](docs/watching-the-cards.md#what-todo-starts) in the team that the repo's `hive.yaml` names starts by itself, but only with the label `Space/<name>`, and `Repo/<name>` too if the space has several repos. In Linear, either starts an issue only when the owner of hive's Linear key, which is you, moved it to its status or made it there. So someone else in the team who moves an issue to Todo, or puts one that hive's work blocks there or in In Progress, starts nothing, and the watch says so. Their text can still reach a card that you start, such as by a change to an issue after you moved it, so read it first. [Breaking a card down](docs/breaking-a-card-down.md#breaking-a-card-down) starts cards as well: hive makes sub-issues with the text that the card's step wrote, and starts those that nothing blocks, with no one asked. So does [a routine](docs/routines.md#where-a-routines-card-goes), with the text that its agent wrote. On GitHub, whoever opened an issue can also change its text later, until it starts.

hive goes by the sub-issues and the blocking links that GitHub and Linear keep, and some issues it doesn't start:

- **An issue with sub-issues** is the record of the whole, and is never built. hive lists its open sub-issues instead, with those that nothing blocks first. Give it the link of one of those.
- **A closed issue** counts as done. Reopen it if it is to be built after all.
- **A blocked issue** waits until every issue that blocks it is closed, and so does a sub-issue whose parent is blocked. hive says which ones it waits for.

[`hive watch`](docs/watching-the-cards.md#watching-the-cards) closes a card's issue as done once the card's pull request has merged, so that whatever it blocks can start. The watch then [starts that itself](docs/watching-the-cards.md#what-a-merge-starts). With no watch running, the issue stays open until the next one sees the merge. When that issue was the last open sub-issue of its parent, the watch closes the parent as done too, and starts what that blocked as well. It goes on upwards in the same way, from parent to parent.

The run goes from step to step as the spec says, and prints what each one hands off.
While a step runs, it prints a short line for each thing the agent says or does, such as a file it reads, a command it runs, or one that failed. `hive watch` leaves these out, since it runs several cards at once. For a card that it runs, they go to `hive-output.txt` in git's own folder for the card's worktree.
A control character in anything that hive prints, such as a hand-off, one of these lines, what `hive watch` lists or an error, shows as a sign, such as `␛` for escape, so that it can't hide any of the text from you or set your clipboard. What a repo's tests print is the one exception, but not [the failed tests](docs/tests.md#the-tests) that hive lists after it. Through [the dispatcher](docs/tests.md#taking-turns-with-the-tests), `hive test` keeps its colours and takes out every other control sequence that starts with an escape character, such as those that set your clipboard, clear a line or move the cursor. Tests that run in the checkout, as with no dispatcher, still write to your terminal as they are.
The run stops for you only when a step needs you, with a question and the answer it recommends.
Its hand-off also has a brief of at most five lines: what the card set out to do, what has happened so far, and what it needs from you. A step that ends at a gate writes one too. hive keeps it with the hand-off, trimmed and cut to its first five lines that aren't empty, and [the Dashboard](docs/your-cards-in-herdr.md#your-cards-in-herdr) opens a question to it first. The question on the issue has the hand-off, not the brief, and is [cut past 20,000 characters](docs/watching-the-cards.md#a-cards-question-on-its-linear-issue).
Answer [in Herdr](docs/your-cards-in-herdr.md#your-cards-in-herdr) or from the card's worktree, and the step runs again with what you wrote:

```sh
hive answer yes
hive answer "Print a bare number instead"
```

A spec can also have a gate, which asks after a step every time, or only for a card with [its label](docs/step-keys.md#asking-at-a-gate-only-by-a-label).
There, `hive answer approve` goes on, and anything else runs the step again with what to change.

A step also asks you before it sends the card back to the same earlier step a 4th time, as when review sends it back to build again and again.
The count starts again at each answer from you, and each time that `hive watch` sends the card back for its pull request. It also does when you have a card go on that stopped with no question, with `hive resume`, or by a move of its issue to Todo when you had stopped it from Linear.
At this question, `hive answer approve` has the earlier step go on, and up to 3 more send-backs may follow before you are asked again. Any other answer runs the step that sent the card back again, with what you wrote. `hive resume` only shows the question again.

A run also stops when a step fails, or when one step has run five times, by a count that starts again in the same way.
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

It interrupts the hive that runs the card, waits until its agent has ended too, and says that the card has stopped. When [`hive watch`](docs/watching-the-cards.md#watching-the-cards) is running the card, only that card stops, and the watch goes on with its other cards.
The step it was on isn't done, and `hive resume` or `hive answer` runs it again. Until then the card stays stopped: no watch runs it, also one that you start later.
If the agent hasn't ended after 20 seconds, it says so, and how to stop it.

`hive stop` also holds a card that has been through all its steps and waits on its pull request, such as one that you have decided against or want to look at first, or one that [waits for the issues](docs/routines.md#where-the-pr-steps-cards-go) that its failed cases were put in. No watch sends it back for a conflict or a failed check then, until `hive resume` there lifts the hold.
It turns off [GitHub's auto-merge](docs/merging-without-you.md#merging-without-you) on the pull request too, also when you turned it on yourself. When it can't, the card is held all the same, and it says that GitHub may still merge the pull request, and why. The pull request stays open, and you can still merge it yourself.

`hive stop` is refused, with the reason, in a checkout with no run, and for any other card that isn't running, such as one that asks you something or whose step failed.

Ctrl-C in the terminal of the card's own `hive run` stops it too, but doesn't keep a watch from it: when a watch had started the card or sent it back before, a watch runs it again.

Each worktree keeps its own run, inside git's own folder, so nothing shows in `git status` and several cards can be in progress at once. Only you can read the files that hive writes there, and not other users of the computer. One that an older hive left is so once hive writes it again.
Only one `hive` at a time can run a card. When hive can't tell whether one is running it already, such as when the computer can start no more processes, it starts nothing and says why.

If hive is killed in the middle of a step, such as when its terminal is closed or by `kill`, it ends the step's agent too. The Dashboard and `hive watch` then say "hive was killed during plan", or whichever step it was, and `hive resume` runs the step again. When a watch starts, it does that by itself for a card that a watch started or had sent back, unless its step had failed before and you resumed it: then it waits for you.

Each card that a watch runs has a hive of its own. If that one is killed, the watch lists the card under what needs you, with why, and doesn't run the step again until it is started anew. If the watch itself is killed, the steps it was running go on, and the next watch sees those cards through.
Only a hive that has no chance to do so, as with `kill -9`, leaves its agent to go on alone. hive starts no other beside it, and tells you how to stop it.

## Docs

Each subject has a doc of its own in `docs/`:

- [Breaking a card down](docs/breaking-a-card-down.md): how the first step breaks a card into parts that are each a card of their own.
- [Watching the cards](docs/watching-the-cards.md): `hive watch`, and what it starts, sends back, archives and stops.
- [Merging without you](docs/merging-without-you.md): having GitHub merge a card's pull request by itself.
- [Your cards in Herdr](docs/your-cards-in-herdr.md): hive's layout in Herdr, with the Dashboard, the chats and the settings.
- [Telegram notifications](docs/telegram-notifications.md): what hive tells you in a Telegram chat, and its buttons.
- [The tests](docs/tests.md): `hive test`, its areas and count, the dispatcher, other machines, and what the tests use.
- [Rented machines](docs/rented-machines.md): how to rent a Linux machine, have it take test runs, and give it back.
- [Routines](docs/routines.md): tasks that end in a report, and where their cards go.
- [The log](docs/the-log.md): the log of the steps and the tests, and `hive log`.
- [The events file](docs/the-events-file.md): `~/.hive/events.jsonl`, and the events in it.
- [Spaces](docs/spaces.md): the folders for repos that belong together, and the factory they name.
- [What a repo needs](docs/what-a-repo-needs.md): what a repo needs before its cards run.
- [More commands for the agents](docs/more-commands-for-the-agents.md): the commands that a repo's `hive.yaml` lets its agents run.
- [What an agent can do](docs/what-an-agent-can-do.md): what each step's agent may read, run and change.
- [Designs on claude.ai](docs/designs-on-claude-ai.md): designs that a card, a repo or a space names.
- [Local services](docs/local-services.md): the services that a repo's cards need, such as a database or its app.
- [The factory spec](docs/the-factory-spec.md): the version of the Open Factory Spec that hive reads, its schemas, what of it hive refuses, how a prompt declares parameters, how hive fetches what a factory imports, and what a factory can extend.
- [The docs factory](docs/the-docs-factory.md): hive's factory for a card that changes only docs, its steps and how to use it.
- [A step's keys](docs/step-keys.md): the keys of a step or a gate in `factory.yaml`: `x-model`, `x-web`, `x-subagents`, `x-may`, `x-findings`, `x-services` and `x-label`. Also a worker's effort.
- [The code](docs/the-code.md): how hive's own code is laid out.

## The default factory

[`factories/default`](factories/default/factory.yaml) takes a card from its title to a pull request, in five steps:

1. **plan** says what is wanted and how it will be built, or [breaks down a card](docs/breaking-a-card-down.md#breaking-a-card-down) that holds more than one thin slice.
2. **build** makes the change the plan says. Before its last run of the tests, which is `hive test --changed`, it merges origin's default branch into the card's, never by a rebase, and settles each conflict so that it keeps both sides, so that the tests run on the merged code. When settling one would change what the card asks for, it asks you instead.
3. **review** checks it, in a separate agent with none of the build's context, and sends it back when something must be fixed: from round 2 on, only what is still open, a Critical finding or what the fix broke. After its own pass, it starts three [subagents](docs/step-keys.md#letting-a-step-start-subagents) that read the change, for defects, security and tests. What they report is a finding only once review confirms it in the code, and the Review says how many new ones each gave. It also checks how build settled a conflict in that merge, and how pr settled one, fixed a failed check or made the changes your review asked for, before the push. In a repo with [designs named by it or its space](docs/designs-on-claude-ai.md#designs-that-a-space-or-a-repo-names), it checks each change to what the user sees against the design system and an artboard the card links, and reports each difference as an Important finding.
4. **qa** tries the change in the running app as a user would, with the card's whole stack up. It writes a Playwright check for each Done when item that shows in the app, driving the app at its `127.0.0.1` URL from `.hive-services.env` with a screenshot at each item, runs them with `hive test`, so that hive [keeps what they leave](docs/tests.md#taking-turns-with-the-tests), and then removes them, so that it makes no commit. It hands off each item, seen to work or not, with the folder that hive kept, and sends the card back to build, with what failed, when one didn't work. It changes no source file. In a repo with no `.hive-services.env` in the worktree, no `command` service up, or no Playwright in its tests, it goes on to pr at once, and says why.
5. **pr** opens the pull request, and runs again when `hive watch` sees a conflict, or a failed check that [an update of the branch](docs/watching-the-cards.md#watching-the-cards) doesn't put right, or [your review that asks for changes](docs/watching-the-cards.md#reviewing-a-pull-request-on-github). It makes the changes that your review asks for, and has review check them before it pushes them. When the card's change doesn't explain the failed check, such as for a flaky test, it changes nothing and asks you, with a card for each test that failed. hive puts each [in an issue](docs/routines.md#where-the-pr-steps-cards-go) where the repo says to, and the hand-off ends with the link. The card then waits for those issues, goes on by itself once they are done, and asks you only when one is closed with nothing merged. Elsewhere the hand-off ends with the card, for you to make an issue of as it is, and the card asks you at once. A human merges the pull request, or GitHub does when the repo [asks for that](docs/merging-without-you.md#merging-without-you). The agent never does. In a repo with [local services](docs/local-services.md#local-services), the card's stack [stays up](docs/step-keys.md#bringing-up-a-steps-services) once pr has ended, so that you can try the change while its pull request waits, and [gives up its slot](docs/step-keys.md#how-many-cards-have-their-services-up-at-once) to a card that needs one.

**A card that asks a question can be researched first,** such as how something works or which way to go. Put the label `research` of the label group `Flow` on its issue in Linear before you start it. [A chat in Herdr](docs/your-cards-in-herdr.md#your-cards-in-herdr) does that for a card that it makes. hive makes neither the label nor the group. The card then starts at one more step, before plan:

- **research** answers the question from the repo, and from the web where the repo doesn't settle it, with what the answer rests on, such as links with quotes. When the question has several lines of inquiry, parts that don't depend on each other, it reads up to 4 of them at once, with a reader for each, which is a [subagent](docs/step-keys.md#letting-a-step-start-subagents). It checks what the answer rests on itself. It lists what is worth doing, and changes nothing. No other step can use the web, and plan starts a session of its own, with only what research handed off. Research has [`x-may: edit`](docs/step-keys.md#what-a-steps-agent-may-do), so it can't commit, push or open a pull request.
- **It always asks you which of those things to do:** all, some by number, or none. `hive answer "Do 1 and 3"` has plan go on with those alone. You can also have it look further, as often as you like.
- **With nothing approved the run ends there,** with no pull request, so the card shows as **No PR**. Its worktree and its issue are then yours to clear away and close.

**You can sign off on a card's plan before anything is built.** Put the label `approve-plan` of the label group `Flow` on its issue in Linear before you start it. hive makes neither the label nor the group. After plan, the card then stops at [a gate](docs/step-keys.md#asking-at-a-gate-only-by-a-label) that asks you to approve the plan, with the question on its issue and the Approve button in Herdr and Telegram. `hive answer approve` goes on to build, or breaks the card down when plan cut it into slices, and any other answer runs plan again with it. A card without the label goes from plan to build with no stop. One that has both `Flow/research` and `Flow/approve-plan` is researched first, and then stops after plan.

**A small, urgent card can take the fast track** straight to its pull request. Put the label `fast` of the label group `Flow` on its issue in Linear before you start it. [A chat in Herdr](docs/your-cards-in-herdr.md#your-cards-in-herdr) does that only when you ask for the fast track for that card. The cards that pr gives for a failed check [take it too](docs/routines.md#where-the-pr-steps-cards-go), each for one test. hive makes neither the label nor the group. Like `Flow/research`, the label counts only [as the card starts](docs/step-keys.md#starting-at-another-step-by-a-label): one put on the issue of a card that is under way moves nothing. A card with this label alone starts at one step in place of plan, build, review and qa, and goes from it to pr. One that has `Flow/research` too is researched, and then goes on from plan through every step, as any other card does, so its `Flow/fast` counts for nothing:

- **fast** writes a short Plan of what changes, in which files and how each Done when item is shown, and asks you only when the card can't be built as it is written. It makes the change with its tests and commits it, by the build step's rules, brings the branch up to date with origin's default branch, and is done once `hive test --changed` passes. It runs on Opus, with the repo's data services up, as build has. Its stage says `x-tests: first`, so its runs of the tests [go out before every other run](docs/tests.md#taking-turns-with-the-tests) that waits in the dispatcher's queue, and get the next worker that is free. No run that is running is stopped for them.
- **It leaves out** the run of all the tests, which the pull request's checks are instead, and the review and qa steps. Its hand-off says so, and pr says so in the pull request's description. When pr settles a conflict or fixes a failed check, that goes to review as on any card.
- **Its pull request waits for you to merge it,** even where the repo [asks for auto-merge](docs/merging-without-you.md#merging-without-you), since no review step saw its commits: the watch lists it as `hive has no record of which commit was reviewed, so it waits for you to merge it`.

Each step [names its model](docs/step-keys.md#setting-a-steps-model): research runs on Fable, pr on Sonnet, and fast, plan, build, review and qa on Opus.
The session that plan, build, qa and pr share changes its model only once, from qa to pr, and so does the one that fast and pr share, from fast to pr.

The prompts come from the skills of [Ocnus](https://github.com/johngaynor/ocnus-ai), in its own words wherever they fit. Steps, workers and prompts are in `johngaynor/hive-factories`, at the commit that [the import file](factories/default/imports/base.yaml) names.
Each change is built test first, and the reviewer sends it back when a new test was not seen to fail. A fix for a test that never ends is the exception: when the card says which test hangs and how that was seen, that counts as the failure, and the test first runs after the change. All the tests run as a check on the pull request.

## License

hive is under the [MIT license](LICENSE). The JSON Schemas in `schemas/` are Warp's, from the [Open Factory Spec](https://github.com/warpdotdev/open-factory-spec), under the MIT license that is kept beside them.
