# Your cards in an AI app

`hive remote` lets an AI app, on this computer or on [another machine](#an-app-on-another-machine), ask which spaces you have, how your cards stand, and [which routines run and how the last ones ended](#the-tool-list_routines), in every space at once or in one, how [the machines that run their tests](#the-tool-get_fleet) do, [which of hive's services run](#the-tool-list_services), [which runs of the tests wait and run](#the-tool-list_test_runs), [what your rented machines cost](#the-tool-get_rent_usage), and [what AWS billed](#the-tool-get_aws_bill). An app to which you give [the act token](#the-act-token) can also [stop a card](#the-tool-stop_card), [answer one](#the-tool-answer_card), [resume one](#the-tool-resume_card), and ask you to [approve one](#the-tool-approve_card) that waits at a gate or to [start one](#the-tool-start_card) for an issue, which you then confirm in Telegram. It is an [MCP](https://modelcontextprotocol.io) server, which speaks Streamable HTTP. Start it in a terminal, where it runs until you stop it, or have it [start by itself](#starting-it-at-login):

```sh
hive remote
```

It says at which URL it answers, which is `http://127.0.0.1:4484/mcp`, and which files have its two tokens. It never prints the tokens themselves.

- **It listens on `127.0.0.1` alone,** so no other computer reaches it, until you [name an address](#an-app-on-another-machine) for that. It says at its start how to.
- **`HIVE_REMOTE_PORT` sets another port,** and `0` takes any that is free.
- **One runs on a computer at most.** A second one says that one runs already, and ends with 1, or with 0 when launchd started it.
- **When hive itself has changed, it starts again** with the new code, at the same URL and with the same tokens.
- **While it stops, answers or resumes a card for an app, it doesn't end at once.** When you stop it then, or it starts again, it first waits until that has ended and the app has its answer, which can take 2 minutes. A second Ctrl-C ends it without that wait. launchd waits for only 30 seconds when it stops one that [it started](#starting-it-at-login), such as for `hive uninstall remote` or another install, and then kills it. In both cases the card is still stopped, answered or resumed, but the app gets no answer, and [the record](#the-record-of-what-apps-did) no line.
- **While it asks AWS for [the bill](#the-tool-get_aws_bill), it may not end at once either.** When it starts again with new code, it first waits until AWS has answered, which can take 45 seconds, or more for a bill in several pages. So it does when launchd stops it, but for 30 seconds at most, as above. A bill that came by then is kept, and answers the next call, though the app may get no answer to this one. A Ctrl-C ends `aws` too, so nothing is kept then.

## Starting it at login

On a Mac, one command has launchd start `hive remote` at once, at each login, and again when it crashes, is killed or ends with an error:

```sh
hive install remote
```

Another command stops that one, and has it start no more:

```sh
hive uninstall remote
```

- **Once you stop it, it stays off** until the next login. To have launchd start it at once, run `hive install remote` again. That also stops one that launchd started and starts it anew. So run it wherever this page says to start `hive remote` again, such as after a change to `~/.hive/address`.
- **One that runs already goes on,** such as one in a terminal, and the install says so. Once that one ends, launchd starts none before the next login or another install.
- **What it says goes to `~/.hive/remote.log`,** which only you can read. That has its URL, and when it doesn't run, such as when something else listens on its port, the reason.
- **Set `HIVE_REMOTE_PORT` in the profile of your login shell,** which on a Mac is `~/.zprofile`, as in `export HIVE_REMOTE_PORT=5000`, and then install it again. It gets nothing that you set only in a terminal or in `~/.zshrc`.

What `node` and the checkout of hive need for it, and what happens when nobody is signed in on the Mac's screen, is as for [the dispatcher](tests.md#a-dispatcher-that-starts-by-itself). For [`answer_card`](#the-tool-answer_card) and [`resume_card`](#the-tool-resume_card), which start a card's agent, `claude`, `gh` and `git` have to be on the `PATH` of a login shell too, as [for the watch](watching-the-cards.md#a-watch-that-starts-at-login). [`start_card`](#the-tool-start_card) reads an issue on GitHub with `gh` and one in Linear with the key in the keychain item `hive-linear`, or in `LINEAR_API_KEY`, and it is the notifier that then starts the card, so the notifier needs `claude`, `gh` and `git` for that. [`get_aws_bill`](#the-tool-get_aws_bill) needs `aws` on that `PATH`. The install doesn't check these, since an app that only reads needs no `claude`.

## The token

Each request needs the header `Authorization: Bearer <token>`. The token is in `~/.hive/remote/token`, which only you can read. With it, an app can only read. `hive remote` makes it the first time that it starts, and keeps it. For a new one, stop `hive remote`, remove the file and start it again. Then give the new one to each app that has the old one.

- **A request with neither this token nor the act token gets `401`,** and so does one with either token of [the dispatcher](tests.md#taking-turns-with-the-tests).
- **A request with an `Origin` header gets `403`,** also with the right token, since a browser sends that header for a web page.
- **hive's rules keep the Read tool of its agents from the folder,** as [What an agent can do](what-an-agent-can-do.md#what-an-agent-can-do) tells.

### The act token

A second token is in `~/.hive/remote/act-token`. An app that has it can do all that one with the first token can. It can also act on a card, with [`stop_card`](#the-tool-stop_card), [`answer_card`](#the-tool-answer_card) and [`resume_card`](#the-tool-resume_card), and ask you to approve or start one, with [`approve_card`](#the-tool-approve_card) and [`start_card`](#the-tool-start_card). `hive remote` makes it and keeps it as it does the first, and you get a new one in the same way.

- **Give an app the act token only when it is to act.** What an app reads, such as the text of a card, can steer its model, and with this token it can then stop your cards, answer them and resume them, and send you requests to approve or start one. Give every other app the first token.
- **What an app writes with `answer_card` reaches the card's agent as your own answer.** Nothing tells the agent that an app wrote it. So a model that something steered can have your agents do other things than you want, within [what an agent can do](what-an-agent-can-do.md#what-an-agent-can-do).
- **It approves at no gate.** Only you do that, in the terminal, in Herdr or in Telegram. With `approve_card`, an app only asks you to.
- **It starts no card.** With `start_card`, an app only asks you to.
- **With the first token, `tools/list` names none of these five tools,** and a call of one gives an error such as `stop_card needs the act token.`
- **When both files have the same token, it only reads.**
- **You can see afterwards what an app did,** in [the record](#the-record-of-what-apps-did).

## Connecting an app

Give the app the URL and the header, as an MCP server of the type HTTP. For Claude Code, that is:

```sh
claude mcp add --transport http hive http://127.0.0.1:4484/mcp --header "Authorization: Bearer $(cat ~/.hive/remote/token)"
```

For an app that is to act, put `act-token` in place of `token` at its end. Claude Code then keeps the token in its own settings too. To ask with no app, as a check:

```sh
curl -s http://127.0.0.1:4484/mcp \
  -H "Authorization: Bearer $(cat ~/.hive/remote/token)" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_cards","arguments":{}}}'
```

For another answer, put `{"name":"list_spaces","arguments":{}}`, `{"name":"list_services","arguments":{}}`, `{"name":"list_test_runs","arguments":{}}`, `{"name":"get_aws_bill","arguments":{}}` or `{"name":"list_cards","arguments":{"space":"acme"}}` after `"params":`. With [`get_card`](#the-tool-get_card), [`get_card_log`](#the-tool-get_card_log), [`get_card_handoffs`](#the-tool-get_card_handoffs), [`get_fleet`](#the-tool-get_fleet), [`list_routines`](#the-tool-list_routines) and [`get_rent_usage`](#the-tool-get_rent_usage), these are the eleven tools that read, and none of them changes a card, a routine, a repo, a space or a machine. The other tools are [`stop_card`](#the-tool-stop_card), [`answer_card`](#the-tool-answer_card), [`resume_card`](#the-tool-resume_card), [`approve_card`](#the-tool-approve_card) and [`start_card`](#the-tool-start_card).

## An app on another machine

An AI hub on another machine, such as a Mac mini, can ask too. On hive's machine, put its Tailscale address in `~/.hive/address`, and start `hive remote` again:

```sh
echo 100.101.102.103 > ~/.hive/address
```

It then answers at that address and at `127.0.0.1`, on the same port and with the same tokens, and at no other address of the computer. It says both URLs at its start. In the hub, add an MCP server of the type HTTP, which some apps call Streamable HTTP, with:

- **The URL** `http://100.101.102.103:4484/mcp`, with your address.
- **The header** `Authorization: Bearer <token>`. Copy the token by hand from `~/.hive/remote/token` on hive's machine, since the hub can't read it there. For a hub that is to act, copy [the act token](#the-act-token) from `~/.hive/remote/act-token` instead.

What to know of the address:

- **Use a Tailscale address,** since Tailscale encrypts what crosses its network. `hive remote` speaks plain HTTP, so on any other network, others may read the tokens and what it says of your cards, rented machines and AWS bill, and with the act token stop, answer and resume your cards, or ask you to approve or start one. It warns of that at each start when the address is neither Tailscale's nor the computer's own loopback, and runs all the same. It goes by the address alone, so it warns of another VPN too.
- **The dispatcher listens on it too.** The file is [the same one](tests.md#listening-on-one-address), so an address that you put there for the dispatcher's workers opens `hive remote` to that network as well, and the other way round. Each goes by the file as it is when it starts. To have both listen on `127.0.0.1` alone again, remove the file or empty it, and start both again.
- **`hive remote` doesn't start without it.** When the computer doesn't have the address just then, such as while Tailscale is off, or when the file can't be read or has something that isn't one IP address, such as a name or `0.0.0.0`, it says so and ends with 1. One that [launchd started](#starting-it-at-login) is then started again until it can listen there.

**Don't give the hub an SSH key to hive's machine.** What the hub reads can steer its model, and with a key it could then run any command there as you. With the first token alone, it can only read what `hive remote` answers, and with the act token it can also stop, answer and resume a card, or ask you to approve or start one.

### Who reaches the port

Have Tailscale's access rules let only the hub's machine reach the port of `hive remote`. The rules for [rented machines](rented-machines.md#make-an-image) let each of your own machines reach every port, and a new Tailscale network lets everything reach everything. What any rule allows is allowed, so a rule for the hub does nothing beside one of those. Put these in their place:

```json
"tagOwners": {
  "tag:hub": ["autogroup:admin"],
  "tag:rent": ["autogroup:admin"]
},
"grants": [
  {"src": ["tag:hub"], "dst": ["<hive's machine>"], "ip": ["tcp:4484"]},
  {"src": ["autogroup:member"], "dst": ["<hive's machine>"], "ip": ["tcp:22", "tcp:5900", "tcp:4483"]},
  {"src": ["autogroup:member"], "dst": ["<another machine of yours>", "tag:rent"], "ip": ["*"]},
  {"src": ["autogroup:member"], "dst": ["tag:hub"], "ip": ["tcp:22"]},
  {"src": ["tag:rent"], "dst": ["<hive's machine>"], "ip": ["tcp:4483"]}
]
```

- **Name each machine by its Tailscale address,** and every other one of your own in the third rule. `<hive's machine>` is the address in `~/.hive/address`.
- **Your own machines reach hive's machine only for SSH, screen sharing and the dispatcher,** which are ports 22, 5900 and 4483. Add any other port there that you use.
- **Give the hub's machine the tag `tag:hub`** in Tailscale's admin console. A machine with a tag is no longer one of your own there, so the rules for your own machines don't cover it. That is why SSH to the hub has a rule, the fourth. Add any other port of the hub that you use there, such as that of its app's page.
- **A hub that also runs `hive worker`** needs `tcp:4483` in the first rule too.
- **Rented machines, which are `tag:rent`, reach only the dispatcher.** So keep `tag:rent` out of every rule that allows 4484. If you rent none, leave out what names it.
- **With another port** in `HIVE_REMOTE_PORT` or `HIVE_DISPATCHER_PORT`, put that one in place of 4484 or 4483.

## The tool `list_spaces`

It takes no arguments. It gives each space in `~/.hive/spaces` with its repos, and why one of these can't be used:

```json
{
  "spaces": [
    {
      "name": "acme",
      "why": null,
      "repos": [
        { "name": "api", "why": null },
        { "name": "web", "why": "It leads to <path>, which isn't there" }
      ]
    },
    {
      "name": "beta",
      "why": "<path> names the factory small, which neither the space nor hive has.",
      "repos": [{ "name": "app", "why": null }]
    }
  ]
}
```

- **A space's `why`** says what is wrong with [the factory](spaces.md#spaces) that `factory` in its `hive.yaml` names, that the space is a link to where nothing is, that hive can't list its repos, or that it has no repo that hive can use. It is `null` when none of these is so.
- **What is wrong with that factory holds for each repo that has none of its own** under `repo-factories`, though the repo's own `why` is `null`. When the factory is for none of these repos, `why` names only the first of them. A repo with a good factory of its own still starts cards.
- **A repo's `why`** says that hive can't open the repo, that something is wrong with what `repo-factories` names for it, or that its factory isn't for it. It is `null` when none of these is so. No card starts either in a repo that is in more than one space, or by a link to another folder of a repo than its main one, and `why` doesn't say that. `name` is that of its link in the space's `repos`, so a repo with two links is there twice.
- **For a factory that is there but can't be used,** `why` names the file or folder that hive's first reason is about, as in `Its factory small can't be used: hive's reason is about stages/plan.md.` That may also be a file that isn't there. When git can't fetch what the factory imports, it says that instead, as in `git couldn't fetch what imports/base.yaml names`. It names no place where hive's reason doesn't start with one of a plain name, without a space. It doesn't give the reason itself, since that can quote a line of the file. Nor does it say why a `hive.yaml` isn't YAML, or what one names as a factory when that isn't one plain word: it then only says that the file `names a factory that hive can't find`. `hive factories` says all of these.
- **For [a factory that the repo holds itself](spaces.md#a-factory-that-a-repo-holds-itself),** `why` goes by origin's default branch as it was last fetched, and ends with `A card may start all the same, since hive then asks origin.` So it does when the repo doesn't have the factory, when the factory can't be used, as in `Its factory small can't be used as last fetched: …`, when it isn't for the repo, and when git doesn't know that branch. It doesn't when the repo has no origin, or when this computer can't keep the factory in `~/.hive/repo-factories`, since no card starts then.

hive reads each factory for this. So the first call after a factory names another commit to import [fetches that from GitHub](the-factory-spec.md#fetching-them) once. While GitHub doesn't answer, that can take a minute or more, and `hive remote` answers nothing else until then.

The tool fails and says so when hive can't read `~/.hive/spaces` or one of its own tokens, and also when a single space is a link to itself or has a folder `factories` that hive can't read. It then lists none of the spaces, and doesn't say which one it is. `list_cards` still gives the cards of the others, and names a space that is a link to itself in `unread`.

## The tool `list_cards`

It only reads. It gives the cards of every space in `~/.hive/spaces`, those that need you first. With `space`, it gives only those of the space of that name:

```json
{
  "cards": [
    {
      "issue": "LAB-12",
      "name": "lab-12-export-orders",
      "title": "Export orders",
      "repo": "api",
      "space": "acme",
      "status": "Asking",
      "line": "plan asks: As a CSV, or as JSON?"
    }
  ],
  "unread": [{ "space": "beta", "repo": "web", "card": "lab-7-log-in", "why": "its worktree can't be opened" }]
}
```

- **`issue`** is `null` for a card that came from no issue.
- **`status`** is the one that Agents in [Herdr](your-cards-in-herdr.md#your-cards-in-herdr) shows, and `line` says how the card stands.
- **`repo`** is the repo's name in the space. The cards of a repo that is in two spaces are there once, under the space whose name comes first. With `space`, they are under that one.
- **`unread`** has what couldn't be read, with `why`: a space, a repo of it or one card's worktree. `repo` and `card` are `null` where it isn't about one. The other cards are there all the same. With `space`, it has only what is of that space.

When hive can't read `~/.hive/spaces` itself, or one of its own tokens, the tool fails and says so. It also fails when `space` is no name of a space, in the same capitals, or is no text, and then names the spaces that there are.

## The tool `get_card`

It gives how one card stands, with all that it asks or why it is stuck, and only reads. It takes `card`, which is the card's issue, such as `LAB-12` or `#12`, in capitals or not, or the name of its worktree, exactly as `list_cards` gives it. In the `curl` above, the `params` are then `{"name":"get_card","arguments":{"card":"LAB-12"}}`. It gives:

```json
{
  "issue": "LAB-12",
  "name": "lab-12-export-orders",
  "title": "Export orders",
  "repo": "api",
  "space": "acme",
  "status": "Asking",
  "line": "plan asks: As a CSV, or as JSON?",
  "step": "plan",
  "asks": "As a CSV, or as JSON?\n\nI recommend a CSV, which opens in a spreadsheet.",
  "stuck": null,
  "cost": 1.25,
  "issueLink": "https://linear.app/acme/issue/LAB-12",
  "pullLink": null,
  "pull": null,
  "waits_for_you": null,
  "stands": "9f2c41d07ab35e68"
}
```

The first seven are those of `list_cards`. `stands` is always there, and each of the others is `null` where there is none:

- **`step`** is the step that the card stands on. It is `null` once the card has been through its steps, has merged, or was broken down into sub-issues and then stopped.
- **`asks`** is all that the card asks, when its status is `Asking` or `Approve?`. At a gate, that is what the step handed off, and then what the gate asks.
- **`stuck`** is why the card is stuck, when its status is `Stuck` or `No PR`. It is the same as `line`, and for a `Stuck` card, all that its last step said comes after an empty line. That isn't there when no step has said anything, when the card's run or its factory can't be read, or when it has been through its steps and its worktree is on no branch. It isn't there when a step crashed either: then only the first line of why is given, since the rest may name commands to run on this computer.
- **`cost`** is what the card's steps have cost so far, in US dollars. It is `null` when hive's log doesn't say.
- **`issueLink`** is `null` for a card that came from no issue.
- **`pullLink`** is there only for a card that has been through its steps and waits on its pull request, whose status is `On PR` or `See PR`, and only while a watch runs on the repo and has seen the pull request. So `null` doesn't say that there is none. A card that went back to a step, as for a failed check, may have one, and so may one that has merged, or whose worktree is on no branch.
- **`pull`** is what a watch last said of the card, such as what its pull request waits for. Of a card at `See PR`, it can be:

  ```json
  {
    "state": "open",
    "says": "ready to merge, https://github.com/acme/api/pull/1, but no check has run on it",
    "needs_you": true,
    "seen": "2026-01-05T09:21:30.000Z"
  }
  ```

  `state` is how the pull request stood then: `none`, `open`, `closed` or `merged`, or `null` when GitHub couldn't be asked. `says` is the first line of what the watch said, `needs_you` is whether the card waited for you, and `seen` is when the watch looked, in UTC. `pull` is `null` when no watch has looked at the card, or when its run has another number of hand-offs now than then. It is `null` too when hive can't read what the watch saved. Unlike `pullLink`, it is also there while no watch runs, and for a card at any other status. A watch saves nothing new of a card while that works, or while its worktree is on no branch. So of a card that was answered or resumed, `pull` is from before that until its step has handed off. `status` says how the card stands now, and `seen` how old `pull` is.
- **`waits_for_you`** is there while an approval that an app asked for with [`approve_card`](#the-tool-approve_card) waits for you, as in `{ "lapses": "2026-01-05T09:36:30.000Z" }`, which is when that ends, in UTC. It is `null` too when hive can't read the requests that wait.
- **`stands`** tells whether the card still stands as it did. It is another text once the card's status, its step, what it asks or how many hand-offs its run has is another, once a stuck card has gone on and is stuck again, also at the same step, once another run is in its worktree, or once hive can't tell the step any more or can tell it again, and the same one until then. It says nothing else, and is only for giving back to [`stop_card`](#the-tool-stop_card), [`answer_card`](#the-tool-answer_card), [`resume_card`](#the-tool-resume_card) and [`approve_card`](#the-tool-approve_card).

When hive can't read a card's run, or there is none, it can't tell its issue, step, cost or links, nor what it asks, so these are `null` too, and `line` says why. When it can't read the card's factory, `step`, `asks` and `pullLink` are. `pull` can still be there in each of these cases, but not when hive can't tell how many hand-offs the run has, as when there is no run.

The tool fails, and says why, in these cases:

- **No card has that issue or name.** It then also names each space, repo and card's worktree that couldn't be read, with why, since the card may be there. It names each card whose run can't be read or isn't there too: hive can't tell the issue of such a card, so only its name finds it.
- **Several cards have it,** such as the `#12` of two repos. It lists each by its issue, name, repo and space, so that the app can ask again by a name that only one has. Cards of the same name in two repos can't be told apart so, unless their issues differ.
- **`card` isn't there or is no text,** or something else is given too.
- **`list_cards` would fail too.**

## The tool `get_card_log`

It gives the last lines of hive's log on one card, the oldest of them first, and only reads. They are those of the card's current run, and none of an earlier card of the same name. It takes `card` as `get_card` does, and `lines`, which is how many to give, from 1 to 100. Without `lines`, it gives 20. In the `curl` above, the `params` are then `{"name":"get_card_log","arguments":{"card":"LAB-12","lines":5}}`. It gives:

```json
{
  "lines": [
    { "time": "2026-01-05T09:00:00.000Z", "step": "plan", "event": "started" },
    { "time": "2026-01-05T09:04:10.000Z", "step": "plan", "event": "done", "next": "build", "seconds": 250, "cost": 1.25 },
    { "time": "2026-01-05T09:04:11.000Z", "step": "build", "event": "started" },
    { "time": "2026-01-05T09:20:00.000Z", "step": "build/tests", "event": "started" },
    { "time": "2026-01-05T09:21:30.000Z", "step": "build/tests", "event": "failed", "seconds": 90, "tests": 212, "failedTests": ["an export with no orders has only its header"] }
  ]
}
```

There is a line as each thing starts, and mostly one as it ends. A card with no line yet, or whose start was cut off, gives `{"lines":[]}`. Each line has `time`, `step` and `event`, and the others only where the log has them:

- **`time`** is when the line was written, in UTC.
- **`step`** is the step's name. `/tests` after it is for the tests that the step ran, `/score` for a judge that grades the step or the whole card, and `/taken` for when you took the step over with `hive take`.
- **`event`** is `started`, or how it ended. For a step that is `done`, `needs-human`, `failed`, `crashed` or `killed`, for tests `passed` or `failed`, for a judge `scored`, `crashed` or `killed`, and for what you took over `ended` or `killed`. What only started may still run, or it ended with no line of that: as when it was stopped, when the tests couldn't be run, such as with no `just` there, or when its hive ended with no chance to say so, as when the power went. The log doesn't tell which.
- **`next`** is the step that the card goes to once this one is done, or `end`.
- **`seconds`** is how long it took. For tests, that counts their wait in line for a machine too.
- **`cost`** is what it cost, in US dollars.
- **`tests`** is how many tests ran, and **`failedTests`** has the names of those that failed.
- **`why`** is why a step or a judge crashed. Only its first sentence is given, since the rest may name commands to run on this computer.
- **`label`** is what a judge gave, and **`score`** that label's score, from 0 to 1.

The tool fails, and says why, in these cases:

- **`get_card` would fail too** for that `card`.
- **`lines` is no whole number from 1 to 100.** Text such as `"5"` is none either.
- **hive can't read the card's run or its log.** `get_card` still gives such a card.

## The tool `get_fleet`

It gives the machines that run the tests, the level at which hive [rents more of them by itself](rented-machines.md#let-hive-rent-by-itself), and what it last did to rent and give back. It only reads, and takes no arguments. In the `curl` above, the `params` are then `{"name":"get_fleet","arguments":{}}`. It gives:

```json
{
  "dispatcher_runs": true,
  "machines": [
    { "name": "this Mac", "rented": false, "price": null, "tier": 1, "state": "free", "why": null, "run": null },
    { "name": "mini-1", "rented": false, "price": null, "tier": 2, "state": "lost", "why": "the connection to its worker broke", "run": null },
    { "name": "ubuntu@rent-15", "rented": true, "price": 0.16, "tier": 1, "state": "busy", "why": null, "run": 812 }
  ],
  "level": "moderate",
  "level_until": "2026-01-05T11:00:00.000Z",
  "refused": null,
  "did": [
    { "time": "2026-01-05T09:12:00.000Z", "did": "rented", "machines": ["rent-15"], "why": "3 runs waited, with 0 of 8 rented" }
  ]
}
```

- **`dispatcher_runs`** is whether [the dispatcher](tests.md#taking-turns-with-the-tests) runs on this computer. While it doesn't, `machines` is empty, though some may be rented. The level and `did` are there all the same.
- **`machines`** has each machine that the dispatcher lists, this computer first, as `this Mac`, and the others by name.
  - **`rented`** is whether the machine has [a price](tests.md#what-rented-machines-cost), and **`price`** is that, in US dollars for an hour. It is `null` for one that isn't rented.
  - **`tier`** is its [tier](tests.md#running-the-tests-on-other-machines). A run goes to a free machine of the lowest one.
  - **`state`** is `busy` while it runs tests, also when it was switched off since, `free` when it has none, and `off` when it is switched off. You do that, and so does hive itself to give a rented machine back. It is `held` when it gets no runs since some failed on it before any test started, and `lost` when the dispatcher doesn't hear from it or can't use it.
  - **`why`** is the first sentence of why it is held or lost, and otherwise `null`.
  - **`run`** is the number of the run that it has, or `null`.
- **`level`** is the one that holds now: `off`, `low`, `moderate`, `aggressive` or `max`. **`level_until`** is when it ends, in UTC, or `null` when it was set from now on.
- **`refused`** is the first sentence of what went wrong when hive tried to rent a machine, or when it asked AWS which ones are rented, such as with a sign-in that has ended. It is there while the dispatcher still gives that, and otherwise `null`. hive also asks AWS that when it has none to rent, and `did` then has no `refused` line for it. When AWS refused the launch, `refused` is what AWS said. When AWS gave no clear answer to one, the machine may be there all the same. It doesn't say that hive can't read [the figures that you set for the levels](rented-machines.md#see-the-figures-that-you-set-and-put-them-back), without which it may rent none: `hive rent level` does.
- **`did`** has the newest 20 lines of [what the dispatcher rented and gave back, and which rents were refused](rented-machines.md#see-what-the-dispatcher-rented-and-gave-back-and-why), the oldest first. Each has `time`, in UTC, `did`, which is `rented`, `gave-back` or `refused`, the names of the `machines` that it is about, and `why`. Changes of the level aren't in it. A name there has no user before it, so the `rent-15` of `did` is the `ubuntu@rent-15` of `machines`.

It goes by hive's own files and by what the dispatcher says. It asks AWS nothing, and connects to none of the machines. So a machine that is rented but has never connected to the dispatcher isn't in `machines`.

The tool fails as a whole, and says why in one sentence, when hive can't read the level, the prices, what the dispatcher did or one of its own tokens, and when a dispatcher runs but can't be reached, doesn't say how its machines stand or is of an older hive.

## The tool `get_rent_usage`

It gives what [the rented machines](rented-machines.md) cost, and how much of that was for time with no run, and only reads. It takes no arguments. In the `curl` above, the `params` are then `{"name":"get_rent_usage","arguments":{}}`. It gives the figures that [`hive rent usage`](rented-machines.md#see-how-much-of-their-time-had-a-run) and [`hive machine price`](tests.md#what-rented-machines-cost) print on this computer:

```json
{
  "periods": {
    "today": { "up_hours": 4.1, "run_hours": 1.02, "cost": 0.53, "idle_cost": 0.4 },
    "7_days": { "up_hours": 24.36, "run_hours": 5.87, "cost": 3.17, "idle_cost": 2.4 },
    "30_days": { "up_hours": 24.36, "run_hours": 5.87, "cost": 3.17, "idle_cost": 2.4 }
  },
  "levels": [
    { "level": "aggressive", "up_hours": 12.36, "run_hours": 1.01, "cost": 1.61, "idle_cost": 1.48 },
    { "level": "low", "up_hours": 12, "run_hours": 4.86, "cost": 1.56, "idle_cost": 0.92 }
  ],
  "before": { "stretches": 2, "cost": 0.64 },
  "up_now": [
    { "name": "mini-2", "price": 2, "since": null, "cost": 0 },
    { "name": "ubuntu@rent-48213", "price": 0.357, "since": "2026-12-20T19:02:11.000Z", "cost": 5.36 }
  ],
  "spent": { "today": 3.21, "7_days": 9.17 }
}
```

**The figures are hive's own,** from the hours that each machine was up and its price, and not what AWS bills. The tool doesn't ask AWS. Costs are in US dollars, and a day begins at midnight by the local time of this computer. Hours and costs are rounded to 2 places after the point.

- **`periods`** has the columns of `hive rent usage`: for how many hours the machines were up, how many of those had a run, what they cost, and how much of that was for the time with no run. It is `null` when nothing was counted in the last 30 days.
- **`levels`** has the same for each [rent level](rented-machines.md#let-hive-rent-by-itself) in the last 30 days, the one with the most idle cost first. It is empty when `periods` is `null`.
- **`before`** has in how many stretches machines were up in the last 30 days from before hive kept the runs, and what those cost. `periods` and `levels` leave that time out.
- **`up_now`** has each machine with a price, also one that isn't connected, whose `since` is `null`. For one that is, `since` is when it connected, in UTC. `price` is for an hour, and isn't rounded. `cost` is what it has cost so far since it connected, which is 0 for one that has been gone for 5 minutes, though `spent` still has what that one cost.
- **`spent`** has what all rented machines cost today and in the last 7 days. The time of a machine that is still up counts here, but not yet in `periods`: it counts there once the machine has left, or once its price has changed, for the time before that. With no dispatcher running, a machine that has left since counts in `periods` only once one has started again.

With no dispatcher running, `up_now` and `spent` go by what the last one saved, as `hive machine price` does. The dispatcher gets 5 seconds to answer.

The tool fails, and gives the first sentence of why, in these cases:

- **hive can't read a file of the figures,** which are `~/.hive/rented.jsonl`, and `up` and `prices` in `~/.hive/dispatcher`.
- **The dispatcher runs, but can't be reached or doesn't answer,** or it is of an older hive and can't say how a machine stands or what all of them cost.
- **hive can't read one of its own tokens.**
- **It is given an argument.**

## The tool `get_card_handoffs`

It gives the last hand-offs of one card, the oldest of them first, and only reads. So an app can tell what the card's plan or review said, also once later steps have run. They are those of the card's current run, and none of an earlier card of the same name. It takes `card` as `get_card` does, and `last`, which is how many to give, from 1 to 20. Without `last`, it gives 5. In the `curl` above, the `params` are then `{"name":"get_card_handoffs","arguments":{"card":"LAB-12","last":3}}`. It gives:

```json
{
  "handoffs": [
    { "step": "plan", "text": "As a CSV, or as JSON?", "next": null, "asked_you": true, "answers": ["As a CSV."], "note": null },
    { "step": "plan", "text": "The plan: a button that downloads a CSV.", "next": "build", "asked_you": false, "answers": [], "note": null },
    { "step": "build", "text": "Built, with a test.", "next": "review", "asked_you": false, "answers": [], "note": null }
  ],
  "of": 3
}
```

There is one for each time that a step ended by itself. A step that crashed or was stopped has none. One that an older hive [skipped](step-keys.md) has one too, though no agent ran at it, and its `text` is hive's own, as in `hive skipped qa.` `of` is how many the run has in all, however many are given. A card whose first step hasn't ended yet gives `{"handoffs":[],"of":0}`. Each hand-off has all of these:

- **`step`** is the step's name.
- **`text`** is what the step handed on, what it asked, or why it failed.
- **`next`** is the step that it sent the card to, or `end` after the last one. It is `null` when the step wasn't done, as when it asked or failed. The card may have gone elsewhere since, as when you asked for changes at a gate, or for what `note` says.
- **`asked_you`** is whether the step stopped to ask you something. It is `false` for one that was done and then waited at a gate.
- **`answers`** has what you answered to that, or said at the gates after the step, in turn. It also has what you said to do instead while the card's breakdown into sub-issues wasn't finished. What you told a card that was stuck at a step isn't in it.
- **`note`** is what [the watch](watching-the-cards.md) sent the card back for after this hand-off, such as a failed check, a conflict or your review, with what that said. It is `null` when there was nothing.

The tool fails, and says why, in these cases:

- **`get_card` would fail too** for that `card`.
- **`last` is no whole number from 1 to 20.** Text such as `"5"` is none either.
- **hive can't read the card's run, or there is none,** as when the card's start was cut off. `get_card` still gives such a card.

## The tool `list_routines`

It gives the [routines](routines.md#routines) that run on the repos of every space, and of each repo the 10 that ended last. It only reads, and starts and stops none. With `space`, it gives only those of the space of that name. In the `curl` above, the `params` are then `{"name":"list_routines","arguments":{}}`, or `{"name":"list_routines","arguments":{"space":"acme"}}`. Those that run come first, and then those that ended, each the newest first:

```json
{
  "routines": [
    { "space": "acme", "repo": "api", "routine": "dead-code", "started": "2026-01-05T09:30:00.000Z", "ended": null, "how": "running", "report": null, "card": null },
    {
      "space": "acme",
      "repo": "web",
      "routine": "flaky-tests",
      "started": "2026-01-05T08:00:00.000Z",
      "ended": "2026-01-05T08:50:00.000Z",
      "how": "reported",
      "report": "10 runs on 4f2a91c: 9 passed, 1 failed.\n\n…",
      "card": "LAB-123"
    }
  ],
  "unread": []
}
```

- **`repo`** is the repo's name in the space. The routines of a repo that is in two spaces are there once, as its cards are in [`list_cards`](#the-tool-list_cards).
- **`started`** and **`ended`** are in UTC. `ended` is `null` while the routine runs, and also when it was killed with no chance to note its end. `started` is `null` for a routine that an older hive did, which didn't note it.
- **`how`** is `running`, `reported` when it left a report, `stopped` by Ctrl-C or by Stop in Herdr, `killed`, or `failed`. One that has no line for its end, and whose process is gone, was killed.
- **`report`** is the report that hive [kept](routines.md#what-a-routine-does-and-keeps), which starts with hive's own count of the runs of the tests. When the agent gave no report, it has that count and the first sentence of why. It is `null` when the routine left none, and when you deleted it.
- **`card`** is the name of the issue that the routine's card was made, or was added to as a comment. It is `null` when there is none, as when the card was only printed.
- **`unread`** is as in `list_cards`, with `card` always `null`. A repo is in it once, with the first reason, when its record of routines or one of their reports can't be read, or when hive can't tell whether a routine's process goes on. All that can be read of the repo is there all the same: a routine whose report can't be read has `null` as `report`, and one whose process hive can't tell of isn't there. hive doesn't follow a link in the place of the record, of a report, of its folder or of `hive-reports`, and counts it as one that it can't read. It looks at these folders right before it reads a report, so one that becomes a link in between is followed.

hive goes by [its record of the routines](routines.md#what-a-routine-does-and-keeps), where a routine runs from its first line until the line of its end. [The view Routines in Herdr](your-cards-in-herdr.md#the-view-routines) goes by the routine's checkout for that, so for a moment as one starts or ends, the two can differ.

The tool fails when `list_cards` would for that `space`, with the same text.

## The tool `list_services`

It says which of hive's services run on hive's computer, as the tile Services in [Herdr](your-cards-in-herdr.md#your-cards-in-herdr) shows, and starts and stops none. A card in Todo that doesn't start is mostly a [watch](watching-the-cards.md#watching-the-cards) that doesn't run. It takes no arguments. In the `curl` above, the `params` are then `{"name":"list_services","arguments":{}}`. It gives:

```json
{
  "dispatcher": { "runs": true, "since": "2026-01-05T07:58:12.000Z" },
  "notifier": { "runs": false, "since": null, "paired": true },
  "remote": { "runs": true, "since": "2026-01-05T07:58:14.000Z" },
  "watches": [
    { "space": "acme", "repo": "api", "runs": true, "since": "2026-01-05T08:01:40.000Z" },
    { "space": "acme", "repo": "web", "runs": false, "since": null }
  ],
  "unread": [{ "space": "beta", "repo": "app", "why": "It leads to <path>, which isn't there" }]
}
```

- **`runs`** says whether the service runs, and **`since`** when it started, in UTC. A service that started again by itself, as each does once hive itself has changed, has the time of that. `since` is `null` when the service doesn't run.
- **`dispatcher`** is [`hive dispatcher`](tests.md#taking-turns-with-the-tests), and **`notifier`** is [`hive notifier`](telegram-notifications.md#telegram-notifications). `paired` says whether a Telegram chat is paired with hive, also while the notifier doesn't run. It doesn't say which.
- **`remote`** is `hive remote` itself, which runs whenever it answers.
- **`watches`** has a line for each repo of each space, in the order of `list_spaces`. A repo that is in two spaces has a line in each, and so has each link of a repo with two links in one space. It doesn't say which issues a watch starts, which `hive watching` does.
- **`unread`** has each space and repo that couldn't be read, with `why`. `repo` is `null` where it is about the whole space. Such a repo has no line in `watches`, since hive can't tell whether a watch runs for it. All the rest is there all the same.

The tool fails, and says so, when hive can't read `~/.hive/spaces` itself or one of its own tokens. It also fails when hive can't tell whether the dispatcher, the notifier or `hive remote` runs, or whether a chat is paired. Then it only says `hive couldn't list the services. What hive remote prints says why.`

## The tool `get_aws_bill`

It gives what AWS billed on each of the last days, how much of that was EC2, and how much was for [the machines that hive rented](rented-machines.md), without their disks, as AWS Cost Explorer has it. It changes nothing at AWS. hive's own figures, which [`get_rent_usage`](#the-tool-get_rent_usage) gives, leave out disks, data transfer and the real spot price. Here, the disks of the rented machines are in `ec2`, and not in `rented`. It takes `days`, which is how many days to give, from 1 to 30. Without `days`, it gives 7. In the `curl` above, the `params` are then `{"name":"get_aws_bill","arguments":{}}`, or `{"name":"get_aws_bill","arguments":{"days":2}}`, which gives:

```json
{
  "asked": "2027-01-01T09:21:30.000Z",
  "tag_active": true,
  "days": [
    { "day": "2026-12-30", "account": 16.78, "ec2": 16.69, "rented": 15.2, "estimated": true },
    { "day": "2026-12-31", "account": 4.1, "ec2": 3.95, "rented": 3.6, "estimated": true }
  ],
  "sums": { "account": 20.88, "ec2": 20.64, "rented": 18.8 },
  "services": [
    { "service": "Amazon Elastic Compute Cloud - Compute", "cost": 19.87 },
    { "service": "EC2 - Other", "cost": 0.77 },
    { "service": "AWS Secrets Manager", "cost": 0.24 }
  ]
}
```

- **`days`** has a line for each of the last days that had ended when AWS was asked, the oldest first. A day of AWS begins at midnight in UTC.
- **`account`** is what the whole account cost that day, and **`ec2`** the sum of the services `Amazon Elastic Compute Cloud - Compute` and `EC2 - Other`, the second of which has the disks and the data transfer.
- **`rented`** is what the resources with the tag `hive-rent` of the value `yes` cost, which are the machines that hive rented. It leaves out their disks, since hive tags only the machine itself. What the disks cost is in `ec2`, with that of all other disks of the account, so renting cost more than `rented` says. It is `null` while that tag isn't active as a cost allocation tag, and **`tag_active`** says whether it is. It counts only from the day that [you made the tag active](#making-the-tag-active).
- **`estimated`** is whether AWS says that the day's figures aren't final.
- **`sums`** has the same costs over all of these days, and **`services`** the 10 services that cost the most in them, the dearest first.
- **Each cost is in US dollars, rounded to the cent.** The sums are rounded only once they are summed, so they can differ by some cents from the sum of the lines.
- **`asked`** is when AWS was asked, in UTC.

**An answer that isn't kept costs up to 3 cents at AWS,** since AWS takes a cent for each request to Cost Explorer, and a cent more for each further page when the bill is so long that AWS gives it in several. So once AWS has given the bill, hive asks for no other for 3 hours. It asks for 30 days each time, and keeps the answer in `~/.hive/remote/bill.json`, which only you can read. Each call within 3 hours of `asked` is answered from that file, whatever `days` is, also after `hive remote` has started again, and also once another day has ended or you have made the tag active or named another profile. To have AWS asked anew before that, remove the file. Nothing is kept of a call that failed, so the next one asks again, and may cost as much.

**hive asks with [the profile that you named](rented-machines.md#rent-and-give-back-with-hive) with `hive rent profile`,** or else with this computer's own sign-in. It needs the permissions `ce:GetCostAndUsage` and `ce:ListCostAllocationTags`. When hive made the user `hive-rent` for you before this tool was there, run this once, so that the profile may read the bill:

```sh
hive rent profile --make --yes
```

The tool fails in these cases:

- **AWS refuses, can't be reached or gives no answer to a request in 15 seconds, or there is no `aws` command.** It then says `hive couldn't read the bill at AWS.` and the first sentence of why, such as `Unable to locate credentials.` An ARN shows there as `<arn>`, an account's id as `<account>` and the id of an access key as `<key>`. It says the same with why when the profile that you named can't be read, or what `aws` answers isn't the bill.
- **`days` is no whole number from 1 to 30.** Text such as `"5"` is none either.
- **hive can't read one of its own tokens.**
- **hive can't read `bill.json`, or can't save it.** It then only says `hive couldn't read the bill at AWS. What hive remote prints says why.`

### Making the tag active

AWS counts the costs of a tag only once you have made it active. Do that with a sign-in of the account that pays, since the profile `hive-rent` may not: in the AWS console, under Billing and Cost Management, in Cost allocation tags, choose `hive-rent` and activate it. Or run:

```sh
aws ce update-cost-allocation-tags-status --cost-allocation-tags-status TagKey=hive-rent,Status=Active
```

AWS can take a day to make it active. It lists the tag there only once a machine with it has run, which can take a day too.

## The tool `list_test_runs`

It lists the runs of the tests that [the dispatcher](tests.md#taking-turns-with-the-tests) of hive's computer has waiting or running, and only reads. It takes no arguments. In the `curl` above, the `params` are then `{"name":"list_test_runs","arguments":{}}`. It gives:

```json
{
  "dispatcher_runs": true,
  "runs": [
    { "id": 412, "checkout": "lab-12-export-orders", "areas": [], "shard": "2/4", "status": "running", "machine": "you@mini-1", "started": "2026-01-05T09:20:00.000Z" },
    { "id": 414, "checkout": "lab-7-log-in", "areas": ["login", "session"], "shard": null, "status": "waiting", "machine": null, "started": null }
  ]
}
```

- **`dispatcher_runs`** says whether the dispatcher runs. While it doesn't, `runs` has what it left, and [what became of each](tests.md#when-the-dispatcher-stops) depends on where it was. None of those that wait starts then. One on hive's own computer stopped with the dispatcher, though its `status` is still `running`, and starts from the beginning once a dispatcher runs again, if its `hive test` still waits for it. One on another machine may go on there, or may have ended since.
- **`runs`** has the runs that run and then those that wait, each in the order of their numbers. That isn't always the order in which those that wait will start, since [the queues take turns](tests.md#taking-turns-with-the-tests). With nothing to run, it is empty, and so it is when no dispatcher has ever run.
- **`id`** is the run's number, which `hive dispatcher cancel` takes. The tool itself cancels nothing.
- **`checkout`** is the name of the folder that the run was handed in from, which for a card is the name of its worktree, as `list_cards` gives it. It is `null` for a run that a much older hive left.
- **`areas`** has the test areas that the run is of, and is empty for all the tests. **`shard`** is the part of those that it is, such as `2/4`, or `null` when they weren't split. Each shard is a run of its own. So is each area that the repo [pins to one machine](tests.md#a-test-area-that-runs-on-one-machine), and the run of the rest leaves that out, which the answer doesn't say.
- **`status`** is `running` or `waiting`, as the dispatcher last kept it.
- **`machine`** is the machine that has the run, and **`started`** since when, in UTC. Both are `null` while it waits. hive's own computer has the name in `~/.hive/name`, or `this Mac` with none. The answer doesn't say which name that is, and [`get_fleet`](#the-tool-get_fleet) always calls it `this Mac`.

It has no run that has ended, and doesn't say how far a run is or what it printed.

The tool fails, and says so, when hive can't read one of its own tokens or the dispatcher's table of the runs, as in `hive can't read the dispatcher's runs: file is not a database`, also when that, or a folder of hive's that it is in, is a link to where nothing is. When hive can't tell whether the dispatcher runs, it only says `hive couldn't list the test runs. What hive remote prints says why.`

## The tool `stop_card`

It stops a card that is working, as `hive stop` does in the card's worktree, and needs [the act token](#the-act-token). It takes `card` as `get_card` does, and `stands`, which is what `get_card` gave as `stands` of the card. In the `curl` above, with `act-token` in place of `token`, the `params` are then `{"name":"stop_card","arguments":{"card":"LAB-12","stands":"9f2c41d07ab35e68"}}`. It answers once the card's agent has ended, with the card as `get_card` then gives it. A card that was stopped stays so until you go on with it, such as with `hive resume`, or an app does with one of the next two tools. Until then, `hive watch` lists it as `stopped by an app`. But when it was held already as it worked, as when you were just stopping it too, it is listed as stopped by whoever did that.

It stops the card only while that is working and still stands as `stands` says. So an app can't stop a card that has moved on since the app read it. The card may still move on in the moment between that check and the stop, and is then stopped where it has got to.

Otherwise the tool fails, and says why. Each of these texts goes on with how the card stands now, as in `It is now Asking: plan.`:

- **`Not stopped: the card is no longer working where it was.`** It isn't working, or `stands` is of another moment.
- **`Not stopped: hive can't tell which step the card is on, so it can't tell whether the card is where it was.`** The card works, but its factory can't be read by now, or something other than hive has changed its run. The app can ask `get_card` again and give the `stands` of now, which has no step in it, and `stop_card` then stops the card. That `stands` is still good once hive can tell the step again, unless the card has moved on since.
- **`Not stopped: the human has the card's step, so there is nothing to stop.`** You took the step over with `hive take`, and still have it.
- **`Not stopped: hive can't read the card's run, so it can't tell whether the card is where it was.`** Stop such a card with `hive stop` in its worktree.
- **`Not stopped: hive couldn't stop the card. What hive remote prints says why.`** `hive stop` failed, and the card works on. What it said is only in what `hive remote` prints, since it names folders and commands on this computer.
- **`The card was told to stop, but it hasn't ended yet.`** Its agent was interrupted and is still at work after 20 seconds. No watch runs another step of the card.

It fails with other texts in these cases:

- **The card was stopped, but can't be read any more,** such as when its worktree has gone. It then says `The card was stopped, but hive can't give how it stands now.` and why. When `hive stop` ended with an error, it says `told to stop` in place of `stopped`.
- **`get_card` would fail too** for that `card`.
- **`stands` isn't there or is no text,** or something else is given too.
- **It can't be [recorded](#the-record-of-what-apps-did).** Nothing is stopped then.

When `hive stop` stops the card but GitHub may still merge its pull request by itself, the answer is the card, and only what `hive remote` prints says so.

## The tool `answer_card`

It answers what a card asks, or tells a card that is stuck what to do differently, as `hive answer "<text>"` does in the card's worktree, and needs [the act token](#the-act-token). It takes `card` and `stands` as [`stop_card`](#the-tool-stop_card) does, and `text`, which has 1 to 4,000 characters. In the `curl` above, with `act-token` in place of `token`, the `params` are then `{"name":"answer_card","arguments":{"card":"LAB-12","stands":"9f2c41d07ab35e68","text":"As a CSV."}}`. It answers once the card is under way, with the card as `get_card` then gives it, and the card runs on by itself.

**It approves no gate.** A card whose status is `Approve?` is yours to answer, and the tool refuses it, whatever `text` is. `hive answer` itself refuses it too when an app has it run, so a card that comes to a gate just after the tool looked at it isn't approved either.

It answers the card only while that still stands as `stands` says. The card may still move on in the moment between that check and the answer, and what it then asks gets the text, unless that is a gate.

Otherwise the tool fails, says why, and changes nothing. Each of these texts but that of a gate goes on with how the card stands now, as in `It is now Working: build.`:

- **`Not answered: the card waits at a gate, and answer_card approves none. Ask for the approval with approve_card.`** [`approve_card`](#the-tool-approve_card) asks you to approve it.
- **`Not answered: the human has the card's step.`** You took the step over with `hive take`, and still have it.
- **`Not answered: this was already answered.`** The question that the app read has its answer by now, from you or from an app.
- **`Not answered: the card no longer stands as it did.`** `stands` is of another moment.
- **`Not answered: the card takes no answer as it stands.`** It works, say, or waits on its pull request, or hive can't read its run or its factory.

When `hive answer` was run but ended with an error or took too long, what it said is only in what `hive remote` prints, since it names folders and commands on this computer. The tool then gives the first of these that is so, or one of the texts above when the card has moved on:

- **`hive was told to answer the card, but didn't say within 2 minutes that it goes on. It may still.`** `hive remote` then ended `hive answer`, but what that started may go on.
- **`hive was told to answer the card, which ended with an error, and hive can't read the card's run, so it can't tell what came of that.`** The answer may be kept or not.
- **`The card was given the answer, but couldn't go on. What hive remote prints says why.`** The answer is kept, so once what is wrong is put right, `resume_card` or `hive resume` goes on with it.
- **`Not answered: hive couldn't answer the card. What hive remote prints says why.`**

It fails with other texts in these cases:

- **The card can't be read any more,** such as when its worktree has gone. It then says `The card was answered, but hive can't give how it stands now.` and why. When `hive answer` ended with an error, it says `hive was told to answer the card, which ended with an error, and hive can't give how the card stands now.` and why. When `hive answer` took longer than 2 minutes, it says `hive was told to answer the card, but didn't say within 2 minutes that it goes on, and hive can't give how the card stands now. It may still go on.` and why.
- **`get_card` would fail too** for that `card`.
- **`stands` or `text` isn't there or is no text,** `text` has only spaces or more than 4,000 characters, or something else is given too.
- **It can't be [recorded](#the-record-of-what-apps-did).** Nothing is answered then.

## The tool `resume_card`

It has a card that is stuck go on from where it stopped, as `hive resume` does in the card's worktree, and needs [the act token](#the-act-token). It takes `card` and `stands` as [`stop_card`](#the-tool-stop_card) does. It goes on with the cards that **Resume** in [Telegram](telegram-notifications.md) does, and like that, only while the card is still stuck where it was. It answers once the card is under way, with the card as `get_card` then gives it, and the card runs on by itself. When all that was left was to finish the card's breakdown into sub-issues, its worktree is gone then, so it says `The card was resumed, but hive can't give how it stands now.` and why.

It approves no gate and answers no question. The card may still move on in the moment between the check and the resume. `hive resume` then goes on from where it has got to, and does no more at a question or a gate than show it.

Otherwise the tool fails, says why, and changes nothing. Each of these texts goes on with how the card stands now:

- **`Not resumed: the human has the card's step.`**
- **`Not resumed: the card is no longer stuck where it was.`** `stands` is of another moment.
- **`Not resumed: the card isn't stuck where it can go on.`** It works, asks something, waits at a gate or on its pull request, or hive can't read its run or its factory.

When `hive resume` ended with an error or took longer than 2 minutes, or the card can't be read any more, it says what `answer_card` does, with `resume` and `resumed` in place of `answer` and `answered`. In place of `The card was given the answer, but couldn't go on.` it says `The card was told to go on, but couldn't.` The card is then stopped no more, and some of its sub-issues may have been made. It fails in the same other cases too, but for those of `text`.

## The tool `approve_card`

It asks you to approve a card that waits at a gate, and approves nothing itself. The card goes on only once you have tapped **Confirm** in the paired [Telegram chat](telegram-notifications.md#telegram-notifications). It needs [the act token](#the-act-token), and takes `card` and `stands` as [`stop_card`](#the-tool-stop_card) does. When it has asked, it answers `Asked. The approval waits for you to confirm it in Telegram, for 15 minutes.` To see what came of it, the app asks `get_card` again: `waits_for_you` is `null` once nothing waits any more, and the card's status says whether it went on.

**You confirm outside the app on purpose.** What an app reads, such as a card's text or the comments on a pull request, can steer its model. A question in the app's own chat doesn't stop that, since the same model asks it and passes on the answer. The message in Telegram comes from hive, with what the step handed on at the gate, and no app can tap its buttons.

`hive remote` keeps the request in a file in `~/.hive/remote/approvals`, which only you can read. `hive notifier` sends it to you and removes it once you have answered or it has lapsed. [Telegram notifications](telegram-notifications.md#telegram-notifications) tells of the message and what its two buttons do.

The tool fails, and asks nothing, in these cases. The first three texts go on with how the card stands now, as in `It is now Asking: plan.`:

- **`Not asked: the card doesn't wait at a gate.`** Its status isn't `Approve?`, such as when it asks a question.
- **`Not asked: the card no longer stands as it did.`** It waits at a gate, but `stands` is of another moment.
- **`Not asked: hive can't read the card, so it can't tell whether it waits at a gate.`** Its run or its factory can't be read.
- **`Not asked: no Telegram chat is paired with hive.`** Pair one with `hive notifier pair`.
- **`Not asked: hive doesn't know who paired its Telegram chat, so nobody can confirm it there.`** The text then says how to pair the chat again. That is so for a group that an older hive paired, and when hive can't read who paired the chat.
- **`Not asked: hive's notifier doesn't run.`** Start it with `hive notifier`.
- **`Not asked: an approval of this card already waits for you.`** One request at most waits for a card. One whose gate was answered another way, as in Herdr, waits no more, so the card's next gate can be asked about at once.
- **`Not asked: 10 requests already wait for you.`** That is the most that wait at once, those of `approve_card` and [`start_card`](#the-tool-start_card) together.

It also fails when `get_card` would fail for that `card`, when `stands` isn't there or is no text, when something else is given too, and when the call can't be [recorded](#the-record-of-what-apps-did). When hive can't read which chat is paired, whether the notifier runs or which requests wait, or can't keep the request, it says `hive couldn't ask to approve the card. What hive remote prints says why.`

## The tool `start_card`

It asks you to start a card for an issue that is there already, and starts nothing itself. The card starts only once you have tapped **Confirm** in the paired [Telegram chat](telegram-notifications.md#telegram-notifications), for the reason that [`approve_card`](#the-tool-approve_card) gives. It needs [the act token](#the-act-token), and takes `issue`, which is the issue's name, such as `LAB-123` or `#12`, and `space`, the name of a space as `list_spaces` gives it. In the `curl` above, with `act-token` in place of `token`, the `params` are then `{"name":"start_card","arguments":{"issue":"LAB-123","space":"acme"}}`. When it has asked, it answers `Asked. The start waits for you to confirm it in Telegram, for 15 minutes.` To see what came of it, the app asks `list_cards`: the card is there once it has started.

**It takes no text of a card.** An app that wants work done that has no issue makes the issue in its tracker first, where you can read it.

It first reads the issue as `hive run <issue>` in the space's folder does. In a space with several repos, [the issue's label](spaces.md#spaces) `Repo/<name>` in Linear says which one it is for, and the app can't name one itself. Your message says which repo that is. **Confirm** starts the card in that one with `hive run`, which reads the issue again, so the card gets the issue's text as it is by then. For an issue on GitHub, `gh` gets 15 seconds to read it, and `hive remote` answers nothing else until then.

The tool fails, and asks nothing, in these cases:

- **There is no such space.** It then names the spaces that there are.
- **`No card starts in the space acme:`** and why, when no repo of it can start a card. That is why the first of its repos can't, as `list_spaces` says it, or in the first sentence of hive's own reason where `list_spaces` doesn't say it, such as that the repo is in another space too. For a space with no repo that hive can use, it says that, or why the repos can't be listed. When only the repo that the issue is for can't, it says `No card starts in the repo api of the space acme:` and why, in the same way.
- **hive sees already that `hive run` would not start the issue,** such as one that can't be read, is closed, is blocked, or has no Repo label or that of another repo. The same goes for a repo that has no remote `origin`, or where the branch or the folder that the card would get is there already, as when a card's worktree was removed by hand. It says why, in hive's own words. It doesn't ask `origin` for anything, so a start can still fail once you have confirmed it, such as when the default branch can't be fetched. Your message in Telegram then says why, and the app isn't told.
- **`There is a card of LAB-123 already: lab-123-export-orders.`** It names the card's worktree, also of a card that has been through its steps but whose worktree is still there.
- **`Not asked: a start of this issue already waits for you.`** One request at most waits for an issue.
- **Nobody could confirm it, or 10 requests already wait.** The texts are those of [`approve_card`](#the-tool-approve_card), from `Not asked: no Telegram chat is paired with hive.` on, and they say nothing of a card.

It also fails when `issue` isn't there or is no name of an issue, such as a link or a card's text, when something else is given too, and when the call can't be [recorded](#the-record-of-what-apps-did). When hive can't read which chat is paired, whether the notifier runs or which requests wait, or can't keep the request, it says `hive couldn't ask to start the card. What hive remote prints says why.`

## The record of what apps did

Each call of `stop_card`, `answer_card`, `resume_card`, `approve_card` or `start_card` adds a line to `~/.hive/remote/acts.jsonl`, which only you can read, also a call that was refused or that came with the first token. No answer of `hive remote` has any of it. A line is JSON, such as:

```json
{ "time": "2026-01-05T09:21:30.000Z", "tool": "stop_card", "card": "lab-12-export-orders", "given": { "card": "LAB-12", "stands": "9f2c41d07ab35e68" }, "did": "refused", "why": "Not stopped: the card is no longer working where it was. It is now Asking: plan." }
```

- **`time`** is when the call ended, in UTC.
- **`card`** is the name of the card's worktree. When hive found no card, it is what the app gave as `card`, or `null` when that was no text. For `start_card`, it is the issue's name, or what the app gave as `issue` when hive found none.
- **`given`** has the arguments, as the app gave them, so the whole `text` of an answer is there. When they have more than 30,000 characters as JSON, it is that JSON as a text, cut there.
- **`did`** is `done` or `refused`, or `asked` for an `approve_card` or a `start_card` that asked you. It is also `done` for a card that was stopped, answered or resumed but can't be read any more, for one that was told to stop but hasn't ended yet, and for one that was told to go on, or was given an answer, but isn't known to go on.
- **`request`** is there only when it asked you, and is the request's own id.
- **`why`** is there only when it was refused, and is what the app was told.

What came of a request has a line of its own, which `hive notifier` writes once you have answered or it has lapsed:

```json
{ "time": "2026-01-05T09:25:02.000Z", "tool": "approve_card", "card": "lab-12-export-orders", "request": "5b1f0c1e-7d0e-4a53-9a52-1f3f6f6b2c11", "did": "approved" }
```

There, `did` is `approved`, `refused by you`, `lapsed`, or `not approved` when you confirmed it in time and hive didn't approve the card. Then `why` is what the message in Telegram says. An `approved` one has a `why` too when the approval was saved but the command failed after that, such as when the card couldn't be broken down.

For a start, `did` is `started` or `not started` in place of `approved` and `not approved`. A `started` one has a `why` too when the card is there but `hive run` failed after it had made it.

hive's own tokens show as `<token>` in the record. While hive can't read one of these, `card`, `given` and the `why` of what came of a request are `null`. The line is written as the call ends, so a call that is under way when `hive remote` is killed has none. hive never shortens the file, so remove it when you no longer need it.

## What an answer leaves out

What an app asks for may go to the company behind its model, so an answer has only the fields above. The names of your spaces, repos, checkouts, test areas, machines and rent levels, your cards' titles, hand-offs, questions, errors and failed tests, with what you answered and what your reviews said, and the reports of your routines, are in it, as they are but for this:

- **A path shows as `<path>`,** such as `~/.hive/address`. A word counts as one when it starts with `/`, `//` or `~/` and has two parts or more, also right after a quote, an opening or angle bracket, a comma, `;`, `|`, `=`, `:` or `file://`. So a route such as `/mcp` stays, and so does a path from a repo's root, such as `src/remote/`. Your home folder, and the folder of a space, repo or card that hive found, are hidden inside a longer word too, as in `-L/Users/me/lib`, unless they are right in `/`, as `/root` is. A path with a space in it is hidden only up to that space, unless the space is in the path of one of those folders.
- **hive's own tokens show as `<token>`:** the two of `hive remote` and the two of the dispatcher. hive doesn't know any other secret that a card's text may have, and leaves it in.
- **In what [`get_aws_bill`](#the-tool-get_aws_bill) gives, an ARN shows as `<arn>`,** an account's id as `<account>` and the id of an access key as `<key>`, also inside a longer name, as in `<account>_AdministratorAccess`. The tools that give cards leave these in.
- **In what `list_test_runs` and `get_rent_usage` give, an IP address shows as `<address>`,** as in `ubuntu@<address>` for a machine that is named by its address. An IPv4 address is hidden inside a longer name too, such as `rent-10.0.0.5`, and an IPv6 one only as a whole word or right after an `@`. A name that only has the numbers of one, such as `ip-10-0-0-5`, stays. The tools that give cards leave addresses in.
- **A link stays whole,** such as `https://github.com/acme/api/pull/1`, but for such a token in it.
- **In an answer of [`get_fleet`](#the-tool-get_fleet), an IP address shows as `<address>`,** also in a link, and what names an AWS account as `<account>`: an ARN, a number of 12 digits, and the authorization message that AWS encodes. The tools that give cards leave these in.
- **A text of more than 4,000 characters is cut** there, and then says how many it has, such as ` … (cut, 5,210 characters in all)`. So the end of a long question is missing from `asks`, such as what a gate asks after a long hand-off, of which `line` still has the first line.
- **Of why something couldn't be read or can't be used, only the first sentence is given,** since the rest may name commands to run on this computer. The `why` of a line in `did` of `get_fleet` is given whole, so that of a refused rent may name such a command.
- **A command that failed without a word shows as `a command failed`,** where hive gives that as the reason for something. What a step said in its hand-off, and what a gate asks, is passed on with the commands in it.
- **What hive adds to a hand-off is given without its commands.** When a step gave cards for failed cases beside its question, hive adds what became of each, such as the issue that it made. That is given in fewer words: how to start such a card is left out, and so are where it runs, why hive couldn't start it, and the name of a label that its issue was to have and hasn't. Of why hive couldn't put it in an issue, or mark the card as blocked by that, only the first sentence is given. In a hand-off whose text shows the cards in another way than this hive does, as after an update of hive, only the first line of the text is given before them, and the answer says that the rest is left out.

## What it can't do

It can't start a card, or approve one at a gate, without you. It starts and stops no routine, makes no issue, runs no command that an app gives, and changes no secret, no setting, no factory and no space. All that an app can do is to stop, answer or resume a card, or to ask you to approve or start one, and only with [the act token](#the-act-token), so give an app that token only when it is to act. It doesn't show what the agent said and did in a step, as `hive follow` does, nor what you told a card that was stuck at a step, nor the hand-offs of an earlier card of the same name.
