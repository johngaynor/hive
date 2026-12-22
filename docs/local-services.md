# Local services

A repo can name the local services that its cards need, such as a database, a cache or its app, in [`hive.yaml`](more-commands-for-the-agents.md#more-commands-for-the-agents) at its root. It picks each one's recipe from hive's catalog and fills in its specifics. hive owns the rest: the image, the healthcheck, and the host ports, which a repo can never set. A step of the factory [names which of them it needs](step-keys.md#bringing-up-a-steps-services), and hive brings those up for the card before the step's agent starts.

```yaml
services:
  db:
    recipe: postgres
  web:
    recipe: command
    command: npm run dev
    port: 3000
    health: /
    setup: npm ci
    depends_on: [db]
```

- **`postgres` and `redis` are data services.** Each takes an optional `version`, the tag of its image, such as `"16.4"` in quotes or a whole number, and an optional `env` of variables over the recipe's own. They default to `postgres:17` and `redis:7`, listening on 5432 and 6379. Postgres gets `POSTGRES_PASSWORD: postgres` unless `env` sets another. Their healthchecks are `pg_isready -h localhost` and `redis-cli ping`.
- **`command` runs a command of the repo's.** It needs `command`, the `port` that it listens on in its container, a whole number, and `health`, a URL path that answers once it is up, such as `/health`. It can also take `env`, `setup`, which runs first, such as to install, migrate or seed, and `depends_on`, the services that have to be healthy before it starts. It runs in the `node:22` image, with the checkout at `/app`. Its healthcheck fetches `http://localhost:<port><health>` there with `node`. So the app has to listen on `0.0.0.0`, not only on `localhost`, to be reached from outside its container. It reaches the other services by their names, such as `db:5432`.
- **What a `command` service runs is trusted like the repo's own code.** Its container can write all of the checkout but its `.git`, reaches the network, and is in none of hive's sandboxes. That goes for its `setup` too, and for the packages that it installs. `.git` is mounted read-only over the one in `/app`, to keep code in the container from having it lead to another git folder, whose config could have hive's own git run a program on your Mac. A Mac's disk ignores capitals by default, so there each other spelling, such as `.GIT`, is mounted read-only too. A disk in the older Mac OS Extended format also ignores some invisible characters in a name, and a spelling with one of those isn't covered. In a repo's main checkout, where you can run the Compose file by hand, `.git` is the whole git folder. So a `setup` that writes git's config there, such as a `prepare` script with `git config core.hooksPath`, fails.
- **A repo can never set a host port.** Each port in the Compose file names only the container's port and the address it is published on, such as `{ target: 5432, host_ip: 127.0.0.1 }`, so Docker picks the host's, and no two cards' ports can clash. A `port` written as `HOST:CONTAINER`, such as `"3000:3000"`, is refused.
- **No one on your network can reach them.** Each port is published on `127.0.0.1`, never on every network, so a card's Postgres, with its password `postgres`, is closed to anyone else on the same Wi-Fi. When `~/.hive/address`, [which the dispatcher listens on too](tests.md#listening-on-one-address), names an IP address that this Mac has, such as its Tailscale address, the port of each `command` service, such as the app, is also published there, so that you can open it from a device on your tailnet. Docker picks another host port for that one. A `postgres` or `redis` service stays on `127.0.0.1` alone, so that no device on the tailnet can reach your data either. When the file names an address that this Mac doesn't have now, as while Tailscale is off, or holds something that isn't an IP address, the services come up on `127.0.0.1` alone, and hive says why it left the address out. The step goes on, where the dispatcher would refuse to start.
- **hive follows no link at `.hive-services.env`,** the file in the card's worktree [that says where the services are](step-keys.md#bringing-up-a-steps-services). When something made a link there, such as a service's `setup`, hive puts its own file in the link's place as the next step that needs services starts, also when they are up already, and leaves what the link led to as it was. Until then, `hive test` takes no variables from the link, and says so. A file that is gone, such as after a `git clean -fdx`, is written again at the same moment. Until then, `hive test` goes as if no services were up, since only the file shows it that they are. hive leaves a plain file as it is while the same services stay up. A folder there may hold something of yours, so hive leaves it alone: the step fails, and says to remove the folder.
- **Mistakes are listed with the file's others.** These are refused: a recipe that isn't in the catalog, or none, a key that the recipe doesn't take, such as `port` on `postgres`, a `port` that isn't a whole number from 1 to 65535, a `health` that doesn't start with `/`, a `command` service without `command`, `port` or `health`, an `env` or `depends_on` of the wrong shape, a `depends_on` that names no service, and a `depends_on` that makes a cycle, which is named. Only the file on the default branch on GitHub counts, so a card can't change its own services.
- **`hive services` shows what hive makes of them.** It reads `hive.yaml` from the default branch, from any checkout of the repo. It lists each service with its recipe, port, health path and what it depends on, as comments, then prints the Compose file that hive would run for them in that checkout, with the addresses that each port would be published on now. When it leaves out the one in `~/.hive/address`, it says why on stderr. All of it is a Compose file as it stands, so you can run it by hand:

  ```sh
  hive services > compose.yaml
  docker compose -p try -f compose.yaml up --wait
  ```

  Each service has a healthcheck, and `depends_on` waits for `condition: service_healthy`. `docker compose -p try ps` shows the ports that Docker picked. When `hive.yaml` names no service, `hive services` says so.
