# What a repo needs

- **[A space](spaces.md#spaces) on your computer,** which names the factory that its cards go through.
- **A `just test`:** a `justfile` whose `test` recipe runs all of the repo's tests. A card's worktree starts with nothing installed, so the recipe sets up what the tests need first. It can't install apt packages on a rented machine, so [name those in `hive.yaml`](tests.md#packages-that-the-tests-need-on-a-rented-machine).
- **An `origin` on GitHub**, with `gh` signed in, for the pull request.
- **A check on its pull requests that runs its tests,** so that a failing test never reaches the default branch. hive's own repo has 14 checks on each pull request, from the three jobs in [`.github/workflows/tests.yml`](../.github/workflows/tests.yml): `shard`, which runs the tests in 12 shards side by side, each a check of its own, `tests`, which passes only when all 12 have, and `typecheck`, which runs `npm run typecheck` once, so that a type error shows under its own name and the tests still run. hive doesn't ask for it, but its own repo runs the same 14 on each push to `main` too: two pull requests that each pass alone can fail together, and the commit that breaks `main` then shows it on GitHub. `just test` on your own computer checks the types too, before any test runs.

**hive's own git doesn't run the repo's git hooks,** also not a `post-checkout` that sets up a new worktree, since an agent could have changed what a hook runs. So what a worktree needs is for the `test` recipe to set up. That is so for every hook that is a file. [What an agent can do](what-an-agent-can-do.md#what-an-agent-can-do) names two rare ones, set in git's config, that can still run.

That is all hive asks. The tests can also [report how far they are](tests.md#how-far-the-tests-are), and the repo can have a `changed` recipe in its `justfile` that [picks the test areas of a change](tests.md#when-the-repos-own-recipe-picks-the-areas) for `hive test --changed`, [allow its agents more commands](more-commands-for-the-agents.md#more-commands-for-the-agents), and [name its dev instances](#the-dev-instances-of-a-repo) for Herdr to start. How a repo runs its tests stays in the repo, and nothing about any one repo goes in hive or in a factory.

Allowing only squash merges is recommended, but not needed, since you can merge a card's pull request with any method.
Squash merges do have to be allowed for hive to merge one, or to have GitHub do it, since it always squashes: with [`automerge`](merging-without-you.md#merging-without-you), and with [**Merge** in Telegram](telegram-notifications.md#telegram-notifications).
An agent commits as it goes and may merge the default branch into the card's, and a squash leaves one commit for each card on the default branch.
With admin rights on the repo, run this once from a checkout of it:

```sh
gh repo edit --enable-squash-merge --enable-merge-commit=false --enable-rebase-merge=false
```

## The dev instances of a repo

A repo with something to run while you work on it, such as a web app, can name it under `dev` in the `hive.yaml` at its root. The tile [Dev in Herdr](your-cards-in-herdr.md#your-cards-in-herdr) then has a row for it, which starts and stops it:

```yaml
dev:
  - url: http://localhost:5173
  - name: mobile
```

- **hive runs nothing but `just dev` for an entry with no `name`, and `just dev <name>` for one with a name.** So the repo needs a `dev` recipe in its `justfile`, which takes the name if any entry has one. What the recipe runs stays in the repo.
- **`name` can be left out.** It has only the letters a to z, digits and `-`. At most one entry has none, and no two have the same.
- **`url` can be left out too.** It is where the instance can be opened, and is a valid URL that starts with `http://` or `https://`. The tile shows it, opens it on a click, and has a light that is green while its port answers, which is the one in the URL, or 80 for `http://` and 443 for `https://` with none.
- **The file in the repo's main folder counts, as it is checked out there,** and not the one on GitHub, which counts for [the other keys](more-commands-for-the-agents.md#more-commands-for-the-agents). The instance runs in that folder too.
- **A `dev` that can't be used stops nothing but the tile,** which says why. But a mistake that leaves the whole file no YAML, such as the same key twice in one entry, also keeps hive from reading the other keys once it is on the default branch.
