# The factory spec

A factory, and a routine, is written in the [Open Factory Spec](https://github.com/warpdotdev/open-factory-spec), Warp's format for a factory's steps and workers. hive reads version **0.2.0** of it, and only that one, so the first line of each `factory.yaml` is:

```yaml
schemaVersion: "0.2.0"
```

That goes for [hive's own factories](../README.md#the-default-factory), its [routines](routines.md#routines) and [a space's own factories](spaces.md#spaces) alike.

## The schemas

hive checks each `factory.yaml`, the settings at the top of each `workers/<name>/worker.md`, and each [import file](#imports) against the spec's JSON Schemas, in `schemas/ofs-0.2.0/` of hive's checkout: `factory.schema.json`, `worker.schema.json` and `import.schema.json`, and `common.schema.json`, which they refer to. They are copied byte for byte from [warpdotdev/open-factory-spec](https://github.com/warpdotdev/open-factory-spec), under `schemas/`, at commit `131a6e04ef01c287967a0470a55a9cf48b05b907`, with the spec's `LICENSE`. `SOURCE.md` there says so, and lists each file's git blob hash, which `test/factory/factory.test.ts` checks. Nobody edits them.

What a schema refuses is a problem of the factory, as `hive show` and `hive factories` list them, such as `factory.yaml blueprint.stages.plan: must NOT have additional properties: output`.

## Another version

A `factory.yaml` whose `schemaVersion` is anything but `"0.2.0"` can't be used. It gets this one problem for it, with the value as the file has it, in place of what the schema says:

```
factory.yaml: its schemaVersion is "0.1", and hive reads only "0.2.0", so change it to "0.2.0"
```

hive reads no older version beside it. A factory of 0.1 needs only that first line changed, unless it has keys that 0.2.0 doesn't, which the schema then names.

## What hive refuses of 0.2.0

The spec 0.2.0 has hooks, and shared settings, blueprints and workers that a factory takes in with `extends`. hive carries out none of them yet. A hook that went unread could be one that was meant to refuse something, so hive doesn't pass over them: each is a problem of the factory, listed with all its other problems, and the factory, or routine, can't be used.

| In | Key | Problem |
| -- | -- | -- |
| `factory.yaml` | `hooks`, also an empty list | `factory.yaml: it has hooks, which hive can't run yet` |
| `factory.yaml`, in `workerDefaults` | `hooks`, also an empty list | `factory.yaml workerDefaults: it has hooks, which hive can't run yet` |
| `workers/<name>/worker.md` | `hooks`, also an empty list | `workers/<name>: it has hooks, which hive can't run yet` |
| `factory.yaml` | `extends` | `factory.yaml: it extends shared settings, which hive can't read yet` |
| `factory.yaml`, in `blueprint` | `extends` | `factory.yaml blueprint: it extends a shared blueprint, which hive can't read yet` |
| `factory.yaml`, in a step | `extends` | `factory.yaml <step>: it extends a shared blueprint, which hive can't read yet` |
| `workers/<name>/worker.md` | `extends` | `workers/<name>: it extends a shared worker, which hive can't read yet` |
| `factory.yaml` | `agentDefaults` | `factory.yaml: agentDefaults is the spec's old name for workerDefaults, and hive reads only workerDefaults` |

Every other key of the spec that hive doesn't read, such as `mcpServers`, `networkPolicy` or a worker's `params`, is let through by the schema and left alone, and so are the spec's other kinds of file, such as `settings/` and `skills/`. Its import files hive does read, as the next part says.

## Imports

A factory, or a routine, can name shared parts in a git repo, in an import file: `imports/<alias>.yaml` or `imports/<alias>.yml` in its folder. The name of the file without its ending is the import's alias.

```yaml
# imports/base.yaml
source: johngaynor/hive-factories@131a6e04ef01c287967a0470a55a9cf48b05b907
blueprints: { include: [default] }
workers: { include: [foreman, reviewer] }
```

- **`source`**, which it must have, is the repo and the commit: the text `[<host>:]<owner>/<repo>@<sha>`, or the mapping `{ owner, repo, ref }`.
- **`path`** is a folder in the repo, from its root, when the shared parts aren't at the root.
- **`blueprints` and `workers`** say which to take, each as `{ include: [...], exclude: [...] }`.

**A factory with an import can't be used for a card yet,** since hive uses nothing of what it fetches. Each import file with nothing wrong is this problem of the factory: `imports/base.yaml: hive can't use what a factory imports yet`.

**The source has to name a commit, by its 40-character SHA.** What a factory imports tells agents what to do, and a branch or a tag can be moved to another commit without a change to the factory. hive refuses these too, each as a problem of the factory, listed with all its others. `<file>` is the import file, such as `imports/base.yaml`:

| When | Problem |
| -- | -- |
| The file isn't YAML, or fails `import.schema.json` | `<file>`, and then what is wrong, as for `factory.yaml` |
| The file, or `imports` itself, can't be read, such as a link that leads nowhere | `<file>: it can't be read: ` or `imports: it can't be read: `, and then why |
| The alias is `warp` or `team`, which the spec keeps for itself | `<file>: an import can't be named warp or team` |
| The alias has a space in it | `<file>: the name of an import can't have a space in it` |
| Both `imports/base.yaml` and `imports/base.yml` are there | `imports/base.yml: imports/base.yaml is the same import` |
| The source names no ref | `<file>: its source names no commit, and hive fetches only a commit by its 40-character SHA, as in owner/repo@<sha>` |
| The ref is anything but a SHA in full, in lowercase | `<file>: its source names "v1.2.0", and hive fetches only a commit by its 40-character SHA, as in owner/repo@<sha>` |
| The source names another host than `github.com` | `<file>: its source is on gitlab.com, and hive can only fetch from github.com` |
| The owner or the repo has something in it that GitHub allows in none, such as an owner with a `/` | `<file>: its source names "acme/group/parts", which can't be a repo of github.com` |
| The source has a `codeForge` that isn't null | `<file>: its source names a codeForge, which hive can't read yet` |
| It has `bundles` | `<file>: it has bundles, which hive can't read yet` |
| It has `settings`, `runners`, `automations`, `scorers`, `routers` or `skills` | `<file>: it selects runners, which hive can't read yet`, one for each |

### Fetching them

`hive imports <folder>` fetches what the factory or routine in that folder imports, and prints where each import is, in the order of their aliases:

```
base: johngaynor/hive-factories at 131a6e04ef01c287967a0470a55a9cf48b05b907, in /Users/you/.hive/sources/github.com/johngaynor/hive-factories/131a6e04ef01c287967a0470a55a9cf48b05b907
```

- **Each commit has a folder of its own,** `~/.hive/sources/github.com/<owner>/<repo>/<sha>/`, with the files of that commit and no `.git`. git fetches it from `https://github.com/<owner>/<repo>.git`, without its submodules, into a folder beside that one, which gets its name only once all the files are there.
- **What is fetched once isn't fetched again.** hive uses the folder that is there, with no git and no network.
- **No agent can write there,** or read it, since it is in `~/.hive`, as [What an agent can do](what-an-agent-can-do.md#what-an-agent-can-do) says. So no card's agent can change what was fetched.
- **An import with a `path`** has it in its line, as in `base: <owner>/<repo> at <sha>, its folder <path>, in <the commit's folder>`. When the commit has no such folder, that is a problem: `<file>: <owner>/<repo> at <sha> has no folder <path>`. A link in the repo doesn't count as a folder, since it can lead out of the commit.
- **When git can't fetch a commit,** the problem ends with the last line that git printed: `<file>: git couldn't fetch <sha> of <owner>/<repo>: `.
- **When hive can't make, read or write its folders there,** such as with a file in the place of one, the problem is `<file>: hive can't keep <owner>/<repo> in ~/.hive/sources: `, and then why.
- **With a problem, it says `<folder>'s imports can't be used:`,** lists each one, and exits with 1. It fetches nothing while any import file has a problem.
- **With no import files,** it says `<folder> imports nothing.`
- **It doesn't read `factory.yaml`,** so it also works on a factory that `hive show` refuses.

## Moving to a newer version

1. Copy the newer version's schemas whole into a new folder `schemas/ofs-<version>/`, with its `LICENSE`, and with any other schema that they refer to, which `src/factory/schema.ts` then gives to Ajv beside the others in `SCHEMAS`. Remove the folder of the old version.
2. Write its `SOURCE.md` as the old one is, with the new commit and each file's git blob hash, as the card that brings the version gives them, and put the same hashes in `SCHEMA_FILES` of `test/factory/factory.test.ts`. That test works out each file's hash itself, as the SHA-1 of `blob <size in bytes>\0` and then the file's bytes, and fails when one differs from what `SOURCE.md` lists.
3. Change `SCHEMA_VERSION` in `src/factory/schema.ts`, which names the folder too, and the `schemaVersion` of every factory, routine and test factory, and the example in [Routines](routines.md#routines).
4. Read what the version adds. What hive can't carry out goes in the table above as a problem, and is refused in `notYet` of `src/factory/factory.ts`, rather than passed over.
5. Tell those who have [a space's own factories](spaces.md#spaces), since no card of theirs starts until they change its `schemaVersion` too.
