# Benchmarks

A benchmark suite says how to measure a factory: by running past cards through it again, and judging what comes out. **hive reads the suites of a factory that cards go through and checks them, and runs none yet.** So a suite that is wrong is refused as soon as hive reads the factory, and one that is right does nothing so far.

Two words are the Open Factory Spec's. A **task** is one past card as a file. A **trial** is one run of one task through one factory. The trial that [the log](the-log.md#judging-the-reviews-readers) tells of is another thing: that of the readers of the review step.

## A suite and its tasks

A suite is a folder in the factory's `benchmarks/` with a `suite.yaml`. Its tasks are the files in its `tasks/`. This one is `benchmarks/speed/suite.yaml`, for a factory with a step `pr`:

```yaml
name: Speed
scopeMode: task
tasks: [export-orders]
correctnessScorer: { model: opus }
configurations:
  - name: as-is
  - name: cheap
    workers:
      - { worker: foreman, model: haiku }
x-hive:
  stop-before: [pr]
```

And this is its one task, `benchmarks/speed/tasks/export-orders.yaml`:

```yaml
title: Export orders as CSV
prompt: Managers keep asking for the raw order list. Let them download it.
successCriteria: A manager can download every order as a CSV, and nobody else can.
tags: [small]
startingRepoRefs:
  - github.com:acme/shop@131a6e04ef01c287967a0470a55a9cf48b05b907
x-hive:
  card: LAB-123
  run: "2026-12-01T09:30:00Z"
  merged: 0a1b0a1b0a1b0a1b0a1b0a1b0a1b0a1b0a1b0a1b
  labels: [Flow/fast]
```

hive reads these of a suite:

| Key | What it says |
| -- | -- |
| `name` | What to call the suite. It needn't be the name of its folder |
| `worker`, `stage` or `scopeMode: task` | What it measures: one worker, one step, or a whole card. It has exactly one of the three. A `stage` can also be [a step inside another, or one with steps inside it](the-factory-spec.md#steps-inside-a-step) |
| `tasks` | Its tasks, in order, each by its file's name without `.yaml`. With none, the suite has no tasks |
| `correctnessScorer.model` | The model that judges whether a trial is right |
| `configurations` | The ways to run the tasks that are to be compared, each with a `name` and, in `workers`, the `model` or the `harness` that some of the factory's workers get in it. hive takes a worker there with only a `model` to be for Claude Code |

And these of a task: `title`, `prompt`, `successCriteria`, `tags`, and the repo and commit in `startingRepoRefs` that a trial starts from. An entry there has one of two forms: `github.com:<owner>/<repo>@<commit>`, or a mapping with `codeForge`, `owner`, `repo` and `ref`. In the second, the `codeForge` can be `github` or `github.com`.

Every other key that passes the schema, such as `description`, is left alone, but for those that [hive refuses](#what-hive-refuses), such as a `runner`.

## Making a task from a past card

`hive bench add <suite folder> <issue>` makes a task from a card that has merged. Run it in the repo that the card was of, on the computer that ran the card, since it reads [the log](the-log.md) there. The folder has to have a `suite.yaml` already, and the issue is a Linear one, by its name or its link. It can be closed or archived:

```sh
hive bench add ~/factories/shop/benchmarks/speed LAB-123
```

It writes `tasks/lab-123.yaml` in that folder, and puts `lab-123` at the end of `tasks` in the `suite.yaml`, whose comments and other keys stay as they were. The task has:

| Key | What it gets |
| -- | -- |
| `title` | The issue's title |
| `prompt` | The card's text as `hive run` makes it from the issue, without the line `Link:` |
| `successCriteria` | The list right under the line `**Done when:**` of the issue's text. With no such list, it is the whole `prompt`, and the command says so |
| `startingRepoRefs` | The repo on GitHub that `origin` leads to, at the newest commit on its default branch from before the card's newest run began |
| `x-hive` | [hive's own keys](#hives-own-keys): the issue's name, when that run began, the newest commit on the default branch with `(LAB-123)` in its subject, and the issue's labels |
| `tags` | The three kinds below |

Both commits are of the default branch's first-parent line, so not of a branch that was merged into it with its own commits.

| Tag | When |
| -- | -- |
| `feat`, `fix` or `chore` | The merged commit's subject starts with it. With any other start, such as `docs:`, there is no such tag, and the command says so |
| `small`, `medium` or `large` | The merged commit added and removed fewer than 150 lines together, fewer than 500, or more. A binary file counts as none |
| `sent-back` | In the card's newest run, the step `review` sent it back to an earlier step |
| `asked` | In that run, a step asked the human |
| `clean` | Neither of those two |

**Check two things by hand,** which the command names as it ends. The issue's text is as it is now, and may have changed since the run. And the commit that a trial starts from goes by the time of the run, so see that it is the one that the card started from.

It makes every check first, and a refusal changes no file and exits with 1. It refuses:

- an issue that hive can't read, one that has sub-issues, also when it was built as a card itself, and one with the label `Flow/research`
- a log that isn't there or can't be read, a card with no run in it, or with no commit on the default branch that has its name in the subject
- a run with no commit from before it, or one that began after the card had merged, since a trial would then start with the work done
- a repo with no `origin`, or with one that isn't on github.com
- a folder with no `suite.yaml`, or with one that can't be read or written, or that fails its schema, but for a `tasks:` with no value, which gets the task
- a task that is there already, as a file or in `tasks`
- a `suite.yaml` in which it can't tell where to add the task, such as one that is all in braces

## hive's own keys

These are under `x-hive`, which the spec leaves to each runtime. None of them has a flat form, as [the keys of a step](step-keys.md#the-same-keys-under-x-hive) have.

| In | Key | What it is |
| -- | -- | -- |
| A suite | `stop-before` | A list of steps, by their names, that a trial stops before |
| A task | `card` | The name of the issue that the task was made from, such as `LAB-123` |
| A task | `run` | When the card's run began: a date and a time in ISO 8601, with `Z` or an offset |
| A task | `merged` | The commit that the card was merged as, in its 40 characters. Put one that has only digits in quotes, or YAML reads it as a number |
| A task | `labels` | The labels that the card had, as a list of strings |

hive looks at no `x-hive` anywhere else in these files, such as on a configuration, nor at a flat `x-` key.

## What hive refuses

What fails the spec's schemas is a problem of the factory, with the file's path, as in `benchmarks/speed/suite.yaml: must NOT have additional properties: seconds`. hive tells nothing more of what is in such a file. The rest are the rules that the spec has only in words, what hive couldn't carry out, and what is wrong with its own keys. `<suite>` is the suite's folder, and `<slug>` is a task's file without its ending.

| When | Problem |
| -- | -- |
| A task in `tasks` has no file | `benchmarks/<suite>: its task <slug> has no file tasks/<slug>.yaml` |
| `tasks/` has a `.yaml` file that `tasks` doesn't name, or any `.yml` file, which is never a task. A file with another ending, such as `README.md`, is let be | `benchmarks/<suite>: tasks/<slug>.yaml isn't in its tasks`, or the same with `.yml` |
| Two suites have the same `name` | `benchmarks/<suite>: its name <name> is that of benchmarks/<other> too` |
| Two of its configurations have the same `name` | `benchmarks/<suite>: its configuration <name> is there twice` |
| A configuration's `worker` is no worker of the factory | `benchmarks/<suite>: its configuration <name> names the worker <worker>, which isn't there` |
| Its `stage` is no step | `benchmarks/<suite>: its stage <stage> is no step of the blueprint` |
| Its `worker` is no worker of the factory | `benchmarks/<suite>: its worker <worker> isn't there` |
| Its `correctnessScorer` has a `runner` | `benchmarks/<suite> correctnessScorer: it names a runner, and hive runs every agent on this computer` |
| The `model` there starts with `router:` | `benchmarks/<suite> correctnessScorer: its model is a router, which hive can't read yet` |
| A configuration has a `model` or `harness.model` that starts with `router:` | `benchmarks/<suite> configuration <name>: its model is a router, which hive can't read yet` |
| A configuration has a `harness` with an `auth` that isn't `null` | `benchmarks/<suite> configuration <name>: its harness has auth, which hive can't carry out yet` |
| A task has no `startingRepoRefs`, or more than one entry there | `benchmarks/<suite>/tasks/<slug>: it has 2 startingRepoRefs, and hive starts a trial from exactly one` |
| The repo of a task isn't on GitHub | `benchmarks/<suite>/tasks/<slug>: its repo is on gitlab.com, and hive starts a trial only from github.com` |
| An `x-hive` is no mapping | `benchmarks/<suite>: its x-hive must be a mapping` |
| It has a key that hive doesn't know there | `benchmarks/<suite>: x-hive has <key>, which hive doesn't know` |
| `stop-before` names no step | `benchmarks/<suite>: x-hive.stop-before names <step>, which is no step of the blueprint` |
| One of hive's keys has a value of the wrong form | `benchmarks/<suite>/tasks/<slug>: x-hive.merged isn't a 40-character commit`, or for the others `a list of step names`, `an issue's name, such as LAB-123`, `a time in ISO 8601, such as 2026-12-01T09:30:00Z` and `a list of strings` |

The two problems of `x-hive` itself have `benchmarks/<suite>/tasks/<slug>` before them for a task.

- **What hive couldn't carry out holds back the rest,** as [the same does elsewhere in a factory](the-factory-spec.md#what-hive-refuses-of-020). So a suite with a `runner` is told of that first, and of a task with no file once the runner is gone.
- **A folder in `benchmarks/` with no `suite.yaml` is no suite.** Files in its `tasks/` are only checked against the schema.
- **A routine's suites are only checked against the schemas.** hive has nothing else against them. But `hive show` and `hive expand` can't tell a routine from a factory, so they hold a routine's to these rules too.
- **A factory that imports or extends something keeps its own suites** when [it is expanded](the-factory-spec.md#the-expanded-factory). None come from an import, and what is in an import's own `benchmarks/` is let be.
- **A card under way goes on when its factory has one of the problems in the table,** since it may have started before hive checked them. hive then takes the factory to have no suites. A new card is refused such a factory. A file of a suite in the factory's own folder that can't be read or fails its schema stops both. But a card that started through [an expanded factory](the-factory-spec.md#the-expanded-factory) stays with that one, so what is in the factory's own folder by then doesn't matter to it.

## A trial's repo

A trial is to work in a throwaway repo of its own, and not in the real one. A push there reaches only a folder on disk, unless your own git settings send it elsewhere, and the commit that fixed the card isn't there to find. hive has the code that makes and removes such a repo, and no command calls it yet. `makeTrialRepo` in [`src/bench/trial-repo.ts`](../src/bench/trial-repo.ts) makes one from a checkout of the real repo and the commit that the card started from. It makes a folder with two others in it:

- **`origin.git`** is a bare repo with one branch, at that commit. The branch has the name of the default branch of the real repo's origin, and is the default branch here too.
- **`repo`** is a clone of `origin.git` with that branch checked out. Its only remote is `origin`, which leads to `origin.git`.

What is so of both:

- **They hold that commit and its ancestors, and nothing newer.** They have no tag and no other branch of the real repo, and they read no object from it, since git copies into them all that they hold.
- **hive gives them no remote that leads to GitHub or to the real repo.** So `gh` finds no GitHub repo by the remotes there.
- **hive makes them the same whatever your own git settings are,** in git's config, its attributes files or its `GIT_` variables, such as another name for a clone's remote, other line ends, a hook that refuses a push, or a filter. So a file that Git LFS keeps is only its pointer in `repo`.
- **A git command that runs in them later takes your settings again.** So a hook of yours can then refuse a push from `repo`. A `url.<base>.insteadOf` or `url.<base>.pushInsteadOf` of yours for a path that `origin.git` is under has `git remote -v` show another address for `origin`, and sends the push there.
- **Only you can open the folder that they are in.**

**The real repo stays as it was,** with its branches, worktrees, remotes and refs. hive asks its origin what the default branch is called, and fetches nothing.

**hive makes them under `~/hive-bench`,** by the folder that the code that calls `makeTrialRepo` is to give it. No code calls it yet, and it makes one in whatever folder it is given. They don't go under `~/.hive`, where hive keeps its own files, since [an agent's commands can't read that](what-an-agent-can-do.md#what-an-agent-can-do), and a trial's agents have to work in the trial's repo.

**hive makes none in these cases,** and says why. It removes what it had made of the folder by then, and says so when it can't. A folder that was there before stays as it was, and one above it that hive made stays too. When hive itself is stopped partway, such as by a kill, it removes nothing, and what it had made is yours to remove.

- The commit isn't given by its 40-character hash, in small letters or capitals, or the checkout doesn't have it. hive doesn't fetch it.
- git finds no checkout there, as in a folder that is in no repo, or in a bare repo.
- The repo is a partial clone, as by `git clone --filter=blob:none`, since git would fetch what that left out.
- The repo has no remote called `origin`, or that can't be reached or has no default branch.
- There is something at the folder's path already, or the folder can't be made.
- git can't make one of the two. That is so when the repo is a shallow clone, as by `git clone --depth=1`, since git refuses the push from it.

**`removeTrialRepo` removes the folder with all that is in it.** It refuses, and removes nothing, when the folder doesn't hold both `origin.git` and `repo`, or when one of the three is a link or a file. When it can't remove all of it, such as when a folder in it can't be written, it says why, and what is left is yours to remove.

## How a trial's card runs

A trial takes a task's card through a factory's steps, as any card goes through them, but in [the trial's repo](#a-trials-repo) and up to a step that is named, and hive tells no one outside of it. hive has the code for this, and no command starts a trial yet. `startTrial` in [`src/card/trial.ts`](../src/card/trial.ts) starts one, and the code that calls it has the steps run. It is given:

- the `repo` folder of the trial's repo, and the main folder of the real one
- the factory's folder
- the task's prompt and labels
- the steps to stop before, by their names

**The card's text is the prompt, without the lines that start with `Link:`.** hive goes by such a line to tell which issue a card came from, so a trial's card leads to none.

**It works in a worktree of the trial's repo,** in the folder `repo-worktrees` beside `repo`, on a branch of its own. The labels choose the step that it starts at and the gates that ask, but a `Repo/` label says nothing here.

How it ends is kept with its run:

| It ends as | When |
| -- | -- |
| `done` | The step that would come next is one of those to stop before, or is [inside one of them](the-factory-spec.md#steps-inside-a-step). When the card comes to none of them, it ends at the factory's end |
| `failed` | A step hands off that it can't be done |
| `asked` | A step or a gate asks something that [hive doesn't answer](#what-stands-in-for-you-in-a-trial) |

- **Once it has ended, none of its steps runs again,** also not with `hive resume` or `hive answer` in its worktree.
- **A gate after the last step asks first,** and the trial ends as `done` only once that is approved.
- **It stops as a card does when a step crashes or when it keeps going round.** It hasn't ended then.
- **`hive stop` in its worktree stops it as it does a card,** until `hive resume`. When the trial has ended, also as `hive stop` was at it, it says that instead. It looks for no pull request, also when [something else changed the trial's run](what-an-agent-can-do.md#what-an-agent-can-do), since a trial has none.
- **[The factory's scorers](the-factory-spec.md#scorers) grade it as they do a card.** So one with `scopeMode: task` grades it at the factory's end, before the trial ends, and not when it ends before a step, since the card hasn't been through all its steps then.

What a trial leaves out:

- **It needs no space,** though [no other card starts without one](spaces.md#spaces). The factory has to be [for the real repo](the-factory-spec.md#the-repos-that-a-factory-and-its-workers-name), when it names repos.
- **hive reads, moves and comments on no issue for it,** in Linear or on GitHub.
- **It writes no event** to [the events file](the-events-file.md#the-events-file), so the notifier sends nothing.
- **hive files no issue from it,** also when `issues` in the repo's `hive.yaml` names a place. [The cards that a step gives](routines.md#where-the-pr-steps-cards-go) stay in its hand-off, which asks as any other question does. A [flaky test](the-log.md#the-log) of a trial is filed nowhere.

**Its steps' agents get no `git push`, `gh pr create` or `gh pr edit`, and their commands in the sandbox can't read the real repo.** Nor are they given the `CLAUDE.md`, the designs or the other repos of a space that the real repo is in. [What a trial's agents get](what-an-agent-can-do.md#what-a-trials-agents-get) says more, also of the ways to the real repo that stay open. So a step that is to reach GitHub, such as `pr`, belongs among those to stop before.

**Its services come up [as a card's do](step-keys.md#bringing-up-a-steps-services),** which leaves two gaps in a repo whose `hive.yaml` names services:

- **Two trials of one task that run at once share a Compose project,** since hive calls it by the worktree's folder, which has the same name in both. One then replaces or brings down the services of the other.
- **Services that a last step keeps up stay up,** as with `x-keep-services: true`, when the trial goes to the factory's end. No watch brings them down. While the trial's worktree is there, a card that needs their slot does, and after that it is yours to do.

**Its log is that of the trial's repo,** the file `hive-log.jsonl` in the `.git` folder of `repo`, with each step's time and cost, the findings and the scores. The real repo's log gets no line, and `removeTrialRepo` removes the trial's with the rest.

### What stands in for you in a trial

A trial doesn't wait for you. hive answers in your place, **at most twice in one trial**, gates and questions together:

| What asks | What hive answers |
| -- | -- |
| A gate | `approve` |
| A step that asks something, and says that a plain yes takes what it recommends | `yes` |
| A step that asks anything else | Nothing. The trial ends as `asked` |
| Whatever asks after hive has answered twice | Nothing. The trial ends as `asked` |

- **The trial goes on as a card does after your own answer.** After `approve` it goes to the step's next gate or on from the step, and after `yes` the step that asked runs again, and its agent is told of the answer as if it were yours.
- **hive's own gate counts too,** which asks before a step sends the card back to the same earlier step a 4th time. That is counted since the last answer, hive's or yours, or since you last ran `hive resume` on the trial while nothing in it asked.
- **The log has the same lines as a card's.** Each time that a step asks, it has a `needs-human` line, whether hive answered or not. A gate has no line of its own, in a trial or in a card.
- **The run says which answers hive gave,** in `answered` of its `trial`: for each, how many hand-offs there were then, and the gate's name, which is `needs-human` for what a step asked and `send-back` for hive's own gate. The answer itself is with the hand-off that it was given to.
- **An answer of yours doesn't count,** such as one that you give with `hive answer` in the worktree of a trial that `hive stop` stopped.
