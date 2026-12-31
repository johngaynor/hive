# Rented machines

A Linux machine that you rent can take test runs from [the dispatcher](tests.md#taking-turns-with-the-tests), as [any other machine](tests.md#running-the-tests-on-other-machines) can. In a higher tier than your own machines, it gets only the runs that they have no room for, and those that would otherwise go to one that is [kept for pinned runs](tests.md#a-test-area-that-runs-on-one-machine).

**It costs money for as long as it runs,** also when no tests run. So [give it back](#give-it-back) when you are done. A machine [from an image](#make-an-image) that you forget [ends itself](#when-a-machine-ends-itself) after 12 hours, or after 30 minutes without the dispatcher. One that you set up by hand runs until you give it back, unless you [ran `rent/image.sh` on it](#start-the-worker). [What rented machines cost](tests.md#what-rented-machines-cost) says how to give it its price in hive.

In the commands below, `<name>` is the name that you choose for the machine, such as `rent-48213`, and `<user>` is your user there, which is `ubuntu` on AWS.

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

**When it says `Node isn't installed: the SHA-256 sum of NodeSource's script is …`,** the script that it downloaded from NodeSource, which it would run as root, isn't the one whose sum `rent/setup.sh` holds. It has run nothing of it. NodeSource changes its script now and then, and the setup then stops here each time, until `node_sum` in `rent/setup.sh` is updated. Read what changed in the script before you take the new sum, since someone else may have changed it. This prints the new sum:

```sh
curl --fail --silent --show-error --location https://deb.nodesource.com/setup_26.x | sha256sum
```

To launch machines that do all the rest by themselves, make an image of this one, as the next section says. To go on by hand, for this one machine, go to [Join it to Tailscale](#join-it-to-tailscale). Before you do, choose how its tests are to run, since it takes no runs otherwise: [Start the worker](#start-the-worker) has the two ways, and one of them has to come before you join it.

## Make an image

A machine that is launched from an image at AWS joins Tailscale and starts its worker by itself at each boot, with nobody signing in to it. This is what you make once for that, with the `aws` CLI on the dispatcher's computer. All of it but the role is in one AWS region, so do it again in each region that you rent in.

**Put what the machines need in Parameter Store.** That is what they join Tailscale with, the workers' token, and the Tailscale address of the dispatcher's computer.

The parameter `/hive/rent/tailscale-key` takes either the secret of a Tailscale OAuth client or a Tailscale auth key that is [reusable and ephemeral](#join-it-to-tailscale). `rent/boot.sh` tells them apart by `tskey-client-` at the start, which only a secret has. Put in the secret as Tailscale shows it, with nothing after it.

**The secret doesn't end, and an auth key ends after 90 days at most.** Machines that are launched after that can't join, until a new key is in the parameter. So use an OAuth client for machines that are to go on without you. Make it once, in Tailscale's admin console:

1. In the access rules, make the tag `tag:rent`, with `autogroup:admin` as its owner.
2. Make an OAuth client with only the scope Auth Keys, with write access, and the tag `tag:rent`. Its secret is shown once, so copy it then.
3. Let the access rules have `tag:rent` reach only the dispatcher's port on the dispatcher's computer, which is 4483 unless `HIVE_DISPATCHER_PORT` says another, and your own machines reach `tag:rent`, as for `ssh`. A rule that allows everything has to go for that. The rules to copy are further down, after what the tests on such a machine can do. A machine with a tag is no longer one of your own there, so a rule for your own machines doesn't cover it.

`rent/boot.sh` joins a machine with the secret as `tag:rent`, and as ephemeral, so Tailscale removes it by itself some time after it goes offline.

The first command below takes the secret or the key: paste it, then press Enter and Ctrl-D. It and the token are read from files, so that neither is typed on a command line. `file://` needs a whole path, so write `$HOME` there and not `~`.

```sh
(umask 077 && cat > ~/.hive/tailscale-key)
aws ssm put-parameter --name /hive/rent/tailscale-key --type SecureString --value "file://$HOME/.hive/tailscale-key"
rm ~/.hive/tailscale-key
aws ssm put-parameter --name /hive/rent/token --type SecureString --value "file://$HOME/.hive/dispatcher/token"
aws ssm put-parameter --name /hive/rent/dispatcher --type String --value <the dispatcher's Tailscale address>
```

Give no `--key-id`: with a key of your own, the role below couldn't read them.

**To replace an auth key before it ends,** or to put an OAuth client's secret in its place, use the same first three commands, with `--overwrite` added to the second. An image that was made before `rent/boot.sh` could take a secret can't join with one, so make a new image, as below, before you put the secret in.

**Make a role for the machines,** and an instance profile that gives it to them. It may read these parameters and do nothing else:

```sh
aws iam create-role --role-name hive-rent --assume-role-policy-document '{
  "Version": "2012-10-17",
  "Statement": [{"Effect": "Allow", "Principal": {"Service": "ec2.amazonaws.com"}, "Action": "sts:AssumeRole"}]
}'
aws iam put-role-policy --role-name hive-rent --policy-name hive-rent --policy-document '{
  "Version": "2012-10-17",
  "Statement": [{"Effect": "Allow", "Action": "ssm:GetParameter", "Resource": "arn:aws:ssm:*:*:parameter/hive/rent/*"}]
}'
aws iam create-instance-profile --instance-profile-name hive-rent
aws iam add-role-to-instance-profile --instance-profile-name hive-rent --role-name hive-rent
```

**The tests run as a user of their own there,** `hive-tests`, which [`rent/image.sh`](#the-user-that-the-tests-run-as) makes. That user can't use `sudo`, and can't read the workers' token in `~/.hive/dispatcher/token` or anything else in the home folder of the machine's own user. A firewall rule also keeps every user but the machine's own from the address that hands out the machine's role, root too. So while the rule is there, the tests can't read these parameters, also not through a process of another user, such as Tailscale's, which runs as root. What else runs as root there, such as AWS's own agents, can't get the role's credentials once the rule is set either.

- **On a machine from an image whose `rent/boot.sh` sets no such rule, or the older one that refuses only `hive-tests`, the worker of an updated hive sets it,** where the image made that user. The older one stays beside it, which does no harm. Where the worker can't set it, such as with no `iptables`, the machine takes no runs. Without the rule, tests can read these parameters, the OAuth client's secret or the auth key among them. Whoever has it can join machines of their own to your Tailscale. So still make a new image, as below.
- **A machine from an image that was made before `rent/image.sh` made that user** takes no runs once its hive is updated, which `rent/boot.sh` does at its first boot. It says `can't run the tests: this computer has no sandbox for them, so they would run with all your rights.` and how to let them.
  - Before you update hive on the dispatcher's computer, make a new image, as below, and [a launch template](#make-an-image) that uses it. Or have the new image let the tests run without that user: once `rent/image.sh` has run, and before you stop the machine, run `sudo rm /etc/hive-tests-user` and `touch ~/.hive/unsandboxed-tests` there. The file alone changes nothing, since the script leaves [the mark](#the-user-that-the-tests-run-as), which counts before it. With the file and no mark, the tests run as the machine's own user, who can use `sudo` with no password, so they can do anything on that machine, and read these parameters.
  - With the old image, [hive rents others](#let-hive-rent-by-itself) in the place of such a machine while a run waits, up to the level's most, and these take no runs either. It gives each back as any machine that can't run tests: by the level's time, with a minute at least while a run waits, and never at `max`.
- **A machine that you set up by hand,** without `rent/image.sh`, takes no runs either, until you make that file, as [below](#start-the-worker).

**So have your access rules in Tailscale let `tag:rent` reach only the dispatcher's port on the dispatcher's computer,** and give an auth key that tag too when you make it. The port is 4483, unless `HIVE_DISPATCHER_PORT` says another. The second of these rules does that, and the first has your own machines reach everything, `tag:rent` among it, as for `ssh`:

```json
"grants": [
  {"src": ["autogroup:member"], "dst": ["*"], "ip": ["*"]},
  {"src": ["tag:rent"], "dst": ["<the dispatcher's Tailscale address>"], "ip": ["tcp:4483"]}
]
```

- **Put them in place of a rule that lets everything reach everything,** which a new Tailscale network has. What any rule allows is allowed, so with that one still there, `tag:rent` reaches everything too. The same goes for any other rule that `tag:rent` comes under.
- **Other machines with a tag need rules of their own then,** since the first rule covers only machines with no tag.
- **With an AI hub that asks `hive remote` from another machine,** put [the rules for that](remote.md#who-reaches-the-port) in place of both.
- **When your rules are narrower already,** add only the second, and one that has your own machines reach `tag:rent` if none does.

**Set up the machine that becomes the image.** Rent it on demand, since AWS can't stop a one-time spot instance, with no role, and with a name such as `hive-image`, not `rent-48213`. [Set it up](#set-it-up) as above. Then run this there, and go on only when it says `This machine is ready to become an image.`

```sh
~/projects/hive/rent/image.sh
```

The script installs Tailscale, the AWS CLI and, where it is missing, `iptables`, makes [the user that the tests run as](#the-user-that-the-tests-run-as), and has `rent/boot.sh` run at each boot from then on. It refuses a machine that has the workers' token, is joined to Tailscale or has a worker, since an image would hold that too. It also removes the key by which Tailscale knows this machine, so that each machine from the image gets one of its own.

**When it says `Tailscale isn't installed:` and two SHA-256 sums,** the install script that it downloaded from Tailscale isn't the one whose sum `rent/image.sh` holds, and it ran nothing of it. That is so whenever Tailscale has changed its script, and `rent/image.sh` then stops there until `tailscale_sum` in it is updated. `rent/image.sh` runs it as root, so read what changed in it before you take the new sum. Save it on the machine, and read that file:

```sh
curl --fail --silent --show-error --location --output ~/tailscale.sh https://tailscale.com/install.sh
```

Then the first of these prints the new sum, and the second the sum of what you read. Take it only when both are the same, since Tailscale may have changed its script again in between:

```sh
curl --fail --silent --show-error --location https://tailscale.com/install.sh | sha256sum
sha256sum < ~/tailscale.sh
```

Update `tailscale_sum` in hive's repo, not in the checkout on the machine: a change there that isn't committed goes into the image, and can keep `rent/boot.sh` from updating hive. Once the new sum is on the default branch, run `git -C ~/projects/hive pull` on the machine, and then `rent/image.sh` again.

**Stop it, and make the image.** `create-image` prints the image's ID, which the commands after it need. The machine has done its work then, so terminate it:

```sh
aws ec2 stop-instances --instance-ids <instance>
aws ec2 wait instance-stopped --instance-ids <instance>
aws ec2 create-image --instance-id <instance> --name hive-rent-arm64
aws ec2 wait image-available --image-ids <image>
aws ec2 terminate-instances --instance-ids <instance>
```

**Each kind of processor needs an image of its own:** one made on an arm64 machine, such as a `c8g.2xlarge`, and one made on an x86_64 machine, such as a `c7i.2xlarge`. Each needs a launch template too. An image costs a little for its storage for as long as you keep it. Make a new one when a file in `rent/` has changed: at its first boot, a machine runs the `rent/boot.sh` that the image has, and one that is out of date may fail before it updates hive. The image stays good when anything else in hive changes, since that script updates it before the worker starts. A machine [ends itself](#when-a-machine-ends-itself) also when its image was made before there was a `rent/end.sh`, since the install of the worker sets it up at the first boot. If that boot fails before the install, nothing ends such a machine. Only a new image gives the tests [a user of their own](#the-user-that-the-tests-run-as) when the one that you have was made without it. Without that user, the machine takes no runs, unless it has the file `~/.hive/unsandboxed-tests`, and then nothing keeps the tests from the machine's role.

**Make a launch template,** with a security group that lets nothing in but SSH from your own address:

```sh
aws ec2 create-launch-template --launch-template-name hive-rent-arm64 --launch-template-data '{
  "ImageId": "<image>",
  "InstanceType": "c8g.2xlarge",
  "InstanceInitiatedShutdownBehavior": "terminate",
  "IamInstanceProfile": {"Name": "hive-rent"},
  "SecurityGroupIds": ["<security group>"],
  "InstanceMarketOptions": {
    "MarketType": "spot",
    "SpotOptions": {"SpotInstanceType": "one-time", "InstanceInterruptionBehavior": "terminate"}
  },
  "MetadataOptions": {"HttpEndpoint": "enabled", "HttpTokens": "required", "InstanceMetadataTags": "enabled"}
}'
```

It asks for a spot instance that ends when AWS takes it back. `InstanceInitiatedShutdownBehavior` has a shutdown from inside the machine terminate it, which is how [it ends itself](#when-a-machine-ends-itself). The last line requires IMDSv2, and lets the machine read its own tags, which is how it finds its name. `hive rent up` uses [three templates](#rent-and-give-back-with-hive), and this is the first. The other two have the x86_64 image and `c7i.2xlarge`, and the one on demand has no `InstanceMarketOptions`.

**A template that you made without `InstanceInitiatedShutdownBehavior`** needs a new version that has it. The first command makes one from the version that you use now, such as `1`, and prints its number as `VersionNumber`. The second has each launch use that one from then on:

```sh
aws ec2 create-launch-template-version --launch-template-name hive-rent-arm64 --source-version <version> --launch-template-data '{"InstanceInitiatedShutdownBehavior": "terminate"}'
aws ec2 modify-launch-template --launch-template-name hive-rent-arm64 --default-version <new version>
```

**Launch a machine.** `hive rent up` does [all of this](#rent-and-give-back-with-hive) with one command. By hand, name it as hive does, `rent-` and a random number of 5 digits, such as `rent-48213`, so that no other machine has had the name. A machine takes any name that is `rent-` and a number from 1, but no other one that is up may have it. Take one that has no price yet in `hive machine price` and that Herdr doesn't show as unreachable. First give it [its tier](#put-it-in-a-higher-tier) and [its price](tests.md#what-rented-machines-cost), since it takes runs as soon as it is up, and launch the machine within 10 minutes of setting its price. Otherwise the dispatcher may [take its tier and its price away again](#what-hive-keeps-for-a-name) before it is up. The `Name` tag has to be in the launch itself: a machine that boots without one starts no worker. The tag `hive-rent=yes` is what [`hive rent`](#rent-and-give-back-with-hive) finds the machine by.

```sh
hive machine tier ubuntu@rent-48213 4
hive machine price ubuntu@rent-48213 0.16
aws ec2 run-instances --launch-template LaunchTemplateName=hive-rent-arm64 --tag-specifications 'ResourceType=instance,Tags=[{Key=Name,Value=rent-48213},{Key=hive-rent,Value=yes}]'
```

**When it takes no runs,** sign in over SSH, with the key that you used for the machine that became the image. `~/.hive/rent-boot.log` there says what the boot did, and why it stopped. It tries each step for 5 minutes, but for the last, the install of the worker, which it tries once. A wrong `Name` tag, or none, stops it at once. To have it try again, run `~/projects/hive/rent/boot.sh`. You have until the machine has been up for 30 minutes, since it [ends itself](#when-a-machine-ends-itself) then if no worker there has reached the dispatcher. To look for longer, stop the timer, and try again with a reboot, as [below](#when-a-machine-ends-itself).

## The user that the tests run as

`rent/image.sh` makes the user `hive-tests`, who is in no group but its own, and closes the home folder of the machine's own user to it. The worker runs on as the machine's own user, and starts `just test` as `hive-tests`, with `sudo -u`:

- **The mark `/etc/hive-tests-user` has the worker do so,** on any computer without `sandbox-exec` that has it, not only a rented one. It holds the user's name, and only root can write it. The script leaves it last, and refuses the machine when `hive-tests` can use `sudo` after all.
- **The runs have their folders in `/var/lib/hive-tests`,** not in `~/hive-tests`. In a run's folder, the tests own only the checkout. They can add to their report beside it, but can't put a link in its place.
- **They get the environment of a login shell that reads only the system's profile,** and none of the worker's. Tests can write a profile in the home folder of `hive-tests`, so the shells that the worker starts as that user don't read it.
- **When a run ends or is stopped, all that `hive-tests` still runs is stopped,** and the run's folder goes. When something can't be stopped, such as what starts new processes faster than they can be killed, the run says so. The next run stops it first, and when it can't, doesn't start and says why.
- **A firewall rule keeps every user but the machine's own from `169.254.169.254`,** where AWS hands out [the machine's role](#make-an-image). Root is refused too, so a test can't get there through a process of root. Once the rule is set, what runs as root there, such as AWS's own agents, can't get the role's credentials, and can use the role only with those that it got before, until they end. `rent/boot.sh` sets it at each boot, since a reboot takes it away, and installs no worker when it can't.
- **The worker sets that rule too, where it is missing,** also where there is only the older one, which refuses `hive-tests` alone. It does so before it takes runs and again before each run. After a reboot, the worker that an earlier boot installed starts by itself, and doesn't wait for `rent/boot.sh`. When it can't set the rule, the machine takes no runs, and says `can't run the tests: its tests can't be kept from this machine's AWS role:` with why. Give such a machine back, and rent another.
- **The rule covers IPv4 alone,** so don't turn on `HttpProtocolIpv6` in the launch template, which offers the same over IPv6.
- **The user can't use `cron` or `at`, and has no systemd of its own,** also with lingering, so a test can't have one of these start something later.
- **What tests leave in the home folder of `hive-tests` or in `/tmp` stays,** as on any other computer. So a test can still change how a later run there goes, such as with a config that its tools read.
- **When the tests can't run as `hive-tests`,** such as when `sudo` refuses, the machine takes no runs, and says `can't run the tests: its tests can't run as the user that rent/image.sh made for them:` with why. They never run as the machine's own user instead.

## When a machine ends itself

A machine [from an image](#make-an-image) looks once a minute whether it is to end, and shuts itself down with `sudo shutdown -h now` in either of these cases:

- **It has been up for 12 hours.**
- **The dispatcher hasn't answered its worker for 30 minutes,** and it has been up for 30 minutes at least. That is so when the dispatcher has stopped or can't be reached. It is also so when the machine has no worker, as after a boot that failed or had a wrong `Name` tag.

**The shutdown terminates the machine,** so that it costs nothing more, since its [launch template](#make-an-image) sets `InstanceInitiatedShutdownBehavior` to `terminate`. With a template that doesn't, AWS may only stop the machine, and its disk still costs.

It doesn't wait for a run that it has. The worker stops as the machine shuts down, so the run goes back in its queue.

- **`~/.hive/rent-boot.log` says why,** as `This machine ends itself: it has been up for 12 hours.` or `This machine ends itself: the dispatcher hasn't answered for 30 minutes.` The log goes with the machine.
- **`rent/boot.sh` sets this up before anything else at each boot,** as the timer `hive.rent-end.timer` of your own systemd there, which runs `rent/end.sh`. The worker keeps the time of the dispatcher's last answer in `~/.hive/answered`.
- **To keep a machine up for longer,** such as to look at what went wrong, run `systemctl --user stop hive.rent-end.timer` there. It then runs until you give it back, or until something starts the timer again: its next boot, `rent/boot.sh` or `hive install worker`.
- **To try again on a machine that has been up for 30 minutes,** run `sudo reboot` there, and neither of those two commands. They start the timer at once, and it can end the machine before its worker has reached the dispatcher. A reboot doesn't terminate the machine. It runs `rent/boot.sh` again, and the machine's uptime starts from 0, so its worker has another 30 minutes. That goes for the 12 hours too.
- **The machine that became the image ends itself too** once you start it again, 30 minutes after that, since it boots as the others do. It was launched without the template, so AWS only stops it.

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

Any [tier](tests.md#running-the-tests-on-other-machines) above those of your own machines does. The machine then takes only the runs that are left over. Only one of your own that is [kept for pinned runs](tests.md#a-test-area-that-runs-on-one-machine) comes after it, whatever its tier: a run that isn't pinned goes there only when no other machine could take it.

## Start the worker

A machine [from an image](#make-an-image) does this by itself. Any other machine, which only `rent/setup.sh` has set up, takes no runs until you have done one of these there:

- **Run `~/projects/hive/rent/image.sh`,** also when you make no image. The tests then run as [a user of their own](#the-user-that-the-tests-run-as). Three things come with it:
  - Run it before you [join the machine to Tailscale](#join-it-to-tailscale), since it refuses one that is joined, has the workers' token or has a worker. It says what to undo first. Join the machine and copy the token after that.
  - It stops Tailscale's service, so run `sudo systemctl start tailscaled` before `sudo tailscale up`.
  - The machine then [ends itself](#when-a-machine-ends-itself) as one from an image does, from when you install the worker or from its next boot. Install the worker before the machine has been up for 30 minutes, or it can end before its worker has reached the dispatcher.
- **Make the file `~/.hive/unsandboxed-tests`,** with `touch ~/.hive/unsandboxed-tests`. The tests then run as the machine's own user, and can do anything there that this user can.

Then, with the Tailscale address of the dispatcher's computer:

```sh
~/projects/hive/bin/hive install worker <the dispatcher's Tailscale address> <user>@<name>
```

The command has its whole path here, since the setup script doesn't put `hive` on the machine's `PATH`.

The worker is then [one that starts by itself](tests.md#a-worker-that-starts-by-itself). As a service, it stops as Ctrl-C does when AWS takes the machine back, so its run goes back in its queue at once.

## Rent and give back with hive

`hive rent` lists the machines that are rented at AWS now, so that you can see which ones still cost money:

```
rent-20764   c8g.2xlarge   spot        since 22 Dec 09:30   connected
rent-48213   c7i.2xlarge   on demand   since 21 Dec 14:02   not connected
```

The lines are in the order of the numbers in the names. Each has the machine's name, its kind, whether it is spot or on demand, since when it is up by the local time, and whether its worker is connected to the dispatcher. With none, it says `No machine is rented.`

- **It asks AWS, not the dispatcher, which machines there are.** So it also lists one whose worker never connected, which `hive machine price` doesn't show as up. With no dispatcher running it works too, and each machine is `not connected`.
- **It lists each instance with the tag `hive-rent=yes`** that is pending or running. An instance without that tag isn't in the list, though it costs money too. One with the tag, but with no `Name` tag or an empty one, is listed by its instance ID.
- **It looks in one region,** the one that `aws` uses on this computer.

`hive rent up` rents a machine, and `hive rent up 3` rents three. It prints a line for each as soon as it is launched, such as `Rented rent-48213, a c8g.2xlarge on spot at $0.16 an hour. It takes runs in a minute or two.` Before the launch, hive puts the machine in [tier](#put-it-in-a-higher-tier) 4 and gives it [its price](tests.md#what-rented-machines-cost).

**Each machine is named `rent-` and a random number from 10000 to 99999,** such as `rent-48213`, so that a name stands for one machine wherever you read it. hive draws another number when a rented machine has the name, when the dispatcher lists a worker with it, also one that has gone, or when it has a price.

It launches from the first of these launch templates that AWS has room for. [Make them](#make-an-image) once, by hand, in the region that `aws` uses:

| Launch template | Machine | Bought as | Price an hour |
|---|---|---|---|
| `hive-rent-arm64` | `c8g.2xlarge` | spot | $0.16 |
| `hive-rent-x86_64` | `c7i.2xlarge` | spot | $0.19 |
| `hive-rent-x86_64-on-demand` | `c7i.2xlarge` | on demand | $0.357 |

**`hive-rent-x86_64-on-demand` differs from `hive-rent-x86_64` in one thing:** it has no `InstanceMarketOptions`. The prices are fixed in hive, which doesn't read the real spot price.

- **It goes on to the next template only when AWS has no room for the machine or the spot quota is used up.** A template that isn't there is skipped, and hive says so. When AWS refuses for any other reason, hive tries no other template.
- **When no template gives a machine,** it ends with 1, says what AWS said to each that it tried, and takes the machine's tier and price away again. It then rents no more, and those that it rented before stay.
- **hive rents 32 machines at most,** counted as those that `hive rent` lists, whatever their names. When there would be more, it rents none, ends with 1 and says how many there are, as in `hive rents 32 machines at most, and 31 are rented now.`
- **When something else goes wrong before the launch,** such as a dispatcher that runs but can't answer or a file in `~/.hive/dispatcher` that can't be read, it ends with 1 and takes away a tier and a price that it gave the machine. It says what went wrong, after what AWS said to any template before, and says so when the price may still be there.
- **When `aws` gives no answer to a launch in 2 minutes, or one that hive can't read,** the machine may be there or not. hive then ends with 1 and leaves the tier and the price, so look with `hive rent` before you rent again.
- **At the level `off`, the dispatcher gives the machine back once it has no run and no run waits that it could take,** as [below](#let-hive-rent-by-itself), and the command says so after the last machine. So with runs waiting, the machine takes one after another first. To keep machines for longer, set another level.
- **One hive rents at a time,** and another waits for it. AWS may list a new machine only some time after its launch, so the command goes on until it does, for about a minute at most.

**`hive rent down` gives a machine back,** by the name that `hive rent` lists, and `hive rent down --all` gives back every one:

```sh
hive rent down rent-48213
```

It breaks off no run. The dispatcher gives the machine no new runs, as with [`hive machine off`](tests.md#running-the-tests-on-other-machines). Once the machine has no run, hive terminates its instance, and says `Gave rent-48213 back.` when its worker has gone. [What hive kept for its name](#what-hive-keeps-for-a-name) goes then: its tier, its price, and whether it is switched off or held. So `hive machine price` lists it no more. When one of the files can't be read or saved, the command ends with 1 and says why, after `rent-48213 was given back. What hive kept for its name may still be there.`

- **While the machine has a run,** the command says `Waiting for the run on rent-48213 to end.` and waits for as long as that takes. A machine whose worker isn't connected is terminated at once, and so is each one when no dispatcher runs. When the dispatcher is only starting again, the command waits up to a minute for it, since a run goes on meanwhile. A dispatcher that stopped less than 10 seconds ago counts as one that may be starting again.
- **Ctrl-C while it waits keeps the machine.** It then stands as it did before, so it gets runs again unless it was switched off or [held](tests.md#running-the-tests-on-other-machines), and the command ends with 1. The same goes for when AWS refuses to terminate it. Once the instance is terminated, Ctrl-C only ends the wait for its worker to go, which takes 2 minutes at most. Ctrl-C while `aws` still lists the machines changes nothing, and the command says `hive was stopped.` and ends with 1.
- **`hive machine on` while it waits keeps the machine too,** and it gets runs again. The command then ends with 1 and says `rent-48213 was switched on for test runs while it was being given back, so it stays.`
- **With `--all`, all of them are given back at the same time.** Each is terminated as soon as it has no run. One that can't be given back doesn't keep the others, and the command then ends with 1.
- **It terminates only what `hive rent` lists.** For any other name it ends with 1 and says `No rented machine is called <name>.` When two instances have the same name, it terminates both.

**hive uses this computer's own sign-in at AWS,** until you name a profile. It runs the `aws` command, and gives it no profile, key or region, so `aws` uses what the computer has. A sign-in made with `aws login` or `aws sso login` ends after some hours, and [the dispatcher](#let-hive-rent-by-itself) then rents nothing until you sign in again.

**`hive rent profile <name>` has hive use an AWS profile instead,** for all that it asks AWS: in each `hive rent` command and in the dispatcher. It first asks AWS with that profile which machines are rented. When AWS answers, it saves the name in `~/.hive/dispatcher/aws-profile` and says `hive asks AWS with the profile <name>.` Otherwise it ends with 1, says why in the words below, and changes nothing. A dispatcher that runs uses the profile the next time that it asks AWS, with no restart.

To make a profile that doesn't expire:

```sh
hive rent profile --make
hive rent profile --make --yes
```

The first makes nothing. It says in which AWS account, with which sign-in and with which region the second would make the profile. The second goes by the sign-in and the region that hold when you run it, and doesn't say them again. It makes the IAM user `hive-rent`, gives it only the policy at the end of this section, which is called `hive-rent` too, and makes an access key for it. It saves the key in the profile `hive-rent` on this computer, and then does what `hive rent profile hive-rent` does. So run it on the dispatcher's computer. When the profile `hive-rent` works already, the two do less than that, as said after this list.

- **It needs a sign-in that may make IAM users.** It uses this computer's own, also when you have named a profile. That sign-in can end afterwards, since hive then asks AWS with the new profile.
- **It needs an `aws` that has `aws configure import`,** as version 2 has. hive doesn't check that first. With one that lacks it, the key is made at AWS but can't be saved, and the command ends with 1 and gives what `aws` said. Update `aws` then, before you delete that key and run the command again, or the next key is lost too.
- **The key is kept in `~/.aws/credentials`,** as any key of `aws configure` is. hive never prints the secret key, and gives it to no command as an argument, where other programs could read it. It writes the key to a file that only you can read, in a new folder `hive-key-…` of the computer's temporary folder, has `aws` import it from there, and removes the folder once `aws` has ended. When hive itself is stopped just then, such as with Ctrl-C, the folder can stay, so remove it yourself. The key doesn't expire, so anyone who can read that file can rent machines on your account.
- **The profile gets the region of your own sign-in:** the one in `AWS_REGION`, or else in `AWS_DEFAULT_REGION`, or else the one that `aws configure get region` prints. It has to be the one that has your launch templates. With none, the command makes nothing and says how to set one.
- **A new key takes some seconds to work,** so hive tries it for up to 30 seconds. When it still doesn't work, the user and the key stay, and the command ends with 1 and says to run `hive rent profile hive-rent` in a minute.
- **It writes over a profile `hive-rent` that doesn't work,** such as one that you made by hand for an IAM user with another name. The new key and region go in place of the old ones, and AWS doesn't give out the secret of the old key again. Copy that key first if you still need it. Other settings of the profile stay, and some, such as `aws_session_token` or `role_arn`, can keep the new key from working, so remove those first.
- **You can run it again.** It goes on from what is there. It never deletes a user or a key at AWS. A user that has an access key gets no other. When that is the key of this computer's profile, hive tries it for up to 30 seconds with the policy in place, and with the region when the profile had none. When the profile doesn't work with it, or has another key, hive says how to delete the user's key.
- **A user `hive-rent` that was there before keeps all its rights.** hive only adds the policy, or puts it back as it is below. So look at what else such a user may do, since its new key doesn't expire either.
- **It checks the profile by its own key.** An access key in `AWS_ACCESS_KEY_ID` is part of your own sign-in, and `aws` takes it before a profile's key, so hive leaves it out of that check. A region in `AWS_REGION` or `AWS_DEFAULT_REGION` still counts there, so a profile that you made by hand needs a region of its own for the dispatcher.
- **When AWS refuses a step,** such as for want of `iam:CreateUser`, the command ends with 1 and says why, as in `hive couldn't make the IAM user hive-rent: <what aws said, in one line>.` What it made before stays. When `aws` gave no answer in 30 seconds, AWS may have done that step all the same, and a second run goes on from there. With no answer to the first check of the profile, it makes nothing, since the profile may be fine.

**If hive made the user `hive-rent` for you before its policy covered only hive's machines, run `hive rent profile --make --yes` once.** Until then, its key can start and terminate any EC2 machine of the account. When the profile `hive-rent` works already, the two commands do only this:

- **`hive rent profile --make --yes` gives the user the policy again,** as it is at the end of this section, in place of the one called `hive-rent` that it has. It makes no user and no key, and then has hive ask AWS with the profile.
- **`hive rent profile --make` changes nothing,** and says that the other would give the policy again.
- **It needs a sign-in that may change the policy of an IAM user,** and uses this computer's own. When AWS refuses that, the command ends with 1, says `hive couldn't make the policy hive-rent: <what aws said, in one line>.`, and hive goes on asking AWS as before. To only have hive use the profile, run `hive rent profile hive-rent`, which needs no such sign-in.
- **It doesn't check whose key the profile has.** It gives the policy to the user `hive-rent` in the AWS account of this computer's own sign-in, and says so also when the profile's key is of another user or another account. That key then keeps the rights that it had. So sign in to the profile's account first, which `aws sts get-caller-identity --profile hive-rent` names together with its user. When that user has another name, as in a profile that you made by hand, put the policy on it yourself.

To take it all back, delete the key, the policy and the user with a sign-in that may, and have hive use this computer's own sign-in again. The profile `hive-rent` stays in `~/.aws/credentials` and `~/.aws/config` with the deleted key, until you remove it there. `aws iam list-access-keys --user-name hive-rent` says the key's ID:

```sh
aws iam delete-access-key --user-name hive-rent --access-key-id <id>
aws iam delete-user-policy --user-name hive-rent --policy-name hive-rent
aws iam delete-user --user-name hive-rent
hive rent profile --none
```

Or make such a profile by hand:

1. At AWS, make an IAM user for hive, and give it only the policy at the end of this section.
2. Make an access key for that user.
3. Save the key on the dispatcher's computer with `aws configure --profile hive-rent`. When it asks for a region, give the one that has your launch templates, since hive gives `aws` no region.
4. Name the profile with `hive rent profile hive-rent`.

- **The name can't be empty or have a space or a control character.** `hive rent profile` refuses such a name with `An AWS profile's name has no spaces.` A file that has one counts as no profile.
- **hive gives `aws` the name as `AWS_PROFILE`,** in place of one in the environment that hive runs in. It leaves the rest of that environment as it is. There, `aws` takes an access key in `AWS_ACCESS_KEY_ID` before the profile's key, and a region in `AWS_REGION` or `AWS_DEFAULT_REGION` before the profile's region, so set none of them there.
- **To see which one holds,** run `hive rent profile` alone. It says `hive asks AWS with the profile <name>.`, or `hive asks AWS with this computer's own sign-in.` when no profile is set. It doesn't check at AWS that the profile still works, which `hive rent` shows.
- **To go back to this computer's own sign-in,** run `hive rent profile --none`. It removes the file, asks AWS nothing and says `hive asks AWS with this computer's own sign-in.`, also when no profile was set.
- **When the file is there but can't be read,** hive says why, and doesn't ask AWS with the other sign-in instead. `hive rent profile` alone then ends with 1. Only `hive rent profile <name>` still asks AWS, with the name that you give it, since it doesn't read the file. It then puts a new file in its place, which mends one that you have no permission to read. `hive rent profile --none` removes such a file. A folder in its place you have to remove yourself.

`hive rent`, `hive rent up` and `hive rent down` start by asking AWS which machines are rented. When that fails, they end with 1 and say why, and `hive rent down` changes nothing:

- With no `aws` command: `hive rents machines with the aws command, and there is none here. Install the AWS CLI and sign in.`
- When `aws` fails, such as with no sign-in or one that has ended, or gives no answer in 30 seconds: `hive can't reach AWS with this computer's sign-in: <what aws said, in one line>. Sign in, such as with aws sso login or aws configure, and run this again.` A region that is missing is said there too, and so is the permission `ec2:DescribeInstances`.
- When `aws` fails so with a profile that you named: `hive can't reach AWS with the profile <name>: <what aws said, in one line>. Check it with aws configure list --profile <name>, and run this again.`

A launch that AWS refuses, such as for want of `ec2:RunInstances`, `ec2:CreateTags` or `iam:PassRole`, is said as `No machine was rented as rent-48213. AWS said:`, with a line for each template that was tried. A termination that AWS refuses, such as for want of `ec2:TerminateInstances`, is said in the words above for when `aws` fails, and then `rent-48213 wasn't given back.`

The sign-in, or the profile's user, needs the permissions of the policy below. With it, hive can launch and terminate only machines with the tag `hive-rent=yes`, which it gives each one in its launch. The statements, in their order:

1. **`ec2:DescribeInstances`** lets hive list the machines. AWS can't narrow this one to some machines, so it covers all of them.
2. **`ec2:RunInstances` on an instance** lets hive launch a machine, only with the tag `hive-rent=yes` in the launch itself.
3. **`ec2:RunInstances` on the rest** covers what else a launch uses or makes, since AWS checks each of these too: the launch template, the image, the network, the disk, a key pair, and the request for a spot instance. They don't have the tag, so nothing is asked of them.
4. **`ec2:CreateTags`** lets hive set tags in a launch alone. So the key can't put the tag on a machine that is there already, and then terminate that one.
5. **`ec2:TerminateInstances`** lets hive give back a machine that has the tag, and no other.
6. **`iam:PassRole`** lets hive give the machines [their role](#make-an-image), `hive-rent`, and no other.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {"Effect": "Allow", "Action": "ec2:DescribeInstances", "Resource": "*"},
    {"Effect": "Allow", "Action": "ec2:RunInstances", "Resource": "arn:aws:ec2:*:*:instance/*", "Condition": {"StringEquals": {"aws:RequestTag/hive-rent": "yes"}}},
    {"Effect": "Allow", "Action": "ec2:RunInstances", "Resource": ["arn:aws:ec2:*:*:launch-template/*", "arn:aws:ec2:*::image/*", "arn:aws:ec2:*:*:subnet/*", "arn:aws:ec2:*:*:network-interface/*", "arn:aws:ec2:*:*:security-group/*", "arn:aws:ec2:*:*:volume/*", "arn:aws:ec2:*:*:key-pair/*", "arn:aws:ec2:*:*:spot-instances-request/*"]},
    {"Effect": "Allow", "Action": "ec2:CreateTags", "Resource": "arn:aws:ec2:*:*:instance/*", "Condition": {"StringEquals": {"ec2:CreateAction": "RunInstances"}}},
    {"Effect": "Allow", "Action": "ec2:TerminateInstances", "Resource": "arn:aws:ec2:*:*:instance/*", "Condition": {"StringEquals": {"aws:ResourceTag/hive-rent": "yes"}}},
    {"Effect": "Allow", "Action": "iam:PassRole", "Resource": "arn:aws:iam::*:role/hive-rent"}
  ]
}
```

## Let hive rent by itself

`hive rent level low` has the dispatcher rent a machine for each run or shard that has waited 10 minutes, as `hive rent up` does, and give each one back once it is idle, as `hive rent down` does. Each level has its own figures, and these are the defaults:

| Level | A machine is rented for | A run waits before a machine is rented | Most machines | No run before it is given back |
|---|---|---|---|---|
| `max` | nothing: all are rented at once | | 32 | never, while the level holds |
| `aggressive` | each waiting run or shard, plus 1 spare | no time | 32 | 1 minute |
| `moderate` | each waiting run or shard | 5 minutes, or none when 5 or more runs wait | 8 | 1 minute |
| `low` | each waiting run or shard | 10 minutes | 5 | 1 minute |
| `off` | nothing | | 0 | none: it is given back at once |

You can set five of these figures for each of `low`, `moderate` and `aggressive`: [how long a run waits](#set-how-long-a-run-waits-before-a-machine-is-rented-for-it), [from how many waiting runs on none has to](#set-from-how-many-waiting-runs-on-none-has-to-wait), [how many spares there are](#set-how-many-spare-machines-a-level-keeps), [the most machines](#set-how-many-machines-a-level-rents-at-most), and [how long a machine has no run](#set-how-long-a-machine-has-no-run-before-it-is-given-back), which is the idle time of the level. For `max`, you can set the most machines. For each of the five levels, `off` included, you can also set [as how many shards a run goes at most](#set-whether-runs-go-as-shards-and-how-many-at-most), which is `auto` by default.

At every level, a machine stays while a run waits that it could take, as the rules further down say.

**To judge a level,** see what its idle machines cost, which [`hive rent usage`](#see-how-much-of-their-time-had-a-run) says for each level that machines were rented at in the last 30 days.

**A spare is a rented machine with no run, beyond those for the waiting runs,** so that the next run starts at once. By default, `aggressive` has 1 and `low` and `moderate` have none, and you can [set another number](#set-how-many-spare-machines-a-level-keeps) for each of the three:

- **The spares are there while a run waits or a rented machine has one,** and aren't given back for being idle meanwhile. When one takes a run, the dispatcher rents another.
- **They are given back once no run has waited and no rented machine has had one for the level's idle time.** That is 1 minute until you set another. A run that one of your own machines still has doesn't keep them.
- **The cap counts them.** With as many machines as the level rents at most, which is 32 at `aggressive` by default, there is no spare when all of them have a run.
- **They count when a run is split into [shards](tests.md#taking-turns-with-the-tests),** which goes by the connected machines that could take it, busy or not, and, unless the dispatcher can't rent, by those that it may still rent, up to the level's most. So a shard can take a spare, and the dispatcher then rents another as above. With a number set as [the level's shards](#set-whether-runs-go-as-shards-and-how-many-at-most), no run goes as more shards than that, however many machines there are. With `off` there, no run is split.

**`max` rents many machines at once and holds them for a while,** whether runs wait or not. By default, that is 32 machines, and you can [set another number](#set-how-many-machines-a-level-rents-at-most):

```sh
hive rent level max --for 2h
```

- **It needs a time,** since the default of 32 machines costs about $4.20 an hour. Without `--for`, it is refused with `Max holds 32 machines, at about $4.20 an hour, so it needs a time, as in hive rent level max --for 2h.`, and the level stays as it was. With another number set, it has that one and what so many cost, such as `Max holds 10 machines, at about $1.31 an hour`. When [the file of the figures](#set-how-long-a-run-waits-before-a-machine-is-rented-for-it) can't be read or has anything in it that isn't allowed, it says only `Max needs a time, as in hive rent level max --for 2h.`
- **It rents on spot only:** from `hive-rent-arm64`, then from `hive-rent-x86_64`, and never from the template on demand.
- **It launches up to 8 machines at the same time,** from the dispatcher's next look on. Runs are given out meanwhile. No more are launched once the time is over or you set another level.
- **No machine is given back for being idle** while the level holds. One with no worker connected for 10 minutes is still terminated, and another one is rented in its place.
- **For a machine that AWS refuses or takes back, another is tried after a minute,** under a new name, and so on once a minute. The others are rented meanwhile. When AWS refuses several for the same reason, the dispatcher says it once. For a machine that you give back by hand, another is rented after a minute too.
- **A run goes as [shards](tests.md#taking-turns-with-the-tests) as at every other level:** by how long its tests took before, or are estimated to take, and as no more than the repo's `test-shards`, the machines that could take it, and, for a run of some areas, its listed test files. Those machines are the connected ones, busy or not, the rented ones that are starting and aren't switched off or held, and as many more as the level's most leaves beyond all that are rented. So a long run can go as many shards also before the machines of `max` are up. While the dispatcher can't rent, only the connected ones count. When AWS refused to launch some of the machines of `max`, that is so until another was launched in place of each of them, as said above, or as many are rented as the level holds. As at every other level, a number that you set as [the shards of `max`](#set-whether-runs-go-as-shards-and-how-many-at-most) is the most shards that any run goes as while it holds, and `off` has no run split.
- **When the time is over,** the level before holds again, and gives the machines back by its own rules.

**It is `off` until you set another level,** and the dispatcher then rents nothing. The level is kept in `~/.hive/dispatcher/rent-level`, so it holds when the dispatcher starts again. When that file can't be read or has no level in it, the dispatcher says so and stays at the level that it had, which is `off` when it has just started.

**`--for` sets a level for a while,** after which the level before holds again, so you can't forget to turn renting off:

```sh
hive rent level low --for 2h
```

The time is a whole number from 1 up with `m` for minutes or `h` for hours, such as `30m`. Any other time is refused, and the level stays as it was.

- **When the time is over,** the machines are given back by the rules of the level that holds then. This goes by the clock, so it is the same when the dispatcher was stopped meanwhile or started again. A level that the dispatcher has read also ends on time when the file can't be read any more by then.
- **A level that you set without `--for`,** which can be any but `max`, holds from then on, whatever was set for a while.
- **A level that you set for a while over another one for a while** goes back to that one when its time isn't over yet, and otherwise to the one before it.
- **When the file can't be read or has no level in it,** `--for` is refused, since the level to go back to isn't known. Set one without `--for` first.

`hive rent level` alone says the level, until when it holds and which one is next if it was set for a while, how many machines are rented, and why when AWS can't be reached or when a machine couldn't be rented. In [Herdr](your-cards-in-herdr.md#your-cards-in-herdr), the tile Autoscaler, in the view Compute of hive-v3, shows the level and until when it holds, and sets it too, from now on or for 30 minutes, 1, 2 or 4 hours. The tile Test balance of hive-v3 shows the level too, in the dropdown under **Scaler**, over its most, its idle time and its shards, and sets the one that you pick from its menu, max for 10 minutes and any other from now on, but not the level that holds already. So to keep a level that you set for a while, use `hive rent level` or Autoscaler.

The dispatcher looks every 15 seconds which runs wait and which machines AWS lists. At `off`, it asks AWS only while a machine whose name is `rent-` and a number from 1, such as `rent-7` or `rent-48213`, has [a price](tests.md#what-rented-machines-cost). Each that hive rents has one until it is given back. So while none is rented, it doesn't call `aws` at all.

**At `low`, `moderate` and `aggressive`, the machines that one look rents are launched one after another,** which can be 32 at `aggressive` by default. Once the first is being launched, the others are too, unless AWS refuses one, which ends it. That is so also when you set another level meanwhile, such as `off`, when you set [fewer machines at most](#set-how-many-machines-a-level-rents-at-most), when the level's time is over or when the runs no longer wait. Only then does the dispatcher look again, and give back what isn't needed by the rules of the level that holds by then. To have it launch no more, stop the dispatcher.

**A run counts as waiting** when no machine has it and its `hive test` is still there, but for these:

- **A run that one of your own machines is free to take** doesn't count. A machine is your own when it has no price. A run that waits for another machine, since the free one is [kept for pinned runs](tests.md#a-test-area-that-runs-on-one-machine), does count.
- **A run that is [pinned to one machine](tests.md#a-test-area-that-runs-on-one-machine)** doesn't count, since no other machine could take it.
- **A run for which a rented machine is free or on its way** has no other one rented. A machine is on its way from its launch until its worker has connected. A machine isn't free for a run that couldn't be started there, or that [went back from there](tests.md#running-the-tests-on-other-machines) and is to go to another machine. Nor is one that is [kept for pinned runs](tests.md#a-test-area-that-runs-on-one-machine) free for a run that waits for another machine.

**Each [shard](tests.md#taking-turns-with-the-tests) of a run that waits counts as a run of its own here,** also while a machine has another shard of that run. So one that is left waiting, such as one whose machine has gone, gets a machine of its own by the same rules, up to the most that the level rents. Two things differ for shards, as told below: from when their time counts, and how they count towards the 5 runs of `moderate`.

**At `low`, a machine is rented for a run only once the run has waited 10 minutes, and at `moderate` 5 minutes,** since one of the busy machines is often free before that. These are the defaults, and you can [set another time](#set-how-long-a-run-waits-before-a-machine-is-rented-for-it), also at `aggressive`. As the dispatcher looks every 15 seconds, the machine is rented up to 15 seconds after that:

- **The time is each run's own.** It counts from when the run last started to wait, by the rules above. A run that a machine took and that then went back in its queue starts anew.
- **The time of a shard counts from when its run was handed in,** also when the shard went back in its queue or the dispatcher started again since. So a shard that goes back after that time has a machine rented for it at the next look.
- **Until then, the run still goes to any machine that asks for one,** your own or rented, but for one that is [kept for pinned runs](tests.md#a-test-area-that-runs-on-one-machine) while another could take the run. When one takes it, nothing is rented for it.
- **At `moderate`, 5 or more runs that wait at once don't have to wait that long,** however long each has waited, since more work is then coming. Runs for which a rented machine is free or on its way count towards the 5 too. All the shards of one run that wait count as one there, so 8 shards of one run wait the 5 minutes. With 4 other runs beside them, none of the 12 has to. With 4 or fewer, each goes by its own time again. `low` and `aggressive` have no such rule by default, and you can [set the number](#set-from-how-many-waiting-runs-on-none-has-to-wait) at all three.
- **A run or shard that no busy machine could take doesn't wait,** since it would gain nothing by it, so a machine is rented for it at the next look. A busy machine could take it when it is your own or rented, has a run, is switched on, isn't held and can run tests, and the run isn't one that couldn't be started there, or that [went back from there](tests.md#running-the-tests-on-other-machines) and is to go to another machine. One that is [kept for pinned runs](tests.md#a-test-area-that-runs-on-one-machine) could take a run that isn't pinned only when no machine that isn't kept could. A machine that has just ended a run still counts as busy until it asks for the next one, for a minute at most, since it looks at its tools first.
- **The time only holds back renting.** In all else, a run that hasn't waited that long counts as waiting. So no machine that could take it is given back meanwhile, as said below.
- **When the level changes or you set another time,** each run is judged by the new time and by how long it has waited already. So after a change from `low` to `aggressive` with its default, machines are rented for all the waiting runs at the next look, up to the cap.
- **A dispatcher that has just started** counts from when it first saw the run wait, but for a shard, whose time goes on.

The cap counts every machine with the tag `hive-rent=yes` that is pending or running, also one that is still starting, is switched off, is [held](tests.md#running-the-tests-on-other-machines) or can't run tests. Those last three take no waiting run. A machine without that tag isn't counted.

**These rules hold for machines that you rented by hand too,** but only for those with the tag `hive-rent=yes`:

- **A machine is given back once it has been connected with no run for the level's time.** At `low`, `moderate` and `aggressive`, that is [the idle time](#set-how-long-a-machine-has-no-run-before-it-is-given-back) of the level, which is 1 minute until you set another. At `max`, that is never. At `off`, that is as soon as it has no run. One that is still starting is waited for, and one that has connected or ended a run has a minute to ask for the next. A spare stays for longer, as said above.
- **No machine is given back while a run waits that it could take,** at any level. A machine could take a run when it is connected, switched on, not held and can run tests, and the run isn't one that couldn't be started there, or that [went back from there](tests.md#running-the-tests-on-other-machines) and is to go to another machine. The time with no run then starts anew. So at `low`, the machine is given back no sooner than the idle time of `low` after the last such run was taken, also when another machine took it. A machine that is [kept for pinned runs](tests.md#a-test-area-that-runs-on-one-machine) could take a run that isn't pinned only when no machine that isn't kept could. So it can be given back while a run waits for another machine.
- **A machine that says it can't run tests has a minute to put that right while a run waits,** also at `off`, since its worker looks again every few seconds. After that, or with no run waiting, it is given back by the level's time. One that is switched off or held doesn't get that minute.
- **A machine with no worker connected for 10 minutes is terminated,** counted from its launch, from when the dispatcher started, from when its computer last woke up or from when the machine's worker was last there, whichever is latest. The dispatcher then says `No worker on rent-48213 was connected for 10 minutes, so its machine was terminated.`

**A machine that was given back is listed no more,** so neither Herdr nor the watch shows it as unreachable. At each look, at every level and also at `off`, the dispatcher drops each machine whose name is `rent-` and a number from 1, whose worker has gone and of which AWS lists no instance with the tag `hive-rent=yes` that is pending or running. It says so once, as `rent-48213 was given back, so it is listed no more.`

- **It doesn't matter who gave it back:** the dispatcher, `hive rent down` or you, by terminating it at AWS.
- **[What hive kept for its name](#what-hive-keeps-for-a-name) goes too,** and what it has cost stays. When a worker of that name asks for runs again, it is listed again.
- **None is dropped while the dispatcher can't reach AWS or doesn't ask it,** as at `off` when none of those names has a price, but for one: at `off`, a machine whose price has gone, as when the last one is given back, is dropped without asking AWS. One that never had a price stays listed then.
- **A machine with any other name is never dropped,** such as `rent-0`, `rent-01` or `my-rent-1`. One of your own that has gone [stays listed](tests.md#running-the-tests-on-other-machines).

**When AWS can't be reached,** such as with no `aws` command, with no sign-in or with one that has ended, or when the file with [the profile](#rent-and-give-back-with-hive) can't be read, the dispatcher rents nothing and gives nothing back. It says why once, in [the words that `hive rent` has for it](#rent-and-give-back-with-hive), and asks AWS again every 5 minutes. Runs go to the machines that are there, as ever.

- **Once another profile holds than the one that failed,** since you set, changed or removed it, the dispatcher doesn't wait for the 5 minutes to end: it asks AWS with what holds now at its next look, up to 15 seconds later. When AWS answers, that look rents for the runs that wait, as the level says, unless the dispatcher still waits after a launch that AWS refused. When AWS can't be reached with that either, the 5 minutes start anew, and the dispatcher says why, unless it has just said the same, as when there is no `aws` command.
- **The same name set again doesn't end the 5 minutes,** and neither does a new sign-in for the same profile. The dispatcher then asks AWS again once they are over.
- **It also writes the event `cant-rent`** to [the events file](the-events-file.md#the-events-file), which [the notifier](telegram-notifications.md#telegram-notifications) sends to your phone. It does so at the first look at which a run waits and the level isn't `off`, and then no more until AWS has answered a look and can't be reached again, also when a new profile fails too. The event counts the runs that wait by the list above, where each shard is one, also those for which a rented machine is free or on its way, and those that haven't waited as long as the level says yet.
- **The event can come after you have signed in again.** Between two times that it asks AWS, which are 5 minutes apart while the profile stays the same, the dispatcher goes by how the last one ended. So when no event was written yet, you sign in, and a run then starts to wait before AWS is asked again, the event still says that AWS can't be reached.
- **When AWS refuses a launch,** such as when no template has room, the dispatcher says why once too, and tries to rent again after 5 minutes, or at `max` after one. It goes on giving machines back meanwhile.
- **When AWS refuses to terminate a machine,** the dispatcher says so, and tries that machine again after 5 minutes.
- **When you switch a machine on with `hive machine on`** while the dispatcher waits for its run to end, the machine stays, and the dispatcher says so. It is given back later by the rules above.

**A dispatcher that [starts by itself](tests.md#a-dispatcher-that-starts-by-itself) has the `PATH` of your login shell,** so `aws` has to be on that.

## Set how long a run waits before a machine is rented for it

`hive rent set low wait 3m` has the dispatcher rent a machine at `low` for each run or shard that has waited 3 minutes, in place of the default of 10. With a shorter time, runs start sooner and more machines are rented:

```sh
hive rent set low wait 3m
```

It says what the level does now, in the words of `hive rent level`, also while another level holds: `At low, the dispatcher rents a machine for each run or shard that has waited 3 minutes, 5 at most, and gives each back after 1 minute with no run. A run or shard that no busy machine could take doesn't wait.`

- **`low`, `moderate` and `aggressive` each have a time of their own.** `max` has none, and is refused with `hive rent set max takes the figures most and shards, as in hive rent set max most 10.` Neither has `off`, which is refused with `hive rent set off takes the figure shards, as in hive rent set off shards 8.` Any other level is refused with `hive rent set takes the levels low, moderate, aggressive, max and off, as in hive rent set low wait 3m.`, and any figure but `wait`, [`idle`](#set-how-long-a-machine-has-no-run-before-it-is-given-back), [`burst`](#set-from-how-many-waiting-runs-on-none-has-to-wait), [`most`](#set-how-many-machines-a-level-rents-at-most), [`spares`](#set-how-many-spare-machines-a-level-keeps) and [`shards`](#set-whether-runs-go-as-shards-and-how-many-at-most) with `hive rent set low takes the figures wait, idle, burst, most, spares and shards, as in hive rent set low wait 3m.`
- **The time is a whole number of minutes from 0 to 60 with `m`.** Any other is refused with `hive rent set low wait takes a whole number of minutes from 0 to 60 with m, as in 3m.`, and the time stays as it was.
- **With `0m`, no run has to wait,** so a machine is rented for each at the next look, as at `aggressive` by default.
- **The other rules of the level stay.** Whatever the time, a run that no busy machine could take doesn't wait, and neither do as many runs that wait at once as [are set for the level](#set-from-how-many-waiting-runs-on-none-has-to-wait), which is 5 at `moderate` by default. A spare doesn't go by the time either: it is rented at the next look once a run waits or a rented machine has one, and takes a run that waits.
- **It counts from the dispatcher's next look,** also for a run that waits already, by how long it has waited in all. That is up to 15 seconds later, or once the look that goes on is over, which takes longer while it launches machines. With no dispatcher running, it counts once one runs, and `hive rent set` says so.
- **It is kept in `~/.hive/dispatcher/rent-figures.json`,** which has only what you set, by level and with the times in minutes, such as `{"low":{"wait":3,"spares":2}}`. So it holds when the dispatcher starts again. To go back to a default, [reset the time](#see-the-figures-that-you-set-and-put-them-back), or remove the file for the defaults of all levels, for every figure, but for an idle time that [`rent-idle`](#set-how-long-a-machine-has-no-run-before-it-is-given-back) still has, and shards that [`rent-shards`](#set-whether-runs-go-as-shards-and-how-many-at-most) still has.

**When that file can't be read or has anything in it that isn't allowed,** such as 61 minutes, 33 machines, a time at `max` or [spares](#set-how-many-spare-machines-a-level-keeps) that aren't below the level's most:

- **`hive rent set` and [`hive rent idle`](#set-how-long-a-machine-has-no-run-before-it-is-given-back), also alone, [`hive rent reset`](#see-the-figures-that-you-set-and-put-them-back) and [`hive rent spike`](#rent-a-spike) are refused.** They name the file, say why, end with 1 and change nothing.
- **A dispatcher that runs** says why once, and keeps the figures that it had, also the idle times.
- **A dispatcher that has just started** says why once, and rents nothing until the file is right, at any level or for a spike. It still gives machines back, at `low`, `moderate` and `aggressive` after 1 minute with no run, whatever idle time you set, and keeps no more of them as spares than the level has by default.
- **`hive rent level`** says `What it does can't be told.` after the level, and why. At `off`, where only the shards can be set, it says what the level does, and then why. You can still set another level.
- **`hive test`** splits a run as at `auto`, and says why, as [the section on shards](#set-whether-runs-go-as-shards-and-how-many-at-most) tells.

Put the file right or remove it, and the dispatcher goes by it from its next look.

## Set from how many waiting runs on none has to wait

`hive rent set low burst 4` has the dispatcher rent at once at `low` when 4 or more runs wait, however long each has waited, since more work is then coming:

```sh
hive rent set low burst 4
```

It says what the level does now, also while another level holds: `At low, the dispatcher rents a machine for each run or shard that has waited 10 minutes, or at once when 4 or more runs wait, 5 at most, and gives each back after 1 minute with no run. A run or shard that no busy machine could take doesn't wait.`

- **`low`, `moderate` and `aggressive` each have a number of their own.** By default, it is 5 at `moderate`, and `never` at `low` and `aggressive`. Any other level is refused, as for `wait`.
- **It is a whole number from 2 to 32, or `never`.** Any other value is refused with `hive rent set low burst takes a whole number from 2 to 32 or never, as in 4.`, and the number stays as it was.
- **With fewer runs that wait, or with `never`,** each run waits for [the level's time](#set-how-long-a-run-waits-before-a-machine-is-rented-for-it), but for one that no busy machine could take, which never has to wait.
- **All the shards of one run that wait count as one of these runs,** so that one big run doesn't skip the time by itself. Once the number is reached, a machine is rented for each shard as for each run.
- **Where that time is `0m`,** as at `aggressive` by default, no run has to wait anyway. The number is saved then too, and counts once you set a longer time. Until then, what the level does, as setting the number and `hive rent level` say it, leaves it out, while [`hive rent set` alone](#see-the-figures-that-you-set-and-put-them-back) lists it.
- **It rents no more than [the level's most](#set-how-many-machines-a-level-rents-at-most),** as ever.
- **It counts from the dispatcher's next look,** also for runs that wait already.
- **It is kept in `~/.hive/dispatcher/rent-figures.json` too,** such as `{"low":{"burst":4},"moderate":{"burst":"never"}}`. What is said above of that file holds for it as well.

## Set how many spare machines a level keeps

`hive rent set low spares 2` has the dispatcher keep 2 [spares](#let-hive-rent-by-itself) at `low` while a run waits or a rented machine has one, in place of the default of none. So the next 2 runs start at once:

```sh
hive rent set low spares 2
```

It says what the level does now, in the words of `hive rent level`, also while another level holds: `At low, the dispatcher rents a machine for each run or shard that has waited 10 minutes and 2 spares, 5 at most, and gives each back after 1 minute with no run. The spares stay while a run waits or a rented machine has one. A run or shard that no busy machine could take doesn't wait.`

- **`low`, `moderate` and `aggressive` each have a number of their own,** which is 1 at `aggressive` and 0 at the other two until you set another. Any other level is refused, in the words that [the time that a run waits](#set-how-long-a-run-waits-before-a-machine-is-rented-for-it) has for it.
- **It is a whole number from 0 to 8, and below [the most machines that the level rents](#set-how-many-machines-a-level-rents-at-most),** so that one is left for a run. By default, that is 0 to 4 at `low`, 0 to 7 at `moderate` and 0 to 8 at `aggressive`. Any other is refused with what is allowed, as in `hive rent set low spares takes a whole number from 0 to 4 while its most is 5, as in 2.`, and the number stays as it was.
- **`hive rent reset` doesn't put back a most that isn't above the spares that you set.** With 8 spares and a most of 10 set at `low`, `hive rent reset low most` is refused, since the default most is 5: set fewer spares first, or put both back with `hive rent reset low`.
- **Each spare costs as much as any other rented machine** for as long as it is there, though it has no run.
- **A run that waits takes a spare that is free, however long it has waited,** but for a spare that is [kept for pinned runs](tests.md#a-test-area-that-runs-on-one-machine) while another machine could take the run. So with spares at `low` or `moderate`, a run often doesn't wait the level's time, and the dispatcher rents another spare in place of the one that it took.
- **It counts from the dispatcher's next look,** as the time that a run waits does. With a lower number, the machines that are no longer spares go by the rules of any other: each is given back once it has had no run for the idle time.
- **It is kept in `~/.hive/dispatcher/rent-figures.json`** too, such as `{"low":{"spares":2}}`, until you [reset it](#see-the-figures-that-you-set-and-put-them-back). What hive does when that file can't be used is [above](#set-how-long-a-run-waits-before-a-machine-is-rented-for-it).

## Set how many machines a level rents at most

`hive rent set low most 10` has the dispatcher rent up to 10 machines at `low`, in place of the default of 5. With a higher number, more of the runs that wait at the same time start soon, and an hour can cost more:

```sh
hive rent set low most 10
```

It says what the level does now, in the words of `hive rent level`, also while another level holds: `At low, the dispatcher rents a machine for each run or shard that has waited 10 minutes, 10 at most, and gives each back after 1 minute with no run. A run or shard that no busy machine could take doesn't wait.`

- **`low`, `moderate`, `aggressive` and `max` each have a number of their own.** By default, it is 5 at `low`, 8 at `moderate`, and 32 at `aggressive` and at `max`. At `max`, it is how many machines are rented at once and held. `off` rents none, and takes no number.
- **The most of `max` is also that of [a spike](#rent-a-spike),** whatever the level that holds.
- **The number is a whole one from 1 to 32,** which is what hive rents at most in all. Any other is refused with `hive rent set low most takes a whole number from 1 to 32, as in 10.`, and the number stays as it was.
- **It has to be more than [the level's spares](#set-how-many-spare-machines-a-level-keeps),** or there would be no room for them beside a machine that has a run. So at `aggressive`, with its 1 spare by default, it is from 2 to 32, and any other is refused with `hive rent set aggressive most takes a whole number from 2 to 32 while the level has 1 spare, as in 10.`
- **It counts from the dispatcher's next look,** with no restart. That is up to 15 seconds later, or once the look that goes on is over. The launches that a look has begun go on up to the number that held then, also at `max` and for a spike. To stop those two, set the level to `off`. With no dispatcher running, the number counts once one runs, and `hive rent set` says so.
- **With fewer than are rented already, no run ends and no machine is given back for it.** None is rented until fewer are, also at `max`, where none then takes the place of a machine that goes. The level still gives machines back by [its own rules](#let-hive-rent-by-itself).
- **What hive and Herdr say of a level or a spike has the number that is set,** also while more machines than that are rented. So with 32 rented and 10 set for `max`, `Max holds 10 machines, at about $1.31 an hour` is less than what is there and what it costs, since `max` gives none of the 32 back for being idle. `hive rent` lists those that are rented.
- **It is kept in `~/.hive/dispatcher/rent-figures.json` too,** such as `{"low":{"most":10},"max":{"most":20}}`. What is said [above](#set-how-long-a-run-waits-before-a-machine-is-rented-for-it) of that file holds for it as well. To go back to the default, [reset the number](#see-the-figures-that-you-set-and-put-them-back).

## See the figures that you set, and put them back

`hive rent set` alone lists every figure that it can set, level by level, with hive's default beside each one that you set:

```
low          wait     3m      you set it, and the default is 10m
low          idle     5m      you set it, and the default is 1m
low          burst    never
low          most     5
low          spares   0
low          shards   4       you set it, and the default is auto
moderate     wait     5m
moderate     idle     1m
moderate     burst    5
moderate     most     8
moderate     spares   0
moderate     shards   auto
aggressive   wait     0m
aggressive   idle     1m
aggressive   burst    never
aggressive   most     32
aggressive   spares   1
aggressive   shards   auto
max          most     10      you set it, and the default is 32
max          shards   auto
off          shards   auto
```

- **`wait` is [how long a run waits](#set-how-long-a-run-waits-before-a-machine-is-rented-for-it),** `idle` [how long a machine has no run](#set-how-long-a-machine-has-no-run-before-it-is-given-back), `burst` [from how many waiting runs on none has to](#set-from-how-many-waiting-runs-on-none-has-to-wait), `most` [how many machines are rented at most](#set-how-many-machines-a-level-rents-at-most), `spares` [how many spare machines the level keeps](#set-how-many-spare-machines-a-level-keeps), and `shards` [as how many shards a run goes at most](#set-whether-runs-go-as-shards-and-how-many-at-most).
- **`off` has only its shards,** and `max` only its most and its shards.
- **A figure that you set to its default is marked too,** since it stays as it is when a later hive has another default.
- **An idle time from [`rent-idle`](#set-how-long-a-machine-has-no-run-before-it-is-given-back) is marked too,** and so are shards from [`rent-shards`](#set-whether-runs-go-as-shards-and-how-many-at-most), at each level that goes by them.
- **It asks no dispatcher,** so it says the same with none running.

Herdr's settings have the same figures but the shards in a table, where you can set each of them too, and put it back to hive's default with a click on **Reset** beside it: the view **Settings** of V3 has it under **Rented machines**, as [Your cards in Herdr](your-cards-in-herdr.md#the-issues-the-settings-and-the-chat) tells.

`hive rent reset` puts figures back to hive's defaults. The first of these does so for one figure of the level, and the second for all that you set there:

```sh
hive rent reset low wait
hive rent reset low
```

Each takes what it puts back out of `~/.hive/dispatcher/rent-figures.json`, so the level goes by hive's default again, also when a later hive changes that. It says what the level does now, as [`hive rent set low wait 3m`](#set-how-long-a-run-waits-before-a-machine-is-rented-for-it) does, and counts from the dispatcher's next look too, but for the shards, which count from the next `hive test`.

- **Every other figure stays as it was.** With none left that you set, the file stays, as `{}`.
- **When you set none of what it is to put back,** it changes nothing, and still says what the level does.
- **Any level but `low`, `moderate`, `aggressive`, `max` and `off` is refused** with `hive rent reset takes the levels low, moderate, aggressive, max and off, as in hive rent reset low wait.`, and any figure but `wait`, `idle`, `burst`, `most`, `spares` and `shards` with `hive rent reset low takes the figures wait, idle, burst, most, spares and shards, as in hive rent reset low wait.` At `max`, `wait`, `idle`, `burst` and `spares` are refused too, since that has only `most` and `shards`, and at `off`, all but `shards` are. Nothing is changed then.
- **It is refused too where the spares that would be left aren't below the most,** as [the spares](#set-how-many-spare-machines-a-level-keeps) say.

## Set how long a machine has no run before it is given back

`low`, `moderate` and `aggressive` each have an idle time: how long a rented machine has no run there before the dispatcher gives it back. It is 1 minute until you set another. A longer time costs more, and a machine is there more often when the next run starts. The first of these sets the time of `low` alone, and the second that of all three at once:

```sh
hive rent set low idle 5m
hive rent idle 5m
```

The first says what the level does now, as [`hive rent set low wait 3m`](#set-how-long-a-run-waits-before-a-machine-is-rented-for-it) does. The second says `A rented machine is given back after 5 minutes with no run, at the levels low, moderate and aggressive. A spare stays while a run waits or a rented machine has one, and for that long after.`

`hive rent idle` alone says the time that holds. When it isn't the same at all three levels, it says that of each, as in `A rented machine is given back after 5 minutes with no run at low, after 1 minute at moderate and after 1 minute at aggressive. A spare stays while a run waits or a rented machine has one, and for its level's time after.`

Herdr's settings set it too, at one level at a time, [as they do every figure but the shards](#see-the-figures-that-you-set-and-put-them-back).

- **A machine goes by the time of the level that holds.** So after a change from `low` to `moderate`, it goes by that of `moderate`. The [spares](#let-hive-rent-by-itself) of a level stay while a run waits or a rented machine has one, and for that long after. `max` still gives none back for being idle, and `off` gives each back as soon as it has no run, so neither has a time that can be set.
- **The time is a whole number of minutes from 1 to 60 with `m`.** Any other is refused with `hive rent set low idle takes a whole number of minutes from 1 to 60 with m, as in 5m.`, or with the same words after `hive rent idle`, and every time stays as it was.
- **It counts from the dispatcher's next look,** also for machines that have no run by then. That is up to 15 seconds later, or once the look that goes on is over, which takes longer while it launches machines. With no dispatcher running, it counts once one runs, and both commands say so.
- **It is kept in `~/.hive/dispatcher/rent-figures.json`,** beside [how long a run waits](#set-how-long-a-run-waits-before-a-machine-is-rented-for-it), in minutes, such as `{"low":{"idle":5}}`. So it holds when the dispatcher starts again. That section also says what happens when the file can't be used.
- **To go back to 1 minute,** [reset the time](#see-the-figures-that-you-set-and-put-them-back), as with `hive rent reset low idle`.

**A time from before each level had its own is in `~/.hive/dispatcher/rent-idle`,** as the number of minutes, such as `5`. It holds at `low`, `moderate` and `aggressive`, but for a level that has an idle time in `rent-figures.json`:

- **The next command that writes `rent-figures.json` takes it over,** or the next figure that you set or put back in Herdr's settings, whichever figure that changes. It saves the time there for each level that went by `rent-idle`, together with its own change, and removes `rent-idle`. So `hive rent reset low idle` leaves `low` with 1 minute, and `moderate` and `aggressive` with the time from `rent-idle`.
- **When `rent-idle` can't be read or has no such number in it,** `hive rent set`, also alone, and `hive rent reset` say why, end with 1 and change nothing, also when each level has an idle time in `rent-figures.json`. To put it right, remove what is there, or, unless that is a folder, run `hive rent idle 5m` with the time that you want, which doesn't need what the file has.
- **While a level goes by such a file,** the dispatcher says why once, and that level keeps the time that it had, which is 1 minute when the dispatcher has just started. `hive rent idle` alone says why, and ends with 1. `hive rent level` and [`hive rent spike`](#rent-a-spike) still work, but at that level they say `after the idle time with no run` and why. Once each level has an idle time in `rent-figures.json`, none of these says anything of `rent-idle`.
- **When `rent-idle` can't be removed once the figures are saved,** the command ends with 1 and says `The figures were saved to`, with the path of each of the two files and why. What it changed holds then, but a level with no idle time in `rent-figures.json` still goes by `rent-idle`. Remove that by hand.
- **With a folder in place of `rent-idle`,** `hive rent set` and `hive rent reset` save nothing until you remove the folder, since it can't be read. `hive rent idle 5m` saves the time at all three levels, and then says that the folder can't be removed.

## Rent a spike

`hive rent spike` gets you through a burst of test runs. It has the dispatcher rent machines once, until as many are rented in all as `max` rents at most, and leaves [the level](#let-hive-rent-by-itself) as it is. That is 32 by default, and [`hive rent set max most 10`](#set-how-many-machines-a-level-rents-at-most) makes it 10:

```sh
hive rent spike
```

By default, it says `Asked the dispatcher to rent up to 32 machines. The level stays low, which gives each back after 1 minute with no run.`, with the most of `max`, the level that holds and [its idle time](#set-how-long-a-machine-has-no-run-before-it-is-given-back). At a level with [spares](#set-how-many-spare-machines-a-level-keeps), it goes on with how many stay for longer, as in `, but for 1 spare while a run waits or a rented machine has one`.

**With no run, the default of 32 machines costs about 7 cents a minute** for as long as they are up, since they are about $4.20 an hour.

- **It rents what is missing to the most of `max`,** whatever the most of the level that holds, so at `low` it goes past the default of 5. It counts every machine that the level's cap counts: each with the tag `hive-rent=yes` that is pending or running. With as many or more, it rents none. So a second spike while the machines of the first are up rents only as many as have gone.
- **It rents as `max` does:** on spot only, from `hive-rent-arm64`, then from `hive-rent-x86_64`, and never from the template on demand. It launches up to 8 machines at the same time, and runs are given out meanwhile.
- **It begins at the dispatcher's next look,** which is up to 15 seconds later, or once the launches of the look that goes on are over. While another hive rents, such as `hive rent up`, it waits for a later look.
- **It is one shot.** A machine that AWS refuses isn't tried again for that spike. The level doesn't wait 5 minutes after that, as it does after a launch of its own, and goes on renting for the runs that wait at the next look. A dispatcher that starts again rents no more for a spike that was taken before.
- **Why AWS refused a machine of a spike** is in what the dispatcher prints, once for each reason, and in [`scaler.jsonl`](#see-what-the-dispatcher-rented-and-gave-back-and-why), for each machine. `hive rent level` doesn't say it, since it has only what keeps the level from renting.
- **When you set the level to `off` while the machines are being launched,** no more are.

**The level gives the machines back by [its own rules](#let-hive-rent-by-itself),** as any other rented machine. At `low`, `moderate` and `aggressive`, each goes once it has been connected with no run for the level's idle time, which is 1 minute until you set another, and none goes while a run waits that it could take. As many as the level has [spares](#set-how-many-spare-machines-a-level-keeps) stay while a run waits or a rented machine has one, and for that long after. None is given back for being over the level's most, and the level itself rents no more until fewer than that are rented. After a change of the level, each goes by the new one.

**It is refused, ends with 1 and asks for nothing** in these cases:

- With no dispatcher running: `No dispatcher is running, so nothing was rented. Start it, then spike again.`
- At `off`: `The level is off, which gives each machine back as soon as it has no run, so a spike would rent for nothing. Set another level with hive rent level, then spike again.`
- At `max`: `The level is max, which holds 32 machines already.`, or the number that is set in place of the default of 32.
- With a dispatcher of an older hive that rents nothing by itself: `The dispatcher is of an older hive, so it can't rent a spike, and nothing was rented. Stop it, then start it again.`
- When the dispatcher can't answer, when the file with the level can't be read or has no level in it, or when the spike can't be saved. It then says why.
- When the file with [what you set for the levels](#set-how-long-a-run-waits-before-a-machine-is-rented-for-it), `rent-figures.json`, can't be read or has anything in it that isn't allowed, also at `off` and with no dispatcher running. It then names the file and says why.
- With any argument after `spike`, for which it prints the usage.

**The dispatcher drops a spike that it can't take in time:**

- **When it reads the spike more than 2 minutes after you asked,** it says `A spike that was asked for at 22 Dec 16:02 was too old, so nothing was rented.`
- **When the level is `off` or `max` by then,** it says nothing.
- **When AWS can't be reached,** the spike has [a line](#see-what-the-dispatcher-rented-and-gave-back-and-why) that says why. The dispatcher asks AWS for a spike at once, also while it would wait 5 minutes to ask again.

A dispatcher that has just started and can't use the file with [what you set for the levels](#set-how-long-a-run-waits-before-a-machine-is-rented-for-it), `rent-figures.json`, leaves the spike until the file is right. The first two rules hold meanwhile.

## Set whether runs go as shards, and how many at most

In a repo with `test-shards` on, a long run goes as several [shards](tests.md#taking-turns-with-the-tests), each on a machine of its own, and the dispatcher rents for each shard that waits [by the level](#let-hive-rent-by-itself). `hive rent set low shards 8` has no run go as more than 8 of them while the level is `low`, neither one of all the tests nor one of some areas, so that no single run takes many machines:

```sh
hive rent set low shards 8
hive rent set low shards auto
hive rent set low shards off
```

- **`low`, `moderate`, `aggressive`, `max` and `off` each have shards of their own,** which are `auto` until you set another. A run goes by those of the level that holds as `hive test` splits it. So a change of the level can change them too, also when the time of a level that was set for a while is over.
- **At `auto`,** a run goes as shards by [how long its tests took and how many machines could take it](tests.md#taking-turns-with-the-tests).
- **`off` never splits a run,** neither one of all the tests nor one of some areas, so no machines are rented for shards. A [pinned area](tests.md#a-test-area-that-runs-on-one-machine) still goes in beside the rest. For a run that would go as 2 or more shards by how long its tests took, `hive test` says `The tests run as one, since shards at low is off.`
- **A number is the most shards that any run goes as.** A run goes as at `auto`, but as no more than that many. So with 4, a run that would go as 13 shards goes as 4, and one that would go as 2 still goes as 2.

What you set holds for every repo until you set another or [put it back](#see-the-figures-that-you-set-and-put-them-back), as with `hive rent reset low shards`. Each of these commands says what the level does now, in the words of `hive rent level`, also while another level holds. That ends in `A run goes as at most 8 shards.` for a number and in `No run is split into shards.` for `off`, and says nothing of shards for `auto`. `hive rent set` alone lists the shards of each level. In [Herdr](your-cards-in-herdr.md#your-cards-in-herdr), the tile Test balance of hive-v3 shows those of the level that holds.

- **The number is a whole number from 2 to 32.** Any other word but `auto` and `off` is refused with `hive rent set low shards takes a whole number from 2 to 32, auto or off, as in 8.`, and what you had set stays.
- **A run goes as the smallest of four numbers:** one shard for each 100 seconds that its tests took before, the number that you set at the level, `test-shards` in the repo's `hive.yaml`, and the machines that could take it. `hive test` says [which decided](tests.md#taking-turns-with-the-tests), as in `The tests run as 4 shards, as hive rent set low shards says`, and the Services tile of hive-v3 then says `Queued as 4 shards of 13 wanted: shards at low is 4`.
- **It counts at the level `off` too,** with the shards that are set there, and also while the dispatcher can't rent.
- **It is for each run by itself.** Two runs at once can take twice as many machines. A [pinned area](tests.md#a-test-area-that-runs-on-one-machine) goes in beside the shards, isn't counted, and rents nothing.
- **It never splits a run that would go as one at `auto`,** such as a short one, or one that hive can't tell the time of since it has counted no passing run of it.
- **It counts from the next `hive test`,** with no restart of the dispatcher. Shards that were handed in already go on as they were, and machines are still rented for them by the level, when you set another number, `auto` or `off`, when the level changes, and when the dispatcher starts again.

**What it costs:** a rented machine is about 13 cents an hour on spot, so 8 of them are about $1.05 an hour while they are up. Each also costs while it starts, and until it has had no run for [the level's idle time](#set-how-long-a-machine-has-no-run-before-it-is-given-back), which is 1 minute by default. So a run in 8 shards costs more than the same run on one machine, since its tests take as long in all, and each machine has that time of its own beside them. The shorter the run, the larger the part of that time in what it costs. [`hive rent usage`](#see-how-much-of-their-time-had-a-run) says what the machines cost.

**The machines that could take a run** are the connected ones and those that the dispatcher may still rent, up to the level's most, at `auto` and with a number. At the level `off`, and while the dispatcher can't rent, they are only the connected ones. It can't rent when AWS can't be reached or has just refused a launch, or when it started with [a file of the figures](#set-how-long-a-run-waits-before-a-machine-is-rented-for-it) that it can't use. A machine that AWS refused for [a spike](#rent-a-spike) doesn't count, since the level goes on renting after that.

**While the dispatcher hasn't found out yet that it can't rent, a run is still split by the machines that it could rent.** Its shards then share the machines that are there. That is so in these cases:

- In the first 15 seconds or so after the dispatcher starts.
- From a change of the level `off` to another one until the dispatcher's next look, since it may not have asked AWS at `off`.
- When AWS can't be reached only since the dispatcher last asked it.
- When AWS refuses the launch only as it is tried for these shards.

**Only the connected machines count for up to about 5 minutes after you have put right what was wrong.** The dispatcher waits for [up to 5 minutes](#let-hive-rent-by-itself) before it asks AWS again, or before it tries to rent again after a refused launch, and holds until then that it can't rent. After a refused launch at `max`, that is up to a minute. A file of the figures that is right again counts from its next look. So does another profile when AWS couldn't be reached, but not while the dispatcher still waits after a refused launch.

When the dispatcher can't say how it stands, a run goes as one, and `hive test` says why.

**How shards fit with [the level](#let-hive-rent-by-itself):** the dispatcher rents a machine for each shard that waits by the same rules as for a run, also while a machine has another shard of the same run:

- **They wait for [the level's time](#set-how-long-a-run-waits-before-a-machine-is-rented-for-it),** which is 10 minutes at `low` and 5 at `moderate` by default, from when the run was handed in. So a run whose shards your own machines take before that costs no rented machine. A shard that no busy machine could take doesn't wait, and one for which a machine is free or on its way has no other one rented.
- **[The most of the level](#set-how-many-machines-a-level-rents-at-most) holds,** which is 5 at `low` and 8 at `moderate` by default. When other runs have the machines, the shards beyond that wait until one is free, so the run then takes longer than with a machine for each.
- **The shards of one run count as one towards [the number of runs from which on none has to wait](#set-from-how-many-waiting-runs-on-none-has-to-wait),** which is 5 at `moderate` by default. So 8 of them alone still wait, and with 4 other runs beside them none has to.
- **[The spares](#set-how-many-spare-machines-a-level-keeps) come on top,** up to the level's most, and a shard takes one that is free as any run does.
- **At `max`, the machines are there already,** so the shards rent no more than that level holds.
- **After a change to the level `off`,** no more is rented for shards that wait already. They go to the machines that are there.

**[A spike](#rent-a-spike) is something else:** it rents up to the most of `max` once, whatever runs wait, and changes nothing of how a run is split. A number rents nothing by itself: it only sets how many shards a run has at most. The machines of a spike take shards as any other run, and none is rented for a shard that one of them is free for.

What you set is kept in `~/.hive/dispatcher/rent-figures.json`, beside [how long a run waits](#set-how-long-a-run-waits-before-a-machine-is-rented-for-it), as a number, `"auto"` or `"off"`, such as `{"low":{"shards":8},"off":{"shards":"off"}}`. `hive test` reads it, and which level holds, only for a run that would go as 2 or more shards by how long its tests took.

**When hive can't tell which level holds or what its shards are,** since one of the files can't be read or has anything in it that isn't allowed, a run goes as at `auto`. `hive test` then says `The tests go as if the level's shards were auto, since hive can't tell what they are set to:` with why, and goes on.

**What was set before each level had its own is in `~/.hive/dispatcher/rent-shards`.** Its last line has a number, `auto` or `off`, which holds at all five levels, but for a level that has shards in `rent-figures.json`. The lines above that are for numbers that were set for a while, such as `16 until 2026-12-22T16:02:00.000Z`. They are passed over, and so is the time after a number, as in `8 over 10m`, which counts as `8`:

- **The next command that writes `rent-figures.json` takes it over,** or the next figure that you set or put back in Herdr's settings, whichever figure that changes, as with [`rent-idle`](#set-how-long-a-machine-has-no-run-before-it-is-given-back). It saves the shards there for each level that went by `rent-shards`, together with its own change, and removes `rent-shards`.
- **An `off` there can be one that you never chose.** Before hive had `auto`, `off` stood for what `auto` is now, and a number that was set for a while saved it too, as what holds afterwards. `hive rent set` alone shows it as the `off` of each level that goes by it. To have runs split again at a level, set `auto` there, as with `hive rent set low shards auto`.
- **When `rent-shards` can't be read, or its last line can't be understood,** `hive rent set`, also alone, `hive rent reset` and `hive rent idle 5m` say why, end with 1 and change nothing, also when each level has shards in `rent-figures.json`. To put it right, remove what is there, or put a number from 2 to 32, `auto` or `off` on its last line.
- **While a level goes by such a file,** `hive test` splits a run there as at `auto` and says why, as above, and `hive rent level` says why after what the level does. The dispatcher and `hive rent idle` alone say nothing of it.
- **When `rent-shards` can't be removed once the figures are saved,** the command ends with 1 and says `The figures were saved to`, with the path of each of the two files and why. What it changed holds then, but a level with no shards in `rent-figures.json` still goes by `rent-shards`. Remove that by hand.

## See what the dispatcher rented and gave back, and why

The file `~/.hive/dispatcher/scaler.jsonl` has which machines the dispatcher [rented and gave back by itself](#let-hive-rent-by-itself) and which rents were refused, each with when and why, and [when the level changed](#when-the-level-changed). Only you can read it. The dispatcher adds a line for each look that rents, once that look's launches are over and AWS lists the machines, or a minute later when it doesn't:

```
{"time":"2026-12-22T14:21:02.000Z","did":"rented","machines":["rent-48213","rent-90412"],"why":"2 runs waited, with 6 of 8 rented"}
{"time":"2026-12-22T15:02:17.000Z","did":"rented","machines":["rent-31877"],"why":"a spare, with 9 of 32 rented"}
{"time":"2026-12-22T15:31:47.000Z","did":"rented","machines":["rent-64093","rent-22751","rent-81346"],"why":"3 spares, with 2 of 32 rented"}
{"time":"2026-12-22T16:40:32.000Z","did":"rented","machines":["rent-77120","rent-15038"],"why":"the level max holds 32"}
```

- **`time`** is when the last machine of the line was launched, in UTC.
- **`machines`** has every machine that the look rented for that reason.
- **`why`** says what the level rented them for: runs that waited, spares, or `max`, which holds its machines whether runs wait or not. For the first two, it also says how many machines were rented before that look, and the most that the level rents. For `max`, it says how many that holds. Both are [the number that was set by then](#set-how-many-machines-a-level-rents-at-most), or the default, as in the lines above. The runs are those that the look was to rent a machine for, by [the rules of the level](#let-hive-rent-by-itself): no machine was free or on its way for them, and a run that still had to wait for the level's time isn't one of them. Each shard is one of them by itself, so `2 runs waited` can be 2 shards of one run. There can be more of them than machines in the line, as when the cap lets no more be rented or AWS refuses one. The spares are only those that the look rented, so `a spare` can also stand for the one that was missing of 3.

A look that rents for runs and for spares adds a line for each of the two. The first machines that it launched count for the runs.

[A spike](#rent-a-spike) has one line for all of its machines. Its `why` says how many were rented before, of the most of `max` that it rents up to, which is 32 by default:

```
{"time":"2026-12-22T17:20:09.000Z","did":"rented","machines":["rent-60417","rent-28835"],"why":"you spiked, with 30 of 32 rented"}
```

**Each try to rent that failed has a line too,** so you can count how often AWS had no machine for you, and why:

```
{"time":"2026-12-22T17:05:47.000Z","did":"refused","machines":["rent-52960"],"why":"No machine was rented as rent-52960. AWS said:\n  hive-rent-arm64: An error occurred (UnauthorizedOperation) when calling the RunInstances operation: You are not authorized to perform this operation"}
{"time":"2026-12-22T18:12:02.000Z","did":"refused","machines":[],"why":"hive can't reach AWS with this computer's sign-in: Unable to locate credentials. Sign in, such as with aws sso login or aws configure, and run this again."}
```

- **`time`** is when the try failed, in UTC.
- **`machines`** has the name that the machine was to have. It is empty when the try failed before a machine had a name, as when AWS can't be reached.
- **`why`** is the whole text that the dispatcher has for it. The dispatcher says the same reason only once, but each try has its line.

Which tries have a line:

- **Each try has one line,** and the looks while the dispatcher [waits to try again](#let-hive-rent-by-itself) have none. At `max`, each machine that is refused has a line of its own, so one look can add 32 by default, and so can the next try a minute later. So can [a spike](#rent-a-spike), which has no next try.
- **While AWS can't be reached,** the dispatcher asks again every 5 minutes, also at `max`, and at its next look once the profile is another. It adds a line each time that the level would rent a machine or a spike was asked for, and none otherwise, as at `low` with no run waiting.
- **A machine that has gone while AWS can't be reached** still counts as on its way, since the dispatcher can't tell. That holds for each machine with no worker connected that was rented when AWS last answered, or that has [a price](tests.md#what-rented-machines-cost), also after 10 minutes. So a run that it could take adds no line, however long it waits, and the machine still counts towards the most that the level rents, such as the 32 of `max` by default.
- **A launch for which hive can't tell whether it worked** counts as refused, and `why` says so. So does a rent that fails for a reason on this computer, such as prices that can't be read or saved.
- **A launch that fails as the dispatcher stops, once `max` has ended, or for a spike once the level is `off`,** has no line.

**A machine that you rent with `hive rent up` has no line,** also when it is refused, since that doesn't go through the dispatcher.

The dispatcher also adds a line for each machine that it gives back, once the machine has gone, but for the cases below:

```
{"time":"2026-12-22T15:10:47.000Z","did":"gave-back","machines":["rent-48213"],"why":"idle for 1 min, with no run waiting"}
```

`time` is when the giving back was over, in UTC. That is once the machine's worker has gone too, for which the dispatcher waits 2 minutes at most after the instance is terminated. `why` is one of these, by the level that held when the dispatcher decided it:

- **`idle for 1 min, with no run waiting`:** the level was `low`, `moderate` or `aggressive`, the machine had no run for [the idle time](#set-how-long-a-machine-has-no-run-before-it-is-given-back) of that level, and no run waited that it could take. The line has the idle time that held when the dispatcher decided it, such as `idle for 5 min`. After a change to any level but `off`, a machine goes by the new level's time, and the line has that one.
- **`the level went to off, and it had no run`:** the level was `off`. A machine that you rented by hand while it was `off` already has this one too.
- **`no worker was connected for 10 min`:** its worker never connected, or left. It is the same at every level, also at `off`.

**A machine that you give back with `hive rent down` has no line,** since that doesn't go through the dispatcher. It has one only if the dispatcher was giving it back at the same moment. A machine that stays has none either, such as one that you switched on meanwhile or that AWS refused to terminate, nor has one that AWS took back or that ended itself.

**The line can be missing though the dispatcher gave the machine back,** when it can't tell that AWS terminated it:

- **When `aws` gives no answer to the termination in 30 seconds, or one that hive can't read,** the dispatcher says `rent-48213 wasn't given back.` and adds no line, but AWS may have terminated the machine all the same. When AWS still lists it, the dispatcher tries again after 5 minutes, and that try can add the line.
- **When the dispatcher stops just as AWS terminates the machine,** no line is added either.

**The file has the last 30 days.** The dispatcher drops the lines that are older as it starts, and once a day while it runs. When it can't, it goes on, leaves the file as it was, and says why once. When a line can't be written, it leaves that line out, goes on renting and giving back, and says why once.

### When the level changed

The same file has a line for each change of [the level](#let-hive-rent-by-itself), whether you set it or its time ended:

```
{"time":"2026-12-22T14:05:41.000Z","did":"level","from":"low","to":"moderate","why":"you set it, from now on"}
{"time":"2026-12-22T16:38:10.000Z","did":"level","from":"moderate","to":"max","why":"you set it, for 1h"}
{"time":"2026-12-22T17:38:10.000Z","did":"level","from":"max","to":"moderate","why":"its time ended"}
```

- **`time`** is when you set the level, or the moment at which its time ended, in UTC.
- **`from`** is the level that held until then, and **`to`** the one that holds from then on.
- **`why`** says whether you set it, with the time as you gave it to `--for`, or its time ended.

`hive rent level`, and hive-v3's Autoscaler and Test balance in Herdr, add the line as they set the level, also while no dispatcher runs. The dispatcher adds the one of a time that ended. When none ran at that moment, the next one adds it as it starts, or hive does when you set another level before that.

The lines aren't always in the order of their times. A line of rented machines has the time of a launch, and one of a refused launch the time at which it failed, but either can be added a minute or more later, so it can come after a level that changed in between.

**A change to the same level has no line,** such as when you set the level that holds already. Neither has a time that ended over 30 days ago.

**While the file `rent-level` can't be read or has no level that hive knows,** hive can't tell which level held. A time that ends then has its line only once the file can be read again. When you set a level without `--for` instead, which replaces the file, neither that level nor a time that ended before it has a line.

**When the line can't be written,** the level is set all the same, and `hive rent level` says why. When the dispatcher can't write the one of a time that ended, it says why once. That line is tried again when another level's time ends, when the dispatcher starts again or when you set another level, and no more after that last one.

## What hive keeps for a name

For the name of a rented machine, hive keeps its [tier](#put-it-in-a-higher-tier), its [price](tests.md#what-rented-machines-cost), and whether it is [switched off or held](tests.md#running-the-tests-on-other-machines), in the files `tiers`, `prices`, `off` and `held` in `~/.hive/dispatcher`. All of it goes when the machine is given back, so that `hive machine price` has only the machines that are still there:

- **With `hive rent down`, or when the dispatcher gives it back,** it goes once the instance is terminated and the worker has gone. It also goes when hive stops waiting for the worker to go, which is after 2 minutes or at Ctrl-C.
- **When you terminate it at AWS,** or AWS takes it back, and its worker vanishes, it goes at the look at which the dispatcher [lists the machine no more](#let-hive-rent-by-itself).
- **When it ended in any other way,** such as one that [shut itself down](#when-a-machine-ends-itself) after 12 hours, it goes after 10 minutes in which AWS listed no instance of that name with the tag `hive-rent=yes`, and no worker of that name was connected. They count anew when the dispatcher starts, when its computer wakes up, when AWS couldn't be reached, and when any of what is kept for the name has changed, such as its price.

What the machine cost stays in [the file of what they cost](tests.md#the-file-of-what-they-cost), so `Today` and `7 days` in `hive machine price` stay as they were.

- **The last two go only by names that are `rent-` and a number from 1.** For a machine with any other name, all of it stays until you take it away, unless `hive rent down` or the dispatcher gives it back.
- **They take nothing away while another hive rents machines,** since that one gives a machine its tier and price before its launch. A later look does.
- **They need an answer from AWS.** While the dispatcher can't reach it, everything stays. At `off` with no price left it isn't asked, so a tier or a mark that you set yourself for such a name stays until it is asked again.
- **When one of the files can't be read or saved,** the dispatcher says why once, and tries again every 5 minutes while it asks AWS. Once something else is kept for the name than when it failed, such as a new price, or a file that has the name can be read again, the 10 minutes count anew instead, and for a machine with any other name, it stays. When `hive rent down` can't, it says why too, and the dispatcher takes away what is left by the last two rules. The price goes last, so `hive machine price` lists the machine until then.

## See how much of their time had a run

`hive rent usage` says for how long the rented machines were up, how much of that time they had a run, and what the rest cost, in all and for each [rent level](#let-hive-rent-by-itself):

```
What the rented machines did

               today    7 days   30 days
Up (hours)      4.10     24.36     24.36
With a run      1.02      5.87      5.87
                 25%       24%       24%
Cost           $0.53     $3.17     $3.17
Idle cost      $0.40     $2.40     $2.40

By level, in the last 30 days

             Up (hours)   With a run     Cost   Idle cost
aggressive        12.36           8%    $1.61       $1.48
low               12.00          40%    $1.56       $0.92
```

- **`Up (hours)`** is for how many hours the machines were up at a price, summed over all of them.
- **`With a run`** is how many of those hours a machine had a run, however that ended. The line under it is that as a percent of the hours up, or `-` when there are none.
- **`Cost`** is what the hours up cost.
- **`Idle cost`** is how much of that was for the time with no run.

**The table by level has the same figures for each level, in the last 30 days,** with `With a run` only as the percent. The level with the most idle cost comes first, and those with the same go by name.

- **A machine counts at the level that held when its worker connected,** until it has left, also when you set another level meanwhile or rented it by hand.
- **Only a level with time that counts in those 30 days has a row.** It is shown by the name that it had then, also when hive has no level of that name any more.

A day begins at midnight by the local time, and `7 days` and `30 days` are today and the 6 or 29 days before it. A time that goes over midnight counts on each day for its part, with its runs and its cost spread evenly over it.

- **A machine counts once it has left,** which is when it has been gone for 5 minutes, or once its price has changed, for the time before that. One that is still up isn't in the figures. When there are figures, and a machine with a price was up when the dispatcher last saved which are, the last line says `Machines that are still up count once they have left.` With no dispatcher running, that line can be there though the machine has left since. Its time then counts once a dispatcher has started again.
- **Time from before hive kept the runs isn't counted.** When there is some in the last 30 days, a line below the figures says how much, as `2 stretches from before hive kept this aren't counted. They cost $0.64.` A stretch is a time that a machine was up at one price. One that began before the 30 days adds only the cost of its part within them.
- **With nothing counted in the last 30 days,** the command says `No rented machine's time has been counted yet. From now on, each one's is once it has left.` Below that is only the line on stretches from before, when there are any.
- **The figures go only by [the file of what they cost](tests.md#the-file-of-what-they-cost).** The command leaves out a line that is damaged, and doesn't say so. When there are figures, it also reads `~/.hive/dispatcher/up`, where the dispatcher saves which machines are up while it runs. When it can't read one of these files, it ends with 1 and says why.
- **It asks neither the dispatcher nor AWS,** so it works with no dispatcher running.

## Give it back

A machine [from an image](#make-an-image) only has to be terminated. On the dispatcher's computer, [`hive rent down`](#rent-and-give-back-with-hive) does that once the machine has no run:

```sh
hive rent down <name>
```

Tailscale removes the machine by itself some time later, since it joined as an ephemeral one.

The machine also leaves the dispatcher's list, and [what hive kept for its name](#what-hive-keeps-for-a-name) goes. What it has cost stays. When its worker tells the dispatcher that it stops, as one does that is stopped while it can reach the dispatcher, that is at once, whatever the machine is called. When its worker vanishes without that:

- **A machine whose name is `rent-` and a number from 1** shows as unreachable until [the dispatcher's next look](#let-hive-rent-by-itself) at which AWS lists it no more, however it was terminated.
- **A machine with any other name** stays listed as unreachable until a worker of that name asks for runs again or you start the dispatcher again.

`hive rent down` doesn't find a machine that was launched without the tag `hive-rent=yes`, so terminate that one by its instance ID. This breaks off a run that it has: the worker stops as the machine shuts down, so the run goes back in its queue at once.

```sh
aws ec2 terminate-instances --instance-ids <instance>
```

For any other machine, sign in by the machine's public address, since an SSH session over Tailscale breaks off when the machine logs out of it. Then stop the worker, and log out so that the next machine can have the name:

```sh
~/projects/hive/bin/hive uninstall worker
sudo tailscale logout
```

Then terminate the machine at AWS, or wherever you rent it. One that is only stopped still costs for its disk.
