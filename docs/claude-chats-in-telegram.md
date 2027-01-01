# Claude chats in Telegram

`/new <message>`, sent to hive's bot in [the chat that you paired with it](telegram-notifications.md#telegram-notifications), asks Claude about the repos of a [space](spaces.md#spaces). It opens a thread of its own, and Claude's reply comes there. What you write in that thread goes on with the chat, until you [end it](#going-on-with-a-chat-and-ending-it) with `/end`. What cards tell you, the buttons under it and `/brief` stay in the main thread, and none of them waits for Claude.

First switch threads on for the bot, on the computer:

```sh
hive notifier threads on
```

It also keeps the bot's users, and so you, from opening threads. Otherwise Telegram's apps can open one by themselves for what you type in the bot's main view, which now stays in the main thread. The command needs only the bot's token: it works whether or not the notifier runs or a chat is paired. Then:

- **It says that both are so** only when Telegram's `getMe` says so of the bot afterwards.
- **When Telegram refuses the change, or gives a `getMe` afterwards that doesn't have both so,** it says which and why, and ends with 1. Change what isn't so yet in [@BotFather](https://t.me/BotFather) then: open the bot's settings, turn on **Threaded Mode**, and keep users from opening threads.
- **When anything else goes wrong, such as no network or a token that Telegram refuses,** it says only that, and ends with 1 too. Telegram may have taken the change by then. Run the command again once that is put right.
- **`getMe` may say that threads are off while they are on.** So when only that is wrong, try `/new`, which asks Telegram for the thread whatever `getMe` says.

While threads are off, Telegram refuses the thread of a `/new`, and the bot's answer names this command.

- **Send `/new <message>`,** as in `/new What does this repo do?`. It may have the bot's name after it, as `/new@<bot name>`, and can be sent from any thread, also as a reply. Only a reply to a message that the bot sent of a card or a routine opens no chat, whatever it starts with: it is taken as any other reply to that message. That holds for as long as hive keeps the message, which is 8 days, and then until hive next keeps another one.
- **With several spaces, start with the space's name,** as in `/new acme What does this repo do?`, in capitals or not. When one space's name starts with another's, the longest name that fits counts. With one space, leave the name out: all that comes after `/new` is the message.
- **With several spaces and none named, the bot asks `Which space is this chat for?`** in the main thread, with a button for each space. A tap starts the chat there with the message that you sent, and the question then says `Started in <space>.`, with no buttons. Another tap starts nothing. When no chat can start, as in a space that is no longer there, the bot says why, and the question keeps its buttons, so that you can tap again. The buttons work for as long as hive keeps the question, which is 8 days, and then until hive next keeps another message. A reply to the question does nothing, but for a `/new` or an `/end`.
- **The thread is called `<space>: <the message's first line>`,** cut to the 128 characters that Telegram takes. [The reply is shown there as it is written](#how-a-reply-is-shown).
- **When no chat can start, the bot says why in the main thread,** opens no thread and starts no Claude. That is so with no message, with no space, when Telegram refuses the thread, and when hive finds the bot's token no more, as once you have removed it. A chat that you unpair meanwhile is told nothing, and only the notifier's output says why no chat was started. A thread that Telegram was already asked for may still open there, and stays empty.
- **When Claude gives no reply, the thread says why,** as at a usage limit or when Claude Code is signed out.
- **Only the person who paired the chat can start one,** and only in a private chat with the bot. In a paired group, `/new` says how to pair a private chat instead.

**The bot's menu, beside the message box, lists `/new`, `/end` and `/brief`,** each with what it does. A tap on one there sends it bare, so type `/new` yourself, with your message. Only the paired chat has the menu, and only when it is a private one: a paired group has none. The notifier sets it as it starts and as a chat is paired. When Telegram doesn't take it, only the notifier's output says so, and the notifier tries again the next time that it starts. `hive notifier unpair` takes it away.

It runs on the account that [a chat in Herdr](your-cards-in-herdr.md#the-issues-the-settings-and-the-chat) runs on as you send the `/new`, and stays on that one. It never runs on your API key.

## How a reply is shown

- **The thread shows the reply so far while Claude writes it,** and that the bot is typing until the first words are there. When Claude writes something, runs a command and then writes on, the thread shows the newer piece in place of the older one. The last piece is the reply, which then comes as a message that stays. Of a reply that needs several messages, only the last one so far is shown meanwhile.
- **It is brought up to date about once a second,** and all chats that are being answered share that: with three of them, each is brought up to date about every 3 seconds. When Telegram doesn't take what is so far, the thread shows that the bot is typing, or nothing for as long as Telegram says to wait, and hive tries again. When Telegram refuses the text itself, it tries again only once Claude has written more. The reply comes all the same.
- **Tap Stop under a reply that is being written to end it.** What was written of it stays, the thread then says `Stopped.`, and the messages that wait are answered. Your next message goes on with the same session. What a command that you approved has done by then isn't undone, nor is a change that you approved. When the chat's process is killed right after the tap, what was written is lost, and the thread still says `Stopped.` A tap that comes once Claude has ended changes nothing: the whole reply comes. When the reply can't be stopped, only the notifier's output says why.
- **The reply comes with its Markdown:** headings, lists, tables and code blocks. A message holds 32768 characters and 500 blocks, such as paragraphs, list items and rows of a table, so a longer reply comes in several. None is cut inside a code block or a table that fits in one message. A larger one goes on in the next message, with its fence or its header again, unless a row of the table or its header is too long for that: it is then cut as text. [A command](#commands-that-ask-you-first) or [a change to a file](#changes-that-ask-you-first) that Claude asks for comes as plain text.
- **No image is loaded, and no HTML does anything.** An image comes as a link, so that Telegram loads nothing from an address that Claude wrote. A tag is shown as text, since one could be a button that acts as one of hive's own. `$` doesn't begin a formula, but a fence that is marked `math` comes as one.
- **Code shows as Claude wrote it when it is in a fence, or between backticks on one line.** Other code comes as text, with its backticks or its tildes: a fence in a quote, code between backticks that goes on over a line break, and code between backticks in a table with a `|` in it that has no `\` before it. Code that is only indented counts as text too, so what hive sends for a sign can show in it: `&lt;` for a `<`, `\$` for a `$`, and `<code>` with signs such as `&#36;` for backticks with one of these between them. Where a message begins with indented lines, or they come after a code block, as in a list, they are sent without the indentation that they share.
- **When Telegram refuses the Markdown of a message, that message comes as plain text,** in parts of at most 4096 characters. The chat's `output` says why.
- **When Telegram says to wait, hive waits for as long as it says** and then sends the same message again, so that each part comes once.

## Going on with a chat, and ending it

- **Write in the thread to go on.** The same session of Claude answers there, and knows what was said before, also after the notifier or the computer has started again. A reply to a message there counts as any other text. Only a `/new` opens another thread, and a `/brief` is answered in the main one. A message with no text, such as a photo, gets no answer.
- **What you send while Claude answers waits.** Each message is then answered by itself, in the order that you sent them. When Claude asks for [a command](#commands-that-ask-you-first) or [a change to a file](#changes-that-ask-you-first) meanwhile, they wait for your tap too. One chat never waits for another.
- **A reply that was cut off is told of once,** as when the computer started again meanwhile: `This reply was cut off. The next message goes on from there.` The messages that waited are answered after that, and otherwise the next one that you send. When the chat's process was killed before the message had reached Claude's session, the message is asked again instead, and the thread is told nothing of it. When only `claude` was killed by then, as when the computer ran out of memory, the thread says `Claude gave no reply`, with why, and the message isn't asked again.
- **Send `/end` in the thread to end the chat.** It may have the bot's name after it, as `/end@<bot name>`. A reply that is being written stops, and the messages that wait are dropped, and so is a command that waits for your tap: its message then says `Not run: the chat has ended.` What a command that you approved before has done by then isn't undone. The thread's name gets `Ended: ` before it, and the thread says `This chat has ended.` What was on its way to Telegram by then may still come. The thread itself stays, and so does Claude's session. When Telegram doesn't take the new name, only the notifier's output says so.
- **A chat that has ended takes no more messages.** Each one, and another `/end`, gets `This chat has ended. Start another with /new <message>.`, and no Claude starts.
- **`/end` anywhere else ends nothing.** The bot says in the main thread to send it in the thread of the chat, also when it was a reply to a card's message.
- **Claude Code clears old sessions away.** A message in a chat whose session is gone gets `Claude Code no longer has this chat. Start another with /new <message>.`
- **When Claude can't be started for a message, the thread says why.** That is so when the space's folder or the account's isn't there any more, or when the notifier finds the bot's token no more as the message comes. Send the message again once that is put right. After a tap, the thread says the same, and the buttons go on working. When it is `claude` itself that can't be started, as when it isn't on the PATH any more, the thread says `Claude gave no reply`, with why. After a tap, the message with the command says `Approved` or `Denied` by then and its buttons are gone, though the command wasn't run, so ask Claude for it again. The thread isn't told when [the chat's process ends before it has begun on the message](#what-is-kept).

## What Claude can do there

Claude works in the space's folder, `~/.hive/spaces/<name>`, and is told of the space and its repos as a chat in Herdr is. By itself it can only read, and [look at cards and pull requests](#commands-that-need-no-tap). For more, such as starting a card, it [asks you for the command](#commands-that-ask-you-first), and for a file, [for the change](#changes-that-ask-you-first):

- **It reads the files in the main folders of the space's repos,** as they are on disk, and runs commands that only read, such as `git log`.
- **It can't read what hive hides from [a card's agents](what-an-agent-can-do.md#what-an-agent-can-do),** such as your keys and sign-ins and the rest of `~/.hive`. When the chat runs on an account in `~/.hive/accounts`, the Read tool can read that account's folder there, but not the sign-in in it, as with a card's agents.
- **It can't read these files of the repos as they are on disk,** in any folder: `.env`, `.env.*`, `*.pem`, `*.key`, `*.p12`, `.npmrc` and `.claude/settings.local.json`.
- **It can read a repo's git folder,** since `git log` needs it. So a key file that was ever committed can be read there, as with `git show HEAD:.env` or `git log -p`, also when a later commit took it out, and the reply can bring it to Telegram. The same goes for `.git/config`, with a token in it if you put one there.
- **A chat isn't started when a repo that the space links to is in the space's own folder,** since hive couldn't hide its files from a command then. hive looks only at what `repos` links to. Of a clone that is elsewhere in the space's folder, with no link to it, a command can read the `.env` and the like, so keep none there.
- **A command may still read your other files,** those that hive doesn't hide.
- **It changes nothing by itself,** but for what `git fetch origin` brings into a repo's git folder, and what `hive factories` and `hive watching` keep in `~/.hive`: [what a factory imports](the-factory-spec.md#fetching-them), [the expanded factories](the-factory-spec.md#the-expanded-factory) and [the newest commits of the shared repos](spaces.md#spaces). Its Edit and Write tools wait for your tap, it has none for notebooks, and its commands in the sandbox can't write in the space or its repos. For a change to a repo, it is told to propose a card, and to make the change in the checkout only once you have said yes to that.
- **It reaches no host** with a command in the sandbox, and has no web search. Of the commands that need no tap, `git fetch origin`, `gh pr view` and `gh pr checks` reach the repo's own remote, with your sign-in. `hive factories` fetches from GitHub each import of a factory that isn't fetched yet, which is mostly of another repo, and without `--json` [asks it for the newest commit](spaces.md#spaces) of each shared repo that the factories in use import. `hive watching` fetches the imports of the factory of a repo that a watch runs for and whose `issues` names a Linear team. While GitHub gives no answer, each such import, and each repo that is asked for its newest commit, can take about a minute and a half.
- **It runs no `hive` by itself but `hive log`, `hive watching` and `hive factories`,** so it starts no card and answers none without your tap.
- **It loads none of your own Claude settings, skills or connectors,** and no `CLAUDE.md`, though it can read a repo's.

None of these limits hold for a command that you approve.

## Commands that need no tap

A few commands that only look at cards and pull requests have to leave Claude Code's sandbox, and run without asking you. So you can ask how a card or a pull request stands, and get the answer with no buttons. Each has to be the whole command, in one of these forms:

- **On its own, or as `cd "<main folder>" && <command>`,** with the main folder of a repo of the space:
  - `hive log` and `hive log --repo <name>`
  - `hive watching`
  - `hive factories` and `hive factories --json`
  - `git fetch origin`, which goes by the repo's own git settings and hooks, as when you type it, but asks where a card's agent could write one of those hooks, as said below
  - `gh pr view` and `gh pr checks`, with or without the number or the branch of a pull request, and with the flags that [a card's agents](what-an-agent-can-do.md#what-an-agent-can-do) may give them, such as `--json` or `--comments`, but not `--web` or `--repo`. One with `env` in its `--jq`, in capitals or not, asks, since that can print the environment, with any key in it
- **In the worktree of a card, as `cd "<worktree>" && hive log > /dev/null && <command>`:**
  - `gh pr view` and `gh pr checks`, as above
  - `git branch --show-current`
  - `git rev-parse --path-format=absolute` with `--git-path hive-run.json`, `--git-path hive-pull.json` or `--git-common-dir`

**Any other form asks you,** such as one with a pipe, a redirection, a variable or another command beside it. So does one in another folder:

- The folder after `cd` has to be written in full, as git gives it, with no `~` and no link on the way. A worktree is any that git lists for a repo of the space.
- On its own, a command runs without asking only while Claude is in the space's folder or right in a repo's main folder, and not in a folder below that.
- In a repo's main folder whose git folder has a `commondir`, and in a worktree that leads to another git folder than its own, where [hive runs no git of its own](what-an-agent-can-do.md#what-an-agent-can-do) either, each asks.
- Those of `git` and `gh` also ask where they would go by another repo than the space's: in the space's folder when a repo is around that, in a main folder whose own git folder git can't use, and anywhere while `GH_REPO` is set for the notifier. A `GIT_DIR` or `GIT_COMMON_DIR` that is set for it doesn't count, since hive doesn't give those on to the chat. In a space's folder with no repo around it, they only fail.
- `git fetch origin` also asks where git would take its hooks from a place that a card's agent can write, since they would run with your full rights. Those places are the git folder of each repo of the space, but for its `hooks`, and every worktree of these repos. That is so when `core.hooksPath` names a folder there, such as `.git/husky`, when it or `.git/hooks` leads there through a link, and when a file in the folder of the hooks is a link to there. A `.husky` in the main folder itself doesn't count, since no card's agent can write in it. What a change that you approved can do there is said below. Nor does a `core.hooksPath` of `/dev/null`, which turns the hooks off. The fetch asks too when git can't say what `core.hooksPath` is, or when hive can't list the files in the folder of the hooks. hive looks only at the repo's own hooks, and only right before the fetch. It doesn't look at these, any of which could still run what an agent wrote:
  - what the hooks run themselves
  - a hook set in git's config as `hook.<name>.command`
  - a file in a worktree that git's config brings in with `include.path` or `includeIf`, which can change after hive has looked
  - the hooks of a submodule, which git also fetches when its commit has moved. An agent's commands can't write in the submodule's git folder, but the submodule's config or a link there can lead to where they can
  - the other places that an agent's commands can write, which are Claude Code's temporary folders and `~/.npm/_logs`

**A change to a file that you approved can run with one of these, with no other tap.** hive doesn't look for such a change before it lets one run, and each runs with your full rights:

- `git fetch origin` runs the repo's hooks that git has for a fetch, such as `reference-transaction`. One of these can be a file in the main folder, as with a `core.hooksPath` of `.githooks`, or can run a script there. The same goes for a file there that git's config brings in, which `gh` goes by too.
- `hive log`, `hive watching` and `hive factories` run the code of the hive that the notifier runs from. When its checkout is the main folder of a repo of the space, that is the code as you had it changed.

So read [a change to such a file](#changes-that-ask-you-first) as you would read a command.

hive looks at the folder right before Claude Code runs the command. In a worktree that hive made, the `hive log` in the command looks once more. In any other folder, what changes there in the moment between isn't seen.

## Commands that ask you first

When Claude needs a command that has to leave the sandbox, such as `hive run`, `hive answer` or a call to Linear, and it isn't one of [those that need no tap](#commands-that-need-no-tap), the thread gets what Claude says of it, and then the whole command, with **Approve** and **Deny** under it. A command longer than a message comes in as many as it takes, with the buttons under the last. A character that a phone would show nothing of, such as a control character or a space of no width, or that turns the text around, shows as a sign, mostly `�`. So does one that only looks like a space or a line break, such as a space that doesn't break. A plain space, a line break and a tab show as they are. Some emoji have one in them, and so show it too.

- **Approve runs that command once,** on the computer, outside Claude Code's sandbox and with your full rights, as if you had typed it. So read all of it first. **Deny** runs nothing. The message then says `Approved` or `Denied`, its buttons go, and Claude goes on in the thread with what came of it.
- **Nothing runs until you tap, however long you take.** No Claude waits meanwhile, and the buttons still work after the notifier or the computer has started again. This needs Claude Code v2.1.295 or later: hive's hook has the command wait, and when that hook fails or takes too long, an older one runs the command with no tap. hive doesn't check which version you have.
- **Write in the thread in place of a tap, and the command isn't run.** Its message then says `Not run: you wrote instead.`, and Claude answers what you wrote, together with any message that waited since before the buttons came.
- **A tap counts once the message says `Approved` or `Denied`,** which is mostly at once. Until then you can still keep an approved command from running, by a tap on Deny or by writing in the thread. A tap on Approve never undoes either. When the thread says then that Claude couldn't be started, the command isn't run, and its buttons go on working or come back. Only a tap by the person who paired the chat counts, and one on buttons that are gone does nothing.
- **Several commands come one after the other.** Claude is told to ask for one at a time. When it asks for several at once all the same, one waits for your tap and Claude Code refuses the others, which Claude can ask for again, from v2.1.349 on. An older Claude Code runs only the first.
- **A command that has to do with the bot is refused, and you aren't asked:** one with `HIVE_TELEGRAM_TOKEN`, `hive-telegram` or `.hive/notifier` anywhere in its text, also inside the text of a card, and one that runs `hive notifier`, or that hive can't tell doesn't, as `hive $X`. Claude is told why. Otherwise a chat could read the bot's token, or pair another chat with it.
- **Another spelling can get past that,** such as one that puts the name of the file together from parts. The command then comes with the buttons, and you see it whole, so deny one that you don't understand.
- **A command that is cut off isn't run again,** as when the computer goes down while it runs. The thread says that the reply was cut off, and the command may have done some of its work by then.
- **For Linear, Claude is told to have the command read hive's key from the keychain** and give it to `curl` without showing it. It is the one that you saved in the item `hive-linear` [for hive itself](../README.md#hive).

## Changes that ask you first

When Claude wants to change a file in the main folder of one of the space's repos, the thread gets what Claude says of it, and then the whole change, with **Approve** and **Deny** under it:

```
/Users/you/projects/app/README.md

Line 12:
-Teh app
+The app
```

First comes the file's path, with `(new file)` after it for one that isn't there yet. Then comes each place that changes, with the lines that go after a `-` and those that come after a `+`, and no others. A change longer than a message comes in as many as it takes, with the buttons under the last, and has the same signs for what a phone wouldn't show as [a command](#commands-that-ask-you-first).

- **Approve makes that change and no other,** on the computer, in the checkout as it is on disk. Nothing is committed: a commit and a push are commands, and ask you as those do. **Deny** leaves the file as it was.
- **All else goes as for a command:** nothing is changed until you tap, however long you take, a message in place of a tap or an `/end` takes the buttons away, and a tap counts once. The notes are the same too, such as `Not run: you wrote instead.` What a cut-off or a file of hive's that can't be read does to a command, it does to a change.
- **What you approve can run later with no other tap,** when it is a file that something on your computer runs. A git hook in the main folder, or a script that a hook calls, can run at the chat's next `git fetch origin`. When the repo is the checkout that your hive runs from, a change to hive's code counts from the next time that hive starts, as with the chat's next `hive log`, and also for the hook that has a chat's commands and changes wait for your tap. [Commands that need no tap](#commands-that-need-no-tap) says more. The thread doesn't point such a file out, so go by its path.
- **A file that has changed since you were shown the change stays as it is,** also when you tap Approve. Claude is told so, and can ask for the change again.
- **Claude still asks first whether to make the change in the checkout,** in place of a card, and you answer that by typing. The buttons come after it.

Claude is told why, and you aren't asked, when a change is to one of these:

- **A file outside the main folders of the space's repos,** such as one in a card's worktree, or one that a link in a repo leads to out there.
- **A file by a link that hive can't follow,** such as one to a folder that isn't there, since hive can't tell you which file would change.
- **A file in the space's own folder,** or anywhere else in `~/.hive`.
- **A file in a git folder,** whatever that is called.
- **A file that can have keys in it,** in any folder of a repo, in capitals or not: `.env`, `.env.*`, `*.pem`, `*.key`, `*.p12`, `.npmrc` and `.claude/settings.local.json`. So a `.env.example` can't be changed here either.
- **A file that isn't plain UTF-8 text, or that hive can't read,** since hive can't show you all of the change.
- **A file of which only some lines end in CRLF,** when Claude asks with its Edit tool, since Claude Code could change the ends of other lines too. A Write, which gives the whole file, does come with the buttons.

Claude is also told to put the call right, with no buttons, when it names the file by another path than its real one, when the file or the text that it wants to replace isn't there, or that text is there more than once, when it takes out only the end of a line, since Claude Code could take the line break too, and when nothing would change.

**Claude Code may still refuse a change that you approved,** for a file that it protects by itself, such as one in `.claude`. The message says `Approved` then, the file is as it was, and Claude says so in the thread.

## What is kept

The notifier starts a process of its own for a chat with a message to answer, or with a tap on a command, and that process ends once no message waits, or once a command waits for your tap. What is said of a command here goes for a change to a file too. So the replies also come when the notifier has stopped or started again meanwhile. While Telegram can't be reached, that process tries to send the reply again every 5 seconds. When Telegram refuses a part of the reply as plain text too, as in a thread that you deleted, it gives up on the rest of that reply and goes on with the next message. When Telegram refuses the bot's token, and once you have unpaired the chat, it ends, and the chat gets nothing more but what was on its way. The chat's `output`, as told below, says so.

- **Each chat has a folder `~/.hive/notifier/chats/<chat>-<thread>`,** which only you can open:
  - `chat.json` has the thread's name, the space, the account and the id of Claude's session.
  - `waiting` has a file for each message until Claude's session has it, named by the number that Telegram gave it.
  - `turn` has the number of the last message that Claude was given, and whether its reply is done with.
  - `stopped` has the number of the last message whose reply you ended with Stop, until Claude goes on after a tap on a command.
  - `asked` is there while a command waits for your tap. It has the id of Claude's call, the text and the id of the message with the buttons, a key that those buttons hold, and the numbers of the messages that waited before they came. For a change, it also has a hash of the file as it was when you were shown the change.
  - `tap` has that key and what you tapped, until the chat's process has taken it.
  - `lock` and `claude` say which process answers the chat, and which `claude` it runs.
  - `ended` is there once you have ended the chat, with the number of that `/end`.
  - `output` has what went wrong, if anything did.
- **Claude Code keeps the session itself,** with your messages and the replies, among the other sessions of the account. hive never clears that away, and the chat's folder only when a `/new` opens a thread with the same number, as another bot can.
- **`~/.hive/notifier/new` has the last `/new`,** by its number, its chat and its thread, with the thread's name, and so the first line of what you typed. It is there so that one that Telegram hands over twice opens no second thread and asks Claude nothing twice.
- **`~/.hive/notifier/sent` has each question which space a chat is for,** with the message of its `/new` and the names of the spaces as they were then, for 8 days, and then until hive next keeps another message.
- **The notifier looks every 2 seconds for a chat that nothing goes on with,** though a message waits there, you tapped a button under a command or a reply was cut off, and starts a process for it. It starts no second one while the chat stands as it did, so that one that can't go on isn't started over and over. The next message in the thread has it go on, and so does starting the notifier again, or pairing the chat again. When it finds the bot's token no more, it starts none, tells the thread so once, and the messages go on waiting. When a chat can't be read, the notifier's output says why, once, and the other chats go on.
- **When the process of a chat ends before it has begun on a message, the thread isn't told.** That is so when that process finds the bot's token no more though the notifier had just found it, as when you remove it right then or the keychain gives no answer within 30 seconds, when `ps` fails, and when the process is killed in that moment. The message goes on waiting until one of the three above has the chat go on. The same goes for a tap, which counts then, and another tap has the chat go on too. When you tap Deny or write in the thread then, an Approve from before counts no more. The chat's `output` says why, but for a process that was killed.
- **A `claude` that is left at work when its chat's process was killed is ended first,** since only one may go on with a session. When it still runs after 20 seconds, the thread is told `Claude couldn't be started`, with why. The messages go on waiting, and the next one in the thread has hive try again.
- **When the process of a chat is killed in the moment after it sent a reply** and before it has noted that, the thread says of a whole reply that it was cut off. After a power cut, a `turn` that was spoiled counts as a reply that was cut off too, and a message that Telegram hands over again then may be asked twice.
- **When `asked` was spoiled, as after a power cut,** the thread says that what Claude last asked for isn't done and that its buttons do nothing, so ask Claude for it again. hive can't tell then whether that was a command or a change. When `tap` was, the thread says so too, and to tap again. While no process can tell the thread of a spoiled `asked`, as when `ps` fails, a tap and an `/end` have the notifier's output say it. In a chat that has ended, only that output says it.
- **When the process of a chat is killed just as it sends the buttons,** and before it has noted that they came, the thread says that the reply was cut off, and those buttons do nothing. When Telegram refuses a part of a command, no buttons come, and the chat's `output` says so.
- **When the notifier is killed just as it opens a thread,** it can't tell afterwards whether the thread was made. It then says `This /new may not have started a chat. If no thread came, send it again.`, or, for a tap on a space, `This tap may not have started a chat. If no thread came, tap again.` When it is killed just as it sends the question which space a chat is for, it may ask that twice. Only the buttons of the second question do anything then.