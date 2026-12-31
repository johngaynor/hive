# The docs factory

[`factories/docs`](../factories/docs/factory.yaml) is for a card that changes only docs: what a repo has for people to read, such as its `README` and its docs folder. Code, the comments in it, tests, config and the prompts that agents are given are not docs. It takes such a card to a pull request in fewer steps than [the default factory](the-default-factory.md#the-default-factory), and shares no step or worker with it.

Its steps, workers and prompts are in `johngaynor/hive-factories`, at the commit that [`imports/base.yaml`](../factories/docs/imports/base.yaml) of hive's folder names. [Changing hive's own factories](the-factory-spec.md#changing-hives-own-factories) says how to change them.

It has two workers: `writer`, the main agent, whose session goes on from draft to publish, and `editor`, which gets a fresh session each time. A card goes through three steps:

1. **draft** reads the card and the docs that it names, writes the change, runs `hive test --changed` and commits. It runs on Sonnet.
2. **proofread** checks each Done when item, and each link, command and file that the docs name, against the repo. It may only read, and runs no tests. It sends the card back to draft when something must be fixed. It runs on Opus.
3. **publish** brings the branch up to date with origin's default branch, pushes it and opens the pull request. It runs on Sonnet. It runs again when `hive watch` sees a conflict, or a failed check that [an update of the branch](watching-the-cards.md#watching-the-cards) doesn't put right, or when [your review asks for changes](watching-the-cards.md#reviewing-a-pull-request-on-github). It has proofread check a conflict that it settled, a fix, or a change that you asked for before it pushes it.

- **A card that needs a change to code comes back to you.** The step changes no code, and asks you what to do.
- **It asks you nothing else on the way,** unless a step needs an answer, or is about to send the card back to the same earlier step a 4th time since your last word on it or the watch's last send-back: it has no gate. It has one way in, so the labels `Flow/research`, `Flow/fast` and `Flow/approve-plan` change nothing.
- **draft and publish test with `hive test --changed` alone,** publish only after a fix or a change that your review asked for. That runs the areas of what changed, or [all the tests where it can't pick them](tests.md#test-areas), as in a repo with neither a `changed` recipe in its `justfile` nor a `test/changed.yaml`. Neither step is to run `hive test` with no areas, also where the repo's `CLAUDE.md` asks for it, so the rest is left to the pull request's checks.
- **No step tries the app.**
- **A failed check that the change doesn't explain comes back to you too,** with no card for the test that failed, as the default factory's pr step gives.
- **Its pull request merges as any other does.** `editor` is a reviewer, so where the repo [asks for auto-merge](merging-without-you.md#merging-without-you), a commit that proofread didn't see keeps the pull request waiting for you, other than a merge of the default branch that git made by itself. After a fix, proofread checks the whole change again, with any commit that someone pushed to the branch on GitHub meanwhile, and asks you about one that changes anything but docs.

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

## Its parameters

A factory that [extends this one](the-factory-spec.md#what-a-factory-can-extend) can add instructions to any of its steps and workers. Each declares one [parameter](the-factory-spec.md#parameters-of-a-prompt), the slot `additional_instructions`, which gives nothing by default:

| In | What it changes | How to fill it |
| -- | -- | -- |
| The steps `draft`, `proofread` and `publish` | Adds instructions at the end of that step's prompt | [With `params`](the-factory-spec.md#what-a-factory-can-extend) in the blueprint |
| The workers `writer` and `editor` | Adds instructions at the end of that worker's text, which it reads at each of its steps | With the text or the `params` of [a worker that extends it](the-factory-spec.md#filling-a-shared-workers-parameters) |

[The default factory](the-factory-spec.md#the-parameters-of-the-default-factory) declares more.
