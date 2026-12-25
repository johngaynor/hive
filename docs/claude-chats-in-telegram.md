# Claude chats in Telegram

`/new <message>`, sent to hive's bot in [the chat that you paired with it](telegram-notifications.md#telegram-notifications), asks Claude about the repos of a [space](spaces.md#spaces). It opens a thread of its own, and Claude's reply comes there. For now a thread holds that one message and its reply. What cards tell you, the buttons under it and `/brief` stay in the main thread, and none of them waits for Claude.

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
- **The thread is called `<space>: <the message's first line>`,** cut to the 128 characters that Telegram takes. It shows that the bot is typing until the whole reply is there. The reply comes as plain text, in as many messages as it needs, since one holds 4096 characters.
- **When no chat can start, the bot says why in the main thread,** opens no thread and starts no Claude. That is so with no message, with no space, with several and none named, which it then lists, when Telegram refuses the thread, and when hive finds the bot's token no more, as once you have removed it. A chat that you unpair meanwhile is told nothing, and only the notifier's output says why no chat was started. A thread that Telegram was already asked for may still open there, and stays empty.
- **When Claude gives no reply, the thread says why,** as at a usage limit or when Claude Code is signed out.
- **A thread takes no more messages yet.** Text that you send in it gets an answer that says so, but for a `/new`, which opens another thread, and a `/brief`, which is answered in the main one. A message with no text, such as a photo, gets no answer.
- **Only the person who paired the chat can start one,** and only in a private chat with the bot. In a paired group, `/new` says how to pair a private chat instead.

It runs on the account that [a chat in Herdr](your-cards-in-herdr.md#the-issues-the-settings-and-the-chat) runs on, and never on your API key.

## What Claude can do there

Claude works in the space's folder, `~/.hive/spaces/<name>`, and is told of the space and its repos as a chat in Herdr is. Nobody can approve anything from Telegram, so it can only read:

- **It reads the files in the main folders of the space's repos,** as they are on disk, and runs commands that only read, such as `git log`.
- **It can't read what hive hides from [a card's agents](what-an-agent-can-do.md#what-an-agent-can-do),** such as your keys and sign-ins and the rest of `~/.hive`. When the chat runs on an account in `~/.hive/accounts`, the Read tool can read that account's folder there, but not the sign-in in it, as with a card's agents.
- **It can't read these files of the repos as they are on disk,** in any folder: `.env`, `.env.*`, `*.pem`, `*.key`, `*.p12`, `.npmrc` and `.claude/settings.local.json`.
- **It can read a repo's git folder,** since `git log` needs it. So a key file that was ever committed can be read there, as with `git show HEAD:.env` or `git log -p`, also when a later commit took it out, and the reply can bring it to Telegram. The same goes for `.git/config`, with a token in it if you put one there.
- **A chat isn't started when a repo that the space links to is in the space's own folder,** since hive couldn't hide its files from a command then. hive looks only at what `repos` links to. Of a clone that is elsewhere in the space's folder, with no link to it, a command can read the `.env` and the like, so keep none there.
- **A command may still read your other files,** those that hive doesn't hide.
- **It changes nothing.** It has no tools that edit files, and its commands can't write in the space or its repos.
- **It reaches no host** with a command, and has no web search.
- **It runs no `hive`,** so it starts no card and answers none. It can tell you what to run at the computer.
- **It loads none of your own Claude settings, skills or connectors,** and no `CLAUDE.md`, though it can read a repo's.

## What is kept

The notifier starts a process of its own for each chat. So the reply also comes when the notifier has stopped or started again meanwhile. While Telegram can't be reached, that process tries to send the reply again every 5 seconds. It gives up when Telegram refuses the bot's token or a part of the reply, as in a thread that you deleted, and once you have unpaired the chat, which then gets nothing more but what was on its way. The chat's `output`, as told below, says so.

- **Each chat has a folder `~/.hive/notifier/chats/<chat>-<thread>`,** which only you can open. `chat.json` has the thread's name, the space, the account and the id of Claude's session. `message` has your message until Claude is asked, and `output` has what went wrong, if anything did. Claude Code keeps the session itself, with your message and the reply, among the other sessions of the account. hive never clears any of this away.
- **`~/.hive/notifier/new` has the last `/new`,** by its number, its chat and its thread, with the thread's name, and so the first line of what you typed. It is there so that one that Telegram hands over twice opens no second thread and asks Claude nothing twice.
- **A chat whose process is killed gives no reply,** as when the computer restarts, and its thread doesn't say so. Nor does it when you remove the bot's token in the moment before that process has read it. Ask again with `/new`.
- **When the notifier is killed just as it opens a thread,** it can't tell afterwards whether the thread was made. It then says `This /new may not have started a chat. If no thread came, send it again.`
