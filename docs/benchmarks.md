# Benchmarks

A benchmark suite says how to measure a factory: by running past cards through it again, and judging what comes out. **hive checks the suites of a factory whenever it reads the factory for cards, so a suite that is wrong is refused then, and [`hive bench`](#running-a-suite) runs the tasks of one that measures whole cards.** It keeps what each run did, cost and took, and [`hive bench show`](#reading-the-comparison) compares two factories by that. With a `correctnessScorer` in the suite, [a judge says of each trial that ended `done` whether it did its task](#judging-whether-a-trial-did-its-task), and the comparison has how right each side's trials were judged.

Two words are the Open Factory Spec's. A **task** is one past card as a file. A **trial** is one run of one task through one factory.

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
| `correctnessScorer.model` | The model that [judges whether a trial did its task](#judging-whether-a-trial-did-its-task). With a `correctnessScorer` that names none, as in `correctnessScorer: {}`, Claude Code chooses it. With no `correctnessScorer`, no trial is judged |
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

## Running a suite

`hive bench <suite folder>` runs each task of a suite as a trial, through the factory that the cards of the repo you are in go through. With `--candidate`, it runs each through another factory too, so that you see what a change to a factory does before any real card goes through it. Run it in the repo that the tasks are of:

```sh
hive bench ~/factories/shop/benchmarks/speed --candidate ~/factories/shop-cheap --runs 2
```

| Flag | What it does |
| -- | -- |
| `--candidate <factory>` | Runs each task as often through the factory in that folder |
| `--runs <n>` | How often each task runs through each factory. It is 1 when not given |
| `--task <slug>` | Runs only that task. It can be given several times |
| `--at-once <n>` | How many trials run at the same time. It is 1 when not given |

**Each trial runs the real agents, and costs about what a card does.** hive first prints how many there are and about what they cost, and starts them without asking, so stop it with Ctrl-C when that is too much:

```
2 tasks, 2 runs each, 2 factories: 8 trials, about $86.40 by the mean of this repo's 12 runs of cards. The judges of the suite's correctnessScorer come on top.
lab-123, at its start: tests passed
lab-123, as it is, run 1 of 2: done, $10.80, 41 minutes, tests passed, judged right
lab-123, candidate, run 1 of 2: asked, $4.05, 18 minutes, tests failed, not judged
```

- **The cost is a guess from [the log](the-log.md) of the real repo:** the number of trials times what a run of a card cost there on average, with the judges of the factory's [scorers](the-factory-spec.md#scorers). It leaves out the judges of the suite's `correctnessScorer`, which come on top. When the suite has one, hive prints that right after the cost. A run with no cost in the log doesn't count. When none has one, or the log can't be read, hive says so and gives no cost, and then says nothing of those judges.
- **The factory as it is** is the one that the repo's space names, as for [`hive run <card>`](spaces.md#spaces). The suite can be in that one, in the candidate or in any other. The candidate needs no space.
- **The order** is run by run, then task by task as the suite has them, and as it is before the candidate.
- **Change neither factory until it has ended.** Each trial reads its factory anew as it starts, so the later ones would go through the changed one. The suite is read only once.
- **It ends with the benchmark's id,** which is the time of its start in UTC and the suite's folder, as in `20261224T041500Z-speed`, and with the folder of [what it kept](#what-hive-keeps-of-a-benchmark). It also names the command that prints [the comparison](#reading-the-comparison), with the id in quotes, as in `hive bench show '20261224T041500Z-speed'`. When the folder's name has a control character, such as a line break, which hive prints as a sign, it names `hive bench show` with no id, which prints that of the newest benchmark. When not one trial has its line in `trials.jsonl`, since hive couldn't write there, it names no command, as there is nothing to show. It exits with 0 also when trials failed.

Each trial works in [a repo of its own](#a-trials-repo), in `~/hive-bench/<id>/<task>-<side>-<n>`, at the commit that its task starts from, and ends before the steps in the suite's `stop-before`. [How a trial's card runs](#how-a-trials-card-runs) says what it does there. Then:

1. hive keeps what it did, as below.
2. **It runs all the tests once on what the trial left,** committed or not, as `hive test` does with no areas. They are no part of the trial's cost or time. [`hive compute`](tests.md#what-the-tests-use) counts each run of the tests in a trial, also those of its steps, in the real repo's row.
3. With a `correctnessScorer` in the suite, [a judge](#judging-whether-a-trial-did-its-task) says whether a trial that ended `done` did its task, also when the tests failed or couldn't be run.
4. It adds the trial's line and removes its repo. What it can't remove, it names as the benchmark ends, and that is yours to remove.

**A trial that can't start, or that stops with no end, counts as `failed`, and the others go on.** So does one at a step that crashed. The line says why.

**A session that reaches a usage limit waits until that resets,** [as a card's does](what-an-agent-can-do.md#what-an-agent-can-do), and its trial waits with it, which can be days at a weekly limit. So does a judge's. `hive bench` prints nothing of the wait.

**Beside the trials, hive runs all the tests once at the commit that each task starts from, with nothing changed,** as `hive test` does with no areas. With `--task`, it does so only for the tasks named. So you see which failures were there before any trial, and don't take them for a factory's. For each task it prints one of these:

```
lab-123, at its start: tests passed
lab-123, at its start: tests failed, so its trials' tests say nothing of the factories
lab-123, at its start: tests not run. <why>
```

- **Each run is in a repo of its own,** `~/hive-bench/<id>/<task>-start`, which hive makes as it does [a trial's](#a-trials-repo), and removes once the tests have ended.
- **A trial starts without waiting for them.** They run one at a time, in the order of the tasks, and don't count for `--at-once`. So a task's line can come before or after those of its trials. The benchmark ends once both the trials and these have ended.
- **They are in no trial's cost or time.** But a trial's minutes are elapsed time, so one that shares the computer, or the dispatcher's machines, with such a run can take longer. A run of all the tests in a trial, or on what it left, can also have to wait for such a run to end, since [runs take turns](tests.md#taking-turns-with-the-tests), with a dispatcher and without.
- **`hive compute` counts them as a trial's,** in the real repo's row.

### Judging whether a trial did its task

When the suite has a `correctnessScorer`, each trial that ended `done` gets one judge, which is no step of the factory. It is a fresh session in the trial's worktree [that only reads](what-an-agent-can-do.md#what-an-agent-can-do), as a scorer's judge is. It is given the task's `title`, `prompt` and `successCriteria`, and the whole text of the trial's `change.patch`, and gives one of these labels, with why:

| Label | When |
| -- | -- |
| `right` | The change meets every item of the success criteria |
| `partly` | Exactly one item isn't met, and at least one is |
| `wrong` | More than one item isn't met, or no item is met. So a trial of a task with only one item is `right` or `wrong` |

- **The patch is what counts as the change,** since the tests may have left files in the worktree. The judge is told so, and also when the patch is empty.
- **When the task has [`x-hive.merged`](#hives-own-keys) and the real repo has that commit, the judge is also given what it changed,** against its first parent, so that it can tell what the task means where the success criteria are short. The judge is told that this is one right way to do the task and not the only one, so that other names, other wording and other files don't count against the trial, and that the success criteria alone decide. With no `merged`, or when the real repo doesn't have the commit, the judge is told nothing of it, and hive says nothing either. hive doesn't fetch the commit for this.
- **hive doesn't tell the judge which factory the trial went through.** But the path of the folder that it works in has `as-is` or `candidate` in it.
- **What it costs and how long it takes are no part of the trial's cost and time.** The trial's line has its cost apart.
- **A trial that ended `failed` or `asked` gets no judge,** and its printed line says `not judged`.
- **A trial that hive couldn't have judged says `not judged` too,** and the benchmark goes on. hive says why, as in `hive couldn't judge lab-123-as-is-1: its change couldn't be kept`. That is so when the judge's session fails, as when the patch and what the merged commit changed are more than the model takes, when it gives no answer or another label, and when it can't be started. It is also so when the real repo has the merged commit and git can't say what it changed, as for the repo's first commit, which has no parent. hive doesn't try it again.
- **With no `correctnessScorer`,** there is no judge, and the printed line says nothing of one.

### What hive keeps of a benchmark

All of it is in git's folder of the real repo, the `.git` of its main folder, where no commit has it, and nothing removes it.

**`hive-bench.jsonl` has a line as each benchmark starts,** with its `time`, `id`, `suite`, `factories` (`as-is` and, with one, `candidate`), `tasks` and `runs`. It has another as the benchmark ends, with its `time`, `id` and `ended`, which is `done`, or `stopped` when you stopped it before all trials had ended. A benchmark whose hive was killed has no second line.

**`hive-bench/<id>/trials.jsonl` has a line for each trial that ended:**

| Key | What it is |
| -- | -- |
| `task`, `side`, `n` | The task, `as-is` or `candidate`, and which run of the two it is, from 1 |
| `factory` | The factory's own folder |
| `ended` | `done`, `asked` or `failed`, as [the trial ended](#how-a-trials-card-runs) |
| `why` | Why it failed, only when no step said that it failed: the card couldn't start, a step crashed, or one ran too often |
| `cost`, `seconds` | What all its steps cost, in US dollars, and how long they took |
| `steps` | The `cost` and `seconds` of each step, over all its runs |
| `sentBack`, `asks` | How often a step sent the card back, and how often one asked, also when hive answered. Both are counted as [`hive log`](the-log.md) counts them |
| `testsPassed` | Whether the tests passed on what it left, or `null` when they weren't run, as when the card couldn't start, or couldn't be, as when the dispatcher refused them. hive then says that `tests.txt` has why |
| `correct` | The label that [the judge](#judging-whether-a-trial-did-its-task) gave, `right`, `partly` or `wrong`, or `null` when the trial wasn't judged. The key isn't there when the suite has no `correctnessScorer` |
| `judgeCost` | What that judge cost, in US dollars, as far as hive knows, also when it gave no label. It is 0 when there was none, and isn't there when `correct` isn't |

The cost and the time of the factory's scorers aren't in these. Nor are those of the judge in `cost`, `seconds` and `steps`.

**`hive-bench/<id>/<task>-<side>-<n>/` has what the trial did,** unless its card couldn't start:

| File | What it is |
| -- | -- |
| `hive-log.jsonl` | The trial's log |
| `hive-run.json` | Its run, with each step's hand-off |
| `change.patch` | All that it changed since the task's commit, committed or not, but what git ignores. `git apply` makes the same change in a checkout of that commit |
| `tests.txt` | What the tests printed |
| `judge.txt` | The judge's label on the first line, then a blank line, and why. It is there only when the judge gave a label |

**`hive-bench/<id>/starts.jsonl` has a line for each task whose tests hive ran [at the commit that it starts from](#running-a-suite),** or tried to:

| Key | What it is |
| -- | -- |
| `task` | The task |
| `testsPassed` | Whether the tests passed there, or `null` when they couldn't be run |

**`hive-bench/<id>/<task>-start/tests.txt` has what those tests printed,** or why they couldn't be run, as when the dispatcher refused them. When hive couldn't make their repo or this folder, there is no such file, and only the line that `hive bench` printed says why.

When hive can't keep one of a trial's files, its line or a line of `starts.jsonl`, it says so and goes on. With no `judge.txt` for that reason, the label is still in the line. Without the whole of `change.patch`, the trial isn't judged. When it can't read the trial's log, the line has no `steps`, and 0 for `cost`, `seconds`, `sentBack` and `asks`.

### Stopping a benchmark

**Ctrl-C stops all of it.** No other trial starts, and no other step. The agents, the tests and the judges at work hear it too, and once they have ended, hive removes their trials' repos and keeps nothing of them. The same goes for the tests that run [at the commit that a task starts from](#running-a-suite): their repo goes, and they get no line in `starts.jsonl`. What had ended before stays. It exits with 130, and with 0 when all trials had ended by then. No command goes on with a benchmark that was stopped.

- **Once all trials have ended, Ctrl-C stops only the tests at the tasks' starts that are left.** The benchmark still counts as `done`. hive says how many tasks have no line in `starts.jsonl` for that, as in `hive was stopped before it had run the tests at the start of 2 tasks, which have no line in starts.jsonl.`
- **`hive stop` in the worktree of a trial that is at one of its steps does the same,** and not only for that trial, since one hive runs them all. Once a trial has ended, as while hive runs the tests on what it left or a judge is at work on it, `hive stop` there only says that there is nothing to stop, and the benchmark goes on. `hive stop` looks at that right before it interrupts the benchmark, so only a trial that ends in that very moment has all of it stopped.
- **After a second Ctrl-C, or a `kill`, hive ends at once** and removes nothing. Then `~/hive-bench/<id>` is yours to remove. Look first whether an agent or a judge is still at work in it.

### What it refuses to run

It makes these checks first, and a refusal starts no trial, makes nothing and exits with 1. It fetches the newest commit of the default branch of `origin`, and those that the tasks start from, when the repo doesn't have them, to no branch. It refuses:

- a folder that isn't a suite of a factory, or whose factory fails [hive's checks](#what-hive-refuses)
- a suite with `worker`, `stage` or `configurations`, one with no tasks, and one with no `stop-before`, since a trial would then go on to the step that opens the pull request
- a `--task` that the suite doesn't have
- a task of another repo than the one on GitHub that `origin` leads to, or one whose commit isn't there after the fetch either
- a task whose commit isn't on the default branch of `origin`, such as one of a pull request that is still open. A trial takes the repo's settings and the `commands` in its `hive.yaml` [from its own default branch](#a-trials-repo), which is that commit, so they have to be ones that were merged. It also refuses one when it can't tell, as when git fails, or in a shallow clone, whose history ends early. There it says how to bring in the rest
- a repo that [no card would start in](spaces.md#spaces), such as one in no space
- a candidate that cards couldn't go through, or that is [for other repos](the-factory-spec.md#the-repos-that-a-factory-and-its-workers-name)
- a factory, as it is or the candidate, that has none of the steps in `stop-before`. One that has some of them is enough

It exits with 1 too when it can't make its folders, as when one of the same id is there. A command line that isn't as the usage says prints the usage and exits with 2.

## Reading the comparison

`hive bench show` prints how the candidate did against the factory as it is, in the newest benchmark of the repo you are in. `hive bench show <id>` does so for another one, by the id that `hive bench` ended with. It only reads [what hive kept](#what-hive-keeps-of-a-benchmark), so it costs nothing, and while a benchmark still runs, it shows the trials that have ended by then:

```
Suite hive-cards: 20 tasks, 2 runs of each, through 2 factories. 80 trials.
As it is:   ~/.hive/spaces/acme/factories/default
Candidate:  ~/projects/hive-factories/factories/default

                        As it is   Candidate   Difference, by task
Dollars a trial          $10.80      $9.10     -16% (-27% to -3%)
  review                  $3.90      $2.60     -33% (-45% to -18%)
Minutes a trial              41         36     -12% (-25% to +4%)
Sent back by review        0.70       0.45     -0.25 a trial (-0.45 to -0.05)
Asked you                   30%        25%     2 tasks better, 1 worse, 17 the same, p = 1.00
Tests passed at the end     90%        88%     1 better, 2 worse, 17 the same, p = 1.00
Judged right                85%        70%     -15 points (-30 to -2)

A difference shows where its range leaves out 0. With 20 tasks run twice, a change in a rate under about 31 points can't show in a row with a p.
$796 for the trials. 51 hours of steps, 15 hours from start to end.
$12.40 for the judges, which is in none of the figures above.
```

Here the candidate is cheaper, and review sends it back less often. But its trials were judged right less often too, so its review may only miss more. Whether it is quicker can't be told, since that range goes from 25% less to 4% more. Nor can it be told whether it asks less or passes the tests less often.

| Row | What it is of a trial |
| -- | -- |
| `Dollars a trial` | What all its steps cost |
| `review` | What its step `review` cost, over the trials that have one. With none, the row isn't there |
| `Minutes a trial` | How long its steps took |
| `Sent back by review` | How often its step `review` sent it back to an earlier step, by the log that hive kept of the trial. `sentBack` in `trials.jsonl` counts what other steps sent back too, such as `qa`. A trial whose card couldn't start counts as 0 |
| `Asked you` | Whether one of its steps asked, also when hive answered, or it ended as `asked`. A gate that hive approved doesn't count |
| `Tests passed at the end` | Whether the tests passed on what it left |
| `Judged right` | How right [its judge](#judging-whether-a-trial-did-its-task) found it: `right` counts as 1, `partly` as 0.5 and `wrong` as 0. It is over only the trials that ended `done` and got a label. With none, the row isn't there |

- **Each task counts as much as any other.** The runs of a task on one side are averaged first, and then the tasks.
- **The difference is over the tasks that hive finds a trial of on both sides,** and a line under the table says how many are left out. It doesn't find one that hasn't ended, or whose line in `trials.jsonl` it couldn't write or can't read. Each column is over all the tasks of its own side, so with some left out the two columns can differ by something else than the difference says. For dollars and minutes, it is the candidate's mean against the other's, in percent. For send-backs, it is how many more or fewer a trial has. For `Judged right`, it is how many points the candidate's percentage is above or below the other's, over only the tasks with a label on both sides. So it can be another number than the two columns give, which are over all the tasks with a label on their own side.
- **The range after it says how far to trust it.** hive draws as many tasks from the same ones 2,000 times, where a task can come up twice or not at all, and takes the middle 95% of the differences that come out. When all of the range is on one side of 0, the difference is more than chance. The draws are the same each time, so the same trials always give the same range.
- **A row of yes or no has counts in place of a range:** on how many tasks the candidate did better, worse and the same, by the share of each task's runs. Asking less is better, and so is passing the tests more. `p` is how likely chance alone would give a split of the better and the worse that is as uneven, by a two-sided sign test. The usual limit for more than chance is 0.05.
- **The line on what can't show** is for a rate, such as how many trials ask. It is a guide to whether the benchmark is large enough, and no hard limit. Its points are `2.802 × sqrt(0.5 / (runs × tasks))`: how large a change in a rate of about a half has to be for about 4 in 5 benchmarks to show it, by a test that takes every trial as independent. `p` goes by task instead, so it can miss a change of that size more often, most of all with few tasks: with 6, it is under 0.05 only when all of them go the same way. A smaller change can show too, and a small `p` still counts. More tasks or more runs make the points smaller. The runs are the fewest that one of those tasks has on a side, so the points can be larger while some trials haven't ended. `Judged right` goes by its range, which can show a smaller change. So when that row is there, the line says that it is for a row with a `p`, and without it, the line ends at `can't show`.
- **With fewer than 6 tasks on both sides, it says that these are too few to show a difference,** whatever the ranges are. With 5, chance alone has all of them go the same way in 1 of 16 benchmarks. When only one row is over so few, as when few trials have a step `review`, that row says so itself, as in `, over 3 tasks, too few to show a difference`.
- **A trial that failed or that ended at a question counts in the rows too,** but not in `Judged right`, since it gets no judge. It can have ended early, and then it is cheap, quick and seldom sent back. A line under the table for each of the two says how many there are on each side. When that is more on one side, don't read its lower dollars and minutes as better, nor a higher `Judged right`, which is then over fewer of its trials.
- **A trial is left out of only the row that it has no figure for:** the tests, when they weren't run, `Judged right`, when it got no label, and the send-backs, when hive finds no log of it that agrees with its line in `trials.jsonl`, on its `steps` and its `sentBack`. That is so when the log is gone, can't be read, is empty or was cut off, or when hive couldn't keep it. When it couldn't even read it then, as `hive bench` said, the trial still counts as $0, 0 minutes and not asked in the other rows. A line under the table says how many trials the send-backs are without. None says how many got no label, which `correct` in `trials.jsonl` has. A row whose difference is then over fewer tasks than the others says so, as in `, over 12 tasks`.
- **What the judges cost has a line of its own,** under the one with what the trials cost, and is in no other figure. It is there when any trial's line has a `judgeCost`, also when they add up to $0.00, as when no trial got a judge.
- **A task whose tests fail [at the commit that it starts from](#running-a-suite) is left out of `Tests passed at the end`,** on both sides, since they failed before a trial changed anything. It stays in every other row. A task whose tests couldn't be run there, or that has no line in `starts.jsonl`, stays in this row too. A line under the table says how many are left out, of those that hive finds a trial of, as in `1 task is left out of Tests passed at the end, since its tests fail at the commit it starts from.`
- **`-` is for a side with no figure at all.** There is `no percentage` when the tasks on both sides have 0 as it is.
- **With no candidate,** the table has one column and no difference.
- **A line of `hive-bench.jsonl`, `trials.jsonl` or `starts.jsonl` that hive can't read is skipped,** such as one that was cut off when the disk was full, and a note at the end says how many were. One of `hive-bench.jsonl` can be of a newer benchmark than the one it shows.

It exits with 1, and says why, when it finds no benchmark in the repo, none with that id, or no trial of it that ended, and when `hive-bench.jsonl` or the benchmark's `trials.jsonl` or `starts.jsonl` is there and can't be read.

**`hive bench show --json` prints the same figures for a program,** with or without an id. Shares, percents and the points of a row are fractions there, so -16% is about `-0.16` and -15 points about `-0.15`, and what the table has as `-` or in words is `null`:

| Key | What it is |
| -- | -- |
| `id`, `suite`, `factories`, `tasks`, `runs` | As in [`hive-bench.jsonl`](#what-hive-keeps-of-a-benchmark) |
| `trials`, `failed`, `endedAsked` | How many trials ended, how many of those failed, and how many ended at a question, each with `as-is` and, with a candidate, `candidate` |
| `withoutLog` | How many of the trials `sentBackByReview` is without, in the same form |
| `planned` | How many trials there were to run in all |
| `leftOut` | How many tasks hive finds no trial of on one side or both. It is 0 with no candidate |
| `testsFailAtStart` | How many tasks the row `testsPassed` is without, since their tests fail at the commit that they start from. It is there only when there are any |
| `skipped` | How many lines hive couldn't read, as `benchmarks` for `hive-bench.jsonl`, `trials` for `trials.jsonl` and `starts` for `starts.jsonl`. `starts` is there only when there are any |
| `rows` | `dollars`, `reviewDollars`, `minutes`, `sentBackByReview`, `asked`, `testsPassed` and `judgedRight`, but no `reviewDollars` when no trial has a step `review`, and no `judgedRight` when none got a judge's label. Each has `as-is`, and with a candidate also `candidate`, `difference`, `tasks`, which is how many tasks that is over, and `range`, which is the low and the high end. `asked` and `testsPassed` have `better`, `worse`, `same` and `p` in place of `range`, and their `difference` is that of the two shares |
| `couldShow` | The `tasks` on both sides, the `runs` of each, the `points` that the line on what can't show has, and `enough`, which is `false` with fewer than 6 of those tasks. A row can be over fewer, by its own `tasks`. It is `null` with no candidate, or when hive finds no task with a trial on both sides |
| `cost`, `stepHours` | The dollars of all the trials, and the hours of their steps |
| `judgeCost` | The dollars of all their judges, which `cost` doesn't have in it. It is `null` when no trial's line has a `judgeCost` |
| `ended`, `hours` | `done` or `stopped`, and the hours from the start until then. Both are `null` when hive finds no line of its end |

## hive's own keys

These are under `x-hive`, which the spec leaves to each runtime. None of them has a flat form, as [the keys of a step](step-keys.md#the-same-keys-under-x-hive) have.

| In | Key | What it is |
| -- | -- | -- |
| A suite | `stop-before` | A list of steps, by their names, that a trial stops before |
| A task | `card` | The name of the issue that the task was made from, such as `LAB-123` |
| A task | `run` | When the card's run began: a date and a time in ISO 8601, with `Z` or an offset |
| A task | `merged` | The commit that the card was merged as, in its 40 characters. A trial's judge [is shown what it changed](#judging-whether-a-trial-did-its-task). Put one that has only digits in quotes, or YAML reads it as a number |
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
- **A factory keeps its own suites** when [it is expanded](the-factory-spec.md#the-expanded-factory). None come from an import, and what is in an import's own `benchmarks/` is let be.
- **A card under way goes on when its factory has one of the problems in the table,** since it may have started before hive checked them. hive then takes the factory to have no suites. A new card is refused such a factory. A file of a suite in the factory's own folder that can't be read or fails its schema stops both. But a card that started through [an expanded factory](the-factory-spec.md#the-expanded-factory) stays with that one, so what is in the factory's own folder by then doesn't matter to it.

## A trial's repo

A trial works in a throwaway repo of its own, and not in the real one. A push there reaches only a folder on disk, unless your own git settings send it elsewhere, and the commit that fixed the card isn't there to find. `makeTrialRepo` in [`src/bench/trial-repo.ts`](../src/bench/trial-repo.ts) makes one from a checkout of the real repo and the commit that the card started from. It makes a folder with two others in it:

- **`origin.git`** is a bare repo with one branch, at that commit. The branch has the name of the default branch of the real repo's origin, and is the default branch here too.
- **`repo`** is a clone of `origin.git` with that branch checked out. Its only remote is `origin`, which leads to `origin.git`.

What is so of both:

- **They hold that commit and its ancestors, and nothing newer.** They have no tag and no other branch of the real repo, and they read no object from it, since git copies into them all that they hold.
- **hive gives them no remote that leads to GitHub or to the real repo.** So `gh` finds no GitHub repo by the remotes there.
- **hive makes them the same whatever your own git settings are,** in git's config, its attributes files or its `GIT_` variables, such as another name for a clone's remote, other line ends, a hook that refuses a push, or a filter. So a file that Git LFS keeps is only its pointer in `repo`.
- **A git command that runs in them later takes your settings again.** So a hook of yours can then refuse a push from `repo`. A `url.<base>.insteadOf` or `url.<base>.pushInsteadOf` of yours for a path that `origin.git` is under has `git remote -v` show another address for `origin`, and sends the push there.
- **Only you can open the folder that they are in.**

**The real repo stays as it was,** with its branches, worktrees, remotes and refs. hive asks its origin what the default branch is called, and fetches nothing.

**[`hive bench`](#running-a-suite) has them made under `~/hive-bench`,** since `makeTrialRepo` makes one in whatever folder it is given. They don't go under `~/.hive`, where hive keeps its own files, since [an agent's commands can't read that](what-an-agent-can-do.md#what-an-agent-can-do), and a trial's agents have to work in the trial's repo.

**hive makes none in these cases,** and says why. It removes what it had made of the folder by then, and says so when it can't. A folder that was there before stays as it was, and one above it that hive made stays too. When hive itself is stopped partway, such as by a kill, it removes nothing, and what it had made is yours to remove, with the file `<folder>.hive-making` beside it.

- The commit isn't given by its 40-character hash, in small letters or capitals, or the checkout doesn't have it. `makeTrialRepo` doesn't fetch it, and `hive bench` has done so before.
- git finds no checkout there, as in a folder that is in no repo, or in a bare repo.
- The repo is a partial clone, as by `git clone --filter=blob:none`, since git would fetch what that left out.
- The repo has no remote called `origin`, or that can't be reached or has no default branch.
- There is something at the folder's path already, or the folder can't be made.
- git can't make one of the two. That is so when the repo is a shallow clone, as by `git clone --depth=1`, since git refuses the push from it.

**While hive makes one, the empty file `<folder>.hive-making` is beside its folder,** from before the folder is there until both repos are in it, or until hive has given up on it. By that file, [the agents of another trial are kept from the folder](what-an-agent-can-do.md#what-a-trials-agents-get) also while it is still empty.

**`removeTrialRepo` removes the folder with all that is in it.** It refuses, and removes nothing, when the folder doesn't hold both `origin.git` and `repo`, or when one of the three is a link or a file. When it can't remove all of it, such as when a folder in it can't be written, it says why, and what is left is yours to remove.

## How a trial's card runs

A trial takes a task's card through a factory's steps, as any card goes through them, but in [the trial's repo](#a-trials-repo) and up to a step that is named, and hive tells no one outside of it. [`hive bench`](#running-a-suite) starts one with `startTrial` in [`src/card/trial.ts`](../src/card/trial.ts), and then has its steps run. `startTrial` is given:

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
- **It stops as a card does when a step crashes or when it keeps going round.** Its run hasn't ended then, and `hive bench` counts it as `failed`.
- **`hive stop` in its worktree stops it as it does a card,** and with it [the whole benchmark](#stopping-a-benchmark), which then removes the trial. When the trial has ended, also as `hive stop` was at it, it says that instead. It looks for no pull request, also when [something else changed the trial's run](what-an-agent-can-do.md#what-an-agent-can-do), since a trial has none.
- **[The factory's scorers](the-factory-spec.md#scorers) grade it as they do a card.** So one with `scopeMode: task` grades it at the factory's end, before the trial ends, and not when it ends before a step, since the card hasn't been through all its steps then.

What a trial leaves out:

- **It needs no space,** though [no other card starts without one](spaces.md#spaces). The factory has to be [for the real repo](the-factory-spec.md#the-repos-that-a-factory-and-its-workers-name), when it names repos.
- **hive reads, moves and comments on no issue for it,** in Linear or on GitHub.
- **It writes no event** to [the events file](the-events-file.md#the-events-file), so the notifier sends nothing.
- **hive files no issue from it,** also when `issues` in the repo's `hive.yaml` names a place. [The cards that a step gives](routines.md#where-the-pr-steps-cards-go) stay in its hand-off, which asks as any other question does. A [flaky test](the-log.md#the-log) of a trial is filed nowhere.

**Its steps' agents get no `git push`, `gh pr create` or `gh pr edit`, and their commands in the sandbox can't read the real repo.** Nor are they given the `CLAUDE.md`, the designs or the other repos of a space that the real repo is in. [What a trial's agents get](what-an-agent-can-do.md#what-a-trials-agents-get) says more, also of the ways to the real repo that stay open. So a step that is to reach GitHub, such as `pr`, belongs among those to stop before.

**Its log is that of the trial's repo,** the file `hive-log.jsonl` in the `.git` folder of `repo`, with each step's time and cost, the findings and the scores. The real repo's log gets no line. `hive bench` [keeps a copy](#what-hive-keeps-of-a-benchmark) before the trial's repo goes.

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
- **An answer of yours doesn't count,** such as one that you give with `hive answer` in the worktree of a trial whose hive was killed.
