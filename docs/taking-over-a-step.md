# Taking over a step

When a card is stuck at a step, such as one that failed or that you stopped, you can go on with the step yourself, in the session that did the work. In the card's worktree:

```sh
hive take
```

In Herdr, **Take over** in [the dialog of a stuck card](your-cards-in-herdr.md#your-cards-in-herdr) runs it for you in a tab.

`hive take` opens Claude Code in your terminal, in [the step's own session](#which-steps-can-be-taken-over), and with [the limits of the step's agent](what-an-agent-can-do.md#what-an-agent-can-do). Leave it with `/exit`, and hand the card back with one of these two:

```sh
hive resume
hive answer "<what to change>"
```

In Herdr, **Hand back** in the card's dialog does the first, and **Send** the second. While the card is stuck at the step that you had, the dialog says so, and from when to when, until the next hand-off.

The step then runs once more in that session, so it has seen all that you did there. Its agent hands off, not you: what is said in your session is no hand-off.

**The agent is told that you had the step,** and from when to when, in UTC, for each time that you took it since the last hand-off. It is told that what you and it did there and in the worktree stands, that it isn't to undo that or do it over but to check it as its own work, and to hand off the whole of the step. After `hive answer`, it also has what you said. When hive was killed with no chance to end your session, it is told only since when you had it. That holds for each run of the step until the card's next hand-off, also after a run that crashed. No later run is told of it.

**The card is held from when you take it until you hand it back.** No hive runs it meanwhile, no watch starts a step of it or merges its pull request, and auto-merge is off on that. This holds too once the session has ended, its terminal was closed or hive was killed.

**While the session is open, hive says that you have the step.** `hive watch` lists the card in hand as `you have build, since 14:02`. [In Herdr](your-cards-in-herdr.md#your-cards-in-herdr) the card has the same line and stays **Working**, with its age from when you took it, and its timeline shows no step as running. In place of Stop and Follow it has **Go to tab**, which shows the tab that your session runs in, also when you ran `hive take` there by hand. `hive stop` in another terminal refuses, interrupts nothing, and says how to end your session. Once the session has ended, both list the card as stuck, like any that you stopped. When hive was killed with no chance to end the session, as by `kill -9`, the session goes on alone. Until it ends, both list the step as running, and `hive stop` says how to end it.

**A run that something other than hive changes meanwhile stays as it is.** While the card's run is changed so, or can't be read, hive can't tell that you have the step, and `hive stop` does interrupt your session. Once the session has ended, `hive take` says what is wrong with the run, unless it was killed itself. `hive watch` and Herdr then list the card with that, and `hive resume` and `hive answer` refuse to go on with it [until it is put right](what-an-agent-can-do.md#what-an-agent-can-do).

[The log](the-log.md#the-log) has when you had each step, and `hive log` sums up for how long.

The card is held as one that you stopped, also when it was [stopped from Linear](watching-the-cards.md#stopping-a-card-from-linear) before. So a move of its issue to Todo has it go on no more, and while its issue is canceled, the watch can start what that blocks, also as you work on it. To have that wait for the card, move the issue to In Progress before you take the card.

After `hive resume` or `hive answer`, the watch turns auto-merge on again [where the repo asks for that](merging-without-you.md#merging-without-you). It doesn't where only you had turned it on.

## Which steps can be taken over

One that has a session to open. That is the first of these that there is:

1. **The newest that the step has had since the last hand-off:** that of its last run, whether you stopped it, hive was killed or it crashed, or the one that you had when you took it over, when that was later. hive gives a new session its id, and keeps that with the card right before it starts Claude Code, so it knows the session of a run that was cut short too. A run that crashed doesn't count here when Claude Code hadn't said yet which session it was, as when `claude` isn't on your PATH, or when hive ended it as it began, since an MCP server wasn't connected, and Claude Code gave no result.
2. **The earlier one that it carries on by itself.** In [the default factory](the-default-factory.md#the-default-factory) that is so for build, qa and pr, and for a research, plan or fast step that has handed off before.
3. **That of its own last hand-off,** also at a step that starts a new session each time, such as review. That is so when the card's last hand-off is the step's, as when it said that it failed or when it asked you something and you have answered.

The step then goes on in that session once you hand it back, also when it would have started a new one.

So `hive take` refuses a step that has none of them:

- **It has had no session yet, and would start a new one,** such as the first review of a card, or its first step.
- **hive can't tell which session it had last,** since it was stopped or killed and an older hive, which didn't keep the id, had run it by then. Once review was stopped or killed so, the session of its hand-off before that doesn't count any more either.
- **Another step [had the web or an MCP server](step-keys.md#letting-a-step-use-the-web) in the only one that there is.**

`hive take` also refuses, says why, exits with 1 and leaves the card as it was:

- while the card runs, or waits for your answer
- once it has been through all its steps, waits for the issues of its failed checks, or was broken down
- for a benchmark's trial
- while the log can't be read, since that says in which session a step crashed
- when GitHub can't say whether auto-merge is off, or can't turn it off
- when Claude Code can't be started, as when `claude` isn't on your PATH
- when the step has [MCP servers](step-keys.md#giving-a-step-mcp-servers) and [one isn't approved or lacks a secret](mcp-servers.md#what-hive-checks-before-a-session), or has [a name or a `url` that no session takes](mcp-servers.md#how-a-server-reaches-a-session)
- in a chat with Claude

When something goes wrong only as Claude Code starts, hive says what, and the card is held only if it was before. But auto-merge stays off where hive had just turned it off. After Ctrl-C or a `hive stop` in that moment, the card stays held, and hive says so.

## What the limits leave to you

The session has the step's sandbox, guard, rules, permission mode, model, effort, skills, MCP servers and account, and the repo's settings from origin's default branch, as `hive resume` would give them. It differs in this:

- **A line that you start with `!` runs as you,** outside the sandbox and the guard. The limits are on what the agent runs, not on what you type.
- **You are asked about much of what the step's agent is refused.** With no one at the keyboard, Claude Code refuses what it would have to ask about, and here that is yours to approve:
  - a command that the step's rules don't allow
  - a file outside the folders that the session works in, which the Read, Edit or Write tool wants. That can be the `.env` of another project, or the `config` of the repo's git folder, which can have git run a program. The sandbox doesn't stop these tools, since it holds only for commands.
  - a host on the network that a command in the sandbox wants to reach
  - what an `ask` rule of the repo's settings names, such as a tool of an MCP server

  What the guard refuses stays refused, and so does what hive's rules keep from every agent, such as reading `~/.ssh` or changing the other repos of the card's space. The session may have read text that you don't trust, such as an issue or a web page, so read what it asks for before you approve it.
- **The repo's hooks run here too,** outside the sandbox, [as at any step](what-an-agent-can-do.md#what-an-agent-can-do). One for `PermissionRequest`, which Claude Code runs only with someone at the keyboard, can answer such a question before you do. The status line of the repo's settings isn't shown, and their `fileSuggestion` isn't used, since each is a program that would run as you.
- **hive doesn't watch the step's MCP servers.** The session goes on when one didn't connect, so look with `/mcp`. And hive takes [no value of a secret](mcp-servers.md#what-hive-takes-out-of-a-session) out of what you see.
- **Shift+Tab changes the permission mode,** as in any session of Claude Code.
- **A model that you pick with `/model` is for your turns only.** The step's next run has the step's own again, or Claude Code's default when the step names none.
- **A usage limit isn't waited out.** Claude Code tells you of it.
- **What your turns cost is in the cost of the step's next run,** since that is the session's.

Claude Code may first ask whether you trust the folder. In API mode it may also ask whether to use the key that hive gives it. With a no, your turns are billed to Claude Code's own sign-in, if it has one.

When Claude Code says that it has no such session, it has cleared that away, the session is one of another account than hive's agents are on now, or the step was stopped before Claude Code had saved any of it. The card is held then too, and `hive resume` goes on in a new session. That is so as well when the session goes only after you had it. The agent is told the same there, and to go by the worktree for what it doesn't see in its session.
