# More commands for the agents

A repo can name more commands that its cards' agents may run, in a file called `hive.yaml` at its root. Without one, they may run what is [below](what-an-agent-can-do.md#what-an-agent-can-do) and nothing else. These are the commands in hive's own, which has other keys too:

```yaml
commands:
  - herdr-app check herdr/mods/hive
  - node herdr/bees.ts
```

**The agents of every card run these with no one asked,** in every step, the reviewer too. So trust the text of this file as you trust a card's.

- **Each entry is one exact command,** in plain words with one space between them. It can't have a `*`, quotes, brackets, or anything else that means something to the shell, such as `&&`, `|`, `$` or `>`. Put a longer one in a script or a `just` recipe, and name that.
- **An entry allows no other arguments.** `just lint` doesn't allow `just lint --fix`.
- **The file holds nine keys:** `commands`, [`automerge` and `automerge-except`](merging-without-you.md#merging-without-you), [`issues`](routines.md#where-a-routines-card-goes), which is `github` or the key of a Linear team in capitals and digits, [`archive-done`](watching-the-cards.md#what-the-watch-archives), which is `true` or `false`, and which the next point explains, [`design`](designs-on-claude-ai.md#designs-that-a-space-or-a-repo-names), which names the repo's own designs, and in a space with one repo is only the fallback for each kind of design that the space's hive.yaml doesn't name, [`test-shards`](tests.md#taking-turns-with-the-tests), which is `true`, `false` or a whole number of 2 or more, [`test-on`](tests.md#a-test-area-that-runs-on-one-machine), which is a map from a test area to the one machine that it runs on, and [`test-packages`](tests.md#packages-that-the-tests-need-on-a-rented-machine), which is a list of the apt packages that a rented machine installs for the tests. Any of them can be left out, but not all. hive passes over two more here, whatever they hold: [`dev`](what-a-repo-needs.md#the-dev-instances-of-a-repo), which only Herdr's tile Dev goes by, from the repo's main folder, and the retired [`services`](step-keys.md#the-keys-that-asked-for-services). When hive can't read the file, or can't take an entry, it says what is wrong and starts no session.
- **`archive-done: false` keeps completed issues on the board for a day** before the watch archives them. The key is on by default, and the watch then archives a completed issue on its next hourly try. It does nothing without a Linear team in `issues`. When several repos name the same team, the watch of each goes by its own repo's key, so the key has to be off in all of them to keep done issues for a day.
- **Only the file on the default branch on GitHub counts.** A card's agent can change the one in its worktree, but that allows nothing until you have merged it. Each time a step starts, hive asks origin which commit is the newest on its default branch, and reads the file from that commit. What the repo's own refs say, such as `origin/HEAD`, doesn't count, since an agent can change those. A new card starts from that same commit, and `hive watch` brings your checkout up to it.
- **No step starts when GitHub can't be asked.** When git gets no answer from origin, or can't connect to it, hive asks again, up to 3 times in all: 15 seconds each for the first two and 60 for the last, with a pause of 2 seconds between them. So a short stall doesn't stop the step, and a long one holds it for about a minute and a half at most each time that hive asks. A pass of the watch asks once for all its cards and again to bring your checkout up to date, so a long stall can hold it for about 3 minutes. Each import of the factory that isn't fetched yet can hold either for a minute and a half more, and so can each import of an import, as [Fetching them](the-factory-spec.md#fetching-them) says. A refusal, such as bad credentials or a repo that isn't there, isn't asked again. When no try works, hive says so, with how many times it asked, and stops there, also for `hive answer`, which then keeps no answer. Once GitHub can be reached again, `hive resume` goes on.
- **Don't name a way to run the tests.** hive wouldn't know of those runs, and Claude Code's time limit would hold for them.

When a command is refused, and a Done when item can't be shown without it, the step stops and asks you. You can do either of these:

- **Allow the command.** Add it to `hive.yaml` on the default branch on GitHub, and then run `hive answer yes` in the card's worktree.
- **Go on without it,** with `hive answer "Go on with it unshown"`. The pull request then says that nobody has shown the item, and what to run.
