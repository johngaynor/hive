# The log

hive adds a line to a log each time a step starts or ends, each time the tests that a step or a routine runs do, each time [a judge that grades a step](#the-score-of-a-step) does, and each time your session on a step that you took over does. The repo's cards share one, `hive-log.jsonl` in git's own folder, which only you can read, and it stays after a card has merged.
Each line has the time, the card, when its run began, the step and what happened:

| Event | Meaning |
|---|---|
| `started` | The step began. With no other line after it, it is still running, or you stopped it, or hive ended with no chance to say so |
| `done` | It handed off, and `next` is where the card went |
| `needs-human` | It asked you something |
| `failed` | It said it couldn't be done |
| `crashed` | Its session gave no answer, and `why` says what Claude Code said. When that was since the session stopped at a usage limit, `limit` is `"usage"`, with `resets`, the time in UTC when the limit starts again, where Claude Code said it. When it was since the account or API key had no credit left, `limit` is `"credits"`. When it was since the system refused to start `claude`, `code` is the system's code for that, such as `"ENOENT"` when it found none, and `path` is the whole PATH that hive looked for `claude` on: the folder of hive's own `hive`, and then the PATH that hive itself had. The line has neither when Node refused before it asked the system, as it does when the repo's `CLAUDE.md` has a NUL character in it, and `why` then says so. When the step had [the web](step-keys.md#letting-a-step-use-the-web) or [an MCP server](step-keys.md#giving-a-step-mcp-servers), `heard` is `true`, so that what it read stays out of the next step's session when you [take the step over](taking-over-a-step.md#which-steps-can-be-taken-over) |
| `killed` | hive was killed during the step, such as when its terminal was closed. The line has no session and no cost |
| `ended` | Your session on a step that you took over ended, as below |

A step that you [took over](taking-over-a-step.md#taking-over-a-step) has two lines of its own, whose step is the step's name with `/taken` after it. The first is `started`, as your session opens. The second is `ended` once the session has ended, whatever ended it, with how many seconds you had the step and which session it was. When hive was killed, such as when its terminal was closed, it is `killed` instead, with the seconds and no session. When hive was killed with no chance to say so, there is no second line:

```json
{"time":"2026-12-26T14:02:10.000Z","card":"lab-12-a-card","run":"2026-12-26T13:01:40.000Z","step":"build/taken","event":"started"}
{"time":"2026-12-26T14:22:10.000Z","card":"lab-12-a-card","run":"2026-12-26T13:01:40.000Z","step":"build/taken","event":"ended","seconds":1200,"session":"5f0c2a9e-7d1b-4c3a-9e8f-2b6d4a1c0e7f"}
```

`hive log` sums these up in a line of their own, such as `build/taken: 3 runs, 41 minutes, $0.00`, and counts them nowhere else. They have no cost, since [what your turns cost](taking-over-a-step.md#what-the-limits-leave-to-you) is in that of the step's next run.

Tests have the step that ran them as their step, such as `build/tests`, and end as `passed` or `failed`. Their time is part of that step's time too. When they report how far they are, `tests` says how many there were. Their line as they end has `cpu`, the processor seconds that they took, with all that they started, when that is known. A run that went through [the dispatcher](tests.md#taking-turns-with-the-tests) also has `waited`, how many whole seconds passed from when it was started until the machine that ran it to its end began the tests. Besides the wait in line, that counts packing the checkout, handing it in and the time on a machine that was lost. So it is 0 only when all of that took less than a second, and can be a second or two when a machine was free. For a run in shards, it is the shortest wait of a shard, counted once the checkout was packed. A run that no dispatcher had has no `waited`. When it was of all the tests and had to wait until [no other such run went on on the computer](tests.md#taking-turns-with-the-tests), it has `turn` instead, how many whole seconds that took. Their `seconds` is the whole time, either wait included. Lines from before hive kept these don't have them.

A [routine](routines.md#routines)'s runs of the tests are there too, beside those of the cards. They have no card and no `run`, and their step is the routine's name with `/tests` after it:

```json
{"time":"2026-12-15T09:12:41.000Z","step":"flaky-tests/tests","commit":"1895e6191c2f35ee86f96823770ed2261b6c9eb9","event":"passed","seconds":48,"tests":185,"waited":3,"cpu":161.42}
```

Both lines of a run of the tests have `commit`, the full hash of the commit that the checkout was on as the run started. They also have `uncommitted`, which is `true`, when the checkout had changes then that weren't committed, so that the tests ran on other code than the commit's. A new file is such a change, and so is a submodule at another commit. A file that git ignores isn't, nor are edits inside a submodule. Lines from before hive kept these have neither.

Both lines also have `tree`, the hash of the git tree of all that the checkout had as the run started: its commit, with the changes that weren't committed and the new files, but not the files that git ignores. It is the tree that a commit of all of that would have, so two runs on the same content have the same `tree`, whether it was committed or not. hive makes it in a copy of the checkout's index, which leaves the checkout's own index and files alone. Lines from before hive kept it have none, and so does a line where git couldn't make it.

When a run has `turn`, its last line has `commit`, `uncommitted` and `tree` as they were once its turn had come, right before its tests started. So they differ from those of its `started` line when the checkout changed while the run waited.

The `failed` line of a run has `failedTests` when the tests report which failed, as [the tests](tests.md#the-tests) can. Each has the test's full `name`, as hive prints it at the end of a run that failed, and its `file` from the repo's root, when the report has it on the first line below the test's, with its line number, which `failedTests` leaves out:

```json
{"time":"2026-12-21T09:14:02.000Z","card":"lab-12-a-card","run":"2026-12-21T09:01:40.000Z","step":"build/tests","commit":"1895e6191c2f35ee86f96823770ed2261b6c9eb9","uncommitted":true,"tree":"9c1e3f0a7d2b5e8c4f6a1b3d5e7f9a0c2b4d6e8f","event":"failed","seconds":170,"tests":185,"failedTests":[{"name":"a test that waits for a timer","file":"test/timer.test.ts"}]}
```

When only [some areas](tests.md#the-tests) of the tests ran, both lines have their names as `areas`, such as `["runner","step"]`, and `tests` is how many those had. A run of all the tests has no `areas`.

A line for a step that ended also has how many seconds it took, its Claude Code session, and what it cost in dollars. A `crashed` line has no cost when Claude Code ended with no result, as when it was killed, and no session either when it hadn't said yet which it was.
The cost is Claude Code's own estimate, which isn't what you pay on a subscription. After a watch is stopped in the middle of a step, the next cost can come out too low.

The `done` line of [a step that an older hive skipped](step-keys.md#the-keys-that-asked-for-services) has `skipped`, which is `true`, and no session and no cost, since no agent ran. hive writes no such line any more, and `hive log` still counts one as a run of the step, for no dollars.

The `done`, `needs-human` or `failed` line of [a step that gives its findings](step-keys.md#asking-a-step-for-its-findings) has `findings` when it gave any: one item for each, in the order given, with its `grade` and its `class`, as the step's prompt has them, and with `by`, who found it first, when the step said so. The default factory's review step gives one for each finding of its round, and one with the grade `Not met` for each Done when item that it found not met. Its `by` is `reviewer` for what the reviewer found in its own pass, and otherwise the reader that found it first: `defects`, `security` or `tests`. A line with none, a `crashed` or `killed` line, and lines from before hive kept them have no `findings`:

```json
{"time":"2026-12-21T10:02:11.000Z","card":"lab-12-a-card","run":"2026-12-21T09:01:40.000Z","step":"review","event":"done","next":"build","seconds":412,"cost":1.84,"session":"5f0c2a9e-7d1b-4c3a-9e8f-2b6d4a1c0e7f","findings":[{"grade":"Important","class":"missing error check","by":"defects"},{"grade":"Not met","class":"test not seen to fail","by":"reviewer"}]}
```

So `jq -c 'select(.findings)' .git/hive-log.jsonl` shows each such line.

To see how often each step ran, how long it took and what it cost, run `hive log` from any checkout of the repo, a card's worktree too. In the folder of a [space](spaces.md#spaces) with one repo, it sums up the log of that repo. With several, it sums up that of each, under a line with the repo's name and a colon, such as `api:`, in the order of the names, with a blank line between repos. A repo that can't be opened has the reason there instead, and `hive log` then exits with 1. When a link of the space can't be followed, or its `repos/` can't be read, `hive log` sums up none, says why and exits with 1. There, `hive log --repo web` does it for only the repo of that name, by its link in the space. For a repo, it prints a line for each step that has ended, the tests of a step such as `build/tests` among them, sorted by name, with every line of it that has a time:

```
build: 41 runs, 512 minutes, $63.10
build/tests: 77 runs, 230 minutes, 41 of them waiting, $0.00
plan: 40 runs, 118 minutes, $21.45
plan/score: 40 runs, 31 minutes, $3.60
pr: 36 runs, 74 minutes, $9.30
qa: 37 runs, 88 minutes, $14.76
review: 44 runs, 96 minutes, $18.02

Sent back from review to build: 6 times, on 5 cards
Sent back from pr to review: 2 times, on 2 cards
Sent back from qa to build: 1 time, on 1 card
Findings: 7, on 4 cards
  4 Important: missing error check
  2 Not met: test not seen to fail
  1 Minor: unclear name
  Found first by defects: 2 Important, on 2 cards
  Found first by reviewer: 2 Important, on 1 card
  Found first by reviewer: 2 Not met, on 2 cards
  Found first by tests: 1 Minor, on 1 card
Scores: 38, on 36 cards
  Plan quality: 31 of 38 passed, 82%, 29 of 36 in round 1
    under base 2431b93: 12 of 18 passed
    under base 9f0c2aa: 19 of 20 passed
  Judges that crashed: 2, on 2 cards
Asked the human: 9 times, on 7 cards
Test runs that failed: 14, on 8 cards
Flaky runs: 3, on 2 cards
```

The tests of a step say how many of their minutes they waited, in line for a machine or for their turn with no dispatcher, from the `waited` and the `turn` of the lines that have one. With neither on any of a step's lines, its line has no such part.

The lines after the steps count the times that a card was sent back to an earlier step, the findings that the steps logged, the scores that judges gave, the steps that ended `needs-human`, the runs of the tests that ended `failed`, and the flaky runs, each with how many cards they were on.

`Sent back from` has a line for each pair of steps where a card was sent back from the one to the other, whatever the factory calls its steps. A `done` line counts when the same run of the card first finished the step in `next` before it first finished the step that it leaves. So the way forward again after a send-back, such as from build to review, doesn't count. The largest count comes first, and those with the same count go by the names of the two steps, in the order of the alphabet. When no card was sent back, there is the one line `Sent back to an earlier step: 0 times, on 0 cards`. The log doesn't say which order a factory's steps have, so for a card that skipped steps at first and was sent to one of them later, as `Flow/fast` does in the default factory when pr sends a card to review, a later move forward can count too.

`Findings` counts every item of every line's `findings`, whatever its step, and the cards of those lines. Under it is a line for each kind, a kind being a grade with a class, compared with no regard to case and shown as it was first logged, with how many there were. The kinds go by count, largest first, and those with the same count by grade and then class, in the order of the alphabet. At most 10 are shown, and a last line such as `  and 3 more kinds` says how many more there are. A line with no `findings`, as an older hive wrote, counts as none, as does an item without a string `grade` and `class`. With no finding, the line is `Findings: 0`, with no kinds under it.

After the kinds comes a line for each finder and grade, from the findings' `by`, with how many findings it was first to find and on how many cards. Finders and grades are compared and shown as kinds are, and the lines go by finder and then grade, in the order of the alphabet. A card can be in several of these lines, so their cards don't add up. A finding with no `by`, or with one that is blank or isn't text, is in none of them, and still counts in the lines above. When no finding has a `by`, there are no such lines.

`Scores` counts [the scores that judges gave](#the-score-of-a-step), which are the `scored` lines, and the cards of those lines. With no score, there is no such line, nor any of those under it:

- **Each scorer has a line,** by its name, in the order of the alphabet with capitals first. It says how many of its scores passed, by their `passed`, that as a percentage, rounded, and how many of those with `round` 1 passed. Names that differ only in their capitals are two scorers. A line break or a tab in a name shows as a sign, such as `␊`. A scorer of several steps, or of several factories that have one of that name, has one line for all of them. A score from before hive kept the `round` counts, but not in round 1.
- **Under it is a line for each import commit that its scores were under,** from their `imports`, with the import file's name, the first 7 characters of the commit and how many of the scores under it passed. They go by the import file's name, and those of one file by which commit has a score of that scorer in the log first. So an older version of an imported factory usually comes above a newer one. It comes below when the scorer's first score under the newer one was logged before its first under the older one, such as when a card that started later was scored sooner. A score under two import files counts in a line of each, and one with no `imports` is in none.
- **`Judges that crashed` counts the `crashed` lines of judges,** which are in none of the lines above it. It is there only when there are both a score and such a judge. A judge that was killed isn't counted here.

In all of these lines, two runs of a card count as two cards, and a routine's runs of the tests count as runs but are on no card. With no flaky run, the last line is `Flaky runs: 0`. With no log yet, it says that nothing is logged. A line that it can't read, such as one cut off when the power went, is skipped, and a note at the end says how many were.

A flaky run is a run of all the tests that failed, and that a run of all of them that passed on the same `tree` followed, in the same run of the card, or by the same routine. So the code that failed passed unchanged, and the failure wasn't the card's own. Each such failure counts, so two failures and then a pass on the same tree are two. A run of only some areas doesn't count, on either side, since two of those may have run other tests. Nor does a run that was stopped, which has no line of how it ended, nor a line with no `tree`, as those from before hive kept it.

When a card's `hive test` of all the tests passes and so makes a flaky run, hive files each test that failed in it as a card, where `issues` in `hive.yaml` says, as it does [the pr step's cards](routines.md#where-the-pr-steps-cards-go) for a case that the change doesn't explain. When more than 3 failed, it makes one issue for all of them, as said below. Its case is the test's file and full name, such as `test/a.test.ts > a test`, so an open issue that hive made for the same case gets a comment in place of a second issue. A new issue gets the label of the pr step's cards too, which is `Flow/fast` in the default factory, where the tracker has it. In Linear it also gets the label of the repo's space, and the repo's own where the space has several, as [a routine's card](routines.md#where-a-routines-card-goes) does, so that the repo's watch [starts it from Todo](watching-the-cards.md#what-todo-starts). It gets each when the team or the whole workspace has it, and hive makes neither here. It gets neither when the repo is in no space or in more than one, nor when hive can't read your spaces, which `hive test` then says on stderr, with why. No watch starts an issue without the labels that it needs, until you give it those. A comment changes no labels. The card names the case, the card, the step and the commit of the last run that it failed in, and that the same code passed in a later run, and no folder or machine. That `hive test` prints the issue's link on stderr. With no `issues`, or when the failed run named no test, it files nothing. When filing fails, as with no network, it says why once, and `hive test` ends as the tests did.

Many tests that fail at once likely have one cause, such as a machine that was too busy. So when the failed runs that the pass makes flaky name more than 3 different cases between them, hive makes one issue in all, `Find why 40 tests failed at once and then passed on the same code`, with the same labels. An open issue for one of the cases gets no comment then.

- **The issue names** the card, the cases, the commit, and for each failed run and the one that passed, the step and how many seconds it took without its wait for a machine, or for its turn when it had no dispatcher. The wait of a run in shards is the shortest wait of a shard. The issue lists the first 100 cases, and then says how many more there are. It says of each failed run whether it went through the dispatcher or had none, and when its line in the log names no failed test, that too. It names no machine or folder.
- **While that issue is open, the next such run is a comment on it,** also when other tests failed, or those of another card of the repo. hive finds it by its last line, such as `Made by hive for a run that failed many tests, in the repo api.`, so leave that there, on a line of its own. Once the issue is closed, hive makes a new one.

To list the tests that failed in runs of all the tests whose `tree` also passed a run of all of them, with how many times each did, most first, run this. These tests are likely flaky:

```sh
jq -rs 'map(select(.tree and (.areas | not) and (.event == "failed" or .event == "passed"))) | group_by(.tree)[] | select(any(.event == "passed")) | .[] | select(.event == "failed") | .failedTests[]? | "\(.file // "?") \(.name)"' "$(git rev-parse --git-common-dir)/hive-log.jsonl" | sort | uniq -c | sort -rn
```

## The runs that a narrow run would have missed

`hive log --missed` counts how often a card's run of some areas of the tests failed only in tests that a run of the changed files' own tests would have missed. So it helps you decide whether a card's last run can be narrower. Run it from any checkout of the repo, or in the folder of a [space](spaces.md#spaces) with one repo. In the folder of a space with several, it refuses and says why. With [no days given](#only-the-runs-of-some-days), it goes over the whole log:

```
Runs of some areas of the tests, by cards: 812
  Failed: 407, on 96 cards
  Failed only outside the changed files' own tests: 23, on 17 cards
  Can't be judged: 31, on 12 cards

Failed only outside the changed files' own tests:
  lab-12-a-card, 1895e61: test/docs.test.ts, test/watch/close.test.ts

Can't be judged:
  lab-9-another, 9c1e3f0: its tree is gone from git
```

Each list has a line for each run, in the log's order, with the card, the first 7 characters of the commit, or `no commit`, and then the test files that failed, or why it can't be judged. A list with no run isn't there. As in `hive log`, two runs of a card count as two cards, and a note at the end says how many lines of the log couldn't be read.

- **Which runs count.** Those that have `areas`, that a card's step made, and that ended as `passed` or `failed`. A routine's runs, runs of all the tests and runs that were stopped don't. The log doesn't say whether `hive test --changed` picked the areas or the agent named them, so both count.
- **What a run had changed.** The files that differ between its `tree` and the commit where its `commit` left origin's default branch. So changes that weren't committed count too, as they do for `hive test --changed`.
- **A changed file's own tests.** The area that the file has [when a pick is narrowed](tests.md#when-the-pick-is-more-than-half-of-the-suite): `test/<folder>/` for a file in `src/<folder>/`, the file itself for a test file, `test/cli.test.ts` for `src/cli.ts` and the files in `src/cli/`, and so on. hive takes that area as there, whether or not today's checkout has it. A file with no area of its own, such as one at the root of `src/`, adds none.
- **When a run is missed.** When each test that failed has a file, and none of these is in the own tests of a changed file. One failed file in those is enough for the run not to be, since a narrow run would have failed too.
- **The areas that always run aren't own ones.** `hive test --changed` runs those of the `always:` list of `test/changed.yaml` beside the own ones when it narrows a pick. The count leaves them out. So a listed run with a failed file in one of them, such as `test/docs.test.ts`, would have failed in a narrowed `hive test --changed` too.

A failed run that can't be judged is in none of the missed ones. The first of these that holds is why:

| Why | When |
|---|---|
| `its line has no tree` | The line is from before hive kept the `tree`, or git couldn't make it |
| `its line names no failed test` | It has no `failedTests` |
| `its commit is gone from git` | The repo no longer has the commit, or the line has none |
| `its tree is gone from git` | The repo no longer has the tree |
| `its commit was merged as it is into the default branch` | A merge commit took it in, so git no longer shows where it left the default branch. A squash or a rebase makes new commits, so it doesn't cause this |
| `git can't compare its tree: …` | git failed at it, such as on a commit or a tree that is there but damaged, and what follows is what git said. Or git finds no commit that the run's commit and the default branch have in common, as when the default branch's history was replaced, and hive says that instead |
| `a test that failed has no file in the log` | None of the files that the line has is in the own tests of a changed file, and the test with no file may be |

When a run had changes that weren't committed, a commit holds its tree only if just that content was committed later. In time, git clears away a tree that no commit holds. That leaves old runs that can't be judged, so run the command again now and then rather than once late.

Later runs show fewer misses than a wide pick would. Since LAB-1955, on `main` from 26 December 2026, 03:24 UTC, `hive test --changed` narrows a pick of more than half of the suite already, so such a run leaves out the tests that it could have failed in outside the own ones.

When a failed run gets as far as its changed files, hive asks origin for its default branch, once. With no origin, or when it can't be asked, the command says so and exits with 1. It does so too when the log is there and can't be read.

### Only the runs of some days

Give a first day, and maybe a last one, to count only the runs that ended on those days. So you can count the days before a change to what `hive test --changed` picks and those after it, and compare the two:

```sh
hive log --missed 2026-12-21              # that day and later
hive log --missed 2026-12-21 2026-12-25   # from the first day to the last, both included
```

The first line then says which days:

```
Runs of some areas of the tests, by cards, since 2026-12-21: 812
Runs of some areas of the tests, by cards, from 2026-12-21 to 2026-12-25: 640
```

The days are in UTC, as the log's times are, so a run late in your evening can be of another day than on your clock. A run is of the day in the `time` of its `passed` or `failed` line, which is when it ended. With days given, a run whose line has no such time doesn't count. The note on lines that couldn't be read is still of the whole log.

A day that isn't a real date written like `2026-12-21`, or a last day before the first, is refused with exit 1, and nothing is counted.

## The score of a step

When [a scorer of the factory](the-factory-spec.md#scorers) names a step in its `stages`, or the step's worker in its `workers`, a judge grades the step each time that it ends `done`. For one with `scopeMode: task`, a judge grades the whole card each time that it reaches its end. The judge has two lines, whose step is the step's name with `/score` after it, such as `plan/score`. For a whole card, that is the step that led to the end, such as `pr/score`:

```json
{"time":"2026-12-24T09:20:11.000Z","card":"lab-12-a-card","run":"2026-12-24T09:01:40.000Z","step":"plan/score","scorer":"Plan quality","scope":"stage","round":1,"factory":"default","imports":{"base":"2431b934c0de5f7a8b9e1d3c6a4f2b0e7d5c9a81"},"event":"started"}
{"time":"2026-12-24T09:20:59.000Z","card":"lab-12-a-card","run":"2026-12-24T09:01:40.000Z","step":"plan/score","scorer":"Plan quality","scope":"stage","round":1,"factory":"default","imports":{"base":"2431b934c0de5f7a8b9e1d3c6a4f2b0e7d5c9a81"},"event":"scored","label":"approve","score":1,"passing":0.8,"passed":true,"seconds":48,"cost":0.09,"session":"0b7e4c1d-52aa-4f0e-8c37-d9a6f1e2b345"}
```

Each line has these:

- **`scorer`** is the scorer's `name`.
- **`scope`** is `stage` when the judge grades a run of a step, also for a scorer with `workers`, and `task` when it grades the whole card.
- **`round`** counts from 1. For a step, it is how many times the step has handed off on this card, also when it asked you something or failed. So a step that was sent back and ran again has 1 and then 2. For a whole card, it is how many times the card has reached its end.
- **`factory`** is the name of the factory's own folder.
- **`imports`** has the full SHA of the commit that each of the factory's import files named as the card started, by the file's name without its ending. The card stays with those, also when a file names another commit since, so the scores before and after such a change can be told apart. A sub-issue, and what a merge starts, has those of the card that led to it. There is no `imports` when the factory had no import file, or when the card, or the one that led to it, started before hive kept them.

The second line ends in one of these ways:

| Event | Meaning |
|---|---|
| `scored` | The judge gave `label`, one of the scorer's labels, whose score is `score`. `passing` is the scorer's `passingScore`, and `passed` says whether the score is at or above it |
| `crashed` | The judge's session failed, gave no answer, or gave a label that the scorer doesn't have, and `why` says which. It has `limit` and `resets`, or `code` and `path`, as a step's line does. The line has no label and no score, the judge isn't tried again, and the card goes on |
| `killed` | The judge was stopped, by `hive stop`, by Ctrl-C, or as hive was killed. Unlike a step, a judge has this line also when you stopped it. It isn't run again when the card goes on, since its step stays done |

The line doesn't say why the judge chose its label. `hive run` prints that as the judge ends, as in `Plan quality gives plan the label approve: It names who it is for.`

`hive log` sums up the judges of a step in a line of their own, such as `plan/score: 12 runs, 9 minutes, $1.08`, with those that crashed or were stopped. The judges of whole cards count in the line of the step that led to the end. Their time and cost aren't in the line of the step. It also says how many scores of each scorer passed, under `Scores`, as [the log](#the-log) shows. What Herdr shows of a card, such as its cost and its timeline, leaves its judges out too.

## Judging the review's readers

The three readers that [the default factory](the-default-factory.md#the-default-factory)'s review step starts are on trial for 20 cards. After those, three numbers from the log say whether they are worth keeping: on how many of the cards a reader found a fault that the reviewer hadn't, and the median cost of a card's review with the readers and before them.

First set two times, in UTC: `readers`, when your hive began to run with the readers, and `trial`, when it began to log who found each finding first. Each is when the checkout of hive that you run took in the change, which can be later than its merge. In that checkout, `TZ=UTC git reflog --date=iso-local main` lists when `main` moved, and to what. For `readers`, give that time itself. For `trial`, a card that a hive was running at that time went on with the older code until it stopped, such as to ask you something or with its pull request open, so give a time by which each such card had stopped. Then run this, with your own times, in the shell that you run the commands below in:

```sh
readers=2026-12-21T22:00:00Z
trial=2026-12-22T22:00:00Z
```

Run each command from any checkout of the repo whose cards you judge.

**On how many cards a reader alone found a Critical or Important fault.** This prints, such as `5 of 20`, on how many of the trial's cards a reader was first to find one, and how many cards the trial has so far. The reviewer has confirmed each finding in the log, and one that it found in its own pass too has `reviewer` as its `by`, so it doesn't count here. A card counts once, however many such findings and rounds of review it has:

```sh
jq -nrR --arg trial "${trial:?}" '[inputs | fromjson? | objects | select(.step == "review")] | group_by([.card, .run]) | map(select(any(.event | IN("done", "needs-human", "failed")))) | sort_by(.[0].time) | map(select(.[0].time >= $trial))[:20] | "\(map(select(any(.[].findings[]? | objects; (.by | IN("defects", "security", "tests")) and (.grade | IN("Critical", "Important"))))) | length) of \(length)"' "$(git rev-parse --git-common-dir)/hive-log.jsonl"
```

**The median cost of a card's review in the trial.** It prints the cost and the number of cards, such as `$4.1 over 20 cards`:

```sh
jq -nrR --arg trial "${trial:?}" '[inputs | fromjson? | objects | select(.step == "review")] | group_by([.card, .run]) | map(select(any(.event | IN("done", "needs-human", "failed")))) | sort_by(.[0].time) | map(select(.[0].time >= $trial))[:20] | map(map(.cost // 0) | add) | sort | if length == 0 then "no cards yet" else "$\((.[(length - 1) / 2 | floor] + .[length / 2 | floor]) * 50 | round / 100) over \(length) cards" end' "$(git rev-parse --git-common-dir)/hive-log.jsonl"
```

**The median cost of a card's review before the readers.** It prints the same for the 20 cards before them:

```sh
jq -nrR --arg readers "${readers:?}" '[inputs | fromjson? | objects | select(.step == "review")] | group_by([.card, .run]) | map(select(any(.event | IN("done", "needs-human", "failed")))) | sort_by(.[0].time) | map(select(.[-1].time < $readers))[-20:] | map(map(.cost // 0) | add) | sort | if length == 0 then "no cards" else "$\((.[(length - 1) / 2 | floor] + .[length / 2 | floor]) * 50 | round / 100) over \(length) cards" end' "$(git rev-parse --git-common-dir)/hive-log.jsonl"
```

What the commands count:

- **A card is one run of it,** and counts once a review of it has ended `done`, `needs-human` or `failed`. Cards go in the order in which their first review started. Wait until the trial's 20 cards have merged, since a card can still get another round.
- **A card's cost is that of all its rounds of review together,** since a round that the readers bring about is part of what they cost.
- **The trial is the first 20 cards whose first review started after the second of `trial`,** with or without findings. The command compares the times as text, and those in the log have milliseconds, so a review that started within that second is left out.
- **The 20 before are the last 20 whose reviews had all ended before `readers`, or within its second,** by the same comparison. A card with a review between the two times is on neither side, since it can have the readers' cost with no `by` in its findings.

Then judge by these:

| Result | When | What to do |
|---|---|---|
| It worked | Readers alone found a confirmed Critical or Important fault on at least 4 of the 20 cards, and the median cost is at most twice that of the 20 before | Keep the readers |
| It failed | They found one on 1 card or none, whatever the cost | Take the readers out |
| In between | Anything else, such as 2 or 3 cards, or 4 or more at over twice the cost | Run 20 more cards, and judge again |

After 20 more, `[:20]` in the first two commands becomes `[20:40]`, for those cards alone.
