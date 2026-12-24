# MCP servers

A factory can name MCP servers for its workers, under [`mcpServers`](the-factory-spec.md#what-a-workers-secrets-and-mcp-servers-come-to). `hive mcp` shows you which, and has you approve each one's exact entry:

- **`hive mcp <factory>`** lists each MCP server of each worker.
- **`hive mcp allow <factory> <server>`** approves the servers of that name, as the factory has them now.
- **`hive mcp forget <factory> <server>`** takes that back.

**hive starts no MCP server yet.** It still [refuses a factory that has one](the-factory-spec.md#what-hive-refuses-of-020) everywhere else, so no card goes through it. For now, an approval is only recorded.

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
- **The list is short.** It leaves out a server's `env` and `headers`, and all of its `url` but the host, with the port when that isn't the usual one. `hive mcp allow` prints the whole entry.
- **It leaves out the servers that hive gives no worker:** those of [scorers](the-factory-spec.md#scorers), those in an import's `factory.yaml`, at its top or in its `workerDefaults`, and those at the top of a [settings block](the-factory-spec.md#shared-settings).
- **Of a factory with none, it says** `<folder> gives no worker an MCP server.`
- **Anything else that is wrong with the factory comes first.** Each of the three commands takes a factory that hive refuses only for its `mcpServers` or `secrets`. With any other problem, such as a server that uses a secret which the worker doesn't have, it says `<folder> can't be used:`, lists each one, changes no approval and exits with 1.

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
- **When it can't record one of several entries,** it says so with exit code 1, after those that it approved before that one. Those stay approved. `hive mcp forget` does the same.
- **A name that no worker's server has is refused,** with the names that there are, and with exit code 1. `hive mcp forget` does the same.

`hive mcp forget factories/strict docs` says `docs, for the worker reviewer, is no longer approved.`, or that it wasn't approved. It takes out the approval only of what the factory has now. When you approved an entry that has changed since, its approval stays, and counts again once a factory has that entry again. To take such a one back, delete its file.

## What an approval is of

**It is of the exact entry:** the server's name, `command`, `args`, `url`, `env` and `headers`, and the names of the secrets that these use. When any of them differs, even in the order of the `args`, that is another entry, and it isn't approved until you approve it too. The order in which the factory writes the keys makes no difference, nor does a key of another tool beside them, such as `x-note`.

**It names no factory and no worker.** An entry that you have approved is approved for every worker and in every factory that has exactly that one.

**It is a file of its own,** `~/.hive/mcp-allowed/<hash>.json`, on this computer. The hash is the SHA-256 of what the file holds, which is the entry as one line of JSON. Only you can read it, and no secret's value is in it. What the factory writes out itself is in it as it is.

## Why you approve each entry

- **A server with a `command` runs with all your rights.** The sandbox holds the commands that an agent runs, and not an MCP server, which Claude Code starts outside it. So a factory from elsewhere could name any program that you have.
- **A server with a `url` gets what the agent sends it,** and the secrets in its `headers`. What it answers goes to the agent.
- **A name says nothing of what runs.** The next commit of a shared factory can have another command under the same name. So hive goes by the entry, and not by the name.
- **An import by its commit isn't enough either.** hive [takes an import only by a 40-character SHA](the-factory-spec.md#imports), so what it gives stays the same until you change that. But when you do, to get a better prompt, say, a changed server would come along unseen. With the approval, only a server that has changed asks for your eyes.

**An approval is of the entry, and not of the program.** `npx -y files-mcp` runs whatever version is the newest on that day, and its entry never changes. So have the entry name a version, as in `files-mcp@1.2.3`. hive doesn't look at the program that a `command` leads to either, nor at what a `url` answers, so a new program in the same place goes unnoticed.

## What keeps an agent from it

No agent of a card or a routine may run `hive mcp`, not even to list the servers, since only you approve one.

- **[hive's hook](what-an-agent-can-do.md#what-an-agent-can-do) refuses it** before it runs, also after `&&` or inside `sh -c`, and where a variable or a brace could make the `mcp` of it, as in `hive $X allow …`. The refusal says `No agent may run hive mcp, since only the human approves an MCP server. Ask them to run it.`
- **The hook doesn't see every command,** as that doc says of git, such as one in a script that a shell reads from a file. The sandbox holds there: no command in it can read or write `~/.hive`, where the approvals are.
- **What runs outside the sandbox isn't held by either,** such as the tests that `hive test` runs on a computer without `sandbox-exec`, as that doc says too. So run hive only in repos you trust.
- **[A chat in Herdr](your-cards-in-herdr.md#your-cards-in-herdr) isn't an agent of a card.** It is plain Claude Code, without the hook, so it can run `hive mcp` when you let it.
