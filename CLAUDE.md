# Working on hive

`README.md` says what hive does and how its parts fit together.

## Which test areas a change needs

`hive test tests card/step` runs only those two areas, and `hive test` runs them all. An area is a path under `test/`, either a folder or a file without `.test.ts`. So `watch` is every test file under `test/watch/`, `watch/watch-main` is `test/watch/watch-main.test.ts`, `tests` is every test file under `test/tests/`, and `tests/tests` is `test/tests/tests.test.ts`. Give each name in full, since hive refuses a `*`.

The rule:

- A change in `src/<folder>/` runs `test/<folder>`, as `src/watch/` runs `watch`, `src/git/` runs `git` and `src/spec/` runs `spec`.
- A change anywhere in `herdr/` runs `herdr`.
- A test file that you add or change is an area of its own.
- `src/agent/` and `src/trackers/` have no test folder, so their areas are in the list below.

Run the areas of what you changed while you work, and all the tests as your last run before a commit, whatever you changed.

Many tests run `src/cli.ts` as a process of its own, so what a test imports doesn't say all that it needs. So a change also runs the areas that the list below gives for it, beside those of the rule. When a change is to several files, run the areas of each. The areas `tests/worker` and `tests/dispatcher-refuses` are slow, so leave them until the others pass.

| What changed | Its areas beside the rule's |
|---|---|
| All in `src/agent/` | `card/step` `card/run` `card/cli-picks-up` `log` `routine` `tests/tests` `tests/tests-count` `tests/tests-count-dispatcher` `tests/tests-goes-on` `tests/tests-panel` `tests/tests-part` `tests/tests-part-dispatcher` `tests/tests-saved` `tests/tests-wont-end` `tests/tests-wont-end-dispatcher` `tests/in-use` `tests/dispatcher` `tests/worker-updates` `tests/worker` `herdr/settings` `herdr/limits` |
| All in `src/card/` | `routine` `cli` `log` `tests/tests` `spec/services-cap` `spec/space` `herdr/herdr` `herdr/settings` `git/github` `tests/stands` `tests/tests-panel` `watch`, and for `run-file.ts`, `run-types.ts` and `events.ts` the lines below |
| `src/card/run-file.ts` | `store` `herdr/herdr` `tests/in-use` `git/worktree` `watch/watch-waits`, and the areas of `src/agent/`, `src/tests/`, `src/notify/`, `cli.ts` and `src/watch/`, and of `cards.ts` and `tests.ts` in `herdr/mods/hive/`, which use it |
| `src/card/run-types.ts` | None, since it holds only types, and every run of `hive test` checks the types first |
| `src/card/events.ts` | The areas of `src/routine/` and `src/watch/`, which write the events |
| All in `src/git/` | `spec/commands` `card/step` `card/cli-breakdown` `card/cli-watch` `routine` `watch` `tests/stands` `tests/tests-panel` `tests/worker-updates` |
| All in `src/notify/` | `install` `cli` `herdr/chats` |
| All in `src/routine/` | `card/step` `card/run` `log` `herdr/ended` `herdr/herdr`, and the areas of `src/tests/`, and of `cards.ts` and `tests.ts` in `herdr/mods/hive/`, which use `routine-note.ts` |
| All in `src/spec/` | `card/step` `card/run` `card/cli-starts` `card/cli-picks-up` `card/cli-chat` `card/cli-watch` `log` `routine` `cli` `tests/tests` `tests/worker-updates` `git/worktree` `herdr/herdr` `watch/watch-main` `watch/watch-automerge` `watch/watch-automerge-off` `watch/watch-protected` `watch/watch-leaves` `watch/watch-breakdown` `watch/watch-starts` `watch/watch-todo`, and for `services-wait.ts` also the areas of `src/watch/`, which use it |
| All in `src/tests/` | `routine` `install`, for `stands.ts` and `runs.ts` also `herdr/herdr`, and for `tests-report.ts` also `store` `herdr/herdr` `log`, and the areas of `src/routine/` and `src/watch/`, and of `cards.ts` in `herdr/mods/hive/`, which use it |
| All in `src/trackers/` | `card/card` `cli` `card/cli-starts` `card/cli-breakdown` `card/linear-questions` `watch/watch-answers` `watch/watch-archives` `watch/watch-breakdown` `watch/watch-canceled` `watch/watch-leaves` `watch/watch-parents` `watch/watch-starts` `watch/watch-todo` `routine` `herdr/herdr` `herdr/settings` |
| All in `src/watch/` | `card/cli-breakdown` `card/cli-killed` `card/cli-locks` `card/cli-stop-holds` `card/cli-watch` `card/events` `git/github` `tests/stands` `tests/tests-panel` `spec/services-cap`, and for `watch-file.ts` also `store` `spec/space` `herdr/herdr` `tests/worker`, and the areas of `cli.ts` and `src/card/`, and of `cards.ts` in `herdr/mods/hive/`, which use it |
| `src/cli.ts` | `cli` `card/run` `card/cli-breakdown` `card/cli-chat` `card/cli-cut-short` `card/cli-goes-round` `card/cli-killed` `card/cli-locks` `card/cli-picks-up` `card/cli-restart` `card/cli-starts` `card/cli-stop` `card/cli-stop-holds` `card/cli-terminal` `card/cli-watch` `card/linear-questions` `install` `tests/dispatcher-restart` `tests/worker-updates` |
| In `herdr/mods/hive/`: `cards.ts` | `routine` `tests/tests-panel` `card/cli-chat` `card/cli-killed` `card/cli-locks` `card/cli-stop` `card/cli-stop-holds` `watch/watch-canceled` `spec/services-cap` `tests/dispatcher-refuses` `tests/worker` |
| In `herdr/mods/hive/`: `tests.ts`, `macs.ts`, `reading.ts`, `load.ts`, `read-load.sh` | `tests/in-use` `tests/stands` `tests/tests-panel` `tests/dispatcher-refuses` `tests/worker` |
| In `herdr/mods/hive/`: `stop.ts` | `card/cli-stop` `card/cli-stop-holds` `routine` |
| In `herdr/mods/hive/`: `runs.ts` | `tests/compute` |
| In `herdr/mods/hive/`: `starting.js` | `card/cli-chat` |
| All in `factories/`, `routines/` and `schemas/` | `spec/factory` `card/step` `card/run` `routine` `cli` |
| `hive.yaml` | `spec/commands` |
| `README.md`, this file | None |

These need all the tests, so run `hive test` with no areas:

- Every file at the root of `src/` but `src/cli.ts`, which are `src/code.ts`, `src/error.ts`, `src/files.ts`, `src/git.ts`, `src/launchd.ts`, `src/lock.ts`, `src/log.ts`, `src/plain.ts` and `src/store.ts`. Nearly all of hive uses them, and the tests still import through `src/store.ts` what it once held.
- `src/git/worktree.ts`, which nearly all of hive uses too.
- `test/run.sh`, `test/run.ts`, `test/count.ts`, `test/report.ts` and every other helper at the root of `test/` whose name doesn't end in `.test.ts`.
- `package.json`, `package-lock.json` and `justfile`.
- Any file whose areas you can't tell, such as one that isn't here.
