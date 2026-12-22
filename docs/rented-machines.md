# Rented machines

A Linux machine that you rent can take test runs from [the dispatcher](tests.md#taking-turns-with-the-tests), as [any other machine](tests.md#running-the-tests-on-other-machines) can. In a higher tier than your own machines, it gets only the runs that they have no room for.

**It costs money for as long as it runs, and nothing stops it by itself,** also when no tests run. So [give it back](#give-it-back) when you are done. [What rented machines cost](tests.md#what-rented-machines-cost) says how to give it its price in hive.

In the commands below, `<name>` is the name that you choose for the machine, such as `rent-1`, and `<user>` is your user there, which is `ubuntu` on AWS.

## What to rent

Rent Ubuntu 24.04 with 8 vCPUs, 16 GB of memory and a 30 GB disk, as a spot instance. Allow SSH from your own address alone.

**A spot instance is the same machine for about half the price,** and AWS can take it back with 2 minutes' warning. The run that it had then goes back in its queue, as with [any machine that is lost](tests.md#running-the-tests-on-other-machines).

On AWS, either of these does. The times are for a run of all of hive's tests, and the prices are for an hour, both on 21 December 2026:

| Machine | Processor | All of hive's tests | As a spot instance | On demand |
|---|---|---|---|---|
| `c8g.2xlarge` | arm64 | 6 min 11 s | $0.13 to $0.16 | |
| `c7i.2xlarge` | x86_64 | 6 min 41 s | $0.16 to $0.19 | $0.357 |

A Mac mini with an M6 took about 5 min 40 s.

## Set it up

Sign in to the machine over SSH, by its public address. Install `git`, clone hive and run its setup script:

```sh
sudo apt-get update && sudo apt-get install --yes git
git clone https://github.com/johngaynor/hive.git ~/projects/hive
~/projects/hive/rent/setup.sh
```

**When the first command says `Could not get lock`,** the new machine is still updating itself. Wait a minute and run it again. The same goes for the install of Tailscale below. The script tries again by itself, for about 5 minutes. When it still stops, run it again later.

The script installs Node 26 and `just` 1.60.0, since Ubuntu's own `just` is too old to read hive's `justfile`. It also installs hive's packages, and makes `~/.hive/dispatcher`, where the workers' token goes. Last, it runs a few of hive's tests. Go on only when it says `This machine can run hive's tests.` You can run it again at any time.

## Join it to Tailscale

Make an auth key in Tailscale's admin console that is both reusable and ephemeral. A key that isn't reusable works for one machine only. Then, on the machine:

```sh
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up --auth-key=<key> --hostname=<name>
```

## Give it the workers' token

On the dispatcher's computer:

```sh
scp -p ~/.hive/dispatcher/token <user>@<name>:.hive/dispatcher/token
```

Never copy `own-token`, which is beside it: [whoever has that can run any command as you](tests.md#taking-turns-with-the-tests) on each machine that takes runs. [Each machine needs](tests.md#running-the-tests-on-other-machines) the workers' token alone.

## Put it in a higher tier

Do this before the worker starts, also on the dispatcher's computer:

```sh
hive machine tier <user>@<name> 4
```

Any [tier](tests.md#running-the-tests-on-other-machines) above those of your own machines does. The machine then takes only the runs that are left over.

## Start the worker

On the machine, with the Tailscale address of the dispatcher's computer:

```sh
~/projects/hive/bin/hive install worker <the dispatcher's Tailscale address> <user>@<name>
```

The command has its whole path here, since the setup script doesn't put `hive` on the machine's `PATH`.

The worker is then [one that starts by itself](tests.md#a-worker-that-starts-by-itself). As a service, it stops as Ctrl-C does when AWS takes the machine back, so its run goes back in its queue at once.

## Give it back

Sign in by the machine's public address, since an SSH session over Tailscale breaks off when the machine logs out of it. Then stop the worker, and log out so that the next machine can have the name:

```sh
~/projects/hive/bin/hive uninstall worker
sudo tailscale logout
```

Then terminate the machine at AWS, or wherever you rent it. One that is only stopped still costs for its disk.
