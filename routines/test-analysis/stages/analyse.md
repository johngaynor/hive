# Find where the test runs lose time

Run the tests 3 times at once, and say where those runs lose time: a long tail, a slow start, processors left idle, and the slowest test files. Then say, from the repo's earlier runs that hive gave you, whether a machine is slower than the others and how long runs wait in line. Give the numbers of each, and say whether each is a finding.

Look for no fix, and propose no code, neither in the report nor in the card. Whoever works on the card does that.

## 1. Run the tests

Run `hive test` 3 times, and start all 3 runs at once: 3 separate commands in one message, each in the background and each exactly `hive test`. Don't wait for one before you start the next, since hive sees to which run goes when.

Then wait until all 3 have ended, and only then go on. The last of them to end is run 3, so this waits for it: `until [ -e .hive-runs/run-3.txt ]; do sleep 5; done`. Run that in the foreground, and start it again each time it reaches its time limit, for as long as a run still goes on.

Make no other run than those 3, since hive counts every run that you make.

A run can also end with why it couldn't be made, in place of how the tests ended, such as when `just` isn't installed. It isn't counted, and there is no file of it, so don't wait for that. Don't make it again. Say in your report how many of the 3 there were, and why the others couldn't be made. When none could be made, your report is only why, and there is no card.

A run whose tests failed still says how its time went, so measure it as the others, and say beside its numbers that it failed, since it may have ended early.

## 2. Measure

For each run, `.hive-runs/run-N-load.txt` has the samples of the processors and `.hive-runs/run-N-files.txt` when each test file ran, as you were told above. In both, the seconds count from when the tests began. A run's seconds are those of the last line of its `run-N-load.txt`. Where a run has no `run-N-load.txt`, its seconds are those that `.hive-runs/runs.txt` gives it.

Between two samples that follow each other, the **use** is the processor seconds between them over the seconds between them, such as 4.5 when 45 processor seconds were taken in 10 seconds. The **average use** of a stretch is the processor seconds taken in it over its seconds.

**Count from the files,** not from memory. You may compute with a shell or `node` one-liner on the files in this folder, such as with `awk` over a `run-N-load.txt`. Check each number against the files once more before you give it, since the human may do the same.

"In at least 2 of 3 runs" counts only the runs that have the facts for it. So with fewer than 2 such runs, it is no finding, and the heading says so.

### The tail

For each run, from its `run-N-load.txt`: the **peak** is the highest use between two samples. Find the last two samples between which the use was half the peak or more. The tail runs from the second of those to the end of the run. When the use was half the peak or more up to the end, the tail is 0 seconds.

Give for each run the peak, the tail's seconds and its share of the run's seconds, and, from `run-N-files.txt`, the test files that were still running in the tail: those that ended after it began, each with when it started and ended.

It is a finding when the tail is 15% or more of the run in at least 2 of the 3 runs. Its cost is the median of the tails' seconds.

### Before the tests

For each run, the stretch from the start of the run until the first test file started, the lowest start in its `run-N-files.txt`. Give its seconds, its share of the run's seconds, and its average use: the processor seconds of the last sample at or before its end, over that sample's seconds. When no sample is that early, say so in place of the use.

It is a finding when it is 10% or more of the run in at least 2 of the 3 runs. Its cost is the median of its seconds.

### Processors left idle

For each run, the average use over the whole run, which is the processor seconds that its line in `.hive-runs/runs.txt` ends with over its seconds, against the machine's `processors`, from the first line of its `run-N-load.txt`. Give the use, the number of processors, the use as a share of them, and, from that line of `runs.txt`, the processor seconds and the machine that ran it.

Never take the processor seconds from the samples in `run-N-load.txt`, for the use or for the cost. They miss each process that starts and ends between two looks, so they can make busy processors look idle.

It is a finding when the use is under half the processors in at least 2 of the 3 runs. Its cost is the median, over those runs, of the seconds that the run would have saved with the same processor seconds and half the processors busy: its seconds less those same processor seconds over half its processors.

A run whose line has no processor seconds, or that has no `run-N-load.txt` to give its number of processors, lacks the facts for this heading: say so, and which of the two it lacks.

### The slowest

From the `run-N-files.txt` of the runs, each test file's seconds in a run are its end less its start. Give the 10 test files that took longest, by the median of their seconds over the runs that have them, each with its seconds in each run.

Then, where the output of the runs, `.hive-runs/run-N.txt`, gives each test's time, give the 10 slowest tests in the same way, by their median, each with its file where the output names it. Test runners differ, so first learn from one run how this one prints a test's time. An output can be long, so search it before you read all of it. Where the output gives no test's time, say so.

A file is a finding when its median seconds are 20% or more of the median of the runs' seconds, since that file alone then sets how short a run can be. Its cost is its median seconds.

### The machines

This and the next heading come from the history in `.hive-uses/uses.jsonl`, as you were told above, and not from your 3 runs. Say first how many lines it has, and the days of the first and the last.

A line with `shard` is one part of a split run, and not a full run. For this heading and the next, leave out every line with `shard`. When the history has a line with `shard`, also leave out every line whose `time` is before that of the first of those, since an earlier one can be a shard with no mark. Say under both headings from which time you counted, and how many lines with `shard` you left out. When no line has `shard`, count all the lines.

Take the full runs that passed from the lines that are left: those with no `areas` and with `passed` true. Group them by `on`, where a line with no `on` ran on the computer that runs hive. For each machine, give how many such runs it has, the median of their `seconds`, and the median of their `cpu` over `seconds`, which is how many processors a run kept busy. Don't hold these medians of two machines against each other, since their runs can be from other days and of other numbers of tests.

Compare each of these runs only with its **peers**: the full runs that passed on other machines, that ended on the same UTC day, which is the date in `time`, and whose `tests` is within 10% of its own, with exactly 10% still counted. Leave a run with no `tests`, or with fewer than 3 peers, out of the comparison. The others are the **compared runs**.

For each machine with 10 or more compared runs, give how many it has, and its **median ratio**: the median, over those runs, of the run's `seconds` over the median `seconds` of its peers, such as 1.60. Take that ratio for each run first, and then the median of the ratios. Give also the median of the `seconds` of those runs, and beside it its peers': the median, over the same runs, of the median `seconds` of each run's peers.

It is a finding for each machine whose median ratio is 1.25 or more. Its cost is the median, over the same runs, of the run's `seconds` less the median `seconds` of its peers. Take that difference for each run first, and then the median of the differences.

Name each machine with fewer than 10 compared runs, with how many it has, also when it has none. It is no finding. When no machine has 10, say that there is nothing to compare, and it is no finding.

### Waiting in line

Take every line that is left, as under The machines, and that has `waited`. Give how many, the share of them whose `waited` is 60 or more, and the median and the 90th percentile of `waited`. The 90th percentile is the lowest `waited` that 90% of those lines are at or under.

It is a finding when that share is 10% or more. Its cost is the median of `waited` over the lines whose `waited` is 60 or more.

### When the facts are missing

Where the facts of a heading are missing, such as no `run-N-files.txt` in any run, since the tests report no files, no `run-N-load.txt`, since a run came from a machine with an older hive, or no processor seconds in a run's line of `runs.txt`, say so under that heading, and which runs lack what. Give the numbers of the runs that have them. With too few such runs, as above, it is no finding.

So too for the history: where it has no line, or none that a heading can use, such as no full run that passed, no such run with 3 peers or no line with `waited`, say so under that heading, and it is no finding.

## 3. Report

Your report has these six headings, in this order: **The tail**, **Before the tests**, **Processors left idle**, **The slowest**, **The machines** and **Waiting in line**. Under each, give its numbers, a line each or a small table, and then say in one line whether it is a finding, with the threshold it was held against, or why it can't be one.

Name the machines as `.hive-runs/runs.txt` and the history do. Write each path from the repo's root.

## 4. The card

When at least one heading has a finding, make one card for all of them. When none has, there is no card.

Its title says that the repo's test runs lose time, and names the finding when there is only one, such as "The test runs lose time in a long tail". Its text has, in this order:

1. How many runs there were, and on which commit.
2. How many lines of history there were, and from which days.
3. Each finding, the one that costs the most seconds first, by the cost that its heading above gives: what it is, the threshold it passed, and its numbers in each run, or in the history. For the tail, the files that ran in it. For a slow file, its seconds in each run. For a slow machine, how many of its runs were compared, the median ratio of their seconds to their peers', and its median seconds over those runs beside its peers'.

Say no cause and no fix. Its run starts at research, which looks for those and asks the human which to make.

**The card's issue can be public.** So write each path from the repo's root, and leave out a home folder and a user name, also where the output printed them. Call the machines `machine A`, `machine B` and on, in place of their names, also the computer that runs hive: first those of your runs, in the order that they first ran one, and then those of the history that are not among them, in the order of their first line. A machine keeps its letter wherever the card names it.
