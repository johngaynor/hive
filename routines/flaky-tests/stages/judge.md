# Find the flaky tests

Run the tests many times, and say which of them passed in some of the runs and failed in others, how often each failed, and the likely cause of each.

## 1. Run the tests

Run `hive test` 10 times, one run after another. Start each run only once the one before has ended, and never in the background. Go on when a run fails, since that is what you look for, and make all of the runs, also when the first ones all pass or all fail.

Make no more runs than that, also not later to settle a cause, since hive counts every run that you make.

When `hive test` says that it can't run the tests, such as when `just` isn't installed, make no more runs. Your report then is only why they can't be run.

## 2. Find what failed

Look for the failures in the output of every run, also of those that passed, since a test runner may try a failed test again and say so. Test runners differ, so first learn from one run how this one marks a test that failed. An output can be long, so search it before you read all of it.

For each test that failed in any run, list the runs that it failed in. Then sort it:

- **Flaky:** it failed in some runs, and passed in at least one other, or passed when it was tried again in the same run.
- **Failing:** it failed in every run. It isn't flaky, so never call it that, also when its message differs a little each time.
- **Not known:** it failed in every run that got to it, and others ended before it ran. Say so, and don't call it flaky.

A run can also fail with no test that failed, such as when setting up failed, a process crashed, or it was ended since it hung. Report that in the same way, with what went wrong in place of the test's name.

**Count from the files that hive keeps of the runs,** not from memory. Check each number against them once more before you give it, since the human may do the same.

## 3. Find the likely cause

For each flaky test, read its failures, the test, what it sets up and cleans away, and the code that it tests. Compare a run where it failed with one where it passed. These are the usual causes:

- **Time:** a fixed wait or time limit that a busy machine goes past, a timer, or a date or time zone.
- **Something shared:** a port, a file, a folder, a database, an environment variable or a global that another test uses too, often at the same time.
- **Order:** it passes only after another test, or only before it.
- **A race:** it looks at a result before that is there, or misses an `await`.
- **Chance:** random data, or the order of a set, of keys or of the files in a folder.
- **Something outside the repo:** the network, or another service.
- **What an earlier run left behind:** the runs were made one after another in the same folder, so look at which of them failed. When the first passed and all after it failed, or the other way round, this is likely.

The fault may be in the code that is tested, not in the test. Say so when it is, since that bug reaches users too.

Give the cause that fits the evidence best, and name that evidence: the message, and the file and line. Say how sure you are. When nothing that you can read tells the cause, say that, and what would show it, rather than make one up.

## 4. Report

Put the test that failed most often first. Where several tests fail from the same cause, make them one finding, with a count for each test. A finding has:

1. A heading with the test's name, as the test runner prints it, and its file.
2. How often it failed, in how many of all the runs and in which ones, by their numbers, and the line that says what went wrong.
3. The likely cause, with the evidence.
4. Text for a card that would fix it.

After the flaky tests, list those that fail in every run, each with what went wrong in a line or two. They get no text for a card.

When no test is flaky, say so in the first line. When the tests fail in every run in the same way, that line says that they fail in every run, and which. When every run passed and nothing was tried again, that one line is the whole report.

### The text for a card

An agent that has seen neither your report nor the output of the runs fixes the test from this text alone. The human copies it into `hive run <factory> "<text>"`. So:

- **Put it in a code block of its own,** and nothing else in that block.
- **Its first line is a short title** that says what to fix, with no test run or number in it. Leave a blank line after it.
- **Then say what is wrong:** the test and its file, how often it failed and on which commit, what the failure said, the likely cause with the files and lines, and how sure that is.
- **End with what is to be true once it is fixed:** that the test no longer depends on the cause, and still checks what it checks now. It is never fixed by trying it again, skipping it or only waiting longer.
- **Use no double quotes, backticks, dollar signs, backslashes or exclamation marks,** since a shell acts on those between double quotes. Use single quotes, or none, also where a message or a name has them.
