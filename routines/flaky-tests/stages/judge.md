# Find the flaky tests

Run the tests many times, and say which of them passed in some of the runs and failed in others, how often each failed, and what it printed.

Don't look for the cause of a failure, and give none, neither in the report nor in the card. Whoever works on the card does that.

## 1. Run the tests

Run `hive test` 10 times, one run after another. Start each run only once the one before has ended, and never in the background. Go on when a run fails, since that is what you look for, and make all of the runs, also when the first ones all pass or all fail.

Make no more runs than that, since hive counts every run that you make.

When `hive test` says that it can't run the tests, such as when `just` isn't installed, make no more runs. Your report then is only why they can't be run, and there is no card.

## 2. Find what failed

Look for the failures in the output of every run, also of those that passed, since a test runner may try a failed test again and say so. Test runners differ, so first learn from one run how this one marks a test that failed. An output can be long, so search it before you read all of it.

For each test that failed in any run, list the runs that it failed in. Then sort it:

- **Flaky:** it failed in some runs, and passed in at least one other, or passed when it was tried again in the same run.
- **Failing:** it failed in every run. It isn't flaky, so never call it that, also when its message differs a little each time.
- **Not known:** it failed in every run that got to it, and others ended before it ran. Say so, and don't call it flaky.

A run can also fail with no test that failed, such as when setting up failed, a process crashed, or it was ended since it hung. Sort and report that in the same way, with what went wrong in place of the test's name.

**Count from the files that hive keeps of the runs,** not from memory. Check each number against them once more before you give it, since the human may do the same.

## 3. Report

Put the flaky test that failed most often first. Each has:

1. A heading with the test's name, as the test runner prints it, and its file.
2. How often it failed, in how many of all the runs and in which ones, by their numbers.
3. The line that says what went wrong. Where that differs between the runs, give each.

After the flaky tests, list those that fail in every run, and then those that are not known, each with what went wrong in a line or two.

When no test is flaky, say so in the first line. When the tests fail in every run in the same way, that line says that they fail in every run, and which. When every run passed and nothing was tried again, that one line is the whole report.

## 4. The card

When at least one test is flaky, make one card for all of them. When none is, there is no card, also when some tests fail in every run.

Its title says that there are flaky tests to fix, and names the test when there is only one. Its text has, in this order:

1. How many runs you made, and on which commit.
2. Each flaky test, the one that failed most often first: its name and file, in how many of the runs it failed, such as 3 of 10, and what the failure printed, in a code block.
3. Apart from those, under a heading that says that they are failing and not flaky, each test that failed in every run, with what went wrong in a line or two. Those that are not known go under a heading of their own. Leave out a heading with nothing under it.

**Shorten what a failure printed,** but keep what someone needs to look for the cause with nothing else to go by: the message, what was expected and what came, and the lines of the stack that are in the repo. Where the failure differs between the runs, give each kind once.

**The card's issue can be public.** So write each path from the repo's root, and leave out a home folder, a user name and the name of a machine, also where a failure printed them.
