# hive

A software factory, built from scratch and kept as simple as it can be.

It has two parts:

- **The spec** says what the steps are, in plain [Open Factory Spec](https://github.com/warpdotdev/open-factory-spec).
  Each one is a folder in `factories/`.
- **The engine** reads a spec and runs it, one card at a time.
  It knows nothing about any one spec, so it can run others later.

The engine is being built in small pieces.
So far it can do two things.

Check a factory and print its steps:

```sh
npm install
node src/cli.ts show factories/default
```

Run a card through a factory, in the folder you are in:

```sh
cd <a checkout of the card's repo, on a branch of its own>
node <hive>/src/cli.ts run <hive>/factories/default "Add a --json flag"
```

It goes from step to step as the spec says, and prints what each one hands off.
It can't take your answer at a gate yet, so the default factory stops once the plan is written.

Each step runs in Claude Code with no one at the keyboard, and it uses your Claude Code sign-in.
The main agent keeps one session for the whole card, can change files in that folder, and can run any `git` and `gh` command.
Any other agent gets a fresh session each time and can only read.
Sessions load the factory and the repo's own settings, and none of yours.

A run also stops when a step fails, or when one step has run five times.

It needs Node 24 or newer, and there is nothing to build.
`src/` holds the engine and `factories/` holds the specs, so nothing in `src/` is about any one factory.

## The default factory

[`factories/default`](factories/default/factory.yaml) takes a card from its title to a pull request, in four steps:

1. **plan** says what is wanted and how it will be built, and a human approves it.
2. **build** makes the change the plan says.
3. **review** checks it, in a separate agent that has none of the build's context, and sends it back when something must be fixed.
4. **pr** opens the pull request and sees its checks pass. A human merges it.

The prompts come from the skills of [Ocnus](https://github.com/johngaynor/ocnus-ai), in its own words wherever they fit.
The agents can't run tests yet, so a card's tests first run as checks on its pull request.
