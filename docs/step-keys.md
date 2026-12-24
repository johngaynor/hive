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

The main agent carries on its session when the model changes between two of its steps, and remembers what it did there. Only [a step that can use the web](#letting-a-step-use-the-web) has the next one start afresh.
Each model has a cache of its own, though, so such a change costs one read of the session so far with no cache.
When one of its steps has a model and the next has none, hive asks Claude Code for its `default` model, since the session would otherwise stay on the one before.

## Every key that hive reads

These are all the `x-` keys that hive reads in the `factory.yaml` of a factory or a routine. Each links to what describes it in full. The spec here is the Open Factory Spec 0.2.0, and the last column says what another runtime of it would do, since [it passes over all of these keys](the-factory-spec.md#what-another-runtime-does-with-hives-keys). Where that column names a step, such as review, it is one of [the default factory](the-default-factory.md#the-default-factory).

Each key but the two retired ones can also be written [under `x-hive`](#the-same-keys-under-x-hive), without its `x-`, which is the form that the spec recommends. The flat keys below still work.

| Key | Where it is set | Values | Without it | The spec's nearest key | Another runtime |
| -- | -- | -- | -- | -- | -- |
| [`x-hive`](#the-same-keys-under-x-hive) | A step, an edge of a start, a gate, or the top of a routine | A mapping of the keys below that hive reads in that place, each without its `x-` | Only the flat keys count | The form is the spec's own, for the settings of any runtime | What it loses is what each key in it says below |
| [`x-may`](#what-a-steps-agent-may-do) | A step | `read`, `edit` or `change`. Only `read` for a step of any worker but the blueprint's | `change` for the blueprint's worker, `read` for any other | None. `hooks`, on a worker, `workerDefaults` or the factory, is nearest, and hive refuses it | **Harm:** the reviewer could edit, commit and push, and so could research, which reads the web |
| [`x-web`](#letting-a-step-use-the-web) | A step | `true` or `false` | `false` | `networkPolicy`, in part: it names hosts and not tools, on a worker or the factory and not on a step. hive refuses it | **Harm:** with no policy, the network is open at every step, and the session that read pages goes on to write and push |
| [`x-label`](#starting-at-another-step-by-a-label) on an edge | An edge of the start, the blueprint's or one inside a step | The name of a label | The edge is for any other card. Exactly one has to be without it | `when` on the edge, in part: prose that an agent judges. An edge has both, and hive goes by the label | **Harm:** an agent picks the first step, and a card wrongly sent to fast gets no review and no qa |
| [`x-label`](#asking-at-a-gate-only-by-a-label) on a gate | A gate of a step | The name of a label | The gate asks every card | `when` on the gate, in part: prose that an agent judges | Mild: the gate may ask every card, or none |
| [`x-model`](#setting-a-steps-model) | A step | The name of a model, but none that starts with `router:` | The worker's model, then that of `workerDefaults`, then Claude Code's choice | `model` or `harness.model`, on a worker or `workerDefaults` and never on a step. hive reads those too | Cost only: every step of a worker runs on one model |
| [`x-subagents`](#letting-a-step-start-subagents) | A step | `true` or `false` | `false` | None. `spawnableBy` is on a worker, and isn't allowed beside a blueprint | Cost only: nothing keeps a step from starting subagents |
| [`x-findings`](#asking-a-step-for-its-findings) | A step | `true` or `false` | `false` | A scorer, in part: it grades finished work, in a file of its own | The findings are in no log. They move no card in hive either |
| [`x-services`](#bringing-up-a-steps-services) | A step | `none`, `data`, `all`, or a list of the services' names | `none` | None. A runner's `setupCommands` is nearest, and hive refuses a runner | Quality: no stack comes up, so qa has nothing to try and review runs no tests |
| [`x-keep-services`](#bringing-up-a-steps-services) | A step | `true` or `false` | `false` | None | A convenience is lost: no stack stays up while the pull request waits |
| [`x-without-app`](#skipping-a-step-in-a-repo-with-no-app) | A step with no gate | The name of a stage that the step's `to` names | The step's agent always runs | None | Cost only: an agent starts to find that there is no app to try |
| [`x-tests`](tests.md#taking-turns-with-the-tests) | A step | Only `first` | The step's runs of the tests take their turn | None. It is about hive's own queue | Nothing: there is no such queue |
| [`x-card`](routines.md#what-a-routine-does-and-keeps) | A step | The name of a label | The agent gives no card | None | No card is filed for a flaky test |
| [`x-pulls`](routines.md#what-a-routine-does-and-keeps) | The top of a routine | A whole number from 1 to 1000 | The agent is given no pull requests | None | The agent isn't given the merged pull requests |
| [`x-uses`](routines.md#what-a-routine-does-and-keeps) | The top of a routine | A whole number of days from 1 to 365 | The agent is given no runs of the tests | None | The agent isn't given the runs of the tests |
| [`x-push`](#what-a-steps-agent-may-do), retired | A step, once | None: hive refuses it, and says to write `x-may` | Nothing changes | None | Nothing |
| [`x-test-runs`](routines.md#what-a-routine-does-and-keeps), retired | The top of a routine, once | None: hive refuses it, since the step's prompt says how many runs to make | Nothing changes | None | Nothing |

A [routine's](routines.md#routines) step takes `x-model`, `x-subagents` and `x-card` as a factory's does. hive refuses `x-may`, `x-web: true` and any gate there. It also refuses `x-findings`, `x-services`, `x-keep-services`, `x-without-app` and `x-tests` there, and an `x-label` on an edge of a routine's start, whatever the value, since [they do nothing in a routine](routines.md#routines).

### The same keys under x-hive

The spec says that a runtime's own settings should go under one key with the runtime's name, as in `x-warp: { ... }`. So hive reads each of its keys from the mapping `x-hive` too, by its name without `x-`:

| Where | Keys of `x-hive` | The flat keys they stand for |
| -- | -- | -- |
| A step, also one inside a step | `may`, `web`, `model`, `subagents`, `findings`, `services`, `keep-services`, `without-app`, `tests`, `card` | `x-may`, `x-web`, `x-model`, `x-subagents`, `x-findings`, `x-services`, `x-keep-services`, `x-without-app`, `x-tests`, `x-card` |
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
- **The same key both ways in one place is refused,** as is a key under `x-hive` that hive doesn't know there, and an `x-hive` that is no mapping. [The factory spec](the-factory-spec.md#what-is-wrong-with-an-x-hive) has the problems.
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

- **It holds for that step alone,** and what it read stays in its session. The main agent's next step starts a fresh one, and gets only the hand-off. So does the next step of a worker that [carries its session on inside a step](the-factory-spec.md#which-session-a-step-inside-a-step-has). When the same step runs again, such as after your answer, it goes on in its own session.
- **A page can hold anything, and a search tells others what you look for.** So give it to a step that neither builds nor pushes, [hold it to that with `x-may: edit` or `read`](#what-a-steps-agent-may-do), and have the step's prompt say to take a page as data, and to put nothing private in a search or a link.
- **The repo can still stop it.** `WebSearch` or `WebFetch` under `deny` or `ask` in [its `.claude/settings.json`](what-an-agent-can-do.md#what-an-agent-can-do) is refused, since there is no one to ask.

## Letting a step start subagents

The agent of a step in `factory.yaml` may start subagents when the step has `x-subagents: true`, hive's own key as `x-model` is:

```yaml
research:
  worker: foreman
  x-web: true
  x-subagents: true
```

With `false`, or without the key, hive refuses the agent Claude Code's tools `Agent` and `Workflow`, which start them, and `Skill`, since [a skill can start one too](what-an-agent-can-do.md#what-an-agent-can-do). So the agent of such a step can use no skill at all. hive refuses a factory where it is anything else, as `factory.yaml plan: its x-subagents must be true or false`. [The default factory](the-default-factory.md#the-default-factory) has it on research, which reads pages through one and starts a reader for each line of inquiry when its question has two or more, at most 4 at a time, and on review, whose agent starts three readers of the change after its own pass, for defects, security and tests.

- **A research step that reads pages through `web-fetch` needs it.** `web-fetch` is a subagent of Claude Code's, which reads a page for an agent that has no `WebFetch` tool of its own. So add the key to such a step in a factory of your own, beside `x-web: true`. Without it, the agent can't start `web-fetch`.
- **The step's prompt says what a subagent is told.** Don't count on it seeing what hive tells the step's agent, such as the repo's `CLAUDE.md`. So the default factory's `review.md` has the reviewer give each reader its rules in full, and start it with `run_in_background: false`, since what one in the background found can be lost.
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
- **`read`:** it may change nothing, and run only commands that only read, as [any agent but the main one](what-an-agent-can-do.md#what-an-agent-can-do).

Without the key, a step of the blueprint's worker is `change`, and a step of any other is `read`. [The default factory](the-default-factory.md#the-default-factory) names it on every step: `edit` on research, `read` on review, and `change` on the rest. `hive show` prints `may change files, but not commit, push or open a pull request` under a step with `edit`, and `may only read` under one with `read`.

hive refuses a factory where it is anything else, and says which step, as `factory.yaml plan: its x-may must be read, edit or change`.

- **It holds for that step alone.** The step after one that can use the web starts a fresh session, and any other step of the main agent carries on its session with its own commands.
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

- **The step's prompt says what a finding is.** hive names no grade, no class and no finder. The default factory's `review.md` has the grades `Critical`, `Important` and `Minor` for a finding, and `Not met` for a Done when item, with its classes, and says not to give again the findings of an earlier round. It asks for `by` on each: `reviewer`, or the reader that found it first, `defects`, `security` or `tests`.
- **[The log](the-log.md#the-log) keeps them,** and so does the hand-off that is saved in the card's `hive-run.json`. The step's end line in the log has them as `findings`, whatever its status, but for a `crashed` or `killed` line. They change nothing about where the card goes.

## Bringing up a step's services

A step in `factory.yaml` can name the repo's [local services](local-services.md#local-services) that it needs, as `x-services`, hive's own key as `x-model` is:

```yaml
build:
  worker: foreman
  x-services: data
```

It is `none`, the default, `data`, every service whose recipe is `postgres` or `redis`, `all`, or a list of the services' names, such as `[db, web]`. hive refuses a factory where it is anything else, and `hive show` says what each step that has some brings up. [The default factory](the-default-factory.md#the-default-factory) has `none` at research and plan, `data` at build, and `all` at review, qa and pr, so that the stack stays up across those three, and after pr while the pull request waits, as the points below say.

- **They come up before the step's agent starts.** hive runs `docker compose -p hive-<card> -f - up --wait` with the names, in the card's worktree, with [the Compose file](local-services.md#local-services) on its stdin. `<card>` is the worktree's folder name, so each card has a Compose project of its own, and each container has the label `hive.worktree` with the worktree's path. The project of [a benchmark's trial](benchmarks.md#running-a-suite) is `hive-bench-<id>-<task>-<side>-<n>`, in small letters, since trials of two benchmarks can have folders of the same name. A service that one of them `depends_on` comes up too.
- **The agent is told where they are.** hive asks Docker for the port that it picked for each on `127.0.0.1`, from what `docker compose -p hive-<card> ps --format json` says of each binding, since a service published on the tailnet address too has a port there of its own. It writes `DB_HOST=127.0.0.1` and `DB_PORT=55001`, and so on, to `.hive-services.env` at the root of the worktree. It is `127.0.0.1`, not `localhost`, since nothing listens on `::1`. Git leaves that file alone, by the `info/exclude` that all of the repo's worktrees share. The agent's prompt names each service, its recipe and its address, and the file. Its commands [can connect to them at `127.0.0.1`](what-an-agent-can-do.md#what-an-agent-can-do), and its `hive test` [runs on this Mac](tests.md#taking-turns-with-the-tests) with the file's variables.
- **You can open the app from your phone or laptop.** When the services are published on [the tailnet address](local-services.md#local-services) too, hive also reads the port that Docker picked there for each `command` service, such as the repo's app, and has its URL, `http://<the address>:<that port>`, with an IPv6 address in brackets. The agent's prompt names each, says that its own commands can't reach them there, and tells it to put them in any pull request that it opens or edits, since hive itself never edits one. The hand-off of a step whose worker has `workerRole: review`, which in [the default factory](the-default-factory.md#the-default-factory) is the review step, ends with a line such as `Running on the tailnet: web at http://100.64.0.1:56009`. No other step's hand-off has it, nor one with no `command` service up or no tailnet address in use. hive notes the URLs in `hive-services-app.txt` in the worktree's git folder, for [Herdr's Open app](your-cards-in-herdr.md#your-cards-in-herdr), and removes the note whenever it brings the services down.
- **A step that can't have them fails before its agent starts.** A list that names a service that `hive.yaml` doesn't fails with which, and a stack that doesn't come up healthy with what Docker said, once hive has brought down what came up.
- **They stay up while the steps need the same.** The next step that needs the same services leaves them as they are. One that needs others has them brought down first, and one that needs none has them brought down.
- **They go down when the run stops.** hive runs `docker compose -p hive-<card> down -v`, which takes their data with them, and removes `.hive-services.env` and the note of the app, when the run asks you something, waits at a gate, fails, crashes, ends, is broken down, or is stopped with `hive stop` or Ctrl-C. A hive that was killed leaves them up until the card's next step runs, or until [the watch](watching-the-cards.md#watching-the-cards) brings them down. A run that ends after a step that keeps them is the one exception, as the next point says.
- **A step can keep them up while the pull request waits.** A step whose stage has `x-keep-services: true` leaves the card's stack up, with `.hive-services.env` in place, when the run ends after it, so that you can try the card's app and data while its pull request waits for you:

  ```yaml
  pr:
    worker: foreman
    x-services: all
    x-keep-services: true
  ```

  It is `true` or `false`, the default, and hive refuses a factory where it is anything else. `hive show` says `keeps its services up while its pull request is open` under each step that has it. [The default factory](the-default-factory.md#the-default-factory) has it at pr. The note of the app stays too, so that Herdr's Open app stays while the stack is up. A run that stops in any other way after such a step, as when it asks you something, still brings them down. The watch leaves a kept stack up while the card's pull request is open, or while it hasn't yet seen how the pull request stands, or GitHub can't be asked, or [the card's factory can't be expanded](the-factory-spec.md#what-a-factory-can-extend), and brings it down, with its volumes, once it sees the pull request closed or the card with none. A merge removes the worktree, and the stack with it. A kept stack takes a [service slot](#how-many-cards-have-their-services-up-at-once), but gives it up to a card that needs one.
- **The watch brings down what no card needs.** On each pass, in a repo whose `hive.yaml` names services, it asks Docker for the containers with the label `hive.worktree` in the repo's worktrees, as `docker ps -a` does, and runs `docker compose -p <name> down -v` for each Compose project whose worktree is gone, has no run, or has a run that no hive holds, as once it has ended or merged, or after a `kill -9`. A stack of a card that a hive runs is left alone, and so is a kept stack while its pull request is open. So is the stack of a card whose last step handed it on to its end while its factory can't be expanded, since hive can't tell then whether it is a kept one, and the Services tile of hive-v3 lists why once. The stack of a card that was sent back from its end, by the watch or by you, that was broken down, or that [waits for the issues of its failed cases](routines.md#where-the-pr-steps-cards-go), comes down then too. The Services tile of hive-v3 lists each that it brought down, by its card, with why, such as `Brought down its services, hive-lab-12-sort-the-orders, since its pull request is closed`. When Docker isn't installed or isn't running, the watch goes on with its cards, and notes once that it couldn't look.
- **No step runs Docker unless it needs a service.** A repo whose `hive.yaml` names none, and a step with `none`, run as they always have.

### How many cards have their services up at once

Each card's stack takes memory, so hive caps how many cards on one Mac have one up at once, whichever repos they are of, so that the watch can start every ready card without pushing the Mac into swap. Cards that bring up no service aren't capped.

- **A Mac has a number of service slots.** It is the whole number in `~/.hive/service-slots`, such as `1`, when that file is there. Otherwise it is one for each 4 GB of memory above 8 GB, by `sysctl hw.memsize`, and never fewer than 1: 1 on 8 GB, 2 on 16 GB, 6 on 32 GB and 14 on 64 GB. That default is an estimate. Measure what your cards really use, and put the number that suits your Mac in the file. hive reads it each time a card waits, so a change counts at once. A file that holds anything but a whole number above 0, such as `0`, `2.5` or nothing, is named as wrong in what the step prints, with what it holds, and the default counts.
- **A slot is taken by each card whose stack is up.** hive counts them by Docker's word, from the `hive.worktree` label of the containers that run, and not by what a hive noted. So a card whose hive crashed takes a slot only while its containers still run. A card whose stack is up already, as at review after build, takes no second one, and doesn't wait. It keeps its slot while hive takes its stack down to bring up other services, so that no card that waits takes the slot meanwhile.
- **A step that needs services, on a card whose stack isn't up, waits before its stack comes up** while every slot is taken, and while macOS says that memory pressure, `kern.memorystatus_vm_pressure_level`, is at warning or critical. Cards wait in line in the order that they began to wait, and the first one starts as soon as a slot is free and pressure is normal. It has its place in the line until its stack is up, so that the next one can't take its slot meanwhile. A card whose hive has ended keeps no place. When Docker can't say what is up, no card waits, and bringing the stack up fails with what Docker said.
- **A kept stack never makes a card wait.** When the card first in line finds every slot taken and memory pressure normal, and a slot is held by a kept stack, one whose card no hive runs and whose run ended after a step with [`x-keep-services: true`](#bringing-up-a-steps-services), hive brings down the kept stack whose run ended longest ago, as `docker compose -p <name> down -v` does, with its volumes and `.hive-services.env`, and the card goes on at once. The Services tile of hive-v3 lists it by the card whose stack came down, such as `LAB-12: Brought down its services, hive-lab-12-sort-the-orders, so that LAB-14 could have its slot`. A stack of a card that a hive runs is never brought down this way. A kept stack whose card's factory has come to extend an import that isn't fetched yet stays up until something else has fetched that, such as a pass of the watch, and the card waits meanwhile. With no kept stack holding a slot, the card waits in line as above, and it waits for memory pressure as before, whatever stacks are kept.
- **The watch and the Herdr panel show where a card that waits stands,** as they show `waiting to run the tests, 2nd in line`. `waiting for services, next in line` and `waiting for services, 2nd in line` mean that every slot is taken, or that cards ahead in line wait too. `waiting for services, memory pressure is high` means that the card is first in line and a slot is free, but macOS says that memory is short. In Herdr the card reads `build, waiting for services, next in line`, and the watch says `build is waiting for services, next in line, since 14:02`.

## Skipping a step in a repo with no app

A step that tries the card's change in the running app has nothing to do in a repo that has no app. It can say where a card goes then, as `without-app` under `x-hive`, or flat as `x-without-app`, and hive runs no agent for it:

```yaml
qa:
  worker: foreman
  x-hive:
    services: all
    without-app: pr
  to:
    - { stage: pr, when: Every item was seen to work. }
    - { stage: build, when: An item didn't work. }
```

As the step is about to start, hive takes [the services that it would bring up](#bringing-up-a-steps-services): those of its `x-services`, with the ones they depend on. When none of them has the recipe `command`, hive skips the step. So it does in a repo whose `hive.yaml` names no services, in one that names only `postgres` or `redis`, and at a step whose `x-services` leaves the app out, as `data` does. When one of them has that recipe, the agent runs as at any other step. None of hive's own factories has the key.

- **A skipped step starts no session and brings up no service.** It takes no [service slot](#how-many-cards-have-their-services-up-at-once) either. Services that are up from the step before stay up when the skipped step wants the same ones, and are brought down when it wants others or none.
- **It hands off as done,** with the text `hive skipped qa: none of the services that it would bring up runs a command, so there is no app to try.`, and the card goes on to the stage that the key names, whatever its labels. When that stage has steps inside it, its own `start` says at which of them the card comes in, [by a label](#starting-at-another-step-by-a-label) too.
- **It doesn't count as a step that ran.** The main agent's next step carries on the session of its last step that had one. [The watch](watching-the-cards.md#watching-the-cards) sends a pull request's trouble back to the last step that could push and wasn't skipped, and a skipped review is no review. But hive still counts it where it stops a card that keeps going round.
- **[The log](the-log.md#the-log) has it,** with `"skipped": true` on its `done` line, and `hive log` counts it as a run that cost nothing.
- **A misspelt service still fails the step.** A list in `x-services` that names a service that `hive.yaml` doesn't is told as at any other step, and doesn't skip it.
- **The value is the name of a stage in the step's own `to`.** `end` is no stage, so it can't be that, and a step with a gate can't have the key, since a skipped step can't ask you. [What hive says of each](the-factory-spec.md#what-hive-refuses-of-020) is with the factory's other problems.

`hive show` says `runs no agent in a repo with no app for it: then pr` under each step that has the key.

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
