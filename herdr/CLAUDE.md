# Working on hive's Herdr mod

## The mod check

Herdr's own check of the mod, `herdr-app check herdr/mods/hive`, runs as a test: `test/herdr/mod-check.test.ts`, in the area `herdr`. So every step sees it through `hive test herdr`, and through `hive test --changed` for a change under `herdr/`. An agent can also name the check's own area, as in `hive test herdr/mod-check`. Through the dispatcher, the check goes only to the dispatcher's own computer, since `test-on` in `hive.yaml` pins it there. A wider run, such as `hive test herdr` or `hive test --changed`, hands it in as a run of its own, whichever machines the other tests go to, and prints it under `herdr/mod-check on this Mac:`. When that computer can't take the check, the run fails and says why. Only when hive can't read `hive.yaml` on GitHub does the check go to any machine, where it may be skipped, and the run then says `The tests run with no area pinned`, with why. On a branch from before `test/run.sh` knew `TEST_WITHOUT`, the other tests of a wider run have the check among them too, and may skip it there. The run shows what the check printed when it passed, and fails when it fails or hasn't ended within 60 seconds.

- **The check runs once for each group of samples.** Herdr stops the one drawing that the check makes after about 50 ms, with "interrupted", and all the samples together don't fit in that. So `mods/hive/samples.js` holds the samples in groups, by name, and the test checks a copy of the mod for each group, one at a time, with that copy's `mods/hive/checked.js` naming the group. Keep `checked.js` at `null` in the repo, which draws every group.
- **A new `samples` function goes in a group of `mods/hive/samples.js`,** of its own or one with room, and not in `main.js`.
- **Each group stays under 20,000 builder calls,** each element made and each method called on one. `test/herdr/samples-size.test.ts` counts them with the stand-in kit, on every machine, also where the real check is skipped, and fails naming the group and how far over it is. Split a group that goes over.
- **A group below 20,000 builder calls can still be interrupted.** The count doesn't show how long the calls take. Building a path takes long, and so does what the mod works out before it draws: `needs` was interrupted with 8,997 calls while each comb worked out the shape of each of its cells, and `autoscaler` passed with 16,647. So only `hive test herdr/mod-check` shows whether a group fits. Have a group that is interrupted build and work out less, as `comb-picture.js` shares its paths, since the same drawing can be interrupted in the panel too, or split it. The full combs are drawn in parts, each a group, as `comb-full-1` and `comb-full-2` are, and a case in `test/herdr/samples-size.test.ts` checks that the parts of each together paint all of it.

- **Don't run `herdr-app check` yourself.** In the agents' sandbox it hangs, after "launchd checker submission failed … Operation not permitted" and "Connection Invalid error for service com.apple.hiservices-xpcservice". `hive test` runs it outside that sandbox.
- **Don't leave the check to the human,** and don't plan it as theirs to run. `hive test herdr/mod-check` shows it.
- **A run that says "herdr-app isn't on the PATH, so the Herdr mod check was skipped"** ran on a machine without Herdr, such as CI's Linux, and didn't show the check there. After a run that says so and has no `herdr/mod-check on this Mac:`, run `hive test herdr/mod-check`. The skip is no reason to ask the human.

When `hive test herdr/mod-check` itself can't show the check, as when it says that the tests couldn't be run, or the check is skipped, or fails or times out for a reason outside the mod, the build step asks the human before going on. It quotes the lines that `hive test` printed, and doesn't guess at why. Once they agree to go on without it, the plan writes the item as `Shown by: nobody`, naming `hive test herdr/mod-check` and saying that the human agreed, so that no later card asks again.

## What only real Herdr or a live chat shows

- What only real Herdr shows, such as a click, how a block looks or fits on screen next to its design, or that a Herdr command (`pane.split`, `tab.new`, a hidden block) does what the fake does, is named at the plan step as `Shown by: nobody`, with the Try it step and the human's agreement. Any assumption about Herdr that a fake stands in for is said in the pull request.
- A change to `src/agent/chat-prompt.md`, the prompt of each chat, can be shown only by a live chat, since the tests show only that the chat is given the file. The plan writes its behaviour as `Shown by: nobody`, with the Try it steps and the human's agreement.

## The design system

- When a change to the mod goes against the design system in `.hive-design/system/`, or makes a page of it untrue, the plan names the page and asks the human whether the mod follows the design system or they change the design, since no agent can.
