# The events file

hive writes a line to `~/.hive/events.jsonl` at each moment that you may care about, for something else to bring to your phone, such as [the notifier](telegram-notifications.md#telegram-notifications), which sends each line to your Telegram chat. Which events it sends is up to you, in `~/.hive/notify`, as [Telegram notifications](telegram-notifications.md#telegram-notifications) tells. There is one file for the whole computer, which only you can read. Every hive on the computer adds lines to it, each in one write, so that several can write at once. Writing an event never waits on the network, and it never stops a card, the watch or the dispatcher: when the file can't be written, hive says why once on stderr, the event is lost, and the card, the watch or the dispatcher goes on.

| Event | When |
|---|---|
| `started` | A card gets its worktree, whoever started it |
| `needs-human` | A run stops to ask you, at a step's question, at a gate in the factory, or before a step sends the card back to the same earlier step a 4th time since your last word on it or the watch's last send-back. It is written once for each stop, also when the card is run again before you answer |
| `failed` | A step says that it can't be done, or its session crashes, unless you had stopped it, or the card stops because it keeps going round |
| `pr-opened` | A step hands off to the end with a link to a pull request that no earlier hand-off of the card gave, not counting one that asked you or failed |
| `waiting-on-you` | The watch sees that the card's open pull request needs you, as when it is held back from auto-merge, and it didn't need you when the watch last looked. A card that you stopped, or that isn't at its end, has none |
| `limit-wait` | A step's session starts to wait for a Claude usage limit to reset, as `build waits for the weekly limit, until Mon 6am`. It is written once for each wait, not for each retry within it, and once more for a later wait after the session went on. A routine's session writes none |
| `cant-rent` | The dispatcher looks whether to rent a machine, and [AWS couldn't be reached](rented-machines.md#let-hive-rent-by-itself) when it last asked, up to 5 minutes before, such as with a sign-in that has ended or a file `aws-profile` that can't be read, while at least one run waits and the rent level isn't `off`. A run for which a rented machine is free or on its way counts too, and so does one that hasn't waited as long as the level says yet. It is written once until AWS has answered again, and once more by a dispatcher that starts again meanwhile. A launch or a termination that AWS refuses writes none |
| `cant-start` | The watch finds an issue in [Todo](watching-the-cards.md#what-todo-starts) that is for its repo and that nothing blocks, and claude can't be started, such as when it isn't on the `PATH`. It is written once until the watch has found that claude starts again, which it looks at only when there is such an issue, and once more by a watch that starts again meanwhile |
| `merged` | The watch sees the card's pull request merged |
| `routine-ended` | A routine ends with its report, or fails |

The card of [a benchmark's trial](benchmarks.md#how-a-trials-card-runs) writes none of these. `cant-rent` is the dispatcher's own, so it can still be written while a trial's tests wait for a machine.

Each line has:

| Field | What it is |
|---|---|
| `id` | Unique to the line |
| `time` | When it was written, in UTC |
| `event` | One of those above |
| `repo` | The main folder of the repo. `cant-rent` has none, since it is about the dispatcher |
| `summary` | One line on what happened, of any length. Where it quotes a question, a hand-off or an error, it has the whole first line of that. Of `cant-rent`, it is why AWS can't be reached or the file `aws-profile` can't be read, as the dispatcher says it, then how many runs wait, as `10 runs wait.` Of `cant-start`, it is why claude can't be started, as `No issue in Todo is started: claude isn't installed, or isn't on your PATH` |
| `card`, `title`, `worktree` | The card's name, its title and its worktree. A routine's event, `cant-rent` and `cant-start` have none |
| `issue`, `pull` | The links to the card's issue and pull request, where it has them |
| `question` | Of `needs-human`: what you are asked, which is the step's brief, or its hand-off when it gave no brief, or the gate's own question |
| `recommends` | Of `needs-human`: whether a plain yes takes the answer that the step recommends. At a gate it is `false`, since only approve goes on there |
| `factory` | Of `merged`: the folder of the factory that the card went through, its own one when it extends or imports another. A line from an older hive has none |
| `routine` | Of `routine-ended`: the routine's name |

```json
{"id":"0b6f6f5e-3c1a-4a43-9b8e-6f1d2d0c9a51","time":"2026-12-19T09:12:41.000Z","event":"needs-human","repo":"/Users/me/projects/api","card":"lab-12-export-orders","title":"Export orders","worktree":"/Users/me/projects/api-worktrees/lab-12-export-orders","issue":"https://linear.app/acme/issue/LAB-12/export-orders","summary":"plan asks you: Text or a number?","question":"Text or a number?","recommends":true}
```

The file is kept small: once its oldest line is more than 8 days old, the next hive that writes to it drops every line older than 7 days.
