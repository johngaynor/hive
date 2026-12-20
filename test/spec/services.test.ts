import assert from "node:assert/strict";
import { test } from "node:test";
import { parse } from "yaml";
import { parseHiveFile } from "../../src/spec/commands.ts";
import { RECIPES, composeFile, isData, serviceLines } from "../../src/spec/services.ts";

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

test("the Compose file leaves each host port to Docker, checks each service's health, and starts a service once those it depends on are healthy", () => {
  const { services } = parseHiveFile(EXAMPLE);
  const text = composeFile(services, "/repos/shop");
  assert.match(text, /- "5432"\n/, "the port is written as text, so Compose can't take it for anything else");
  const { services: compose } = parse(text);
  assert.deepEqual(Object.keys(compose), ["db", "web"]);
  const { db, web } = compose;
  assert.equal(db.image, "postgres:17");
  assert.deepEqual(db.ports, ["5432"]);
  assert.deepEqual(db.environment, { POSTGRES_PASSWORD: "postgres" });
  assert.deepEqual(db.healthcheck.test, ["CMD", "pg_isready", "-h", "localhost"]);
  assert.equal(web.image, "node:22");
  assert.deepEqual(web.ports, ["3000"]);
  assert.equal(web.working_dir, "/app");
  assert.deepEqual(web.volumes, [{ type: "bind", source: "/repos/shop", target: "/app" }]);
  assert.deepEqual(web.command, ["sh", "-c", "npm run dev"]);
  assert.deepEqual(web.depends_on, { db: { condition: "service_healthy" } });
  assert.deepEqual(web.healthcheck.test.slice(0, 3), ["CMD", "node", "-e"]);
  assert.ok(web.healthcheck.test[3].includes('fetch("http://localhost:3000/")'), web.healthcheck.test[3]);
  assert.equal(web.healthcheck.start_period, "5m");
  for (const one of [db, web]) assert.ok(one.healthcheck.interval && one.healthcheck.timeout && one.healthcheck.retries, "each check has its pace");
  for (const one of [db, web]) assert.deepEqual(one.labels, { "hive.worktree": "/repos/shop" }, "each service is labelled with the checkout it is for");
  assert.deepEqual(serviceLines(services), ["db: postgres 17, port 5432", "web: command, port 3000, health /, depends on db"]);
});

test("the Compose file runs a command's setup first, sets env over a recipe's own, takes a version, and keeps a $ from Compose", () => {
  const { services } = parseHiveFile(
    [
      "services:",
      "  db: {recipe: postgres, version: 16, env: {POSTGRES_PASSWORD: secret, POSTGRES_DB: shop}}",
      "  cache: {recipe: redis, version: '7.4'}",
      "  api: {recipe: command, command: node server.js, port: 8080, health: /health, setup: npm ci && npm run migrate, env: {PORT: 8080, HOME_DIR: $HOME}, depends_on: [db, cache]}",
    ].join("\n"),
  );
  const { services: compose } = parse(composeFile(services, "/repos/shop"));
  assert.equal(compose.db.image, "postgres:16");
  assert.deepEqual(compose.db.environment, { POSTGRES_PASSWORD: "secret", POSTGRES_DB: "shop" });
  assert.equal(compose.cache.image, "redis:7.4");
  assert.equal(compose.cache.environment, undefined);
  assert.deepEqual(compose.cache.healthcheck.test, ["CMD", "redis-cli", "ping"]);
  assert.deepEqual(compose.cache.ports, ["6379"]);
  assert.deepEqual(compose.api.command, ["sh", "-c", "npm ci && npm run migrate && node server.js"]);
  assert.deepEqual(compose.api.environment, { PORT: "8080", HOME_DIR: "$$HOME" });
  assert.deepEqual(compose.api.depends_on, { db: { condition: "service_healthy" }, cache: { condition: "service_healthy" } });
  assert.ok(compose.api.healthcheck.test[3].includes('fetch("http://localhost:8080/health")'));
});
