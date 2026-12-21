# The code

It needs Node 24.3 or newer, and there is nothing to build.
`src/` holds the engine, and `factories/` and `routines/` hold the specs, so nothing in `src/` is about any one factory or routine.
Each tracker that a card can come from is a file in `src/trackers/`. To add one, write its file and put it in the list in `index.ts` there.
`src/cli.ts` parses a command and dispatches it. Each group of commands has its own file in `src/cli/`, as the `hive space` commands have `src/cli/space.ts`, and `src/cli/out.ts` holds what they share. To add a command, put its code in its group's file, or in a new file in `src/cli/` for a new group, its dispatch line in `src/cli.ts` and its usage in `src/cli/usage.ts`. Then give it its group's file and the modules that it calls in the `commands:` of `test/changed.yaml`, as [Test areas](tests.md#test-areas) says.
What decides what a card or a routine does next goes in `src/card/` or `src/routine/`, not in `src/cli/`, which only reads the command, calls the engine and prints what it gives back.
