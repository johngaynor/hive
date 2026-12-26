# Breaking a card down

The step that a card with no label starts at can break it down into parts that are each a card of their own. It still can when the card came to it from [a step that only a label leads to](step-keys.md#starting-at-another-step-by-a-label). No other step can.
hive then makes each part a sub-issue of the card's issue, blocked by the parts it needs, without asking you first. A step still asks when it has a doubt.
In Linear, each sub-issue is made in the team's first status of the type unstarted, by the team's own order, such as Todo, so that the board shows it as about to start. A team that has no such status gets it in its default status.
It also gets the label of the repo's [space](spaces.md#spaces), such as `Space/acme`, and where the space has several repos, the label of the card's repo too, such as `Repo/api`, as the watch needs to [start it from Todo](watching-the-cards.md#what-todo-starts). hive makes neither label here, so the sub-issue is made without one that neither the team nor the whole workspace has. A sub-issue on GitHub gets none.

The plan step of [the default factory](the-default-factory.md#the-default-factory) does this whenever a card holds more than one thin slice, which is a piece that works end to end and gives some value by itself. Each part says what that value is, and how to see it work: what to run or click, and what you then see. The step's hand-off says why each part needs the parts it does, or why it needs none, so you can check their order. A card stays whole only when it is one thin slice already, or when no cut leaves parts that each work. The step asks you first when such a card is large.

It also asks when the card, or a part of it, has to wait for an open issue that isn't one of its parts, whether it breaks the card down or not. hive links the parts only to each other, so the question names that issue, what depends on it and what you can do, such as marking the card's issue as blocked by it.

It then starts each sub-issue that nothing blocks, in Linear and on GitHub, as `hive run` would, with the factory of the card that was broken down. The issue itself is never built, so its worktree and branch go. Once the last open sub-issue has merged, the watch [closes the issue itself](watching-the-cards.md#watching-the-cards) as done.

`hive run`, `hive resume` and `hive answer` do this, and so does `hive watch` for a card that it runs, such as one that [a merge started](watching-the-cards.md#what-a-merge-starts). The watch runs the sub-issues that it starts itself. With the others, each runs on by itself once the command has ended, also when you close the terminal, and the command prints which file has what it prints. Such a card has no terminal for Ctrl-C, so stop it with `hive stop` in its worktree, or with Stop in [Agents](your-cards-in-herdr.md#your-cards-in-herdr).

hive prints which sub-issues it started, and what each of the others waits for:

- **One that another sub-issue blocks** [starts once that has merged](watching-the-cards.md#what-a-merge-starts), while `hive watch` runs.
- **One that waits only since the card's own issue is blocked** is yours to start with `hive run` once that no longer is, since no merge starts it. hive says so.
- **One that it can't start,** such as when the repo is in no [space](spaces.md#spaces) any more, is yours too. hive says why, with the link, starts the others, and doesn't try that one again.
- **One that you made yourself** under the card's issue is only listed.

Some things hold however the card was broken down:

- **It makes at most 20 sub-issues.** A step that gives more parts than that fails, and none is made.
- **If making them fails partway,** `hive resume` in the card's worktree makes the rest. When the watch was making them, it lists the card under what needs you, with why, and doesn't try again until it is started anew, or has seen another hive go on with the card. Neither touches what you have renamed, closed or deleted meanwhile. When they can't be made, `hive answer "<what to do instead>"` sends the card back to the step. What was made is then yours to close, since hive makes any new slices afresh. It names those that are still open when the card is broken down again.
- **If hive is stopped partway through the starts,** `hive resume` in the card's worktree starts the rest, or the next watch does when a watch was at it. None is started twice.
- **It goes one level deep.** A sub-issue isn't broken down again.
- **A card that is only text** has no issue to break down, so the step asks you instead, with the parts for you to make cards of. It does the same for an issue in a GitHub repo where you can't manage issues.
