# Working on hive

`README.md` is the overview: what hive does and how its parts fit together, with a list of the docs. `docs/` has one doc for each subject, such as `docs/tests.md` for the tests.

- A step reads the docs of what it changes.
- A change is written up in the doc of its subject, not in `README.md`.
- A new subject gets a new doc in `docs/`, and a line in the `## Docs` list of `README.md` with a link to it and what it holds.
- A link to a heading in another doc names that doc, as in `[the dispatcher](tests.md#taking-turns-with-the-tests)`. `test/docs.test.ts` fails when a link of `README.md` or of a doc leads to no file or heading, or when `README.md` doesn't link to a doc.

## Which test areas a change needs

`hive test runner card` runs only those two areas, and `hive test` runs them all. An area is a path under `test/`, either a folder or a file without `.test.ts`. So `watch` is every test file under `test/watch/`, `runner` is every test file under `test/runner/`, and `cli` is `test/cli.test.ts`. Give each name in full, since hive refuses a `*`. An area deeper down, such as `watch/watch-main` for `test/watch/watch-main.test.ts`, has a `/` in it, and an agent can name it. A name that is both a folder and a file, such as `fixture`, runs both.

Run `hive test --changed` while you work. It picks the areas of what changed against origin's default branch, committed or not, and says which and why before it runs them:

- A test file that you add or change is an area of its own.
- A change in `src/<folder>/` runs `test/<folder>`, as `src/watch/` runs `watch`, and one anywhere in `herdr/` runs `herdr`.
- A change to a doc in `docs/` runs `docs`, which is `test/docs.test.ts`, and each test file that names that doc by its path, such as `docs/tests.md`. A change to `README.md`, or to `CLAUDE.md` at the repo's root, runs `docs` too, and each test file whose text has that name. Once it is deleted, each of these runs only `docs`. A `CLAUDE.md` in a folder goes by the rules of its folder, as `herdr/CLAUDE.md` runs `herdr`.
- A change to a file under `factories/<name>/` runs `factory`, which is every test file under `test/factory/`, and each test file whose text has `factories/<name>` or `hive's factory <name>`, also once the file is deleted. A file right in `factories/` can't be placed.
- A change to `test/times.txt` runs `shards`, which is `test/shards.test.ts`.
- A change to `test/changed.yaml` runs each test file whose text has `changed.yaml`, such as `test/runner/changed.test.ts`.
- A changed source file also runs the areas of the files whose imports reach it, directly or through other files.
- A changed source file also runs each test that starts `src/cli.ts` for a command that reaches it, as said below.
- A changed source file also runs each test file with a `// Starts file:` line that names it, or that names a file whose imports reach it, as said below. So a change to only `src/agent/guard.ts` runs `agent`, `card/step-guard` and `notify/notifier-asks`.
- A changed helper in `test/`, which is a `.ts` or `.js` file there that isn't a test file, has no area of its own. It runs the test files whose imports reach it, directly or through other files, each as its own area. One that no file imports, such as `test/real-claude.ts`, or that is deleted, adds none.
- When no changed file brings an area, all the tests run, and it says so.
- A file that it can't place, such as one in the list below, runs all the tests, and it says so.
- When what these rules pick is more than half of the suite, by the seconds in `test/times.txt`, it says so and runs only the own area of each changed file, and those in the `always:` list of `test/changed.yaml`, which are `docs`, `imports`, `runner/changed` and `shards`. So a change to only `src/agent/claude.ts` runs `agent` and those four. When no changed file has an own area but those of that list, as for a change to only `test/fake-claude.ts`, the pick runs as it is. Where all the tests run, they still all run, but for the files of the next point.
- These files of the `all:` list of `test/changed.yaml` need all the tests, but have an own area, so a change to one counts as a pick of 100% and runs only that area and those in the `always:` list, as `src/card/log.ts` runs `card` and those four:
  - `src/git/git.ts`, which runs git, `src/git/place.ts`, which refuses to where a worktree's `.git` was replaced, `src/git/worktree.ts`, `src/git/code.ts`, which tells which commit hive's checkout is at, and `src/card/log.ts`, the log of the steps that cards run. Nearly all of hive uses them.
  - `src/runner/times.ts`, which reads `test/times.txt` for what runs the tests.

  All the tests still run for one of them beside a changed file that is in the list below, or when `test/times.txt` is missing or can't be used.

Run `hive test --changed` as your last run before a commit. The pull request's checks run all the tests.

A test file that you add gets a line in `test/times.txt` with its measured time, or `test/shards.test.ts` fails. [How hive's own tests are dealt out to shards](docs/tests.md#how-hives-own-tests-are-dealt-out-to-shards) says how to get the time. `hive test --changed` runs `shards` for a change to that list, beside the new file's own area.

A test waits for what a process prints with `heard()` of `test/heard.ts`, which is given the process right after its `spawn`. Its `has()` fails as soon as the process has ended and its output has closed without the text, and says how it ended and what it printed. A child of the process that still has that output keeps it open, and the wait then goes on until the child prints the text or closes the output, at most to its limit. Use `until()` of `test/fake-claude.ts` only to wait for anything else.

Many tests start `src/cli.ts` as a process of its own, so what a test imports doesn't say all that it needs. So each test file that starts it names the hive commands that it starts, in a line among the comments at its top, as in `// Starts hive: run, resume, test`, or says `// Starts hive: none`. A one-word name stands for every command that starts with it, so `install` stands for `install worker`, `install notifier` and the rest. The `commands:` of `test/changed.yaml` gives the modules that `src/cli.ts` calls for each command that it handles. So:

- A test file that you add, and that starts the CLI, names its commands, or none.
- A command that you add to `src/cli.ts` gets its modules in `commands:`. `test/runner/changed.test.ts` fails when one is missing, or when a module there isn't.
- A helper in `test/` that starts the CLI goes in the `starts-cli:` list of `test/changed.yaml`.

Claude Code starts the two hooks that judge a command, `src/agent/guard.ts` and `src/agent/chat-guard.ts`, by their paths, so no import shows which tests run them. Each test file that starts one of them, itself or through a stand-in for claude, names it by its path from the repo's root in a line among the comments at its top, as in `// Starts file: src/agent/guard.ts`, with commas between several. A test that only reads the hook's entry in the settings needs no such line. A test that starts another file by its path may have the line too, and without it isn't picked for that file. One that starts `src/cli.ts` names its commands in the `// Starts hive:` line instead. `test/imports.test.ts` fails when a file of `src/` or `herdr/` other than `src/agent/chat-guard.ts` and `src/agent/chat-looks.ts` imports the guard, when one other than `chat-guard.ts` imports `chat-looks.ts`, or when one imports `chat-guard.ts`.

`src/cli.ts` only parses the command and dispatches it. A command that you add goes in four places:

- Its code goes in its group's file in `src/cli/`, as the `hive space` commands are in `src/cli/space.ts`, or in a new file there for a new group. What the group files share, such as `say`, `fail` and `checkout`, is in `src/cli/out.ts`.
- Its dispatch line goes in `src/cli.ts`, in the form `command === "x"`, with `args[0] === "y"` for a two-word command, since `test/runner/changed.test.ts` reads them there.
- Its usage goes in `src/cli/usage.ts`.
- In `commands:`, it gets its group's file first, and then the modules that it calls.

The code that decides what a card or a routine does next goes in `src/card/` or `src/routine/`, not in `src/cli/`. A command only reads its arguments, calls that code and prints what it gives back.

`hive test --changed` first picks no area of its own for a file under `src/cli/`. A change to one that `commands:` names picks the tests that start its commands. A change to any other, such as `src/cli/out.ts`, picks every test that starts a command, as a change to `src/cli.ts` does. That is more than half of the suite, so what runs is `cli`, with the `always:` list. `cli` is the own area of `src/cli.ts` and of every file under `src/cli/` whenever the pick is more than half.

These need all the tests, and `hive test --changed` runs them all for these by itself:

- Every file at the root of `src/` but `src/cli.ts`, which are `src/error.ts`, `src/files.ts`, `src/launchd.ts`, `src/lock.ts`, `src/node.ts`, `src/plain.ts` and `src/systemd.ts`. Nearly all of hive uses them. They import only each other, and `test/imports.test.ts` fails when one imports from a folder of `src/`.
- `test/run.sh`, `test/run.ts`, `test/count.ts`, `test/report.ts` and `test/shards.ts`, which run the tests, and `test/ends.ts`, which `test/run.ts` loads in the process of each test file.
- Every file under `test/fixture/`, which holds [the test factory](docs/tests.md#the-factory-that-hives-own-tests-use) that many of hive's own tests run cards through.
- `package.json`, `package-lock.json` and `justfile`.
- Any other file that `hive test --changed` can't place by its path.

## Checks that only the human can run

- A Done when item that only a real outside service can show, such as Telegram, Docker, Linear, Tailscale, claude.ai, a real usage limit or Claude Code itself (`node test/real-claude.ts`), is settled at the plan step: the plan names the Try it step and writes it as `Shown by: nobody`, with the human's agreement, so that it isn't left to them first at the end.
- The agents can't read `~/.hive` or the human's real spaces and machines, and can't see what reads the default branch until after the merge. A Done when item that needs either is shown on a test space or a fake where it can be, and otherwise is planned as `Shown by: nobody`, naming the step to run after the merge, with the human's agreement.
- A step can run `hive test`, but no other hive command, such as `hive show`, `hive do`, `hive log`, `hive machine` or `node src/cli.ts …`: they are refused, since no one is there to approve them. So a Done when item on what a command prints or how it exits is shown by a test that starts the CLI, such as a case in `test/cli.test.ts`, and the plan names that test, rather than leaving a run by hand to the human.
- A step can't run `src/agent/guard.ts` by hand either, such as with a `printf` into it. So a Done when item on what the guard refuses or lets run is shown by a row of `GUARDED` in `test/card/step-guard.test.ts`, which runs the real hook, and one on what a refusal says by a `guardWhy` assertion there. The plan names that row or assertion, rather than leaving the command to the human.
- A Done when item on areas that `hive test --changed` must pick for one of hive's own files is shown by a row of `HIVES_OWN` in `test/runner/changed.test.ts`, or of `HIVES_ALL` for a file of the `all:` list of `test/changed.yaml` that has no own area and so runs all the tests, and the plan names that row, rather than leaving a run to the human. A row of `HIVES_OWN` shows the pick before one of more than half of the suite is narrowed, and also passes when more areas are picked, so an item on an area that must not be picked needs an assertion of its own. A row of `NARROWED` there shows exactly what runs for a file whose pick is more than half of the suite, or that the `all:` list names and that has an own area. On the card's own branch, `--changed` goes by all that the branch changes, and runs all the tests as soon as one of those files needs them.
- A test that runs only on a Mac, or shows something only there, counts as shown only when it was seen to run, not skipped or left out, on a Mac with the final code. The build step says whether it was, and when it wasn't or can't tell, the item is written as `Shown by: nobody`, naming the test to run there, with the human's agreement.
