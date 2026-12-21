# The log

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

Tests have the step that ran them as their step, such as `build/tests`, and end as `passed` or `failed`. Their time is part of that step's time too. When they report how far they are, `tests` says how many there were. Their line as they end has `cpu`, the processor seconds that they took, with all that they started, when that is known. A run that went through [the dispatcher](tests.md#taking-turns-with-the-tests) also has `waited`, how many whole seconds it waited in line for a machine, which is 0 when one took it at once. A run with no dispatcher never waits, so it has no `waited`. Their `seconds` is the whole time, the wait in line included. Lines from before hive kept these don't have them.

A [routine](routines.md#routines)'s runs of the tests are there too, beside those of the cards. They have no card and no `run`, and their step is the routine's name with `/tests` after it:

```json
{"time":"2026-12-15T09:12:41.000Z","step":"flaky-tests/tests","commit":"1895e6191c2f35ee86f96823770ed2261b6c9eb9","event":"passed","seconds":48,"tests":185,"waited":3,"cpu":161.42}
```

Both lines of a run of the tests have `commit`, the full hash of the commit that the checkout was on as the run started. They also have `uncommitted`, which is `true`, when the checkout had changes then that weren't committed, so that the tests ran on other code than the commit's. A new file is such a change, and a file that git ignores isn't. Lines from before hive kept these have neither.

Both lines also have `tree`, the hash of the git tree of all that the checkout had as the run started: its commit, with the changes that weren't committed and the new files, but not the files that git ignores. It is the tree that a commit of all of that would have, so two runs on the same content have the same `tree`, whether it was committed or not. hive makes it in a copy of the checkout's index, which leaves the checkout's own index and files alone. Lines from before hive kept it have none, and so does a line where git couldn't make it.

The `failed` line of a run has `failedTests` when the tests report which failed, as [the tests](tests.md#the-tests) can. Each has the test's full `name`, as hive prints it at the end of a run that failed, and its `file` from the repo's root, when the report has it on the first line below the test's, with its line number, which `failedTests` leaves out:

```json
{"time":"2026-12-21T09:14:02.000Z","card":"lab-12-a-card","run":"2026-12-21T09:01:40.000Z","step":"build/tests","commit":"1895e6191c2f35ee86f96823770ed2261b6c9eb9","uncommitted":true,"tree":"9c1e3f0a7d2b5e8c4f6a1b3d5e7f9a0c2b4d6e8f","event":"failed","seconds":170,"tests":185,"failedTests":[{"name":"a test that waits for a timer","file":"test/timer.test.ts"}]}
```

When only [some areas](tests.md#the-tests) of the tests ran, both lines have their names as `areas`, such as `["runner","step"]`, and `tests` is how many those had. A run of all the tests has no `areas`.

A line for a step that ended also has how many seconds it took, its Claude Code session, and what it cost in dollars.
The cost is Claude Code's own estimate, which isn't what you pay on a subscription. After a watch is stopped in the middle of a step, the next cost can come out too low.

The `done`, `needs-human` or `failed` line of [a step that gives its findings](step-keys.md#asking-a-step-for-its-findings) has `findings` when it gave any: one item for each, in the order given, with its `grade` and its `class`, as the step's prompt has them. The default factory's review step gives one for each finding of its round, and one with the grade `Not met` for each Done when item that it found not met. A line with none, a `crashed` or `killed` line, and lines from before hive kept them have no `findings`:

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

When a card's `hive test` of all the tests passes and so makes a flaky run, hive files each test that failed in it as a card, where `issues` in `hive.yaml` says, as it does [the pr step's cards](routines.md#where-the-pr-steps-cards-go) for a case that the change doesn't explain. Its case is the test's file and full name, such as `test/a.test.ts > a test`, so an open issue that hive made for the same case gets a comment in place of a second issue. A new issue gets the label of the pr step's cards too, which is `Flow/fast` in the default factory, where the tracker has it, but hive doesn't start its card. The card names the case, the step and the card, the commit, and that the same code passed in the next run, and no folder or machine. That `hive test` prints the issue's link on stderr. With no `issues`, or when the failed run named no test, it files nothing. When filing fails, as with no network, it says why once, and `hive test` ends as the tests did.

To list the tests that failed in runs of all the tests whose `tree` also passed a run of all of them, with how many times each did, most first, run this. These tests are likely flaky:

```sh
jq -rs 'map(select(.tree and (.areas | not) and (.event == "failed" or .event == "passed"))) | group_by(.tree)[] | select(any(.event == "passed")) | .[] | select(.event == "failed") | .failedTests[]? | "\(.file // "?") \(.name)"' "$(git rev-parse --git-common-dir)/hive-log.jsonl" | sort | uniq -c | sort -rn
```
