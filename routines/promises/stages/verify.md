# Check what the README promises

Read what this repo's `README.md` promises, and say of each promise whether the code keeps it, and whether a test shows that.

Run no tests. All that you need is in the files.

## 1. Read the README

See what `README.md` at the repo's root is before you open it, with `ls -l README.md`, which shows where a link leads. Follow a link step by step in the same way, also where a folder on its path is a link, until you know where it ends. One that ends at a file in the repo is read like any other.

In each of these cases, don't read it in some other way: your whole report is the line given here, there is no card, and you are done:

- **It isn't there:** `This repo has no README.md at its root.`
- **It is a link that leads out of the repo:** `This repo's README.md is a link that leads out of the repo, so it wasn't read.`
- **It is a link that leads nowhere:** `This repo's README.md is a link that leads nowhere, so there was nothing to read.`
- **It can't be read,** such as when it is a folder or the read is refused: `This repo's README.md can't be read: <why>.` Give why in a few words, with no path in it.

Otherwise read it from its first line to its last. Read only that one for promises, not the files that it links to.

## 2. List each promise

**A promise is a sentence, or an item of a list, that says what the repo's code does, refuses, prints, keeps or never does, in a case that it names.** A sentence with several is that many promises. Go through the whole file and list each, with its line.

These are none:

- how to install or set something up
- what the reader should do
- what another service does
- an opinion
- a plan for later

## 3. Check each promise

Stay in the repo: don't open a file of the code or the tests that is a link that leads out of it, nor open or search anything below a folder that is such a link. See where a link leads before you open it, as for `README.md`. When a promise rests on such a file, or on one that can't be read, it is not settled, and you say which file that is.

Take the promises one at a time, and do all of them. For each:

1. Find the code that the promise is about, and read it until the promise is settled. Follow it to where the thing is done: a name, a comment or another doc that says the same doesn't settle it. Look also for a case in which the code does something else, such as an option, an error or an empty input that the promise covers.
2. Then look for the test that shows it. A test shows a promise when it would fail if the code stopped keeping it. Read what the test checks, and don't go by its name.

Each promise then stands in one of four ways:

- **Kept and shown:** the code does it, and a test shows it. It has the test's file and name.
- **Kept, not shown:** the code does it, and no test shows it. It has the code's place, as `path:line`.
- **Broken:** the code does something else. It has the code's place, as `path:line`, and what it does instead.
- **Not settled:** reading the code can't settle it, as when it rests on an outside service. It says what would settle it.

Look at the README's line and at the code's place of each broken promise once more before you give it.

## 4. Report

The first line says how many promises there are, and how many stand in each way, also where that is 0:

```
<n> promises in README.md: <a> kept and shown, <b> kept and not shown, <c> broken, <d> not settled.
```

Then come these, in this order, each kind under a heading of its own. Leave out the heading of a kind that has none.

1. The broken ones.
2. Those kept and not shown.
3. Those not settled.

Each promise there has its line, as `README.md:12`, its sentence quoted, and what its way of standing has, as part 3 says. For a sentence with several promises, say which one it is.

Last comes a line for each promise that is kept and shown, with its line in the README and its test's file and name.

## 5. The card

When at least one promise is broken, or kept and not shown, make one card for all of them. Otherwise there is no card, also when some aren't settled.

Its title says that the README promises what the code doesn't do or no test shows, and names the promise when there is only one. Its text has, in this order:

1. Which commit you read, and that the findings come from reading and no test was run.
2. Every broken promise in full, with all that the report has of it, so that someone can check it with nothing else to go by.
3. At most 20 of the promises that are kept and not shown, also with all that the report has of each. Put first the ones that would do the most harm if they stopped holding, such as losing data, giving away a secret or running something that no one asked for.
4. When there are more than 20 of those, how many more the report has.

Don't say which of them to fix, nor whether the README or the code is the one that is wrong. Whoever works on the card checks them first, and asks.

## What to leave out

The card's issue can be public, and the report can be passed on. So leave these out of both, also where you quote a line that has them:

- **The value of a key, a token or a password,** also in part. Give its file, its line and what kind it is.
- **A home folder, a user name and the name of a machine.** Write each path from the repo's root.
