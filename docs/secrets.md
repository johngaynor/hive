# Secrets

A factory names the secrets that its workers get, such as the token of an [MCP server](mcp-servers.md#mcp-servers), under [`secrets`](the-factory-spec.md#what-a-workers-secrets-and-mcp-servers-come-to). It only has their names. `hive secret` keeps their values in the macOS keychain:

- **`hive secret set <name>`** asks for the value, and keeps it in place of one that is there.
- **`hive secret <name>`** says whether the secret is there, and where. It never says what it is.
- **`hive secret rm <name>`** takes it out.

**hive gives no agent a secret itself.** Only [`hive mcp serve` and `hive mcp headers`](mcp-servers.md#how-a-server-gets-its-secrets) hand a value on, to an MCP server that you have approved, as Claude Code starts the server for a step that [names it](step-keys.md#giving-a-step-mcp-servers). While a secret of such a server isn't in the keychain, [the step stops before its session starts](mcp-servers.md#what-hive-checks-before-a-session), and says so.

## Keeping one

```
$ hive secret set DOCS_TOKEN
Type or paste the value of DOCS_TOKEN, and press Enter. It isn't shown.
Kept DOCS_TOKEN in the keychain item hive-secret/DOCS_TOKEN.
```

- **Type it once hive asks.** The terminal still shows what you type before that.
- **Ctrl-C keeps nothing,** and exits with 130. Ctrl-D in place of a value keeps nothing either, with exit code 1.
- **It can come from another program too.** When stdin isn't a terminal, hive asks nothing and reads all of it, as in `pbpaste | hive secret set DOCS_TOKEN`. Don't write the value itself in a command, since your shell keeps that in its history.
- **It is the keychain item `hive-secret/<name>`,** under your user name. hive reads the first item of that name, whichever account it is under. So when it still reads another value once yours is there, from an item under another account that comes first, it takes out every item of that name, also those after yours, and adds yours again. Otherwise the items under other accounts stay. `hive secret rm` takes out every item of that name.
- **The value is never an argument of a process,** where `ps` would show it, since hive gives it to macOS's `security` command on stdin. `hive secret` prints it nowhere, and hive keeps it in no file. The one command of hive's that prints a value is [`hive mcp headers`](mcp-servers.md#how-a-server-gets-its-secrets), for Claude Code.
- **hive reads the item back.** When it hasn't the new value, such as while the keychain is locked, hive says that it isn't kept, and exits with 1.

## Names and values

- **A name is any text that isn't blank,** as in the Open Factory Spec, but hive takes none with a `=` or a line break in it. Each of the three commands refuses such a name, with exit code 1, and says what a name may be. A factory can also write a name with a NUL character or half of a surrogate pair in it, which no argument of a command can have. hive takes none of those either. The name counts as you write it, with its spaces and capitals.
- **A secret called `set` or `rm` can't be looked up,** since `hive secret set` and `hive secret rm` with nothing after them print the usage. `hive secret set set` keeps one.
- **A value is one line of ASCII letters, digits, signs and spaces.** hive leaves off the space around it. It refuses an empty one, and one with a second line or any other character in it, such as a tab or an `é`.
- **It can have about 2,000 characters,** and fewer when the name is long, since `security` takes no longer line. hive refuses a longer one, and says how many fit.

A value that is refused leaves the keychain as it was.

## The variable that goes before it

The variable `HIVE_SECRET_<name>` in hive's own environment goes before the keychain, as `HIVE_SECRET_DOCS_TOKEN` does for `DOCS_TOKEN`. `hive secret DOCS_TOKEN` then says that the secret is there, in that variable, and doesn't ask the keychain. A blank one counts as not set. An MCP server in a session [gets only the value in the keychain](mcp-servers.md#how-a-server-gets-its-secrets), since [no session has the variable](#who-gets-none).

`hive secret set` and `hive secret rm` change only the keychain. Once they have, they also say when the variable is set, since hive then goes by that, but for an MCP server in a session. When a value is refused or the keychain fails, they say only why.

## On a computer that isn't a Mac

hive keeps secrets in no other keychain, so the variable is the only place there. It serves a `hive mcp serve` or `hive mcp headers` that you run yourself, but no session: [hive doesn't start an MCP server with a secret there yet](mcp-servers.md#what-hive-checks-before-a-session). `hive secret set` says that there is no keychain and exits with 1, before it asks for a value, and `hive secret rm` exits with 1 too. Both say when the variable is set. This sets the variable in bash or zsh, and doesn't show the value:

```sh
read -rs HIVE_SECRET_DOCS_TOKEN && export HIVE_SECRET_DOCS_TOKEN
```

- **Set it in the terminal that you run hive in,** and not in your shell's profile, since an agent's commands load that too.
- **Give the secret a name that has only letters, digits and `_`.** A shell can't set a variable with any other name.

hive goes by whether there is a `security` command on its `PATH`. So on a Mac where that is missing, it says the same.

## Who gets none

hive takes each variable whose name starts with `HIVE_SECRET_` out of the environment of:

- **every session of an agent,** of a card, a routine or a benchmark, and of [a chat in Telegram](claude-chats-in-telegram.md#claude-chats-in-telegram);
- **[a chat in Herdr](your-cards-in-herdr.md#your-cards-in-herdr),** also when your shell's profile sets it;
- **[the tests](tests.md#the-tests) that `hive test` runs,** on this computer and on each other machine, also when the profile of the shell there sets it.

## What keeps an agent from it

No agent of a card or a routine may run `hive secret`, in any of its three forms, since only you keep a secret.

- **[hive's hook](what-an-agent-can-do.md#what-an-agent-can-do) refuses it,** in every spelling in which it refuses [`hive mcp`](mcp-servers.md#what-keeps-an-agent-from-it), and with the same words. It refuses `security` too, which reads the keychain.
- **The hook doesn't see every command,** such as one in a script that a shell reads from a file. Don't count on anything else to keep the keychain from an agent that means harm, so run hive only in repos you trust.
- **A variable in your shell's profile isn't out of its reach.** The agent's commands load the profile, and get the variable from there again.

**Nothing of hive's keeps a chat in Herdr from it.** A chat is plain Claude Code, which hive gives neither its hook nor its sandbox, and it runs in auto mode, which doesn't ask you before each command. So it could run `hive secret set` or `hive secret rm`, and read a secret with `security`. Tell a chat to leave secrets to you.
