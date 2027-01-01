# Merging without you

A repo can have its cards' pull requests merge by themselves, once tested, with this in `hive.yaml` at its root:

```yaml
automerge: true
```

`automerge` is `true` or `false`, and `false` when it isn't there. As with [`commands`](more-commands-for-the-agents.md#more-commands-for-the-agents), only the file on the default branch on GitHub counts, so a card's agent can't set it for itself.

With no required check, GitHub's own auto-merge could merge a pull request before its checks have run. So `hive watch` asks GitHub whether the default branch requires a check, in a branch protection rule or a ruleset, and goes by the answer:

| The default branch | What the watch does |
|---|---|
| Requires a check | Turns on GitHub's auto-merge, as a squash, for each card's open pull request, and GitHub merges it once its required checks pass |
| Requires none, such as in a private repo on GitHub's free plan, which can't have such a rule | Keeps GitHub's auto-merge off, and turns it off where it is on. It waits until every check on the pull request has passed, and at least 3 minutes since the card's last step, so that a slower check has had time to show, and then merges it itself, as a squash, only if its newest commit is still the one whose checks it saw. The next pass clears the card away as after any merge |
| Can't be told, since GitHub can't say | Keeps auto-merge off, and turns it off where it is on, and merges nothing itself. It says why once, until the reason changes, and asks again on the next pass |

Where no check is required, a pull request with no check at all isn't merged, since nothing counts as passed when nothing ran. The watch lists it as ready for you to merge, and says why once. When its own merge fails, such as when the branch got a new commit meanwhile, the watch lists the pull request as ready to merge, with why, and tries again on the next pass.

While your newest review of a pull request asks for changes, neither GitHub nor the watch merges it: the watch turns auto-merge off and leaves it off, and merges nothing itself, until you approve the pull request or dismiss that review, as [Reviewing a pull request on GitHub](watching-the-cards.md#reviewing-a-pull-request-on-github) says.

Where a check is required, GitHub has to allow auto-merge and squash merges in the repo too. With admin rights on it, run this once from a checkout of it. Where none is required, only squash merges need to be allowed:

```sh
gh repo edit --enable-auto-merge --enable-squash-merge
```

**Then list the files that only you should merge,** under `automerge-except`. With no list, only `hive.yaml` is protected, and [a factory of the repo's own](spaces.md#a-factory-that-a-repo-holds-itself) that its space names. So a repo with `automerge: true` should list the files that check its agents' work and that say what they may do. Otherwise a pull request can weaken the check that it has to pass, or widen what agents may do, and merge with nobody looking. These are the kinds to list:

| Kind | Such as | Why |
|---|---|---|
| What runs the tests | The CI workflows, the `justfile`, and scripts that the tests are run with | A change can skip tests, or have them pass whatever they find |
| Packages | `package.json`, its lock file and `.npmrc`. A monorepo names those of all its packages, as in `"**/package.json"` | A change can bring in someone else's code, which runs with the tests, and can change what a test command does |
| What instructs agents | `CLAUDE.md`, `REVIEW.md`, `.claude/` and `.mcp.json`. `"**/CLAUDE.md"` covers the one of each folder too | A change tells every later agent what to do, and can give it more tools and permissions |
| What agents may run | The scripts that [`commands`](more-commands-for-the-agents.md#more-commands-for-the-agents) names | The command stays the same, but a change to its script has it do something else |
| Code that runs by itself once merged | In hive's own repo, all of `src/`, `herdr/`, `schemas/` and `rent/` | A change can take a limit away for all that comes after it, or run any command with your rights, or with `sudo` on a rented machine |

In a repo whose merged code runs by itself, as hive's own does once the watch pulls it and restarts into it, list the whole of that code, not only the files that seem to decide what agents may do. Any file there can run a command with your rights, outside any sandbox, and so can weaken every limit at once.

List a file before it is there, such as `.mcp.json`, when adding it would matter as much. Add any others that matter, such as the repo's migrations:

```yaml
automerge: true
automerge-except:
  - .github/workflows/
  - justfile
  - package.json
  - package-lock.json
  - .npmrc
  - CLAUDE.md
  - REVIEW.md
  - .claude/
  - .mcp.json
  - db/migrations/
```

Each entry is the path of a file or a folder from the repo's root, and a folder covers everything in it. A `/` at the end of a folder is fine, but not one at the start, and an entry can't have an empty, `.` or `..` part, or a `*` other than in a `**/` at its start. Capitals make no difference, and neither do letters that a Mac's disk takes for the same, so `.claude/` covers `.Claude/settings.json` too. For this list too, only the file on the default branch on GitHub counts.

An entry that starts with `**/` covers the file or folder that follows at any depth, under the repo's root and under every folder, those to come too:

```yaml
automerge-except:
  - "**/package.json"
  - "**/CLAUDE.md"
```

So `"**/package.json"` covers `package.json` and `apps/web/package.json`, but not `apps/web/my-package.json`, and `"**/CLAUDE.md"` covers the `CLAUDE.md` of each folder. `"**/migrations/"` covers every folder of that name, with everything in it. Such an entry needs the quotes, since a `*` at the start of a plain value means something else in YAML.

**`REVIEW.md` holds the kinds of fault that recur in the repo,** so that one found on one card is known on every later card. The default factory's review step reads it from the default branch, with `git show origin/main:REVIEW.md`, never from the card's worktree, so a card's change can't loosen it. What it says of a kind listed under its `## Failures` sets the grade of a finding, but doesn't by itself send the card back: that goes by what the fault does, so one that harms nothing is a note. Its `## Ignore` lists paths whose files the review reports nothing in, and its `## Don't nitpick` the kinds of finding that it leaves out. Keep `## Failures` to at most 20 lines, one kind of fault on each, with the cards or pull requests it came from, so that the review reads it whole on every card. List it in `automerge-except`, so that a pull request that changes it waits for you, and an agent can't loosen it by itself. In hive's own `hive.yaml` that whole list is commented out for now, `REVIEW.md` with it, so there only a change to `hive.yaml` itself waits.

- **Some pull requests wait for you, whether a check is required or not:** those that change `hive.yaml`, a factory of the repo's own that its space names, or anything that `automerge-except` lists. `hive.yaml` is protected in every repo, whether the list names it or not, since it holds the list. So is every file under `factories/<name>/` while the repo's space has its cards go through `repo:<name>`, [the factory that the repo holds itself](spaces.md#a-factory-that-a-repo-holds-itself), under `factory` or `repo-factories`. Other folders in `factories/` are protected only when the list names them, or while hive can't tell which factory the repo's cards go through, as when the space's `hive.yaml` can't be used or a link in a space leads to itself. The watch lists such a pull request as ready to merge, with the file. It does the same for one that goes into another branch than the default one, or whose card's last step failed. Where no check is required, it merges none either that GitHub says is blocked, such as by a review that it needs, or behind its base.
- **So does one with a commit that wasn't reviewed.** hive keeps which commit the card's worktree was at when the review began, where a review is a step whose worker has OFS's `workerRole: review`, as the default factory's `reviewer` has, and the last one that was done counts. On top of that commit, only merges of the default branch may follow, by the pr step or by the watch, with just what git makes of them by itself. After anything else, such as a later fix, an edit in such a merge or a conflict settled in it, the watch says `its newest commit wasn't reviewed, so it waits for you to merge it`. A card with no record of a reviewed commit, such as one whose review ran on an older hive, or one that went [the fast track](the-default-factory.md#the-default-factory) with no review step, waits for you too, as `hive has no record of which commit was reviewed, so it waits for you to merge it`. In a factory with no worker of `workerRole: review`, nothing is reviewed, so this keeps nothing from merging, whatever its other workers do. It takes git 2.38 or newer, and with an older one, a pull request with such a merge waits for you.
- **So does one whose run hive has no record of saving.** hive keeps [a record](what-an-agent-can-do.md#what-an-agent-can-do) of what it last saved of each card's run, since the run says which commit was reviewed and through which factory. A card with no such record, such as one that was under way before hive kept them, or one in a repo that was moved, goes on as before. But the watch says `hive has no record that it saved this run, so it waits for you to merge it`, in any factory, until hive has saved the run again, as at the end of the card's next step.
- **One whose run something other than hive changed or removed isn't merged, and its card doesn't go on.** Nor is one whose run hive saved and can't read now, or whose record it can't read. The watch turns auto-merge off where it is on, merges nothing itself, and lists the card with the file that was changed, is gone or can't be read, and what you can do. When it can't turn it off, it says that GitHub may still merge the pull request, and why. After you merge such a pull request yourself, its worktree is yours to remove. A card whose run can't be read and has no record doesn't go on either, but its auto-merge stays as it is.
- **Nor is one merged in whose worktree [hive runs no git](what-an-agent-can-do.md#what-an-agent-can-do),** since its `.git` or `commondir` leads elsewhere than hive noted, or hive can't read its note. The watch turns auto-merge off there too, whether the run was changed or not, and says when it can't. But when the worktree's `.git` is gone, or is a link that leads nowhere, the watch says nothing of the card, and its auto-merge stays as it is.
- **It is off while a card is sent back.** The watch turns auto-merge off before it sends a card back for a conflict or a failed check, also when you turned it on yourself. It looks at the pull request's files again before it turns it back on, so a fix that changes one of those files waits for you, and so does one that wasn't reviewed. When it can't turn it off, it doesn't send the card back, and says why.
- **It stays as it is when the watch updates a branch** [for a failed check, or for being behind](watching-the-cards.md#watching-the-cards), since the card's own changes are the same after that. Where the pull request has to wait for you, no check is required, or GitHub can't say, the watch turns it off first. Where it is on, GitHub merges the pull request once the new checks pass.
- **It is off for a card that you stopped,** here or [from Linear](watching-the-cards.md#stopping-a-card-from-linear). `hive stop` turns it off, and so does the watch when it finds it on, also when you turned it on yourself. When `hive stop` can't, the card is held all the same, and it says that GitHub may still merge the pull request, and why. The watch doesn't merge such a card itself either. The pull request stays open, and you can still merge it yourself. After `hive resume`, the watch turns it on again where `automerge` is `true` and the default branch requires a check, and merges the pull request itself again where none is required.
- **The watch decides, not you, while `automerge` is `true`.** It turns auto-merge off for a pull request that has to wait for you, also when you turned it on. Merge that one yourself.
- **The watch lists what won't merge by itself,** with why, such as when GitHub doesn't allow auto-merge in the repo, when the pull request needs a review, when it is behind its base and the update of its branch failed, or when the watch's own merge failed. A pull request that waits for you says too when GitHub holds it back for being behind its base.
- **It updates a branch for a failed check in either case.** Where no check is required, that starts the 3 minutes again, so the watch merges the pull request no sooner than 3 minutes after the update, and once the new checks have passed.
- **A branch can be required to be up to date before it merges,** so that checks that passed on an older base don't let a change through that breaks with a newer one. That is "Require branches to be up to date before merging" in the default branch's ruleset or branch protection rule, beside its required checks. Only the repo's owner, or someone with admin rights on it, can turn it on: hive doesn't. With it on, a pull request with auto-merge on, whose checks passed, falls behind each time another one merges, and the watch brings it up to date with its base, so that its checks run again and GitHub merges it once they pass. It updates only one that is otherwise ready to merge, so a pull request whose checks run or failed, that is blocked for something else, or that waits for you, gets no such update, and no extra checks after each merge. One that waits for you is yours to update, with GitHub's Update branch button. Where no check is required, there is no such rule, so the watch merges the pull request itself as before.
- **Taking the key out turns nothing off by itself.** A pull request that has auto-merge on already keeps it, until you turn it off on GitHub, or hive does. hive still turns it off before it sends the card back for a conflict, a failed check or your review, when the card is stopped, and when something other than hive changed the card's run or hive runs no git in its worktree, as said above. Without the key, it doesn't turn it on again.
