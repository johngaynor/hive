# Routines

A routine is a task that hive has an agent do on a repo and that ends in a report. It runs from no card, has no issue and no branch, and changes nothing in your checkout. It can also give you a card for what is to be done about what it found, which hive makes an issue in Linear or on GitHub and starts [when the repo says where](#where-a-routines-card-goes). The agent can run the repo's tests as often as the routine's prompt says, and hive counts those runs.

From any checkout of the repo, or [its space's folder](spaces.md#spaces), list the routines, or do one:

```sh
hive do
hive do flaky-tests
hive do security
hive do promises
hive do guard
hive do lessons
hive do test-analysis
hive do doc-promises
hive do dead-code
```

In the folder of a space with several repos, name the one that the routine is for, by [its link in the space](spaces.md#spaces):

```sh
hive do --repo web flaky-tests
```

hive has the routines above for every repo. A factory can hold [routines of its own](#the-routines-of-a-factory) for the repos whose cards go through it, and `hive do` there has them too.

`hive do` also starts [an automation of the factory](#an-automation-of-a-factory) that the repo's cards go through, and lists those below the routines.

In Herdr, [the view Routines](your-cards-in-herdr.md#the-view-routines) does the same for a routine with no terminal: in the folder of such a space, it has a row for each routine of each repo, whose Start runs that command.

The agent of `flaky-tests` runs the tests 10 times, and starts all 10 runs at once. [With a dispatcher](tests.md#taking-turns-with-the-tests), they take turns with the runs of your cards. Without one, they go one after another. The report starts with what hive itself counted, and how each run ended and on which machine:

```
10 runs on abc1234: 7 passed, 3 failed.

The tests passed in some runs and failed in others, on the same commit.

- Run 1 passed, in 48 seconds, on this Mac: run-1.txt
- Run 2 failed, in 51 seconds, on this Mac: run-2.txt
```

Below that is what the agent found. It names each test that passed in some runs and failed in others, with how many runs it failed in and what went wrong. Tests that fail in every run are listed as failing, not as flaky, and so are those that fail in every run on one machine and pass on the others. It looks for no causes.

Last comes one card for all the flaky tests. It has what each failure printed, shortened, and names the folder that has the full output. Its run [starts at research](the-default-factory.md#the-default-factory), which looks for the causes and asks you what to fix. When no test is flaky, `hive do` says that there is no card to make.

The agent of `security` looks through the repo for security vulnerabilities. It only reads, and runs no tests, so its report starts with `No runs of the tests on abc1234.` It looks at:

- **Text from outside** that reaches a shell, a path, a query or a prompt.
- **What listens on the network,** and who may connect.
- **Secrets,** and how they are read, passed on and logged.
- **The permissions of the files** that the repo's code keeps.
- **What runs with no human asked,** such as merges and workflows.
- **The dependencies and their lock file,** by what the repo shows. It can't use the web, so it doesn't check them against published advisories, and the report says so.

The report has each finding, the worst first, with its file and line, how it could be used and by whom, and how bad it is: critical, high, medium or low. Below those is a line for each thing that it looked at and found sound. The agent reads the code and tries nothing out, so a finding can be wrong, and a report with none doesn't prove that there are none.

Last comes one card for all the findings, with all that the report says of each. Its run starts at research too, which checks them and asks you which to fix. With no finding, there is no card. The agent is told to leave the values of keys and tokens out of both. Before you run it in a public repo, read [who can see the card](#where-a-routines-card-goes).

The agent of `promises` reads the `README.md` at the repo's root, and not the files that it links to, and checks each promise in it against the code and the tests. A promise is a sentence, or an item of a list, that says what the repo's code does, refuses, prints, keeps or never does, in a case that it names. How to install something, what the reader should do, what another service does, an opinion and a plan for later are none. Each promise stands in one of four ways:

- **Kept and shown:** the code does it, and a test shows it.
- **Kept, not shown:** the code does it, and no test shows it.
- **Broken:** the code does something else.
- **Not settled:** reading the code can't settle it, as when it rests on an outside service.

It runs no tests, so its report starts with `No runs of the tests on abc1234.` Below that is how many promises there are and how many stand in each way. Then come the broken ones, those kept and not shown, and those not settled, each with its line in the README, its sentence, and the code's place or what would settle it. A broken one also has what the code does instead. Last is a line for each that is kept and shown, with its test. With no `README.md` at the root, the report says only that, and there is no card. The same goes for one that is a link that leads out of the repo or nowhere, or that can't be read: the agent is told not to read it, and the report says which of these it is. A promise that rests on a file of the code that leads out of the repo, by a link of its own or a linked folder above it, or that can't be read, is not settled. The agent reads the code and runs nothing, so a finding can be wrong.

After the report comes one card, with every broken promise and at most 20 of those kept and not shown, the ones that would do the most harm if they stopped holding first, and how many more the report has. It doesn't say whether the README or the code is the one that is wrong. Its run starts at research, which checks the findings and asks you which to fix. When no promise is broken, or kept and not shown, there is no card. A broken promise can be one on safety, such as that a token is never logged, so before you run it in a public repo, read [Where a routine's card goes](#where-a-routines-card-goes).

The agent of `guard` checks the promises of [What an agent can do](what-an-agent-can-do.md#what-an-agent-can-do), and is for hive's own repo. In any other, its report is one line that says so, and there is no card. It reads each promise on what an agent can't run, read, write or reach against what keeps it: the hook in `src/agent/guard.ts`, the settings that `src/agent/claude.ts` and `src/agent/hidden.ts` give a session, and the tests' sandbox in `src/runner/sandbox.sb`. It also looks for the test that shows each. It runs no tests, so its report starts with `No runs of the tests on abc1234.` There are three kinds of finding:

- **Hole:** a command that is let run, by the code as read, and does what a promise says can't be done.
- **Not kept:** a promise that nothing in the code keeps.
- **Not shown:** a promise that the code keeps and no test shows.

Below hive's line, the report says how many promises there are, and how many are kept and shown, holes, not kept and not shown. Then come the findings, the holes first, each with its line in the doc and the places in the code, and last a line for each promise that is kept and shown, with what keeps it and its test's file. The agent reads the code and tries nothing out, so a finding can be wrong, and a report with none doesn't prove that every promise holds. Last comes one card for all the findings, with the commit that was read and each finding in full. Its run starts at research, which checks them and asks you which to fix. With no finding, there is no card. The card of a hole has the command that gets through, so before you run it in a public repo, read [Where a routine's card goes](#where-a-routines-card-goes).

`agent-guard` is a routine of hive's own factory, in [`factories/default/routines/agent-guard/`](../factories/default/routines/agent-guard/factory.yaml), and not one that hive has for every repo. So `hive do agent-guard` is offered only to [a repo whose cards go through that factory](#the-routines-of-a-factory). Its agent checks the same promises as that of `guard`, in the same way and with the same three kinds of finding. Start it only in hive's own repo: another repo can go through that factory too, as one whose space names `hive:default`, and there it has nothing to check and, unlike `guard`, isn't told to say so. It runs no tests, so its report starts with `No runs of the tests on abc1234.` Below that is how many promises there are, and how many are kept and shown, holes, not kept and not shown. Then come the findings, the holes first, and last a line for each promise that is kept and shown, with what keeps it and its test's file. The agent reads the code and tries nothing out, so a finding can be wrong. Last comes one card for all the findings, with the commit that was read and each finding in full, whose run starts at research. With no finding, there is no card. hive finds a routine's open issue [by the routine's name](#where-a-routines-card-goes), so `agent-guard` adds nothing to one that `guard` made, and makes its own.

The agent of `lessons` finds the kinds of fault that keep coming back in the repo, from the descriptions of its last 100 merged pull requests. hive reads those itself before the agent starts, with your `gh` sign-in, as `gh pr list --state merged` lists them, the newest first, and puts each in the routine's checkout as a file. The agent gets no `gh` and no web, as no routine's agent does, so what hive gave it is all that it reads of GitHub. It looks in each description for three signs:

- **A review send-back,** such as "sent back" or "round 2".
- **A check that failed after the pull request opened,** such as "Fixed after a failed check".
- **Something left to the human,** such as "Left to the human" or "the human agreed to go on".

It runs no tests, so its report starts with `No runs of the tests on abc1234.` Below that come how many pull requests it read, and each kind of fault seen on 2 or more of them, the most first, with what it is, how many pull requests had it and their numbers, and whether `REVIEW.md` or a `CLAUDE.md` says it already. It reads both in the routine's checkout, which is origin's default branch.

Last comes one card, with one line to add for each kind seen on 3 or more of the pull requests and not listed already: in `REVIEW.md`'s `## Failures`, or in a `CLAUDE.md` that it names. When no kind reaches 3, there is no card. Its run starts at research, which checks the proposals and asks you which to keep. The card's pull request then waits for you, whatever `automerge` says, since a lesson instructs the agents: a repo can list `REVIEW.md` and `CLAUDE.md` under [`automerge-except`](merging-without-you.md#merging-without-you) in its `hive.yaml`, though in hive's own that whole list is commented out for now. That list matches a path, so a `CLAUDE.md` in a folder isn't held back by the root one's entry, but `"**/CLAUDE.md"` holds back each of them. The card adds the path of each file that it changes and that the list doesn't hold, so its pull request changes `hive.yaml` too, which always waits for you. When `gh` can't list the pull requests, such as when it isn't signed in, `hive do lessons` says why and fails before its agent starts.

The agent of `test-analysis` finds where the repo's test runs lose time. It runs the tests 3 times, and starts all 3 runs at once, as `flaky-tests` does its 10. It reads what hive keeps of each run: the processor time of all its processes that were waited for, from `runs.txt`, how busy the processors were through it, from `run-1-load.txt` and on, and when each test file ran, from `run-1-files.txt` and on, as [What a routine does and keeps](#what-a-routine-does-and-keeps) says. It also reads the repo's runs of the tests over the last 30 days, as [`hive compute`](tests.md#what-the-tests-use) counted them on this computer. hive gives it those through the key [`x-uses`](#what-a-routine-does-and-keeps), but for the ones of [a benchmark's trials](benchmarks.md#running-a-suite). It counts with the shell from those files, not from memory, and looks for no fix. Below hive's own counts, its report has six headings, in this order, each with its numbers and whether it is a finding:

- **The tail.** The use between two samples is the processor seconds between them over the seconds between them, and the peak is the highest. The tail is the end of the run from when the use last fell below half the peak, with the test files that ran in it. A finding when it is 15% or more of the run in at least 2 of the 3 runs.
- **Before the tests.** From the start of the run until the first test file started, with its share of the run and its average use. A finding when it is 10% or more of the run in at least 2 of the 3 runs.
- **Processors left idle.** The average use over the run against the machine's processors. It comes from the run's processor time in `runs.txt`, which counts every process that was waited for, and never from the samples, which miss short ones. A run without that time, or without its number of processors, lacks the facts for this. A finding when the use is under half in at least 2 of the 3 runs.
- **The slowest.** The 10 test files that took longest, by the median over the runs, and the 10 slowest tests where the output gives each test's time. A file is a finding when it alone takes 20% or more of the run's seconds.
- **The machines.** From the 30 days of runs, the full runs that passed, with no areas: for each machine, how many, their median seconds, and the median of their processor seconds over their seconds. Each of these runs is compared only with its peers, which are those on other machines that ended on the same UTC day and had a number of tests within 10% of its own. A run with fewer than 3 peers, or with no number of tests, isn't compared. For each machine with 10 or more compared runs, how many, and the median of a run's seconds over the median seconds of its peers. A finding for each machine where that is 1.25 or more. A machine with fewer compared runs is named, with how many it has, and is no finding.
- **Waiting in line.** From the 30 days of runs, the share that waited 60 seconds or more for a machine, and the median and the 90th percentile of the wait. A finding when that share is 10% or more.

**The machines** and **Waiting in line** leave out each shard of a split run, which has [`shard`](tests.md#what-the-tests-use) in its line. When the 30 days have such a line, both count only from the first of those on, since an earlier line can be a shard with no mark, and the report says from which time it counted and how many shards it left out. With no such line, they count all the runs.

Where the facts for a heading are missing, such as when the tests report no files, or the 30 days have no run, it says so there, and that heading is no finding. Last comes one card for all the findings, with how many runs there were and on which commit, how many runs of the 30 days there were and from which days, and each finding with its numbers, the one that costs the most seconds first. Its title says that the test runs lose time. Its run starts at research, which looks for the causes and asks you which to make faster. With no finding, there is no card. The card calls the machines `machine A`, `machine B` and on, though the report names them.

The agent of `doc-promises` maps every promise in the repo's docs to the test that shows it. The docs are `README.md` at the repo's root and every `.md` file under `docs/`, and a promise is a sentence that says what the repo's code does, prints, refuses, writes or shows, or when. It is told to split the docs into parts, a doc of up to 3,000 words as one and a longer one as several of about 3,000 words each, and to have one [subagent](step-keys.md#letting-a-step-start-subagents) read each part, up to 8 at once. Each subagent looks for the test of each promise, and reads the code where no test shows all of it. A promise about what a factory's steps, prompts or workers do counts as one on an imported factory, and not as one that no test shows, when no test in the repo shows any of it and the repo holds only an import of what does it: a file under the factory's `imports/` whose `source` names another repo. The code and the tests of such a promise are in that repo, which the agent doesn't read. The agent then checks each place where the doc is said to say more than the code itself. There is no limit on how many subagents a run starts in all, so on a repo with long docs it can use much of your usage limit. It runs no tests, so its report starts with `No runs of the tests on abc1234.` Below that come, in this order:

- **The counts,** in one line, as `2799 promises: 2361 shown by a test, 236 in part, 52 on an imported factory, 150 by none. 13 where the doc says more than the code.` The four counts after the first add up to it.
- **A table** with a row for each doc: its promises, those shown in part, those on an imported factory and those shown by none.
- **Each place where the doc says more than the code,** or other than it, with what each of them says and where.
- **Each promise that no test shows,** a line each, with whether the code does it, the doc says more than the code, or no code was found.
- **Each promise that a test shows in part,** a line each, with what is missing.
- **Each promise on an imported factory,** a line each, with the file that has the import, and which repo each such file names.

The promises that a test shows in full are only counted. Last comes one card, with the commit that was read, the counts, how many promises are on an imported factory and which repo the import names, each place where the doc says more than the code and each promise that no test shows. It says that the findings come from reading and that no test was run, so one can be wrong. Its run starts at research, which checks them and asks you which to fix. The card doesn't list the promises on an imported factory, since this repo can't put them right. There is no card when a test shows at least part of every other promise and no doc says more than the code, or when the repo has no such docs.

The agent of `dead-code` finds what the repo no longer uses, in any language: files that nothing reaches, names that nothing uses, tests that are skipped, never picked up or of code that is gone, code that can't run, and what is left around the code, such as dependencies, scripts and CSS classes. It leaves out generated files, vendored code and what `.gitignore` ignores. It first learns where the repo's code starts and what is reached by name and not by import, and searches the whole repo for each thing before it counts it as unused. In a repo of more than about 20,000 lines, it is told to have [subagents](step-keys.md#letting-a-step-start-subagents) read a part each, up to 8 at once, and to check what they find itself. There is no limit on how many a run starts in all, so on a big repo it can use much of your usage limit. Each finding has one of three levels:

- **Sure:** nothing uses it anywhere, and nothing reaches it by name.
- **Likely:** its only uses are themselves findings, or in its own tests.
- **Unsure:** something could reach it by name at runtime, or it could be for users outside the repo, such as an export of a published package. The report says what would settle it.

It runs no tests, so its report starts with `No runs of the tests on abc1234.` Below that is how many findings there are of each level, as `12 sure, 5 likely, 3 unsure.`, or `Nothing unused found.` Then come the findings by kind, the sure ones first in each, each with its place, about how many lines would go, its level, and what was searched for and what turned up. Last is what was looked at and found in use, and what wasn't checked. The agent only reads, so it misses a use that only shows at runtime, and a finding can be wrong.

After the report comes one card, with the commit that was read, every sure finding, at most 30 of the likely ones, those with the most lines first, with how many more the report has, and how many unsure ones it has. It doesn't say which to remove. Its run starts at research, which checks the findings and asks you which to remove. With no sure or likely finding, there is no card.

## Where a routine's card goes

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

- **The card runs on by itself,** also once the terminal or the chat is closed. It goes through the factory that the repo's [space](spaces.md#spaces) names, and Needs you in Herdr shows when it asks you something. What it prints is in a file, whose path `hive do` gives.
- **A Linear issue is made in the team's first status of the type unstarted,** by the team's own order, such as Todo, as a [sub-issue](breaking-a-card-down.md#breaking-a-card-down) is, or in its default status when it has none. It then moves on to In Progress as the card starts.
- **A Linear issue also gets the label of the repo's [space](spaces.md#spaces),** such as `Space/hive`, and where the space has several repos, the label of the repo that the routine ran in too, such as `Repo/hive`, as the watch needs to [start it from Todo](watching-the-cards.md#what-todo-starts). It gets each when the team or the whole workspace has it. hive makes neither here, so the issue is made without one that isn't there, and with neither when the repo is in no space. A GitHub issue gets none.
- **It starts at the step that the routine's label leads to,** such as research, also when the issue didn't get that label.
- **A GitHub issue isn't moved to In Progress,** since it has only open and closed, so that line isn't there.
- **When `hive watch` finds the new issue in Todo with the labels that it needs and starts it first,** `hive do` says `Something else, such as hive watch, has started the card already, so hive do leaves it to that.`, and exits with 0. The watch goes by the issue's own labels, so an issue that didn't get the routine's label then starts at the factory's first step.
- **When the card can't be started,** `hive do` says why and how to start it, which is `hive run` with the issue's link, and exits with 1. That is so too when the repo is in no [space](spaces.md#spaces) or in more than one, or the space's `hive.yaml` can't be used, so put that right first. [The view Routines in Herdr](your-cards-in-herdr.md#the-view-routines) has the reason as well. A Linear issue that has the space's label, and the repo's where it needs one, and is still in Todo is also started by a watch that runs for the repo, once what stopped it is put right. With a GitHub issue, `hive run` then starts it at the factory's first step, since hive [reads no labels there](step-keys.md#starting-at-another-step-by-a-label). The issue and the report are kept. When the card has its worktree by then, `hive resume` there goes on with it.

When the issue that an earlier run of the routine made is still open, hive adds the card's text to it as a comment, and makes no second issue. It then prints only this:

```
hive added what it found to the routine's open issue, as a comment: LAB-123 Fix the flaky test of the timer, https://linear.app/acme/issue/LAB-123/fix-the-flaky-test-of-the-timer
```

- **Only an issue that hive has just made is started.** Adding a comment starts nothing.
- **A comment isn't part of a card.** hive [reads an issue without its comments](../README.md#hive), so the agents don't see what a later run added, whether the issue's card is running or starts after that. To have them see it, put it in the issue's description before you start the card.
- **The issue gets the routine's label** when the team or the whole workspace has it, in the group that the routine names. On GitHub, which has no groups, that is the repo's label whose whole name is the same, such as `Flow/research`, capitals too. hive makes neither a label nor a group for a routine. Only the label of a repo's [space](spaces.md#spaces), and the repo's own where the space has several, are made, with their groups, by the watch, as [What Todo starts](watching-the-cards.md#what-todo-starts) says. Without the label, it makes the issue all the same, and says so in one line.
- **The issue's last line names the routine and the repo,** such as `Made by hive's routine flaky-tests, in the repo api.` hive finds the open issue by that line, so leave it there, on a line of its own. With more than one such issue open, the newest gets the comment. With none, such as once it is closed, hive makes a new one.
- **On GitHub, only an issue that your own account wrote counts,** which is the one that `gh` is signed in as, since anyone can open an issue with that line in a public repo.
- **In a public repo, anyone can read the issue and its comments.** The card names the report's folder only as `hive-reports/<name>`, and the routine's agent is told to leave out home folders, user names and names of machines. hive doesn't check what the agent wrote. With `issues: github` there, the card of `security`, `guard`, `agent-guard` or `promises` shows everyone its findings before they are fixed. To have such a card only printed, leave `issues` out of `hive.yaml`, which holds for every routine.
- **It needs a key for Linear that may write,** or for `github`, `gh` signed in as an account with at least the role Triage in the repo, as [further up](../README.md#hive). No agent gets the key, since hive makes the issue or the comment itself once the agent has ended.
- **In a fork with a remote called `upstream`,** `github` is the repo that this leads to, as for `#12`.
- **When that can't be done,** such as with no key, no such team, or an account that can't manage the repo's issues, `hive do` says why, prints the card and exits with 1. The report is kept. When hive can't look for the open issue, or can't add the comment, it makes no issue either, since that could be a second one.
- **Only `hive.yaml` on the default branch on GitHub counts,** as for [its other keys](more-commands-for-the-agents.md#more-commands-for-the-agents).

With no `issues` there, hive makes no issue. It prints the card, with its title, its text and the label to give it, for you to make an issue of as it is:

```
The card to make, with the label Flow/research:
```

## Where the pr step's cards go

When a check fails on a card's pull request and [the pr step](the-default-factory.md#the-default-factory) finds that the card's change doesn't explain it, the step gives a card for each test that failed. With `issues` in `hive.yaml`, as [above](#where-a-routines-card-goes), hive puts each card in an issue there once the step has ended, and starts the card of each issue that it made. The hand-off then ends with the issue's link in place of the card's text, and what became of the start:

```
Card 1 of 2, Fix the flaky test of the timer:
hive made it an issue: LAB-123 Fix the flaky test of the timer, https://linear.app/acme/issue/LAB-123/fix-the-flaky-test-of-the-timer
Its card has started at fast, in a hive of its own.
The card runs in <repo>-worktrees/lab-123-fix-the-flaky-test-of-the-timer, on the branch card/lab-123-fix-the-flaky-test-of-the-timer, through hive's factory default.
```

- **There is one issue for each case,** which is the test's file and full name. The issue's last line names the case by a short hash, with its spaces made even, and the repo, such as `Made by hive for the failed case 3f2a9c81d04e, in the repo api.` hive finds the open issue by that line, so leave it there, on a line of its own.
- **When an open issue has that line,** hive adds the card's text to it as a comment, and makes no second issue. The hand-off then has that issue's link. A closed issue, another case or another repo gets a new issue. On GitHub, only an issue that your own account wrote counts, as for a routine.
- **When the step runs again after your answer,** and the watch has seen no new failure since, hive adds nothing more for a case that the run has put in an issue already, and the hand-off has that issue's link again.
- **The card of an issue that hive made starts by itself,** as [a routine's](#where-a-routines-card-goes) does: it gets a worktree, and runs on in a hive of its own, also once the card's own hive has ended. It goes through the factory that the repo's [space](spaces.md#spaces) names, and the hand-off says where it runs and whose factory that is. It starts at the step that the step's label leads to, such as fast, also when the issue didn't get that label. That is so whether the card's steps run in the terminal or in a watch's hive, and with a GitHub issue too.
- **In the default factory, the card goes [the fast track](the-default-factory.md#the-default-factory),** since it is one failed test. Its one fast step finds why the test failed before it changes anything, and fixes the cause. Its pull request then waits for you to merge it. When the step can't find the cause, or can't make the test fail, it changes nothing and asks you.
- **Only an issue that hive has just made is started.** Adding a comment to an open issue starts nothing, and nor does a case that the run put in an issue already. Those hand-offs end with `To start its card: hive run` and the issue's link.
- **When something else, such as `hive watch`, started the card first,** the hand-off says `Something else, such as hive watch, has started its card already, so hive leaves it to that.`, and no second card starts.
- **When the card can't be started,** the hand-off says why, and how to start it: `hive run` with the issue's link, or, when the card has its worktree by then, `hive resume` there. hive starts a card only once: a hive that was stopped before it had tried starts it before it asks you, and one that has tried doesn't try again.
- **When every card is in an issue, the card waits for those issues, and doesn't ask you.** It is at its end, as a card that waits on its pull request is: no question is posted on its issue, and the issue doesn't move to Needs Human. `hive run` ends with a line that names the issues, and says that `hive watch` goes on with it. hive marks the card's own issue as blocked by each of them, where both are in the same tracker, such as Linear, once. A card from typed text, or from an issue in another tracker, gets no such mark, and waits all the same. When the mark can't be made, the card still waits, and its hand-off ends with why, so that you can make it yourself.
- **While any of them is open, and the others are done, the watch leaves the pull request alone,** with no update, send-back or merge, and lists the card under what is in hand, as `waits for LAB-21 Fix the flaky test of the timer, <link>, before its failed check on <pull request> is seen to`. So does [Agents in Herdr](your-cards-in-herdr.md#your-cards-in-herdr), as On PR, also with no watch running. When the watch can't read whether they are closed, the card waits on, and the watch says why once, until that changes.
- **Once they are all closed as done,** the card goes on by itself. That is a completed status in Linear, or closed as completed on GitHub, as the watch leaves an issue whose pull request merged. The watch updates the card's branch with its base, also when it had done so for the same commit before the wait, and waits for the new checks. When those pass, the pull request goes on like any other, to you or to [auto-merge](merging-without-you.md#merging-without-you). When a check fails on the updated branch too, the update fails or brings no new commit in 3 minutes, or the branch isn't behind, the card goes back to its pr step, which judges the failure anew.
- **When any of them is closed with nothing merged,** the card asks you at once, also while others are open. That is canceled or a duplicate in Linear, or closed as not planned or as a duplicate on GitHub. The watch puts a line at the start of the hand-off that says which issue it was, and asks you as at any question: on the card's Linear issue, which moves to Needs Human, and in Herdr, under what needs you. See whether the failed check still fails. `hive answer` goes on with it as with any question.
- **`hive stop` holds a card that waits,** and turns its auto-merge off, as for any card that waits on its pull request. A conflict that comes meanwhile is left until the wait ends.
- **Where any card isn't in an issue,** as with no `issues` or when it couldn't be made, the card waits for you at once, with the pull request open as it is. Either way, a start that failed doesn't fail the card.
- **The issue gets the step's label,** such as `Flow/fast`, where the tracker has it, as a routine's does, and the hand-off says when it has none. `hive run` on a GitHub issue starts its card at the factory's first step, since hive [reads no labels there](step-keys.md#starting-at-another-step-by-a-label), so the hand-off says so when it gives that command.
- **The question that hive posts on the card's own Linear issue** has the same links and what became of each start, since hive puts the cards in issues and starts them before it asks.
- **When the issue can't be made or added to,** such as with no key, the hand-off has the card's title and text, with why. The card then waits for you, and fails over nothing. With no `issues`, it has the card's title and text as before.
- **When hive is stopped partway,** it puts the rest of the cards in issues, and starts the cards of those that it made, as the card goes on, before it asks you or waits for the issues, and none of those it noted already. It marks the card's issue as blocked then too, if it hadn't tried.
- **It needs the same key as a routine's card,** and no agent gets it: hive makes the issue or the comment itself once the step has ended. The step's prompt tells the agent that the issue can be public.

## What a routine does and keeps

- **It works on the latest commit on origin's default branch,** in a checkout of its own in `<repo>-worktrees`, which goes when the routine ends. What you have changed or committed yourself isn't in it.
- **The runs go through [the dispatcher](tests.md#taking-turns-with-the-tests) while that runs,** in a queue under the routine's name. So a card's run that comes meanwhile waits for one of them to end, and not for all. With no dispatcher, they are all on your own machine, one after another, but on a computer with no sandbox for the tests [only once you let them](tests.md#taking-turns-with-the-tests). They then [take turns](tests.md#taking-turns-with-the-tests) with every other run of all the tests on that machine, such as your cards', and can run beside one of only some areas. They count in [`hive compute`](tests.md#what-the-tests-use), and are in [the log](the-log.md#the-log), with the routine as what ran them.
- **The report is kept in git's own folder,** beside the log, in a folder of its own in `hive-reports`. hive prints where. It is `report.md` there, and `run-1.txt` and on have what each run printed. Only you can read them. A run that was stopped isn't kept or counted there. hive never removes a report, so delete the folders you no longer need. The card isn't kept there: it is only made an issue and started, added to one as a comment, or printed.
- **How busy the processors were through each run is kept beside its output,** as `run-1-load.txt` and on, in the report's folder and in `.hive-runs/` for the agent, with the run here or through the dispatcher. Its first line is `processors` and how many the machine that ran the tests has. Each line after that is the whole seconds since the tests began and the processor time that the run and all that it started had taken by then, such as `35 182.40`: every 5 seconds, and once more at the end. The last is never more than the run's `cpu` in [`hive compute`](tests.md#what-the-tests-use). hive looks at the run's processes once a second, so the time that a process takes after the last look before it ends is missed, as is all of one that starts and ends between two looks. The run's `cpu` counts those too when they were waited for, and `runs.txt` in `.hive-runs/` gives it to the agent. A run that was stopped has no `run-1-load.txt` or the like, as it has no output. Nor does a run from a worker with an older hive, but its line in `runs.txt` still has its `cpu`.
- **When each test file ran is kept beside it too,** as `run-1-files.txt` and on, in the same two places, where the tests report each test file as it starts and ends, as hive's own do in `HIVE_TESTS_REPORT`. Each line is a file that ended, in the order they started: the whole seconds since the tests began that it was seen to start and to end, on the same clock as `run-1-load.txt` and right to within a few seconds, and then its name, such as `12 40 test/runner/worker.test.ts`. A file that never ended has no line. Tests that report no files get no such file, nor does a run that was stopped or one from a worker with an older hive.
- **A record of the routines is kept beside it,** `hive-routines.jsonl`, for [the view Routines in Herdr](your-cards-in-herdr.md#the-view-routines) and [the tool `list_routines`](remote.md#the-tool-list_routines) of `hive remote`, which gives an AI app the routines that run and the last ones that ended, with their reports. In the folder of a space with several repos, that view has the routines that run and ended on every one of them, each with its repo's name, from the record of each repo, under those that it can start on each. Each routine adds a line as it begins, with the time, its name, the name that its report's folder is to have, as `id`, and the process that does it, as `by`. One that ends with no report adds a line with `how`, which is `stopped`, `killed` or `failed`, how many `runs` of the tests had ended, and `why` when it failed. One that has no line for its end, and whose process is gone, was killed with no chance to add it. A routine that ends with a report adds a line with the time, its name, how many runs passed and failed, and why the agent gave no report if so. Another line with the same `id` has what became of its card, and the last such line counts. Deleting a report leaves its lines there.
- **Failed tests are a result,** so `hive do` then exits with 0 too, unless it can't make the card an issue, add it to one or start it. When the tests can't be run at all, such as with no `just`, it says why once the agent has ended, and fails with no report. A repo whose `justfile` has no `test` recipe counts as one whose tests fail, and the output of each run says so.
- **A routine with `x-pulls` needs `gh`, signed in,** as `lessons` does. hive reads the merged pull requests with it before the agent starts, in the checkout that you run `hive do` from, and fails with what `gh` said when it can't. They are in `.hive-pulls/` in the routine's checkout, as `pull-123.md` and on, which git ignores there, and go with that checkout. They aren't kept beside the report.
- **A routine with `x-uses` is given the repo's runs of the tests over that many days,** as `test-analysis` is. Before the agent starts, hive writes each line of `~/.hive/compute.jsonl` whose repo is this one and that ended in those days to `.hive-uses/uses.jsonl` in the routine's checkout, the oldest first and without its card, but for those of [a benchmark's trials](benchmarks.md#running-a-suite), and tells the agent how many there are and what each key means. With none, or with no `compute.jsonl`, the file is empty. When `compute.jsonl` can't be read, `hive do` says why and fails before its agent starts. Git ignores `.hive-uses/` there, and it goes with that checkout, as `.hive-pulls/` does.
- **The agent can only read, and run `hive test`,** as [below](what-an-agent-can-do.md#what-an-agent-can-do). It runs on your Claude Code sign-in, or the account that `~/.hive/account` names, in [Subscription mode](../README.md#hive), and on your Anthropic API key in API mode. The report counts every run of the tests that it makes and that ends, from what hive noted of each, whatever the agent says.
- **When the agent gives no answer,** such as when Claude Code isn't signed in, in Subscription mode, or when the keychain has no key, in API mode, the report has hive's counts and why there is no more. `hive do` then says why and fails, and the output of the runs is kept.
- **Ctrl-C stops the routine, its tests and its agent.** Those of its runs that wait for their turn are cancelled too. It then keeps no report, and no output of the runs before, only the line in the record that it was stopped, and after how many runs. Stop on the routine's row [in Herdr's view Routines](your-cards-in-herdr.md#the-view-routines) does the same, also in the folder of a space with several repos. So does `kill`, but the line then says that it was killed. `kill -9` ends only the hive that does the routine, so the routine's checkout stays, and its agent can go on.
- **In a chat, the routine runs on by itself,** also once [the chat](your-cards-in-herdr.md#your-cards-in-herdr) is closed. `hive do` ends there with 0 once the agent has started. What it would print in a terminal goes to `hive-output-<routine>-<process>.txt` in the repo's `.git` folder, and the command prints that path. Read there or in the view Routines how the routine ended, since the exit code doesn't say. The file stays when the routine's checkout goes, and nothing clears it away. With no terminal for Ctrl-C, Stop on the routine's row in the view Routines ends it, and so does the `kill` with the routine's process that the command also prints.

## Where the routines are

The eight routines above that hive has for every repo are in [`johngaynor/hive-factories`](https://github.com/johngaynor/hive-factories), and none of them has a file here. `agent-guard` is the other way round: it is [a routine of hive's own factory](#the-routines-of-a-factory), with all of its files here. For the eight, `routines/source.yaml` in hive's own checkout names the one commit that they are read at, and the folder that they are in there:

```yaml
source: johngaynor/hive-factories@85d9df362c7c1aca93b8053f3537c044b4c4349b
path: routines
```

- **Each folder right under that `path` with a `factory.yaml` is a routine,** by the folder's name. A link there is none. hive reads its step, its worker, its prompt and hive's own keys from that folder.
- **The file has these two keys and no other.** `source` is `<owner>/<repo>@<40-character SHA>`, for a repo on GitHub, and `path` is a folder of that repo, by its path from the root. Anything else is a problem, such as `routines/source.yaml: it has no path`, and none of the routines there can be used until it is put right.
- **A routine there with a link in its folder can't be used,** since the link could lead out of the commit: `stages/judge.md is a link, and hive takes only files`.
- **`hive do` fetches the commit when it isn't fetched yet,** with no name, or with any but that of a routine of [the repo's factory](#the-routines-of-a-factory) or in `routines/` of the checkout, into `~/.hive/sources`, as [an import is](the-factory-spec.md#fetching-them). It is fetched once for all of them, so only the first such `hive do` after a new commit needs GitHub for it. [The view Routines in Herdr](your-cards-in-herdr.md#the-view-routines) fetches nothing, and says that they aren't fetched yet until then.
- **When it can't be fetched,** `hive do` with the name of one of them says only why and fails, before anything is made. With no name, it lists the routines of the repo's factory and those in `routines/` of the checkout, and says why once, below them. Those can still be done:

  ```
  The routines that routines/source.yaml names can't be used:
  - routines/source.yaml: git couldn't fetch <sha> of johngaynor/hive-factories: <why>
  ```

- **A run goes on as it began** when `routines/source.yaml` names another commit meanwhile. That counts for the next run.
- **A change to what one does,** such as how many times `flaky-tests` runs the tests, takes a pull request there and then one here that names the new commit, as [Changing hive's own factories](the-factory-spec.md#changing-hives-own-factories) says.

## The routines of a factory

A factory can hold routines of its own: each folder with a `factory.yaml` right under `routines/` in the factory's folder is one, by the folder's name. For [a space's own factory](spaces.md#spaces), that is `~/.hive/spaces/acme/factories/small/routines/tidy/`, and for one that hive ships, `factories/default/routines/tidy/` in hive's checkout. For [one that the repo holds itself](spaces.md#a-factory-that-a-repo-holds-itself), it is `factories/small/routines/tidy/` in the repo, on origin's default branch. `hive do` asks origin for that, while the view Routines in Herdr goes by what was last fetched.

- **A repo is offered those of the factory that its cards go through,** which is the one that [its space names for it](spaces.md#spaces), under `factory` or `repo-factories`, beside those that hive has for every repo. `hive do` lists them all in one list, by name. In a repo whose cards go through another factory, there is no such routine.
- **One with the name of a routine that hive has for every repo is used in place of that one,** also when something is wrong with it. So hive looks first in the factory, then in [the one that it extends](#the-routines-that-a-factory-gets-from-the-one-that-it-extends), then in `routines/` of its checkout, and then at [the commit that `routines/source.yaml` names](#where-the-routines-are).
- **It is written and checked as any other routine,** as [Writing a routine](#writing-a-routine) says, and can [extend an import](#a-routine-that-extends-an-import).
- **What is wrong with one keeps only that one from being done.** Cards still go through the factory, and `hive do` lists the other routines and says below them why that one can't be used. Unlike in `routines/` of the checkout, that goes for a closed folder and for a link to nothing too.
- **When the factory's `routines/` itself can't be read,** as when it is closed or is a link to nothing, `hive do` with no name lists only the routines that hive has for every repo, and says why below them: `The routines of the factory small can't be read: `, and then why. With any name, also that of an automation or of a routine that hive has for every repo, it starts nothing and says why, since the factory may have a routine of that name.
- **When hive can't tell which factory it is, the repo has only the routines that hive has for every repo.** That is so when the repo is in no space or in more than one, when the factory can't be used or isn't for the repo, and in the folder of a space with several repos when none is named. `hive do` with no name then says why below the list, as it does [of the automations](#an-automation-of-a-factory). With a name that both the factory and hive have a routine of, it then does hive's, and doesn't say that the factory has one too. Only in the folder of a space with several repos does it do none, and asks for the repo.
- **A run goes on as it began** when the routine's files change meanwhile.

### The routines that a factory gets from the one that it extends

A factory whose blueprint [extends that of an import](the-factory-spec.md#what-a-factory-can-extend), as with `extends: base/default`, also has the routines of the factory there: each folder with a `factory.yaml` right under `routines/` in the import's folder, at the commit that the import file names. There is nothing to select, and an import file has no key for them.

- **The nearest one of a name is used.** The factory's own takes the place of the import's, also when something is wrong with it. When the import extends another in turn, its routines take the place of that one's, and so on along the chain. All of them take the place of those that hive has for every repo.
- **Only the import whose blueprint the factory itself extends brings its routines.** One that it takes only workers or other parts from brings none, and nor does one whose blueprint [a step extends](the-factory-spec.md#a-step-that-extends).
- **`hive do` fetches the import when it isn't fetched yet,** with a name and with none, as [Fetching them](the-factory-spec.md#fetching-them) says. [The view Routines in Herdr](your-cards-in-herdr.md#the-view-routines) fetches nothing. Until then it says that any such routines aren't fetched yet, and that they take the place of hive's own of the same name, which can have a row there meanwhile.
- **A routine there with a link in its folder can't be used,** and a link in the place of a routine's folder is none, as at [the commit that has hive's own](#where-the-routines-are).
- **When the import's routines can't be read,** as when its `routines/` is a link or its commit can't be fetched any more, `hive do` with no name lists those of the nearer factories and those that hive has for every repo, and says why below them: `The routines of the factory small can't be read: imports/base.yaml: `, and then why. With the name of a routine of a nearer factory it does that one. With any other name it starts nothing and says why, since the import may have a routine of that name. When the import can't be fetched and hive hasn't expanded the factory before, the factory can't be used, as said above.
- **`hive expand <factory>` lists them,** each [with where it comes from](the-factory-spec.md#the-expanded-factory).

## Writing a routine

To write one for every repo, add a folder to `routines/` in hive's own checkout, and for the repos of one factory, to `routines/` in [that factory's folder](#the-routines-of-a-factory). Its name is what `hive do` is given. In hive's checkout, with the name of one at [the commit that `routines/source.yaml` names](#where-the-routines-are), it is used in place of that one, also when something is wrong with it. Only when hive can't find its `factory.yaml`, as in a closed folder, is the one at the commit used. It holds a `factory.yaml` as a factory does, in [the Open Factory Spec 0.2.0](the-factory-spec.md#the-factory-spec). One that imports nothing, and has all of its files itself, looks like this:

```yaml
schemaVersion: "0.2.0"
name: Flaky here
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

Beside it, `automations/flaky-here/automation.md` can say in the spec's form which step the routine runs and what starts it:

```
---
displayName: Flaky here
stage: judge
triggers:
  - provider: hive
    event: do
---
Find the flaky tests of this repo.
```

- **The `blueprint` has one step,** which the agent does. hive refuses a routine with none or more than one, or whose step has a gate, `x-web`, `x-may` or [steps inside it](the-factory-spec.md#steps-inside-a-step). It also refuses one with [an MCP server or a secret](the-factory-spec.md#what-hive-refuses-of-020), and one whose step has `x-tests`, `x-findings`, `x-mcp` or one of [the retired](step-keys.md#the-keys-that-asked-for-services) `x-services`, `x-keep-services` and `x-without-app`, or whose start has an edge with `x-label`, whatever the value, also `none` or `false`. These keys do nothing in a routine, as the problem says: `factory.yaml judge: it has x-tests, which does nothing in a routine`. A routine that imports something, or that has a skill, or a problem with an automation or with [a file that hive only checks](the-factory-spec.md#files-that-hive-only-checks), in its own folder, can be told [another problem first](#a-routine-that-extends-an-import).
- **`repositories` is empty,** since a routine works in the repo that it is started in. hive [refuses a routine with an entry there](the-factory-spec.md#the-repos-that-a-factory-and-its-workers-name): `factory.yaml: it has repositories, and a routine works in the repo that it is started in`.
- **`workers/judge/worker.md`** says who the agent is, as in a factory. The routine's one worker has `workerRole: foreman`, since hive refuses a routine without [exactly one foreman, which is its blueprint's `worker`](the-factory-spec.md#the-foreman):

  ```markdown
  ---
  description: Runs a repo's tests several times, and finds the tests that are flaky.
  workerRole: foreman
  ---
  You find flaky tests.
  ```

- **`stages/judge.md`** says how many times to run the tests, what to look for in the runs, and what the report is to have. Nothing in `src/` knows that. To have hive's own `flaky-tests` make 3 runs, change each 10 in its `stages/judge.md` [in `hive-factories`](the-factory-spec.md#changing-hives-own-factories), also in the command that waits for the last run. Runs in the background can go on at once, and those in the foreground go one after another. A prompt can also ask for no runs, and the report then starts with a line that says there were none. The key `x-test-runs`, which once said how many, is refused.
- **`x-card`** is hive's own key, with the label of a card. The agent then gives a card beside its report, with a title and a text, or none when there is nothing to do. `stages/judge.md` says what the card is to have. Leave the key out for a routine that gives only a report. A step of a factory can have it too, as the default factory's [pr step](the-default-factory.md#the-default-factory) does. Its agent can then give up to 20 cards beside what it asks you, each for a test that failed, and hive puts each [in an issue](#where-the-pr-steps-cards-go) where `issues` in `hive.yaml` says, or else adds them to the end of the hand-off with the label to give them.
- **`x-subagents: true`** on the step lets the agent start [subagents](step-keys.md#letting-a-step-start-subagents), as it does on a factory's step, and as [`doc-promises`](#routines) and `dead-code` have it. They can do no more than the agent: only read, and run `hive test`. With `false`, or without the key, the agent can start none, and hive refuses a routine where it is anything else.
- **`x-pulls`** is hive's own key too, at the top of `factory.yaml`, beside `name`, as in `x-pulls: 100`. hive then gives the agent the descriptions of that many of the repo's last merged pull requests, as files, as [`lessons`](#routines) has them, and tells it where they are. It is a whole number from 1 to 1000. Leave it out for a routine that reads none.
- **`x-uses`** is hive's own key too, beside `x-pulls`, as in `x-uses: 30`. hive then gives the agent the repo's runs of the tests that ended in that many days, but for those of a benchmark's trials, as [`test-analysis`](#routines) has them, and tells it where they are. It is a whole number of days from 1 to 365. Leave it out for a routine that reads none. Only a routine can have `x-pulls` or `x-uses`: a factory that cards go through [can't be used](the-factory-spec.md#what-hive-refuses-of-020) with either.
- **`automations/<name>/automation.md`** makes the routine a stage and an automation of the spec. A routine needs none, and hive's own have none. One that is on has to name the routine's one step as its `stage`, and to have hive's own trigger, `provider: hive` with `event: do`, and no other. [What hive refuses of 0.2.0](the-factory-spec.md#what-hive-refuses-of-020) has such a file, and the problem for each that hive refuses. hive only checks the file, and does nothing else with it:
  - `hive do` and the view Routines still find a routine by its folder, and go by that name, not the automation's.
  - `enabled: false` doesn't keep the routine from running. It only has hive let any trigger and any `stage` be, as long as the settings pass [the spec's schema](the-factory-spec.md#the-schemas).
  - The text below the settings isn't given to the agent, which gets the step's prompt.
- **Each of hive's own keys here can be under `x-hive` instead,** without its `x-`, which is the form that the spec recommends: `x-hive: { pulls: 100 }` at the top, and `x-hive: { model: opus, card: Flow/research, subagents: true }` on the step. The flat keys still work. [The same keys under x-hive](step-keys.md#the-same-keys-under-x-hive) has all of them. What a routine can't have is refused there too, as in `it has x-hive.tests, which does nothing in a routine`.

A routine can also [take its step and its workers from an import](#a-routine-that-extends-an-import).

hive itself tells the agent what it may do, which commit it is on, where its runs are kept, which pull requests and runs of the tests it was given, and how to give a card. What the agent answers is the report, below hive's counts, and the card, above a line from hive that says where the report is.

In a routine's checkout, `hive test` prints only one line, which says how the run ended, on which machine, and which it was. The runs have their numbers in the order that they ended. All that the tests printed is in `.hive-runs/` there, as `run-1.txt` and on, with [the tests that failed](tests.md#the-tests) at the end. `runs.txt` there lists the runs as the report does, and ends the line of each with its `cpu` when that is known, as in `Run 1 passed, in 527 seconds, on mini: run-1.txt, with 3821.40 processor seconds`. Git ignores that folder, through a line that hive adds to git's own `info/exclude`, so that each run is logged as on the same code.

## A routine that extends an import

A routine can take its blueprint and its workers from an import, as [a factory can](the-factory-spec.md#what-a-factory-can-extend), and hold only what it changes. This one is `dead-code`, with an agent that works at high effort. `routines/my-dead-code/factory.yaml` in hive's own checkout has:

```yaml
schemaVersion: "0.2.0"
name: My dead code
description: Finds what the repo no longer uses, at high effort
repositories: []
workerDefaults:
  harness: { type: claude-code, model: "", reasoningLevel: high }
blueprint:
  extends: base/dead-code
```

And `routines/my-dead-code/imports/base.yaml` has [what it imports](the-factory-spec.md#imports), at a commit by its full SHA:

```yaml
source: johngaynor/hive-factories@85d9df362c7c1aca93b8053f3537c044b4c4349b
path: routines/dead-code
bundles: [dead-code]
```

[The bundle](the-factory-spec.md#bundles) brings the blueprint and its worker `finder`, which is [the foreman that a routine needs](the-factory-spec.md#the-foreman).

- **The step comes as the import has it,** with its prompt file and hive's own keys on it, such as `x-model`, `x-card` and `x-subagents`. The routine goes by the name of its own folder, as in `hive do my-dead-code`, and so do its report and its card.
- **`staffing`, `workers` and `gateOverrides` work as they do in a factory,** and so does a worker of its own that extends a shared one. A problem with any of them, or with the import, is told in the same words too.
- **A routine can take its `workerDefaults` from [a shared settings block](the-factory-spec.md#shared-settings) too,** with `extends` at the top of its `factory.yaml`, by the same rules as a factory.
- **What a routine can't have is refused when it comes from the import too:** more than one step, [steps inside its step](the-factory-spec.md#steps-inside-a-step), a gate, an MCP server or a secret, `x-web`, `x-may`, `x-tests`, `x-findings`, `x-mcp`, the retired `x-services`, `x-keep-services` and `x-without-app`, an `x-label` on an edge of the start, an `x-test-runs`, or an `x-pulls` or `x-uses` that is out of its range. So a routine's step can't [extend a blueprint](the-factory-spec.md#a-step-that-extends) either, since it then has steps inside it. A gate that `gateOverrides` takes out is no problem, and nor is an `x-pulls` or `x-uses` that the routine has a value of its own for.
- **A routine that imports something is first checked as a factory is,** and so is what it imports. So when one of the keys that do nothing in a routine has a value that a factory can't have either, as `x-tests: false`, or when the only edge of the start has an `x-label`, hive refuses the routine with the factory's problem alone, such as `its x-tests can only be first, not false`. It says that the key does nothing in a routine only once that is put right and the key is still there. Take the key out instead. That goes for a key in the import and for one in the routine's own `factory.yaml`.
- **An automation goes in the routine's own folder,** since an import's own automations don't come with its blueprint. Its `stage` names the step that comes from the import, which is `find` here. hive checks that last, once it can read the plain routine.
- **A routine with [a skill, or an automation with any problem but the step that its `stage` names, in its own folder](the-factory-spec.md#what-hive-refuses-of-020) isn't told of such a key either,** whatever the key's value, and whether the routine imports something or not. [A file that hive only checks](the-factory-spec.md#files-that-hive-only-checks), such as a runner, does the same when it fails its schema. hive lists the skill, the automation or the file, and says that the key does nothing in a routine only once that is put right. One that imports nothing is told beside it what a factory would be, such as `its x-tests can only be first, not false`: take that key out too. But it isn't told what a factory would be of a step for having [steps inside it](the-factory-spec.md#steps-inside-a-step), such as to put its `x-tests` on one of those, since a routine can't have them. A file or folder of any of these that [can't be read](the-factory-spec.md#files-that-cant-be-read) does the same, and so does [an override in place](the-factory-spec.md#what-hive-refuses-of-020) of an automation, a runner, a scorer or a router.
- **`x-pulls` and `x-uses` come with the blueprint,** so the agent is given the pull requests or the runs of the tests that the import's prompt counts on. A value at the top of the routine's own `factory.yaml` takes the place of the import's, also when one of the two is flat and the other [under `x-hive`](step-keys.md#the-same-keys-under-x-hive). It can only be another number, since no value turns the key off. An import that gives only workers brings neither key, and nothing else at the top of an import's `factory.yaml` comes, such as its `workerDefaults` or its `repositories`. So an import whose `repositories` has an entry on GitHub can be used, while one with an entry on another forge [can't](the-factory-spec.md#the-repos-that-a-factory-and-its-workers-name).
- **`hive do` fetches an import that isn't fetched yet,** when it does the routine and when it lists the routines. One of the same commit as [hive's own routines](#where-the-routines-are), as here, is fetched with them. [The view Routines in Herdr](your-cards-in-herdr.md#the-view-routines) fetches nothing. Until then, the routine's row there says that its import isn't fetched yet, and Start fetches it, since it runs `hive do`.
- **An import that can't be fetched keeps only its own routine from running.** `hive do` still lists the others, and says below them why that one can't be used, as it does of any routine that can't be read. While GitHub gives no answer, the list can take [about a minute and a half for each such import](the-factory-spec.md#fetching-them), and as long once for the commit of hive's own routines when that isn't fetched.
- **A run goes on as it began** when the routine's files change meanwhile. The change counts for the next run.
- **`hive expand routines/my-dead-code` prints [the plain routine](the-factory-spec.md#the-expanded-factory)** that comes of it.

## An automation of a factory

The factory that a repo's cards go through can have work that you start by hand, again and again, such as an update of the dependencies. Each is an automation: a file `automations/<name>/automation.md` in the factory's folder, with the step that it starts at and what is to be done. This one is `automations/tidy-notes/automation.md`:

```markdown
---
displayName: Tidy the notes
stage: build
triggers:
  - provider: hive
    event: do
---
Tidy the notes

Take out each note in `docs/notes/` that is about something that is gone.
```

`hive do tidy-notes` starts a card from it, in a repo whose [space names the factory](spaces.md#spaces). In the folder of a space with several repos, name the repo, as in `hive do --repo web tidy-notes`.

- **It is a card, and no routine.** It gets a branch and a worktree, goes through the factory's steps from its `stage` on, and has no report. `hive do` prints what `hive run "<text>"` prints of a card, and ends as that does.
- **The text of the card is all that is below the settings,** as it is written. Its first line names the card, its branch and its worktree. hive makes no issue for the card. As with a text given to `hive run`, one that starts as the card of an issue does, with its name and title and then a line `Link: ` to it, is taken for that issue's card.
- **The card starts at the `stage`,** whatever step a card with no labels starts at. When that step has [steps inside it](the-factory-spec.md#steps-inside-a-step), it starts at the one that the step's own start gives a card with no labels.
- **It can't be started again while its card has its worktree or its branch,** as with the same text given to `hive run` twice.
- **A factory can also take automations from an import,** which [the import file selects](the-factory-spec.md#imports). They start in the same way.
- **hive's default factory has one, `update-readme`,** which it [takes from its import](the-factory-spec.md#changing-hives-own-factories). `hive do update-readme` starts a card at the plan step that checks each thing that the repo's `README.md` says against the code on the default branch, and changes only what is wrong or missing. It ends in a pull request that changes only `README.md`. When nothing there is wrong, the card's text asks for no change, so there is no pull request: the review step is told to hand off as failed when it finds no commit, and the card stops there. Before `hive do update-readme` can start another, remove that card's worktree and its branch.
- **What is wrong with an automation keeps every card from starting through the factory,** until it is put right. [What hive refuses of 0.2.0](the-factory-spec.md#what-hive-refuses-of-020) lists the problems.

**With no name, `hive do` lists the automations that are on below the routines,** each with its `displayName`:

```
The automations of the factory small, each started with hive do <automation>:
  tidy-notes   Tidy the notes
```

When there are none, there is only the list of the routines. When hive can't tell, it says why below that list, such as that the repo is in no space, that its factory can't be used, or that the space has several repos. Outside a checkout and a space's folder, it lists only the routines.

hive starts nothing, and exits with 1, when:

| When | What it says |
| -- | -- |
| Neither a routine nor an automation has the name | `There is no routine or automation nope.`, and then the list |
| No routine that hive has for every repo has the name, in the folder of a space with several repos with no `--repo` | `hive can't tell whether there is a routine or automation nope:`, then that the repo has to be named, with `hive do --repo <name> nope`, and then the list of the routines |
| The factory's [`routines/` can't be read](#the-routines-of-a-factory), whatever the name | `hive can't tell whether the repo's factory has a routine called nope:`, and then why |
| No routine that hive has for every repo has the name, and hive can't tell which automations or [routines of its own](#the-routines-of-a-factory) the factory has, since the factory can't be used or the repo is in no space | `There is no routine nope, and hive can't tell whether an automation is called that:`, then why, and then the list of the routines |
| Both have it, whether the routine is the factory's own or one that hive has for every repo, and also when the automation is off | `flaky-tests is both a routine and an automation of the factory small. Rename one of them.` |
| The automation is off | `The automation tidy-notes is off: its automation.md has enabled: false.` |
| It has nothing below its settings | `The automation tidy-notes has no text below its settings, so there is nothing to do.` |

To tell whether both have the name, `hive do` reads the factory for a routine too, and [fetches what that imports](the-factory-spec.md#fetching-them) if it isn't fetched yet. When the factory can't be read, or the repo is in no space, a routine that hive has for every repo runs all the same.

While [hive's own routines](#where-the-routines-are) can't be used, such as when their commit can't be fetched, hive can't tell whether one of them has the name. An automation of that name then starts all the same. With any other name, `hive do` says why the routines can't be used, and exits with 1. When it can't tell of the factory's own routines and automations either, for another reason, such as that the space has several repos and none is named, it says that below.

[The view Routines in Herdr](your-cards-in-herdr.md#the-view-routines) has only the routines.
