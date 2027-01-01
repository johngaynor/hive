# The factory spec

A factory, and a routine, is written in the [Open Factory Spec](https://github.com/warpdotdev/open-factory-spec), Warp's format for a factory's steps and workers. hive reads version **0.2.0** of it, and only that one, so the first line of each `factory.yaml` is:

```yaml
schemaVersion: "0.2.0"
```

That goes for [hive's own factories](the-default-factory.md#the-default-factory), its [routines](routines.md#routines), [a space's own factories](spaces.md#spaces) and [those that a repo holds itself](spaces.md#a-factory-that-a-repo-holds-itself) alike.

**A factory's folder can also hold `routines/`,** which the spec doesn't have: each folder with a `factory.yaml` right under it is [a routine for the repos whose cards go through the factory](routines.md#the-routines-of-a-factory), and for those of a factory that [extends this one's blueprint](routines.md#the-routines-that-a-factory-gets-from-the-one-that-it-extends). hive doesn't look there when it reads the factory for a card, so a routine with a problem keeps no card from starting, and `hive show` and `hive factories` don't tell that problem. `hive do` does.

## The schemas

hive checks each `factory.yaml`, the settings at the top of each `workers/<name>/worker.md`, each [import file](#imports), and [eight more kinds of file](#files-that-hive-only-checks), [scorers](#scorers) and [benchmark suites](#benchmark-suites) among them, in the own folder of a factory or a routine, against the spec's JSON Schemas, in `schemas/ofs-0.2.0/` of hive's checkout. The export manifest of an import that selects by [bundles](#bundles) is checked too. All twelve of the spec's are there: `factory.schema.json`, `worker.schema.json`, `import.schema.json`, `automation.schema.json`, `scorer.schema.json`, `runner.schema.json`, `webhook.schema.json`, `settings.schema.json`, `benchmark-suite.schema.json`, `benchmark-task.schema.json` and `component-exports.schema.json`, and `common.schema.json`, which they refer to. They are copied byte for byte from [warpdotdev/open-factory-spec](https://github.com/warpdotdev/open-factory-spec), under `schemas/`, at commit `131a6e04ef01c287967a0470a55a9cf48b05b907`, with the spec's `LICENSE`. `SOURCE.md` there says so, and lists each file's git blob hash, which `test/factory/factory.test.ts` checks. Nobody edits them.

What a schema refuses is a problem of the factory, as `hive show` and `hive factories` list them, such as `factory.yaml blueprint.stages.plan: must NOT have additional properties: output`. A line break in a problem, such as in a name from a shared repo, shows as `␊`, and a tab as `␉`, so that each problem has one line.

**A `worker.md` has to start with a line of `---`, and have a second one that ends its settings,** as the spec says. hive refuses one that lacks either, or whose line ends are CR alone, and tells only this problem of it: `workers/<name>/worker.md: it must start with a line of --- and have a second one that ends its settings`. Otherwise its settings, such as its `workerRole` and model, would go to the agent as text. A worker with no settings needs the two lines too, with nothing between them.

## Another version

A `factory.yaml` whose `schemaVersion` is anything but `"0.2.0"` can't be used. It gets this one problem for it, with the value as the file has it, in place of what the schema says:

```
factory.yaml: its schemaVersion is "0.1", and hive reads only "0.2.0", so change it to "0.2.0"
```

hive reads no older version beside it. A factory of 0.1 needs only that first line changed, unless it has keys that 0.2.0 doesn't, which the schema then names.

## The foreman

A worker of a factory is a folder in `workers/` with a `worker.md`, whose settings can give it a role, as `workerRole`. One with no `workerRole` is `custom`. The one that drives the blueprint is the `foreman`:

```markdown
---
description: Takes a card from its plan to its pull request.
workerRole: foreman
---
You take one card from its title to its pull request.
```

The spec has two rules on it, which its schemas don't check, in `SPEC.md` §5.2 and §5.3 at the commit [named above](#the-schemas). hive refuses a factory, or a routine, that breaks one:

- "A Factory MUST have at least one effective worker and exactly **one** effective foreman, after resolving any shared components. Without shared components, a local worker MUST declare `workerRole: foreman`."
- "**Root scope:** The effective root scope's `worker` MUST resolve to the `foreman` worker."

| When | Problem |
| -- | -- |
| No worker has `workerRole: foreman` | `factory.yaml: no worker is the foreman, and one has to have workerRole: foreman` |
| More than one has it, also one that does no step | `factory.yaml: it has 2 foremen, foreman and lead, and can have only one`, with how many there are and their names |
| The blueprint's `worker` isn't the foreman | `factory.yaml blueprint: its worker judge isn't the foreman, which is lead` |

- **Only one of the three is given at a time,** the first that holds.
- **They hold for what a factory [expands to](#the-expanded-factory),** so the foreman can come from an import.
- **An import isn't checked for them by itself,** since the factory that takes its workers can have a foreman of its own. So an import can have no foreman, or two. It is checked once it is a card's own factory, or a routine.
- **A card under way goes on,** also when it started before hive checked this and its factory breaks one of the rules. When its factory was [expanded](#the-expanded-factory), its sub-issues and what its merge starts go through that folder too, and start as well. Any other new card is refused until the factory is put right.
- **hive does nothing else by this role.** The main agent is the blueprint's `worker`, which is now always the foreman too.

## Steps inside a step

A step of a factory has either a `prompt`, which an agent does, or steps of its own inside it, with a `start` and `stages` as the `blueprint` has them. Those can have steps inside them in turn, at any depth. Here `ship` has `build` and `check` inside it:

```yaml
blueprint:
  worker: lead
  start: { to: triage }
  stages:
    triage: { worker: lead, prompt: { file: stages/triage.md }, to: ship }
    ship:
      worker: shipper
      start: { to: build }
      stages:
        build: { worker: lead, prompt: { file: stages/build.md }, to: check }
        check: { worker: checker, prompt: { file: stages/check.md }, to: end }
      to: release
    release: { worker: lead, prompt: { file: stages/release.md }, to: end }
```

A card goes through triage, build, check and release.

- **The outer step runs no agent.** A card that goes to it goes to the step that the `start` inside it leads to. That can be [another one for a card with a label](step-keys.md#starting-at-another-step-by-a-label), as at the blueprint's own `start`. When a step inside goes to `end`, the card goes by the outer step's `to`.
- **Each step inside goes by its own name,** with nothing before it, in `hive show`, Herdr, the events file and the log. None of them has the outer step. So each name can be used only once in the whole blueprint, whatever step it is in.
- **A step goes only to one beside it, or to `end`.** So `build` can go to `check`, and not to `release` or `ship`.
- **Where both edges have a `when`, the agent chooses among the joined ways.** When `check` goes to `end` with `It holds.`, and `ship` goes to `release` with `It is big.` and to `end` with `It is small.`, the agent of `check` has the ways `It holds. And: It is big.` to `release` and `It holds. And: It is small.` to the end. With a `when` on only one of the two edges, the way has that one.
- **A step inside takes all that any other step does,** such as gates and [hive's own `x-` keys](step-keys.md#setting-a-steps-model). Only a step of the blueprint's worker may change files, inside a step too.
- **The outer step's worker does nothing itself,** since hive moves the card. The spec has that worker run the steps inside, and those with the same worker share its session. In hive they share one too, [as below](#which-session-a-step-inside-a-step-has).
- **`inputs` and `outputs` of an outer step pass,** but no agent is given them. So do another tool's settings, in an `x-` key that [holds a mapping](#an-x--key-that-hive-doesnt-know).

A card under way when its factory comes to have steps inside a step goes on, as long as the factory still has each step that the card has been at or goes to. Otherwise it is left as it was, and `hive resume` and the watch's list say `<name> has no step <step> any more, so this run can't go on. Start it again.` That is so for a card at a step that now has others inside it.

Each of these is a problem of the factory, listed with the others of its steps:

| When | Problem |
| -- | -- |
| Two steps have the same name, at any depth | `factory.yaml build: more than one step has this name, and each needs one of its own, also inside a step` |
| A step goes to one that isn't beside it | `factory.yaml check: it goes to release, which isn't a step beside it` |
| The `start` inside a step leads to a step that isn't right inside it | `factory.yaml ship start: it goes to release, which isn't a step right inside ship` |
| The blueprint's own `start` leads to a step inside another | `factory.yaml start: it goes to build, which is a step inside another` |
| A `start` leads to `end` | `factory.yaml ship start: it goes to end, which isn't a step`, or `factory.yaml start: ` for the blueprint's own |
| No way leads from a `start` to `end`, also among the blueprint's own steps | `factory.yaml ship: no way leads from its start to end inside it`, or `factory.yaml blueprint: no way leads from its start to end` |
| An outer step has the blueprint's worker | `factory.yaml ship: its worker is lead, the blueprint's own, which can't be the worker of a step with steps inside it` |
| An outer step has the worker of an outer step that it is in, at any depth | `factory.yaml make: its worker is shipper, which is that of ship around it too, and a step with steps inside it needs another worker than those around it` |
| An outer step has `gates`, or one of the `x-` keys that [hive reads on a step](step-keys.md#every-key-that-hive-reads), whatever its value | `factory.yaml ship: it has steps inside it, so no agent runs at it: put its x-model on a step inside it`, one for each |
| An outer step has `x-push`, which no step can have any more | `factory.yaml ship: x-push is gone: write x-may: edit on a step inside it in place of x-push: false, and take out x-push: true` |
| An outer step, or an edge of the `start` inside it, has an `x-` key that hive doesn't know | As [the part on such keys](#an-x--key-that-hive-doesnt-know) says |
| The `start` inside a step has no edge without an `x-label`, or more than one, as the blueprint's own can't either | `factory.yaml ship start: it needs exactly one edge without an x-label, for a card with none of the labels, and has 2` |
| An `x-label` on the `start` inside a step isn't the name of a label | `factory.yaml ship start: the x-label of its edge to build must be the name of a label` |

**hive takes some things here that the spec doesn't,** such as `lead` doing `build` above, inside a step. [Where hive differs from the spec](#where-hive-differs-from-the-spec) has them.

**The steps inside a step can come from an import,** when the step has `extends` in place of a `start` and `stages`, as [A step that extends](#a-step-that-extends) says. All of the above then goes for them too.

**A factory with steps inside a step can import workers, and another factory can extend its blueprint,** as [any other](#what-a-factory-can-extend). [A routine](routines.md#what-a-routine-does-and-keeps) can't have steps inside its step.

### Which session a step inside a step has

It goes by the step's worker:

| Worker of the step | Its session | In `hive show` |
| -- | -- | -- |
| The blueprint's | The main one, carried on from that worker's step before it, inside a step or not | `the main agent` |
| That of the outer step that it is right inside | Carried on from that worker's last step right there, since the card came into the outer step | `carries on its session within audit` |
| Any other | A fresh one each time | `a fresh session` |

Here `first` and `second` share a session, so `auditor` still knows at `second` what it read at `first`. `count` has one of its own:

```yaml
audit:
  worker: auditor
  start: { to: first }
  stages:
    first: { worker: auditor, prompt: { file: stages/first.md }, to: count }
    count: { worker: checker, prompt: { file: stages/count.md }, to: second }
    second: { worker: auditor, prompt: { file: stages/second.md }, to: end }
  to: release
```

- **It ends when the card leaves the outer step.** When the card comes into `audit` again, `first` starts a fresh session, also when `audit` leads right back to itself. A step that runs again, for your answer or a change that you ask for at its gate, hasn't left, and carries its session on.
- **Each outer step has a session of its own.** Two outer steps of `auditor` don't share one. In an outer step of another worker, also one inside `audit`, a step of `auditor` starts a fresh one.
- **A step that you [took over](taking-over-a-step.md#taking-over-a-step) goes on in the session that you had,** until the card's next hand-off, whichever worker does it.
- **The web and an MCP server end it too.** After a step that [could use the web](step-keys.md#letting-a-step-use-the-web) or [had an MCP server](step-keys.md#giving-a-step-mcp-servers), another step starts a fresh session, for the blueprint's worker and the outer step's alike.
- **The outer step's worker may still only read,** and is given the `CLAUDE.md` of origin's default branch, as any worker but the blueprint's.
- **hive can't always tell that a card left.** When a step goes to `first` by an edge inside `audit`, and also by `end` and the `to` of `audit`, its hand-off says only `first`. hive then takes it that the card stayed, and carries the session on.

## Where hive differs from the spec

hive reads these parts of the spec, and does something else with them than the spec says. What it doesn't read at all, it [refuses or leaves alone](#what-hive-refuses-of-020).

**Workers:**

- **The blueprint's worker can do steps inside a step.** The spec says that it must not do anything there. In hive no other worker may change files, so in [the example above](#steps-inside-a-step) `lead` does `build` inside `ship`.
- **Two workers can hold each other's steps in a circle,** which the spec doesn't allow. hive refuses that only where one of a worker's outer steps is inside another of its own, and not where `shipper` has an outer step of `checker` inside one step, and `checker` one of `shipper` inside another.
- **The `worker` of a step or of the blueprint takes only a plain name.** The spec also takes a shared worker there, such as `base/reviewer`. hive then says `factory.yaml review: there is no agent base/reviewer in workers/`. Write `reviewer`, once an import file selects it.
- **A worker that an import selects goes by its plain name,** and not by `@<alias>/<name>` as in the spec. So two imports [can't select workers of the same name](#the-expanded-factory). The selected worker is there also when a worker of the factory's own, under another name, extends it.
- **A `harness` replaces the shared one whole,** in a worker that extends a shared one. The spec merges the two by field, and drops the inherited settings only when the `type` changes. So [name the model again](#what-a-factory-can-extend) to keep it.
- **The new worker in a blueprint's `workers` doesn't have to extend the one that it replaces,** as it does in the spec. [What a factory can extend](#what-a-factory-can-extend) says what it needs.

**Edges and gates:**

- **The step's own agent picks among all the edges that have a `when`,** in one choice as it hands off. The spec evaluates them in order. So write each `when` to hold by itself, and not as what is left once those before it don't hold.
- **Nobody judges the `when` of a gate.** hive only shows it to you. A gate asks every card, unless it has an [`x-label`](step-keys.md#asking-at-a-gate-only-by-a-label), which hive goes by alone.
- **The `outputs` of a gate are neither shown to you nor checked against your answer.** `approve` or `approved` has the card go on, and any other answer runs the step again, with that answer as what to change.
- **The agent chooses the next step before you answer the gate,** as if you approve. So the `when` of an edge can't go by your answer.

## What hive refuses of 0.2.0

The spec 0.2.0 has hooks, a `networkPolicy`, shared settings, blueprints and workers that a factory takes in with `extends`, and `harness.auth`, which says where a harness gets its credentials. Of these, hive carries out only a blueprint and workers, of a factory or of [a routine](routines.md#a-routine-that-extends-an-import), that [extend what it imports](#what-a-factory-can-extend), [shared settings blocks](#shared-settings) for its `workerDefaults`, and in a factory also [a step that extends](#a-step-that-extends) a blueprint. A hook that went unread could be one that was meant to refuse something, and an `auth` that went unread would have you think that a run is paid for as the factory says. So hive doesn't pass over the rest: each is a problem of the factory, and the factory, or routine, can't be used. A key in the table below, a problem of the schema or its version, a `worker.md` without [its two lines of `---`](#the-schemas), or a `factory.yaml`, `workers` or `worker.md` that [can't be read](#files-that-cant-be-read) ends the read before hive checks the factory's own steps, its prompts and the parameters that these declare. What those checks find is listed only once that is put right. An automation, or [a file that hive only checks](#files-that-hive-only-checks) and that fails its schema, holds them back too in a factory or a routine that imports or extends something. In any other, its problem is listed with what they find. A `stage` that is missing, or that isn't one that the automation can name, holds nothing back. In a routine, every other problem of an automation, and of such a file, also holds back [the rules that only a routine has](routines.md#a-routine-that-extends-an-import), such as that it has one step and no gate. In a factory that imports or extends something, the list can still have what is wrong with an import, or with how the factory extends it, and that holds back the same checks. An override in place, as told below, of a worker holds back what a key does, and one of an automation, a runner, a scorer or a router holds back what a file that fails its schema does.

hive refuses a `runner` in the same way. The spec's runners are cloud sandboxes of its own, which hive doesn't have, so an agent that was meant to run in one would run on your own computer. `runner: null` names none, and passes.

`mcpServers`, `secrets` and `cloudProviders` promise a worker MCP servers, secrets or a sign-in to a cloud. hive refuses `cloudProviders` by decision, as told below. It gives the first two to [the workers of a factory that cards go through](#what-a-workers-secrets-and-mcp-servers-come-to), and refuses them where it can't give them to an agent yet: in a routine and what that imports, in a scorer or `scorerDefaults`, and at the top of [a settings block](#shared-settings). With any of the three there, the agent would run, and be paid for, without the tool or the credential that it was promised. An empty one, such as `secrets: []`, promises nothing, and passes. Beside the refusal in a routine, hive says what else is wrong with the first two, as [the part on what a worker's come to](#what-a-workers-secrets-and-mcp-servers-come-to) tells. `hive show` and `hive expand` don't tell a routine of this refusal, since they read a routine's folder as a factory's.

hive refuses a skill in a routine's own folder for the same reason. In the spec, a skill reaches a worker just by being there: a `SKILL.md` at any depth under `skills/`, or under `workers/<name>/skills/` for that worker alone. hive gives the agent of a routine no skill, so it would run without what the routine seems to give it. That goes for a routine that imports something and one that doesn't. `hive show` and `hive expand` don't tell this, since they take a routine's folder too and can't tell which it is.

The skills of a factory [reach its workers](#how-a-factorys-skills-reach-its-workers), so there hive refuses a skill only for [what is wrong with it](#what-hive-asks-of-a-skill), or one in `skills/` also when an import file selects [one of its name](#the-expanded-factory). In a factory and a routine alike, a `skills/` with no `SKILL.md` in it passes, unless it or something in it [can't be read](#files-that-cant-be-read). Any `SKILL.md` there counts, also one that a step has as its prompt.

**A worker that an import file selects brings its own skills,** those under `workers/<name>/skills/` in the import's folder, and [its agent gets them](#how-a-factorys-skills-reach-its-workers) as that of a worker of the factory's own does. So hive refuses one for [what is wrong with it](#what-hive-asks-of-a-skill) too. In a routine, it does the same, but the agent is still given none of them, and hive doesn't say so.

**The factory-wide skills in an import's own `skills/` are let be unless they are selected,** at any depth of imports. Those of a worker that isn't selected are let be too. None of these come with what else a factory takes from there, and whoever writes the factory can't take them out. But when an import's own import files select skills, what [the expanded factory](#the-expanded-factory) says of a wrong selection goes for the import too: a skill that isn't there or has something wrong in it, or two of one name, one of which can be in the import's own `skills/`. That keeps the import from being used, also by a factory that takes none of these skills, but not by one that takes only [settings](#shared-settings). A factory that cards go through can [select those in the import's `skills/` in an import file](#imports), by name or by a bundle. A routine's import file that does either is refused. `hive show`, `hive expand` and `hive imports` don't tell that, for the same reason.

The spec also lets a factory say where its repos are hosted. hive works with GitHub alone, so it refuses any other forge in the same way, rather than let a card find that out only partway. `github` passes, and so does an empty `codeForges`.

In the spec, a model can also be a shared model router, as `router:<alias>/<name>`. hive reads no routers, and Claude Code has no model of that name, so the step would fail partway through a card. So hive refuses a model that starts with `router:` in `workerDefaults`, in a worker and as [a step's `x-model`](step-keys.md#setting-a-steps-model).

A worker's `spawnableBy` lists the workers that may spawn it. The spec doesn't allow the key beside a blueprint, and hive requires a blueprint. hive doesn't read the key, so it would look like a limit that holds. So hive refuses it whatever it holds, also an empty list.

| In | Key | Problem |
| -- | -- | -- |
| `factory.yaml` | `hooks`, also an empty list | `factory.yaml: it has hooks, which hive can't run yet` |
| `factory.yaml`, in `workerDefaults` | `hooks`, also an empty list | `factory.yaml workerDefaults: it has hooks, which hive can't run yet` |
| `workers/<name>/worker.md` | `hooks`, also an empty list | `workers/<name>: it has hooks, which hive can't run yet` |
| `workers/<name>/worker.md` | `spawnableBy`, also an empty list | `workers/<name>: it has spawnableBy, which the spec doesn't allow beside a blueprint` |
| `factory.yaml`, but only in a routine | `mcpServers` or `secrets`, unless it is empty | `factory.yaml: it has mcpServers, which hive can't give an agent yet`, one for each |
| `factory.yaml` | `cloudProviders`, unless it is empty | `factory.yaml: it has cloudProviders, which hive gives no agent, since hive issues no identity for a cloud to trust` |
| `factory.yaml`, in `workerDefaults`, but only in a routine | `mcpServers` or `secrets`, unless it is empty | `factory.yaml workerDefaults: it has mcpServers, which hive can't give an agent yet`, one for each |
| `workers/<name>/worker.md`, but only a routine's | `mcpServers` or `secrets`, unless it is empty | `workers/<name>: it has secrets, which hive can't give an agent yet`, one for each |
| `factory.yaml`, in `workerDefaults` | `harness.auth`, but not `null` | `factory.yaml workerDefaults: its harness has auth, which hive can't carry out yet` |
| `workers/<name>/worker.md` | `harness.auth`, but not `null` | `workers/<name>: its harness has auth, which hive can't carry out yet` |
| `factory.yaml` | `networkPolicy`, also an empty `{}`, but not `null` | `factory.yaml: it has a networkPolicy, which hive can't carry out yet` |
| `workers/<name>/worker.md` | `networkPolicy`, also an empty `{}`, but not `null` | `workers/<name>: it has a networkPolicy, which hive can't carry out yet` |
| `factory.yaml`, in `workerDefaults` | `runner`, unless it is `null` | `factory.yaml workerDefaults: it names a runner, and hive runs every agent on this computer` |
| `workers/<name>/worker.md` | `runner`, unless it is `null` | `workers/<name>: it names a runner, and hive runs every agent on this computer` |
| `factory.yaml`, in `workerDefaults` | A `model` or `harness.model` that starts with `router:` | `factory.yaml workerDefaults: its model is a router, which hive can't read yet` |
| `workers/<name>/worker.md` | A `model` or `harness.model` that starts with `router:` | `workers/<name>: its model is a router, which hive can't read yet` |
| `factory.yaml`, in a step, also one inside another | An `x-model` that starts with `router:` | `factory.yaml <step>: its x-model is a router, which hive can't read yet` |
| `factory.yaml`, in `scorerDefaults`, but not in a routine | `runner`, unless it is `null` | `factory.yaml scorerDefaults: it names a runner, and hive runs every agent on this computer` |
| `scorers/<slug>/scorer.md`, but not a routine's | `runner`, unless it is `null` | `scorers/<slug>: it names a runner, and hive runs every agent on this computer` |
| `factory.yaml`, in `scorerDefaults`, but not in a routine | `mcpServers` or `secrets`, unless it is empty | `factory.yaml scorerDefaults: it has mcpServers, which hive can't give an agent yet`, one for each |
| `scorers/<slug>/scorer.md`, but not a routine's | `mcpServers` or `secrets`, unless it is empty | `scorers/<slug>: it has secrets, which hive can't give an agent yet`, one for each |
| `factory.yaml`, in `scorerDefaults`, but not in a routine | A `model` that starts with `router:` | `factory.yaml scorerDefaults: its model is a router, which hive can't read yet` |
| `scorers/<slug>/scorer.md`, but not a routine's | A `model` that starts with `router:` | `scorers/<slug>: its model is a router, which hive can't read yet` |
| `scorers/<slug>/scorer.md`, but not a routine's | `extends` | `scorers/<slug>: it extends a shared scorer, which hive can't read yet` |
| `benchmarks/<suite>/suite.yaml`, but not a routine's | `correctnessScorer.runner` | `benchmarks/<suite> correctnessScorer: it names a runner, and hive runs every agent on this computer` |
| The same | A `correctnessScorer.model` that starts with `router:` | `benchmarks/<suite> correctnessScorer: its model is a router, which hive can't read yet` |
| The same, in a worker of a configuration | A `model` or `harness.model` that starts with `router:` | `benchmarks/<suite> configuration <name>: its model is a router, which hive can't read yet` |
| The same | `harness.auth`, but not `null` | `benchmarks/<suite> configuration <name>: its harness has auth, which hive can't carry out yet` |
| `benchmarks/<suite>/tasks/<slug>.yaml`, but not a routine's | No `startingRepoRefs`, or more than one entry in it | `benchmarks/<suite>/tasks/<slug>: it has 2 startingRepoRefs, and hive starts a trial from exactly one` |
| The same | An entry of `startingRepoRefs` on another host than `github.com`, or with a `codeForge` other than `github` or `github.com` | `benchmarks/<suite>/tasks/<slug>: its repo is on gitlab.com, and hive starts a trial only from github.com` |
| `factory.yaml` | `agentDefaults` | `factory.yaml: agentDefaults is the spec's old name for workerDefaults, and hive reads only workerDefaults` |
| `factory.yaml` | An entry of `codeForges` other than `github` | `factory.yaml: its codeForges has gitlab, and hive can only work with github`, one for each |
| `factory.yaml`, in an entry of `repositories` | A `codeForge` other than `github` | `factory.yaml: its repository acme/api is on gitlab, and hive can only work with github`, one for each |
| `automations/<name>/automation.md`, of a factory or a routine, unless it has `enabled: false` | An entry of `triggers` other than `provider: hive` with `event: do` | `automations/<name>: it has a trigger with provider "schedule" and event "cron_fired", and hive starts an automation only by hand, with provider "hive" and event "do"`, one for each. One that lacks a key has `no provider` or `no event` there |
| The same | No `triggers`, or an empty one | `automations/<name>: it has no trigger, and hive starts an automation only by hand, with provider "hive" and event "do"` |
| The same | A `triggers` that isn't a list, such as one trigger without its dash | `automations/<name>: its triggers aren't a list, and hive starts an automation only by hand, with provider "hive" and event "do"` |
| The same, of a factory that cards go through | No `stage`, such as one that names a `worker` | `automations/<name>: it has no stage, and hive starts an automation of a factory only at a stage` |
| The same | A `stage` that the blueprint doesn't have | `automations/<name>: its stage is "look", and the blueprint has no such stage` |
| The same, of a routine | No `stage` | `automations/<name>: it has no stage, and it must be "judge", the routine's one step` |
| The same | A `stage` that isn't the routine's one step | `automations/<name>: its stage is "look", and it must be "judge", the routine's one step` |
| `automations/<name>/automation.md`, of a factory or a routine | What fails `automation.schema.json`, also with `enabled: false` | `automations/<name>/automation.md`, and then what is wrong, as in `automations/nightly/automation.md: must NOT have additional properties: shift` |
| `workers/@<alias>/`, also in an import | A folder | `workers/@<alias>/<name>: it overrides an imported worker in place, which hive can't read yet. Write workers/<name>/worker.md with extends: <alias>/<name>`, one for each |
| `automations/@<alias>/`, `runners/@<alias>/`, `scorers/@<alias>/` or `routers/@<alias>/`, in the own folder of a factory or a routine | Any file or folder, also an automation with `enabled: false` | `automations/@<alias>/<name>: it overrides an imported automation in place, which hive can't read yet`, or the same with `runner`, `scorer` or `router`, one for each |

**An automation that is on is refused when it promises a start that hive can't give.** In the spec, an automation starts work on a schedule, an event or a webhook. hive starts nothing on any of these, so you would wait for a nightly run that never comes. It starts one only when you say so, with `hive do`. So an automation can have the trigger that stands for that, as [a routine](routines.md#writing-a-routine) called `flaky-here` has in `automations/flaky-here/automation.md`:

```
---
displayName: Flaky here
stage: judge
triggers:
  - provider: hive
    event: do
---
Find the flaky tests of this repo.
```

- **`provider: hive` with `event: do` is hive's own trigger.** The spec has none for a start by hand, though an automation must have a trigger, and it leaves the names of providers and events to the runtime. This one stands for `hive do` and, for a routine, for Start in [Herdr's view Routines](your-cards-in-herdr.md#the-view-routines). Any other trigger is refused, also beside this one.
- **In a factory that cards go through, `hive do <name>` starts a card from the automation,** with its text, at its `stage`, as [An automation of a factory](routines.md#an-automation-of-a-factory) says. The `stage` can be any of the plain factory's, [one inside another](#steps-inside-a-step) too.
- **In a routine, the `stage` has to be the one step,** also when that [comes from an import](routines.md#a-routine-that-extends-an-import).
- **What is wrong with a `stage` is told late.** In a routine, that is once the triggers and the rest of the routine are right. In a factory that cards go through, it is once the triggers of its own automations are right and its steps and workers can be used. Beside it can then be what is wrong with an automation from an import, and a key at the top that only a routine has.
- **hive only checks a routine's automation, and doesn't go by it.** `hive do` still finds a routine by its folder, `enabled: false` doesn't keep the routine from running, and the automation's text isn't given to the agent.
- **Beyond [the schema](#the-schemas), hive reads only `enabled`, `stage` and `triggers` of the settings,** in a factory that cards go through `displayName` too, and of a trigger only its `provider` and `event`. So it does nothing with a key that the schema lets through, such as `extends` or a trigger's `filter`, and doesn't say so.
- **`hive show` and `hive expand` don't check the `stage`,** since they take a routine's folder too and can't tell which it is. Nor do they check an automation that comes from an import. No card starts through a factory with something wrong there all the same, and `hive factories` lists the problem.
- **`enabled: false` at the top of the `automation.md` passes only when all the settings there pass [the schema](#the-schemas),** so that a mistake in an automation shows while it is off. An automation that is off promises nothing, so hive has nothing else against it. The spec has an automation on when it doesn't say, so one with no `enabled` is on. One with any other value, such as the text `"false"`, is on too, and fails the schema.
- **An automation needs `triggers`, also when it is off,** unless it has an `extends`. So one with only `enabled: false` is refused: `automations/<name>/automation.md: must have required property 'triggers'`. This one passes:

  ```yaml
  enabled: false
  triggers: [{ provider: schedule, event: cron_fired, schedule: { cron: "0 3 * * *" } }]
  ```

- **One that is on and fails the schema can have both kinds of problem,** those of the schema first, when its triggers are wrong too.
- **An import's automations are let be unless they are selected,** on or off, at any depth of imports, and hive doesn't check them against the schema. But when an import's own import files select automations, what is wrong with that selection keeps the import from being used, also by a factory that takes none of them, as with the workers that it selects: one that isn't there, or one that has [the name of another](#the-expanded-factory), also of one in the import's own folder. A factory that cards go through can [select them in an import file](#imports), and each that it selects counts as one of its own. Then all of the above goes for it, with its `stage` a stage of the factory that takes it, and the import file comes first in each problem, as in `imports/base.yaml: automations/nightly: its stage is "look", and the blueprint has no such stage`. A routine's import file that selects `automations` is refused.

**An override in place is refused, since hive would pass over it.** In the spec, a factory can override a part that it imports at a path with the import's alias, such as `workers/@base/reviewer/worker.md` for the `reviewer` of `imports/base.yaml`. hive doesn't read such a path, so the import's own reviewer would run in place of a stricter one. That goes for a factory and for a routine:

- **For a worker, write one that extends the import's.** The problem says which: `workers/reviewer/worker.md` with `extends: base/reviewer`, as [What a factory can extend](#what-a-factory-can-extend) says.
- **In an import, only an override of a worker is refused,** at any depth of imports, after [the chain that leads to it](#extending-a-factory-that-extends). A folder such as `automations/@more` or `runners/@more` there is let be, since nothing in it comes with what a factory takes from the import. Of an import that selects only settings, hive reads no worker, so it finds no override there either.
- **A file called `@<something>` beside the workers, automations, runners, scorers or routers is no override.** So hive has nothing against its name, and checks a `runners/@<something>.yaml` as any runner. Nor is a file right in `workers/@<alias>/` one, where each worker is a folder. But in an import, a link called `workers/@<something>`, or one right in such a folder, [is refused as a link](#the-expanded-factory), also when it leads to a file.
- **A folder `workers/@<alias>/skills` is an override of a worker called `skills`,** so hive tells it as one, and not the skills in it.

A routine's skill has no key, so its problem names its folder:

| In | Problem |
| -- | -- |
| `skills/` | `skills/<skill>: hive gives no agent a skill yet in a routine`, one for each |
| `workers/<name>/skills/` | `workers/<name>/skills/<skill>: hive gives no agent a skill yet in a routine`, one for each |

In a routine that imports and extends nothing, these are listed beside what hive finds wrong with its step and its prompt, and hold none of that back. In one that imports or extends something, they hold back the same checks as a key above. In either, they also hold back the rules that only a routine has, such as that its step has [no gate and no `x-web`](routines.md#what-a-routine-does-and-keeps). A `skills` that can't be read holds back the same. So does each problem of [what hive asks of a skill](#what-hive-asks-of-a-skill), which is listed beside these.

In a factory, a `skills` that can't be read and each problem of what hive asks of a skill hold back the same checks in the same two cases. For cards, they hold back [the keys that only a routine has](#what-hive-refuses-of-020) too.

**A factory that cards go through can't have a key that only a routine has.** hive's own `x-pulls`, `x-uses` and the retired `x-test-runs`, at the top of `factory.yaml`, do nothing for a card. So with one of them there, no card starts through the factory, no space can be set to name it, and `hive factories` lists the problem, one for each key: `factory.yaml: it has x-pulls, and only a routine has that key`. The same goes for `pulls` and `uses` [under `x-hive`](step-keys.md#the-same-keys-under-x-hive), as in `it has x-hive.pulls`, and for a key that [comes with the blueprint of an import](#what-a-factory-can-extend). `hive show` and `hive expand` don't tell this, since they take [a routine](routines.md)'s folder too. A card that is under way through such a factory goes on.

**hive refuses hooks by decision,** and not because the work is still to be done:

- **The spec asks for it.** A runtime that can't enforce a factory's hooks has to reject the run before a worker starts, as `SPEC.md` says under "Hook sources and enforcement", at the commit [named above](#the-schemas). `strict: false` doesn't change that.
- **A hook could do anything that you can.** Claude Code runs hooks outside the sandbox, with all your rights, so hive would have to trust everyone who can write a hook's files.
- **A hook source can name two places, and hive can trust neither.** With `repository`, the folder is in a repository attached to the factory. hive attaches none, and the only checkout that it makes for a card is the worktree, where the card's agent can write, so the hook could run the agent's code. Without `repository`, it is an absolute path on the computer. hive can't tell who writes there, and a factory from elsewhere could name any program that you have.
- **Either of two things would change the decision.** One is a source in the spec that means the factory's own folder, which hive could copy into `~/.hive`, where no agent can write. The spec has no key for that. The other is attached repositories in hive that no agent can write.

Until then, a rule for an agent goes in one of these, and no real need has turned up that only a factory's hook could meet:

- **A step's `x-` keys,** such as [`x-may`](step-keys.md#what-a-steps-agent-may-do), for what the agent of that step may do.
- **hive's guard,** `src/agent/guard.ts`, which checks the commands of every agent. A new rule there is a change to hive.
- **The repo's own `.claude/settings.json`,** from the default branch on GitHub, for its `deny` and `ask` rules. Its hooks don't run in the sessions of hive's agents, as [What an agent can do](what-an-agent-can-do.md#what-an-agent-can-do) says.

**hive refuses `cloudProviders` by decision too,** and not because the work is still to be done. The key is identity federation: the runtime issues a short-lived OIDC token for each run, and an AWS role or a GCP pool that trusts that issuer takes the token as a sign-in. hive is a program on your computer and issues nothing, so there is no issuer for a cloud to trust. `cloudProviders: {}` names no cloud, so it passes.

**A factory can't say who pays for a run.** Which account or API key hive's agents are billed to is yours to set, as [the README](../README.md#hive) says, and a factory's author may not pick it for you. So hive refuses `harness.auth` with `source: environment` and with `source: secret` alike. `auth: null` sets nothing, so it passes.

**A `networkPolicy` is refused since it would say what isn't so.** In the spec, a factory with no policy may reach the network, while in hive [a command in the sandbox](what-an-agent-can-do.md) reaches no host. So `deniedHosts` alone would ask hive to open the network to those commands. And `{}`, which in the spec denies all egress but the platform's, would be false in hive, since not all that an agent does is in that sandbox. The tests that `hive test` runs can reach any host, the `git` and `gh` commands that need your sign-in reach GitHub, the web tools of a step with [`x-web: true`](step-keys.md#letting-a-step-use-the-web) reach the web, and [an MCP server](what-an-agent-can-do.md#what-an-agent-with-an-mcp-server-can-do) that a step names can reach any host. Taking the key out changes none of this. `networkPolicy: null` sets nothing, so it passes.

**Of a `harness`, hive reads `type`, `model` and `reasoningLevel`,** in `workerDefaults` and in a worker. The `type` can only be `claude-code`, and the `reasoningLevel` is [the worker's effort](step-keys.md#setting-a-workers-effort). A level that hive can't give is a problem of the factory: `workers/<name>: its reasoningLevel is "ultra", and hive can only give low, medium, high, xhigh or max`, or the same after `factory.yaml workerDefaults`.

Every other key of the spec that hive doesn't read, such as `integrations`, is let through by the schema and left alone. Of `scorerDefaults`, hive takes only the `model`, for [the factory's scorers](#scorers), and leaves all of it alone in a routine. The schema itself refuses `params` in a worker that extends nothing.

**Of `repositories`, hive checks the forge,** as the table above says, and [starts a card only in a repo that it has](#the-repos-that-a-factory-and-its-workers-name). It also holds each `requiredRepos` entry of a worker to the list, and refuses a routine that has any entry in it, as told there. `hive show` prints the repos after the factory's name, or `any repo` when there are none. hive never reads the `deferred` of one.

### What hive asks of a skill

hive says what is wrong with each skill in the own folder of a factory or a routine, and [with each of a worker that an import file selects](#what-hive-asks-of-the-skills-of-an-imported-worker). The factory or routine can't be used until that is put right. Claude Code skips or misnames a malformed skill without a word, and its docs say that it "ignores a field it doesn't recognize without reporting an error". So hive is stricter here than the spec and Claude Code: it holds each skill to the rules of the Agent Skills format for a name and a description, and takes few keys. Here `<at>` is the skill's folder, such as `skills/tidy` or `workers/reviewer/skills/tidy`:

| What is wrong | Problem |
| -- | -- |
| The `SKILL.md` doesn't start with a line of `---`, has no second one, or has something other than keys between them, such as a list | `<at>/SKILL.md: it has no frontmatter` |
| No `name`, or one that YAML reads as `null`, as it does one with nothing after its colon | `<at>/SKILL.md: it has no name` |
| A `name` that breaks the format's rules | `<at>/SKILL.md: its name "Tidy" is no skill's name, which has 1 to 64 of a-z, 0-9 and -, with no - first, last or twice in a row` |
| A `name` that isn't the folder's | `<at>/SKILL.md: its name "look" is not its folder's, "tidy"` |
| No `description`, or one that is blank or that YAML reads as `null` | `<at>/SKILL.md: it has no description` |
| A `description` that is too long | `<at>/SKILL.md: its description has 1025 characters, and a skill's has at most 1024` |
| Any other `name` or `description` that YAML doesn't read as text, such as a `404` or a `true` that isn't in quotes, or a list | `<at>/SKILL.md: YAML reads its name as 404, and not as text: put it in quotes`, or for a list, a mapping and the like `<at>/SKILL.md: YAML doesn't read its name as text`. hive holds it to none of the rules above |
| `allowed-tools` | `<at>/SKILL.md: it has allowed-tools, which would let the agent use tools that hive doesn't allow` |
| `hooks` | `<at>/SKILL.md: it has hooks, which would run commands outside the sandbox` |
| `context` or `agent` | `<at>/SKILL.md: it has context, which would start a subagent`, one for each |
| Any other key but `name`, `description`, `license`, `compatibility` and `metadata` | `<at>/SKILL.md: it has model, which hive takes in no skill`, one for each |
| A link at any depth in the skill's folder, or one that is that folder, is on the way to it in `skills/`, or is `skills` itself | `<path>: it is a link` |
| A `SKILL.md` right in `skills/` | `skills/SKILL.md: a skill is a folder in skills/`, or the same with `workers/<name>/skills` |
| A `SKILL.md` in the folder of another skill, at any depth | `<at>/SKILL.md: it is inside the skill skills/tidy`, with the nearest one around it |
| Two skills of one name in `skills/`, or in those of one worker, such as in `skills/a/` and `skills/b/`, or in [two folders of that worker's](#how-a-factorys-skills-reach-its-workers), but for those that no worker sees, as told below | `skills/a/tidy and skills/b/tidy: two skills have the name tidy`. With more in the same `skills/`, each later one is told with the first there. Of a worker's several folders, the first in each later one is told with the first of all |

**Four keys are refused for what Claude Code would do with them,** whatever they hold:

- **`allowed-tools`** names tools that the agent could use without asking once it uses the skill. But [what an agent may run](what-an-agent-can-do.md#what-an-agent-can-do) is for hive to say, and a skill may not add to that.
- **`hooks`** names commands that run at an event. Claude Code runs a hook outside the sandbox, with all your rights, so hive refuses them here as [in `factory.yaml` and in a `worker.md`](#what-hive-refuses-of-020).
- **`context`** set to `fork` runs the skill in a subagent, and **`agent`** says which kind. A step's agent may start none unless the step has [`x-subagents`](step-keys.md#letting-a-step-start-subagents).

**The five keys that pass grant an agent nothing.** hive names every other key, so that a misspelt one, or one that Claude Code would pass over, doesn't go unseen. It checks no value of `license`, `compatibility` and `metadata`, nor the text below the frontmatter. Of each file beside the `SKILL.md`, it checks only that it is no link and [can be read](#files-that-cant-be-read). It looks for links before it reads the files of the skills and again after that, so that it takes none from behind a link that came meanwhile. It misses one that is gone again by then.

- **A worker sees the factory-wide skills and its own,** and its own takes the place of a factory-wide one of the same name, for that worker alone. So the same name in `skills/` and in a worker's is no problem.
- **Some skills no worker sees:** one that is inside another, one that is a link or behind one, one whose `SKILL.md` is a link or is right in `skills/`, and one with no name, or with one that can't be read, isn't text or breaks the format's rules. hive compares none of these with another by name, so two `Tidy` in `skills/a/` and `skills/b/` have the problem of their name, and not that they are two. Of two in the same `skills/` that it does tell as such, a worker sees the first.
- **hive doesn't look behind a link in a skill's folder.** Elsewhere in `skills/` it does, and names the link only when it leads to a skill. Of that skill, it doesn't check the `SKILL.md`, nor whether a file beside it is a link or can be read. A folder in it that [can't be read](#files-that-cant-be-read) is told as any other, and in a routine the skill has [the refusal](#what-hive-refuses-of-020) all the same.
- **A worker's own folder can be a link,** and `workers` too. hive reads the skills there as any others, and doesn't name the link.
- **A `SKILL.md` that [can't be read](#files-that-cant-be-read), or whose frontmatter isn't YAML, has only that problem of its frontmatter.** One that is a link, or is right in `skills/`, has none, since hive doesn't look at what is in it.
- **A skill that [an import file selects](#imports) is held to all of this too,** with the import file first in each problem, and then the path in the import's folder, as in `imports/base.yaml: skills/code/tidy/SKILL.md: it has hooks, which would run commands outside the sandbox`. hive checks each that is selected, with all that is in its folder, and holds no other skill in that `skills/` to this. It follows no link in the `skills/` of an import, not even to see what it leads to, since that can be a file of yours. So a folder whose `SKILL.md` is a link counts as a skill there, and is refused for that link.

#### What hive asks of the skills of an imported worker

All of the above goes for the skills of a worker that an import file selects too, but for what it says of links. The words are the same, after the import file and with the path in the import's folder: `imports/base.yaml: workers/reviewer/skills/tidy/SKILL.md: it has hooks, which would run commands outside the sandbox`.

- **Any link under the worker's `skills/` is refused, in a skill or not,** as [any other file that hive would read there](#the-expanded-factory): `imports/base.yaml: workers/reviewer/skills/tidy/notes.md in factories/default is a link, and hive takes only files`. So is that `skills` itself, or a folder on the way to it. hive names every link there but those behind another link, and says what else is wrong with the skills only once none is left.
- **An imported worker's skill has to pass also when one of yours [takes its place](#how-a-factorys-skills-reach-its-workers).**
- **A skill of a worker that an import takes from another** is told after [the chain that leads to it](#extending-a-factory-that-extends), also when your factory doesn't select that worker: `imports/base.yaml: acme/parts at <sha>: imports/more.yaml: workers/reviewer/skills/tidy/SKILL.md: it has no name`.

### How a factory's skills reach its workers

As each step of a card starts, hive gives its session the skills of the step's worker: the factory-wide ones and the worker's own, with its own in the place of a factory-wide one of the same name. With these files in a factory, every worker has `tidy`, and the reviewer has `grade` too:

```
skills/tidy/SKILL.md
workers/reviewer/skills/grade/SKILL.md
workers/reviewer/skills/grade/references/scale.md
```

- **A skill that [an import file selects](#imports) is one of the factory-wide ones,** so every worker of the factory has it, but for one with a skill of its own of that name.
- **The agent sees a skill as `factory:<name>`,** such as `factory:tidy`. It loads the skill's text, with Claude Code's `Skill` tool, when a task matches its description. So what a worker needs only sometimes can be in a skill, and not in its prompt at every step.
- **Only the agent of a step with [`x-subagents: true`](step-keys.md#letting-a-step-start-subagents) can load one,** since any other [is refused the `Skill` tool](what-an-agent-can-do.md#what-an-agent-can-do). The session of any other step is given the skills all the same, and hive doesn't say that its agent can load none.
- **A subagent of the session sees the same skills,** and can load them too.
- **A file beside a `SKILL.md` can be read, and no script there can run.** Every file in a skill's folder comes with it, hidden ones too. hive tells the agent where the folder of its skills is, and that it can read each file there with the Read tool. A script of a skill can run only when `hive.yaml` on the default branch [allows its command](more-commands-for-the-agents.md#more-commands-for-the-agents), as any other. But the skills are in `~/.hive`, which the sandbox hides, so no command there can read a script in them. So a script that is to run has to be in the repo. hive doesn't keep whether a file of a skill is executable.
- **Each set of skills has a folder of its own,** `~/.hive/skills/<hash>/factory/`, where the hash is the SHA-256 of its files. It is a [plugin](https://code.claude.com/docs/en/plugins-reference) of Claude Code's called `factory`, with a `.claude-plugin/plugin.json` and a `skills/<name>/` for each skill. Two workers share one only when their skills are the same, file for file. A worker with no skill gets none.
- **hive makes that folder as a step needs it, when it isn't there,** whole or not at all, and never changes one. Nothing removes these folders. When hive can't make one, the step fails before its session starts: `hive can't keep the skills of <worker> in ~/.hive/skills: `, and then why. So does one of a card whose expanded factory has a file or a folder that hive can't read as it looks for the skills, or was deleted: `hive can't read the skills of <worker> in <folder>: `, and then why.
- **A card keeps the skills that it started with.** A factory with a skill is [expanded](#the-expanded-factory), also when it imports nothing, and its skills are in what it expands to. So one that you change counts for the next card.
- **A worker that [an import file selects](#imports) has the skills that it has there,** those under `workers/<name>/skills/` in the import's folder. They count as its own, so one takes the place of a factory-wide one of the same name, also of one that an import file selects.
- **A worker of the factory's own that [extends a shared one](#what-a-factory-can-extend) has that one's skills and its own,** whatever its name. One of its own takes the place of a shared one of the same name whole, with every file of it.
- **You can give a selected worker more skills without a `worker.md` for it,** in `workers/<name>/skills/` of the factory's own folder. One there takes the place of an imported one in the same way. No key leaves out a skill of a selected worker.
- **A `workers/<name>/skills/` with no `worker.md` beside it is for the worker of that name,** or when there is none, for one whose name differs only in its capitals. That goes for a worker of the factory's own and for one of an import, and in the import's folder too. A disk that tells capitals apart, as most do on Linux, can have both folders. The worker then has the skills of both, and one name in both is [a problem](#what-hive-asks-of-a-skill).
- **On a Mac, two such folders are one, with the name of the one made first,** and hive takes that for the worker's name. So with `workers/Reviewer/skills/` made before `workers/reviewer/worker.md`, there is a worker `Reviewer` and none called `reviewer`. When the two are in the folder of an import, an import file that selects `reviewer` is refused: `imports/base.yaml: it selects the worker reviewer, and factories/default has no workers/reviewer/worker.md`. Give the two folders the same name, and the factory is the same on any computer.
- **A skill of a worker that the factory doesn't have reaches no one,** and hive doesn't say so.
- **Only the steps of a card get skills,** and not the judge of [a scorer](#scorers) or the agent of a routine.

### What a worker's secrets and MCP servers come to

hive works out which secrets and MCP servers each worker comes to, and says what is wrong with them. In a factory that cards go through, the session of a step then gets the servers that [the step's `x-mcp`](step-keys.md#giving-a-step-mcp-servers) names, each [with its secrets](mcp-servers.md#how-a-server-gets-its-secrets). [`hive mcp`](mcp-servers.md#mcp-servers) lists the servers of each worker, and has you approve each one's exact entry, without which no session starts with it. A routine [can have neither](#what-hive-refuses-of-020). A worker's `secrets` and its `mcpServers` are each settled by themselves, from three places:

1. **The top of `factory.yaml`.** What it has is added to every worker's, also to that of a worker that clears its own.
2. **`workerDefaults`,** for a worker that doesn't have the key.
3. **The worker's own `worker.md`.** Its list or map takes the place of that of `workerDefaults` whole, and nothing is merged. An empty one, `secrets: []` or `mcpServers: {}`, clears it.

A worker that [extends a shared one](#what-a-factory-can-extend) and doesn't have the key gets the shared one's as its own.

**For the top, hive follows Warp's docs,** since the spec doesn't say what the two keys do there. Of the secrets at the top, Warp's docs say "Names of managed secrets granted to every agent, in addition to secrets declared by an agent." and "An empty list removes inherited defaults, but not factory-wide secrets." hive takes the `mcpServers` at the top in the same way.

**A server uses a secret as `{{NAME}}`,** in a value of its `env` or its `headers`. The spec joins the two nowhere, so hive takes this from Warp's docs too:

```yaml
secrets: [DOCS_TOKEN]
mcpServers:
  docs:
    url: https://mcp.example.com/mcp
    headers: { Authorization: "Bearer {{DOCS_TOKEN}}" }
```

- **The name is all that is between `{{` and the next `}}`,** as it is written, spaces too. So `{{ DOCS_TOKEN }}` is another secret than `{{DOCS_TOKEN}}`. The schema takes any text that isn't blank as the name of a secret.
- **With only blank space between them, it is plain text,** as in `{{}}`. So is a `{{NAME}}` in the name of a variable or of a header.
- **Put a value that starts with `{{` in quotes,** or YAML reads it as a mapping.

Each of these is a problem of the factory, or of the routine:

| When | Problem |
| -- | -- |
| An MCP server of `workerDefaults` or of a worker has the name of one at the top | `workers/reviewer: its MCP server docs is at the top of factory.yaml too, and nothing says which of the two counts` |
| A server has a secret in its `env` or `headers` that isn't among those that the worker comes to | `workers/reviewer: its MCP server docs uses the secret DOCS_TOKEN, which the worker doesn't have` |
| None of the servers that a worker comes to uses one of its secrets. Only a server gets a secret's value, so this one would be promised and not given | `workers/reviewer: no MCP server of it uses its secret DOCS_TOKEN` |
| A server has a secret in its `command`, `args` or `url` | `factory.yaml: its MCP server docs has the secret DOCS_TOKEN in its url, where ps would show it` |
| A server has a secret in its `headers`, and its `url` is `http://` to another host than `localhost`, `127.0.0.1` or `[::1]` | `factory.yaml workerDefaults: its MCP server docs would send the secret DOCS_TOKEN over http to mcp.example.com` |
| A step's `x-mcp` names a server that the step's worker doesn't come to | `factory.yaml plan: its x-mcp names docs, and its worker foreman has no MCP server of that name` |
| A worker comes to a server that no step of the worker names, so that no session would get it | `workers/reviewer: no step of it names its MCP server docs in x-mcp` |

- **The last two are only a factory's,** and are told with what else is wrong with its steps. They come once for each name and step, and for each server and worker. So a server at the top needs a step of every worker that names it. A worker with a step whose `x-mcp` is no list of names isn't told of the last until that is put right.
- **However often a server has a secret, each problem tells of it once,** but the fourth once for each of `command`, `args` and `url`. The second comes once for each worker that has the server, so for every worker when a server at the top has a secret that none of them has. A secret can have more than one of these problems, such as one that is in a `url` and in a header.
- **A secret at the top is every worker's.** So each worker with no server that uses it is told of it.
- **A secret in a `command`, `args` or `url` counts as used,** so it isn't told as one that no server uses as well. Nor is it told there as one that the worker doesn't have.
- **The host is told without its port.** For a `url` that can't be parsed, such as `http://localhost:port/mcp`, the problem ends in `over http to a url that hive can't parse`, with nothing of the `url`, since a password could be anywhere in it. Such a `url` never passes as one to your own computer.
- **The second and the third wait until hive knows what a worker comes to:** until `factory.yaml` and all of `workers` can be read and pass their schemas, with no [override in place](#what-hive-refuses-of-020) there, and in a factory that imports or extends something, until each import file and each import can be used, each `extends` at the top or of a worker names a part of one, and no worker comes from two places.
- **The first, the fourth and the fifth are told of each file as it is written,** so they don't wait for that. But in a routine that imports and extends nothing, they can wait until its `factory.yaml` passes its schema. And when a server that an import brings has the name of one at the top of your own `factory.yaml`, hive says so only once nothing else keeps it from [expanding the factory](#the-expanded-factory).
- **An import isn't checked by itself for the second, the third and the last two,** since the factory that takes its workers can give them a secret, a server that uses one, or a step that names a server. Nor is the factory of a card under way: when a step of that names a server that its worker no longer has, [the step stops](mcp-servers.md#what-hive-checks-before-a-session).
- **Of a [settings block](#shared-settings), only the `workerDefaults` give your workers either,** and hive checks what they give as if they were your own. At the top of a block, hive refuses both keys, and in a block that a routine extends, it refuses them in both places. An empty one passes.

### Scorers

In the spec, a scorer grades finished work: a judge reads the work and gives it one of the scorer's labels. **hive reads the scorers of a factory that cards go through, checks them, and runs them.** One with `stages` or `workers` grades runs of steps, and one with `scopeMode: task` a whole card. A score blocks and repeats nothing, since nothing in the spec says that it does. This one, in `scorers/tone/scorer.md`, grades the step `plan`:

```markdown
---
name: Tone
stages: [plan]
labels:
  - { value: kind, score: 1 }
  - { value: harsh, score: 0 }
passingScore: 0.5
---
Is the plan written kindly?
```

- **hive reads its** `name`, its target, which is one of `stages`, `workers` and `scopeMode: task`, its `labels`, `passingScore`, `samplingRate`, which is 100 when it has none, and `model`. The text below them is the rubric. The `name` needn't be that of the folder.
- **Its model is its own `model`, or else that of `scorerDefaults` in `factory.yaml`.** With neither, Claude Code chooses. It never comes from `workerDefaults`, as the spec says, nor from the `scorerDefaults` of [a settings block](#shared-settings), which hive leaves alone.
- **A factory keeps its own scorers** when [it is expanded](#the-expanded-factory), and gets those that [its import files select](#imports), as in `scorers: { include: [Tone] }`. A scorer goes by the `name` in its settings there, in the very same capitals, and not by its folder. The spec lets no name with a `/`, a `\` or a `:` be selected.
- **An imported scorer is checked as one of the factory's own.** The schema and the rules below go for it, with its `stages` and `workers` those of the factory that takes it. Its model is its own, or else that of this factory's `scorerDefaults`, since the import's are let be. A problem names the import file and the scorer, as in `imports/base.yaml: its scorer Tone: its stages has nosuch, which isn't a step`.
- **Its folder in the expanded factory has the name that it has in the import,** or that with a number, such as `scorers/tone-2/`, when another scorer or a step's prompt is there already.
- **A scorer can't be changed where it is imported.** Its `extends` and an override in `scorers/@<alias>/` are refused, as [the table above](#what-hive-refuses-of-020) says. A scorer in an import's own folder that nobody selected is let be, but [it can't be a link](#the-expanded-factory) when another one there is selected.

**hive's default factory has three scorers,** which it [takes from its import](#changing-hives-own-factories):

| Scorer | What it grades |
| -- | -- |
| `Plan quality` | The step plan: whether the build step can follow the plan with nothing left to guess |
| `Build meets the card` | The step build: whether its commits do what the card asks, shown by tests that passed |
| `Card done right` | The whole card, once it is at its end: whether it did what it asked and nothing more |

Each has a rubric of a few points, and gives `good`, with the score 1, when every point holds, `gaps`, with 0.5, when exactly one fails, and `poor`, with 0, when more do. Their `passingScore` is 0.8, so only `good` passes. A score stops no card and sends none back, whatever it is. None of the three names a `model`, and the factory has no `scorerDefaults`, so Claude Code chooses it. hive's docs factory has no scorers.

This is how hive runs one with `stages` or `workers`:

- **A judge runs each time that a step in `stages`, or any step of a worker in `workers`, ends `done`,** also when the step runs again, once its hand-off is saved and before the next step starts, a gate asks you, or the card is broken down. A step that ends `needs-human` or `failed` starts none. Several scorers of a step run one after another, in the order of their folders.
- **`samplingRate` is the share of those times that are scored,** as a percentage. hive draws a number for each scorer each time. At 0 it draws nothing and never starts a judge, and at 100 it always does.
- **The judge is a fresh session that only reads,** as [What an agent can do](what-an-agent-can-do.md#what-an-agent-can-do) says. It is given the rubric, the labels with their descriptions but not their scores, the card's text, the step's hand-off, the range of the commits since the step's last run began, and the log's lines on the tests that hive ran in that run. The range also holds commits that the step merged in from another branch. When the step ran before on the card, such as when it asked you something first, the judge is told so, and that what the step committed then shows in `git log`. It isn't given the step's session.
- **It gives one of the labels, with why.** The label, its score and whether that passes go to [the log](the-log.md#the-score-of-a-step).
- **It never stops the card.** When it fails, or gives no label of the scorer's, the log says so, and the next step runs.
- **When you stop the card while a judge is at work, its step stays done.** `hive resume` then goes on with the next step, or shows what a gate asks. `hive answer` tells the next step what to do differently, or answers the gate. The judges of the step's other scorers that hadn't started by then don't run.

One with `scopeMode: task` goes by the same rules, but for these:

- **Its judge runs once when the card reaches `end`,** after the judges of the last step, and after you approve a gate of that step. It runs again only when the card comes back from there, such as for a failed check, and reaches `end` again. Going on with a card that is at its end already, as with `hive resume`, starts none. When the first of the card's judges had started and the card was stopped, or its hive ended, no further judge of the card starts for that time at its end, neither that one again nor those of the other scorers that were to come after it.
- **A card whose hive ended or was stopped before the first of those judges had started is scored later:** when you go on with it by `hive resume`, or as [the watch](watching-the-cards.md#watching-the-cards) sees to it, which has it scored before it sees to its pull request, whoever started the card. The watch leaves a card that you stopped until you go on with it, by `hive resume` or [from Linear](watching-the-cards.md#stopping-a-card-from-linear). When the hive that the watch starts for that fails first, the watch sees to the pull request with no score. One whose pull request has merged by then isn't scored.
- **It is given all of the card:** the card's text, every hand-off with what you answered and what the watch saw on the pull request, the range of the commits that aren't on origin's default branch, and the log's lines on all the tests that the card ran.
- **A card that is broken down has no such judge,** since it isn't built itself. Each of its sub-issues has.
- **Nor has one that [waits at its end for the issues of its cards](routines.md#where-the-pr-steps-cards-go),** since its last step asked something and isn't done. When it goes on from there with no step run again, it gets no score as a whole.

Beside what that table has, and what `scorer.schema.json` refuses, these are problems of the factory, by rules that the spec has only in words:

| When | Problem |
| -- | -- |
| Two scorers have the same `name` | `scorers/<slug>: its name Tone is that of scorers/<other> too, and each scorer needs one of its own` |
| Two of its labels have the same `value` | `scorers/<slug>: more than one of its labels has the value kind` |
| No label has a `score` at or above `passingScore`, or none has one below it | `scorers/<slug>: none of its labels has a score at or above its passingScore, 0.9`, or `below its passingScore, 0` |
| There is no text below its settings | `scorers/<slug>: it has no rubric below its settings` |
| An entry of `stages` is no step | `scorers/<slug>: its stages has nosuch, which isn't a step` |
| An entry of `stages` is a step with [steps inside it](#steps-inside-a-step) | `scorers/<slug>: its stages has ship, which has steps inside it, so no agent runs at it: name the steps inside it, build and check` |
| An entry of `workers` is no worker | `scorers/<slug>: its workers has auditor, and there is no agent auditor in workers/` |

- **An entry of `workers` is a plain name,** as [the `worker` of a step](#where-hive-differs-from-the-spec) is. The spec also takes a shared worker there, such as `base/reviewer`. Write `reviewer`, once an import file selects it.
- **These are listed with what is wrong with the factory's steps,** so what [holds those back](#what-hive-refuses-of-020) holds these back too, such as a `runner` in a scorer. A scorer that fails its schema is told that, and none of these.
- **A routine's scorers are only checked against the schema.** hive grades no routine, so it has nothing else against them, nor against what is in the routine's `scorerDefaults`. But `hive show` and `hive expand` can't tell a routine from a factory, so they hold a routine's to the rules for a factory's too.
- **A card under way goes on with no scorers when its factory has one of these problems,** or one that the table above has for `scorerDefaults` or a `scorers/<slug>/scorer.md`, since it may have started before hive checked them. A new card is refused such a factory. Any other problem in `scorers/` of the factory's own folder stops the card, as it does a new one: a `scorer.md` that can't be read or fails its schema, and an override in `scorers/@<alias>/`. An imported scorer that fails its schema doesn't: the card goes on with no scorers then too. A card that started through [an expanded factory](#the-expanded-factory) stays with that one, so what is in the factory's own folder by then doesn't matter to it.

### Benchmark suites

hive reads the suites in the `benchmarks/` of a factory that cards go through, each with its tasks, and [`hive bench`](benchmarks.md#running-a-suite) runs the tasks of one that measures a whole card. Beside what the table above has, it refuses what breaks the rules that the spec has only in words, such as a task with no file, and what is wrong with hive's own keys there. [Benchmarks](benchmarks.md) has all of these problems, and what hive reads. A routine's suites are only checked against their schemas.

### Files that hive only checks

**Five more kinds of file in the spec do nothing in hive.** hive carries out nothing of these in the own folder of a factory or a routine, and each is safe to leave so. But a folder in `runners/` or `routers/` whose name starts with `@` holds overrides in place, which hive [refuses](#what-hive-refuses-of-020):

| Not carried out | Why |
| -- | -- |
| `settings/` | A settings block takes effect only through `extends` at the top of `factory.yaml`, or through that of a block which this leads to, and hive takes one [only from an import](#shared-settings). It only checks those in the factory's own folder, as below |
| `runners/` | A runner takes effect only where a `runner` names it, which hive refuses in `workerDefaults` and in a worker, and in a factory's `scorerDefaults`, scorers and [suites](benchmarks.md#what-hive-refuses). In a routine these three can name one, which runs nothing, since hive runs no scorer or suite of a routine |
| `routers/` | A router takes effect only through a model that starts with `router:`, which hive refuses in `workerDefaults`, in a worker and as a step's `x-model`, and in a factory's `scorerDefaults`, scorers and suites |
| `webhooks/` | A webhook takes effect only through a trigger of an automation. hive refuses each that is on with such a trigger, and one that is off starts nothing |
| `warp-factory-component-exports.yaml` | This export manifest names bundles, each only a list of parts by name. A bundle takes effect only through [the `bundles` of an import file](#bundles), and hive takes one only from the manifest in the import's folder. It only checks the one in the factory's own folder, as below |

**Each kind but `routers/` is checked against its schema all the same,** and so are an automation, [a scorer](#scorers) and [a suite with its tasks](#benchmark-suites), so that a factory that passes hive is valid by the spec's schemas in all of these files. The spec has no schema for a router, so in `routers/` hive looks only for overrides in place:

| File | Schema |
| -- | -- |
| The settings at the top of `automations/<name>/automation.md` | `automation.schema.json` |
| The settings at the top of `scorers/<slug>/scorer.md` | `scorer.schema.json` |
| `runners/<name>.yaml` or `.yml` | `runner.schema.json` |
| `webhooks/<name>.yaml` or `.yml` | `webhook.schema.json` |
| `settings/<name>.yaml` or `.yml` | `settings.schema.json` |
| `benchmarks/<suite-slug>/suite.yaml` | `benchmark-suite.schema.json` |
| `benchmarks/<suite-slug>/tasks/<task-slug>.yaml` or `.yml` | `benchmark-task.schema.json` |
| `warp-factory-component-exports.yaml` | `component-exports.schema.json` |

- **A file that fails its schema is a problem of the factory or routine,** which can't be used until it is put right: the file, and then what is wrong, as in `runners/big.yaml: must NOT have additional properties: cpu`.
- **Each file is checked by itself.** hive doesn't check that `runners/big.yaml` and `runners/big.yml` are two runners of one name. Only [a factory's suites](benchmarks.md#what-hive-refuses) are checked against their tasks, and against the factory.
- **A file of any other name there is let be,** such as `runners/README.md`, and so is a suite with no `suite.yaml`.
- **An import's own files of these kinds are let be,** at any depth of imports, as its suites are. There are two exceptions: a settings block that [a factory extends](#shared-settings), itself or through another block, and the export manifest of an import that selects by [bundles](#bundles). What goes for the [automations and skills](#what-hive-refuses-of-020) and the [scorers](#scorers) of an import is told with these. What goes for [the skills of a worker that is selected](#what-hive-asks-of-the-skills-of-an-imported-worker) is told with what hive asks of them.

The scorers, suites, automations and skills in the factory's own folder aren't among the five. A scorer, or a file of a suite, that fails its schema or can't be read is told all the same as a file that hive only checks is, wherever this doc speaks of those. hive refuses each skill of a routine, one of a factory with [something wrong in it](#what-hive-asks-of-a-skill), and each automation unless it passes its schema and has `enabled: false` or only hive's own trigger and a `stage` that it can name, as told above. Import files hive does read, and it refuses one that selects `runners` or `routers`, as [Imports](#imports) says.

### An `x-` key that hive doesn't know

The spec leaves keys that start with `x-` to each tool, so its schema lets any of them through. hive refuses one that it doesn't know in the five places where it reads [keys of its own](step-keys.md#every-key-that-hive-reads), and in one where it reads none: on a step with [steps inside it](#steps-inside-a-step). Otherwise a misspelt [`x-may`](step-keys.md#what-a-steps-agent-may-do), such as `x-mya: edit`, would leave its step at `change`, able to push, and nobody would be told. The problem names the key and those that hive reads there:

| Where | Problem |
| -- | -- |
| A step | `factory.yaml research: it has x-mya, which hive doesn't know. On a step, hive reads x-model, x-subagents and x-card, and outside a routine also x-web, x-may, x-tests, x-findings and x-mcp, each flat or under x-hive` |
| An edge of the start | `factory.yaml start: its edge to research has x-lable, which hive doesn't know. On an edge of the start, hive reads only x-label, flat or under x-hive, and not in a routine` |
| A gate | `factory.yaml plan: its gate approve-plan has x-lable, which hive doesn't know. On a gate, hive reads only x-label, flat or under x-hive, and not in a routine` |
| The top of `factory.yaml` | `factory.yaml: it has x-pull, which hive doesn't know. At the top, hive reads only x-pulls and x-uses, flat or under x-hive, and only in a routine` |
| A step with steps inside it | `factory.yaml ship: it has x-mya, which hive doesn't know. On a step with steps inside it, hive reads no key of its own` |
| An edge of the `start` inside a step | `factory.yaml ship start: its edge to build has x-lable, which hive doesn't know. On an edge of a start inside a step, hive reads only x-label, flat or under x-hive` |

- **It holds for a factory and a routine alike,** and for one that is imported. The problem is the same in both, and says which keys are for only one of them, since hive doesn't always know which of the two it has when it makes this check. What follows from that is checked after it: [a routine](routines.md#what-a-routine-does-and-keeps) has refusals of its own for the keys that only a card's factory has a use for, and [a factory that cards go through](#what-hive-refuses-of-020) for those that only a routine has.
- **A key that holds a mapping passes,** as in `x-warp: { team: ours }`, since that is the spec's form for another tool's settings. With any other value, also a list or `null`, it is refused. hive's own mapping, `x-hive`, it reads, and [checks what is in it](#what-is-wrong-with-an-x-hive). So a misspelt `x-hive` passes too: with `x-hvie: { may: read }`, hive takes the mapping for another tool's, reads nothing in it, and tells nobody that the step has no `may`.
- **An unknown key anywhere else passes,** such as in a `worker.md` or on an edge from one step to another, since hive reads none of its own there. The one exception is a skill's `SKILL.md`, where hive refuses [every key but five](#what-hive-asks-of-a-skill). One of hive's own keys is refused in more places, as the next part says.

### One of hive's own keys in the wrong place

hive refuses one of [its own keys](step-keys.md#every-key-that-hive-reads) in the places below, where it does nothing. Otherwise `x-may: read` at the top of a `worker.md` would look like a limit, and hold the worker to nothing. The problem names the key, where it is and where it belongs:

| Where | Which of hive's keys are refused | Such as |
| -- | -- | -- |
| An edge from one step to another | All | `factory.yaml build: its edge to review has x-label, which does nothing there. hive reads it only on an edge of a start or on a gate, and not in a routine` |
| The `start` itself | All | `factory.yaml start: it has x-label, which does nothing there. hive reads it only on an edge of a start or on a gate, and not in a routine` |
| The `blueprint` | All | `factory.yaml blueprint: it has x-model, which does nothing there. hive reads it only on a step` |
| `workerDefaults` | All | `factory.yaml workerDefaults: it has x-web, which does nothing there. hive reads it only on a step, and not in a routine` |
| A `worker.md` | All | `workers/reviewer: it has x-may, which does nothing there. hive reads it only on a step, and not in a routine` |
| A step | Those of the start, a gate and the top | `factory.yaml plan: it has x-pulls, which does nothing there. hive reads it only at the top of a routine` |
| A step with [steps inside it](#steps-inside-a-step) | Those of the start, a gate and the top. In a factory, also [the three retired ones](step-keys.md#the-keys-that-asked-for-services) of the point below, and the others of a step have [a problem of their own](#steps-inside-a-step) | `factory.yaml ship: it has x-pulls, which does nothing there. hive reads it only at the top of a routine` |
| The `start` inside a step | All | `factory.yaml ship start: it has x-may, which does nothing there. hive reads it only on a step, and not in a routine` |
| An edge of the `start` inside a step | All but [`x-label`](step-keys.md#starting-at-another-step-by-a-label) | `factory.yaml ship start: its edge to build has x-may, which does nothing there. hive reads it only on a step, and not in a routine` |
| An edge of the start, or a gate | All but `x-label` | `factory.yaml plan: its gate approve-plan has x-tests, which does nothing there. hive reads it only on a step, and not in a routine` |
| The top of `factory.yaml` | All but those of a routine | `factory.yaml: it has x-may, which does nothing there. hive reads it only on a step, and not in a routine` |

- **What the key holds doesn't matter,** so one with a mapping or `null` is refused too.
- **It holds for a factory and a routine alike,** for one that is imported, and for a `blueprint` or a `worker.md` that [extends an import](#what-a-factory-can-extend). Steps inside a step are the exception, as the next point says.
- **In a routine, a key that the table leaves to a problem of its own may go unnamed.** Those problems, for a step with steps inside it, are a factory's alone. A routine is refused for having steps inside a step, and of these keys it is told only of those that [do nothing in a routine's step](routines.md#what-a-routine-does-and-keeps), such as `x-tests`. Every other key that the table's three rows on steps inside a step refuse is named in a routine too.
- **The retired `x-push` and `x-test-runs` are refused in these places too,** and the problem says what took the key's place. Two places are left to checks of their own. `x-push` on a step is refused with [what to write instead](step-keys.md#what-a-steps-agent-may-do), and in a factory, on a step with steps inside it, with [what goes on a step inside](#steps-inside-a-step). `x-test-runs` at the top is refused in [a routine](routines.md#what-a-routine-does-and-keeps), and in [a factory that cards go through](#what-hive-refuses-of-020) only as a key that a routine has, which `hive show` doesn't tell.
- **The retired `x-services`, `x-keep-services` and `x-without-app` are refused in these places too,** as in `factory.yaml build: its edge to review has x-services, which does nothing there. It is gone, so take it out`. On a step of a factory that has none inside it, [hive passes over them](step-keys.md#the-keys-that-asked-for-services).
- **Inside the spec's other mappings hive doesn't look,** such as a `harness`, `integrations` or `scorerDefaults`, nor in an import file.

### What is wrong with an `x-hive`

Each of hive's keys can be written [under `x-hive`](step-keys.md#the-same-keys-under-x-hive), without its `x-`, which is the form that the spec recommends, and the flat keys still work. What hive refuses of a flat key in the place where it reads it, such as a wrong value, it refuses of the same key under `x-hive`, and the problem then names it as `x-hive.may`. The problems of the two parts above are of flat keys alone. In all of the places there, these are the ones of an `x-hive`:

| What | Problem |
| -- | -- |
| An `x-hive` that is no mapping | `factory.yaml plan: its x-hive must be a mapping` |
| A key in it that hive doesn't read in that place: one that it doesn't know, one that belongs elsewhere, or a retired one, where hive doesn't [pass over it](step-keys.md#the-keys-that-asked-for-services) | `factory.yaml plan: its x-hive has mya, which hive doesn't know there` |
| The same key both flat and in it, but for one that hive passes over | `factory.yaml plan: it has both x-may and x-hive.may, so keep only x-hive.may` |

- **On an edge or a gate, the problem names that,** as in `factory.yaml start: the x-hive of its edge to research must be a mapping`, `factory.yaml plan: the x-hive of its gate approve-plan has may, which hive doesn't know there` and `factory.yaml start: its edge to research has both x-label and x-hive.label, so keep only x-hive.label`.
- **Where hive reads no key, each key in an `x-hive` is refused,** such as in a `worker.md` or `workerDefaults`: `workers/reviewer: its x-hive has may, which hive doesn't know there`. An empty one, `x-hive: {}`, says nothing and passes.
- **On a step with [steps inside it](#steps-inside-a-step),** a key of a step gets the problem that its flat key gets there: `put its x-hive.model on a step inside it`.

## The repos that a factory and its workers name

In the spec, `repositories` in `factory.yaml` lists the repos that a factory works on, and `requiredRepos` at the top of a `worker.md` names those of them that the worker needs:

```yaml
# factory.yaml
repositories:
  - { owner: acme, name: api }
```

```yaml
# the top of workers/reviewer/worker.md
requiredRepos:
  - { owner: acme, name: api }
```

**hive starts cards through a factory only in the repos that its `repositories` has:**

- **With `repositories: []`, a factory is for any repo,** as each that hive ships is.
- **In any other repo, no card starts through it,** however it is started: with `hive run`, with or without a factory's folder, as a sub-issue, by a merge, from Todo or by a routine. hive makes no worktree and no branch, and says why, with the factory's own folder: `<folder> is for acme/api, not for acme/app`, or `is for acme/api and acme/web, not for acme/app` with two entries. For one that [a repo holds itself](spaces.md#a-factory-that-a-repo-holds-itself), it says `the repo web's factory small` in place of a folder. `hive run` exits with 1. The watch says it once for the issues in Todo, and `hive watching` gives it too. [`hive factories`](spaces.md#spaces) says it of each repo of a space that its factory isn't for, before any card starts, and so does [the tile Space](your-cards-in-herdr.md#your-cards-in-herdr) in Herdr.
- **The repo of a card is the one on GitHub that `gh` works with there,** which `issues: github` means too. hive reads it from the checkout's git remotes, without asking GitHub: the remote that `gh repo set-default` marked, or else `upstream`, `github` or `origin`, in that order, or else any other that is on GitHub. So in a fork with a remote `upstream`, it is the repo that this leads to.
- **Only an address on `github.com` counts,** over https or ssh. A name for it from your `~/.ssh/config`, as in `git@work:acme/api.git`, doesn't. In a checkout with no such remote, the reason ends in `not for the repo in <its main folder>, which has no remote on GitHub`.
- **Capitals make no difference to which repo it is,** since GitHub takes `Acme/API` and `acme/api` as the same repo.
- **A card under way goes on** with the factory that it started with, also when that has come to be for other repos since. The change can still hold it up when the factory [isn't expanded](#the-expanded-factory), since it imports and extends nothing and has no skill, and one of its workers has a `requiredRepos` that names a repo that was taken out of `repositories`. That is a problem of the factory, as below. A hive that is running the card goes on with what it read. After that, the card goes on only once the factory is put right, and until then `hive resume` exits with 1 and says the problem. The card's sub-issues and the issues that its merge frees are new starts through [the same folder](spaces.md#spaces), so they go by the `repositories` there. For a factory that isn't expanded, that is its own folder, so none of them starts once the factory isn't for the repo any more. For any other, it is the one that hive expanded it into for the card, where a later change of `repositories` doesn't come, so they still start.

**Each entry of `requiredRepos` has to be one of the factory's `repositories`,** as the spec asks. It is when both its `owner` and its `name` are those of one entry there, capitals too. Each one that isn't is a problem of the factory: `workers/<name>: its requiredRepos has acme/web, which the factory's repositories doesn't have`. To mend that, add the repo to `repositories`, or take it out of the worker.

- **It holds for every worker in `workers/`,** also one that no step names, and for a routine as for a factory.
- **A worker from an import is held to the `repositories` of the factory that takes it,** since [the import's own don't come with it](#what-a-factory-can-extend). So a factory that takes a worker which requires `acme/web` needs `acme/web` in its own `repositories`. The same goes for a worker of its own that extends such a one, unless it has a `requiredRepos` of its own, which takes the place of the shared one's.
- **The factory that is imported is held to the rule by itself too.** When a worker there requires a repo that its own `repositories` doesn't have, nothing can be taken from it, and the problem comes after the import file's name, as [any other of that factory](#the-expanded-factory) does.
- **`requiredRepos` does nothing more in hive.** hive checks out none of the repos that it names, and doesn't read the `codeForge` of an entry.

**A routine has `repositories: []`,** since [a routine](routines.md) works in whichever repo you start it in. One with an entry would promise that it is only for some repos, which hive wouldn't hold to. So hive refuses it, with one problem however many entries there are:

```
factory.yaml: it has repositories, and a routine works in the repo that it is started in
```

So a routine can't mend a problem with a `requiredRepos` entry by adding the repo to `repositories`. Take the entry out of the worker instead. When the worker is from an import, give the routine a worker of its own with the same name that extends it and has `requiredRepos: []`, which takes the place of the shared one's.

A routine with an entry on another forge than GitHub is first told [that hive can't work with that forge](#what-hive-refuses-of-020), and of this problem only once that is put right. An import's `repositories` [doesn't come with its blueprint](#what-a-factory-can-extend), so an entry on GitHub there is no problem for a routine that extends it. But an import with an entry on another forge can't be used, by a routine or a factory, and the problem comes after the name of the import file, as in `imports/base.yaml: factory.yaml: its repository acme/api is on gitlab, and hive can only work with github`. `hive show` and `hive expand` don't tell a routine that it has `repositories`, since they read a routine's folder as a factory's.

## What another runtime does with hive's keys

The limits of a hive factory are hive's own. The ones that a factory sets are in keys that start with `x-`, flat or under `x-hive`, which the spec leaves to each tool, so another runtime of the spec takes the same `factory.yaml` and passes over them. The graph, the workers and the prompts still hold there. Each of these limits is then at most asked for in the prompts, where they speak of it at all, and nothing enforces it.

With [the default factory](the-default-factory.md#the-default-factory), the loss of three could do harm:

- **A reviewer that can edit and push.** Without `x-may`, only the prompts ask the reviewer to change nothing, and research to push nothing.
- **The web open at every step.** Without `x-web`, and with no `networkPolicy`, which hive refuses, every step can reach the network. No prompt asks a step to stay off the web. The session that read pages then goes on to write and push.
- **An agent that picks the first step.** Without `x-label`, an agent judges the `when` of each edge of the start. A card that it wrongly sends to fast gets no review.

[The table of every key](step-keys.md#every-key-that-hive-reads) has the rest, with the spec's nearest key to each.

No key makes another runtime refuse such a factory. The spec has one device for that, since a runtime that can't enforce a factory's hooks has to reject the run, but [hive refuses hooks itself](#what-hive-refuses-of-020). So before you run a hive factory elsewhere, set these limits in that runtime's own way. Set those that no key holds too: hive's sandbox and its guard limit every agent, such as to pushing only the card's branch and never by force, as [What an agent can do](what-an-agent-can-do.md#what-an-agent-can-do) says.

## Files that can't be read

When hive reads a factory, or a routine, a file of it that is there and can't be read is a problem of it, and isn't taken for one that is missing. That is so for a file that is closed or in a closed folder, a folder in the place of a file, a file in the place of a folder such as `workers`, `automations`, `skills` or `runners`, and a link that leads nowhere. After each comes why:

| What can't be read | Problem |
| -- | -- |
| `factory.yaml` | `factory.yaml: it can't be read: ` |
| The folder `workers` | `workers: it can't be read: ` |
| A `worker.md` | `workers/<name>/worker.md: it can't be read: ` |
| The prompt file of a step | `factory.yaml <step>: its prompt <file> can't be read: ` |
| The folder `automations`, but not an import's | `automations: it can't be read: ` |
| An `automation.md`, but not an import's | `automations/<name>/automation.md: it can't be read: ` |
| A folder `workers/@<alias>`, or a link in it that leads nowhere | `workers/@<alias>: it can't be read: ` or `workers/@<alias>/<name>: it can't be read: `. When `workers/@<alias>/worker.md` can't be read either, as in a closed folder, there is only the problem of that |
| A folder `@<alias>` in `automations`, `runners`, `scorers` or `routers`, but not an import's | `runners/@<alias>: it can't be read: ` |
| The folder `scorers`, `runners`, `routers`, `webhooks`, `settings` or `benchmarks`, or the `tasks` of a suite, but not an import's | `runners: it can't be read: ` or `benchmarks/<suite-slug>/tasks: it can't be read: ` |
| Any other [file that hive only checks](#files-that-hive-only-checks), but not an import's | `runners/<name>.yaml: it can't be read: `, with the file's own path. A suite whose folder is closed has this problem for its `suite.yaml`, and the one above for its `tasks` |
| The folder `skills`, or a worker's, but of an import only as said below | `skills: it can't be read: ` or `workers/<name>/skills: it can't be read: `. A worker of the factory's own whose `worker.md` can't be read either has only the problem of that |
| A folder at any depth in one of these, or a link there that leads nowhere, whatever its name | `skills/<path>: it can't be read: `, or the same after `workers/<name>/`. A `SKILL.md` that is such a link makes its folder [a skill](#what-hive-refuses-of-020) all the same. That link, and any other in a skill's folder, has no such problem, and [what hive asks of a skill](#what-hive-asks-of-a-skill) says what is told of it |
| The `SKILL.md` of a skill, but not one behind a link, and of an import only as said below | `skills/<skill>/SKILL.md: it can't be read: `, or the same after `workers/<name>/`, and in a routine beside [the refusal of the skill](#what-hive-refuses-of-020) |
| Any other file in the folder of a skill, at any depth, but not one behind a link, and of an import only as said below | `skills/<skill>/<path>: it can't be read: `, or the same after `workers/<name>/` |
| The folder `skills` of an import, or a folder at any depth in it, when the import file selects a skill that hive doesn't find there | `<file>: skills: it can't be read: ` or `<file>: skills/<path>: it can't be read: `, with the import file as `<file>`, beside [the problem that there is no such skill](#the-expanded-factory) |
| The `SKILL.md`, or any other file or folder at any depth, in the folder of a skill that an import file selects | `<file>: skills/<skill>/<path>: it can't be read: ` |
| In what hive [expanded](#the-expanded-factory) an import into, the folder `skills`, or the folder of a skill or anything in it, when the import file selects that skill and an import file of the import selects it too. The first two are told also when one there may select it, since hive can't tell any more what its `bundles` bring, unless the import's own `skills/` has a skill of that name that is inside no other | `<file>: /Users/you/.hive/expanded/<hash>: skills/<path>: it can't be read: `, or the same with `skills`, with no problem beside it that there is no such skill |

**Of the skills in an import, hive reads only the factory-wide ones that are selected, as the rows above say, and those of the workers that are selected.** What can't be read among those of a worker is told in the same words after the import file, as in `imports/base.yaml: workers/reviewer/skills/tidy/notes.md: it can't be read: `. A link there [is refused as one](#what-hive-asks-of-the-skills-of-an-imported-worker), wherever it leads.

An `automation.md` whose settings aren't YAML is a problem too: `automations/<name>/automation.md: `, and then why. So is any other [file that hive only checks](#files-that-hive-only-checks) and that isn't YAML, as in `runners/<name>.yaml: `, and then why, and a `SKILL.md` whose frontmatter isn't YAML, as in `skills/<skill>/SKILL.md: `, and then why.

**Which factories and routines there are is settled before that.** Of those in `factories/` and `routines/` of hive's own checkout, and of the routines at [the commit that `routines/source.yaml` names](routines.md#where-the-routines-are), hive knows only the ones whose `factory.yaml` it can find. So one in a closed folder, or whose `factory.yaml` is a link that leads nowhere, is left out with no problem told. In [a factory's own `routines/`](routines.md#the-routines-of-a-factory), such a one is a routine that can't be used, and `hive do` says why. A space's own are the folders in its `factories/`, so a link there that leads nowhere is none.

**Each of the first three in the table [holds other problems back](#what-hive-refuses-of-020),** those of the factory's own steps, prompts and parameters. In a factory that imports and extends nothing, a step's prompt file is read as the steps are checked, so its problem is listed with theirs. In one that imports or extends something, the factory's own prompt files are read before that. So there the problem of one is listed with those of the first three, and holds the others back too. That is so for one with skills as well, but only when nothing is wrong with these, its automations, its scorers, its suites and the files that hive only checks, and it has no [override in place](#what-hive-refuses-of-020). Those of a `workers/@<alias>` hold the same back. Those of automations, of skills, of `routers` and of the files that hive only checks, with their folders, hold back what [an automation that fails its schema, or a skill,](#what-hive-refuses-of-020) does.

## Parameters of a prompt

A prompt can declare parameters: places in its text that something else can fill, each with a default. **The way to declare them is Warp's, and not the spec's.** The Open Factory Spec has `params` to fill a parameter, and doesn't say how a prompt declares one. The tags here are those of Warp's public [warpdotdev/factory-components](https://github.com/warpdotdev/factory-components), as its `docs/maintaining.md` gives them:

```
<slot name="additional_instructions" description="More instructions for this step."/>

<slot name="commit_message" description="How a commit message is written.">
<default>
Write a Conventional Commits message.
</default>
</slot>

<choice name="issue_link" default="link_only" description="Whether the pull request closes the issue.">
<when value="link_only" description="Give the link alone.">
Put no word such as `Closes` before it.
</when>
<when value="closes" description="Close the issue on merge.">
Put `Closes` before it.
</when>
</choice>
```

They work in the prompt of a step, in a file or in `factory.yaml`, and in the text of a `worker.md`, of a factory and of a routine alike. In a gate's `prompt`, or a step's `inputs` or `outputs`, they are plain text.

**The agent reads the default of each parameter that nothing fills, and never a tag:**

- **A slot** gives what is in its `<default>`, or nothing when it has none.
- **A choice** gives what is in the `<when>` that its `default` names, and nothing of the others.
- **All other text stays as it is,** but for blank space at the start and the end of the prompt, which hive takes off as ever. A parameter that gives nothing takes its lines out, and leaves one blank line where there was one on each side of it.

A factory that extends a shared blueprint can fill the parameters of its steps' prompts, [with `params`](#what-a-factory-can-extend), and a worker that extends a shared one can fill those of that worker's text, with `params` and with its own text.

**How the tags are written:**

- **Each tag is on a line of its own,** whole, and can be indented, as under a list item. After other text, a list marker or a backtick, it is plain text.
- **A placeholder is plain text too,** such as a line that starts with `<default branch>` or `<when it fails>`: one of the four names in lowercase, then only other words up to its `>`. With a `=` after one of the words, a `/>` at its end, or no `>` on the line, hive takes it for a tag, and says so when it can't read it.
- **A slot needs a `name`,** a choice a `name` and a `default`, and each `<when>` a `value`, in quotes. A `description` can be left out. hive passes over any other attribute.
- **A `<default>` or a `<when>` can be empty,** also as `<default/>` or `<when value="none"/>`. Nothing can be nested in one.
- **A tag in a code block is a tag there too.** Nothing public says how Warp reads one, so this is hive's own choice. To show a tag as text, put something before it on its line.

A wrong declaration is a problem of the factory, so no card starts with it. One in the factory's own prompts is listed with the problems of its steps, and only once no problem [holds these back](#what-hive-refuses-of-020). One in a prompt of an import can be listed with the problems that hold those back. Before each comes where it is: the prompt's file, such as `stages/pr.md`, `workers/<name>/worker.md`, or `factory.yaml <step>` for a prompt written there. A file that two steps share has each problem once.

| When | Problem |
| -- | -- |
| A choice's `default` names none of its values | `stages/pr.md: its choice issue_link has the default open, which is none of its values` |
| Two parameters of one prompt have the same name, also a slot and a choice | `stages/pr.md: it declares issue_link twice` |
| Two `<when>` of a choice have the same value | `stages/pr.md: its choice issue_link has the value closes twice` |
| A slot or a choice has no `name`, a choice no `default`, or a `<when>` no `value`, also when it is empty | `stages/pr.md: its tag <slot description="More."/> has no name`, or `has no default` or `has no value` |
| A tag is never closed | `stages/pr.md: its tag <slot name="commit_message"> is never closed` |
| A closing tag has no opening one | `stages/pr.md: its tag </slot> has no opening one` |
| A tag is inside a `<default>` or a `<when>` | `stages/pr.md: its tag <slot name="more"/> is inside <default>, which can only have text in it` |
| Another tag than `<default>` is right inside a slot, or than `<when>` inside a choice | `stages/pr.md: its tag <slot name="more"/> is inside <slot name="commit_message">, which can only have <default> in it` |
| A `<default>` is in no slot, or a `<when>` in no choice | `stages/pr.md: its tag <default> is in no <slot>` |
| A slot has two `<default>` | `stages/pr.md: its slot commit_message has more than one <default>` |
| There is text in a slot outside its `<default>`, or in a choice outside its `<when>`, which no agent would read | `stages/pr.md: its slot commit_message has text outside its <default>: `, and then the first line of it |
| A line that starts with a tag has other text or another tag on it, or the tag isn't whole, such as one over two lines, a value with no quotes or a word with no value, as in `<slot required name="more"/>` | `stages/pr.md: a tag must be whole and alone on its line, which this isn't: `, and then the line |

### The parameters of the default factory

The prompts that hive's `factories/default` takes from `factories/default` of `johngaynor/hive-factories` declare these, for a factory that extends the one there. hive's own folder fills none, so its cards get each default. A step's are filled [with `params`](#what-a-factory-can-extend), and a worker's by [a worker that extends it](#filling-a-shared-workers-parameters). [The docs factory has its own](the-docs-factory.md#its-parameters).

| Parameter | In | By default | What it changes |
| -- | -- | -- | -- |
| `additional_instructions` | Every step: `research`, `fast`, `plan`, `build`, `review` and `pr` | Nothing | Adds instructions at the end of the step's prompt, and in `plan` just before its example |
| `additional_instructions` | Both workers, `foreman` and `reviewer` | Nothing | Adds instructions at the end of the worker's text, which it reads at each of its steps |
| `commit_message` | `build` and `fast`, each by itself | Where the repo has no rules, a Conventional Commits message of the card's type | What that step says of a commit message, after the repo's own rules |
| `pr_title` | `pr` | Where the repo has no rules, a title like the build step's commits | What the step says of the pull request's title, after the repo's own rules |
| `issue_link`, a choice | `pr` | `link_only`: no word such as `Closes` goes before the card's link | What goes before the card's link in the pull request's description. With `closes`, that is `Closes` |
| `more_done_when_rules` | `plan` | Nothing | Adds rules to those for the Done when list. Write each as a list item, which starts with `- ` |
| `review_leave_out` | `review` | `Leave out style and preferences.` | The sentence on what to leave out when findings are written, and no other. The prompt still tells each subagent that review starts to leave out style |

**A text takes the place of the whole default sentence,** its "Where the repo has none" too. So a `commit_message` or a `pr_title` that is to hold only where the repo has no rules has to say so itself, as in `Where the repo has none, start the message with the ticket's number.`

## Imports

A factory, or a routine, can name shared parts in a git repo, in an import file: `imports/<alias>.yaml` or `imports/<alias>.yml` in its folder. The name of the file without its ending is the import's alias.

```yaml
# imports/base.yaml
source: johngaynor/hive-factories@85d9df362c7c1aca93b8053f3537c044b4c4349b
path: factories/default
bundles: [default]
automations: { include: [update-readme] }
scorers: { include: [Plan quality, Build meets the card, Card done right] }
```

- **`source`**, which it must have, is the repo and the commit: the text `[<host>:]<owner>/<repo>@<sha>`, or the mapping `{ owner, repo, ref }`.
- **`path`** is a folder in the repo, from its root, when the shared parts aren't at the root.
- **`bundles`** names groups of parts that the source has put together, as [Bundles](#bundles) says.
- **`blueprints`, `workers`, [`settings`](#shared-settings) and, for a factory that cards go through, `automations`, [`scorers`](#scorers) and [`skills`](#how-a-factorys-skills-reach-its-workers)** say which to take by name, in place of `bundles` or beside it, each as `{ include: [...], exclude: [...] }`, such as `workers: { include: [foreman, reviewer] }`. `exclude` takes names out of those in `include`. An automation then counts as [one of the factory's own](#what-hive-refuses-of-020), so `hive do` [starts it](routines.md#an-automation-of-a-factory). So does a scorer, which is selected by the `name` in its settings, and so does a skill.

An import file has no key for routines. Those in `routines/` of the import's folder come [with the blueprint, when the factory extends that](#what-a-factory-can-extend).

With this in `imports/base.yaml`, every worker of the factory has the skill `tidy` of the source, such as one in `skills/code/tidy/` there:

```yaml
skills: { include: [tidy] }
```

- **A skill is selected by its name,** which is that of its folder, in the same capitals and at any depth in the `skills/` of the import's folder. A skill inside the folder of another counts only when no other there has its name and the import [selects none of that name itself](#extending-a-factory-that-extends). It is refused then, as [any that is inside another](#what-hive-asks-of-a-skill).
- **Only a factory-wide skill can be selected by its name.** Those of one worker, in the `workers/<name>/skills/` of the import's folder, [come with that worker](#how-a-factorys-skills-reach-its-workers) when the import selects it. A name that only such a one has is told as that of [a skill that isn't there](#the-expanded-factory).
- **A path and a glob are refused.** The spec also lets an entry be a path, such as `code/tidy`, or a glob, such as `code-*`, and hive can't read these yet.
- **hive doesn't choose between two skills of one name.** When the factory's own `skills/` has the name too, or two imports select it, that is a problem, and `exclude` takes the skill out of an import: `skills: { include: [tidy], exclude: [tidy] }` beside a bundle that brings it. A worker's own skill still stands in the place of a selected one, as in that of any factory-wide one.

**The source has to name a commit, by its 40-character SHA.** What a factory imports tells agents what to do, and a branch or a tag can be moved to another commit without a change to the factory. hive refuses these too, each as a problem of the factory, listed with all its others. `<file>` is the import file, such as `imports/base.yaml`:

| When | Problem |
| -- | -- |
| The file isn't YAML, or fails `import.schema.json` | `<file>`, and then what is wrong, as for `factory.yaml` |
| The file, or `imports` itself, can't be read, such as a link that leads nowhere | `<file>: it can't be read: ` or `imports: it can't be read: `, and then why |
| The alias is `warp` or `team`, which the spec keeps for itself | `<file>: an import can't be named warp or team` |
| The alias has a space in it | `<file>: the name of an import can't have a space in it` |
| Both `imports/base.yaml` and `imports/base.yml` are there | `imports/base.yml: imports/base.yaml is the same import` |
| The source names no ref | `<file>: its source names no commit, and hive fetches only a commit by its 40-character SHA, as in owner/repo@<sha>` |
| The ref is anything but a SHA in full, in lowercase | `<file>: its source names "v1.2.0", and hive fetches only a commit by its 40-character SHA, as in owner/repo@<sha>`. A 64-character SHA fails `import.schema.json`, so it gets the schema's words instead, as in the first row |
| The source names another host than `github.com` | `<file>: its source is on gitlab.com, and hive can only fetch from github.com` |
| The owner or the repo has something in it that GitHub allows in none, such as an owner with a `/` | `<file>: its source names "acme/group/parts", which can't be a repo of github.com` |
| The source has a `codeForge` that isn't null | `<file>: its source names a codeForge, which hive can't read yet` |
| It has `runners` or `routers`, or in a routine `automations`, `scorers` or `skills` | `<file>: it selects runners, which hive can't read yet`, one for each, but for skills `<file>: it selects skills, and hive gives no agent a skill yet in a routine` |
| The `include` or `exclude` of its `skills` has an entry with a `*`, a `?` or a `[` in it, which is a glob, or else with a `/`, which is a path. This isn't told in a routine, where the row above goes for `skills`, nor for a file that fails its schema | `<file>: its skills names code-*, a glob, which hive can't read yet` or `<file>: its skills names code/tidy, a path, which hive can't read yet`, one for each such entry, also when it is there twice |

### Bundles

**A shared source can name groups of its parts, and an import file can select a group by its name.** So a factory imports "the default factory" by one name, and the source says what that holds. The source names them in its export manifest, `warp-factory-component-exports.yaml`, in the folder that the import's `path` names, or at the repo's root without one:

```yaml
# factories/default/warp-factory-component-exports.yaml in acme/parts
schemaVersion: "0.2.0"
bundles:
  default:
    blueprints: [default]
    workers: [foreman, reviewer]
```

This import file then selects the blueprint `default` and the workers `foreman` and `reviewer`:

```yaml
# imports/base.yaml
source: acme/parts@5f0c3e1d2b4a69788796a5b4c3d2e1f00f1e2d3c
path: factories/default
bundles: [default]
```

- **hive takes the `blueprints`, `workers`, `settings` and `skills` of each bundle that `bundles` names,** from the manifest at the commit that the import names. All that goes for a part that an `include` names goes for these too. So a routine can't take a bundle with skills.
- **Bundles and selectors add up.** For each kind, the import selects every name in one of its bundles and every name in the kind's own `include`, without those in the kind's own `exclude`. The spec doesn't say how they combine, so this is hive's own reading.
- **An `exclude` needs an `include` beside it,** by the spec's schema. So to take the bundle's `reviewer` out, name a worker that you do want: `workers: { include: [foreman], exclude: [reviewer] }`.
- **What isn't used is let be.** hive doesn't read the manifest of an import without `bundles`, whatever it holds. A bundle that isn't named can list kinds that hive can't read, though the manifest as a whole has to pass its schema.
- **A bundle that is named can have an empty list** of such a kind, as in `runners: []`, which names nothing.
- **Automations and scorers come by name only.** A named bundle that lists one is refused, so an import file selects each in its own `automations` or `scorers`.

These are problems of the factory too. `<repo>` is the repo and its commit, as in `acme/parts at <sha>`, and `<path>` the import's `path`, or `the root` when it has none:

| When | Problem |
| -- | -- |
| The import's folder has no manifest | `<file>: <repo> has no warp-factory-component-exports.yaml, and it selects the bundle default`, or `the bundles default and strict` |
| The manifest has no such bundle | `<file>: the manifest of <repo> has no bundle default`, one for each |
| The manifest isn't YAML, or fails `component-exports.schema.json` | `<file>: the manifest of <repo>: `, and then what is wrong, as in `warp-factory-component-exports.yaml bundles.default: must be object` |
| It can't be read | `<file>: the manifest of <repo>: warp-factory-component-exports.yaml: it can't be read: `, and then why |
| It is a link | `<file>: warp-factory-component-exports.yaml in <path> is a link, and hive takes only files` |
| A named bundle lists `runners`, `automations`, `scorers` or `routers`, or in a routine `skills` | `<file>: its bundle default has runners, which hive can't read yet`, one for each kind, but for skills `<file>: its bundle default has skills, and hive gives no agent a skill yet in a routine` |
| A named bundle names a skill by a path or by a glob, but not in a routine, where the row above goes for `skills` | `<file>: its bundle default names the skill code/tidy, a path, which hive can't read yet`, or the same with `a glob`, one for each |
| A named bundle has a blueprint, a worker, a settings block or a skill that isn't there | As when an `include` names it, in the tables of [shared settings](#shared-settings) and [the expanded factory](#the-expanded-factory) |

### Fetching them

`hive imports <folder>` fetches what the factory or routine in that folder imports, and what those factories import in turn, at any depth. It prints a line for each import, with the import file that names it and where it is:

```
imports/base.yaml: acme/parts at 5f0c3e1d2b4a69788796a5b4c3d2e1f00f1e2d3c, its folder factories/strict, in /Users/you/.hive/sources/exact/github.com/acme/parts/5f0c3e1d2b4a69788796a5b4c3d2e1f00f1e2d3c
imports/base.yaml: acme/parts at 5f0c3e1d2b4a69788796a5b4c3d2e1f00f1e2d3c: imports/more.yaml: johngaynor/hive-factories at 131a6e04ef01c287967a0470a55a9cf48b05b907, its folder factories/default, in /Users/you/.hive/sources/exact/github.com/johngaynor/hive-factories/131a6e04ef01c287967a0470a55a9cf48b05b907
imports/models.yaml: acme/parts at 5f0c3e1d2b4a69788796a5b4c3d2e1f00f1e2d3c, its folder shared, with the settings strict and docs, in /Users/you/.hive/sources/exact/github.com/acme/parts/5f0c3e1d2b4a69788796a5b4c3d2e1f00f1e2d3c
```

Here `factories/strict` of `acme/parts` has an `imports/more.yaml` of its own. The line of an import in it comes right after that of the import that leads to it, and starts with the chain to it: each import file on the way, with its repo and commit. The imports of one factory are in the order of their aliases.

- **Each commit has a folder of its own,** `~/.hive/sources/exact/github.com/<owner>/<repo>/<sha>/`, with the files of that commit and no `.git`. git fetches it from `https://github.com/<owner>/<repo>.git`, without its submodules, into a folder beside that one, which gets its name only once all the files are there. Each file has the bytes that the commit has, whatever your git settings and the repo's `.gitattributes` say of filters, line ends, `$Id$` and encodings. So a file in Git LFS comes as its pointer. An older hive kept its commits in `~/.hive/sources/github.com/`, where those settings could change the files. hive no longer uses that folder, so you can delete it.
- **What is fetched once isn't fetched again.** hive uses the folder that is there, with no git and no network.
- **No agent can write there,** or read it, since it is in `~/.hive`, as [What an agent can do](what-an-agent-can-do.md#what-an-agent-can-do) says. So no card's agent can change what was fetched.
- **An import with a `path`** has it in its line, as above, and one without has only the commit's folder. When the commit has no such folder, that is a problem: `<file>: <owner>/<repo> at <sha> has no folder <path>`. A link in the repo doesn't count as a folder, since it can lead out of the commit.
- **An import that selects [shared settings](#shared-settings)** has their names in its line, as `imports/models.yaml` above, without those that `exclude` takes out. The line of one that selects none says nothing of settings. A line break in a name or in the `path` shows as `␊`, and a tab as `␉`, so that each import has one line.
- **An import that selects by [bundles](#bundles)** has their names in its line, with the blueprints, workers and skills that they brought, without those that `exclude` takes out: `, with the bundle default, which brings the blueprint default, the workers foreman and reviewer and the skill tidy`. The settings that they brought come after that, with the import's others, as above.
- **When git can't fetch a commit,** the problem ends with the last line that git printed: `<file>: git couldn't fetch <sha> of <owner>/<repo>: `.
- **When GitHub gives no answer or can't be reached,** hive tries up to 3 times in all: 15 seconds each for the first two and 60 for the last, with a pause of 2 seconds between them. The problem then ends with `it gave no answer in 60 seconds, the last of 3 tries`, or with what git printed and `, the last of 3 tries`. A refusal isn't tried again.
- **Such a stall adds up.** Each import that isn't fetched yet can take about a minute and a half, one after the other, each time that hive expands the factory. So two of them can hold a pass of the watch for about three minutes. The imports of an import count too, and hive knows of them only once that one is fetched. So with GitHub down, a chain stops at its first commit that isn't fetched yet, after about a minute and a half. When each is answered only on its last try, a chain of three holds a pass for about four and a half minutes. What was fetched is kept, so the next pass asks only for the rest. `hive factories` and Herdr's tiles Pipeline and Space expand every space's own factories and [hive's two](#changing-hives-own-factories), again for each space, and the one that a space uses twice. For cards under way, a pass tries each factory that it can't expand only once, however many cards go through it.
- **To show a card under way, or the tests that it runs, Herdr never fetches what the card's factory imports,** since it reads them again and again. While such an import isn't fetched, the card is stuck there, and its text is the first problem of its factory, such as `<folder> can't be used: <file>: <sha> of <owner>/<repo> isn't fetched yet`. That stays so until something else has fetched it, such as a pass of the watch or `hive resume`. What the two tiles expand, as said above, does fetch.
- **Nor does Herdr's view Routines fetch [hive's own routines](routines.md#where-the-routines-are), or what a routine or the repo's factory imports.** A factory whose import isn't fetched yet still has the rows of [its own routines](routines.md#the-routines-of-a-factory). While the commit of hive's own isn't fetched, a line there says so. Another does while the import whose blueprint the factory extends isn't, and says that [any routines that come from it](routines.md#the-routines-that-a-factory-gets-from-the-one-that-it-extends) take the place of hive's own of the same name. The row of a routine whose import isn't fetched yet says so, until `hive do`, which Start on that row runs, `hive expand` or `hive imports` has fetched it.
- **When hive can't make, read or write its folders there,** such as with a file in the place of one, the problem is `<file>: hive can't keep <owner>/<repo> in ~/.hive/sources: `, and then why.
- **With a problem, it says `<folder>'s imports can't be used:`,** lists each one, and exits with 1. A problem of an inner import file comes after the chain that leads to it, in the words that `hive expand` has for it. The command fetches none of the imports of a factory while any of that factory's own import files has a problem, but goes on with the other factories.
- **With no import files,** it says `<folder> imports nothing.`
- **It follows each chain to its end,** which is a factory with no import files, or an import that selects only settings. It follows no import files in the folder of such an import, since [hive reads no factory there](#shared-settings). It goes no further, with a problem, at an imported factory where an import file, or `imports` itself, is a link, and at one with an import that [comes back to a factory that the chain has already been through](#what-a-factory-can-extend). In `<folder>` itself, it follows such a link, since the files there are your own.
- **It doesn't read `factory.yaml`,** so it also works on a factory that `hive show` refuses. Beside import files it reads only the manifest of an import that selects by bundles, and what is wrong with that is a problem here too.
- **It isn't needed before a card starts,** since hive fetches what isn't there yet whenever it expands a factory, as the next part says.
- **git asks for no name or password,** neither in the terminal nor through an askpass program. For a repo that needs a sign-in, it takes one that your credential helper has saved, and with none the fetch fails.

### What a factory can extend

A factory with steps of its own can put a shared blueprint inside one of them, as [A step that extends](#a-step-that-extends) says.

A factory can also take its whole blueprint from an import, and workers. So can [a routine](routines.md#a-routine-that-extends-an-import), by the same rules and with the same problems. Its `factory.yaml` then has no steps of its own:

```yaml
schemaVersion: "0.2.0"
name: Strict
repositories: []
workerDefaults: { model: opus }
blueprint:
  extends: base/default
```

- **`base/default`** is the import's alias, and the name of a blueprint that its import file selects.
- **A blueprint goes by the name of its folder in the shared repo.** With `path: factories/default`, the import gives the blueprint `default`, the one in `factories/default/factory.yaml`, and no other. So an import that selects a blueprint needs a `path`. One that selects only workers can go without, and takes them from the `workers/` at the repo's root.
- **The routines of the factory there come with the blueprint,** those in `factories/default/routines/` here, for the repos whose cards go through the factory that extends it. They are no part of the expanded factory, so a problem with one keeps no card from starting. [The routines that a factory gets from the one that it extends](routines.md#the-routines-that-a-factory-gets-from-the-one-that-it-extends) says which one is used when two have the same name.
- **Each worker that an import selects is a worker of the factory,** with nothing more to write. It brings [its own skills](#how-a-factorys-skills-reach-its-workers). A factory with a blueprint of its own can import workers too.
- **A worker of the factory's own can extend a shared one,** with `extends: base/reviewer` at the top of its `worker.md`. Each setting that it has takes the place of the shared one's, and a `model` or a `harness` of its own takes the place of both. So a `harness` with only a `reasoningLevel` loses the shared worker's model, and has to name the model too to keep it. Its prompt is the shared one's, which its `params` and its own text can fill, as [said below](#filling-a-shared-workers-parameters). Its [skills](#how-a-factorys-skills-reach-its-workers) are the shared one's and its own. It takes the shared worker's place only when it has the same name. Under any other name, it is one more worker. Its role comes from the shared one too, so one that extends the shared foreman under another name is [a second foreman](#the-foreman), unless it sets another `workerRole` or the shared one is no longer a foreman in the factory.

**A factory can give steps of the shared blueprint to other workers,** with `staffing`, and take the rest as it is:

```yaml
blueprint:
  extends: base/default
  staffing:
    review: strict-reviewer
```

- **A worker is named in one of two ways,** but for the `worker` of a step or of the blueprint, which [takes only a plain name](#where-hive-differs-from-the-spec): by its plain name, such as `strict-reviewer`, for one of the factory's own or one that an import selects, or as `<alias>/<name>`, such as `base/foreman`, for the worker `foreman` that `imports/base.yaml` selects. The expanded factory has the plain name in the step, and no `staffing`.
- **All else in the step stays as the import has it,** its `x-` keys too, but for the gates that `gateOverrides`, below, changes. A step with no `x-may` goes by the worker that it then has: `change` for the blueprint's worker, and `read` for any other. A step whose `x-may` is `edit` or `change` can't go to any worker but the blueprint's.
- **A new reviewer needs `workerRole: review`** at the top of its `worker.md`, since that is how hive tells a reviewer. One that extends a shared reviewer has it from there, unless it sets another `workerRole`.

**`staffing.foreman` names the blueprint's own worker,** which is the main agent, and is no step. Take a shared blueprint `small`, of which only the build step changes files, so that each other step has `x-may: read` or no `x-may`. With this, the factory's own `lead` is the main agent and does the build step:

```yaml
blueprint:
  extends: base/small
  staffing:
    foreman: lead
    build: lead
```

- **The new worker has to be [the foreman](#the-foreman), and the only one.** So `workers/lead/worker.md` has `workerRole: foreman`. The shared `foreman` still does the other steps, so it has to stay, with another role. The factory gives it one in a `workers/foreman/worker.md` of its own, which has only this:

  ```markdown
  ---
  extends: base/foreman
  workerRole: custom
  ---
  ```

- **Each step keeps the worker that it had,** unless `staffing` or `workers` changes that one too. So the steps of the shared blueprint's own worker stay with that one, which is then no longer the main agent.
- **Such a step may then only read.** One with no `x-may` becomes `read`, and one whose `x-may` is `edit` or `change` is a problem of the factory. So `staffing` has to give each step that changes files to the new worker as well. With `base/default` in place of `base/small`, hive refuses the example, since more steps than build have `edit` or `change` there.
- **To change the worker in all of its places at once,** use `workers`, as follows.

**A factory can put another worker in the place of a shared one,** in every step that has it, with `workers`. With this one, the factory's own `lead` does all that the shared `foreman` did:

```yaml
blueprint:
  extends: base/default
  workers:
    foreman: lead
```

- **One that takes the foreman's place has to be [the foreman](#the-foreman) itself.** So `lead` has `workerRole: foreman`, and `imports/base.yaml` selects only `reviewer`. With the shared `foreman` still selected, the factory would have two, though that one does no step.
- **It changes the blueprint's own worker too,** when that is the one named. So the new one is then the main agent, and the steps that change files stay with it.
- **It comes after `staffing`.** So it changes a step that `staffing` gave to the worker named, and not one that `staffing` took from it. In the same way, it changes the blueprint's own worker that `staffing.foreman` put there only when it names that one.
- **All are replaced at once,** so `{ foreman: reviewer, reviewer: foreman }` swaps the two.
- **The worker to replace goes by its plain name,** as the shared blueprint has it. The new one is named in either of the two ways above, and the expanded factory has its plain name, and no `workers` in its blueprint.
- **The new worker doesn't have to extend the one that it replaces.** One that takes the place of a reviewer needs `workerRole: review`, as above.

What a card gets comes from here:

| From the import | From the factory itself |
| -- | -- |
| The whole blueprint but for what `staffing` and `workers` change, with hive's own `x-` keys, such as `x-may`, with its gates as `gateOverrides` changes them, and with its prompts as `params` fills them | `name`, `repositories`, `workerDefaults` and every other key of `factory.yaml`, but for a routine's `x-pulls` and `x-uses`, as below |
| Each prompt file that the blueprint's steps name | The workers in its own `workers/` |
| The workers that it selects, each with its own skills, and the factory-wide skills that it selects | The factory-wide skills in its own folder, and those that it has there for a worker |
| | The worker of each step that its `staffing` names, the blueprint's own when that has `foreman`, and the one in the place of each worker that its `workers` names |

The import's own `workerDefaults` don't come with it. So a shared worker with no model of its own runs on the one in the factory's `workerDefaults`. A factory with none of its own can take them from [a shared settings block](#shared-settings).

A routine's `x-pulls` and `x-uses`, at the top of its `factory.yaml`, come with its blueprint, also through an import that itself extends. A value of [the routine that extends it](routines.md#a-routine-that-extends-an-import) takes the place of the import's, whichever of the two is flat or [under `x-hive`](step-keys.md#the-same-keys-under-x-hive). In a factory that cards go through, either is [a problem](#what-hive-refuses-of-020), also when it comes from the import.

**A factory can change the gates of the blueprint that it extends,** with `gateOverrides`, by the step and then the gate. With this one, hive asks at the plan step of every card, and not only of one with [the gate's label](step-keys.md#asking-at-a-gate-only-by-a-label):

```yaml
blueprint:
  extends: base/default
  gateOverrides:
    plan:
      approve-plan: { when: "" }
```

| What is written | What the gate then is |
| -- | -- |
| `null` | Gone. A step with no gate left has no `gates` |
| `prompt` or `outputs`, for a gate that the step has | The same gate, with that text in place of the import's |
| A `when` with text, for a gate that the step has | The same gate, with that text in place of the import's. Its `x-label` stays, so hive asks the same cards as before |
| `when: ""`, or one of only spaces, for a gate that the step has | The same gate with neither `when` nor `x-label`, nor a `label` under `x-hive`, so hive asks every card |
| A gate that the step doesn't have | A new gate, after those that the step has, with that `prompt` and `outputs`, which it needs, and its `when` if that has text. It has no `x-label`, so hive asks every card |

What isn't written of a gate stays as the import has it. `gateOverrides` can't set an `x-label` or an `x-hive`, which the spec's schema refuses there.

**A factory can change a sentence of a step's prompt,** with `params`, by the step and then the parameter, where the shared prompt [declares that parameter](#parameters-of-a-prompt):

```yaml
blueprint:
  extends: base/default
  params:
    plan:
      more_done_when_rules: "- **Name the customer.** Each item says who it is for."
      additional_instructions: { text: "Write the Plan in British English." }
    pr:
      issue_link: closes
```

| What is written | What a slot then gives | What a choice then gives |
| -- | -- | -- |
| A string | That text | What is in its `<when>` of that value |
| `{ text: "..." }` | That text | That text, in place of any of its own |
| `{ text: "" }` | Nothing | Nothing |
| Nothing | Its default | Its default |

- **Each line of a text gets the indentation of the parameter's tag,** so it fits under a list item, but for a blank one. Blank space at the end of the text is taken off.
- **A step is filled by itself,** also when another step has the same prompt file. The other one keeps its defaults, or gets what its own `params` say.
- **The expanded factory has the text in the place of the tags,** in the prompt's file, or in the step's `prompt` in `factory.yaml` when the shared blueprint has it there, or when another step has the same file. No tag is left in any step's prompt. `params` can't leave a prompt in `factory.yaml` with no text at all, which the spec's schema refuses. One that has none by its defaults alone, such as a single slot with no default that nothing fills, is an empty file in the expanded factory, `empty.md`, or `empty-2.md` and so on when a prompt has that name already.
- **A text can't declare a parameter,** so it can have no line that [is a tag](#parameters-of-a-prompt).

**`staffing`, `workers`, `gateOverrides` and `params` reach [steps inside a step](#steps-inside-a-step) too,** at any depth, each by its own name with nothing before it. When the shared `ship` has `check` inside it, this gives `check` to another worker:

```yaml
blueprint:
  extends: base/default
  staffing:
    check: strict-reviewer
```

- **`staffing` and `workers` change the worker of an outer step too,** such as that of `ship`. The [rules for that worker](#steps-inside-a-step) hold for the new one, so it can't be the blueprint's own.
- **An outer step takes no gate and no `params`,** since no agent runs at it. hive says so: `factory.yaml ship: it has steps inside it, so no agent runs at it: put its gates on a step inside it`, or `factory.yaml blueprint: its params names tone of ship, and ship of base/default has no prompt`.

#### A step that extends

**A step can take a whole shared blueprint,** with `extends` and a `to`, among the factory's own steps. Here `checks` has all the steps of the blueprint `checks` that `imports/shared.yaml` selects:

```yaml
blueprint:
  worker: lead
  start: { to: triage }
  stages:
    triage: { worker: lead, prompt: { file: stages/triage.md }, to: checks }
    checks: { extends: shared/checks, to: release }
    release: { worker: lead, prompt: { file: stages/release.md }, to: end }
```

A card goes through triage, the steps of the shared blueprint, and release. In the expanded factory, `checks` is a step with [steps inside it](#steps-inside-a-step), and all that is said there holds for it. A step inside another can extend too, at any depth.

- **The import gives the step its `worker`, `start` and `stages`,** so the schema refuses these, and a `prompt`, beside `extends`. Its prompt files come with them, each parameter with its default unless `params` fills it, and so do the workers that the import file selects. Nothing else comes, such as a routine's `x-pulls`.
- **Each prompt file stays apart.** Those of a step that extends go in a folder of their own in the expanded factory, `extended/1/` for the first such step, `extended/2/` for the next and so on. When one of the factory's own prompts is in a folder `extended`, it is `extended-2/1/`. So a `stages/look.md` of the import and one of the factory's own are two files.
- **Its worker can't be the blueprint's own, and its steps may only read,** unless they are of the blueprint's worker, as for any step inside a step. The example below shows what a shared blueprint whose steps change files needs for that.
- **Its workers can't bring a second [foreman](#the-foreman).** When a worker that the import selects has `workerRole: foreman` and isn't the blueprint's own worker here, the factory gives it another role, in a worker of its own of the same name, with `extends: shared/<name>` and `workerRole: custom`.
- **Each step's name can be used only once,** so two steps can't extend the same blueprint, and none of the factory's own can have the name of one that comes from an import.

**The step can change what it brings,** with `staffing`, `workers`, `gateOverrides` and `params` beside its `extends`. Here `ship` has all the steps of `base/default`, between a triage and a release of the factory's own. `foreman` and `reviewer` are imported from `base`, and `shepherd` is a worker of the factory's own:

```yaml
blueprint:
  worker: foreman               # the one imported from base
  start: { to: triage }
  stages:
    triage: { worker: foreman, prompt: { file: stages/triage.md }, to: ship }
    ship:
      extends: base/default
      staffing: { foreman: shepherd }
      to: release
    release: { worker: foreman, prompt: { file: stages/release.md }, to: end }
```

- **It needs the `staffing` line since `foreman` can't be the worker of both.** Only a step of the blueprint's worker may change files, so `foreman`, which does the steps of `base/default` that do, has to be the outer blueprint's worker. But `base/default` has `foreman` as its own worker too, and [the blueprint's worker can't be that of a step with steps inside it](#steps-inside-a-step). `staffing.foreman` gives `ship` the worker `shepherd` in its place, and leaves the steps inside with the workers that they had.
- **`shepherd` never runs,** since hive moves the card itself. It only needs a `workers/shepherd/worker.md`. `foreman` still makes every change, as the main agent, and [carries its session on](#which-session-a-step-inside-a-step-has) from triage into `ship`, from step to step there, and on to release. Only a card that goes through `research` has a fresh session after that step, since it can use the web.
- **Each of the four does what it does [in a blueprint that extends](#what-a-factory-can-extend),** but none changes the main agent, which stays the blueprint's own worker. So `staffing.foreman` names the worker of the step itself, and `workers` changes that one too when it names it. With `workers: { foreman: shepherd }` in place of the `staffing` line, hive refuses the example, since `shepherd` would then have the steps that change files, and only `foreman` may.
- **They change only what this step brings.** Another step whose worker has the same name keeps it, whether it is one of the factory's own or comes with another step that extends.

#### Filling a shared worker's parameters

**A worker that extends a shared one can change a sentence of its text,** with `params`, by the parameter, and add text of its own, where the shared `worker.md` [declares a parameter](#parameters-of-a-prompt) for it. When the shared reviewer has the slots `tone` and `additional_instructions`, this one fills both:

```markdown
---
extends: base/reviewer
params:
  tone: Write each finding as a question.
---
Send back any change that has no test.
```

- **`params` go by the rules of a blueprint's,** as in the table above, but for `{ text: "" }`, which the spec's schema refuses in a worker.
- **The worker's own text fills `additional_instructions`,** wherever the shared text has that. When `params` gives it a text too, the worker's own wins. With neither, the slot gives its default.
- **A shared worker with no `additional_instructions` takes no text.** A worker that extends it with text of its own is a problem of the factory: `workers/strict-reviewer: it has text of its own, and base/reviewer declares no additional_instructions for it to fill`. To mend that, put the line `<slot name="additional_instructions"/>` in the shared `worker.md`, where the text is to go, and move the import to the commit that has it. Without text of its own, the worker needs no such slot.
- **The expanded `worker.md` has the text in the place of the tags,** and no `params`. Neither a text in `params` nor the worker's own can have a line that is a tag.

#### Shared settings

**A factory, or a routine, can take its `workerDefaults` from a shared settings block,** so that many of them share one model and effort, set in one place. The block is a file in the shared repo, `settings/<name>.yaml`:

```yaml
# settings/strict.yaml in acme/parts
workerDefaults:
  harness: { type: claude-code, model: opus, reasoningLevel: high }
```

An import file selects it, beside a blueprint and workers or alone:

```yaml
# imports/base.yaml
source: acme/parts@5f0c3e1d2b4a69788796a5b4c3d2e1f00f1e2d3c
settings: { include: [strict] }
```

And `extends` at the top of `factory.yaml` names it, by the import's alias and the block's name:

```yaml
schemaVersion: "0.2.0"
name: Strict
repositories: []
extends: base/strict
blueprint:
  worker: lead
  start: { to: build }
  stages:
    build: { worker: lead, prompt: { file: stages/build.md }, to: end }
```

**A block can extend others of its own source,** by their plain names, and a factory can extend several, as a list. So a team can keep a base block with variants of it, and a factory can put one block over another:

```yaml
# settings/quick.yaml in acme/parts, beside strict.yaml
extends: strict
workerDefaults:
  harness: { type: claude-code, model: haiku }
```

```yaml
# factory.yaml, with imports/base.yaml selecting strict and quick
extends: [base/strict, base/quick]
```

hive goes through these in order, and the last `workerDefaults` that it comes to count:

1. The blocks that a block's own `extends` names, in the order listed, each after those that it extends itself.
2. That block itself.
3. The later blocks that the factory's `extends` lists, each after its own parents in the same way.
4. The factory's own `workerDefaults`.

- **Each step replaces the whole value.** Nothing is merged, so a factory with only a `model` in its `workerDefaults` doesn't get a block's `reasoningLevel`, and `quick` above has none either. A block with no `workerDefaults` changes nothing.
- **That a later block of the factory's list wins over an earlier one is hive's own reading.** The spec doesn't say how several blocks combine.
- **The import needn't select a block that only another block extends.** That block is a file in the same `settings/`, and is held to the same rules as one that the factory names.
- **The file is in the `settings/` of the import's folder,** which is its `path`, or the repo's root without one. Its name ends in `.yaml`, and `.yml` doesn't count.
- **An import that selects only settings needs no `factory.yaml` in that folder,** and hive reads no factory that is there.
- **hive takes only the `workerDefaults` of a block.** Its `description`, `integrations`, `scorerDefaults` and any `x-` key at its top are left alone. So the model of [a scorer](#scorers) doesn't come from a block.
- **What hive refuses in `factory.yaml`, it refuses in a block that the factory extends,** itself or through another block, also when the factory has `workerDefaults` of its own: each key of `factory.yaml` and its `workerDefaults` in [the table above](#what-hive-refuses-of-020) that a block can have, `mcpServers` or `secrets` at the block's top also when it is no routine that extends it, [a `reasoningLevel` that hive can't give](step-keys.md#setting-a-workers-effort), and [one of hive's own keys](#one-of-hives-own-keys-in-the-wrong-place) in `workerDefaults`, flat or [under `x-hive`](#what-is-wrong-with-an-x-hive). The words are the same, after the block's place: `imports/base.yaml: settings strict: it has hooks, which hive can't run yet`, or `imports/base.yaml: settings strict workerDefaults: it names a runner, and hive runs every agent on this computer`.
- **A block that is selected and that nothing extends isn't read,** so it can hold anything. Its file has to be there all the same, and can't be a link.

`<repo>` and `<path>` are as [below](#the-expanded-factory):

| When | Problem |
| -- | -- |
| The import doesn't select the block | `factory.yaml: it extends base/strict, and imports/base.yaml doesn't select the settings strict` |
| There is no such import file | `factory.yaml: it extends base/strict, and there is no imports/base.yaml` |
| `extends` isn't an alias and a name | `factory.yaml: it extends "strict", which must be as in <import>/<settings>` |
| It names a part of the spec's own, under `warp/` or `team/` | `factory.yaml: it extends warp/strict, and hive has none of the spec's own parts` |
| The file of a selected block isn't there, also when nothing extends it, or that of a block that another one extends | `imports/base.yaml: <repo> has no settings/strict.yaml` |
| That file, or `settings`, is a link | `imports/base.yaml: settings/strict.yaml in <path> is a link, and hive takes only files` |
| The block can't be read, or hive can't look into the folder that it is in, which is a problem of each selected block, also of one that nothing extends | `imports/base.yaml: settings strict: it can't be read: `, and then why |
| It isn't YAML, or fails `settings.schema.json` | `imports/base.yaml: settings strict`, and then what is wrong, as for `factory.yaml` |
| Its `extends` has a mapping, for another source | `imports/base.yaml: settings strict: it extends a block of another source, which hive can't read yet` |
| Blocks extend each other in a circle, which is one problem, of the first of them that hive comes to | `imports/base.yaml: settings a: it extends itself, through b`, or with more on the way, `through b and c`. For a block that names itself, `imports/base.yaml: settings a: it extends itself` |
| Nothing else is wrong, and neither the factory nor any of the blocks has `workerDefaults` | `factory.yaml: neither it nor the settings that it extends has workerDefaults` |

#### Extending a factory that extends

**The factory that is imported can import and extend too,** at any depth. So a team's `strict`, which extends `default` and changes its reviewer, can be extended in turn, with no need to repeat what it changed.

- **hive expands the inner factory first,** as it would for a card of its own, and the outer one extends what that gave. So `staffing`, `workers` and `gateOverrides` go by the steps, workers and gates that the inner factory has once it is expanded.
- **A factory that extends a blueprint settles the parameters of that one's prompts,** each with its `params` or the default. So when `strict` extends `default`, a factory that extends `strict` can't fill what a prompt of `default` declares, and is told that the prompt doesn't declare it. An inner factory with a blueprint of its own settles nothing for the outer one, also when it imports workers. But one in which [a step extends](#a-step-that-extends) settles the parameters of all its steps' prompts, its own steps' too.
- **A worker that extends settles the parameters of the shared one in the same way.** So when the reviewer of `strict` extends that of `default`, a worker that extends the one of `strict` can fill nothing in it, and can have no text of its own. A worker that `strict` only imports keeps its parameters, for the outer factory to fill.
- **A worker that the inner factory imports can be selected too,** as one of the inner factory's own. Then it comes with the skills of its own that it has in the inner factory once that is expanded, and with none of the factory-wide ones there, which an import file has to select. The blueprint still goes by the last folder of the import's `path`.
- **So can a skill that the inner factory selects,** by its name, also when a bundle brings it there, and by a bundle of the inner factory's manifest. hive refuses [two skills of one name](#the-expanded-factory), one in the own `skills/` and one that is selected, in an inner factory as in the outer one.
- **An inner import file goes by [the same rules](#imports) as an outer one,** such as a commit by its 40-character SHA. What is wrong with it is a problem of the outer factory, after the chain that leads to it: `imports/base.yaml: acme/parts at <sha>: imports/more.yaml: its source names "main", and hive fetches only a commit by its 40-character SHA, as in owner/repo@<sha>`.
- **A chain can't come back to a factory that it has already been through,** which is the same repo, commit and `path`, with the owner and the repo in any capitals. hive looks for that before it fetches any import of a factory, and fetches none of them when one comes back.
- **The routines of each factory along the chain come too,** and [the nearest one of a name](routines.md#the-routines-that-a-factory-gets-from-the-one-that-it-extends) is used.
- **An inner factory can extend [shared settings](#shared-settings) too.** The `workerDefaults` that it gets from them are its own, and don't come to the outer factory.
- **What hive can't read, it refuses in an inner factory too,** such as the spec's own parts under `warp/` and `team/`.

#### The expanded factory

**hive expands such a factory into a plain one,** with no `extends`, no `staffing`, no `workers` in its blueprint, no `gateOverrides`, no `params` and no `imports/`, and a card goes through that. It has the factory's own [scorers](#scorers) and [benchmark suites](#benchmark-suites) too, and the scorers and [skills](#how-a-factorys-skills-reach-its-workers) that its import files select. Its `workerDefaults` are the factory's own, or else those that [the settings blocks](#shared-settings) it extends come to. It does so for `hive run`, the watch, `hive show`, `hive factories`, `hive space new` and `hive space factory`, and for a routine, `hive do`.

**hive expands a factory with [skills](#how-a-factorys-skills-reach-its-workers) too,** also when it imports and extends nothing. The expanded factory has every file of each, also of one that an import file selects or that a worker brings from an import, with each skill right in `skills/` or `workers/<name>/skills/`, so that `skills/code/tidy/` is `skills/tidy/` there. A factory that imports and extends nothing and has no skill is read from its own folder, as ever.

- **Each expanded factory has a folder of its own,** `~/.hive/expanded/<hash>/`, where the hash is the SHA-256 of its files. hive writes it into a folder beside that one, which gets its name only once all the files are there and hive has read them as a factory with no problem. The same files always give the same folder, and hive never changes one.
- **What is expanded once isn't expanded again.** A `.json` file beside the folders keeps which one a factory's own files gave, so hive needs neither the network nor the fetched copy again until one of those files changes. An inner factory that imports or extends something has a folder and such a file of its own, so two factories that extend it have it expanded only once. A newer hive that refuses more, or makes something else of the same files, expands it again.
- **A routine has a `.json` file of its own,** apart from that of a factory with the same files, and so does what it imports. In a factory that cards go through, hive takes [the `mcpServers` and the `secrets`](#what-hive-refuses-of-020) that it refuses in a routine. So a routine still is refused for them after a factory with the same files was expanded.
- **A card stays with the folder that it started with,** and so do its sub-issues and what its merge starts, as [Spaces](spaces.md#spaces) says. A change to the factory, such as a newer commit in its import file, counts for the next card. The card also keeps the commit that each import file named as it started, which [its scores](the-log.md#the-score-of-a-step) have in the log, and hands those on to its sub-issues and what its merge starts.
- **A step's prompt stays apart from the skills.** One whose file would be among them there, such as an import's `skills/tidy/SKILL.md`, goes to the same path in another folder, as `extended/skills/tidy/SKILL.md`, so that no worker is given it as a skill. When another prompt is in a folder `extended`, also one of [a step that extends](#a-step-that-extends), it is `extended-2/skills/tidy/SKILL.md`. A `SKILL.md` of the factory's own can be both a skill and a step's prompt. So can one in an import, of a selected skill or of a selected worker, and there the prompt goes to that other folder all the same. An older hive left such a prompt where it was. So a worker of a factory that one expanded is given a `SKILL.md` there as a skill, unless [something is wrong with it as one](#what-hive-asks-of-a-skill) or with what is in its folder.
- **A card under way goes on when its factory comes to extend an import, or gets its first skill.** A card that started through a factory that extends nothing and has no skill is saved with that factory's own folder. The hive that runs a card's steps reads the factory once, as it starts, and runs them all with that. So a card whose hive is running goes on with the old steps, and with no skill, until that hive ends. When the folder has become one that extends, also when only a step of it does, or has a skill by then, the next pass of the watch, `hive resume` or `hive answer` expands it, saves the card with the expanded folder, and has it go on from where it is. A pass does so for each card that no hive runs, also one that waits for you, is stopped or is at its pull request, unless its worktree is on no branch, its pull request has merged or can't be read. From then on the card stays with that folder, as any other card does, and hive still says whose factory it is.
- **What looks at a card while its hive runs reads the factory anew each time,** though the steps don't. So `hive test` in a step takes the step's `x-tests`, and the `x-card` label for a flaky test, from what the folder expands to by then. While that can't be used, or lacks a step that the card has been at or goes to, `hive test` ends with that problem before any test runs, and the watch's list and Herdr show the problem in place of the step that runs.
- **When hive can't expand it as the card is to go on,** such as while GitHub can't be reached, the card takes no step and is left as it was. `hive resume` and the watch's list say `<folder> can't be used:` and each problem. The next pass, or the next `hive resume`, tries again.
- **When what it expands to lacks a step that the card has been at or goes to,** the card is left as it was too, and they say `<name> has no step <step> any more, so this run can't go on. Start it again.` It also goes on once the factory's own folder gives one that has the step.
- **Nothing removes these folders.** When you delete one by hand, a card under way through it can't go on: `factory.yaml: there isn't one in <folder>`. When a hive runs the card just then, its next step fails, since hive [looks for its worker's skills there](#how-a-factorys-skills-reach-its-workers).
- **No agent can write there,** or read it, as with what is fetched.

**`hive expand <factory>` prints the plain factory:** its folder, its files and its `factory.yaml`. Between them it lists [the routines that the factory has](routines.md#the-routines-of-a-factory), if any, each with where it comes from.

```
factories/strict expands to /Users/you/.hive/expanded/<hash>, with these files:
  factory.yaml
  stages/plan.md
  …
  workers/reviewer/worker.md

Its routines:
  dead-code   from the factory itself
  tidy        from acme/parts at <sha>

schemaVersion: "0.2.0"
name: Strict
…
```

The routines are no part of the expanded factory, and `hive expand` doesn't say whether each can be used, which `hive do` does. When some can't be read, it says why below the list, and still exits with 0.

Of a factory with nothing to expand, it says `<folder> extends nothing, so hive reads it as it is.`, and then lists its routines, if any. For one that can't be used, it says `<folder> can't be used:`, lists each problem, and exits with 1. A key that [only a routine has](#what-hive-refuses-of-020) is no problem here, though no card goes through a factory with one.

For a routine's folder, it prints the same. It can't tell a routine from a factory, so it doesn't check [the rules that only a routine has](routines.md#a-routine-that-extends-an-import), such as that it has one step and no skill. `hive do` checks those.

These are problems of the factory, beside those of its import files and its [shared settings](#shared-settings) above. `<repo>` is the repo and its commit, as in `johngaynor/hive-factories at <sha>`, and `<path>` the import's `path`, or `the root` when it has none:

| When | Problem |
| -- | -- |
| An import selects a blueprint and has no `path` | `<file>: it selects a blueprint and has no path, and hive takes a blueprint by the name of its folder` |
| There is no `factory.yaml` in the import's folder, also when it selects only workers, automations, scorers or skills, but not when it selects only settings | `<file>: <repo> has no factory.yaml in <path>` |
| The factory there can't be used itself, and imports and extends nothing | `<file>: the factory in <path> of <repo> can't be used:`, and then each of its problems as `<file>: <problem>`, but for those of [its foreman](#the-foreman) and [the four of what a worker comes to](#what-a-workers-secrets-and-mcp-servers-come-to), which an import isn't checked for |
| hive can't look into its folder, such as when it was closed after it was fetched | `<file>: the factory in <path> of <repo> can't be read: `, and then why |
| It can't be used, and has an import file, or an `extends` anywhere | `<file>: <repo>: <problem>`, one for each problem that it would have as a card's own factory, but for those of its automations, its [scorers](#scorers) and the skills in its own folder, unless they are about which ones [its import files select](#what-hive-refuses-of-020), its `scorerDefaults`, its [suites](#benchmark-suites), its [files that hive only checks](#files-that-hive-only-checks), its overrides in place of anything but a worker, [its foreman](#the-foreman), and [the four of what a worker comes to](#what-a-workers-secrets-and-mcp-servers-come-to), as in `imports/base.yaml: acme/parts at <sha>: factory.yaml blueprint: it extends more/default, and there is no imports/more.yaml`. At each depth, one more `<file>: <repo>: ` comes before it. Rows below say what is told of a skill in its own folder that `<file>` selects, by its name or with its worker |
| An import leads back to a factory that the chain has already been through | `<file>: it comes back to a factory that it has already been through: acme/one at <sha>, its folder factories/a, then acme/two at <sha>, its folder factories/b, then acme/one at <sha>, its folder factories/a`, after the `<file>: <repo>: ` of each factory on the way, as above |
| The import selects a blueprint of another name than its folder's | `<file>: it selects the blueprint strict, and <path> gives only default` |
| It selects a worker that isn't there | `<file>: it selects the worker auditor, and <path> has no workers/auditor/worker.md` |
| A file that hive would read there, or a folder on the way to it, is a link, also an import file, or the `worker.md` of a worker that isn't selected. When the import selects a scorer, that goes for each `scorer.md` there too, since hive reads them all to find the name. So is a `workers/@<alias>`, or something right in it, whatever the link leads to, and so is anything at any depth in [the skills of a worker that is selected](#what-hive-asks-of-the-skills-of-an-imported-worker). A link in the `skills/` there that is on the way to none of these files is told as in the rows on skills below, and only when the import selects a skill | `<file>: stages/plan.md in <path> is a link, and hive takes only files` |
| One import selects two workers whose names are the same on a Mac, such as in other capitals | `<file>: it selects the workers reviewer and Reviewer, which are one on a Mac` |
| Two imports select a worker of the same name, also in other capitals | `imports/other.yaml: it selects the worker reviewer, which imports/base.yaml selects too` |
| It selects an automation that isn't there | `<file>: it selects the automation nightly, and <path> has no automations/nightly/automation.md` |
| The `automation.md` of one that it selects can't be read | `<file>: automations/nightly/automation.md: it can't be read: `, and then why |
| One import selects two automations whose names are the same on a Mac, or two imports select one of the same name | As for two workers, with `automations` or `automation` in the place of `workers` or `worker` |
| An automation in the factory's own folder has the name of one that an import selects, also in other capitals | `automations/nightly: the import base gives an automation of that name too` |
| A step's prompt would be where the expanded factory has an automation that an import selects | `<file>: it selects the automation nightly, and a step has its prompt where the expanded factory keeps that` |
| It selects a scorer that isn't there | `<file>: it selects the scorer Tone, and <path> has no scorer of that name`, and beside it what is wrong with each `scorer.md` there whose name can't be told, as in `<file>: scorers/tone/scorer.md: it can't be read: `, and then why |
| It selects one whose name two scorers there have | `<file>: it selects the scorer Tone, and <path> has it in scorers/a and scorers/b` |
| Two imports select a scorer of the same name | `imports/other.yaml: it selects the scorer Tone, which imports/base.yaml selects too` |
| A scorer in the factory's own folder has the name of one that an import selects | `scorers/tone: imports/base.yaml selects a scorer of its name, Tone, too`. In an import, that is a problem only when the factory selects the scorer of that name there, and comes after `<file>: <repo>: ` |
| An imported scorer breaks one of [the rules for scorers](#scorers), or asks for [what hive refuses in one](#what-hive-refuses-of-020) | `<file>: its scorer Tone: `, and then what is wrong |
| It selects a skill that an import file there selects too, and in what hive expanded the import into, that skill is gone by now, is a link or has something else wrong with it. hive never changes that folder itself. This isn't told of one that is gone when hive can't tell any more what the `bundles` of the import file there that selects it bring. hive then looks for the skill in the import's own `skills/`, and tells what the two rows after the next say | `<file>: `, the full path of that folder, and then what is wrong, as in `<file>: /Users/you/.hive/expanded/<hash>: skills/tidy/SKILL.md: it isn't there` or `<file>: /Users/you/.hive/expanded/<hash>: skills/tidy: it is a link` |
| It can't be used, and it selects a skill that an import file there selects too, or may, since one there has a problem, hive can't tell what the `bundles` of one bring, or `imports` there can't be read | Only why the import can't be used, as above, and nothing of the next two rows for that skill, since the one that is selected may not be in the import's own `skills/` |
| It selects a skill that isn't there | `<file>: it selects the skill tidy, and <path> has no folder of that name with a SKILL.md in its skills/`, and beside it what can hide one in the `skills/` there: each link that is in no skill's folder, as in `<file>: skills/code: it is a link`, and each folder that [can't be read](#files-that-cant-be-read) |
| There is something wrong with one that it selects, by [what hive asks of a skill](#what-hive-asks-of-a-skill), or two there have its name | `<file>: `, and then the problem as told there, as in `<file>: skills/a/tidy and skills/b/tidy: two skills have the name tidy` |
| Two imports select a skill of the same name | `imports/other.yaml: it selects the skill tidy, which imports/base.yaml selects too` |
| A factory-wide skill in the factory's own folder has the name of one that an import selects | `skills/tidy: imports/base.yaml selects a skill of that name too`, with the folder that it has there. This isn't told of one that is inside another, behind a link or in a folder that can't be read. In an import, it comes after `<file>: <repo>: ` |
| A skill of a worker that it selects breaks one of [the rules for skills](#what-hive-asks-of-the-skills-of-an-imported-worker), or something among them [can't be read](#files-that-cant-be-read) | `<file>: `, and then the same words as for a skill of the factory's own, as in `<file>: workers/reviewer/skills/tidy/SKILL.md: it has no name` |
| A worker of the factory's own has the name of one that an import selects, also in other capitals, and doesn't extend the one of exactly that name | `workers/reviewer: imports/base.yaml selects a worker of that name too` |
| An `extends` isn't an alias and a name | `factory.yaml blueprint: it extends "default", which must be as in <import>/<blueprint>` |
| It names an import that isn't there | `factory.yaml blueprint: it extends base/default, and there is no imports/base.yaml` |
| It names what the import doesn't select | `factory.yaml blueprint: it extends base/default, and imports/base.yaml doesn't select the blueprint default` |
| It names a part of the spec's own, under `warp/` or `team/` | `factory.yaml blueprint: it extends warp/default, and hive has none of the spec's own parts` |
| `staffing` names a step that the import doesn't have | `factory.yaml blueprint: its staffing names the stage audit, which base/default doesn't have` |
| It gives a step to a name that is no worker | `factory.yaml blueprint: its staffing gives review to strict, and there is no worker strict` |
| It gives one to a worker of an import that isn't there | `factory.yaml blueprint: its staffing gives review to other/strict, and there is no imports/other.yaml` |
| It gives one to a worker that the import doesn't select | `factory.yaml blueprint: its staffing gives review to base/strict, and imports/base.yaml doesn't select the worker strict` |
| It gives a step whose `x-may` is `edit` or `change` to a worker other than the blueprint's, or its `foreman` leaves such a step with one | `factory.yaml build: its x-may can only be read for a step of strict, since only foreman, the blueprint's worker, may change files` |
| `workers` names a worker that no step of the import has, after `staffing`, and that isn't the blueprint's | `factory.yaml blueprint: its workers names auditor, which no stage of base/default has as its worker` |
| It names one of the spec's own, under `warp/` | `factory.yaml blueprint: its workers names warp/acme/reviewer, and hive has none of the spec's own parts` |
| It puts in a name that is no worker | `factory.yaml blueprint: its workers puts strict in the place of reviewer, and there is no worker strict` |
| It puts in a worker of an import that isn't there | `factory.yaml blueprint: its workers puts other/strict in the place of reviewer, and there is no imports/other.yaml` |
| It puts in a worker that the import doesn't select | `factory.yaml blueprint: its workers puts base/strict in the place of reviewer, and imports/base.yaml doesn't select the worker strict` |
| `gateOverrides` names a step that the import doesn't have | `factory.yaml blueprint: its gateOverrides names the stage audit, which base/default doesn't have` |
| It has `null` for a gate that the step doesn't have | `factory.yaml blueprint: its gateOverrides removes the gate sign-off of review, which base/default doesn't have` |
| It adds a gate with no `prompt`, or with no `outputs` | `factory.yaml blueprint: its gateOverrides adds the gate sign-off to review with no prompt`, or `with no outputs`, one for each |
| It sets an `x-label` | `factory.yaml blueprint.gateOverrides.plan.approve-plan: must NOT have additional properties: x-label` |
| `params` names a step that the import doesn't have | `factory.yaml blueprint: its params names the stage deploy, which base/default doesn't have` |
| It names a parameter that the step's prompt doesn't declare | `factory.yaml blueprint: its params names commit_style of build, which stages/build.md of base/default doesn't declare`, or `which the prompt of build in base/default doesn't declare` for a prompt in `factory.yaml` |
| It gives a choice a string that is none of its values | `factory.yaml blueprint: its params gives issue_link of pr the value shut, and it has only link_only and closes` |
| It gives a text that has a line which starts with a declaration tag, also one that hive can't read | `factory.yaml blueprint: its params gives more of plan a text with the line <slot name="x"/>, which is a declaration tag` |
| A worker that extends has text of its own, and the shared one doesn't declare `additional_instructions` | `workers/strict-reviewer: it has text of its own, and base/reviewer declares no additional_instructions for it to fill`. [What to do about it](#filling-a-shared-workers-parameters) |
| Its own text has a line which starts with a declaration tag, also one that hive can't read | `workers/reviewer: its own text has the line <slot name="x"/>, which is a declaration tag` |
| Its `params` names a parameter that the shared worker doesn't declare | `workers/reviewer: its params names tone, which base/reviewer doesn't declare` |
| It gives a choice a string that is none of its values | `workers/reviewer: its params gives link the value shut, and it has only alone and closes` |
| It gives a text that has such a line | `workers/reviewer: its params gives how a text with the line <slot name="x"/>, which is a declaration tag` |
| A prompt file of the blueprint, but not one that [a step that extends](#a-step-that-extends) brings, would be in the place of the `factory.yaml`, an import file, a `worker.md`, a `scorer.md`, or a suite's `suite.yaml` or a `.yaml` or `.yml` file in its `tasks/`, also in other capitals, or of a folder that one of the last four or a worker's skill is in, or it is in a folder with the name of one of the last three, such as `scorers/<slug>/scorer.md`. The prompt file of another step is no file of hive's own | `factory.yaml <step>: its prompt <file> is where the expanded factory keeps a file of its own` |
| hive can't write in `~/.hive/expanded` | `hive can't keep the expanded factory in ~/.hive/expanded: `, and then why |

The `extends` of [a step](#a-step-that-extends) has the same four as a blueprint's, with the step's name, as in `factory.yaml checks: it extends shared/checks, and there is no imports/shared.yaml`. What is wrong with its `staffing`, `workers`, `gateOverrides` or `params` is told as for a blueprint too, with the step's name in place of `blueprint`, as in `factory.yaml ship: its staffing names the stage audit, which base/default doesn't have`. But what the schema refuses in them, such as an `x-label`, has the step's whole place in the file, as in `factory.yaml blueprint.stages.ship.gateOverrides.plan.approve-plan: must NOT have additional properties: x-label`. Two steps of one name, where one or both come from an import, are [a problem as ever](#steps-inside-a-step).

A worker's `extends` has the same four too, as in `workers/reviewer: it extends base/reviewer, and there is no imports/base.yaml`, with `<import>/<worker>` and `the worker reviewer` in the others. What is wrong with the expanded factory as a whole, such as a step whose worker neither the import nor the factory has, is a problem as in any factory.

## Changing hive's own factories

`factories/default` and `factories/docs` in hive's checkout each hold a `factory.yaml`, which extends, and an `imports/base.yaml`, which names a commit of [`johngaynor/hive-factories`](https://github.com/johngaynor/hive-factories). The steps, the workers, their skills, the prompts and the scorers are there, in the folders of the same names, and so are the tests of what the prompts say. Each of the two import files selects by the [bundle](#bundles) of its factory's name, `default` or `docs`, which the manifest in the folder there lists. That of `default` also selects [the automation `update-readme`](routines.md#an-automation-of-a-factory) and [its three scorers](#scorers), each by its name.

`factories/default` holds one thing more, [the routine `agent-guard`](routines.md#routines), in `routines/agent-guard/`. All of it is here and none in `hive-factories`, so a change to it takes only a pull request in hive.

[hive's eight routines](routines.md#where-the-routines-are) are whole in `routines/` of `hive-factories`, a folder each, and hive's checkout has only `routines/source.yaml` for them, which names the commit and that folder.

Any other change to a factory or a routine takes two pull requests:

1. **One in `hive-factories`,** with the change and its tests. A worker or a factory-wide skill that it adds also goes in that bundle of the manifest there, or hive's factory doesn't import it. The one blueprint that the bundle can name is that of its own folder, since [hive refuses any other](#the-expanded-factory). Once it has merged, no card and no routine of hive's goes another way yet.
2. **One in hive,** which puts the 40-character SHA of the merged commit in `source` of three files: `imports/base.yaml` of the two in `factories/`, and `routines/source.yaml`. A routine that the first adds, renames or removes needs nothing more for `hive do`. When it changes a routine's name, description, step, worker or one of hive's own keys, this one changes the table of routines in `test/factory/shipped-shared.ts` too, so that the tests go by what is there. No test here notices when that is forgotten, since [none reads `hive-factories`](tests.md#the-factory-that-hives-own-tests-use). An automation that the first adds also needs its name in `automations` of the import file of its factory here, or hive's factory doesn't have it, since [no bundle can bring one](#bundles). So does a scorer that the first adds, in `scorers` there, by the `name` in its settings and not by its folder's. `test/factory/factory.test.ts` fails when one of the three names another commit than the others.

- **A card that starts after the second has merged,** and hive's checkout has it, goes through the changed factory, unless a card that started before leads to it. A card under way [stays with the folder that it started with](#the-expanded-factory), and so do its sub-issues and what its merge starts, also when they start later. A routine that starts then does the changed one, and [one that runs goes on as it began](routines.md#where-the-routines-are).
- **A computer that hasn't fetched the new commit** fetches it when it first needs it: for a routine, on the first `hive do`, which [lists the routines or does one](routines.md#where-the-routines-are).
- **The second merges by itself for now,** once its checks pass, since `automerge-except` is commented out in hive's `hive.yaml`. Once `factories/` and `routines/` are listed there again, [it waits for you to merge it](merging-without-you.md#merging-without-you).

## Moving to a newer version

1. Copy the newer version's schemas whole into a new folder `schemas/ofs-<version>/`, with its `LICENSE`, and with any other schema that they refer to, which `src/factory/schema.ts` then gives to Ajv beside the others in `SCHEMAS`. Remove the folder of the old version.
2. Write its `SOURCE.md` as the old one is, with the new commit and each file's git blob hash, as the card that brings the version gives them, and put the same hashes in `SCHEMA_FILES` of `test/factory/factory.test.ts`. That test works out each file's hash itself, as the SHA-1 of `blob <size in bytes>\0` and then the file's bytes, and fails when one differs from what `SOURCE.md` lists.
3. Change `SCHEMA_VERSION` in `src/factory/schema.ts`, which names the folder too, and the `schemaVersion` of every factory, routine and test factory, and the example in [Routines](routines.md#routines).
4. Read what the version adds. What hive can't carry out goes in the table above as a problem, and is refused in `notYet` of `src/factory/factory.ts`, rather than passed over.
5. Tell those who have [a space's own factories](spaces.md#spaces), since no card of theirs starts until they change its `schemaVersion` too.
