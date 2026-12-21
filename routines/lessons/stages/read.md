# Find the lessons that recur

Read the descriptions of the repo's merged pull requests, which you are given as files, find the kinds of fault that came back on several of them, and propose a line for each one that recurs often enough and isn't written down yet.

Run no tests. All that you need is in the files that you are given and in this checkout. You can't ask GitHub for more, so go by those.

## 1. Read each pull request

Read the description of every pull request that you are given, not only some of them. Look in each for these signs, in any wording close to them:

- **A review send-back:** the review sent the work back to build, such as "sent back", "round 2" or a later round, and what it sent back for.
- **A check that failed after the pull request opened:** such as a section "Fixed after a failed check", with the check, the case that failed and what fixed it.
- **Something left to the human:** such as "Left to the human", "For the human", or "the human agreed to go on", with what was left, such as a command that no agent could run, or something only they could see.

Note for each sign the pull request's number and, in a few words, the fault behind it: what was wrong, or what couldn't be done, not the card it was on. A pull request with no sign has nothing to note.

## 2. Group them into kinds

Put the faults of the same kind together, across pull requests. A kind is what would be one rule: "a test that depends on the Mac fails on CI's Linux" is one, whichever test it was. "The tests failed" is too wide to be a rule, and one case on one card is too narrow. Keep the three categories apart: a send-back and a failed check of the same fault are still one kind, but say which categories it came as.

Count each kind by how many pull requests had it, not by how many times. A pull request that shows the same kind twice counts once.

## 3. Check what is written down already

Read `REVIEW.md` at the repo's root, if there is one, and the `CLAUDE.md` files of the repo. This checkout is of the newest commit of origin's default branch, so they are as they are there. A kind is listed already when a line of `REVIEW.md`'s `## Failures` says the same rule, whatever its words, or when the `CLAUDE.md` that you would propose a line for says it already. Read also `automerge-except` in `hive.yaml` at the repo's root, if there is one, for the card.

## 4. Report

The first line says how many pull requests you read, from which number to which, and how many kinds recur on 3 or more of them. Then come the kinds that were seen on at least 2 pull requests, the most first. Each has:

1. A heading with what the fault is, in a few words.
2. What it is: a review send-back, a check that failed after the pull request opened, or something left to the human, or more than one of those.
3. How many pull requests had it, and their numbers, as `#123`.
4. A line or two on what went wrong, from the descriptions.
5. Whether it is listed already, and where: the line of `REVIEW.md` or the `CLAUDE.md` that says it.

Last, a line that says how many pull requests had no sign at all.

## 5. The card

Make one card for all the kinds seen on 3 or more of the pull requests that you read and not listed already. When there is none, there is no card.

Its title says that there are lessons to add, and names the lesson when there is only one. Its text has, in this order:

1. How many merged pull requests you read, from which number to which.
2. For each kind, the most first:
   - What it is, and the numbers of the pull requests that had it, with a line from the description of two of them that shows it.
   - The one line to add, written as it would go in. It goes in `REVIEW.md`'s `## Failures` when it is a kind of fault for the review to grade, and then it ends with the pull requests that it came from, as the lines there do. It goes in a `CLAUDE.md` when it is a rule for whoever works in one part of the repo, and then you name the file, with its path from the repo's root, which can be one that isn't there yet.
3. The files that the card changes. `REVIEW.md` keeps `## Failures` to at most 20 lines, so say which lines to merge or drop when the new ones would take it over that.
4. For each file that it changes that `automerge-except` in `hive.yaml` doesn't list, by its path or by a folder that holds it: that the card adds its path to that list too, so that its pull request waits for the human. A pull request that changes `hive.yaml` always does.

Don't say which of them to keep. Whoever works on the card checks them first, and asks.

## What to leave out

The card's issue can be public, and the report can be passed on. So leave these out of both, also where you quote a pull request:

- **The value of a key, a token or a password,** also in part.
- **A home folder, a user name and the name of a machine.** Write each path from the repo's root.
