# Find the flaky tests

Run the tests many times, and say which of them passed in some of the runs and failed in others, how often each failed, and what it printed.

Don't look for the cause of a failure, and give none, neither in the report nor in the card. Whoever works on the card does that.

## 1. Run the tests

Run `hive test` 10 times, and start all 10 runs at once: 10 separate commands in one message, each in the background and each exactly `hive test`. Don't wait for one before you start the next, since hive sees to which run goes when. A run that fails is what you look for, so let the others go on.

Then wait until all 10 have ended, and only then go on. The last of them to end is run 10, so this waits for it: `until [ -e .hive-runs/run-10.txt ]; do sleep 5; done`. Run that in the foreground, and start it again each time it reaches its time limit, for as long as a run still goes on.

Make no more runs than those 10, since hive counts every run that you make.

A run can also end with why it couldn't be made, in place of how the tests ended, such as when `just` isn't installed. It isn't counted, and there is no file of it, so don't wait for that. Don't make it again. Say in your report how many of the 10 there were, and why the others couldn't be made. When none could be made, your report is only why, and there is no card.

## 2. Find what failed

Look for the failures in the output of every run, also of those that passed, since a test runner may try a failed test again and say so. Test runners differ, so first learn from one run how this one marks a test that failed. An output can be long, so search it before you read all of it.

For each test that failed in any run, list the runs that it failed in, and the machine of each, which `.hive-runs/runs.txt` says. Then sort it:

- **On one machine only:** it failed in every run on one machine, of which there were at least two, and passed in every run on the others. That machine is the likely reason, so it isn't flaky.
- **Flaky:** it failed in some runs in any other way, and passed in at least one other, or passed when it was tried again in the same run.
- **Failing:** it failed in every run. It isn't flaky, so never call it that, also when its message differs a little each time.
- **Not known:** it failed in every run that got to it, and others ended before it ran. Say so, and don't call it flaky.

A run can also fail with no test that failed, such as when setting up failed, a process crashed, or it was ended since it hung. Sort and report that in the same way, with what went wrong in place of the test's name.

**Count from the files that hive keeps of the runs,** not from memory. Check each number against them once more before you give it, since the human may do the same.

## 3. Report

Put the flaky test that failed most often first. Each has:

1. A heading with the test's name, as the test runner prints it, and its file.
2. How often it failed, in how many of all the runs and in which ones, by their numbers, with the machine of each when the runs were on more than one.
3. The line that says what went wrong. Where that differs between the runs, give each.

After the flaky tests, list those that fail on one machine only, with the name of that machine, then those that fail in every run, and then those that are not known, each with what went wrong in a line or two.

When no test is flaky, say so in the first line. When the tests fail in every run in the same way, that line says that they fail in every run, and which. When every run passed and nothing was tried again, that one line is the whole report.

## 4. The card

When at least one test is flaky, make one card for all of them. When none is, there is no card, also when some tests fail in every run or on one machine only.

Its title says that there are flaky tests to fix, and names the test when there is only one. Its text has, in this order:

1. How many runs there were, and on which commit.
2. Each flaky test, the one that failed most often first: its name and file, in how many of the runs it failed, such as 3 of 10, and what the failure printed, in a code block.
3. Apart from those, under a heading that says that they are failing and not flaky, each test that failed in every run, with what went wrong in a line or two. Those that failed on one machine only go under a heading that says just that, and not which machine. Those that are not known go under a heading of their own. Leave out a heading with nothing under it.

**Shorten what a failure printed,** but keep what someone needs to look for the cause with nothing else to go by: the message, what was expected and what came, and the lines of the stack that are in the repo. Where the failure differs between the runs, give each kind once.

**The card's issue can be public.** So write each path from the repo's root, and leave out a home folder, a user name and the name of a machine, also where a failure printed them.
