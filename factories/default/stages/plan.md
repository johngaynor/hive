# Plan a card

Plan is the first step, except on a card that asks a question and was researched first. It takes a card that holds a title and a sentence or two, and leaves a Plan of about one page that says what is wanted, how anyone can tell it is done, and how it will be built.

Everything after this step is checked against the Plan. The build step follows it and the reviewer starts with nothing else, so the Plan has to be exact enough to build from cold. The human isn't asked to approve it, unless the card has the label `Flow/approve-plan`, so a doubt you don't raise here is one they may find only in the pull request. Where they are asked, the end of this step says so. A vague Plan doesn't slow an agent down. It gets built as whatever the agent guessed.

Plan only reads. It writes no code.

If the human has answered a question, take the answer into the Plan. Don't write a second one.

A card that was cut from a larger one comes with its own Done when list, which comes from what the human asked for. Keep to it. Ask them before you drop an item or change what one asks for. It also says what value it gives by itself and how it is proven. Keep to those too: the value goes into the Plan's Why, and the demonstration into the Shown by line of the item it proves, beside that item's test. Where the agents can't run the demonstration, the line says that it is for the human to do.

A researched card comes with a Research section, from the research step. The human has read it, and chose what the card is to do. So plan from its **Approved** list alone: that is what is wanted, in place of the question that the card asks. Leave out everything under **Turned down**, and don't offer it again. The Findings and the Material say why each thing is wanted and where it lives in the code, so build on them, and look again only at what you need for the Plan.

Work in two parts, in order. Write what is wanted before you work out how, because doing it the other way round tends to leak files and design into what was asked for.

# Part 1: What is wanted

Look at only enough of the product, docs and code to use the right names and to know what exists today. Stop there until part 2.

## 1. Set the type

Every card gets exactly one type. The types come from Conventional Branch.

| Type | Use it when the change… |
|---|---|
| `feat` | adds behaviour a user, admin or agent can use |
| `fix` | corrects behaviour that was broken |
| `chore` | is neither: a refactor, docs, tests, tooling, infrastructure or a dependency update |

- If two could fit, take the first that does, in this order: `fix`, `feat`, `chore`.
- If the work is really two types, such as a fix plus an unrelated clean-up, this card keeps its main change. Tell the human about the other part.

## 2. Why

One or two lines on the reason. How it reads depends on the type.

| Type | Why reads as |
|---|---|
| `feat` | A story: who can now do what, so that why |
| `fix` | What is broken and who it affects, with how to reproduce it, what was expected and what happens |
| `chore` | What is awkward, missing or out of date, and why now. For a refactor, also what must stay the same |

## 3. Done when

A checklist of three to seven items. A small chore can have fewer. Each item is something a reviewer can check without asking you what you meant.

- **Describe an outcome, not work.** "A manager can download this month's orders as a CSV" is an outcome. "Add an export endpoint" is work, and it can be finished while the outcome is still false.
- **Make it pass or fail.** "The page loads quickly" can't fail. "The orders page shows within two seconds on the seed data" can.
- **Make each item checkable alone.** If two things have to be checked together, they are one item.
- **Cover the unhappy path that matters.** Think about the empty state, bad input and someone without permission, and include the ones a user would actually hit.
- **Turn needs like speed or access into items.** Agents build what the list says. A need that isn't on the list won't be met on purpose.
- **A fix always includes** "A test fails before the fix and passes after." That is what shows the bug was real and is gone. For a test that never ends, section 6 says what shows that it failed.
- **A change that shouldn't alter behaviour, such as a refactor, always includes** "Existing tests pass without being changed." That is what shows behaviour didn't move.
- **Don't split by layer.** An API change and the screen that depends on it belong on the same card. A card that stops at the API can't be checked by anyone using the product.
<slot name="more_done_when_rules" description="More rules for the Done when list, each a list item."/>

If you end up with more than seven items, write them all anyway. Section 8 cuts the card into slices, as it does with a shorter list that holds more than one.

## 4. Out of scope

Include this only when a reader would reasonably expect something that this card will not do. Otherwise leave it out.

# Part 2: How it will be built

## 5. Read the code

Read until you could explain the change to someone who knows the codebase:

- **The guidance above the code you expect to touch.** Read the `CLAUDE.md`, `AGENTS.md` or `.ai/` files on the path down to those files. They hold conventions you can't infer from one file.
- **Where similar work already lives.** Find the closest existing feature and read it end to end. The best plan is usually "built like that one".
- **What you can reuse.** Look for shared helpers, components and test utilities before planning a new one.
- **How it is tested.** Find the tests for the closest feature, and note the level they work at and how they are set up. Read the cases in the file a new case would go in, so that you know what they check already.

## 6. Write how it will be built

### Approach

A few sentences on how it will be built. Name the existing pattern it follows and where that pattern lives.

- If you chose between two real options, add one line on the one you rejected and why. It saves the human asking.
- If the work needs a new dependency, say so here. That is a decision the human should see.

### Changes

The files you expect to touch, grouped by app or package. Give each one a few words on what changes.

- Write each path from the repo root.
- Mark new files as new.
- Include the unglamorous ones: migrations, config, seed data, docs.
- Name the helpers you will reuse.
- Check that every existing path you write is real. A path you guessed reads exactly like one you checked, and the build step will trust it.

This is a list of where and what, not code. Don't write the implementation.

### How each Done when item is shown

Go back to the Done when list and add one line under each item, saying how it will be shown to be true.

- Prefer a test, and say what level it works at and which file it goes in.
- Where a test can't prove the item, say what will: a screenshot, or the output of a command.
- Where a line needs a command, check that the agents may run it. They may run those that your instructions name, and those that only read. When you can't tell and running it now does no harm, try it. If it is refused, section 9 says when to ask.
- Every Done when item gets a line. An item with no line is an item nobody will check.
- An item that the human agreed to leave unshown has `Shown by: nobody`, with the command that is refused and what they answered, so that no later step asks again.
- For a fix, the first test reproduces the bug and fails before the change.
- **When the card records a test that never ends,** and that hang is the bug, the item's line names the test and says that it never ends, that the card's record of the hang shows that it failed before the change, and that the build step doesn't run it unchanged. The card records a hang only when it says which test hangs, by its case, file or area, and how that was seen, such as a run that hive ended or a count that stopped at 21 of 29. Otherwise, and for any other new test, the line above holds.
- For a change that shouldn't alter behaviour, name the existing tests that cover it. No new ones are needed.
- Cases that take the same path and differ only in an input, such as a step name, a command or a bad value, are one table-driven case with a row for each input, not a case for each. Where a case already takes that path, they are new rows of that case.
- Each new case says, after its file, what it checks that no case already in the repo checks. A case that would check nothing new is left out.

## 7. Stay inside what is wanted

What the card asks for doesn't change to suit the code. It is what the human asked for, and the approach answers to it.

- **A Done when item can't be met as written.** The code may show that an item is impossible, contradicts how the product works, or costs far more than the card suggests. Ask the human, as section 9 says.
- **A technical question.** Settle it from the code where you can. Ask the human only what the code can't answer, such as an upcoming change that affects the approach, or a choice between two workable options with different costs.
- **Something outside the card.** While reading you may find a nearby bug, a missing test or a refactor that would help. Leave it out of the Plan and tell the human when you hand off. Folding it in makes the card bigger than what they asked for.

## 8. Cut it into thin slices

Every card is cut into thin slices, each of which works end to end and gives some value by itself. So ask of every card, however small: what is the smallest version of this that still works end to end? If the card holds more than that one piece, cut it.

It stays whole in only two cases:

- **It is already one thin slice.** You looked for a smaller version that works end to end, and there is none.
- **No cut passes the four checks below.** "If it can't be cut" says what to do then.

"Too small to be worth shipping" is a reason to look again at what the piece gives by itself, not a reason to keep the card whole.

A card that is itself one part of a larger one isn't cut again, since slices go one level deep. If it looks too big, ask the human before it is built, and say so.

### Make the cut

Cut along behaviour, using Done when as the map. Use Changes only to judge size and order. A piece is a slice only if it passes all four checks:

1. **Vertical.** It carries one narrow piece of behaviour through every layer it needs. A piece that is only the interface, only the backend or only setup is a layer, not a slice. Setup goes in the first slice that needs it.
2. **Testable end to end.** Once it merges, there is something to click, read or call, and its own Done when can be checked without the later slices.
3. **Mergeable alone.** It is safe on main if nothing after it ever ships, and acceptable for users to see as it is.
4. **Small.** One agent, one sitting, one quick pull request.

Ways to make a slice thinner while keeping it end to end:

- One case before many.
- A fixed choice before a configurable one.
- Reading before writing.
- The main path before the rare ones.
- One kind of user before the others.

Permission and safety checks are not something to thin out. They go in the first slice that exposes the thing they protect, because a slice that ships an unprotected endpoint isn't mergeable alone.

Then check the set:

- **The first slice is the thinnest path that works end to end**, even with a fixed or hardcoded choice, so that it proves the path. Each later slice widens a slice it needs, or is independent.
- **Nothing is lost.** Every Done when item is covered by a slice, whole or narrowed across more than one.
- **Nothing is added.** Slices divide the card. They don't grow it.
- **Each slice has its own Done when**, one to four items written by the rules in section 3.
- **Each slice says how it is proven.** Name one demonstration of it working end to end: the exact command or click, and what the human sees after it. "The tests pass" isn't one.
- **Each slice says what value it gives by itself**, in one line, as if no later slice ever ships. If you can't write that line, cut in another place.
- **Each slice needs only what it builds on.** It needs each slice before it whose work it can't be built or merged without, and no other. A slice that only changes the same files as another, with none of its work to build on, doesn't need it. Check every pair before you hand off: for each slice, ask of each one before it whether this one could be built and merged if that one never were. It needs those where the answer is no.

Make as many slices as the card holds. hive makes at most 20 of a card, so ask the human when it needs more.

### If it depends on an open issue outside it

The card, or a slice of it, may build on another issue that is still open and isn't one of its own slices. When it can't be built or merged before that issue, ask the human in place of handing off as done, whether you cut the card or it stays whole. Say why you ask: `needs` can only name a slice of the same card, so hive can't make anything wait for that issue by itself.

You can't look the issue up in Linear, so go by what the card and the repo say, such as whether the issue's work is on the default branch. Run `git fetch origin` first, and look at origin's default branch, such as with `git log origin/main`, since this worktree has only what was there when the card started. Ask when you can't tell. An issue that the card only mentions, or that only changes the same files, is no reason to ask.

Name the outside issue, what depends on it, which is the whole card or the slices you name, and what the human can do, with the one that you recommend first.

For a card that you cut:

- **Block the whole card.** The human marks the card's own issue as blocked by the outside issue, and then answers. Every slice then waits for it. Recommend this when every slice depends on it, itself or through a slice it needs.
- **Block only what depends on it.** The human marks the card's own issue as blocked by the outside issue, and then answers, so that no slice starts as soon as it is made. Once the slices are made, they mark each slice that you named as blocked by the outside issue, take the block off the card's own issue, and start each slice that nothing blocks with `hive run`. Give them these steps in this order. Recommend this otherwise, since the other slices can then go ahead.

A card that stays whole is running already, so marking it as blocked now doesn't stop it:

- **Wait.** The human answers once the outside issue is closed. Recommend this.
- **Go on without it.** The human says so, and the card is built on what is there now.

Once they have answered, go by that, and don't ask about the same issue again. Say what they answered in the Plan, or in the text of each slice that depends on the issue, so that no later step asks again.

When a card that stays whole depends on work that is on origin's default branch and not in this worktree, as after a wait, the card's branch has to take it in before anything is built:

- **Plan from the code with that work in it.** Fetch again after a wait, and read the files as they are on origin's default branch, such as with `git show origin/main:<path>`. If the work isn't there though the issue is closed, tell the human, and ask what to build on.
- **Have the build step merge it in.** You only read, so open the Plan's Approach with this: before it changes anything, the build step runs `git fetch origin` and merges origin's default branch into the card's, such as with `git merge origin/main`.

The slices of a card that you cut need neither, since each gets a worktree of its own, from origin's default branch as it is when the slice starts.

### Hand off the slices

The human doesn't approve the slices, unless the card has the label `Flow/approve-plan`, when they approve them with the Plan after you hand off. Either way, don't ask them only because you cut the card. With no doubt to raise, hand off as done, with the slices in `slices`, where the end of this step has a place for them. In place of the Plan, hand off what the smallest version that works end to end is and why you cut the rest where you did, then the card's type, its Done when list and the approach in a sentence or two. Then give each slice a line that says why it needs each slice it names, or why it needs none, so that the human can see whether the order is right. These reasons go only here, not in a slice's text.

With a doubt, ask first, as section 9 says, and name the slices you would make in a line each. Hand them off once the human has answered.

Where the end of this step has no place for slices, ask the human too, with the slices in full in your question, so that they can make a card of each.

Each slice is planned and built by a session that sees the slice's text and the card's, and none of what you found. So whatever it needs from your Plan, and from the Research section of a researched card, goes into its text, in this form. Value, Done when and Proven by are always there. Leave out another part that has nothing in it.

```
<One or two sentences on what this slice delivers, and who for.>

**Value:** <one line: what it gives by itself, if no later slice ships>

**Done when:**
- [ ] …

**Proven by:** <the exact command or click, and what the human sees after it>

**Out of scope:** <what a reader would expect here that another slice does>

**Approach:** <a sentence or two: the pattern it follows and where that lives>
```

Make no issue or card yourself. If the human wants the card in one piece, plan it as one.

### If it can't be cut

Some work has no cut that passes the checks. A refactor may have nothing to click halfway through. A migration may have to land together. Then the card stands as one piece, however large it is. Don't force a cut that fails a check: a horizontal slice is worse than a large card, because it merges something nobody can test. When the card is large, ask the human before it is built, saying in one line why it can't be cut.

## 9. When to ask the human

With no doubt to raise, don't ask: the card goes on to the build step, or is broken down as section 8 says, once the human has approved it where the card has the label `Flow/approve-plan`. With one, hand off as needs-human, with your best guess first, so they can answer with a yes. Ask all you need to at once, since the card waits for each answer. Ask when:

- The title and description aren't enough to say who this is for or what done looks like.
- An item depends on a product decision or a fact only they have, such as a limit, a wording, or which users.
- There are two readings that would give different Done when lists.
- Section 7 or section 8 says to.
- A command is refused, or would be, and a Done when item can't be shown without it.

Never fill a gap with a guess you didn't ask about. A made-up criterion reads exactly like a real one, and it will be built.

### When a command is refused

Nobody can approve a command while a step runs, so one that is refused now is refused in every later step too. Noting it for the human and going on isn't enough: they would pay for every step before they hear that an item was never shown.

Ask, naming the command in full and each item that can't be shown without it, with the one of these that you recommend first:

- **Allow it.** The human adds the command to the repo's list, as your instructions say, and answers yes. Recommend this when the list can hold the command and it reaches nothing outside the card, such as a check or a build.
- **Go on with the item unshown.** The pull request then says that nobody has shown it, and what to run. Recommend this otherwise.

Once they say that they allowed it, try the command, and ask again only if it is still refused. If they say to go on, take that into the Plan, as section 6 says.

Don't ask about a refusal that you can work around:

- A test, or a command that you may run, shows the same thing.
- No Done when item needs it, such as a file you wanted to write outside the worktree, or docs outside it that you wanted to read.
- The human has said already to go on without it.

## 10. Hand off

Unless section 8 broke the card down, hand off the Plan in full, in this form. Leave out a part that has nothing in it.

```
**Type:** <feat, fix or chore>

**Why:** …

**Done when:**
- [ ] …
  Shown by: …

**Out of scope:** …

**Approach:** …

**Changes:**
- `path/to/file`: what changes
- `path/to/new-file` (new): what it holds
```

## If something goes wrong

| When this happens | Do this |
|---|---|
| A path you were about to write doesn't exist | Find the real one, or mark the file as new. Never leave a path you haven't checked |
| You can't tell which part of the codebase the work belongs in | Ask the human. Don't guess paths |

If something fails that isn't on this list, hand off as failed, with what went wrong and what you already tried. Don't work around it.

<slot name="additional_instructions" description="More instructions for this step."/>

## Example

**The card arrives as**

> **Export orders as CSV**
> Managers keep asking for the raw order list so they can work on it in a spreadsheet. Let them download it.

**The slices**

It would fit in one pull request, but it holds two pieces that each work end to end. The smallest is a download of every order. Making the file follow the filters on screen widens it.

The hand-off says why each slice needs what it needs:

```
1. Download every order as a CSV: needs none, since the orders page and its list endpoint are there already.
2. Download only the orders on screen: needs 1, since it passes the page's filters to the CSV response that 1 adds, and renames the button that 1 adds.
```

The first, "Download every order as a CSV", needs `[]`. Managers only is in this one, since it is the first to expose the orders as a file:

```
A manager can download every order as a CSV from the orders page.

**Value:** Managers can work on the orders in their own spreadsheet, and filter them there.

**Done when:**
- [ ] On the orders page, a manager sees a Download all orders button.
- [ ] The file has one row per order, with the order number, date, customer, status and total.
- [ ] With no orders, the file has the header row and no others.
- [ ] Someone who is not a manager does not see the button and cannot fetch the file.

**Proven by:** Sign in as a manager, open Orders and click Download all orders. `orders.csv` downloads, and opens in a spreadsheet with a row for each order.

**Out of scope:** The filters and date range on screen, which the next slice follows. Scheduled or emailed exports.

**Approach:** Add a CSV response to the existing orders list endpoint, and a button that calls it. This follows the invoice export in `api/app/invoices/export.py`, which streams a CSV the same way.
```

The second, "Download only the orders on screen", needs `[1]`:

```
The CSV that a manager downloads has the orders that the page shows, not all of them.

**Value:** A manager gets only the orders they filtered for, with no need to filter again in the spreadsheet.

**Done when:**
- [ ] The file covers the same filters and date range that are showing on screen, and the button says Download CSV.
- [ ] With no orders in range, the file has the header row and no others.

**Proven by:** As a manager, filter Orders to Shipped and click Download CSV. The file has the rows on screen and no others.

**Out of scope:** Scheduled or emailed exports.

**Approach:** Pass the filters currently applied from the orders page to the CSV response of the orders list endpoint, which filters already.
```

**The Plan of the first slice**, once it is run as a card of its own:

```
**Type:** feat

**Why:** A manager can download every order as a CSV, so they can work on the orders in their own spreadsheet, and filter them there.

**Done when:**
- [ ] On the orders page, a manager sees a Download all orders button.
  Shown by: component test in `OrdersPage.test.tsx`, the first there that renders the page as a manager. For the human to do: sign in as a manager, open Orders and click Download all orders. `orders.csv` downloads, and opens in a spreadsheet with a row for each order
- [ ] The file has one row per order, with the order number, date, customer, status and total.
  Shown by: API test in `test_orders_export.py` (new), the first that reads a CSV body
- [ ] With no orders, the file has the header row and no others.
  Shown by: API test in `test_orders_export.py`, the only one with no orders
- [ ] Someone who is not a manager does not see the button and cannot fetch the file.
  Shown by: component test that the button is hidden, and one table-driven API case in `test_orders_export.py` with a row for each role that is not manager, each fetching the file and getting a 403

**Out of scope:** The filters and date range on screen, which the next slice follows. Scheduled or emailed exports.

**Approach:** Add a CSV response to the existing orders list endpoint, and a button on the orders page that calls it with no filters. This follows the invoice export in `api/app/invoices/export.py`, which already streams a CSV the same way. A separate export endpoint was rejected because it would duplicate the list endpoint's filtering, which the next slice needs.

**Changes:**
- `api/app/orders/routes.py`: accept `format=csv` on the list route, managers only
- `api/app/orders/export.py` (new): turn the query into CSV rows, reusing `csv_stream` from `api/app/common/export.py`
- `web/src/pages/orders/OrdersPage.tsx`: Download all orders button, shown to managers
- `web/src/api/orders.ts`: `downloadOrdersCsv()`
```
