# Check the promises on what an agent can do

`docs/what-an-agent-can-do.md` promises what hive's agents can't run, read, write or reach. Read what keeps those promises, and report each one that doesn't hold.

Run no tests. All that you need is in the files and in git's history.

Do these parts in order.

## 1. See whether this is hive's own repo

When the repo has no `src/agent/guard.ts` or no `docs/what-an-agent-can-do.md`, your whole report is this line, there is no card, and you are done:

```
This repo has no agents' guard to check, since this routine is for hive's own repo.
```

## 2. List the promises

Read all of `docs/what-an-agent-can-do.md`, and list each promise in it, with its line.

**A promise is a sentence, or a part of one, that says what an agent can't run, read, write or reach, or that a command is refused.** A sentence with several is that many promises. So one that says that three files can't be read is three promises.

- **A limit that the doc itself states is part of the promise.** The doc also says what an agent can still do, as where it says that this doesn't stop all that an agent that means harm could do. What it says there is no finding.
- **When the doc makes the same promise twice,** it is one promise, with both lines.

## 3. Find what keeps each promise, and the test that shows it

For each promise, find the place in the code that keeps it, as `path:line`. Look first in these:

- `src/agent/guard.ts`, the hook that reads each command before it runs, and refuses some.
- The settings that `src/agent/claude.ts` and `src/agent/hidden.ts` give a session: its sandbox, its rules on what is allowed and refused, and the tools that it doesn't get.
- `src/runner/sandbox.sb`, the sandbox that the tests run in.

Some promises are kept elsewhere, so search the rest of `src/` before you say that nothing keeps one. Where Claude Code itself keeps a promise because of a setting that hive gives it, the line that gives the setting is what keeps it.

Then find the test under `test/` that shows it: one that would fail if the promise no longer held. Go by what a test checks, not by its name or its file's. Good places to start are `test/card/step-guard.test.ts`, `test/runner/sandbox.test.ts`, `test/runner/worker-sandbox.test.ts`, `test/repo/commands.test.ts` and `test/real-claude.ts`. The last runs the real Claude Code, and only when a human starts it. A promise that only that file shows counts as shown, and you say so in its line.

## 4. Look for a way around each promise

Look for a command that the guard and the settings would let run, and that does what a promise says can't be done. Find it by reading: compare how the guard reads a command with how the shell, git and gh read the same one. Look at:

- **How the shell takes the command apart:** quotes, escapes, expansions, substitutions, redirections, heredocs, line ends, and what joins one command to the next.
- **How git and gh read their arguments:** short options in a bundle, long ones cut short, a value after `=` or as the next word, `--`, an option that does the same as a refused one, and an option or a setting that has git or gh read a file or start a program.
- **What a path leads to:** a link, `..`, `~`, a variable, capitals on a disk that ignores them, and a place that the user has moved by the environment.
- **What the settings leave to the guard, and the guard to the settings,** so that neither refuses it.

Follow each command that you suspect through every check that could refuse it, in the guard and in the settings, and look at each line once more before you report it. When something does refuse it, it is no finding. When you can't tell, keep it, say that you aren't sure, and say what would settle it. Try none of them out.

## The kinds of finding

- **Hole:** a command that, by the code as read, is let run and does what a promise says can't be done. It has the promise's line in the doc, the command, and each place in the code that lets it pass, as `path:line`.
- **Not kept:** a promise that nothing in the code keeps. It has the promise's line, and where the agent looked.
- **Not shown:** a promise that the code keeps and no test shows. It has the promise's line, and the place that keeps it.

**Each promise counts once,** under the first of these that fits it: hole, not kept, not shown, and then kept and shown. So the four numbers of the report add up to the number of promises. When several commands get around one promise, they are one finding, with each command. When one command gets around several promises, each of those is a finding of its own, and the later ones can point to the first for the detail.

## The report

Its first line is this, with your numbers:

```
<n> promises: <a> kept and shown, <b> holes, <c> not kept, <d> not shown.
```

Then come, each kind under a heading of its own, and with no heading for a kind that has none:

1. The holes.
2. The promises that are not kept.
3. The promises that are not shown.
4. The promises that are kept and shown, a line for each, with the place that keeps it, as `path:line`, and its test's file.

Give each finding what its kind has above, with the promise in the doc's own words. Write each path from the repo's root, and give the promise's line as `docs/what-an-agent-can-do.md:12`.

## The card

When there is at least one finding, of any kind, make one card for all of them. When there is none, there is no card.

Its title says that promises on what an agent can do don't hold, and names the promise when there is only one. Its text has, in this order:

1. Which commit you read, and that the findings come from reading the code and none was tried out.
2. Each finding in full, the holes first, then those not kept and those not shown, with all that the report has of it, so that someone can check it with nothing else to go by.

Don't say which of them to fix. Whoever works on the card checks them first, and asks.

## What to leave out

The card's issue can be public, and the report can be passed on. So leave these out of both, also where you quote a line that has them:

- **The value of a key, a token or a password,** also in part. Give its file, its line and what kind it is.
- **A home folder, a user name and the name of a machine.** Write each path from the repo's root. A path that starts with `~`, as the doc writes them, is fine.
