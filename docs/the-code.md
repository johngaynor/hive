# The code

It needs Node 24.3 or newer, and there is nothing to build.
`src/` holds the engine, and `factories/` and `routines/` hold the specs, or name [the repo and the commit that has them](the-factory-spec.md#changing-hives-own-factories), so nothing in `src/` is about any one factory or routine, but for the factory `default` of `johngaynor/hive-factories`, which a new space's own factory extends when no other is named, as `src/space/shared.ts` has it and hive's own messages say.
Nothing in `src/` imports from `herdr/`, the panel in Herdr, whose scripts call `src/` instead, and `test/imports.test.ts` fails when something does.
The panel reads its cards, watches and routines with `herdr/mods/hive/cards.ts`. Given the folders of one Herdr space, that prints what `overviewOf` in `src/card/overview.ts` gives. Given `--group <id> <folder>…` for each of several Herdr spaces, it prints what `overviewOfGroups` in `src/card/overview-groups.ts` gives, whose type `GroupsOverview` says what each field is. The panel reads that way while ALL is chosen in the space selector, and `herdr/mods/hive/all-spaces.js` has what it does with it.
Each tracker that a card can come from is a file in `src/trackers/`. To add one, write its file and put it in the list in `index.ts` there.
`src/cli.ts` parses a command and dispatches it. Each group of commands has its own file in `src/cli/`, as the `hive space` commands have `src/cli/space.ts`, and `src/cli/out.ts` holds what they share. To add a command, put its code in its group's file, or in a new file in `src/cli/` for a new group, its dispatch line in `src/cli.ts` and its usage in `src/cli/usage.ts`. Then give it its group's file and the modules that it calls in the `commands:` of `test/changed.yaml`, as [Test areas](tests.md#test-areas) says.
What decides what a card or a routine does next goes in `src/card/` or `src/routine/`, not in `src/cli/`, which only reads the command, calls the engine and prints what it gives back. That is the rule for new code. Some of what is there differs from it, such as:

- **`src/watch/`** has much of what decides what a card does next once the watch looks at it, such as sending it back for a conflict or a failed check, in `src/watch/back.ts`.
- **`src/cli/install.ts`** handles the signals that stop the dispatcher, a worker, the notifier and `hive remote`, and starts each again with new code.
