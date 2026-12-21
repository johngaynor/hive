# Review

The kinds of fault that recur in hive. The review step reads this file from the default branch, with `git show origin/main:REVIEW.md`, and grades a finding of a kind listed under `## Failures` at least Important on every card. Only the human changes it, since `hive.yaml` lists it under `automerge-except`. `## Failures` stays at most 20 lines, one kind of fault on each, with the cards or pull requests it came from.

## Failures

- A command that the guard or the sandbox allows is checked for every form of argument that picks another target, such as a URL, `--repo`, `-C` or config. From LAB-974, LAB-1159 and LAB-1162.
- A test or code path that depends on the Mac, such as `sandbox-exec` or reading the machine, also passes on CI's Linux. From LAB-982, LAB-990 and LAB-1040.
- Text that hive prints shows control characters as signs. From #106, #117 and #123.
