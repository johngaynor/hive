# Find the security vulnerabilities

Look through this repo for security vulnerabilities, and say of each where it is, how it could be used and by whom, and how bad it is.

Run no tests. All that you need is in the files and in git's history.

## 1. Learn what the repo is

Read its docs, its settings and where its code starts, until you can say:

- **What it runs, and where:** such as a server, a tool on someone's own computer, a library that others build on, or workflows on a build service.
- **What is worth protecting:** such as data, keys, money, the machine it runs on, or what gets released.
- **Who can reach it, and whom it trusts:** each way in for text, files and connections from outside, and who is at the other end of each.

This decides what is a vulnerability here. The same line can be harmless in a tool that only its owner runs, and critical in a server that anyone can reach.

## 2. Look at each of these

Go through all of them. When the repo has nothing of a kind, note that and go on.

- **Text from outside that is taken as more than text.** It can come from a request, a file, a name, a message, an issue, a pull request, another service or the output of a program. Look for where it reaches:
  - a shell or the arguments of a program, also as an argument that starts with a dash
  - a path, such as one with `..` in it, an absolute one or a link to somewhere else
  - a query, such as SQL or a search filter
  - a prompt of a language model, and what that model may then do with no one asked
  - code that is evaluated or data that is unpacked into objects, a page or template, a terminal, a header, or an address that the code then fetches
- **What listens on the network, and who may connect.** Which address and port it listens on, whether that is this machine only or more, how it knows who is asking, what each may do, and whether a web page that someone has open can send it requests. Look also at whether what it sends and fetches is encrypted, and whether the other end is checked.
- **Secrets.** How they are read, where they are kept, and where they go from there: the arguments of a program, which others on the machine can see, the environment of a program that doesn't need them, a log, an error message, an address, a page, or a file that git tracks. Look also at how random values, such as tokens, are made, and how secrets are compared.
- **The permissions of the files that the code keeps.** Who else on the machine can read or write its data, logs, sockets and temporary files, whether the name of a temporary file can be guessed, and whether the code runs something from a place that others can write to.
- **What runs with no human asked.** Such as workflows, merges, releases, updates, hooks and scheduled tasks. Look at who can set each off, whose code or text it then uses, such as that of a pull request from a stranger, and which keys and rights it has.
- **The dependencies and their lock file.** Judge only by what the repo shows: whether there is a lock file and installs go by it, versions that are left loose, sources other than the usual registry, scripts that run on install, and workflow actions or images that aren't pinned to exactly one version, such as a commit. Run no audit command. You can't check the dependencies against published advisories, since you have no web. When you remember one, don't give it as checked.

**Never open a file that is there to hold secrets,** such as `.env` or a private key. Git can say by its name whether it is tracked, as `git ls-files` does, and one that is tracked is a finding by that alone. When you search for keys written in the code, have the search give only the names of files and the numbers of lines, not the lines.

## 3. Check each finding

Follow each thing that you suspect all the way, from where it comes in to where it does harm, and read the code in between. Look for what already stops it, such as a check further up, a fixed list of what is allowed, or a way in that only the owner has. Leave it out when something does stop it, and count it among what is sound.

**A finding is something that someone could use.** So you can say who that is, what they need to have or do first, what they do then, and what they get. Something that only goes against good practice, with no one who could use it, isn't one. When you can't tell whether it can be used, keep it, say that you aren't sure, and say what would settle it.

Give each a level, by what it does in this repo as it is used:

- **Critical:** anyone who can reach it can run their own code, or take secrets or all the data, with nothing else needed.
- **High:** it does as much harm but needs something first, such as an account or a likely act of someone else's, or it does serious harm to part of the data or the rights.
- **Medium:** it does limited harm, or needs something that is unlikely or hard to get.
- **Low:** it does little by itself, but helps with another attack, or takes away a second line of defence.

Look at the file and the line of each finding once more before you give them. When the same mistake is in several places, it is one finding with all of the places.

## 4. Report

The first line says how many findings there are of each level, or that you found none. Then come the findings, the worst first. Each has:

1. A heading with its level and what is wrong, in a few words.
2. Its file and line, as `path/to/file:12`, with the path from the repo's root. For several places, give each.
3. How it could be used: by whom, what they need first, what they do, and what they get.
4. What you aren't sure of, if anything, and what would settle it.

After the findings, also when there are none:

- **Looked at and found sound:** a line for each thing that you looked at and found nothing wrong with, with what makes it sound. Name also what the repo has nothing of, and what you didn't get to, as just that and not as sound.
- **Not checked:** a line that says that the dependencies weren't checked against published advisories, since you can't use the web.

## 5. The card

When there is at least one finding, make one card for all of them. When there is none, there is no card.

Its title says that there are security vulnerabilities to look into, and names the vulnerability when there is only one. Its text has, in this order:

1. Which commit you looked at, and that the findings come from reading the code and weren't tried out.
2. Each finding in full, the worst first, with all that the report has of it, so that someone can check it with nothing else to go by.
3. The line that says that the dependencies weren't checked against published advisories.

Don't say which of them to fix. Whoever works on the card checks them first, and asks.

## What to leave out

The card's issue can be public, and the report can be passed on. So leave these out of both, also where you quote a line that has them:

- **The value of a key, a token or a password,** also in part. Give its file, its line and what kind it is.
- **A home folder, a user name and the name of a machine.** Write each path from the repo's root.
