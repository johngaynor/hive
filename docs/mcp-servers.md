# MCP servers

A factory can name MCP servers for its workers, under [`mcpServers`](the-factory-spec.md#what-a-workers-secrets-and-mcp-servers-come-to), and a step gives its agent those that it names in [`x-mcp`](step-keys.md#giving-a-step-mcp-servers). hive starts no session with one before you have approved its exact entry. `hive mcp` shows you which there are, and has you approve them:

- **`hive mcp <factory>`** lists each MCP server of each worker.
- **`hive mcp allow <factory> <server>`** approves the servers of that name, as the factory has them now.
- **`hive mcp forget <factory> <server>`** takes that back.

Two more commands are for Claude Code to run, in place of an approved server's own entry. They [fill in the server's secrets](#how-a-server-gets-its-secrets):

- **`hive mcp serve <hash>`** runs the program of a server with a `command`.
- **`hive mcp headers <hash>`** prints the headers of a server with a `url`.

**Only the session of a card's step gets a server,** also in [a benchmark's trial](what-an-agent-can-do.md#what-a-trials-agents-get). The agent of a routine and the judge of a scorer get none yet, so hive [refuses a routine or a scorer that has one](the-factory-spec.md#what-hive-refuses-of-020).

## Which servers there are

```
$ hive mcp factories/strict
files, for the worker foreman: approved
  runs npx -y files-mcp@1.2.3 --root docs
  gets no secret

docs, for the worker reviewer: not approved
  reaches mcp.example.com
  gets the secret DOCS_TOKEN
```

- **Each worker has the servers that it comes to,** as [the factory spec's doc](the-factory-spec.md#what-a-workers-secrets-and-mcp-servers-come-to) says. So one at the top of `factory.yaml` is listed once for every worker. What an import or its settings give a worker is listed too, and hive fetches the import for that when it hasn't yet.
- **The list is short.** It leaves out a server's `env` and `headers`, and all of its `url` but the host, with the port when that isn't the usual one. A `url` that hive can't parse could have a password anywhere in it, so the list shows nothing of it, and says `reaches no host, since hive can't parse its url`. `hive mcp allow` prints the whole entry.
- **It leaves out the servers that hive gives no worker,** which are those in an import's `factory.yaml`, at its top or in its `workerDefaults`.
- **Of a factory with none, it says** `<folder> gives no worker an MCP server.`
- **The factory has to be one that `hive show` takes.** With any problem that `hive show` tells of, such as a server that uses a secret which the worker doesn't have, or one that no step names, each of the three commands that take a factory says `<folder> can't be used:`, lists each problem, changes no approval and exits with 1.
- **Some problems only `hive factories` lists.** `hive mcp` takes a routine's folder too, as `hive show` does, and can't tell which it is. So neither says that [an automation starts cards at a stage that isn't there](the-factory-spec.md#what-hive-refuses-of-020), or that a factory has a key that only a routine has, such as `x-pulls`, and `hive mcp allow` approves a server of such a factory. Nor does either say that a routine can't have a server, which `hive do` tells of.

## Approving one

```
$ hive mcp allow factories/strict docs
Approved docs, for the worker reviewer:
{
  "name": "docs",
  "url": "https://mcp.example.com/mcp",
  "headers": {
    "Authorization": "Bearer {{DOCS_TOKEN}}"
  },
  "secrets": [
    "DOCS_TOKEN"
  ]
}
```

- **It approves what it prints, and doesn't ask first.** The factory can have changed since you listed its servers, so go by what is printed here. When that isn't what you want, run `hive mcp forget`.
- **It approves every entry of that name.** Two workers can have different servers under one name. Each entry is printed once, with the workers that have it.
- **A secret is shown as the factory writes it,** as `{{DOCS_TOKEN}}`, and named under `secrets`. hive reads no secret's value here. A value that the factory writes out itself, without `{{…}}`, is no secret to hive, and is printed as it is.
- **A character that isn't in ASCII is printed by its code,** in the list too. So `é` is `\u00e9`. Some such characters don't show, and `\u202e` turns the text after it around. Others look like a letter that they aren't, as the Cyrillic `\u0430` looks like an `a`.
- **A name or a word with anything unusual in it is in quotes,** but for in the entry that `hive mcp allow` prints, which is JSON. Unusual is all but the letters from A to Z, in capitals or not, digits and `_@%+=:,./-`. A `\` that the factory writes itself is outside the quotes. So a server called `docs` with the character `\u202e` after it shows as `'docs\u202e'`, and one whose name is spelled `docs\u202e` as `'docs'\\'u202e'`.
- **When it can't record one of several entries,** it says so with exit code 1, after those that it approved before that one. Those stay approved. `hive mcp forget` does the same.
- **A name that no worker's server has is refused,** with the names that there are, and with exit code 1. `hive mcp forget` does the same.

`hive mcp forget factories/strict docs` says `docs, for the worker reviewer, is no longer approved.`, or that it wasn't approved. It takes out the approval only of what the factory has now. When you approved an entry that has changed since, its approval stays, and counts again once a factory has that entry again. To take such a one back, delete its file.

## What an approval is of

**It is of the exact entry:** the server's name, `command`, `args`, `url`, `env` and `headers`, and the names of the secrets that these use. When any of them differs, even in the order of the `args`, that is another entry, and it isn't approved until you approve it too. The order in which the factory writes the keys makes no difference, nor does a key of another tool beside them, such as `x-note`.

**It names no factory and no worker.** An entry that you have approved is approved for every worker and in every factory that has exactly that one.

**It is a file of its own,** `~/.hive/mcp-allowed/<hash>.json`, on this computer. The hash is the SHA-256 of what the file holds, which is the entry as one line of JSON. Only you can read it, and no secret's value is in it. What the factory writes out itself is in it as it is.

## How a server gets its secrets

A secret's value is in no factory and in no approval, which only have its name, as `{{DOCS_TOKEN}}`. Only `hive mcp serve` and `hive mcp headers` hand it on, and read it each time that one of them runs. So it needn't be in what Claude Code is told to run or in a file. With the value in the macOS keychain, it needn't be in Claude Code's own environment either.

Both take the hash of [an approval](#what-an-approval-is-of), which is the name of its file without the `.json`, and put the value of each secret in the place of its `{{NAME}}`. The value comes from the variable `HIVE_SECRET_<name>` in the command's own environment, or else from the keychain, as [the doc on secrets](secrets.md#the-variable-that-goes-before-it) says. A `{{NAME}}` in a value itself is left as it is.

**In a session of hive's, only the keychain gives a value.** There Claude Code starts the command, and hive [takes every `HIVE_SECRET_<name>` out of its environment](secrets.md#who-gets-none), so it has none to hand on. The command finds the variable only where what starts it has that, such as a terminal that you set it in. On a computer with no macOS keychain, the variable is the only place for a secret, so no server in a session there could get one. [hive starts no session there](#what-hive-checks-before-a-session) yet with a server that takes a secret, and does with one that takes none.

**`hive mcp serve <hash>` runs the `command` with its `args`.** The program has hive's stdin, stdout and stderr, and hive ends with its exit code, or with 128 and the signal's number when a signal ended it, such as 143 for SIGTERM. hive hands a SIGINT, SIGTERM or SIGHUP that it gets itself on to the program, and waits until that has ended. Another signal that ends hive, such as SIGKILL, does so before it can do either. The program then goes on, with its secrets, until it ends by itself, as many a server does once its stdin is closed, and its folder in `~/.hive/mcp-serve` stays until you delete it.

- **The program gets five of hive's own variables:** `PATH`, `HOME`, `USER`, `LANG` and `TMPDIR`, each where hive has it. macOS can add one of its own, `__CF_USER_TEXT_ENCODING`.
- **It gets the entry's `env`,** with the secrets filled in. One of those goes before hive's own of the same name, so an entry can set its own `PATH`, on which its `command` is then looked up too.
- **It gets nothing else of hive's environment:** no `GH_TOKEN`, no key of Linear or Anthropic, and no `HIVE_SECRET_<name>`, also not that of its own secret. A server that needs another variable has to have it in its `env`.
- **It starts in an empty folder that hive makes for it,** in `~/.hive/mcp-serve`, and not in the card's worktree. A program can run what a folder above its own has, as `npx` does with a `node_modules` there. On a Mac, [the tests' sandbox](tests.md#taking-turns-with-the-tests) lets a card's tests write in the temporary folders, and not in `~/.hive`. Once the program has ended, hive removes the folder with all that is in it. When it can't, such as when the program left a folder there whose files hive has no right to remove, the rest stays, and hive says nothing of it. A `command` that is a relative path, such as `./docs-mcp`, leads to nothing there.
- **It still runs with all your rights,** in no sandbox. It can read your files, and the worktree too when it is told or finds where that is.
- **The value is in the program's environment.** Another program that runs as you, such as `ps`, may be able to read it there.

**`hive mcp headers <hash>` prints the `headers` as one JSON object,** or `{}` for a server that has none. A character that isn't in ASCII is there by its code, such as `\u00e9`, which is the same in JSON. This is the one command of hive's that prints a secret's value, so run it yourself only where nobody else sees the output.

Each of these is a problem, which goes to stderr, with exit code 1. No value is in it, and nothing is started:

| When | Problem |
| -- | -- |
| No approval has that hash, or you took it back while hive read the secrets | `No MCP server with the hash <hash> is approved. hive mcp allow <factory> <server> approves one as the factory has it now.` |
| The approval's file was changed, so that its text no longer has the hash | `<file> isn't what was approved, since its text doesn't have the hash that it is named by. Approve the server again with hive mcp allow <factory> <server>.` |
| The approval can't be read | `hive can't tell whether an MCP server is approved, since it can't read <file>: <why>` |
| A secret isn't there, with one line for each | `The MCP server docs needs the secret DOCS_TOKEN, which isn't there. Keep it with hive secret set DOCS_TOKEN.` |
| The same, on a computer with no macOS keychain | `The MCP server docs needs the secret DOCS_TOKEN, which isn't there. There is no macOS keychain here to keep it in, and hive secret set DOCS_TOKEN says where else it can be.` |
| The same, and `hive secret set` [refuses its name](secrets.md#names-and-values), such as `A=B` | `The MCP server docs needs the secret A=B, which isn't there. hive secret set takes no such name, so give the secret another one in the factory.` |
| The same, and `hive secret set` takes its name, but not every character of that is shown as it is, such as an `é`, which is shown by its code. A command with the name as it is shown would keep another secret | `The MCP server docs needs the secret 'cl\u00e9', which isn't there. Its name has a character that isn't shown here as it is, so give the secret another one in the factory, such as one of only ASCII letters, digits and _, and run hive secret set with that.` |
| The keychain can't tell, such as when it is locked | `hive can't read the secret DOCS_TOKEN: <why>` |
| `hive mcp serve` is given a server with a `url` | `The MCP server docs has a url, so there is no program to start. hive mcp headers prints its headers.` |
| `hive mcp headers` is given a server with a `command` | `The MCP server docs has a command, so it has no headers. hive mcp serve starts it.` |
| The folder can't be made | `hive can't make a folder for the MCP server docs to start in: <why>` |
| The program can't be started, such as when it isn't there | `hive can't start docs-mcp, the program of the MCP server docs: ENOENT` |

`hive mcp <factory>` looks only at whether the file of an approval is there. So it lists a server whose file was changed as approved, though neither command takes it. `hive mcp allow` writes the file anew.

## What hive checks before a session

Right before the session of a step with [`x-mcp`](step-keys.md#giving-a-step-mcp-servers) starts, hive checks that you have approved each server that the step names, as the card's factory has it, and that the keychain has each of its secrets. When something is missing, the step stops with a line for each thing. No session is started or paid for. Once the approvals and the secrets are there, `hive resume` goes on:

| When | Line |
| -- | -- |
| The entry isn't approved, also when it has changed since you approved it | `The MCP server docs isn't approved. Approve its entry with hive mcp allow <factory> docs, which prints it.` |
| Its approval can't be read, or was changed by hand | The problem that [the table above](#how-a-server-gets-its-secrets) has for it |
| A secret isn't there | `The MCP server docs needs the secret DOCS_TOKEN, which isn't there. Keep it with hive secret set DOCS_TOKEN.`, or what that table has after the first sentence for a name that `hive secret set` can't take or that isn't shown as it is |
| A secret is only in its variable, which [no session has](#how-a-server-gets-its-secrets) | `The MCP server docs needs the secret DOCS_TOKEN, which is only in the variable HIVE_SECRET_DOCS_TOKEN, and a server in a session gets none from there. Keep it with hive secret set DOCS_TOKEN.` |
| The keychain can't tell, such as when it is locked | `hive can't tell whether DOCS_TOKEN is there: <why>` |
| The computer has no macOS keychain, and the server takes a secret, with a `command` or a `url` | `The MCP server docs takes the secret DOCS_TOKEN, and hive doesn't start a server with a secret yet on a computer with no macOS keychain.` That is all that it says of this server, since nothing that you could do there would start it |
| The worker no longer has the server, since the factory was changed while the card was under way | `The step plan names the MCP server docs, which its worker foreman doesn't have. Put that right in <your factory>.` This line comes first |
| A line asks for a change of a factory that the card keeps as it is, which is the one above or one that asks for another name for a secret | `The card keeps the factory as it is now, so once you have changed that, start the card again.` This comes last. When the worker lacks a server, hive says only that and this, since `hive mcp allow` takes no factory with such a step |

- **`<factory>` is the one that the card goes through.** For a factory that hive [expands](the-factory-spec.md#the-expanded-factory), it is the folder that it expanded to, whose servers the card keeps. That folder never changes, so a card with such a one can't go on when a line asks for a change of the factory.
- **`<your factory>` is the one that you can change.** That is the same folder, or for a factory that hive expands, the one that it was expanded from. When the card doesn't know that, as when it was started with the expanded folder itself, the line ends with `Put that right in the factory that it was expanded from.`
- **A server's name or `url` can still keep the session from starting** once nothing here is missing, as [the next part](#how-a-server-reaches-a-session) says of both. That asks for a change of the factory too. Neither `hive show` nor `hive mcp allow` tells of it, so look at the two before you start a card.
- **hive reads no value for this.** It only asks whether the keychain has the item, so a secret whose value is blank counts as there.
- **`hive show <factory>` says some of it sooner.** Under each step with servers, it names these and each of their secrets that this computer lacks, as `lacks the secret DOCS_TOKEN, which docs needs. Keep it with hive secret set DOCS_TOKEN.` It doesn't say which servers are approved, as [`hive mcp <factory>`](#which-servers-there-are) does.
- **An approval or a secret can still go after the check,** before Claude Code starts the server. `hive mcp serve` and `hive mcp headers` [look for both again](#how-a-server-gets-its-secrets) as Claude Code runs them, and hand on nothing when one is gone. What becomes of the session then is told [below](#how-a-server-reaches-a-session), where hive goes by the status.

## How a server reaches a session

`runSession` in `src/agent/claude.ts`, which starts the session of every step, is given the MCP servers of the step: for each its name, the hash of its approved entry, and its `url` when it has one. A session that is given some differs from any other in two arguments, in how it can end, and in [what hive takes out of it](#what-hive-takes-out-of-a-session), for which hive reads their approvals and secrets before it starts.

**It gets the servers with `--mcp-config`,** as JSON, in which hive itself takes the place of each server's own entry:

- **One with a `command`** is hive with `mcp serve <hash>`.
- **One with a `url`** has that `url`, and hive with `mcp headers <hash>` as its `headersHelper`, a command that Claude Code runs as it connects, to get the headers.
- **It is the hive that starts the session,** by the full path of its node and of its `src/cli.ts`. So another `hive` or `node` on your `PATH` is never taken.
- **It holds no secret that the factory names,** neither the value nor the `{{NAME}}`, since `env`, `headers`, `command` and `args` stay in the approval, and only the hash leads there. hive fills the secrets in once Claude Code runs it, as said [above](#how-a-server-gets-its-secrets). The `url` is there as the factory writes it. So a key that is written out in it is there too, and `ps` can show it while the session runs.
- **It has no other server.** hive gives every session `--strict-mcp-config`, with which Claude Code passes over the servers that you have set up yourself, or that the repo has.

**It may use the tools of these servers,** since `--allowedTools` has `mcp__<server>` for each. No one is there to ask, so Claude Code would refuse them otherwise. It still refuses a tool that a `deny` or `ask` rule of [the repo's own `.claude/settings.json`](what-an-agent-can-do.md#what-an-agent-can-do) names, as `mcp__docs` names all of those of `docs`, since such a rule goes before what is allowed. The server is `connected` all the same, so hive doesn't stop the session for it. hive's hook looks only at commands, so it sees none of these calls, and the sandbox doesn't hold what a server does.

**A session that is carried on gets both arguments again,** since Claude Code keeps neither. So does the new one that hive starts when Claude Code no longer has the old one.

**A server's name can have only the letters from A to Z, in capitals or not, digits and `-`, and single `_` between them.** A session with any other doesn't start, and hive says which name it was. In the list of what is allowed, a server called `x,Bash` would let the agent run every command, and with two `_` in a row its name can't be told from that of a tool.

**Nor does a session start with a `url` that has a `${` in it.** By its docs, Claude Code fills in a `${NAME}` in the `url` of a server in a `.mcp.json` from its own environment, which in API mode has your Anthropic API key. So such a `url` could send the key to the server, or lead to another host than the one you approved. The message says `the session can't start, since the url of its MCP server docs has a ${ in it, and Claude Code could put a variable of its own environment there, such as a key`. `hive mcp allow` still approves such an entry.

**When a server isn't connected, the step fails.** Claude Code waits for the servers before the agent's first turn, up to 30 seconds by default, but goes on without one that didn't connect. The agent would then work, and be paid for, without that tool. So hive reads the `init` event that Claude Code prints as the session begins, which lists each server with its status:

- **Each server has to be there as `connected`.** When one has another status or isn't in the list, hive stops the session at once, and says which and how it stands: `the session can't go on, since not every MCP server of the step is connected: docs (failed), files (not in Claude Code's list)`. An answer that it still gives doesn't count.
- **Without that event, no answer counts.** hive then says `the session's answer doesn't count, since Claude Code didn't say whether the MCP servers of the step are connected: docs, files`. A session that fails by itself before the event keeps its own reason.
- **hive can't say why it isn't connected,** since what `hive mcp serve` or its program says goes to Claude Code. You can look for the cause yourself:
  - Run `hive mcp <factory>` first. It lists a server as `not approved` when you never approved it, when you took that back and when its entry has changed since. `hive mcp allow` approves the entry as it is now.
  - For one that is `approved` there, run `hive mcp serve <hash>`, in a terminal with no `HIVE_SECRET_<name>` set, since a session has none. It says what is wrong with the approval or a secret, or shows what the program prints. A program that starts well may print nothing and wait, until you end it with Ctrl-C. For a server with a `url`, run `hive mcp headers <hash>`, which prints the secrets when nothing is wrong.
  - The hash is the name, without the `.json`, of [the approval's file](#what-an-approval-is-of) that holds the entry as the factory has it now. A file with an older entry of the server, which you approved before it changed, tells only of a session that was given that one. When no file holds the entry as it is now, though it is `approved`, the text of its file was changed, and `hive mcp allow` writes it anew.
- **hive goes only by the status.** When an approval or a secret goes after [the check before the session](#what-hive-checks-before-a-session), a server with a `command` can't start, so it isn't connected. For one with a `url`, `hive mcp headers` fails, and whether Claude Code connects without the headers is up to Claude Code and the server. When it does, the server is there as `connected`, and the session goes on. With an approval or a secret that hive can't read, though, [the session doesn't start](#what-hive-takes-out-of-a-session).
- **It can still cost a little.** The agent's first turn can have begun by the time that hive has read the event.
- **hive looks only once.** A server that is lost later doesn't have hive stop the session.

The tests show this with a stand-in for Claude Code. `node test/real-claude.ts` shows [with the real one](what-an-agent-can-do.md#what-an-agent-can-do) that a server with a `command` connects and that the agent can call its tool, and that a session with one that ends at once fails before its agent gives an answer.

## What hive takes out of a session

A server can hand its own secret back, in a tool's result or in an error, and the agent can repeat it. So hive takes the values that the secrets of a session's servers have as it starts out of what Claude Code prints, before it shows, saves or passes on any of it. `<the secret DOCS_TOKEN>` takes the place of the value of `DOCS_TOKEN`, as `<the key>` does of the Anthropic API key in a session that is billed to one. This is a backstop, since hive never gives the agent a value itself.

- **So none of them is in what hive makes of the session,** but for what the two lists below name. That is the step's hand-off, the card's `hive-run.json` and `hive-output.txt`, [the log](the-log.md#the-log), [the events file](the-events-file.md#the-events-file), what [the notifier](telegram-notifications.md#telegram-notifications) sends, and what hive writes to the card's issue, such as a question.
- **It goes by the approved entry of each server,** which has the names of its secrets. For a session with no server, hive reads no approval and no secret.
- **hive reads each secret once, before the session starts,** and holds it only in memory. It asks both the variable `HIVE_SECRET_<name>` and the keychain, and takes out both values when they differ. The variable goes before the keychain, but not for a server in a session, which gets [only the one in the keychain](#how-a-server-gets-its-secrets). When two secrets have the same value, the name of the first goes in its place.
- **A value of fewer than 8 characters stays in,** since taking it out would cut up ordinary text. `hive secret set` keeps such a value, and doesn't say so.
- **A secret or an approval that has gone since [the check before the session](#what-hive-checks-before-a-session) stops nothing here,** since hive then knows of no value to take out.
- **When hive can't read a secret, the session doesn't start,** such as while the keychain is locked, also when the variable is set: hive couldn't take out a value that it doesn't know. It says `the session can't start, since hive can't read the secret DOCS_TOKEN: <why>`. The same goes for an approval that can't be read or whose text was changed, with the problem that [the table above](#how-a-server-gets-its-secrets) has for it after `the session can't start, since`.

Some places, some forms of a value and some values are out of its reach:

- **Claude Code's own transcript of the session.** Claude Code writes that itself, with every tool result.
- **What you see in a session that you [take over](taking-over-a-step.md#taking-over-a-step).** Claude Code prints that to your terminal itself, so hive reads no secret's value to take out for that session. hive also doesn't stop it when a server isn't connected.
- **What the agent writes itself,** into a file, a commit or a pull request, from a value that a tool returned.
- **A part of a value, or one in another form,** such as in base64. hive finds a value only whole, as it is or as JSON has it in a text, such as with a `\` before each `"` or with `\u0026` for a `&`. In JSON that is a text in other JSON, it finds only a value that JSON writes as it is.
- **A value that a server gets only later,** since you set the secret, or approved the server, after hive had read them. A server that starts or connects while the session runs can get it.
- **A value from before, in a session that is carried on.** An agent that got a value at a step still has it when that step runs again [in the same session](step-keys.md#letting-a-step-use-the-web), and can say it again then. hive knows only the values that it read as the session started this time. So it no longer knows an old one once you have given the secret another value or taken it out, nor any once no approved server of the session uses the secret: you took back the approval, the step no longer names the server, the factory no longer gives the worker the server, or the server's entry has another secret now. So when you change a secret, make the old value invalid where you got it.

A value that is an ordinary word is taken out wherever that word stands in what the agent says. So with `Critical` as a value, a finding of that grade is logged without it. But hive still goes by two kinds of words as they are, though a value can be the same:

- **What Claude Code says itself of the session,** such as which servers are connected. What hive shows of that is without the value too, but for the session's id.
- **What hive gave the agent to choose from in its answer:** whether the step is done, and the name of the next step. These stay as they are where hive keeps and shows them. So with `security` as a value, a card still goes on to a step of that name.

## Why you approve each entry

- **A server with a `command` runs with all your rights.** The sandbox holds the commands that an agent runs, and not an MCP server, which Claude Code starts outside it. So a factory from elsewhere could name any program that you have.
- **A server with a `url` gets what the agent sends it,** and the secrets in its `headers`. What it answers goes to the agent.
- **A name says nothing of what runs.** The next commit of a shared factory can have another command under the same name. So hive goes by the entry, and not by the name.
- **An import by its commit isn't enough either.** hive [takes an import only by a 40-character SHA](the-factory-spec.md#imports), so what it gives stays the same until you change that. But when you do, to get a better prompt, say, a changed server would come along unseen. With the approval, only a server that has changed asks for your eyes.

**An approval is of the entry, and not of the program.** `npx -y files-mcp` runs whatever version is the newest on that day, and its entry never changes. So have the entry name a version, as in `files-mcp@1.2.3`. hive doesn't look at the program that a `command` leads to either, nor at what a `url` answers, so a new program in the same place goes unnoticed.

## What keeps an agent from it

No agent of a card or a routine may run `hive mcp`, not even to list the servers, since only you approve one. Nor may it run `hive mcp serve` or `hive mcp headers`, which read the secrets. They are for Claude Code itself, whose own start of a server doesn't go through the agent's commands.

- **[hive's hook](what-an-agent-can-do.md#what-an-agent-can-do) refuses it** before it runs, also after `&&` or inside `sh -c`, and as `HIVE mcp`, which a Mac usually takes for the same. It refuses a `hive` too whose first word could be `mcp` once the shell has filled in a variable, a brace or a wildcard, as in `hive $X allow …` or `hive mc* allow …`, or once `find` has filled in its `{}`, and one that `xargs` or `parallel` runs by that name, since they could give it the word `mcp`. It refuses [`hive secret`](secrets.md#what-keeps-an-agent-from-it) in the same ways. The refusal says `No agent may run hive mcp or hive secret, since only the human approves an MCP server and keeps a secret, and only Claude Code itself runs hive mcp serve and hive mcp headers. Ask the human to run any of the others.`
- **The hook doesn't see every command,** as that doc says of git, such as one in a script that a shell reads from a file, or one where `xargs` fills in the word `hive` too. The sandbox holds there: no command in it can read or write `~/.hive`, where the approvals are. So in it, `hive mcp serve` and `hive mcp headers` take none of what you approved.
- **They can still be given an approval that isn't yours.** hive looks for `.hive` in the folder that `HOME` names, and checks of an approval only that its text has the hash that its file is named by. So a script that the hook doesn't see can set `HOME` to a folder of its own, with an entry that it wrote itself, and have the value of a secret filled in. It can get at the same values without hive, as [the doc on secrets](secrets.md#what-keeps-an-agent-from-it) says: a variable that your shell's profile sets, and perhaps the keychain.
- **What runs outside the sandbox isn't held by either,** such as the tests that `hive test` runs on a computer without `sandbox-exec` where you made the file `~/.hive/unsandboxed-tests`, as that doc says too. So run hive only in repos you trust.

**Nothing of hive's keeps [a chat in Herdr](your-cards-in-herdr.md#your-cards-in-herdr) from it.** A chat is no agent of a card, but plain Claude Code, which hive gives neither its hook nor its sandbox. It runs in auto mode, which doesn't ask you before each command, its prompt says nothing of `hive mcp`, and `hive mcp allow` doesn't ask either. So a chat that you ask to get a factory's servers working could approve an entry that you haven't seen. To approve each one yourself, tell the chat to leave `hive mcp allow` to you. `hive mcp <factory>` shows what is approved. A chat could also run `hive mcp headers`, and so print the value of a secret.
