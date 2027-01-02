// What hive prints when it can't take a command: a line or more on each that it
// takes. A new command adds its own here, beside those of its group.

export const USAGE = `Usage:
  hive show <factory>         Check a factory and print its steps, with each secret of their MCP servers that is missing here
  hive show <factory> --mermaid
                              Print its steps, ways in and edges as a Mermaid flowchart, for a README, a pull request or an issue
  hive factories [--json]     List each space in ~/.hive/spaces with the factory that it uses, each repo that has another,
                              its own factories and those that its repos hold, and what is wrong with any that can't be used.
                              Those of a repo are read as its origin was last fetched. Then ask GitHub for the newest commit of each
                              shared repo that the factories in use import, but for those that a repo holds, and say which commit
                              they are at, and when that isn't the newest, how to move the space.
                              With --json, for a program, with each usable factory's graph and without those commits
  hive imports <factory>      Fetch all that a factory or a routine imports, at any depth, and print where each import is
  hive expand <factory>       Print the plain factory that one that imports, or has skills, expands to, or the same for a routine,
                              and which routines a factory has, with where each comes from
  hive mcp <factory>          List each MCP server that a factory gives a worker, with what it runs or reaches, the secrets that it gets,
                              and whether you have approved it. The session of a step gets those that the step's x-mcp names
  hive mcp allow <factory> <server>
                              Approve each MCP server of that name in the factory exactly as it is written there now, and print it whole.
                              Once anything in it changes, it is no longer approved
  hive mcp forget <factory> <server>
                              Take the approval of each MCP server of that name out, as it is written in the factory now
  hive mcp serve <hash>       Run the program of the approved MCP server with that hash, with the values of its secrets in its environment,
                              as Claude Code is to do. The hash is the name of the approval's file in ~/.hive/mcp-allowed
  hive mcp headers <hash>     Print the headers of the approved MCP server with that hash as JSON, with the values of its secrets in them,
                              for Claude Code
  hive secret <name>          Say whether the secret of that name for agents is there, in the macOS keychain or in the variable
                              HIVE_SECRET_<name>, which goes before that, and never what it is. An MCP server in a session
                              gets only the one in the keychain
  hive secret set <name>      Ask for the secret's value without showing it, or read it from stdin when that is no terminal,
                              and keep it in the keychain, in place of one that is there
  hive secret rm <name>       Take the secret out of the keychain
  hive space new <name> --repo <main folder>... [--factory <name>] [--source <owner>/<repo>[@<sha>]] [--dry-run] [--json]
                              Make the space ~/.hive/spaces/<name> for the repo whose main folder that is, with a factory of its own,
                              which extends the one in factories/<name> of a shared repo on github.com, and a hive.yaml that names it.
                              With no --factory, it is factories/default. The repo is johngaynor/hive-factories, or the one that --source
                              names, at the commit given there, or else at the newest of its default branch.
                              With --factory repo:<name>, the space gets none, and hive.yaml names the one that each repo holds itself.
                              Give --repo once for each repo: each gets a link named after its folder. With several, an issue needs
                              the label of its repo, Repo/<name>, to start from Todo or by a merge, and hive prints each label.
                              Each check is made first, and a refusal makes no space.
                              With --dry-run, say what would be written and write nothing of the space, though hive may still fetch
                              and expand the factory in ~/.hive/sources and ~/.hive/expanded. With --json, for a program
  hive space factory <space> <factory> [--repo <name>] [--dry-run] [--json]
  hive space factory <space> --repo <name> --remove [--dry-run] [--json]
                              Set the factory that the space's hive.yaml names: space:<name>, or the bare name, for one of its own,
                              or repo:<name> for factories/<name> of the card's own repo, on origin's default branch.
                              With --repo, set it only for the space's repo with the link repos/<name>, under repo-factories,
                              or with --remove too, take it out, so that the repo's next cards go by the space's factory again.
                              The file's comments and other keys stay as they were, and cards under way keep their factory.
                              Each check is made first, and a refusal writes nothing. --dry-run and --json as above
  hive space factory <space> --extend <name> [--source <owner>/<repo>[@<sha>]] [--repo <name>] [--dry-run] [--json]
                              Give the space a factory <name> of its own, which extends the one in factories/<name> of a shared repo on
                              github.com, and set it as above, with --repo only for that repo. The repo is johngaynor/hive-factories, or the
                              one that --source names, at the commit given there, or else at the newest of its default branch.
                              The space's factory selects each automation and scorer that the shared one's own folder has at that commit.
                              It refuses a name that the space has a factory of already
  hive space update <space> [--dry-run] [--json]
                              Put the newest commit of each shared repo in the import files of the space's own factories that its hive.yaml
                              names, add the automations and scorers that are new there, and take out those that are gone.
                              Cards under way keep their factory. When a factory can't be used at the new commit, no file changes.
                              Say too whether anything in the folder that a file imports differs. --dry-run and --json as above
  hive space design <space> <system|prototypes> <link> [--dry-run] [--json]
  hive space design <space> <system|prototypes> --remove [--dry-run] [--json]
                              Set the link of that design under design in the space's hive.yaml, one https://claude.ai/ link with
                              artifact in its path, or with --remove take it out. The file's comments and other keys stay as they were,
                              and cards under way keep their copy. Each check is made first, and a refusal writes nothing. --dry-run and --json as above
  hive space repo <space> <main folder> [--dry-run] [--json]
  hive space repo <space> <main folder> --add [--dry-run] [--json]
  hive space repo <space> --remove [<name>] [--dry-run] [--json]
                              Make that repo the space's one repo, in place of the links in its repos, or with --remove take them out,
                              or with a name only the link repos/<name>, and keep the rest.
                              With --add, keep those links and add the repo to them, named after its folder. Once the space has several repos,
                              an issue needs the label of its repo, Repo/<name>, to start from Todo or by a merge, and hive prints each label.
                              Each check is made first, and a refusal changes nothing. A watch of any of these repos has to be started again
  hive space rename <space> <new name> [--label] [--dry-run] [--json]
                              Rename the space's folder, unless a card is under way through one of its own factories. Say how many
                              open issues still have the old label Space/<space>, and when a watch has to be started again.
                              With --label, rename that label to Space/<new name> first, in each Linear team that the space's repos name
                              in issues, and the folder only once that is done. Every team is asked before any label is renamed
  hive space remove <space> [--dry-run] [--json]
                              Delete the space's folder, the links in its repos and its own factories, and never a repo that a link leads to.
                              It refuses while anything in its repos is no link, or a card under way goes through one of its own factories.
                              With --dry-run, say what would be removed and remove nothing. With --json, for a program
  hive run <card>             Run a card of the repo you are in, in a new worktree, through the factory that the repo's space names.
                              The card is its text, or the issue that holds it: a link, LAB-123 or "#12".
                              From the folder of a space with several repos, a Linear issue runs in the repo that its label Repo/<name> names
  hive run --repo <name> <card>
                              The same in the repo of that name, from the folder of a space with several repos,
                              for a card with no such label. The name is that of the repo's link in the space's repos
  hive run <factory> <card>   The same through the factory in this folder, whatever the space names, such as to try one out
  hive run <factory> <card> --from <folder> [--imports "<name>=<sha>&..."]
                              The same, for a factory in ~/.hive/expanded, with the folder of the factory that it was expanded from,
                              which hive then names as the card's, and the SHA that each of its import files named, which the log
                              then has beside the card's scores. hive prints this for the sub-issues of a card
  hive answer <text>          In a card's worktree, answer what its run asks you,
                              or tell a step that failed or stopped what to do differently
  hive resume                 In a card's worktree, pick up its run, such as at a step that failed
  hive take                   In a card's worktree, open the session of the step that it is stuck at in this terminal, with the step's limits,
                              to go on with it yourself. The card is held until resume or answer hands it back.
                              It refuses at a step with no session to open, such as a review that hasn't run yet
  hive stop                   In a card's worktree, stop its run, whichever terminal it is in, or only this card when hive watch runs it.
                              No watch runs it again until resume or answer goes on with it.
                              It refuses while you have a step of the card with hive take, unless something else has changed its run.
                              One that waits on its pull request is held too: no watch sends it back, and GitHub doesn't merge it by itself
  hive follow                 In a card's worktree, print what the hive that runs its card has printed, and what it goes on to print,
                              until none runs it, and then how the card stands. Ctrl-C ends only this, and the card goes on
  hive test [<area>...]       Run all the tests of the checkout you are in with just test, as a card's agents do.
                              They run through hive dispatcher while that runs, also on each machine with a hive worker.
                              Otherwise they run here, one run of all the tests at a time, but on a computer with no sandbox for them only once you let them.
                              With areas, run only those, wherever that is, when just test takes them
  hive test --changed         Run only the areas of what changed against origin's default branch, committed or not, after saying which and why.
                              A file that it can't place by its path runs all the tests
  hive dispatcher             Take every hive test on this computer and run one at a time, until you stop it.
                              Each card has a queue, and each routine, and each checkout where you run hive test, and the queues take turns
  hive dispatcher purge [--waiting]
                              Cancel every run that the dispatcher has, waiting or running.
                              With --waiting, cancel only the runs that wait, and each running run goes on to its end.
                              Each hive test that it cancels ends as failed, and says to run the tests again
  hive dispatcher cancel <number>
                              Cancel the run with that number, waiting or running, and leave the runs of every other hive test as they are.
                              The number is the run's id in ~/.hive/dispatcher/runs.db.
                              Its hive test ends as failed, and says not to run the tests again.
                              When the run is a shard or a pinned area, that hive test cancels its other runs too
  hive worker <address> [<name>]
                              On another computer, run what the dispatcher at that address has waiting too, one at a time, until you stop it.
                              The name is what ssh knows this computer by, when that isn't its hostname
  hive install worker <address> [<name>]
                              On a Mac or on Linux, have that worker start now, at each login and again each time that it ends,
                              in place of the one that was installed before. On Linux it needs systemd, and has the worker start at boot too,
                              or says how to when it can't
  hive uninstall worker       Stop the worker that was installed, and have it start no more
  hive install dispatcher     On a Mac, have the dispatcher start now, at each login and again when it crashes or ends with an error.
                              One that runs already goes on, and once you stop it, it stays off until the next login
  hive uninstall dispatcher   Stop the dispatcher that was installed, and have it start no more
  hive machine off <name>     Have the dispatcher give that machine no new runs, by the name that Tests in Herdr shows, such as "this Mac".
                              Its worker stays up, and a run that it has goes on to its end. It stays so until hive machine on
  hive machine on <name>      Have the dispatcher give that machine runs again, also when it holds the machine
                              since 2 runs failed on it before any test started
  hive machine tier <name> <n>
                              Have the dispatcher give that machine a run only when no machine of a lower tier is free for it.
                              Every machine is in tier 1 until it is set, also one that isn't connected yet
  hive machine price <name> <dollars>
                              Mark that machine as rented, at that price for each hour that it is connected, such as 0.357.
                              It can be one that isn't connected yet. With 0, it has no price any more and doesn't count as rented
  hive machine price          List the rented machines, each with its price, since when it is up or that it isn't connected, and its cost so far.
                              Then say what all rented machines cost today and in the last 7 days, also those that have left
  hive rent                   List the machines that are rented at AWS now, each with its kind, spot or on demand, since when it is up
                              and whether its worker is connected. It asks the aws command, with this computer's own sign-in
                              or the profile that hive rent profile set
  hive rent up [<n>]          Rent 1 machine at AWS, or <n>, from the launch templates that docs/rented-machines.md names.
                              It gives each its name, tier 4 and its price, and each takes runs a minute or two later.
                              At the level off, the dispatcher gives each back once it has no run and no run waits for it
  hive rent down <name>       Give that rented machine back: it gets no new runs, and its instance at AWS is terminated once it has no run.
                              The name is the one that hive rent lists. With Ctrl-C before that, the machine is kept
  hive rent down --all        The same for every rented machine
  hive rent level <level>     Have the dispatcher rent a machine at AWS for each run or shard that waits, and give each back once it is idle.
                              By default, until hive rent set and hive rent idle set other figures:
                              low rents for a run or shard that has waited 10 minutes, 5 at most,
                              moderate rents for a run or shard that has waited 5 minutes, or at once when 5 or more runs wait, 8 at most,
                              both rent at once for a run or shard that no busy machine could take,
                              aggressive rents 32, with 1 spare among them while a run waits or a rented machine has one,
                              and off, as it is until you set another, rents none and gives each back once it has no run and no run waits for it.
                              The first three give each back after 1 minute with no run, which is the idle time
  hive rent level <level> --for <time>
                              The same for a while, such as 30m or 2h, after which the level before holds again.
                              max is only ever set so: it rents 32 at once by default, on spot only, whether runs wait or not,
                              and holds them until then
  hive rent level             Say the level, until when it holds if it was set for a while, how many machines are rented,
                              and why when AWS can't be reached
  hive rent set <level> wait <time>
                              Set how long a run waits at low, moderate or aggressive before a machine is rented for it, from 0m to 60m,
                              such as 3m, and say what the level does then. The dispatcher goes by it from its next look.
                              By default, it is 10m at low, 5m at moderate and 0m at aggressive. A spare is rented at once whatever the time,
                              and so is a machine for a run or shard that no busy machine could take
  hive rent set <level> idle <time>
                              Set how long a rented machine has no run at low, moderate or aggressive before it is given back,
                              from 1m to 60m, such as 5m, and say what the level does then. The dispatcher goes by it from its next look.
                              By default, it is 1m at each. hive rent idle <time> sets all three at once
  hive rent set <level> burst <n>
                              Set from how many runs that wait at once none of them has to wait at low, moderate or aggressive,
                              from 2 to 32, or never, and say what the level does then. The dispatcher goes by it from its next look.
                              By default, it is 5 at moderate and never at low and aggressive. Where wait is 0m, no run has to wait anyway
  hive rent set <level> most <n>
                              Set how many machines are rented at most at low, moderate, aggressive or max, from 1 to 32 and more than the
                              level's spares, such as 10, and say what the level does then. The dispatcher goes by it from its next look.
                              By default, it is 5 at low, 8 at moderate, and 32 at aggressive and at max
  hive rent set <level> spares <n>
                              Set how many spare machines low, moderate or aggressive has while a run waits or a rented machine has one,
                              from 0 to 8 and below the most that the level rents, such as 2, and say what the level does then.
                              The dispatcher goes by it from its next look. By default, it is 1 at aggressive and 0 at low and moderate
  hive rent set <level> shards <n>
                              Set as how many shards a run goes at most while that level holds, at any of the five, off included,
                              from 2 to 32, such as 8, or auto, by how long its tests took and how many machines could take it,
                              or off, to split no run, and say what the level does then. It counts from the next hive test.
                              By default, it is auto at each
  hive rent set               List every figure that hive rent set takes, level by level, with hive's default beside each one that you set
  hive rent reset <level> [<figure>]
                              Put that figure of the level, such as wait, back to hive's default, or with none given, all that you set there,
                              and say what the level does then. The dispatcher goes by it from its next look, and the shards count from
                              the next hive test
  hive rent idle <time>       Set how long a rented machine has no run before it is given back at low, moderate and aggressive,
                              all three at once, from 1m to 60m, such as 5m. A spare stays while a run waits or a rented
                              machine has one, and for that long after. The dispatcher goes by it from its next look
  hive rent idle              Say how long that is, at each of the three when it isn't the same at all of them
  hive rent profile <name>    Have hive ask AWS with that profile of the aws command from now on, also the dispatcher that runs,
                              once AWS has answered with it. With one whose key doesn't expire, hive still rents when your sign-in ends
  hive rent profile --make    Say what the next command would make at AWS, with which sign-in and in which region, and make nothing.
                              When the profile hive-rent works already, say only that the next command would give its user the policy again
  hive rent profile --make --yes
                              Make the IAM user hive-rent at AWS, with the policy that hive needs to rent and to read the bill,
                              and an access key that doesn't expire, save the key in the profile hive-rent of the aws command,
                              over one that doesn't work, and have hive ask AWS with it.
                              When that profile works already, only give the user hive-rent the policy again, and have hive ask AWS with the profile
  hive rent profile           Say with what hive asks AWS: the profile that you set, or this computer's own sign-in
  hive rent profile --none    Have hive ask AWS with this computer's own sign-in again
  hive rent usage             Say for how many hours the rented machines were up and had a run, what they cost, and how much of that
                              was for the time with no run, today and in the last 7 and 30 days. Then say the same for each rent level,
                              in the last 30 days. A machine counts once it has left
  hive notifier               Read what is sent to hive's Telegram bot, until you stop it. One runs on a computer at most.
                              The bot's token is in HIVE_TELEGRAM_TOKEN, or else in the keychain item hive-telegram
  hive notifier pair          Print a code that pairs the chat that sends it to the bot first. Only one chat is paired
  hive notifier unpair        Forget the chat that is paired, and take the bot's menu of commands away there
  hive notifier test          Send the chat that is paired a test message, whether or not the notifier runs
  hive notifier threads on    Switch threads on for the bot, which /new needs, and keep its users from opening any themselves,
                              whether or not the notifier runs or a chat is paired
  hive install notifier       On a Mac, have the notifier start now, at each login and again when it crashes or ends with an error.
                              One that runs already goes on, and once you stop it, it stays off until the next login
  hive uninstall notifier     Stop the notifier that was installed, and have it start no more
  hive remote                 Answer AI apps over MCP how the cards of every space and the machines that run the tests stand,
                              what the rented machines cost and what AWS billed, and for one that has the act token stop, answer
                              or resume a card, or ask you in Telegram to approve or start one, until you stop it. It prints where,
                              and which files have the two tokens, of which each request needs one. It listens on port 4484, or on
                              HIVE_REMOTE_PORT, for this computer alone, and for others too on the IP address of this one in
                              ~/.hive/address. One runs on a computer at most
  hive install remote         On a Mac, have hive remote start now, at each login and again when it crashes or ends with an error.
                              One that runs already goes on, and once you stop it, it stays off until the next login
  hive uninstall remote       Stop the hive remote that was installed, and have it start no more
  hive do <routine>           Do a routine of the factory that the repo's space names, on the repo you are in. It ends in a report
                              and changes nothing there.
                              It can make an issue too, in the team that the repo's hive.yaml names, and start its card,
                              or add to the open one it made before.
                              With no name, list the routines there are, and the automations that the next form starts
  hive do <automation>        Start a card from an automation of the factory that the repo's space names. The automation's text
                              is the card, which starts at the step that the automation names, in a new worktree
  hive do --repo <name> <routine>
                              The same on the repo of that name, from the folder of a space with several repos.
                              The name is that of the repo's link in the space's repos. An automation can be given here too
  hive compute                Show the vCPU-hours that the tests used, by machine and by repo, and what they would cost to rent
  hive log                    Sum up the log of the repo you are in: for each step its runs, minutes and dollars, then how often
                              a card was sent back from each step to an earlier one, a step asked you and a run of the tests failed,
                              each with on how many cards.
                              In the folder of a space with several repos, do so for each of them
  hive log --repo <name>      The same for the repo of that name, from the folder of a space with several repos.
                              The name is that of the repo's link in the space's repos
  hive log --missed [<first day> [<last day>]]
                              Count the runs of some areas of the tests that cards of the repo you are in made, how many failed,
                              and how many of those failed only outside the own tests of the files that the run had changed.
                              List each of these last, and each that can't be judged, with why.
                              With a first day, such as 2026-12-21, count only the runs that ended on that day or later,
                              and with a last day too, only those up to that day, both included. The days are in UTC
  hive watch                  Watch every card of the repo you are in, and its pull request, until you stop it.
                              In the folder of a space with several repos, watch each of them, with its name before each line
  hive watching               Say whether a watch runs for the repo you are in, and whether it starts the issues in Todo
                              of the Linear team that the repo's hive.yaml names.
                              In the folder of a space with several repos, say so for each of them
  hive design                 List the designs on claude.ai that the hive.yaml of the repo's space or the repo's own names, each with
                              the folder that a chat saves its files into, and when they were saved there. Where both name one,
                              the space's wins in a space with one repo, and the repo's in a space with several.
                              In the folder of a space with several repos, list only those that the space's hive.yaml names
  hive design saved <system|prototypes>
                              Record that a chat has just saved that design's files, from the link that hive design lists.
                              Each card's worktree made from then on gets a copy of them
  hive design card <issue>    Make and print the folder that a chat saves the files of the design that the issue links itself into,
                              before its card starts, and list those saved there. Each step of the card gets a copy of them
  hive design card --repo <name> <issue>
                              The same in the repo of that name, from the folder of a space with several repos.
                              The name is that of the repo's link in the space's repos
  hive bench add <suite folder> <issue>
                              Make a task of the benchmark suite in that folder from a merged card of the repo you are in: the text of its
                              Linear issue, LAB-123 or a link, the commit that its newest run started from and the one that it was merged as.
                              It adds the task to the suite's suite.yaml, whose comments and other keys stay as they were, and says what
                              to check by hand. Each check is made first, and a refusal changes no file
  hive bench <suite folder> [--candidate <factory>] [--runs <n>] [--task <slug>]... [--at-once <n>]
                              Run each task of the benchmark suite in that folder as a trial, a past card of the repo you are in that goes
                              through the factory again that the repo's space names, and with --candidate through the one in that folder too.
                              Each trial is in a repo of its own, runs all the tests at its end, and opens no pull request.
                              Beside the trials, all the tests also run once at the commit that each task starts from, and it says
                              whether they pass there, before a trial changes anything.
                              --runs is how often each task runs through each factory, and --at-once how many trials run at the same time,
                              each 1 by itself. --task runs only that task, and can be given several times. It first says how many trials
                              there are and about what they cost. What each did is kept in hive-bench/ in git's folder of the repo
  hive bench show [<id>] [--json]
                              Show how the candidate did against the factory as it is, in the benchmark of the repo you are in with that id,
                              or the newest: dollars, minutes, how often review sent a trial back, how many asked you, how many passed
                              the tests and, where a judge said so, how far they were judged right, each with the difference by task and
                              whether that is more than chance. With --json, for a program
  hive install watch <repo or space folder>...
                              On a Mac, have a watch of each of these repos start at each login, and only then.
                              The folder of a space stands for each repo that the space has now
  hive uninstall watch [<repo or space folder>...]
                              Have the watches of these repos start at login no more, or with none named, all of them.
                              The folder of a space stands for each repo that the space has now. A watch that runs goes on`;
