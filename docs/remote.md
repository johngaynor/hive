# Your cards in an AI app

`hive remote` lets an AI app on this computer ask how your cards stand, in every space at once. It is an [MCP](https://modelcontextprotocol.io) server, which speaks Streamable HTTP. Start it in a terminal, where it runs until you stop it, or have it [start by itself](#starting-it-at-login):

```sh
hive remote
```

It says at which URL it answers, which is `http://127.0.0.1:4484/mcp`, and which file has its token. It never prints the token itself.

- **It listens on `127.0.0.1` alone,** so no other computer reaches it.
- **`HIVE_REMOTE_PORT` sets another port,** and `0` takes any that is free.
- **One runs on a computer at most.** A second one says that one runs already, and ends with 1, or with 0 when launchd started it.
- **When hive itself has changed, it starts again** with the new code, at the same URL and with the same token.

## Starting it at login

On a Mac, one command has launchd start `hive remote` at once, at each login, and again when it crashes, is killed or ends with an error:

```sh
hive install remote
```

Another command stops that one, and has it start no more:

```sh
hive uninstall remote
```

- **Once you stop it, it stays off** until the next login. To have launchd start it at once, run `hive install remote` again.
- **One that runs already goes on,** such as one in a terminal, and the install says so. Once that one ends, launchd starts none before the next login or another install.
- **What it says goes to `~/.hive/remote.log`,** which only you can read. That has its URL, and when it doesn't run, such as when something else listens on its port, the reason.
- **Set `HIVE_REMOTE_PORT` in the profile of your login shell,** which on a Mac is `~/.zprofile`, as in `export HIVE_REMOTE_PORT=5000`, and then install it again. It gets nothing that you set only in a terminal or in `~/.zshrc`.

What `node` and the checkout of hive need for it, and what happens when nobody is signed in on the Mac's screen, is as for [the dispatcher](tests.md#a-dispatcher-that-starts-by-itself).

## The token

Each request needs the header `Authorization: Bearer <token>`. The token is in `~/.hive/remote/token`, which only you can read. `hive remote` makes it the first time that it starts, and keeps it. For a new one, stop `hive remote`, remove the file and start it again. Then give the new one to each app that has the old one.

- **A request without it gets `401`,** and so does one with either token of [the dispatcher](tests.md#taking-turns-with-the-tests).
- **A request with an `Origin` header gets `403`,** also with the right token, since a browser sends that header for a web page.
- **hive's rules keep the Read tool of its agents from the folder,** as [What an agent can do](what-an-agent-can-do.md#what-an-agent-can-do) tells.

## Connecting an app

Give the app the URL and the header, as an MCP server of the type HTTP. For Claude Code, that is:

```sh
claude mcp add --transport http hive http://127.0.0.1:4484/mcp --header "Authorization: Bearer $(cat ~/.hive/remote/token)"
```

Claude Code then keeps the token in its own settings too. To ask with no app, as a check:

```sh
curl -s http://127.0.0.1:4484/mcp \
  -H "Authorization: Bearer $(cat ~/.hive/remote/token)" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_cards","arguments":{}}}'
```

## The tool `list_cards`

It is the only tool. It takes no arguments, and only reads. It gives the cards of every space in `~/.hive/spaces`, those that need you first:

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
- **`repo`** is the repo's name in the space. The cards of a repo that is in two spaces are there once, under the space whose name comes first.
- **`unread`** has what couldn't be read, with `why`: a space, a repo of it or one card's worktree. `repo` and `card` are `null` where it isn't about one. The other cards are there all the same.

When hive can't read `~/.hive/spaces` itself, or one of its own tokens, the tool fails and says so.

## What an answer leaves out

What an app asks for may go to the company behind its model, so an answer has only the fields above. Your cards' titles, questions and errors are in it, as they are but for this:

- **A path shows as `<path>`,** such as `~/.hive/address`. A word counts as one when it starts with `/`, `//` or `~/` and has two parts or more, also right after a quote, an opening or angle bracket, a comma, `;`, `|`, `=`, `:` or `file://`. So a route such as `/mcp` stays, and so does a path from a repo's root, such as `src/remote/`. Your home folder, and the folder of a space, repo or card that hive found, are hidden inside a longer word too, as in `-L/Users/me/lib`, unless they are right in `/`, as `/root` is. A path with a space in it is hidden only up to that space, unless the space is in the path of one of those folders.
- **hive's own tokens show as `<token>`:** that of `hive remote` and the two of the dispatcher. hive doesn't know any other secret that a card's text may have, and leaves it in.
- **A link stays whole,** such as `https://github.com/acme/api/pull/1`, but for such a token in it.
- **A text of more than 4,000 characters is cut** there, and then says how many it has, such as ` … (cut, 5,210 characters in all)`.
- **Of why something couldn't be read, only the first sentence is given,** since the rest may name commands to run on this computer.
- **A command that failed without a word shows as `a command failed`,** where hive gives that as the reason for something. What a step said in its hand-off, and what a gate asks, is passed on with the commands in it.

## What it can't do

It can't start, answer or stop a card, and shows neither a card's hand-offs nor its log.
