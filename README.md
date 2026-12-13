# hive

A software factory, built from scratch and kept as simple as it can be.

It has two parts:

- **The spec** says what the steps are, in plain [Open Factory Spec](https://github.com/warpdotdev/open-factory-spec).
  Each one is a folder in `factories/`.
- **The engine** reads a spec and runs it, one card at a time.
  It knows nothing about any one spec, so it can run others later.

It needs `npm install` once, and then it runs as `node src/cli.ts`, written `hive` here.

Check a factory and print its steps:

```sh
hive show factories/default
```

Run a card through a factory, from a checkout of the card's repo, on a branch of its own:

```sh
hive run <hive>/factories/default "Add a --json flag"
```

It goes from step to step as the spec says, prints what each one hands off, and stops where the spec says to ask you:

```sh
hive answer approve
hive answer "Print a bare number instead"
```

Approving goes on, and anything else runs the step again with what you wrote.
A run also stops when a step fails, or when one step has run five times with no answer from you in between.
`hive resume` picks it up from there.

Each checkout keeps one run, inside git's own folder, so nothing shows in `git status`.
Starting another run there replaces it.

### What an agent can do

Each step runs in Claude Code with no one at the keyboard, and it uses your Claude Code sign-in.
The main agent keeps one session for the whole card, can change files in the checkout, and can run any `git` and `gh` command.
Any other agent gets a fresh session each time and can only read.
Sessions load the factory and the repo's own settings, and none of yours.

### The code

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
