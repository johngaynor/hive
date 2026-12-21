# The docs factory

[`factories/docs`](../factories/docs/factory.yaml) is for a card that changes only docs: what a repo has for people to read, such as its `README` and its docs folder. Code, the comments in it, tests, config and the prompts that agents are given are not docs. It takes such a card to a pull request in fewer steps than [the default factory](../README.md#the-default-factory), and shares no step or worker with it.

It has two workers: `writer`, the main agent, whose session goes on from draft to publish, and `editor`, which gets a fresh session each time. A card goes through three steps:

1. **draft** reads the card and the docs that it names, writes the change, runs `hive test --changed` and commits. It runs on Sonnet.
2. **proofread** checks each Done when item, and each link, command and file that the docs name, against the repo. It may only read, and runs no tests. It sends the card back to draft when something must be fixed. It runs on Opus.
3. **publish** brings the branch up to date with origin's default branch, pushes it and opens the pull request. It runs on Sonnet. It runs again when `hive watch` sees a conflict or a failed check, or when [your review asks for changes](watching-the-cards.md#reviewing-a-pull-request-on-github), and has proofread check what it did before it pushes that.

- **A card that needs a change to code comes back to you.** The step changes no code, and asks you what to do.
- **It asks you nothing else on the way,** unless a step needs an answer: it has no gate. It has one way in, so the labels `Flow/research`, `Flow/fast` and `Flow/approve-plan` change nothing.
- **No step runs all the tests, brings up the repo's services or tries the app.** The pull request's checks are the run of all the tests, where the repo has such a check.
- **A failed check that the change doesn't explain comes back to you too,** with no card for the test that failed, as the default factory's pr step gives.
- **Its pull request merges as any other does.** `editor` is a reviewer, so where the repo [asks for auto-merge](merging-without-you.md#merging-without-you), a commit that proofread didn't see keeps the pull request waiting for you.

## Using it

To send every card of a space through it, name it in [the space's](spaces.md#spaces) `hive.yaml`:

```yaml
factory: docs
```

That holds for all of the space's cards, so a card that changes code then comes back to you.

To send one card through it, whatever the space names, give its folder before the card:

```sh
hive run factories/docs "Say in the README how to export orders"
```

hive reads that path from the folder you are in, so it is this short only in hive's own checkout. From another repo, give the whole path of `factories/docs` in hive's checkout. The repo has to be in a space all the same.

To see its steps, run `hive show factories/docs` in hive's checkout, or add `--mermaid` for its flowchart.
