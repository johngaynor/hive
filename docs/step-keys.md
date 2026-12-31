# Setting a step's model

A step in `factory.yaml` can name the model it runs on, as `x-model`. The `x-` is there because the Open Factory Spec has no model for a step, and leaves such keys to each tool. [A table below](#every-key-that-hive-reads) has all of hive's. This one is set so:

```yaml
plan:
  worker: foreman
  x-model: opus
  prompt: { file: stages/plan.md }
  to: build
```

It takes any name that `claude --model` does. One that starts with `router:`, the spec's form for a shared model router, [hive refuses](the-factory-spec.md#what-hive-refuses-of-020) when it reads the factory. It doesn't check that there is a model of any other name, so a wrong one fails when the step runs.
A step with [steps inside it](the-factory-spec.md#steps-inside-a-step) runs no agent, so this key and each other that hive has for a step go on a step inside it, and hive refuses them on the outer one.
The first of these that is set counts, and `hive show` prints what each step ends up with:

1. The step's own `x-model`.
2. Its agent's `model`, in the agent's `worker.md`.
3. The factory's default, in `workerDefaults`.
4. Claude Code's own choice.

The main agent carries on its session when the model changes between two of its steps, and remembers what it did there. Only a step that [can use the web](#letting-a-step-use-the-web) or [has an MCP server](#giving-a-step-mcp-servers) has the next one start afresh.
Each model has a cache of its own, though, so such a change costs one read of the session so far with no cache.
When one of its steps has a model and the next has none, hive asks Claude Code for its `default` model, since the session would otherwise stay on the one before.

## Every key that hive reads

These are all the `x-` keys that hive reads in the `factory.yaml` of a factory or a routine. Each links to what describes it in full. The spec here is the Open Factory Spec 0.2.0, and the last column says what another runtime of it would do, since [it passes over all of these keys](the-factory-spec.md#what-another-runtime-does-with-hives-keys). Where that column names a step, such as review, it is one of [the default factory](the-default-factory.md#the-default-factory).

Each key but `x-push` and `x-test-runs`, which hive refuses, can also be written [under `x-hive`](#the-same-keys-under-x-hive), without its `x-`, which is the form that the spec recommends. The flat keys below still work.

| Key | Where it is set | Values | Without it | The spec's nearest key | Another runtime |
| -- | -- | -- | -- | -- | -- |
| [`x-hive`](#the-same-keys-under-x-hive) | A step, an edge of a start, a gate, or the top of a routine | A mapping of the keys below that hive reads in that place, each without its `x-` | Only the flat keys count | The form is the spec's own, for the settings of any runtime | What it loses is what each key in it says below |
| [`x-may`](#what-a-steps-agent-may-do) | A step | `read`, `edit` or `change`. Only `read` for a step of any worker but the blueprint's | `change` for the blueprint's worker, `read` for any other | None. `hooks`, on a worker, `workerDefaults` or the factory, is nearest, and hive refuses it | **Harm:** the reviewer could edit, commit and push, and so could research, which reads the web |
| [`x-web`](#letting-a-step-use-the-web) | A step | `true` or `false` | `false` | `networkPolicy`, in part: it names hosts and not tools, on a worker or the factory and not on a step. hive refuses it | **Harm:** with no policy, the network is open at every step, and the session that read pages goes on to write and push |
| [`x-mcp`](#giving-a-step-mcp-servers) | A step | A list of names of MCP servers that the step's worker has | The step's session gets none | `mcpServers`, on a worker, `workerDefaults` or the factory, and never on a step. hive reads that too | **Harm:** every step of a worker gets all of the worker's servers, also one that writes and pushes |
| [`x-label`](#starting-at-another-step-by-a-label) on an edge | An edge of the start, the blueprint's or one inside a step | The name of a label | The edge is for any other card. Exactly one has to be without it | `when` on the edge, in part: prose that an agent judges. An edge has both, and hive goes by the label | **Harm:** an agent picks the first step, and a card wrongly sent to fast gets no review |
| [`x-label`](#asking-at-a-gate-only-by-a-label) on a gate | A gate of a step | The name of a label | The gate asks every card | `when` on the gate, in part: prose that an agent judges | Mild: the gate may ask every card, or none |
| [`x-model`](#setting-a-steps-model) | A step | The name of a model, but none that starts with `router:` | The worker's model, then that of `workerDefaults`, then Claude Code's choice | `model` or `harness.model`, on a worker or `workerDefaults` and never on a step. hive reads those too | Cost only: every step of a worker runs on one model |
| [`x-subagents`](#letting-a-step-start-subagents) | A step | `true` or `false` | `false` | None. `spawnableBy` is on a worker, and isn't allowed beside a blueprint | Cost only: nothing keeps a step from starting subagents |
| [`x-findings`](#asking-a-step-for-its-findings) | A step | `true` or `false` | `false` | A scorer, in part: it grades finished work, in a file of its own | The findings are in no log. They move no card in hive either |
| [`x-tests`](tests.md#taking-turns-with-the-tests) | A step | Only `first` | The step's runs of the tests take their turn | None. It is about hive's own queue | Nothing: there is no such queue |
| [`x-card`](routines.md#what-a-routine-does-and-keeps) | A step | The name of a label | The agent gives no card | None | No card is filed for a flaky test |
| [`x-pulls`](routines.md#what-a-routine-does-and-keeps) | The top of a routine | A whole number from 1 to 1000 | The agent is given no pull requests | None | The agent isn't given the merged pull requests |
| [`x-uses`](routines.md#what-a-routine-does-and-keeps) | The top of a routine | A whole number of days from 1 to 365 | The agent is given no runs of the tests | None | The agent isn't given the runs of the tests |
| [`x-services`](#the-keys-that-asked-for-services), retired | A step | Any: hive passes over the key | Nothing changes | None. A runner's `setupCommands` is nearest, and hive refuses a runner | Nothing |
| [`x-keep-services`](#the-keys-that-asked-for-services), retired | A step | Any: hive passes over the key | Nothing changes | None | Nothing |
| [`x-without-app`](#the-keys-that-asked-for-services), retired | A step | Any: hive passes over the key | Nothing changes | None | Nothing |
| [`x-push`](#what-a-steps-agent-may-do), retired | A step, once | None: hive refuses it, and says to write `x-may` | Nothing changes | None | Nothing |
| [`x-test-runs`](routines.md#what-a-routine-does-and-keeps), retired | The top of a routine, once | None: hive refuses it, since the step's prompt says how many runs to make | Nothing changes | None | Nothing |

A [routine's](routines.md#routines) step takes `x-model`, `x-subagents` and `x-card` as a factory's does. hive refuses `x-may`, `x-web: true` and any gate there. It also refuses `x-findings`, `x-tests`, `x-mcp` and the retired `x-services`, `x-keep-services` and `x-without-app` there, and an `x-label` on an edge of a routine's start, whatever the value, since [they do nothing in a routine](routines.md#routines).

### The same keys under x-hive

The spec says that a runtime's own settings should go under one key with the runtime's name, as in `x-warp: { ... }`. So hive reads each of its keys from the mapping `x-hive` too, by its name without `x-`:

| Where | Keys of `x-hive` | The flat keys they stand for |
| -- | -- | -- |
| A step, also one inside a step | `may`, `web`, `model`, `subagents`, `findings`, `tests`, `mcp`, `card`, and the retired `services`, `keep-services` and `without-app` | `x-may`, `x-web`, `x-model`, `x-subagents`, `x-findings`, `x-tests`, `x-mcp`, `x-card`, and the retired `x-services`, `x-keep-services` and `x-without-app` |
| An edge of a start, and a gate | `label` | `x-label` |
| The top of a routine's `factory.yaml` | `pulls`, `uses` | `x-pulls`, `x-uses` |

This step reads exactly as one with `x-web: true`, `x-subagents: true` and `x-may: edit`:

```yaml
research:
  worker: foreman
  x-hive: { web: true, subagents: true, may: edit }
```

- **The flat keys still work,** and the docs show them, since hive's own factories have them. One step can have some keys flat and others under `x-hive`.
- **All that the docs say of a flat key holds for the same key under `x-hive`:** its values, what goes without it, and where hive refuses it. A problem names the key as it is written, such as `factory.yaml plan: its x-hive.may must be read, edit or change`.
- **The same key both ways in one place is refused,** as is a key under `x-hive` that hive doesn't know there, and an `x-hive` that is no mapping. [The factory spec](the-factory-spec.md#what-is-wrong-with-an-x-hive) has the problems. Only [the retired keys that hive passes over](#the-keys-that-asked-for-services) can be there both ways.
- **`hive expand` writes each key as the factory has it,** flat or under `x-hive`.

## Setting a worker's effort

A worker can say how hard it thinks, with the Open Factory Spec's own key `harness.reasoningLevel`, at the top of its `worker.md`:

```yaml
workerRole: review
harness: { type: claude-code, model: opus, reasoningLevel: high }
```

The level is `low`, `medium`, `high`, `xhigh` or `max`. hive gives it to each session of the worker, as `claude --effort`, also to one that is carried on. It is the worker's and not a step's, so it holds at every step that the worker does, also at one with an `x-model` of its own.
The first of these that is there counts, unless the repo's settings have an `env` with an effort, as below:

1. The worker's own `harness.reasoningLevel`. `null` or an empty text there means no level, whatever the factory's default is.
2. The factory's default, in the `harness` of `workerDefaults`.
3. Claude Code's own choice, which is the `effortLevel` in the repo's `.claude/settings.json`, or else the model's default.

`hive show` prints the level that the factory gives, from 1 or 2, under each step whose worker has one, as `works at high effort`. It doesn't look at the repo's settings.

- **The spec takes a `harness` or a `model`, not both.** So a worker with a level names its model in `harness` too. One with only a `model` gets the level of `workerDefaults`.
- **hive refuses any other level,** `ultracode` too, as `workers/reviewer: its reasoningLevel is "ultra", and hive can only give low, medium, high, xhigh or max`. It doesn't check that the model takes the level.
- **A `CLAUDE_CODE_EFFORT_LEVEL` in the shell that starts hive doesn't count.** Claude Code would put it before the factory's level, so hive doesn't pass it on.
- **One in the `env` of the repo's `.claude/settings.json` can still win.** hive passes that `env` on to each session with [the repo's other settings](what-an-agent-can-do.md#what-an-agent-can-do), from the default branch on GitHub. By the order in Claude Code's docs, it goes before the factory's level, though `hive show` prints that one.
- **A [routine's](routines.md#routines) worker can have a level too,** in the same two places.

## Letting a step use the web

A step in `factory.yaml` can search the web and read pages when it has `x-web: true`, hive's own key as `x-model` is:

```yaml
research:
  worker: foreman
  x-web: true
```

Its agent is told so, and nobody is asked. With `false`, or without the key, hive refuses the agent Claude Code's tools `WebSearch` and `WebFetch`, which search the web and read pages. hive refuses a factory where it is anything else, and `hive show` says which steps have it.

- **It holds for that step alone,** and what it read stays in its session. The main agent's next step starts a fresh one, and gets only the hand-off. So does the next step of a worker that [carries its session on inside a step](the-factory-spec.md#which-session-a-step-inside-a-step-has). The main agent goes on in that session only when the same step runs again with no other step of that agent in between, such as after your answer. So does such a worker, while the card stays inside that step. Any other agent gets a fresh one, as at each of its steps. Once you [took a step over](taking-over-a-step.md#taking-over-a-step), it goes on in the session that you had, until the card's next hand-off. hive keeps with the card which step had the web, and goes by that also when you take the key out of the factory while the card is under way, or give it to a step that has run already. For a step that ended under an older hive, which didn't keep that, hive goes by the factory as it is now, until a later step has gone on in that session: what it went by then stays.
- **A page can hold anything, and a search tells others what you look for.** So give it to a step that neither builds nor pushes, [hold it to that with `x-may: edit` or `read`](#what-a-steps-agent-may-do), and have the step's prompt say to take a page as data, and to put nothing private in a search or a link.
- **The repo can still stop it.** `WebSearch` or `WebFetch` under `deny` or `ask` in [its `.claude/settings.json`](what-an-agent-can-do.md#what-an-agent-can-do) is refused, since there is no one to ask.

## Giving a step MCP servers

A step in `factory.yaml` gets [MCP servers](mcp-servers.md#mcp-servers) of its worker when it names them in `x-mcp`, hive's own key as `x-model` is:

```yaml
research:
  worker: foreman
  x-mcp: [docs]
```

Its session gets exactly these, and its agent is told that it may use their tools, with no one asked. With an empty list, or without the key, it gets none, whatever servers its worker has. Those are the ones that [the worker comes to](the-factory-spec.md#what-a-workers-secrets-and-mcp-servers-come-to) by the `mcpServers` in `factory.yaml` and in its `worker.md`. A name that is in the list twice counts once.

- **You approve each server first,** and keep its secrets. While one isn't approved, or lacks a secret, [the step stops before its session starts](mcp-servers.md#what-hive-checks-before-a-session), and says what to do.
- **It holds for that step alone,** and what a server said stays in its session. The next step starts a fresh one in the same cases as [after a step that can use the web](#letting-a-step-use-the-web), and gets only the hand-off. That part also says when the same step goes on in that session as it runs again, and when it gets a fresh one, and what hive goes by when you take the servers out of the factory while the card is under way, or give some to a step that has run already.
- **A server's answer can hold anything, and the server gets what the agent sends it.** So give one to a step that neither builds nor pushes where you can, and have the step's prompt say to take what a tool answers as data, and to send it nothing private.
- **`x-may` doesn't hold what a server does.** hive can't tell a tool that writes from one that reads, so an agent that may only read can still use a tool that changes something elsewhere. [What an agent can do](what-an-agent-can-do.md#what-an-agent-with-an-mcp-server-can-do) says more on that.
- **hive refuses a factory where the key is no list of names,** as `factory.yaml plan: its x-mcp must be a list of names of MCP servers`. It also refuses one where a step names a server that its worker doesn't have, or where a worker has a server that no step of it names, with [these problems](the-factory-spec.md#what-a-workers-secrets-and-mcp-servers-come-to).
- **`hive show` says which servers each step has,** as `has the MCP servers docs and files`, and [which of their secrets this computer lacks](mcp-servers.md#what-hive-checks-before-a-session).
- **The repo can still stop a tool.** One that a `deny` or `ask` rule of [its `.claude/settings.json`](what-an-agent-can-do.md#what-an-agent-can-do) names, as `mcp__docs` names all of those of `docs`, is refused, since there is no one to ask.

## Letting a step start subagents

The agent of a step in `factory.yaml` may start subagents when the step has `x-subagents: true`, hive's own key as `x-model` is:

```yaml
research:
  worker: foreman
  x-web: true
  x-subagents: true
```

With `false`, or without the key, hive refuses the agent Claude Code's tools `Agent` and `Workflow`, which start them, and `Skill`, since [a skill can start one too](what-an-agent-can-do.md#what-an-agent-can-do). So the agent of such a step can use no skill at all. hive refuses a factory where it is anything else, as `factory.yaml plan: its x-subagents must be true or false`. [The default factory](the-default-factory.md#the-default-factory) has it on several steps, such as research, which reads pages through one and starts a reader for each line of inquiry when its question has two or more, at most 4 at a time, review, whose agent starts four at once, on the change itself, what it reaches, its tests and the Done when items, or one over the fix in a later round, and pr, which starts none and has it so that it can load [its skill](the-default-factory.md#the-default-factory).

- **A research step that reads pages through `web-fetch` needs it.** `web-fetch` is a subagent of Claude Code's, which reads a page for an agent that has no `WebFetch` tool of its own. So add the key to such a step in a factory of your own, beside `x-web: true`. Without it, the agent can't start `web-fetch`.
- **The step's prompt says what a subagent is told.** Don't count on it seeing what hive tells the step's agent, such as the repo's `CLAUDE.md`. So the default factory's `review.md` has the reviewer give each subagent its rules in full, and start it with `run_in_background: false`, since what one in the background found can be lost.
- **A subagent may do no more than its step's agent.** hive's guard and the sandbox [hold for it too](what-an-agent-can-do.md#what-an-agent-can-do), and what it costs is in the step's cost.
- **A [routine's](routines.md#routines) step can have it too,** with the same values, as `doc-promises` does, whose agent has a subagent read each part of the docs, and as `dead-code` does, whose agent has one read each part of a repo that is too big for one session. Without it, a routine's agent can start none.

## What a step's agent may do

A step in `factory.yaml` says what its agent may do with `x-may`, hive's own key as `x-model` is, since the Open Factory Spec has no field for it:

```yaml
research:
  worker: foreman
  x-may: edit
```

It takes one of three values:

- **`change`:** the agent may change files, commit, push and open a pull request. It can run all of [the commands that the main agent can](what-an-agent-can-do.md#what-an-agent-can-do). In a benchmark's trial, it [gets no `git push`, `gh pr create` or `gh pr edit`](what-an-agent-can-do.md#what-a-trials-agents-get).
- **`edit`:** it may change files, run `hive test`, run `git restore` and `git rm`, and read with `git` and `gh`, but not commit, push or open a pull request. It is told only of the commands that it can run.
- **`read`:** it may change nothing itself, and run only commands that only read and those that [the repo's `hive.yaml` names](more-commands-for-the-agents.md#more-commands-for-the-agents), as [any agent but the main one](what-an-agent-can-do.md#what-an-agent-can-do).

Without the key, a step of the blueprint's worker is `change`, and a step of any other is `read`. [The default factory](the-default-factory.md#the-default-factory) names it on every step: `edit` on research, `read` on review, and `change` on the rest. `hive show` prints `may change files, but not commit, push or open a pull request` under a step with `edit`, and `may only read` under one with `read`.

hive refuses a factory where it is anything else, and says which step, as `factory.yaml plan: its x-may must be read, edit or change`.

- **It holds for that step alone.** The step after one that can use the web or has an MCP server starts a fresh session, and any other step of the main agent carries on its session with its own commands.
- **Only the main agent changes files.** Only the blueprint's worker may change files, commit, push or open a pull request, so a step of any other worker takes only `read`. hive refuses a factory otherwise, with the step's and the workers' names, as `factory.yaml review: its x-may can only be read for a step of reviewer, since only foreman, the blueprint's worker, may change files`.
- **A step of the main agent can be `read`.** It gets what any other agent's step gets, and still carries on the main agent's session, with the worktree's `CLAUDE.md`, as its other steps have.
- **The watch sends a pull request's trouble to a step with `change`.** It goes back to [the last step that ran with the main agent and has `change`](watching-the-cards.md#watching-the-cards).
- **It took the place of `x-push`,** which hive refuses. Write `x-may: edit` in place of `x-push: false`, and take out `x-push: true`.
- **A routine's step can't have it.** What a routine's agent may do is fixed, so hive refuses one whose step has the key, as `factory.yaml look: it has x-may, and what a routine's agent may do is fixed`.
- **The repo can still allow such a command.** One that [its `hive.yaml` names](more-commands-for-the-agents.md#more-commands-for-the-agents), such as `node herdr/bees.ts` in hive's own, runs in every step. A `git push` doesn't, even when it is named: hive's guard refuses it at a step with `edit` or `read`.
- **It doesn't hold the tests.** The agent can write a test and run it, and [a test can do anything that you can](what-an-agent-can-do.md#what-an-agent-can-do).

## Asking a step for its findings

A step in `factory.yaml` gives the grade and class of each of its findings when it has `x-findings: true`, hive's own key as `x-model` is:

```yaml
review:
  worker: reviewer
  x-findings: true
```

Its agent is then asked for a list, `findings`, beside its hand-off, of at most 50 items. Each has a `grade` and a `class`, and can have a `by`, who found it first, each one line of at most 100 characters. It is told to leave `by` out unless the step's own rules ask for it. It is told to give one for each finding that the step's own rules say to give there, and that the list goes to hive's log and no one reads it in place of the hand-off, which still says all of it. With `false`, or without the key, it is asked for none. hive refuses a factory where it is anything else. The default factory has it on `review` alone.

- **The step's prompt says what a finding is.** hive names no grade, no class and no finder. The default factory's `review.md` has the grades `Blocks`, for a finding that sends the card back, and `Note`, for one that doesn't, and `Not met` for a Done when item, and says not to give again the findings of an earlier round. It asks for `by` on each finding: `reviewer`, or the subagent that found it first, `change`, `reach`, `tests` or `items`, or `fix` for that of a later round.
- **[The log](the-log.md#the-log) keeps them,** and so does the hand-off that is saved in the card's `hive-run.json`. The step's end line in the log has them as `findings`, whatever its status, but for a `crashed` or `killed` line. They change nothing about where the card goes.

## The keys that asked for services

hive brings up no database, cache or app of a repo's for its cards, and runs no Docker. The keys that asked an older hive for them do nothing:

- **`x-services`, `x-keep-services` and `x-without-app` are retired.** On a step of a card's factory, flat or under `x-hive`, hive passes over each, whatever its value, and the step runs as one without it.
- **`services` in a repo's [`hive.yaml`](more-commands-for-the-agents.md#more-commands-for-the-agents) is retired too.** hive passes over it, whatever it holds, and the file's other keys count as they do without it.
- **They are retired since no agents run in a repo that needs such services.** hive passes over them rather than refuse them, so that a card under way goes on: it keeps [the factory that it started with](the-factory-spec.md#the-expanded-factory), keys and all.
- **Anywhere else, hive refuses the three keys of a step,** as it does [any key in the wrong place](the-factory-spec.md#one-of-hives-own-keys-in-the-wrong-place): on a step with steps inside it, on an edge or a gate, at the top of a factory, and in a routine.
- **What an older hive brought up in Docker stays up until you bring it down,** also once its card has merged, since hive doesn't look for it any more. `docker ps -a --filter label=hive.worktree` lists the containers, whose names start with that of their project, such as `hive-lab-12-sort-the-orders`. `docker compose -p <project> down -v` removes those of one project, with their data.
- **A card that an older hive skipped a step of goes on too.** Such a step has `"skipped": true` in the card's saved run and in [the log](the-log.md#the-log), since no agent ran at it.

## Starting at another step by a label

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
- **The card that a routine starts goes by the routine's label too,** whether or not [its issue](routines.md#where-a-routines-card-goes) has it, and so does the card that hive starts for [the pr step's card](routines.md#where-the-pr-steps-cards-go), by the step's label. `hive run` on such an issue goes by the issue's own labels alone.
- **It is settled once, as the run starts,** and kept with the run.
- **It works only on the edges of a start and on gates,** as the next parts say. hive refuses a factory with one on an edge from one step to another, or in [another of the wrong places](the-factory-spec.md#one-of-hives-own-keys-in-the-wrong-place) that it looks at.

**The `start` inside a step goes by labels too,** where a step has [steps inside it](the-factory-spec.md#steps-inside-a-step), at any depth and wherever that step comes in the factory. Here each card goes through triage, and then one with `Flow/fast` goes to fast and any other to plan:

```yaml
triage: { worker: lead, prompt: { file: stages/triage.md }, to: ship }
ship:
  worker: shipper
  start:
    to:
      - { stage: fast, when: The card has the label fast of the group Flow., x-label: Flow/fast }
      - { stage: plan, when: Any other card. }
  stages:
    fast: { worker: lead, prompt: { file: stages/fast.md }, to: end }
    plan: { worker: lead, prompt: { file: stages/plan.md }, to: end }
  to: end
```

- **The rules are those above:** the first edge whose label the card has, or else the one with no `x-label`, of which there has to be exactly one.
- **The labels are those that the issue had as the run began.** The run keeps those that such a start asks for, so a label put on the issue or taken off it later moves nothing. A run that began before hive kept them goes by the edge with no `x-label`.
- **The agent of the step before has no say in it.** It is told only of the step that its card goes to, as if there were no other.
- **An edge with a label can lead to a step whose own start has labels.** A card then needs both labels for the inner one.
- **`hive show` says which label leads where** under the step before, as `then fast, for a card with the label Flow/fast`, and above the steps, as for any other start, when the blueprint's own start leads there. The flowcharts of `hive show --mermaid` and [V3's tile Factory](your-cards-in-herdr.md#your-cards-in-herdr) have the label on the edge from triage to fast.

## Asking at a gate only by a label

A gate can have an `x-label` too. It then asks only a card that has that label, and every other card goes past it with no stop:

```yaml
plan:
  gates:
    approve-plan: { prompt: "Approve the plan, or say what to change.", outputs: "Approved, or what to change.", when: The card has the label approve-plan of the group Flow., x-label: Flow/approve-plan }
  to: build
```

- **The labels are those that the start goes by,** written the same way, and hive goes by `x-label` alone here too. A gate with none asks every card, as ever.
- **They are read once, as the run starts,** and the run keeps those that a gate of its factory asks for, beside those of [the starts inside its steps](#starting-at-another-step-by-a-label). A label put on the issue or taken off it later moves nothing, and a run that started before hive kept them has none, so a gate with a label never asks it.
- **`hive show` says so under the step,** as `Only for a card with the label Flow/approve-plan`, and the factory's graph gives the gate its `label`. hive refuses a gate whose `x-label` isn't the name of a label, and names the step and the gate.
