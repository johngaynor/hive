# The factory spec

A factory, and a routine, is written in the [Open Factory Spec](https://github.com/warpdotdev/open-factory-spec), Warp's format for a factory's steps and workers. hive reads version **0.2.0** of it, and only that one, so the first line of each `factory.yaml` is:

```yaml
schemaVersion: "0.2.0"
```

That goes for [hive's own factories](../README.md#the-default-factory), its [routines](routines.md#routines) and [a space's own factories](spaces.md#spaces) alike.

## The schemas

hive checks each `factory.yaml`, and the settings at the top of each `workers/<name>/worker.md`, against the spec's JSON Schemas, in `schemas/ofs-0.2.0/` of hive's checkout: `common.schema.json`, `factory.schema.json`, `worker.schema.json` and `import.schema.json`, which `common.schema.json` refers to. They are copied byte for byte from [warpdotdev/open-factory-spec](https://github.com/warpdotdev/open-factory-spec), under `schemas/`, at commit `131a6e04ef01c287967a0470a55a9cf48b05b907`, with the spec's `LICENSE`. `SOURCE.md` there says so, and lists each file's git blob hash, which `test/factory/factory.test.ts` checks. Nobody edits them.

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

Every other key of the spec that hive doesn't read, such as `mcpServers`, `networkPolicy` or a worker's `params`, is let through by the schema and left alone, and so are the spec's other kinds of file, such as `imports/`, `settings/` and `skills/`.

## Moving to a newer version

1. Copy the newer version's schemas whole into a new folder `schemas/ofs-<version>/`, with its `LICENSE`, and with any other schema that they refer to, which `src/factory/factory.ts` then gives to Ajv beside the others in `SCHEMAS`. Remove the folder of the old version.
2. Write its `SOURCE.md` as the old one is, with the new commit and each file's git blob hash, as the card that brings the version gives them, and put the same hashes in `SCHEMA_FILES` of `test/factory/factory.test.ts`. That test works out each file's hash itself, as the SHA-1 of `blob <size in bytes>\0` and then the file's bytes, and fails when one differs from what `SOURCE.md` lists.
3. Change `SCHEMA_VERSION` in `src/factory/factory.ts`, which names the folder too, and the `schemaVersion` of every factory, routine and test factory, and the example in [Routines](routines.md#routines).
4. Read what the version adds. What hive can't carry out goes in the table above as a problem, and is refused in `notYet` of `src/factory/factory.ts`, rather than passed over.
5. Tell those who have [a space's own factories](spaces.md#spaces), since no card of theirs starts until they change its `schemaVersion` too.
