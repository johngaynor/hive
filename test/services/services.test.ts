// Starts hive: none
import assert from "node:assert/strict";
import { existsSync, linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { parse } from "yaml";
import { git } from "../../src/git/git.ts";
import { parseHiveFile } from "../../src/repo/commands.ts";
import { RECIPES, composeFile, isData, publishedPorts, serviceAddresses, serviceLines, servicesDown, servicesFor } from "../../src/services/services.ts";
import { fakeDocker, setEnv } from "../fake-claude.ts"; // Also for a home folder of its own, with a ~/.hive/address of its own.

/** The card's example: a database, and an app that waits for it. */
const EXAMPLE = "services:\n  db: {recipe: postgres}\n  web: {recipe: command, command: npm run dev, port: 3000, health: /, depends_on: [db]}\n";

test("postgres and redis are data services, and command isn't", () => {
  assert.deepEqual(
    RECIPES.map((recipe) => [recipe, isData(recipe)]),
    [
      ["postgres", true],
      ["redis", true],
      ["command", false],
    ],
  );
});

/** Each worktree of a card called lab-1-a-card, from the folder that has a repo's worktrees or a benchmark's trials, with the Compose project that its services are in. */
const PROJECTS: [worktree: string, project: string][] = [
  ["shop-worktrees/lab-1-a-card", "hive-lab-1-a-card"],
  ["benches/20261224T041500Z-My cards.v2/lab-1-as-is-1/repo-worktrees/lab-1-a-card", "hive-bench-20261224t041500z-my-cards-v2-lab-1-as-is-1"],
  ["benches/20261224T041500Z-My cards.v2/lab-1-as-is-2/repo-worktrees/lab-1-a-card", "hive-bench-20261224t041500z-my-cards-v2-lab-1-as-is-2"],
];

/** Each row is how ~/hive-bench is reached, what sets it so, given an empty folder, and where the benchmarks then really are, as git gives a worktree. */
const REACHED: [how: string, set: (t: TestContext, box: string) => string][] = [
  ["by its own path", (t, box) => (setEnv(t, "HOME", box), path.join(box, "hive-bench"))],
  ["by a link at ~/hive-bench", (t, box) => (setEnv(t, "HOME", path.join(box, "home")), mkdirSync(path.join(box, "home")), symlinkSync(path.join(box, "elsewhere"), path.join(box, "home/hive-bench")), path.join(box, "elsewhere"))],
  ["by a home folder that is a link", (t, box) => (setEnv(t, "HOME", path.join(box, "link")), mkdirSync(path.join(box, "home")), symlinkSync(path.join(box, "home"), path.join(box, "link")), path.join(box, "home/hive-bench"))],
];

for (const [how, set] of REACHED) {
  test(`a card's services are in a Compose project called by its worktree, and those of each trial of a benchmark in one called by the trial, with only what Compose takes in a name, when ~/hive-bench is reached ${how}`, (t) => {
    const box = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
    t.after(() => rmSync(box, { recursive: true }));
    const docker = fakeDocker(t);
    const { services } = parseHiveFile("services:\n  db: {recipe: postgres}\n");
    const benches = set(t, box);
    const folders = PROJECTS.map(([worktree]) => (worktree.startsWith("benches/") ? path.join(benches, worktree.slice("benches/".length)) : path.join(box, worktree)));
    for (const folder of folders) {
      mkdirSync(folder, { recursive: true });
      git(folder, "init", "--quiet");
      servicesFor(folder, services, ["db"]);
    }
    for (const folder of folders) servicesDown(folder);
    const called = (what: string) => docker.calls().filter((call) => call.includes(` ${what} `)).map((call) => /^compose -p (\S+) /.exec(call)?.[1]);
    const projects = PROJECTS.map(([, project]) => project);
    assert.deepEqual([called("up"), called("down")], [projects, projects]);
  });
}

test("the Compose file leaves each host port to Docker, checks each service's health, and starts a service once those it depends on are healthy", () => {
  const { services } = parseHiveFile(EXAMPLE);
  const text = composeFile(services, "/repos/shop", ["127.0.0.1"]);
  const { services: compose } = parse(text);
  assert.deepEqual(Object.keys(compose), ["db", "web"]);
  const { db, web } = compose;
  assert.equal(db.image, "postgres:17");
  assert.deepEqual(db.ports, [{ target: 5432, host_ip: "127.0.0.1" }]);
  assert.deepEqual(db.environment, { POSTGRES_PASSWORD: "postgres" });
  assert.deepEqual(db.healthcheck.test, ["CMD", "pg_isready", "-h", "localhost"]);
  assert.equal(web.image, "node:22");
  assert.deepEqual(web.ports, [{ target: 3000, host_ip: "127.0.0.1" }]);
  assert.equal(web.working_dir, "/app");
  assert.deepEqual(
    web.volumes,
    [
      { type: "bind", source: "/repos/shop", target: "/app" },
      { type: "bind", source: "/repos/shop/.git", target: "/app/.git", read_only: true },
    ],
    "it can write the checkout, but not its .git",
  );
  assert.deepEqual(web.command, ["sh", "-c", "npm run dev"]);
  assert.deepEqual(web.depends_on, { db: { condition: "service_healthy" } });
  assert.deepEqual(web.healthcheck.test.slice(0, 3), ["CMD", "node", "-e"]);
  assert.ok(web.healthcheck.test[3].includes('fetch("http://localhost:3000/")'), web.healthcheck.test[3]);
  assert.equal(web.healthcheck.start_period, "5m");
  for (const one of [db, web]) assert.ok(one.healthcheck.interval && one.healthcheck.timeout && one.healthcheck.retries, "each check has its pace");
  for (const one of [db, web]) assert.deepEqual(one.labels, { "hive.worktree": "/repos/shop" }, "each service is labelled with the checkout it is for");
  assert.deepEqual(serviceLines(services), ["db: postgres 17, port 5432", "web: command, port 3000, health /, depends on db"]);
});

/** Whether the disk that the tests' folders are on takes .GIT for .git, as a Mac's does unless it was set up otherwise. */
function ignoresCapitals(folder: string): boolean {
  return existsSync(path.join(folder, ".GIT"));
}

/** Each row is a checkout, what makes its other spellings of .git, or gives false where this disk can't hold them, and each spelling that is mounted read-only. */
const SPELLED: [what: string, make: (folder: string) => boolean, mounted: string[]][] = [
  [
    "where every spelling of .git in capitals leads to the same file",
    (folder) => {
      // On a disk that minds capitals, as CI's Linux has, a hard link is the same file under another name.
      if (!ignoresCapitals(folder)) for (const name of [".giT", ".gIt", ".gIT", ".Git", ".GiT", ".GIt", ".GIT"]) linkSync(path.join(folder, ".git"), path.join(folder, name));
      return true;
    },
    [".git", ".giT", ".gIt", ".gIT", ".Git", ".GiT", ".GIt", ".GIT"],
  ],
  [
    "with a .GIT that is a file of its own, and no other spelling",
    (folder) => {
      if (ignoresCapitals(folder)) return false;
      writeFileSync(path.join(folder, ".GIT"), "");
      return true;
    },
    [".git"],
  ],
];

for (const [what, make, mounted] of SPELLED) {
  test(`in a checkout ${what}, a command service gets ${mounted.join(", ")} read-only`, (t) => {
    const folder = mkdtempSync(path.join(tmpdir(), "hive-"));
    t.after(() => rmSync(folder, { recursive: true, force: true }));
    writeFileSync(path.join(folder, ".git"), "gitdir: /repos/shop/.git/worktrees/one\n");
    if (!make(folder)) return t.skip("this disk takes .GIT for .git");
    const { services: compose } = parse(composeFile(parseHiveFile(EXAMPLE).services, folder, ["127.0.0.1"]));
    assert.deepEqual(compose.web.volumes, [
      { type: "bind", source: folder, target: "/app" },
      ...mounted.map((name) => ({ type: "bind", source: path.join(folder, name), target: `/app/${name}`, read_only: true })),
    ]);
  });
}

/** Each row is what ~/.hive/address holds, or null where there is no such file, the addresses that each command service's port is published on, while a data service's is on 127.0.0.1 alone, and what is said of why the file's address was left out, or null where nothing is. */
const ADDRESSES: [held: string | null, hosts: string[], why: RegExp | null][] = [
  [null, ["127.0.0.1"], null],
  ["", ["127.0.0.1"], null],
  ["127.0.0.1\n", ["127.0.0.1"], null],
  ["::1\n", ["127.0.0.1", "::1"], null],
  ["100.101.102.103\n", ["127.0.0.1"], /~\/\.hive\/address names 100\.101\.102\.103, which this Mac doesn't have now\. If it is a Tailscale address, see that Tailscale is on\. The services are on 127\.0\.0\.1 alone\./],
  ["not-an-address\n", ["127.0.0.1"], /~\/\.hive\/address holds "not-an-address", which is no IP address\. The services are on 127\.0\.0\.1 alone\./],
];

for (const [held, hosts, why] of ADDRESSES) {
  test(`with ${held === null ? "no ~/.hive/address" : `${JSON.stringify(held)} in ~/.hive/address`}, a database's port is published on 127.0.0.1 alone, and a command's on ${hosts.join(" and ")}`, (t) => {
    const file = path.join(homedir(), ".hive", "address");
    mkdirSync(path.dirname(file), { recursive: true });
    if (held === null) rmSync(file, { force: true });
    else writeFileSync(file, held);
    t.after(() => rmSync(file, { force: true }));
    const addresses = serviceAddresses();
    assert.deepEqual(addresses.hosts, hosts);
    if (why === null) assert.equal(addresses.why, undefined);
    else assert.match(addresses.why ?? "", why);
    const { services: compose } = parse(composeFile(parseHiveFile(EXAMPLE).services, "/repos/shop", addresses.hosts));
    assert.deepEqual(compose.db.ports, [{ target: 5432, host_ip: "127.0.0.1" }], "no other device can reach a data service");
    assert.deepEqual(
      compose.web.ports,
      hosts.map((host) => ({ target: 3000, host_ip: host })),
    );
  });
}

/** A container that Docker published on the tailnet address first, and then on 127.0.0.1, each on a port of its own, as `docker compose ps --format json` says it. */
const PUBLISHED = [
  { Service: "db", Publishers: [{ URL: "::1", TargetPort: 5432, PublishedPort: 56001, Protocol: "tcp" }, { URL: "127.0.0.1", TargetPort: 5432, PublishedPort: 55001, Protocol: "tcp" }] },
  { Service: "web", Publishers: [{ URL: "100.64.0.1", TargetPort: 3000, PublishedPort: 56009, Protocol: "tcp" }, { URL: "127.0.0.1", TargetPort: 3000, PublishedPort: 55009, Protocol: "tcp" }] },
];

/** Each row is how a version of Compose prints its containers: an object a line, or an array. */
const PS_SHAPES: [shape: string, said: string][] = [
  ["an object a line", PUBLISHED.map((one) => JSON.stringify(one)).join("\n")],
  ["an array", JSON.stringify(PUBLISHED)],
];

for (const [shape, said] of PS_SHAPES) {
  test(`the port of each service on 127.0.0.1 is read from docker compose ps as ${shape}, whatever the order of its bindings`, () => {
    const ports = publishedPorts(said);
    assert.equal(ports("db", 5432), 55001);
    assert.equal(ports("web", 3000), 55009);
    assert.equal(ports("cache", 6379), undefined);
    assert.equal(ports("db", 6379), undefined);
    assert.equal(ports("web", 3000, "100.64.0.1"), 56009, "the port on the tailnet address is one of its own");
    assert.equal(ports("db", 5432, "0:0:0:0:0:0:0:1"), 56001, "an address however it is written");
    assert.equal(ports("web", 3000, "::1"), undefined);
  });
}

test("the Compose file runs a command's setup first, sets env over a recipe's own, takes a version, and keeps a $ from Compose, also one in the checkout's path", () => {
  const { services } = parseHiveFile(
    [
      "services:",
      "  db: {recipe: postgres, version: 16, env: {POSTGRES_PASSWORD: secret, POSTGRES_DB: shop}}",
      "  cache: {recipe: redis, version: '7.4'}",
      "  api: {recipe: command, command: node server.js, port: 8080, health: /health, setup: npm ci && npm run migrate, env: {PORT: 8080, HOME_DIR: $HOME}, depends_on: [db, cache]}",
    ].join("\n"),
  );
  const { services: compose } = parse(composeFile(services, "/repos/$shop", ["127.0.0.1"]));
  assert.deepEqual(
    compose.api.volumes.map(({ source }: { source: string }) => source),
    ["/repos/$$shop", "/repos/$$shop/.git"],
  );
  assert.equal(compose.db.image, "postgres:16");
  assert.deepEqual(compose.db.environment, { POSTGRES_PASSWORD: "secret", POSTGRES_DB: "shop" });
  assert.equal(compose.cache.image, "redis:7.4");
  assert.equal(compose.cache.environment, undefined);
  assert.deepEqual(compose.cache.healthcheck.test, ["CMD", "redis-cli", "ping"]);
  assert.deepEqual(compose.cache.ports, [{ target: 6379, host_ip: "127.0.0.1" }]);
  assert.deepEqual(compose.api.command, ["sh", "-c", "npm ci && npm run migrate && node server.js"]);
  assert.deepEqual(compose.api.environment, { PORT: "8080", HOME_DIR: "$$HOME" });
  assert.deepEqual(compose.api.depends_on, { db: { condition: "service_healthy" }, cache: { condition: "service_healthy" } });
  assert.ok(compose.api.healthcheck.test[3].includes('fetch("http://localhost:8080/health")'));
});
