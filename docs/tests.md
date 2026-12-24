# The tests

Agents run a repo's tests with `hive test`, which runs the repo's `just test` and nothing else. Any other way to run them is refused, unless [the repo's `hive.yaml`](more-commands-for-the-agents.md#more-commands-for-the-agents) names it, which it shouldn't. So hive always knows when tests are running:

- **The watch says so,** such as `build is running the tests, since 14:05`, and so does the Herdr panel.
- **The log has each run,** with how long it took and whether the tests passed.
- **A run through [the dispatcher](#taking-turns-with-the-tests) can take 1 hour.** Then it is ended with all that it started, but for the few processes that [hive may miss](#taking-turns-with-the-tests) once their parent has ended, such as one started with an environment made from nothing, and on a Mac a program of macOS's own, such as `/bin/sleep`. `hive test` says that the run was ended, and the run has failed. Its wait in the queue doesn't count, and has no limit.
- **Any other run can take as long as it needs while its tests [report](#how-far-the-tests-are),** since a busy machine can make any run a long one. Claude Code's own limit holds for other commands, and not for `hive test`.
- **hive also ends any run in two cases,** with the dispatcher or without. It then stops all that the run started, prints why and which processes those were, and the run has failed, even if every test that reported passed. Through the dispatcher, it may miss the same few processes as after 1 hour, and it doesn't print those that it finds only [by the variable of the run](#taking-turns-with-the-tests). Tests that run in the checkout, as with no dispatcher, don't get that variable. So hive can miss there any process that left for a group of its own and whose parent ended before hive's next look, about a second later. The two cases:
  - **No test has reported for 5 minutes,** such as when one hangs. hive then also names the test files that were still running, when the tests [report their files](#how-far-the-tests-are).
  - **Every test has reported, and the run still hasn't ended a minute later,** such as when a test left a process running.
- **With no dispatcher, hive never ends a run that reports nothing.** When its tests hang, they are yours to stop, with Ctrl-C in the terminal that the card runs in, or `hive stop` in its worktree.

After a run in which tests failed, wherever it ran, the last thing that `hive test` prints is which ones, each with its file and its error when [the repo reports them](#how-far-the-tests-are):

```
The tests that failed:
  a card that asks something shows as Asking
    test/card/card.test.ts:12
    Expected values to be strictly equal:

    'Working' !== 'Asking'
And 3 more failed.
```

It has about 5,000 characters at most, and cuts a long error short. So when many failed, it has the first of them and says how many more there are. A run that passed, or that names no failed test, gets nothing more. Neither does one that was ended after 1 hour, since its tests never got to their end.

**An agent always sees that part whole.** Claude Code shows an agent only some of a long output when a command fails. So when an agent's run fails, `hive test` prints 10,000 characters at most: the start and the end of what the tests printed, with a line that says how much was left out between them, and then the failed tests. It prints that once the run has ended. When a machine was lost and the tests started again elsewhere, it has only what the last start printed. An agent's run that passed, and any run of yours, has all that the tests printed.

**A card's agent runs only some areas of the tests while it builds,** with `hive test --changed`, also as its last run, once its work is committed and merged with origin's default branch. When that run fails, it runs the areas of the tests that failed after its fix, and then `hive test --changed` again. The pull request's checks run all the tests. What hive itself adds to a step's prompt tells the agent, to run fewer tests, only to name [areas](#test-areas), and never to change how the repo runs them, such as the `test` script. That part of the prompt names `--changed` only at a step that may push, as a form of `hive test` that runs outside the agent's sandbox. Where hive can't pick areas, `hive test --changed` runs all the tests by itself each time.

You can run `hive test` yourself, from any checkout with a `just test`. Such a run isn't logged, since no step made it, but it counts in [`hive compute`](#what-the-tests-use).
It also works from a git hook or `git rebase --exec`: the tests run on the checkout that it is run in, and get none of the variables, such as `GIT_DIR`, that git sets to say which repo it is in.
Nor do they get the `core.hooksPath` that hive sets [for an agent's git](what-an-agent-can-do.md#what-an-agent-can-do) in some repos, so a test that makes a repo with hooks finds them on.

**The tests get none of hive's keys.** hive takes `LINEAR_API_KEY` and `ANTHROPIC_API_KEY` out of their environment, so that a test that prints it doesn't put a key in a log or a report. That holds wherever they run and whoever runs them, also when you set the variable yourself, in a terminal or in your shell's profile. A repo whose tests need such a key has to give it to them in another way, such as in a variable with another name.

## Test areas

To run only some of the tests, name their areas, as a card's agent does. With none, they all run:

```sh
hive test runner card/run
```

hive hands the names to `just test`, each once, and the repo says what an area is. In hive's own repo it is a path under `test/`, either a folder or a file without `.test.ts`. So this runs every test file under `test/runner/` and `test/card/run.test.ts`, `hive test watch` runs every test file under `test/watch/`, and `hive test watch/watch-main` runs only `test/watch/watch-main.test.ts`. A name that is both, such as `fixture`, runs the folder's test files and the file. An area with no such folder and no such file fails the run there, with a line that names both, before any test runs.

That is so wherever hive runs the tests: in the checkout, through [the dispatcher](#taking-turns-with-the-tests), and on [other machines](#running-the-tests-on-other-machines).

A repo takes areas when the `test` recipe in its `justfile` has a parameter for any number of them, as in `test *areas:`, and hands them on with `{{areas}}`. Its tests should then [report the total](#how-far-the-tests-are) of those areas only.

**Say in the repo's `CLAUDE.md` which areas a change needs,** since [hive gives its text to each agent](what-an-agent-can-do.md#what-an-agent-can-do), or give the repo a `test/changed.yaml`, so that `hive test --changed` picks them, as below. An agent that can't tell leaves it to `hive test --changed`, which runs all the tests where it can't pick. hive's own is in [`CLAUDE.md`](../CLAUDE.md#which-test-areas-a-change-needs), which has its agents run `hive test --changed`, and lists the files that need them all.

hive refuses areas before it runs anything, and says why, in these cases:

- **The repo's `just test` takes none.**
- **A name has something in it other than letters, digits, `_`, `-`, `.` and `/`,** or starts with `-`.
- **The checkout is a [routine](routines.md#routines)'s.**

**To have hive pick the areas,** run `hive test --changed`. It takes the files changed from where HEAD left origin's default branch, committed or not, and those that git doesn't follow yet but doesn't ignore. It places each by its path:

- a test file, `test/<x>.test.ts` at any depth, is the area `<x>`, its path under `test/` without `.test.ts`, and runs nothing once it is deleted;
- a file under `src/<folder>/` runs the area `<folder>`, when `test/<folder>/` is there, but for `src/cli/`, as below;
- a file under `herdr/` runs `herdr`.

A changed file under `src/` or `herdr/` also runs the areas of the files whose imports reach it, directly or through other files, each placed by the same rules. It reads the relative paths in `import … from`, `export … from`, `import "…"` and `import("…")` of the `.ts` and `.js` files under `src/`, `herdr/` and `test/`, and never runs them. A file that these rules give no area, such as a helper in `test/` or a file at the root of `src/`, adds none of its own, but the tests that import it through that file still run. So a change to `src/card/events.ts` also runs `routine`, since `src/routine/routine.ts` imports it, and `watch`, since `src/watch/stands.ts` does.

Imports don't show which tests start `src/cli.ts` as a process of their own, so each such test file names the commands it starts in a line among the comments at its top, as in `// Starts hive: run, resume, test`, or says `// Starts hive: none`. A one-word name stands for every command that starts with it, so `install` stands for `install worker`, `install notifier` and the rest. The `commands:` of `test/changed.yaml` gives the modules that `src/cli.ts` calls for each command it handles, and a changed source file also runs each test that starts a command whose modules are that file or reach it through imports. So a change to `src/notify/run.ts` runs `install`, since `test/install.test.ts` starts `hive notifier`, though its imports don't reach that file. A change to `src/cli.ts` runs every test that starts a command, in place of all the tests. The commands of a group are in its own file in `src/cli/`, such as `src/cli/space.ts` for `hive space`, which `commands:` names first for each of them. Such a file has no area of its own: a change to it runs the tests that start its commands, so one to `src/cli/space.ts` runs `space/space-commands`, `space/space-links`, `space/space-rename` and `space/space-repo`. A change to a file under `src/cli/` that `commands:` doesn't name, such as `src/cli/out.ts`, which the groups share, runs every test that starts a command, as one to `src/cli.ts` does. A test file that names a command that `commands:` lacks counts as starting every command, and so does one with no such line whose imports reach a helper in the `starts-cli:` list of `test/changed.yaml`, such as `test/fake-cli.ts`, so that neither is missed.

A file area inside a folder area that it picked too, such as `watch/watch-main` beside `watch`, runs with that one. Before anything runs, it prints each area with the files that brought it, for an area that imports brought, the file that imports what changed, and for one that a command brought, the command:

```
hive test --changed runs these areas:
  card/run, for test/card/run.test.ts
  install, for test/install.test.ts, which starts hive notifier, whose modules reach src/notify/run.ts
  routine, for src/routine/routine.ts, whose imports reach src/card/events.ts
  watch, for src/watch/watch-main.ts
```

It never refuses. It runs all the tests instead, and says why, when a file can't be placed, such as `package.json`, a helper in `test/` or a file at the root of `src/` other than `src/cli.ts`, when a file is in the `all:` list of `test/changed.yaml`, when nothing has changed, when git can't tell what has, and in a repo with no `test/changed.yaml`, a repo whose `just test` takes no areas, or a routine's checkout. `test/changed.yaml` lists the files that need all the tests though their path would place them, such as `src/git/git.ts` and `src/git/worktree.ts`, which nearly all of hive uses. An entry that ends in `/` stands for a folder. A changed file that its path can't place runs all the tests, whatever imports it.

When several cards test at once, [have them take turns](#taking-turns-with-the-tests). With no dispatcher running for that, `hive test` says so, and runs the tests in the checkout itself, at once.

## How far the tests are

A repo's tests can report each one as it ends, and then the watch and the Herdr panel count them, wherever they run:

```
build is running the tests, since 14:05: 143 of 185, 1 failed, none since 14:12
```

- **The total is what the tests report as they start.** When they don't, it says `143 of about 185`, which is how many the last run that passed had, for any of the repo's cards. Until one has, it says `143 so far`. A run of only [some areas](#the-tests) says that too when it reports no total, and never counts as the last run for another.
- **`none since` shows once no test has ended for a minute.** It may be a slow test, or one that hangs. When the tests report their files, as below, a file that starts or ends on your own machine also moves that time, but not yet in a run [through the dispatcher](#taking-turns-with-the-tests). After 5 minutes with no test, [hive ends the run as failed](#the-tests).

To report them, `just test` adds lines to the file that `HIVE_TESTS_REPORT` names:

- **Before the first test ends,** `total 185`, with how many there are. It can be left out.
- **As each test ends,** a line that starts with `passed` or `failed`.
- **For each test that failed,** its name after `failed`, and below that its file and its error, with two spaces before each line. `hive test` [prints these last](#the-tests). All of it can be left out: with only names, it prints those, and with none, it prints nothing more.

```
passed a card that has ended shows as Finished
failed a card that asks something shows as Asking
  test/card/card.test.ts:12
  Expected values to be strictly equal:
  
  'Working' !== 'Asking'
```

Add a failed test's lines in one write, so that those of another test don't come in between.

- **As each test file starts, and as it ends,** `started test/orders.test.ts` and `ended test/orders.test.ts`, with the file written the same way in both. When a test hangs, hive then names the files that started and haven't ended, so that you know where to look. Both can be left out, and then hive names no files.

hive reads nothing else in the file.

Several test runners can add to the same file, each with a total of its own, which hive adds up, as long as none of them empties it first. Without `HIVE_TESTS_REPORT`, hive isn't running the tests.

**Once a `total`, `passed` or `failed` line is in the file, no more than 5 minutes may go by without a new one.** After that, [hive ends the run as failed](#the-tests). The lines on files don't count for this. **With a total, `just test` also has only a minute to end** once that many tests have reported. Both times are fixed, so see to these:

- **A single test that takes longer than 5 minutes** gets the run ended, when no other test reports meanwhile. Split it up, or have the run report nothing. Through [the dispatcher](#taking-turns-with-the-tests), such a run also has 1 hour at most.
- **Work after the last test,** such as a coverage report, may take longer than a minute. Count it as one more test in the total, and add its `passed` or `failed` line when it is done. Or leave the total out. Either way, it has 5 minutes.
- **Runners that go one after another** should all have their totals in the file before the first test ends. Otherwise, the first one's tests look like all there are while the next one starts.

Most test runners can do it with a small reporter. hive's own is [`test/report.ts`](../test/report.ts), which [`test/run.sh`](../test/run.sh) gives to Node's. It also gives each test 2 minutes, so that one that hangs fails by its name and the others go on. Node's can't say how many tests there are before it runs them, so [`test/count.ts`](../test/count.ts) counts them first. It doesn't count a test inside another one, so one of those that passes isn't reported either. One that fails is, beside the test that it is in, since only its own error says why. So is a file that fails though no test of it did, such as one that crashes. The total at the start has neither, so each of them comes with a `total 1` of its own, in the same write.

Each of hive's own tests is reported as it ends, also in a file whose tests never wait for anything. Node passes on what a test reports only once the file's process gets back to its event loop, so [`test/ends.ts`](../test/ends.ts) has it do that before each test.

## The factory that hive's own tests use

A test of hive's engine that only needs some factory to run a card through uses a small one made for the tests, in [`test/fixture/factory/`](../test/fixture/factory/factory.yaml), and not one that hive ships. So a change to `factories/default` doesn't break it:

- **It has the shape that the default factory had when it was copied:** the same steps, workers, starts, gate and edges. The two are changed apart from then on. [`test/fixture.test.ts`](../test/fixture.test.ts) lists the test factory's by name.
- **It writes hive's keys [under `x-hive`](step-keys.md#the-same-keys-under-x-hive),** such as `may` and `label`, and none of them flat. A test of the flat form turns its copy of the factory flat with `flatten` of `test/fake-claude.ts`, or writes a factory of its own.
- **Its prompts are a line or two each.** A test that needs a prompt to say something has the words in the test factory's prompt, and says so in a comment.
- **A test reaches it by `FACTORY` of `test/fake-claude.ts`,** or by `newRun` and `copyOfFactory` there.
- **A card that starts through a space whose `hive.yaml` says `factory: default` goes through a copy of it too,** as in `test/watch/watch-space.test.ts`. hive's `factories/default` and `factories/docs` [import their steps from GitHub](the-factory-spec.md#changing-hives-own-factories), and no test may ask GitHub for them. So `fetchShipped` of [`test/factory/shipped-shared.ts`](../test/factory/shipped-shared.ts) puts a copy of the test factory in the home folder that `test/fake-claude.ts` makes for each test file, where hive keeps what it has fetched, at the commit that the import files name. The copy for `docs` has the workers `writer` and `editor` in place of `foreman` and `reviewer`. Beside each copy it puts the export manifest, `warp-factory-component-exports.yaml`, with the one [bundle](the-factory-spec.md#bundles) that the import names. A test that would fetch over the network all the same fails, since `test/fake-claude.ts` sets git's `GIT_ALLOW_PROTOCOL` to `file:ext`.
- **What the prompts of `default` and `docs` say is tested in `johngaynor/hive-factories`,** where they are. Here, `test/factory/factory.test.ts` only checks the files of hive's two folders and what they import.
- **The files under `test/` that name a shipped factory are on a list in `test/fixture.test.ts`,** each with why. A file names one when its text has `factories/default` or `factories/docs`, or what hive prints of one, such as `hive's factory default`. That test fails when another file does so, and when one on the list no longer does. It looks only at the text, so a test that reaches a shipped factory without naming it, as `test/watch/watch-space.test.ts` does, isn't on the list.
- **A change to a file under `test/fixture/` runs all the tests** with [`hive test --changed`](#test-areas), since hive can't tell by its path which tests use it.

## The compile cache of the hives that the tests start

Most of the time that hive takes to start goes to node loading hive's own modules. So a test file that imports [`test/fake-claude.ts`](../test/fake-claude.ts), itself or through another helper, has the hives that it starts share node's compile cache, and a start takes less time once an earlier hive of the file has ended by itself and saved what it compiled:

- **The cache is in a temporary folder,** `hive-compiled-` and some letters in the system's temporary folder, which `NODE_COMPILE_CACHE` names. It isn't in the temporary home folder that the tests get, since tests look at what that holds.
- **Each test file has a folder of its own,** which starts empty, so the first hive that a file starts is a slow one. The file's process removes the folder as it exits, so a run that gets to its end leaves none behind.
- **A run that is stopped partway leaves the folders of the files that were running,** such as with Ctrl-C or when hive ends one that hangs, since a signal then ends their processes before they can remove them. The temporary home folders of those files stay too. You can delete them once no tests run.
- **A real hive runs without it.** Only the tests set the variable.

[`test/compile-cache.test.ts`](../test/compile-cache.test.ts) checks that the cache is used, and that its folder is gone after a process that ended by itself.

## How hive's own tests are dealt out to shards

With `TEST_SHARD`, such as `2/12`, hive's own tests run only that shard of the test files. [The checks on a pull request and on a push to `main`](what-a-repo-needs.md#what-a-repo-needs) run them that way, and so can [the dispatcher](#taking-turns-with-the-tests). [`test/shards.ts`](../test/shards.ts) deals the files out by how long each takes, so that the shards end at about the same time:

- **[`test/times.txt`](../test/times.txt) lists how long each test file takes.** Each line has the seconds, a space and the path of a file, as in `165.4 test/space/space-commands.test.ts`, in the order of the paths. The seconds are measured, from the file's start to its end, on whichever machine ran it. A time from GitHub's runners fits beside one from a rented machine, though those runners are somewhat slower: the tests of `dispatcher-refuses`, before it was split, took 84.8 seconds there and 75.0 on a rented machine. Nothing changes the list by itself, so change a line when a file has become much slower or faster. A line that isn't the seconds, one space and the path of a test file, or that lists a file again, fails the run before any test starts, with a message that says which line it is. Only empty lines are passed over. A list that can't be read fails the run too, with why. With no list, all files count the same.
- **Every test file needs a line.** `test/shards.test.ts` fails when one has none, and names it. To get the time of a new file, run its area alone, as in `hive test card/run`, and take the `duration_ms` near the end of what it prints, in seconds with one decimal: `6204.1` is `6.2`. Or read its line in the log of its pull request's checks, as below.
- **`TEST_TIMES=1` prints the measured times.** `TEST_TIMES=1 npm test` prints a line for each file that ran at its very end, in the form and order of the list. The checks on a pull request and on a push to `main` set it, so the end of `npm test` in the log of each shard has the times of its files.
- **The checks on a pull request and on a push to `main` run every shard.** `test/shards.test.ts` fails when [`.github/workflows/tests.yml`](../.github/workflows/tests.yml) runs on anything but a plain `pull_request` and a `push` whose only filter is `branches: [main]`, when its list of shards isn't exactly `1/N` to `N/N` in order, such as when one is missing or is there twice, or when its job `tests` doesn't need the job `shard`.
- **The longest file is dealt first.** Each file goes to the shard whose files so far take the least time, or the lowest-numbered of them when several do. Files with the same time go in the order of their paths.
- **A file that isn't listed is dealt and started before every listed one,** and counts as the longest listed time, so that a long one doesn't start late and run by itself at the end. A line for a file that isn't there, or isn't in the areas that run, deals out nothing.
- **A shard runs its longest files first,** so that none of them runs by itself at the end. A run without `TEST_SHARD` does that with all of its files.
- **`TEST_WITHOUT` leaves areas out,** such as `herdr/mod-check`, or several with a space between them, since the dispatcher runs each of those [on the machine that it is pinned to](#a-test-area-that-runs-on-one-machine). Their files are neither run nor counted, with and without `TEST_SHARD`, and the shards are dealt out from the files that are left. A run or a shard with no file left passes.

## Taking turns with the tests

Run a dispatcher in a terminal of its own, from any folder, and your computer runs one run of the tests at a time, whichever repo it is of:

```sh
hive dispatcher
```

[In Herdr](your-cards-in-herdr.md#the-issues-the-settings-and-the-chat), Start in the bottom bar's Services widget, at the size Regular, does the same, and also starts the watch and the notifier if those are off. [Other machines](#running-the-tests-on-other-machines) can take runs from it too, one at a time each.

Every `hive test` then hands its run to it, whether an agent or you started it. It says which machine runs the tests, prints the output as it comes, or [once the run has ended](#the-tests) for an agent, and ends as the tests did.

- **But not at a step whose [services are up](step-keys.md#bringing-up-a-steps-services).** Its `hive test` runs the tests on this Mac, in the card's worktree, in the same sandbox as with no dispatcher, since the stack is here and not on another machine. They get each `<NAME>_HOST` and `<NAME>_PORT` from `.hive-services.env` in their environment, so a test can connect to the services as the agent does, and only those, so the file can't set `PATH` or such. It says `The card's services are up, so the tests run here.` When a link or a folder is there, or the file can't be read, the tests still run here, with none of those variables, and it says which of these it is. Once such a run has ended, passed or failed, hive keeps a copy of the `test-results` folder that the repo's Playwright tests leave in the worktree, with their traces, screenshots and videos, in `hive-test-results/<step>-<time>/` in git's own folder for the worktree, so no commit takes it and it goes when the worktree does. It prints `Kept Playwright's output of this run in <folder>: 1 trace, 3 screenshots, 0 videos.` before the tests that failed. A run that leaves no `test-results`, or that was stopped, keeps nothing and says nothing. The build, review and qa agents name the folder in their hand-offs, and the pull request lists each one, with the Done when items that qa saw work. The review agent runs `hive test` once at a step whose services are up, for that proof, and otherwise runs no tests. The qa agent runs `hive test` with Playwright checks of its own, one for each Done when item that shows in the app, each with a screenshot, and removes them once the run has ended. These runs don't wait in the dispatcher's queue, so two such cards can run their tests at once. A step whose stage has `x-services: none` goes through the dispatcher, whatever file is in the worktree, and so does a `hive test` that you run yourself.

- **Each card has a queue of its own,** and so has each [routine](routines.md#routines), and each checkout where you run `hive test` yourself. The queues take turns, so no card's or routine's runs make the others wait for all of them. Only a run of [a pinned area](#a-test-area-that-runs-on-one-machine) takes no turn: it goes before all of these on its machine, and its queue keeps the turn that it had. When a run ends, the next one starts at once.
- **A step can have its runs go first.** The runs that `hive test` hands in at a step whose stage has `x-tests: first`, as [the default factory's fast step](the-default-factory.md#the-default-factory) has, go out before every other run that waits, whichever queue's turn it is: a run of all the tests, a run of some areas, and each shard. Only a run of [a pinned area](#a-test-area-that-runs-on-one-machine) goes before them, on its machine. When the runs of several queues are first, those queues take turns among themselves in the same way, and the others take theirs again once no first run waits. A first run gets the next worker that is free, by the tiers as any run does. No run that is running is stopped or put back for it. One that goes back in its queue, or waits while the dispatcher starts again, is still first. hive refuses any other value of `x-tests`, and a step without it takes its turn as any other. The runs of any other step, of a routine and of a `hive test` that you run yourself are never first, and neither is a run that a `hive test` of an older hive hands in.
- **The watch and the Herdr panel say where a card's tests run,** such as `build is running the tests on this Mac`, or their place in line, such as `build is waiting to run the tests, 2nd in line`. Once your computer [has a name](#running-the-tests-on-other-machines), that is there in place of `this Mac`. The place goes by the order in which the runs would go out now, so a place can also move back when a run of another queue comes in.
- **A run of only [some areas](#the-tests) keeps them,** also when it goes back in its queue or [the dispatcher starts again](#when-the-dispatcher-stops). A dispatcher that still runs an older hive would run all the tests instead. So `hive test` with areas then cancels its run, and says to start the dispatcher again.
- **A run can go as shards on several machines at once,** when the repo's `hive.yaml` on the default branch on GitHub says `test-shards: true`, which sets no most, or a whole number of 2 or more, such as `test-shards: 4`, which is the most shards that a run goes as. With `test-shards: false`, or without the key, no run is split. Anything else is a problem of the file: `test-shards has to be true, false or a whole number of 2 or more, not 1`. hive's own says 32, which is the most machines that the dispatcher rents, so it is no limit in practice. Each shard is a run of its own in the card's queue, and its `just test` gets `TEST_SHARD=1/4`, `2/4` and so on, as CI gives it, so the repo's tests have to run only that shard of their files then, as hive's `test/run.sh` does. How many shards there are is the smallest of three numbers: one for each 100 seconds that the tests took before, as the next point says, `test-shards` when it is a number, and how many machines are free. `hive test` says which decided, and the first of them in this order when they are the same: `The tests run as 6 shards, by how long they took before`, `The tests run as 4 shards, as the repo's hive.yaml says`, or `The tests run as 3 shards, one for each machine that is free`. That last run gets `TEST_SHARD=1/3` to `3/3`. For the machines, `hive test` asks the dispatcher how they stand, just before it hands the run in, and only when the tests took long enough for 2 shards or more. The spare machine that the dispatcher keeps at the level [`aggressive`](rented-machines.md#let-hive-rent-by-itself) doesn't count as free there. The level itself changes nothing of the number. A [pinned area](#a-test-area-that-runs-on-one-machine) of the run goes in beside the shards and isn't counted, so it or a shard may have to wait: with 2 machines free and one area pinned, 3 runs go in, the pinned one and 2 shards. The pinned areas are handed in first, and the shards only once the dispatcher has taken each of those, so no shard of the run takes the machine from them. When a run waits, fewer than 2 machines are free or the dispatcher can't say how they stand, the run isn't split, and its tests get no `TEST_SHARD`. `hive test` then says why: `The tests run as one, since 1 run waits for a machine.`, or with the number of runs that wait, but for [pinned ones](#a-test-area-that-runs-on-one-machine), `The tests run as one, since fewer than 2 machines are free.`, or `The tests run as one, since the dispatcher can't say which machines are free:` with why. When a pinned area goes in beside them, each of these starts with `The other tests run as one`. When the run does go as shards, and one shard held up the last such run, `hive test` also says so, as in `The shards of the last such run were uneven: shard 1 of 8 took 289 seconds, and the others 77 on average.` It says this when the slowest shard took more than twice as long as the others did on average. It goes by the newest run in [its history](#what-the-tests-use) that went as shards, each of which has a line with the run's `split` and passed, and that was of the same tests in the same repo, with the same areas left out. It passes over runs that went as one. With no such run, it says nothing of it. This changes nothing of how the run goes: it only shows that the repo's tests could be dealt out to the shards better. Once the shards are handed in, free workers take them side by side, and a shard whose machine another run took in the meantime waits its turn. The Services tile of hive-v3 says which shard started where, as in `Started on mini (shard 2 of 4)`. The watch and the Herdr panel say so too, as in `build is running the tests in 4 shards, on mini, this Mac, with 2 waiting`, with the tests of all the shards in its count. The tile [Test runs](your-cards-in-herdr.md#your-cards-in-herdr) there has the shard, such as `2/4`, on the row of each machine that runs one. `hive test` says that the tests run as shards, and when each ends, and once all have ended, it prints what each printed, in their order, under `Shard 1 of 4:` and so on, then the tests that failed in any of them. It passes only when each shard passed, its count of tests is the sum of theirs, and its line in the log has the time from its start to the end of the last. Each shard is counted in [hive compute](#what-the-tests-use) by itself, on its own machine. A shard that [the hour](#taking-turns-with-the-tests) ends, or that no test reported in for 5 minutes, ends the run as failed, and the others are cancelled. A test that failed doesn't cancel them. Stopping `hive test` cancels them all. A [routine's](routines.md#routines) run, one at a step whose [services are up](step-keys.md#bringing-up-a-steps-services) and one with no dispatcher aren't split into shards, and their tests get no `TEST_SHARD`. Nor are the runs of a repo with no `test-shards` or with `test-shards: false`, and those when hive can't read `hive.yaml` on GitHub, which it then says. A dispatcher that still runs an older hive would run all the tests in each shard. So `hive test` then cancels its shards, and says to start the dispatcher again.
- **A run goes as one shard for each 100 seconds that its tests took before,** to the nearest whole number, with a half rounded up. So 149 seconds go as one run, 150 as 2 shards and 630 as 6, when `test-shards` and the free machines allow it. With fewer than 150 seconds, `hive test` says nothing of it. The 100 is `SECONDS_A_SHARD` in [`src/runner/tests.ts`](../src/runner/tests.ts), a constant that no key of `hive.yaml` changes.
  - **The seconds come from [hive's history](#what-the-tests-use)** in `~/.hive/compute.jsonl`. They are the median of the newest 5 runs that count, or of as many as there are when there are fewer, since machines differ in speed and one run alone would swing the number. With an even number of runs, it is the mean of the two in the middle.
  - **A run counts when it is of the same tests and passed:** of the same repo and the same areas, in any order, or of all the tests, and with the same areas left out, which is none without a pinned one. A run that went as shards counts with the sum of the seconds of its shards, which have the same `split` there, and it ended when the last of them did. It counts only when each of its shards has a line and passed. A shard with no `split`, from before hive kept that, is part of no run, so it doesn't count.
  - **With no run that counts, it goes as one,** and `hive test` says `The tests run as one, since hive has counted no run of these tests that passed, so it can't tell how long they take.` When the history can't be read, it says `The tests run as one, since hive can't read how long these tests took:` with why.
  - **A run of some areas goes by the same rule,** whether you name [the areas](#test-areas) or `hive test --changed` picks them. Each shard gets the run's areas beside its `TEST_SHARD`, so the repo's tests have to deal out only the files of those areas.
  - **When the run holds a [pinned area](#a-test-area-that-runs-on-one-machine), all of this is of the rest:** all the tests, or the areas that were asked for and aren't pinned themselves, with the pinned ones left out. A run that left out nothing, such as one with no dispatcher or one that was asked for without the pinned area, or that left out something else, doesn't count for it. Both messages then start with `The other tests run as one`. When only pinned areas were asked for, there is no rest to split, and `hive test` says nothing of it.
- **A test area can be pinned to one machine,** with `test-on` in the repo's `hive.yaml`, as [below](#a-test-area-that-runs-on-one-machine). A wider run that holds the area hands it in as a run of its own, beside its shards or the one run of all else.
- **The tests run in a fresh folder,** in `~/hive-tests`, which goes when they end, and not in the checkout. Only you can open `~/hive-tests`. The run's folder there holds only the checkout and the tests' report. What hive keeps of the run itself, such as which process holds it, is in `~/.hive/test-runs`, which the tests can't read or write in [their sandbox](#taking-turns-with-the-tests) on a Mac, so nothing that they put in their folder is written through or holds up a later run. They get the checkout as it stood when the run was handed in, with what isn't committed and without what git ignores, such as a `.env` or `node_modules`. It is a git repo with one commit, which hive makes with none of your git config or the system's, so that a config that tests wrote runs nothing then. So `just test` has to set up all that it needs, and `just` has to be on the `PATH` of a login shell, which on a Mac is set in `~/.zprofile`.
- **They get the environment of the dispatcher's terminal,** or of a login shell for a dispatcher that [starts by itself](#a-dispatcher-that-starts-by-itself), and not that of `hive test`, without [hive's keys](#the-tests), and without `GH_TOKEN`, `GITHUB_TOKEN` and `SSH_AUTH_SOCK`, also when your shell's profile sets them.
- **On a Mac, they run in a sandbox that keeps your keys and sign-ins from them,** with macOS's `sandbox-exec`, on the dispatcher's computer and on [each other machine](#running-the-tests-on-other-machines):
  - They can't read or change what [an agent's commands](what-an-agent-can-do.md#what-an-agent-can-do) can't read either: `~/.hive`, `~/.ssh`, `~/.config/gh`, `~/.netrc`, `~/.git-credentials`, `~/.config/git/credentials`, `~/.npmrc`, `~/.docker/config.json`, `~/.kube/config`, `~/.aws`, `~/.config/gcloud`, `~/.azure`, `~/.okta`, `~/.vault-token`, `~/.terraform.d`, `~/.terraformrc`, `~/.gnupg`, `~/.pgpass`, `~/.pypirc`, `~/.claude.json`, `~/.claude/.credentials.json` and what else starts so, `~/.claude/history.jsonl`, `~/.claude/projects`, `~/.zsh_history`, `~/.bash_history` and `~/.zsh_sessions`. Nor can they where the environment of the machine that runs them has moved those: gh's folder at `GH_CONFIG_DIR`, or else at `$XDG_CONFIG_HOME/gh`, git's `$XDG_CONFIG_HOME/git/credentials`, and the `.credentials.json`, `.claude.json`, `history.jsonl` and `projects` in your own `CLAUDE_CONFIG_DIR`. Those last four aren't kept from the tests of a `hive test` that an agent starts in API mode and that runs in the checkout, since [Claude Code keeps that variable from it](what-an-agent-can-do.md#what-an-agent-can-do). Both sandboxes go by one list. Nor can they make or remove the folders that these are in, such as `~/.docker`, `~/.kube` or `~/.config` where it isn't there yet, nor make `~/.aws`, `~/.azure`, `~/.config/gcloud`, `~/.okta`, `~/.terraform.d` or `~/.gnupg`. So tests that sign commits with GPG, or use Terraform's plugins from `~/.terraform.d`, fail in the sandbox. Nor can they read or change `~/Library/Keychains`, or ask the keychain for a key, such as with `security`.
  - They can write only their own folders, the temporary ones, `/dev` and the package caches. Their own folders are the run's folder in `~/hive-tests` or, with no dispatcher, the checkout and its git folders. The temporary ones are `$TMPDIR`, `/private/tmp`, `/private/var/tmp` and `/private/var/folders`. The package caches are `~/.npm`, `~/.cache` and `~/Library/Caches`. Any other write fails with `Operation not permitted`. So they can't replace a program that runs later outside the sandbox, such as `node`, `gh`, `just` or `claude`, wherever it is installed, nor a mod of Herdr's in `~/.config/herdr-app/mods`. The caches stay writable, but for the two folders in them that `npx` and corepack run code from, which a point below names. Any other code that a tool later takes from a cache and runs outside the sandbox isn't covered. That goes for `npx` too: what it newly installs can come from npm's cache in `~/.npm/_cacache`, which the tests can change.
  - Nor, even in those folders, can they change what would run later outside the sandbox: the checkout of hive that runs them, your shell's profiles, such as `~/.zshrc`, `~/.zprofile` and `~/.profile`, `~/.config/fish`, git's own config, which is `~/.gitconfig` and the folder `~/.config/git`, and `$XDG_CONFIG_HOME/git` too where that is set, Claude Code's `~/.claude`, with its settings and their hooks, Claude Code's `~/.claude.json`, with the MCP servers that it starts, and `~/Library/LaunchAgents`. Nor can they move away the folders that these are in, or make one of those that isn't there, such as `~/.config` or `~/.claude` as a link to a folder that they can write.
  - Nor can they change `~/.npm/_npx` or `~/.cache/node/corepack`, from which `npx` and corepack later run code without checking it, or move away or replace either folder or one above it. hive makes these two and `~/Library/Caches` where they are missing, before the sandbox starts, so the rest of the caches can be written in a new home folder too. So a test that has `npx` or corepack fetch something new fails. Have the repo's own dependencies hold such a tool instead. The two folders are covered only at these places, and not where npm's settings, `COREPACK_HOME` or `XDG_CACHE_HOME` have moved them.
  - They can't connect to or open Docker's socket, in `~/.docker/run` or at `/var/run/docker.sock`, through which they could start a container that has your home folder. So a repo whose tests need Docker itself, such as with testcontainers, can't use it in the sandbox. [A step's services](step-keys.md#bringing-up-a-steps-services) still work, since the tests reach them over TCP.
  - They can't connect to or open the ssh-agent's socket, through which they could use your ssh keys, even when they find it themselves: not the one that `SSH_AUTH_SOCK` names where hive runs, nor any of launchd's `Listeners` in `/private/var/run/com.apple.launchd.*`. Nor can they move away a folder above that socket or Docker's, which would put it at another path.
  - Where one of these is a link, both the link and where it leads are kept from them.
  - They can connect to a Unix socket only in their own folders, as above, and in `$TMPDIR`, and to three of the system's: `/private/var/run/mDNSResponder`, which looks up the names of hosts, and `/private/var/run/syslog` and `/private/var/run/asl_input`, which take what goes to the system log. Any other is refused, wherever it is, since the program that listens there, such as a tmux server, Colima, Podman, OrbStack or a password manager's agent, runs outside the sandbox and could run something for them. So tests that use a local service through another socket fail, such as Postgres in `/tmp`, and so do those that make a socket of their own in `/tmp` and connect to it, though they can write there. Have them use TCP, which goes on as ever, or a socket in `$TMPDIR`. This doesn't cover the sockets that other programs of yours have in the same `$TMPDIR`, which the tests can still reach, but for Docker's and the ssh-agent's at the places above. A second ssh-agent there, which `SSH_AUTH_SOCK` doesn't name, can be reached too. Nor does it keep the tests from moving any other socket, or the folder that it is in, from another folder that they can write, such as `/private/tmp`, to one where they can connect to it.
  - They can't start an app or a `.command` file with `open`, which LaunchServices would run outside the sandbox with all your rights, nor have launchd make a job, nor send another app an Apple event, for the same reason.
  - All else is as it was: they can reach the network, and read the files in your home folder that aren't kept from them above, though they can't write them. So a key or sign-in that you keep anywhere else in it, such as one that a tool of your own writes, is theirs to read. `ps` and `top`, which macOS has run as root, start outside the sandbox, since nothing inside it may start such a program. Neither runs anything else. Any other such program, such as `sudo`, can't start there.
  - When the sandbox can't start, the machine takes no runs, and says why. A test that starts a sandbox of its own can't have it start inside hive's. One that runs `hive worker` or `hive dispatcher` itself, as hive's own tests do, goes on in hive's sandbox, by a mark that it puts in `HIVE_SANDBOX`. So a test that starts one with an environment of its own has to pass that variable on. The mark counts only inside hive's sandbox.
  - A computer without `sandbox-exec`, such as one with Linux, runs them with no sandbox, as before. The dispatcher and `hive worker` say so when they start. Only a rented machine whose image was made since `rent/image.sh` makes a user for the tests runs them as [that user](rented-machines.md#the-user-that-the-tests-run-as), who can't use `sudo` or read your home folder there, with their folders in `/var/lib/hive-tests`.
  - Tests that run with no dispatcher, in the checkout, run in the same sandbox, whether you, a card's agent or a routine's runs `hive test`. Where it can't start, `hive test` fails and says why, and the tests don't run. In the checkout, they also can't write what of git's folders could have git run a program, or what hive keeps there: the shared git folder's `config` and `hooks`, the git folders of the repo's submodules, in its `modules` and in that of the checkout's own git folder, and of its other worktrees, those that are made while they run too, the checkout's `.git`, and the `commondir`, `gitdir` and `config.worktree` of the checkout and of the repo's main one, and every file of hive's in git's folders, whose names start with `hive-`, such as a card's `hive-run.json` and its hold, but for the report of their run. Commits and other git in the checkout work as ever, but `git worktree add` and `git worktree remove` don't. With no dispatcher, `hive test` doesn't run the tests of the checkout of hive that runs it, since they would write its `node_modules`, which hive runs outside the sandbox. Start the dispatcher, or run `just test` yourself there.
- **Tests that run in the checkout get the environment of `hive test`,** with no dispatcher or at a step whose services are up, on a Mac or not. It comes without [hive's keys](#the-tests), and without `GH_TOKEN`, `GITHUB_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN` and `ANTHROPIC_AUTH_TOKEN`, so that a tool that a test runs doesn't use your GitHub or Claude account by itself through one of them. That doesn't keep them from code that means harm: `hive test` still has them in its own environment while the tests run, and [such code may be able to read them there](what-an-agent-can-do.md#what-an-agent-can-do). Any other token in the environment is there for the tests. A repo whose tests need one of these four has to give it to them in a variable with another name.
- **`hive test` takes the control sequences that start with an escape character out of what the tests print,** but for colours. Among them are those that set the clipboard, clear a line or the screen, or move the cursor: OSC, DCS, APC, PM and SOS, each CSI other than a colour, and the shorter ones. That goes for what the tests write to stdout and to stderr, and also for the file of each run that [a routine](routines.md#routines) keeps.
  - The forms of these sequences that start with one control character in place of the escape character still come through, such as U+009B for a CSI and U+009D for an OSC, which are the bytes `0xc2 0x9b` and `0xc2 0x9d` in UTF-8. Some terminals act on them, and can then clear a line or set the clipboard.
  - Colours, which are the CSI sequences of digits, `;` and `:` that end in `m`, and with them bold and the like, come through byte for byte, and so does all other text. A carriage return or a backspace does too, so a progress bar still works, and can write over its own line.
  - An OSC, DCS, APC, PM or SOS that is broken off, or that hasn't ended after 4,096 bytes or by the end of the run, loses only its start. The rest of it shows as text, so it can't hide what the tests print after it.
  - Tests that run in the checkout, as with no dispatcher or while a step's services are up, still write to the terminal as they are, with all of their control sequences.
- **A run has 1 hour,** from when its tests get their turn, and nothing changes that. Then the dispatcher stops them with all that they started, but for what may be missed once its parent has ended, as the next point says, such as a process started with an environment made from nothing, and on a Mac a program of macOS's own, such as `/bin/sleep`. Its `hive test` says so and fails, and the next run starts. The wait in the queue doesn't count, and has no limit. The hour goes by the clock, so time that your computer sleeps meanwhile counts.
- **At every end of a run, the worker stops what its tests started and left running,** whether they passed, failed or were stopped, also a server that they meant to leave for the next run:
  - What runs then gets a TERM. What starts after that in a group of its own gets one too once its parent has ended, and not before, so that a server can still run what cleans up after it. What is still there 10 seconds after the first TERM gets a KILL.
  - The worker finds these processes by their parent, and by a variable that hive puts in the environment of the tests, `HIVE_TEST_RUN_` and the name of the run, such as `HIVE_TEST_RUN_1797997984_1413`, which all that they start gets from them.
  - Once its parent has ended, a process whose environment `ps` doesn't show with that variable may be missed, and goes on: one that was started with an environment made from nothing, on a Mac a program of macOS's own, such as `/bin/sleep`, on Linux one that keeps others from reading its environment, such as `ssh-agent`, and one that writes over its environment to change its title in `ps`, as nginx does.
  - When `ps` can't tell what runs, such as when no more processes can start, the worker tries again for a few seconds. `hive test` then says after the tests' output that some of what they left may go on.
  - On a rented machine where the tests run as [a user of their own](rented-machines.md#the-user-that-the-tests-run-as), all that this user still runs is stopped, however it was started.
- **Stopping `hive test`** takes its run out of the queue, or stops its tests, at once. So does killing it, about 30 seconds later.
- **`hive dispatcher purge` cancels every run that the dispatcher has,** waiting or running, such as when the rules for test runs have changed while many wait. The tests of each run that a machine has stop there. `hive dispatcher purge --waiting` cancels only the runs that wait, and each run that a machine has goes on to its end, so that the queue is cleared without throwing away tests that are partway through. It prints a line for each card, routine or checkout that had runs cancelled, by the name that the Services tile of hive-v3 uses, as in `LAB-1228: 4 runs cancelled`, then `7 runs cancelled. Each hive test has ended as failed, and says to run the tests again.`, and ends with 0. Each of those `hive test` prints `The dispatcher's runs were purged, so this run was cancelled. Run the tests again.` and ends as failed, once also for a run in shards, with no list of failed tests. The Services tile of hive-v3 says `Cancelled, since the dispatcher's runs were purged` for each run. The dispatcher goes on, and takes the next `hive test` as ever. With no runs, it prints `The dispatcher has no runs to cancel.` and ends with 0, and with no dispatcher running, it says so and ends with 1.
- **`hive dispatcher cancel <number>` cancels one run,** waiting or running, such as one that stands still or that you know will fail. When a machine has the run, its tests stop there. The runs of every other `hive test` go on. The number is the run's `id` in `~/.hive/dispatcher/runs.db`, which has each run's checkout and status too, so this lists the runs that wait or run: `sqlite3 ~/.hive/dispatcher/runs.db "SELECT id, checkout, status FROM runs WHERE status IN ('waiting', 'running')"`. It prints `Cancelled run 12, of LAB-1228.`, with the name that `hive dispatcher purge` counts the run under, and ends with 0. The run's `hive test` prints `This run was cancelled by hand, with hive dispatcher cancel. Don't run the tests again. In a step, end the step as needs-human, and say that the run of the tests was cancelled.` and ends as failed. The Services tile of hive-v3 says `Cancelled by hand` for it. Each shard and each [pinned area](#a-test-area-that-runs-on-one-machine) of a `hive test` is a run with a number of its own, and the dispatcher cancels only the one that you name. That `hive test` then ends as failed, says so once, and cancels its other runs by itself. When the dispatcher has no run of that number, it prints `The dispatcher has no run 12. It may have ended already.`, and with no dispatcher running, it says so. Either way it changes no run and ends with 1.
- **Ctrl-C stops the dispatcher,** and you can [start it again at any moment](#when-the-dispatcher-stops). While none runs, a new `hive test` runs the tests in the checkout.
- **It starts itself again after a change to hive's own code,** once the checkout of hive that it runs from has the commit, [with no run lost](#when-the-dispatcher-stops).

There is one dispatcher for the computer, and it keeps its files in `~/.hive/dispatcher`. It listens on port 4483, on `127.0.0.1` alone, so that only this computer reaches it, unless you [name one more address](#listening-on-one-address) in `~/.hive/address` for other machines. Set `HIVE_DISPATCHER_PORT` in its terminal for another port, or in your login shell's profile for one that [starts by itself](#a-dispatcher-that-starts-by-itself).
The file `did.jsonl` there has what it did, for [the Services tile of hive-v3 in Herdr](your-cards-in-herdr.md#your-cards-in-herdr).
The file `off` there names the machines that are [switched off](#running-the-tests-on-other-machines) for test runs, which `hive machine off` and `hive machine on` write. [Giving a rented machine back](rented-machines.md#what-hive-keeps-for-a-name) takes its name out too. The dispatcher reads it every second.
The file `held` there names the machines that [get no more runs](#running-the-tests-on-other-machines) since runs failed on them before any test. The dispatcher adds a name, `hive machine on` takes it out, as [giving a rented machine back](rented-machines.md#what-hive-keeps-for-a-name) does, and the dispatcher reads the file every second.
In `off` and `held`, a line that starts with `#` counts for nothing, so hive writes a machine's name that starts with `#` or `\` with a `\` before it.
The file `tiers` there gives the [tier](#running-the-tests-on-other-machines) of each machine that isn't in tier 1, which `hive machine tier` writes. The line of a rented machine goes when [it is given back](rented-machines.md#what-hive-keeps-for-a-name). The dispatcher reads it every second too.
The file `shown` there names the machines that have [shown that they can run tests](#running-the-tests-on-other-machines), each with what it ran them with. The dispatcher writes it, and reads it when it starts.
The file `prices` there gives [what each rented machine costs](#what-rented-machines-cost) for an hour, which `hive machine price` writes. A machine's line goes when [it is given back](rented-machines.md#what-hive-keeps-for-a-name). The dispatcher reads it every second, as it does `off` and `tiers`.
The file `rent-level` there has the level at which the dispatcher [rents machines by itself](rented-machines.md#let-hive-rent-by-itself), which `hive rent level`, and hive-v3's Autoscaler and Test balance in Herdr, write. A level that was set for a while has a line of its own above that one, with the moment at which it ends. The dispatcher reads the file each time that it looks whether to rent, every 15 seconds. It also reads it every second, and as a run is given or gone, to [note the level](#the-file-of-what-they-cost) for a machine that connects.
The file `rent-idle` there has [how many minutes a rented machine has no run](rented-machines.md#set-how-long-a-machine-has-no-run-before-it-is-given-back) before the dispatcher gives it back, such as `5`, which `hive rent idle` writes. The dispatcher reads it each time that it looks whether to rent. With no such file, it is 1 minute.
The file `rent-spike` there has the moment at which [a spike](rented-machines.md#rent-a-spike) was asked for, which `hive rent spike`, and Spike of hive-v3's Test balance in Herdr, write. The dispatcher reads it each time that it looks whether to rent, and removes it as it takes the spike or drops it.
The file `aws-profile` there has the name of [the AWS profile that hive asks AWS with](rented-machines.md#rent-and-give-back-with-hive), which `hive rent profile <name>` and `hive rent profile --make` write and `hive rent profile --none` removes. hive and the dispatcher read it each time that they run `aws`. With no such file, they use this computer's own sign-in.
The file `up` there has [since when each other machine is up](#what-rented-machines-cost), which the dispatcher writes.
The file `load.jsonl` there has how many machines and runs there were, for [the charts of hive-v3's Test balance and Scaling trends in Herdr](your-cards-in-herdr.md#your-cards-in-herdr). While it runs, the dispatcher adds a line to it once a minute, which only you can read, such as `{"time":"2026-12-22T14:15:00.000Z","own":4,"rented":6,"running":6,"shards":2,"waiting":3}`. `own` is how many machines without a price are connected and not switched off, with this computer, and `rented` how many with a price are connected, also one that is switched off. `running` is how many runs a machine has, where each shard is one, `shards` how many of those are a shard, of all the tests or of some areas, and `waiting` how many wait, where a run in shards is one, and only while no machine has any of its shards. A line from before hive counted the shards has no `shards`. The time while no dispatcher ran has no lines. When a line can't be written, the dispatcher leaves it out, and says why once. The file has the last 30 days: the dispatcher drops the lines that are older as it starts, and once a day while it runs. When it can't, it goes on, leaves the file as it was, and says why once.
The file `scaler.jsonl` there has [which machines the dispatcher rented and gave back by itself, which rents were refused and when the level changed, each with why](rented-machines.md#see-what-the-dispatcher-rented-and-gave-back-and-why), in the last 30 days.
It also makes two tokens there on its first start, which only you can read, and refuses every request without the one that it takes. hive reads them from there by itself, and never prints them:

- **`token` is for the workers.** From another computer, it can only take runs and say how they went. From the dispatcher's own, it can also read a run's output and cancel a run, which is kept for an older `hive test`. It is the one that you [copy to each of the other machines](#running-the-tests-on-other-machines).
- **`own-token` is for this computer alone,** where `hive test`, the watch and the Herdr panel use it. Whoever has it here can run any command as you, on each machine that takes runs. So never copy it. The dispatcher takes it from no other computer.

For a new one of either, stop the dispatcher, remove the file and start the dispatcher again. After a new `token`, copy that to each of the other machines again.

### A dispatcher that starts by itself

On a Mac, one command has launchd start the dispatcher at once, at each login, and again when it crashes, is killed or ends with an error. launchd leaves at least 10 seconds between two starts, so one that ran for longer starts again at once:

```sh
hive install dispatcher
```

Another command stops that one, [with no run lost](#when-the-dispatcher-stops), and has it start no more:

```sh
hive uninstall dispatcher
```

- **Once you stop it, it stays off** until the next login, or until you start it, such as with Start in [Herdr's bottom bar](your-cards-in-herdr.md#the-issues-the-settings-and-the-chat). To have launchd start it at once, run `hive install dispatcher` again.
- **One that runs already goes on,** such as one in a terminal, and the install says so. Once that one ends, launchd starts none before the next login or another install.
- **What it says goes to `~/.hive/dispatcher.log`,** which only you can read. When it doesn't run, such as when something else listens on its port, the reason is there.
- **Set `HIVE_DISPATCHER_PORT` in the profile of your login shell,** which on a Mac is `~/.zprofile`, as in `export HIVE_DISPATCHER_PORT=5000`, and then install it again. It gets nothing that you set only in a terminal or in `~/.zshrc`.
- **`node` has to be on the `PATH` of a login shell,** as `just` has to be. The install says so when it isn't there.
- **The checkout of hive has to stay where it is,** since that is the one that starts. Once you have moved it, install the dispatcher again.

When nobody is signed in on the Mac's screen, as when you install it over SSH, it starts at the next login there, and hive says so.

### When the dispatcher stops

The dispatcher starts itself again when the checkout of hive that it runs from comes to a commit with other code, whoever pulled it, such as [a watch on hive's own repo](watching-the-cards.md#watching-the-cards). It sees that within a few seconds, says so, stops its tests and goes on in the same terminal with the new code. A commit that changes only other files, such as this README, or an edit that you haven't committed, doesn't do that. When the new code can't start, such as when it needs a package that isn't installed, the dispatcher ends with the reason, and is yours to start again. Ctrl-C ends it as ever, also while it starts again.

You can also stop it whenever you like, and start it again. No run is lost in either case, also when it was killed, unless what is kept of it on disk was damaged. Each `hive test` that had handed in its run says that it waits for the dispatcher, and goes on by itself once one runs again:

- **A run that waited** is still in its queue, with the same turn.
- **A run on [another machine](#running-the-tests-on-other-machines)** goes on there meanwhile. `hive test` then prints what it missed, with nothing lost or twice, and ends as the tests did. When that machine doesn't come back within 30 seconds of the start, the run goes back in its queue. It also does when the new dispatcher's hive doesn't match the machine's any more.
- **A run on the dispatcher's own computer** stops with the dispatcher, and starts from the beginning. `hive test` says so.
- **A run whose `hive test` is gone** is cancelled about 30 seconds after the start, and never begins if it hadn't. So a restart of the computer, which ends each `hive test`, leaves no runs.
- **A run whose log has a damaged line** is dropped, and all others go on. The dispatcher says which run it dropped, and which line of the log couldn't be read, as in `a-card: run 2 was dropped, since line 4 of its log can't be read: it isn't JSON.` The run's `hive test` fails, and says to run the tests again. A last line that was cut off when the dispatcher was killed doesn't count as damaged: only that line goes, and the run goes on.

The wait for the dispatcher has no limit. Ctrl-C in `hive test` ends it, and cancels the run.

For this, the dispatcher keeps each run's files and output in the folder `runs` in `~/.hive/dispatcher`, which only you can read. They go once the run has ended and `hive test` has read its output. When they can't be written, such as when the disk is full, the run fails and `hive test` says why.

## Running the tests on other machines

First [name the address](#listening-on-one-address) that [the dispatcher](#taking-turns-with-the-tests) is to listen on for other machines, on its computer, such as that computer's Tailscale address. Until you do, it listens on `127.0.0.1` alone, and no other machine can reach it.

Then run a worker on another machine, with that address, and that machine takes runs from the same queues:

```sh
hive worker 100.101.102.103
```

Add the port when it isn't 4483, as in `100.101.102.103:5000`. Each machine runs one run at a time. A waiting run goes to a free machine of the lowest [tier](#running-the-tests-on-other-machines) that has one, and within a tier to the one that asked for work first. Every machine is in tier 1 until you set another, that computer too, so none of them goes first until you do. When every machine of tier 1 is busy or off, the run goes at once to a free one of tier 2, and so on: it never waits for a better one to be free, and a run that has started stays on its machine until it ends. Only a run of [a pinned area](#a-test-area-that-runs-on-one-machine) waits for its own machine, whatever the tiers.

- **The worker goes by its machine's hostname.** Give it another name after the address, as in `hive worker 100.101.102.103 you@mini-1`. Use one that `ssh` on the dispatcher's computer accepts, since the Herdr panel reads by that name how busy the machine is. For that, `ssh` has to get in without asking for anything, so use a key, and connect once by hand first so that it knows the machine. One that `ssh` can't read still shows its run there. Two workers can't have the same name.
- **The worker warns of a network that may not encrypt.** Others on such a network could read your code, or answer in the dispatcher's place and run commands on the worker's machine.
  - `hive worker` and `hive install worker` each warn when the address is neither loopback nor one of Tailscale's, [as the dispatcher does](#listening-on-one-address), and then go on all the same.
  - A name, such as `mac.local`, is judged by all the addresses that it leads to, and one that may not encrypt is enough for the warning.
  - When the name can't be looked up within 2 seconds, they say that hive can't tell whether the network encrypts, and go on too.
  - A worker warns once at each start, and not again for each run. It looks a name up again each time that it reaches the dispatcher, but doesn't judge it again. So when the name leads to another address later, on a network that may not encrypt, the worker uses that with no warning until its next start. An IP address in place of the name closes that gap.
- **You can name the dispatcher's computer too,** so that `hive test`, the dispatcher's terminal, the report of a [routine](routines.md#routines), [the log](the-log.md#the-log), [`hive compute`](#what-the-tests-use), the watch and [the Herdr panel](your-cards-in-herdr.md#your-cards-in-herdr) name every machine in one way. Put the name in the file `~/.hive/name` on that computer:

  ```sh
  echo john-ms-m5m > ~/.hive/name
  ```

  It counts at once, also while the dispatcher runs. No worker can have the same name, nor that name with a user in front, with `.local` after it or in other capitals. One that does gets no runs and says so. That goes for a worker that had the name before too, once it has ended the run it has. `hive dispatcher` doesn't start with a name that a worker couldn't have either, such as one with a space. Remove the file to have no name again.
- **`hive test` says where its tests run,** such as `Running the tests on mini-1.` For the dispatcher's computer that is its name too, or `here` when it has none. The log has the machine as `on` in the line for how they ended, and [`hive compute`](#what-the-tests-use) counts them under it. The line of a run on your own computer has no `on` while that has no name, and lines from before it got one stay as they are.
- **When a machine is lost, its run goes back in its queue,** before the others there, and starts from the beginning on the next machine to be free. `hive test` says so. That is at once when its connection breaks, and otherwise when nothing was heard from it for 30 seconds. A machine that was only cut off goes on with its tests, since to it that looks the same as [a dispatcher that starts again](#when-the-dispatcher-stops). Once it is back, it stops those of a run that it has lost, and how they ended doesn't count. It also stops them by itself after 1 hour.
- **When a machine can't start a run,** such as when its disk is full, the run goes back too, and to another machine. When no machine that is there can run it, `hive test` says why and fails.
- **When a worker sends a line that isn't valid,** as only a broken worker or something else with the workers' token does, the dispatcher refuses it and goes on. The run goes back and to another machine, as when a machine can't start it, and nothing of the line reaches `hive test`, which says `mini-1: sent a line that isn't valid`. The dispatcher's terminal says so too, once until that worker starts again. A line of more than 1 MB isn't valid either, since no real one is near that long. The dispatcher refuses it as soon as that much has come, and ends the connection, so that a line with no end can't fill its memory.
- **When a run fails before any test on a machine that hasn't shown yet that it can run tests,** such as one whose `just` is too old for the repo's `justfile`, the run goes back in its queue, before the others there, and to another machine. `hive test` says `The tests failed on mini-1 before any test started, and mini-1 hasn't shown yet that it can run tests, so the run goes back in the queue.`, and the Services tile of hive-v3 says so of the run too.
  - The dispatcher takes a run to have failed before any test when none was [reported](#how-far-the-tests-are) as ended. In a repo whose tests report nothing, that is every run that fails by itself, however long it took, so on such a machine it goes back once and starts from the beginning. A run that is ended after 1 hour doesn't go back.
  - A machine that says what it runs the tests with has shown it once a run there has passed, or has [reported a test](#how-far-the-tests-are) that ended, whether that passed or failed. The dispatcher then keeps the machine's name in `~/.hive/dispatcher/shown`, with a tab and what the machine runs the tests with after it, such as `Darwin 25.2.0, v24.3.0, just 1.43.0, git version 2.50.1`. That is what `uname -sr`, `node --version`, `just --version` and `git --version` print in the login shell that the tests run in, with `no node` and the like for one that doesn't work. The dispatcher's own computer is in the file as `this Mac`. It holds when the dispatcher or the worker starts again.
  - A machine where one of those has changed has to show it anew. Its worker looks when it starts, and after each run.
  - When the worker can't look, or that takes more than 10 seconds, the machine still takes runs, but counts as one that has shown nothing until its worker has looked again and could. That goes for one that is in the file too. Until then, a run that passes there doesn't put it in the file, and one that fails before any test there can go back.
  - When the dispatcher can't read the file, it says so in its terminal, and each machine has to show it again. When it can't write the file, it says so too, and what a machine has shown since counts until the dispatcher stops.
  - The run doesn't go to that machine again as long as another one could take it: one that is connected, can take runs, isn't switched off, and hasn't failed to start this run. A busy one counts, and the run waits for it. So does the dispatcher's own computer for 30 seconds after its worker has died, since that starts again by itself, unless that computer is switched off or has failed to start this run. So does any machine for 30 seconds after the dispatcher has started again. Once there is no such machine any more, the run goes to the first one again.
  - A run goes back for this once at most, also when the dispatcher starts again in between. When it fails again, on whichever machine, it ends as failed, with its own output and exit code. So does a run that no other machine could take, and one on a machine that has shown that it can run tests.
- **Once 2 runs of 2 different queues have gone back from a machine like that,** and no run there has passed or reported a test in between, the dispatcher holds the machine: it gives it no more runs. It says in its terminal `mini-1: gets no more runs: 2 runs failed on it before any test started, and none has shown that it can run tests. Once it is put right, run hive machine on mini-1.`

  ```sh
  hive machine on mini-1
  ```

  - That takes the hold away, and says `mini-1 gets test runs again. It was held, since 2 runs had failed on it before any test started.` The machine gets runs again within about 2 seconds, still as one that has shown nothing, and the count begins anew. The command also switches the machine on if it was [switched off](#running-the-tests-on-other-machines). It takes the name of a held machine whose worker isn't connected too, and with no dispatcher running it counts once one runs.
  - Until then, the machine stands as one that can't take runs. The watch lists it under what needs you as `mini-1: can't run the tests: 2 runs failed on it before any test started`, and [Herdr](your-cards-in-herdr.md#your-cards-in-herdr) shows it as unreachable with that reason, also when its worker has gone, for as long as the dispatcher lists it. A rented machine that was given back [is listed no more](rented-machines.md#let-hive-rent-by-itself). When no other machine that is there can take runs, `hive test` fails and says so for each.
  - A run that ended as failed since no other machine could take it doesn't count, and a held machine isn't one that could take a run. So the last machine that can take runs is never held.
  - Only the worker that the runs failed on is held, also when it starts again with its computer's name with or without `.local`, or in other capitals. Another one on the same computer, under another user, still gets runs. The command goes by the name with or without the user in front, as `hive machine off` does, so it ends the hold of each worker of that computer, and has a line for each.
  - Several runs of one queue, such as a routine's, count as one.
  - The hold is kept in `~/.hive/dispatcher/held`, one name on each line, so it holds when the dispatcher or the worker starts again. The count isn't kept: a dispatcher that starts again counts from none. When the dispatcher can't write the file, it says so in its terminal, and the hold counts until the dispatcher stops. When it can't read the file, it says so too, and goes by the holds that it knows of already. One that has just started knows of none, so a machine that was held gets runs again until the file can be read. `hive machine off` and `hive machine on` still switch a machine off and on then, and `hive machine on` says that it can't tell whether the machine is held. Both say so too when they don't know the name that you gave, since it may be that of a held machine.
- **Ctrl-C stops a worker and its tests,** and its run goes back at once. One that [starts by itself](#a-worker-that-starts-by-itself) is stopped with `hive uninstall worker`.
- **To take a machine out of the test runs without stopping its worker,** switch it off, by the name that the tile Fleet in [Herdr](your-cards-in-herdr.md#your-cards-in-herdr) shows when you point at it, on the dispatcher's computer:

  ```sh
  hive machine off mini-1
  hive machine on mini-1
  ```

  While it is off, the dispatcher gives it no new runs, and its worker stays up. A run that it has goes on to its end, and passes or fails as its tests do. This Mac can be switched off too, as `hive machine off "this Mac"` or by the name in `~/.hive/name`, and a worker by its name with or without the user in front. The command says what it did, also when the machine was so already, and refuses a name that the dispatcher doesn't list, with those that it does. Once a machine is on again, a run that waits goes to it within about 2 seconds. The mark is kept in `~/.hive/dispatcher/off`, one name on each line, so only this computer can set it, and it holds when the dispatcher or the worker starts again. With no dispatcher running, only this computer can be named, and the mark counts once one runs. While every machine is off, `hive test` fails at once with `The tests couldn't be run.` and a line for each machine saying how to switch it on, and so does a run that waits when the last one is switched off. In Herdr, the figure of the tile Test runs leaves out a machine that is off once it has no run. The tile Fleet in [the view Compute](your-cards-in-herdr.md#your-cards-in-herdr) and the bottom bar still show it, as off, and the watch doesn't list it under what needs you.
- **To have a slow machine take only the runs that are left over,** put it in a higher tier, by the name that Fleet shows when you point at it, on the dispatcher's computer:

  ```sh
  hive machine tier mini-1 2
  ```

  A tier is a whole number from 1 up, and every machine is in tier 1 until it is set. The dispatcher gives a waiting run to a free machine of the lowest tier that has one, so mini-1 then gets a run only while every machine of tier 1 is busy or off. This Mac can be named as `"this Mac"` or by the name in `~/.hive/name`, and a worker by its name with or without the user in front. A machine that isn't connected can be named too, whether or not a dispatcher runs, and the command then says that its tier counts once a machine by that name connects. The command says what it did, also when the machine was in that tier already, and refuses a tier that isn't a whole number from 1 up, such as `0` or `1.5`, and a name that no worker can have. The tier counts within about 2 seconds while the dispatcher runs. It is kept in `~/.hive/dispatcher/tiers`, a `<tier> <name>` line for each machine that isn't in tier 1, so only this computer can set it, and it holds when the dispatcher or the worker starts again. `hive machine tier mini-1 1` puts it back. What the dispatcher says of how its machines stand gives each one's tier.
- **To mark a machine as rented,** give it its price for an hour with `hive machine price`, as in [What rented machines cost](#what-rented-machines-cost).
- **A worker that can't take runs says why,** in its own terminal and in the dispatcher's, and tries again every 5 seconds. So does one that can't reach the dispatcher, in its own.
- **A worker whose hive doesn't match the dispatcher's updates itself.** It gets no runs until it does. It pulls the default branch of hive's origin in its checkout, runs `npm install --ignore-scripts` there, says so, and starts itself again in the same terminal with the new code. After that it takes runs at once. This goes for a worker that you started with `hive worker`, and only for that reason: one that is refused for its token or its name updates nothing.
  - When it can't update, it says why, also in the dispatcher's terminal, and tries again about once a minute until it works. That is so when a change of your own in the checkout is in the way, the checkout is on another branch, origin can't be reached or `npm install` fails. Your own work in the checkout stays as it is.
  - When the latest hive doesn't match either, it says that too, and doesn't start again. The dispatcher's hive may be the older one then. Update hive on its computer, and it starts itself again.
  - When the new code can't start, the worker ends with the reason, and is yours to start again.
- **The watch tells you when a machine has vanished or can't take runs,** and why, under what needs you, such as `mini-1: can't run the tests: its worker hasn't been heard from for 30 seconds`. [The Herdr panel](your-cards-in-herdr.md#your-cards-in-herdr) shows it as unreachable. Both see it when it is back. One that you took away without stopping its worker first stays listed until you start the dispatcher again. Only a rented machine that was given back [leaves the list by itself](rented-machines.md#let-hive-rent-by-itself). When the dispatcher itself can't say how its machines stand, such as one that still runs an older hive after an update, the watch tells you that instead.

Each machine needs:

- **Node 24.3 or newer, and hive,** with `npm install --ignore-scripts` run in it once. Have it be a git checkout on its default branch, with no changes of your own, so that the worker can update it as above. The worker's hive has to match the dispatcher's, or it gets no runs. So a worker whose hive is older than the [sandbox](#taking-turns-with-the-tests) gets none until it has updated itself. To update hive everywhere, update it on the dispatcher's computer. [The dispatcher starts itself again](#when-the-dispatcher-stops) then, which loses no run, and each worker that no longer matches updates itself. After a reboot, a worker starts only when you [installed it](#a-worker-that-starts-by-itself).
- **`git`, `tar`, `bash` and `just`,** and whatever else the repo's `just test` doesn't install by itself. `just` has to be on the `PATH` of a login shell, which on a Mac is set in `~/.zprofile`, not in `~/.zshrc`.
- **The workers' token,** once. Copy it from the dispatcher's computer after its first start, and not `own-token`, which is beside it:

  ```sh
  ssh mini-1 'mkdir -p ~/.hive/dispatcher && chmod 700 ~/.hive/dispatcher'
  scp -p ~/.hive/dispatcher/token mini-1:.hive/dispatcher/token
  ```

- **To stay awake,** since a machine that sleeps takes no runs. `hive worker` keeps its Mac from falling asleep by idling for as long as it runs, with no change to the energy settings. The Mac still sleeps when you have it sleep or close its lid. A computer without `caffeinate`, such as one with Linux, has to be kept awake by its own settings. The dispatcher's own computer is kept awake only while it runs tests.

When macOS on the dispatcher's computer asks whether `node` may accept incoming connections, allow it, or no other machine can reach it.

**Name an address of a network that encrypts what crosses it,** such as its computer's Tailscale address, as [below](#listening-on-one-address). All of it goes over plain HTTP, so the workers' token and your code cross the network unencrypted. Whoever reads that token there can pass for a worker: they can't hand in a run, but they get your code and can say how its tests ended. Whoever can change what crosses the network can also run any command as you on each of these machines.

The tests run there as they do [on the dispatcher's computer](#taking-turns-with-the-tests), in a fresh folder in `~/hive-tests`, with the environment of the worker's terminal, or of a login shell for a worker that [starts by itself](#a-worker-that-starts-by-itself), and without [hive's keys](#the-tests) there too. On a Mac, they run in [the same sandbox](#taking-turns-with-the-tests), which keeps the keys and sign-ins of your account there from them. On a rented machine whose image was made since `rent/image.sh` makes a user for the tests, they run as [that user](rented-machines.md#the-user-that-the-tests-run-as), in a folder outside your home folder. Otherwise, a test can do anything on each machine that your account there can.

### A test area that runs on one machine

Some tests can run on one machine only, such as hive's own check of its Herdr mod, which needs a program that only the dispatcher's computer has. Pin their [area](#test-areas) to that machine in the repo's `hive.yaml`, on the default branch on GitHub:

```yaml
test-on:
  herdr/mod-check: this Mac
```

The machine is `this Mac` for the dispatcher's own computer, the name in its `~/.hive/name`, or a worker's name with or without the user in front. Each `hive test` that runs the area, by itself as in `hive test herdr/mod-check` or as part of a wider run, then first says `herdr/mod-check runs on this Mac, where the repo's hive.yaml pins it.`

- **A wider run hands it in as a run of its own.** That is a run of all the tests, of several areas, or of a folder that holds the area, such as `hive test herdr`. The rest goes as one run or as [shards](#taking-turns-with-the-tests), by the rules for a run with no pin. That goes by how long the rest took before, without the pinned areas. The pinned areas are handed in first, and the rest only once the dispatcher has taken each of them. So when the machine is free, the pinned area starts there at once, and the rest goes to other machines, or waits its turn. When the dispatcher doesn't take a pinned area, the rest isn't handed in. When only pinned areas were asked for, there is no rest. An area inside a pinned one, such as `herdr/mod-check/deep`, isn't pinned by itself.
- **The rest leaves the pinned areas out.** Its `just test` gets them in `TEST_WITHOUT`, such as `herdr/mod-check`, with a space between two of them, beside `TEST_SHARD` when it is a shard. The repo's tests have to leave those areas out then, as hive's `test/run.sh` does, and pass when nothing is left. Tests that don't know the variable run the pinned area in the rest too, on whichever machine that gets. A pinned area that holds another pinned one gets that one in `TEST_WITHOUT`.
- **`hive test` gives one result for all of them.** It says `The tests go as 2 runs, and what they print shows once all have ended.`, or how many shards there are, and when each run ends, as in `herdr/mod-check passed on this Mac.` Then it prints what each printed, the pinned ones first, under `herdr/mod-check on this Mac:` and then `The other tests:` or `Shard 1 of 4:` and so on, and last the tests that failed in any of them. It passes only when each run passed, and its count of tests is the sum of theirs. A pinned run that can't run on its machine ends the whole run as failed, and the others are cancelled. A test that failed doesn't cancel them. The watch and the Herdr panel say `running the tests in 2 runs`, with the machines.
- **The run goes only to that machine,** whatever the [tiers](#running-the-tests-on-other-machines). While the machine has a run, it waits, though another machine is free, and that run goes on to its end.
- **It is the next that the machine gets,** before the runs that came in earlier and before those of a step with [`x-tests: first`](#taking-turns-with-the-tests). Among the runs pinned to one machine, those of such a step go first, and otherwise the one that came in first does, whichever queue it is in. It takes no turn of its queue, so the next run of the same card goes out when it would have without it. All of this holds when [the dispatcher starts again](#when-the-dispatcher-stops) too.
- **It fails at once when the machine can't take it,** and never goes elsewhere. `hive test` then says `The tests couldn't be run.` and why:
  - The machine is switched off, [held](#running-the-tests-on-other-machines) or can't run tests, as in `this Mac: it is switched off. hive machine on "this Mac" switches it on.`
  - The machine couldn't start the run. Its own line, which says why, is in the output before that.
  - It isn't connected: `mini-1: no machine by that name is connected, and the repo's hive.yaml pins herdr/mod-check to it.` For 30 seconds after the dispatcher has started, the run waits for any machine, and for 30 seconds after the dispatcher's own worker has died it waits for that, since either may only not be back yet.
- **A run that fails before any test there has failed.** It doesn't [go back in its queue](#running-the-tests-on-other-machines) for another machine.
- **It holds only for runs through the dispatcher.** With none running, at a step whose [services are up](step-keys.md#bringing-up-a-steps-services) and for a [routine](routines.md#routines), the pin does nothing, and the tests get no `TEST_WITHOUT`.
- **The pin on GitHub's default branch counts for every branch.** On a branch that removes or renames the pinned area, a run of all the tests still hands it in by its old name, and fails when the repo's tests fail for an area that isn't there. It does so until `test-on` changes on the default branch.
- **It holds up no run on another machine.** While it waits, [no machine is rented](rented-machines.md#let-hive-rent-by-itself) for it, and a run that took long enough before still goes as shards on the machines that are free. Herdr counts it as a run that waits, and hive-v3's tile [Test runs](your-cards-in-herdr.md#your-cards-in-herdr) says for which machine, as in `1 waiting for this Mac`.
- **When hive can't read `hive.yaml` on GitHub,** the run goes to any machine with nothing pinned, and `hive test` says `The tests run with no area pinned, since hive can't tell which are:` with why. It says so too for a run of all the tests in a repo whose `just test` takes no [areas](#test-areas), since a pinned one can't be run by itself there.
- **A dispatcher that still runs an older hive** would give the pinned run to any machine, or not have the rest leave it out. So `hive test` then cancels all of its runs, and says `The dispatcher runs an older hive, which can't run the tests on the machine that an area is pinned to. Start the dispatcher again, then run the tests again.`

### A worker that starts by itself

One command has the worker start at once, at each login, and again after it ends, such as when it crashed or was killed. On a Mac launchd starts it, with at least 10 seconds between two starts, so one that ran for longer starts again at once. On Linux systemd does, 10 seconds after it ended, and there also at boot with nobody signed in:

```sh
hive install worker 100.101.102.103 mini-1
```

It takes the same address and name as `hive worker`. Run it again with others to have those instead. Another command stops the worker, whose run goes back at once, and has it start no more:

```sh
hive uninstall worker
```

Both work over SSH too. When nobody is signed in on a Mac's screen, the worker starts at the next login there, and hive says so. Besides [what each machine needs](#running-the-tests-on-other-machines), this takes:

- **Automatic login on a Mac,** for the worker to be back after a reboot with nobody there. Turn it on in System Settings, under Users & Groups. macOS doesn't offer it while FileVault is on.
- **No other worker with that name.** Stop one that you started by hand first, such as in a `screen` session, since two can't have the same name.
- **The Tailscale address of the dispatcher's computer,** or its address in another VPN. An address on the local network, when that is the one [named for the dispatcher](#listening-on-one-address), works only once `node` is allowed under Privacy & Security, Local Network, in System Settings on the worker's Mac. macOS wants that for what launchd starts at login, though not for what you start in Terminal. Without it, the worker says that the dispatcher can't be reached, with `EHOSTUNREACH`.
- **`node` on the `PATH` of a login shell,** as `just` has to be. The install says so when it isn't there. On Linux with bash, set that `PATH` in `~/.profile`. When there is a `~/.bash_profile` or a `~/.bash_login`, a login bash reads that in its place, so set it there then.
- **The checkout of hive to stay where it is,** since that is the one that starts. Once you have moved it, install the worker again.

On Linux, the worker is a unit of your own systemd, in `~/.config/systemd/user/hive.worker.service`, and needs no root:

- **It starts at boot and runs with nobody signed in, thanks to lingering.** Without lingering, your systemd starts when you sign in, also over SSH, and stops with the worker once you have signed out everywhere. The install turns lingering on for your account with `loginctl enable-linger`.
- **When the install can't turn lingering on,** the worker still starts, but runs only while you are signed in, and the install says so. Run `sudo loginctl enable-linger <user>` once then, with the name of your account there.
- **`hive uninstall worker` leaves lingering on,** since other services of yours may need it. To turn it off, run `loginctl disable-linger <user>`, with `sudo` when that is refused.
- **Stopping it is as Ctrl-C.** `hive uninstall worker`, a shutdown and `systemctl --user stop hive.worker.service` each give it a SIGINT, so its run goes back at once. What hasn't ended after 30 seconds is killed.
- **`systemctl --user status hive.worker.service`** says whether it runs.
- **When the install can't have it start,** it says why, with what `systemctl` said when that failed, and removes the unit that it wrote, and the log when there was none before. It names each of these files that it can't remove. What becomes of a worker that you installed before depends on how far the install came:
  - It stays as it was when `systemctl` isn't there or can't reach your systemd, or when hive can't write the log or the new unit beside the old one.
  - It is still there when systemd can't stop it, but may not start at login or at boot any more. hive says so. That goes for `hive uninstall worker` too.
  - It has been stopped, and starts no more, when hive then can't put the new unit in place of the old one, or systemd can't start the new worker. hive says so. It removes the old unit too, or names its file when it can't.

What the worker says goes to `~/.hive/worker.log`, which only you can read. That includes its warning of [a network that may not encrypt](#running-the-tests-on-other-machines), at each start. To start it again, such as after an update of hive, run the same `hive install worker` again.

### Listening on one address

Put an IP address of the dispatcher's computer in the file `~/.hive/address` there, and start the dispatcher again:

```sh
echo 100.101.102.103 > ~/.hive/address
```

Until you do, it listens on `127.0.0.1` alone, so no other machine can reach it, and it says so at its start, with how to name an address. Other machines then reach it only by that address, and it refuses a connection to any other one of the computer. It says at its start which address that is. Name an address of a network that encrypts what crosses it, as Tailscale does. An address on a network that you don't trust doesn't help, since the token and your code would still cross that as plain HTTP.

- **Start each worker with that address,** as in `hive worker 100.101.102.103`. A name such as `mac.local` may lead to another address of the computer, which refuses it.
- **Nothing changes on the computer itself.** The dispatcher also listens on `127.0.0.1`, which no other machine can reach, for `hive test`, its own worker, the watch and the Herdr panel there. It takes the name of its own worker, `this Mac`, from this computer alone, also when another one has the right token.
- **The dispatcher warns of a network that may not encrypt.** It does so at each start when the address is neither the computer's own loopback, such as `127.0.0.1` or `::1`, nor one of Tailscale's, which are those in `100.64.0.0/10` and `fd7a:115c:a1e0::/48`. The warning says that the workers' token and your code cross that network unencrypted unless something else encrypts it, and advises the computer's Tailscale address. The dispatcher then runs all the same. hive goes by the address alone, so it can't tell another VPN from a network that doesn't encrypt, and warns of both. When your VPN encrypts what crosses it, you can leave the address as it is. [A worker warns too](#running-the-tests-on-other-machines), on its own machine.
- **The dispatcher doesn't start without the address.** When the computer doesn't have it just then, such as while Tailscale is off, or when the file has something that isn't an IP address, such as a name, it says so and ends. It never listens on every network instead.

Remove the file, or empty it, and start the dispatcher again, to have it listen on `127.0.0.1` alone, where no other machine reaches it.

## What the tests use

`hive compute` says how much processor time the tests took, and what as much would cost on rented machines:

```
vCPU-hours that the tests used

           today    7 days   30 days
here        3.10     21.40     80.25
mini-1      1.85      9.02     31.70

api         4.10     24.22     90.45
web         0.85      6.20     21.50

All         4.95     30.42    111.95
Runs          31       212       840
Rent       $0.20     $1.22     $4.48

Rent is what Linux VMs on AWS would cost, at $0.04 for each vCPU-hour. That is the least it
could be, since you also pay for a VM while it starts and while its tests wait.
```

- **`here` is your own computer.** Once you [name it](#running-the-tests-on-other-machines) in `~/.hive/name`, its row has that name, with all its runs, also those from before. Nothing in the file of the runs changes for that.
- **A vCPU-hour is one processor kept busy for an hour.** A run that keeps four busy for 15 minutes is one too. It is what the system measured for `just test` and all that it started, and not how long the run took.
- **It counts every `hive test` that ran to its end,** whether an agent or you started it, in any repo and on any machine. It also counts one that [hive ended](#the-tests) since its tests had stopped reporting, or since it went on after the last one. A run that the dispatcher ended after 1 hour isn't counted, nor is one that you or an agent stopped, and neither is what the agents themselves use.
- **Rent is the least it could be.** It is the price of Linux on AWS, which is `RENT` in [`src/runner/compute.ts`](../src/runner/compute.ts), for VMs that are never idle. You also pay for one while it starts and while its tests wait. A vCPU isn't as fast as a Mac's processor for everything either, so take it as a rough figure.

Each run is a line in `~/.hive/compute.jsonl`, with its repo, its machine, how many seconds it took and how many of processor time. It also has how many whole seconds it waited, from when it was started until it had the machine that ran it to its end. That counts the time on a machine that couldn't, and the wait for [the dispatcher](#taking-turns-with-the-tests) to have its turn come. It is 0 with no dispatcher. It has whether the tests passed, how many ended when they [report it](#how-far-the-tests-are), and, when a step of a card ran them, the card's title, and its ID when it came from an issue. Lines from before hive kept these don't have them. A run of only [some areas](#the-tests) has their names as `areas`. Each shard of a run that went in shards has a line of its own, with which one it was as `shard`, such as `2/4`, and with the run's `areas` when it was of only some. A shard from before hive kept that has no such mark. Each shard also has the id of its run as `split`, which hive makes at random for each run that it splits. So the shards of one run have the same id, and those of two runs never do. A shard from before hive kept the id has none, and nothing says which run it was part of. Each run of a [pinned area](#a-test-area-that-runs-on-one-machine) that was part of a wider one has a line of its own too, with its name as `areas`, and the rest of that wider run has the areas that it left out as `without`. `hive test` goes by the seconds of these lines when it picks [how many shards](#taking-turns-with-the-tests) a run goes as. The file stays on the computer that started the run, and only you can read it, as all in `~/.hive`.

## What rented machines cost

A machine that you rent for test runs costs money for as long as it runs. Give it its price for an hour, by the name that the tile Fleet in [Herdr](your-cards-in-herdr.md#your-cards-in-herdr) shows when you point at it, on the dispatcher's computer:

```sh
hive machine price mini-1 0.357
```

It then says `mini-1 costs $0.357 an hour while it is connected.` A machine with a price is a rented one, and `hive machine price` with nothing after it lists them, each with its price, since when it is up by the local time, and what it has cost since then. After an empty line comes what all rented machines cost today and in the last 7 days:

```
mini-1   $0.357 an hour   since 20 Dec 14:02   $5.36
mini-2   $2 an hour       not connected        $0.00

Today    $3.21
7 days   $41.07
```

- **A price is in dollars,** as a number above 0 with at most 4 places after the point, such as `0.357` or `2`, with no `$`. The command refuses any other.
- **`hive machine price mini-1 0` takes the price away.** It says `mini-1 has no price any more, so it doesn't count as rented.`
- **You can name a worker with or without the user in front,** and one that isn't connected too, whether or not a dispatcher runs. The command then also says `No machine called mini-1 is connected, so its price counts once one by that name connects.` It refuses a name that no worker can have.
- **The dispatcher's own computer can't have a price,** whether you name it as `"this Mac"`, by the name in `~/.hive/name` or by its hostname. The command says so.
- **A machine is up since its worker connected,** also when it is [switched off](#running-the-tests-on-other-machines) or can't take runs. Its cost is the hours since then times its price.
- **One that is gone for less than 5 minutes and back has been up all along,** also when it was the dispatcher that stopped and started again. Meanwhile it is `not connected`, with the cost that it had. One that is gone for 5 minutes has left at the moment it was last heard from. A dispatcher that was down for longer than 5 minutes, or a computer that slept for that long, ends each machine's time at the moment it stopped. The machine's own cost is `$0.00` then, and one that connects after that is up since then. The time that ended stays [on file](#the-file-of-what-they-cost), and counts in `Today` and `7 days`.
- **`Today` and `7 days` count every rented machine,** also one that has left or has no price any more, and the time that isn't ended yet. A day begins at midnight by the local time, and `7 days` is today and the six days before it. A time that goes over midnight counts on each day for its part.
- **A price counts within about 2 seconds,** and holds when the dispatcher or the worker starts again. The first price that a machine gets while it is up counts from when it connected. When you change it, the machine is still up since the same moment, and the cost is the sum at both prices. Time with no price, after you took one away, isn't counted. When the price changes while the machine is gone, the old one counts until it was last heard from.
- **The cost is the least it could be.** The machine also costs before its worker connects, and for its disk and its address.
- **With no dispatcher running, every machine is `not connected`.** One that was up less than 5 minutes ago still has its cost. `Today` and `7 days` are there too, with each machine's time up to when the dispatcher stopped.
- **A dispatcher that still runs an older hive after an update** can't say whether a machine that it lists is connected, or since when it is up. The command then says so and fails when it lists that machine. It also fails when the dispatcher can't say what all of them cost, as soon as one has a price. When the dispatcher can't say whether the machine is connected, the command fails when you give it a price too.
- **With no rented machine,** the list is `No machine has a price, so none counts as rented. Set one with hive machine price <name> <dollars>.` When rented machines cost anything in the last 7 days, an empty line and `Today` and `7 days` come after it.
- **A machine that hive rented leaves the list when it is given back,** since [its price goes then](rented-machines.md#what-hive-keeps-for-a-name). What it cost still counts in `Today` and `7 days`.

The prices are kept in `~/.hive/dispatcher/prices`, a `<price> <name>` line for each rented machine, so only this computer can set them. A line that starts with `#` or can't be read stays there and counts for nothing. When the file itself can't be read, the command names it and says why. When the command refuses something, it exits with 1 and leaves the file as it was.

The dispatcher keeps since when each machine is up in `~/.hive/dispatcher/up`, for every machine but its own computer, also one with no price. It saves that at each change, when it stops and at least every 10 seconds, so after one that was killed, a machine was last heard from up to 10 seconds earlier than it was. For how long each machine had a run, how many it was given and at which level it connected are kept there too, so they hold when the dispatcher starts again within 5 minutes. The time while it was down doesn't count as time with a run. A machine that was up when hive was updated to keep these counts from 0, at the level that holds when the dispatcher starts. When the file can't be read, the list names it and says why, and a dispatcher that starts counts from then on.

### The file of what they cost

Each time that a rented machine has left, or its price changes or is taken away, the dispatcher adds a line to `~/.hive/rented.jsonl`, which only you can read:

```json
{"name":"mini-1","from":"2026-12-20T19:02:11.000Z","to":"2026-12-20T21:02:11.000Z","price":0.357,"cost":0.714,"busy":1834.206,"runs":7,"level":"low"}
```

- **`name`** is the machine, as the dispatcher names it.
- **`from` and `to`** say from when to when it was up at that price, in UTC. A machine whose price changed while it was up has a line for each price.
- **`price`** is what it cost for an hour, in dollars.
- **`cost`** is the hours times the price, in dollars, and isn't rounded.
- **`busy`** is for how many seconds of that time the machine had a run, and isn't rounded. It has one from when the dispatcher gives it until the run is gone, whether that passed, failed, was cancelled or went back in its queue. A shard is a run too.
- **`runs`** is how many runs the machine was given in that time. A run that goes on while the price changes counts its seconds in both lines, and counts here only in the first.
- **`level`** is the [level](rented-machines.md#let-hive-rent-by-itself) that held when the machine's worker connected, so it is the same on each line until the machine has left. When the level can't be read then, it is the one that the dispatcher last read, or `off` when it has just started.

Lines from before hive kept `busy`, `runs` and `level` have none of them, and stay as they are. [`hive rent usage`](rented-machines.md#see-how-much-of-their-time-had-a-run) sums up the lines that have them.

A machine with no price gets no line. A dispatcher that starts again within 5 minutes goes on from the same moment, and adds a line only for a machine whose price was changed or taken away meanwhile, or that has been gone for 5 minutes by then. One that was down for longer adds a line for each rented machine that was still up, which ends at the moment the dispatcher stopped, or when the machine was last heard from if that was before. One that was killed just after it added a line doesn't add it again.

The dispatcher reads the file when it starts, and leaves out a line that is damaged. When the file itself can't be read, the list names it and says why, and a dispatcher that starts leaves out what ended before. When a line can't be added, such as when the disk is full, the dispatcher goes on, and counts that time in `Today` and `7 days` until it stops. The next one leaves it out of both, unless `~/.hive/dispatcher/up` couldn't be saved since then either, such as when the disk stayed full. It then goes on from the times that were last saved there, so it counts the time up to that moment and adds the line. When hive was updated to keep this file while a machine was up, what it cost at an earlier price than the one it had then isn't in the file or the sums.
