# Review

The kinds of fault that recur in hive. The review step reads this file from the default branch, with `git show origin/main:REVIEW.md`, and grades a finding of a kind listed under `## Failures` at least Important on every card. Only the human changes it, since `hive.yaml` lists it under `automerge-except`. `## Failures` stays at most 20 lines, one kind of fault on each, with the cards or pull requests it came from.

## Failures

- A command that the guard or the sandbox allows is checked for every form of argument that picks another target, such as a URL, `--repo`, `-C` or config. From LAB-974, LAB-1159 and LAB-1162.
- A test or code path that depends on the Mac, such as `sandbox-exec` or reading the machine, also passes on CI's Linux. From LAB-982, LAB-990 and LAB-1040.
- Text that hive prints shows control characters as signs. From #106, #117 and #123.
- Each state of what a change reads, such as a service that is off, a file or folder that can't be read, or a link to somewhere else, has its own path and message, and a test row. From #335, #355 and #418.
- Text that a change adds to the README or a doc in `docs/`, a `CLAUDE.md`, a prompt or a comment says only what the code does, and names for the agents to run only commands that their guard allows. From #352, #412 and #433.
- A test waits for the very state that it then acts on or checks, not for an earlier sign of it such as a printed line, a logged line or a saved file. From #490, #554, #562 and #574.
- A test that expects an answer leaves room for a machine that stalls for a few seconds: only a case about the limit itself has a short one, and a big table doesn't start all its processes at once. From #595, #596, #672 and #674.
- A test fails when the behaviour that its name gives is broken: its data tells right from wrong, such as figures that differ and aren't 0, and it checks the result itself. From #655, #673, #675, #678 and #680.
- What hive checked or showed before it acts, such as where a path leads or whether a run waits, is checked again right before the act when it can change in between, or the doc names the gap. From #638, #666, #671 and #680.
- A message that hive prints or shows stays true after the change, also one that was there before it: in every state that leads to it, and with the real cause. From #655, #663, #670 and #680.
- Code or a test that goes by git's own words, options or path forms holds for older and newer versions of git, such as an error's wording or `:(optional)` before a path. From #638, #640 and #651.
- A change leaves `README.md` no bigger in bytes than on the default branch, but for one line in its `## Docs` list for a new doc in `docs/`: what it has to say goes in the doc of its subject. From #698 and LAB-1618.
