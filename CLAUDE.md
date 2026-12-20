# Working on hive

`README.md` says what hive does and how its parts fit together.

## Which test areas a change needs

`hive test tests step` runs only those two areas, and `hive test` runs them all. An area is a path under `test/`, either a folder or a file without `.test.ts`. So `watch` is every test file under `test/watch/`, `watch/watch-main` is `test/watch/watch-main.test.ts`, and `tests` is `test/tests.test.ts`. Give each name in full, since hive refuses a `*`.

A change in `src/<folder>` runs `test/<folder>`, as `src/watch/` runs `watch`. The table says which other areas such a change needs too, and the areas of each file that isn't in such a folder yet.

Run the areas of what you changed while you work, and all the tests as your last run before a commit, whatever you changed.

A test file that you add or change is an area of its own. For any other file, find it here. Many tests run `src/cli.ts` as a process of its own, so what a test imports doesn't say all that it needs. When a change is to several files, run the areas of each. The areas `worker` and `dispatcher-refuses` are slow, so leave them until the others pass.

| What changed | Its areas |
|---|---|
| In `src/`: `dispatcher.ts`, `queue.ts`, `kept.ts`, `lease.ts`, `reach.ts`, `stands.ts`, `worker.ts`, `own-worker.ts` | `dispatcher` `dispatcher-restart` `queue` `stands` `in-use` `tests-panel` `tests-count-dispatcher` `tests-part-dispatcher` `tests-wont-end-dispatcher` `routine` `install` `dispatcher-refuses` `worker-updates` `worker`, and for `stands.ts` also `herdr` |
| In `src/`: `tests.ts`, `marks.ts`, `in-use.ts`, `progress.ts`, `failed.ts`, `runs.ts`, `no-limit.ts`, `worker.sh`, `overdue.sh` | `tests` `tests-count` `tests-count-dispatcher` `tests-goes-on` `tests-panel` `tests-part` `tests-part-dispatcher` `tests-saved` `tests-wont-end` `tests-wont-end-dispatcher` `in-use` `routine`, and for `tests.ts`, `worker.sh` and `overdue.sh` also `dispatcher` `install` `dispatcher-refuses` `worker`, and for `marks.ts` also `dispatcher` `dispatcher-restart` `dispatcher-refuses` `worker`, and for `runs.ts` also `herdr` |
| `src/run-file.ts` | `store` `events` `herdr` `in-use` `log` `worktree` `watch/watch-waits`, and the areas of `claude.ts`, `dispatcher.ts`, `src/tests.ts`, `cli.ts`, `run.ts`, `start.ts`, `stop.ts`, `detach.ts`, `hold.ts`, `src/watch/` and `breakdown.ts`, of `src/notify/cards.ts`, and of `cards.ts` and `tests.ts` in `herdr/mods/hive/`, which use it |
| `src/tests-report.ts` | `store` `stands` `herdr` `log`, and the areas of `src/tests.ts`, `runs.ts`, `progress.ts`, `failed.ts`, `routine.ts` and `src/watch/`, and of `cards.ts` in `herdr/mods/hive/`, which use it |
| `src/routine-note.ts` | `dispatcher` `stands` `herdr` `worker`, and the areas of `src/tests.ts` and `routine.ts`, and of `cards.ts` and `tests.ts` in `herdr/mods/hive/`, which use it |
| `src/run-types.ts` | None, since it holds only types, and every run of `hive test` checks the types first |
| `src/launchd.ts` | `install` |
| `src/events.ts` | `events`, and the areas of `start.ts`, `run.ts`, `routine.ts` and `src/watch/`, which write the events |
| In `src/`: `claude.ts`, `step.ts`, `design.ts`, `routine.ts` | `step` `run` `log` `routine` `tests`, and for `step.ts` also `services-cap` |
| `src/keys.ts` | `step` `routine` `tests` `dispatcher` `worker-updates` `worker` |
| `src/billing.ts` | `step` `routine` `cli-picks-up` `settings` `limits` |
| In `src/`: `commands.ts`, `origin.ts` | `commands` `step` `routine` `worktree` `watch/watch-main` `watch/watch-automerge` `watch/watch-automerge-off` `watch/watch-protected` `worker-updates` |
| `src/services.ts` | `services` `services-cap` `commands` `cli`, and the areas of `commands.ts` |
| `src/services-wait.ts` | `services-cap` `herdr`, and the areas of `src/watch/`, which use it |
| `src/factory.ts`, and all in `factories/`, `routines/` and `schemas/` | `factory` `step` `run` `routine` `cli` |
| In `src/`: `cli.ts`, `run.ts`, `start.ts`, `stop.ts`, `detach.ts`, `hold.ts` | `run` `cli` `cli-breakdown` `cli-chat` `cli-cut-short` `cli-goes-round` `cli-killed` `cli-locks` `cli-picks-up` `cli-restart` `cli-starts` `cli-stop` `cli-stop-holds` `cli-terminal` `cli-watch` `linear-questions`, for `cli.ts` also `install`, `dispatcher-restart` and `worker-updates`, for `start.ts` also `space` `watch/watch-leaves` `watch/watch-breakdown` `watch/watch-starts` `watch/watch-todo` `routine`, for `stop.ts` also `watch/watch-canceled`, and for `hold.ts` also `watch/watch-canceled` `watch/watch-automerge` `watch/watch-automerge-off` `watch/watch-protected` |
| `src/space.ts` | `space` `cli` `cli-starts` `cli-picks-up` `cli-chat` `cli-watch` `watch/watch-leaves` `watch/watch-breakdown` `watch/watch-starts` `watch/watch-todo` `routine` |
| `src/space-edit.ts` | `space-commands` `space` `cli` |
| `src/code.ts` | `cli-restart` `dispatcher-restart` `watch/watch-main` `watch/watch-restart` `worker-updates` |
| All in `src/watch/` | `watch` `cli-breakdown` `cli-killed` `cli-locks` `cli-stop-holds` `cli-watch` `events` `github` `stands` `tests-panel` `services-cap`, and for `watch-file.ts` also `store` `space` `herdr` `worker`, and the areas of `cli.ts`, `stop.ts` and `events.ts`, and of `cards.ts` in `herdr/mods/hive/`, which use it |
| In `src/`: `breakdown.ts`, `github.ts` | `watch/watch` `watch/watch-answers` `watch/watch-archives` `watch/watch-automerge` `watch/watch-automerge-off` `watch/watch-breakdown` `watch/watch-breakdown-restart` `watch/watch-canceled` `watch/watch-carries-on` `watch/watch-fixes` `watch/watch-leaves` `watch/watch-limit` `watch/watch-main` `watch/watch-merged` `watch/watch-parent-frees` `watch/watch-parents` `watch/watch-protected` `watch/watch-restart` `watch/watch-rounds` `watch/watch-starts` `watch/watch-stops` `watch/watch-todo` `watch/watch-trouble` `watch/watch-updates` `watch/watch-upwards` `cli-breakdown` `cli-watch` `github` `stands` `tests-panel` |
| `src/card.ts`, and all in `src/trackers/` | `card` `cli` `cli-starts` `cli-breakdown` `linear-questions` `watch/watch-answers` `watch/watch-archives` `watch/watch-breakdown` `watch/watch-canceled` `watch/watch-leaves` `watch/watch-parents` `watch/watch-starts` `watch/watch-todo` `routine` `herdr` `settings` |
| All in `src/notify/` | `notifier` `notifier-events` `notifier-merges` `install` `cli` `chats` |
| `src/ended.ts` | `routine` `herdr` `ended` |
| `src/compute.ts` | `compute` `tests-saved` |
| `src/plain.ts` | `plain` `cli-terminal` `tests` `routine` |
| In `herdr/mods/hive/`: `cards.ts` | `herdr` `routine` `tests-panel` `cli-chat` `cli-killed` `cli-locks` `cli-stop` `cli-stop-holds` `watch/watch-canceled` `services-cap` `dispatcher-refuses` `worker` |
| In `herdr/mods/hive/`: `tests.ts`, `macs.ts`, `reading.ts`, `load.ts`, `read-load.sh` | `reading` `load` `machine` `in-use` `stands` `tests-panel` `dispatcher-refuses` `worker` |
| In `herdr/mods/hive/`: `machine.ts`, `read-machine.sh` | `machine` |
| In `herdr/mods/hive/`: `wifi.ts` | `wifi` `work` |
| In `herdr/mods/hive/`: `issues.ts` | `herdr` |
| In `herdr/mods/hive/`: `limits.ts` | `limits` |
| In `herdr/mods/hive/`: `idle.ts` | `closing` |
| In `herdr/mods/hive/`: `layout.js`, `work.js` | `work` `settings` `cells` `limits` `switches` `herdr` `tests-section` |
| In `herdr/mods/hive/`: `stop.ts` | `cli-stop` `cli-stop-holds` `routine` |
| In `herdr/mods/hive/`: `runs.ts` | `compute` |
| In `herdr/mods/hive/`: `account.ts`, `billing.ts`, `keys.ts`, `notify.ts` | `settings` |
| In `herdr/mods/hive/`: `starting.js` | `starting` `issues` `agents` `cli-chat` |
| In `herdr/mods/hive/`: `graph.js` | `graph` `issues` `agents` |
| All else in `herdr/`, such as the `.js` files, `chat.md` and the layout | `agents` `answers` `cells` `chart` `chats` `closing` `ended` `find` `graph` `groups` `herdr` `issues` `limits` `pieces` `readings` `routines` `settings` `switches` `teams` `tests-section` `used` `watching` `wordmark` |
| `hive.yaml` | `commands` |
| `README.md`, this file | None |

These need all the tests, so run `hive test` with no areas:

- `test/run.sh`, `test/run.ts`, `test/count.ts`, `test/report.ts` and every other helper in `test/` whose name doesn't end in `.test.ts`.
- `package.json`, `package-lock.json` and `justfile`.
- `src/files.ts`, `src/git.ts`, `src/lock.ts`, `src/error.ts`, `src/log.ts` and `src/worktree.ts`, which nearly all of hive uses.
- `src/store.ts`, through which the tests still import what it once held.
- Any file whose areas you can't tell, such as one that isn't here.
