// Starts hive: none
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { parse } from "yaml";
import { readLimitWait } from "../../src/agent/limit-wait.ts";
import type { LimitWait } from "../../src/agent/limit-wait.ts";
import { clock as resetClock } from "../../src/agent/resets.ts";
import { readFactory } from "../../src/factory/factory.ts";
import type { StepServices } from "../../src/factory/factory.ts";
import type { Handoff } from "../../src/card/run-types.ts";
import { cardsShown, runStep } from "../../src/card/step.ts";
import { HiveError } from "../../src/error.ts";
import { fileOf, git } from "../../src/git/git.ts";
import { servicesDown, stackDown } from "../../src/services/services.ts";
import { SERVICES_YAML, answered, clonedRepo, commands, copyOfFactory, event, fakeClaude, fakeDocker, newRun, until, withoutApp } from "../fake-claude.ts";
import { BY_LABEL, NESTED, nested } from "../factory/nested-shared.ts";
import { contentOf, describeTarget, factory, linkTo, settingsIn, timer } from "./step-shared.ts";
import type { Target } from "./step-shared.ts";

/**
 * Each row is the x-services of a step, in a repo with SERVICES_YAML, what
 * ~/.hive/address holds, or null where there is none, the services that come
 * up for it, in hive.yaml's order, the addresses that the app's port is
 * published on, while a data service's is on 127.0.0.1 alone, the file that
 * says where they are, and what the step says of the address, if anything,
 * and the URL of the app on that address that the agent is told of, if any.
 * The fake Docker says each is on ::1 on another port too, which the file
 * never has.
 */
const SERVICES_UP: [wanted: StepServices, address: string | null, names: string[], hosts: string[], file: string, said: RegExp | null, url: string | null][] = [
  ["data", null, ["db", "cache"], ["127.0.0.1"], "DB_HOST=127.0.0.1\nDB_PORT=55001\nCACHE_HOST=127.0.0.1\nCACHE_PORT=55002\n", null, null],
  ["all", "::1\n", ["db", "cache", "web"], ["127.0.0.1", "::1"], "DB_HOST=127.0.0.1\nDB_PORT=55001\nCACHE_HOST=127.0.0.1\nCACHE_PORT=55002\nWEB_HOST=127.0.0.1\nWEB_PORT=55009\n", null, "http://[::1]:56009"],
  [["web"], "100.101.102.103\n", ["db", "web"], ["127.0.0.1"], "DB_HOST=127.0.0.1\nDB_PORT=55001\nWEB_HOST=127.0.0.1\nWEB_PORT=55009\n", /names 100\.101\.102\.103, which this Mac doesn't have now\. If it is a Tailscale address, see that Tailscale is on\. The services are on 127\.0\.0\.1 alone\./, null],
];

/** Puts `address` in ~/.hive/address for the test, or leaves it with none when it is null. */
function holdAddress(t: TestContext, address: string | null): void {
  if (address === null) return;
  const addressFile = path.join(process.env.HOME!, ".hive", "address");
  mkdirSync(path.dirname(addressFile), { recursive: true });
  writeFileSync(addressFile, address);
  t.after(() => rmSync(addressFile, { force: true }));
}

/** A repo's own sandbox settings that would open more of the network than hive does, and the Docker socket. */
const OPEN_NETWORK = JSON.stringify({ sandbox: { network: { allowAllUnixSockets: true, allowLocalBinding: false, allowedDomains: ["*"] } } });

for (const [wanted, address, names, hosts, file, said, url] of SERVICES_UP) {
  test(`a step with x-services ${String(wanted)} and ${address === null ? "no ~/.hive/address" : `${JSON.stringify(address)} in ~/.hive/address`} brings up ${names.join(", ")}, the data on 127.0.0.1 alone and the app on ${hosts.join(" and ")}, in the card's own Compose project before its agent starts, tells the agent where they are on 127.0.0.1${url === null ? "" : ", and where the app is on the tailnet"}, and its commands may reach only this Mac`, async (t) => {
    const { checkout, commitToOrigin } = clonedRepo(t);
    commitToOrigin("hive.yaml", SERVICES_YAML);
    commitToOrigin(".claude/settings.json", OPEN_NETWORK);
    holdAddress(t, address);
    const errors = t.mock.method(console, "error", () => {});
    const docker = fakeDocker(t);
    const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Planned." })]);
    await runStep(factory, { ...factory.steps.plan!, services: wanted }, newRun("A card", checkout));
    const project = `hive-${path.basename(checkout)}`;
    assert.deepEqual(docker.calls()[0], `compose -p ${project} -f - up --wait ${names.join(" ")}`);
    assert.deepEqual(docker.calls()[1], `compose -p ${project} ps --format json`, "the ports are read from every binding, not one");
    const { services } = parse(docker.compose());
    assert.deepEqual(Object.keys(services), ["db", "cache", "web"], "it is the repo's Compose file");
    for (const one of Object.values(services)) assert.deepEqual((one as { labels: object }).labels, { "hive.worktree": checkout });
    assert.deepEqual(services.db.ports, [{ target: 5432, host_ip: "127.0.0.1" }], "no other device can reach a data service");
    assert.deepEqual(services.cache.ports, [{ target: 6379, host_ip: "127.0.0.1" }], "no other device can reach a data service");
    assert.deepEqual(
      services.web.ports,
      hosts.map((host) => ({ target: 3000, host_ip: host })),
    );
    const spoken = errors.mock.calls.map((call) => String(call.arguments[0])).filter((one) => one.includes("~/.hive/address"));
    if (said === null) assert.deepEqual(spoken, []);
    else {
      assert.equal(spoken.length, 1, spoken.join("\n"));
      assert.match(spoken[0]!, said);
    }
    assert.equal(readFileSync(path.join(checkout, ".hive-services.env"), "utf8"), file);
    assert.equal(git(checkout, "status", "--porcelain"), "", "git leaves the file alone");
    const prompt = claude.calls()[0]!.args.find((arg) => arg.startsWith("--append-system-prompt="))!;
    assert.ok(prompt.includes("- db (postgres) at 127.0.0.1:55001\n"), prompt);
    assert.equal(prompt.includes("- cache (redis) at 127.0.0.1:55002"), names.includes("cache"));
    assert.ok(prompt.includes("`.hive-services.env` at the root of the worktree"), prompt);
    assert.ok(prompt.includes("Your commands can connect to these at 127.0.0.1, though to no other host, and `hive test` runs the tests on this Mac with the variables in that file."), prompt);
    if (url === null) assert.ok(!prompt.includes("from any device on this Mac's tailnet") && !prompt.includes("pull request that you open or edit"), prompt);
    else {
      assert.ok(prompt.includes(`- web at ${url}\n`), prompt);
      assert.ok(prompt.includes("Put this URL in any pull request that you open or edit"), prompt);
    }
    assert.equal(existsSync(fileOf(checkout, "hive-services-app.txt")), url !== null, "the panel's note of the app");
    assert.deepEqual(settingsIn(claude.calls()[0]!.args).sandbox.network, { allowLocalBinding: true }, "nothing of the repo's own, such as the Docker socket");
  });
}

/** Each row is what a link at .hive-services.env leads to, and whether it was made before the step, by what runs as the services come up, such as a container's setup, or once they are up, before the next step that needs the same. */
const FILE_LINKS: [to: Target, when: "before the step" | "as the services come up" | "between two steps that need the same services"][] = [
  ["Mine", "before the step"],
  [{ "id": "Mine" }, "before the step"],
  [null, "before the step"],
  ["Mine", "as the services come up"],
  [{ "id": "Mine" }, "as the services come up"],
  [null, "as the services come up"],
  ["Mine", "between two steps that need the same services"],
  [{ "id": "Mine" }, "between two steps that need the same services"],
  [null, "between two steps that need the same services"],
];

for (const [to, when] of FILE_LINKS) {
  test(`a link at .hive-services.env to ${describeTarget(to)}, made ${when}, gives way to hive's own file, and what it led to is as it was`, async (t) => {
    const { checkout, commitToOrigin } = clonedRepo(t);
    commitToOrigin("hive.yaml", SERVICES_YAML);
    const docker = fakeDocker(t);
    const done = answered("s1", { status: "done", handoff: "Planned." });
    fakeClaude(t, [done, done]);
    const step = () => runStep(factory, { ...factory.steps.plan!, services: "data" }, newRun("A card", checkout));
    const file = path.join(checkout, ".hive-services.env");
    if (when === "between two steps that need the same services") {
      await step();
      rmSync(file);
    }
    const target = linkTo(checkout, ".hive-services.env", to);
    if (when === "as the services come up") {
      rmSync(file);
      commands(t, { docker: `case "$*" in *" up "*) ln -s "${target}" "${file}" ;; esac\nPATH="${process.env.PATH}" exec docker "$@"` });
    }
    await step();
    assert.equal(docker.calls().filter((call) => call.includes(" up ")).length, 1, "services that are up already are left as they are");
    assert.ok(lstatSync(file).isFile(), "it is a file, not a link");
    assert.equal(readFileSync(file, "utf8"), "DB_HOST=127.0.0.1\nDB_PORT=55001\nCACHE_HOST=127.0.0.1\nCACHE_PORT=55002\n");
    assert.deepEqual(contentOf(target), to);
  });
}

/** Each row is what became of .hive-services.env between two steps that need the same services, what does that, and what the file holds once the second step has run. */
const FILE_BETWEEN: [what: string, make: (file: string) => void, holds: string][] = [
  ["is gone is written again", (file) => rmSync(file), "DB_HOST=127.0.0.1\nDB_PORT=55001\nCACHE_HOST=127.0.0.1\nCACHE_PORT=55002\n"],
  ["is still a plain file is left as it is, also when it was edited", (file) => writeFileSync(file, "DB_HOST=edited\n"), "DB_HOST=edited\n"],
];

for (const [what, make, holds] of FILE_BETWEEN) {
  test(`a .hive-services.env that ${what}, as the next step that needs the same services starts`, async (t) => {
    const { checkout, commitToOrigin } = clonedRepo(t);
    commitToOrigin("hive.yaml", SERVICES_YAML);
    const docker = fakeDocker(t);
    const done = answered("s1", { status: "done", handoff: "Planned." });
    fakeClaude(t, [done, done]);
    const step = () => runStep(factory, { ...factory.steps.plan!, services: "data" }, newRun("A card", checkout));
    const file = path.join(checkout, ".hive-services.env");
    await step();
    make(file);
    await step();
    assert.equal(docker.calls().filter((call) => call.includes(" up ")).length, 1, "services that are up already are left as they are");
    assert.equal(readFileSync(file, "utf8"), holds);
  });
}

/** Each row is when a folder was made at .hive-services.env, and how often the services were brought up by the time that the step has failed. */
const FOLDERS: [when: "before the step" | "as the services come up" | "between two steps that need the same services", ups: number][] = [
  ["before the step", 0],
  ["as the services come up", 1],
  ["between two steps that need the same services", 1],
];

for (const [when, ups] of FOLDERS) {
  test(`a folder at .hive-services.env, made ${when}, fails the step with what to remove, and is left as it is when the services go down`, async (t) => {
    const { checkout, commitToOrigin } = clonedRepo(t);
    commitToOrigin("hive.yaml", SERVICES_YAML);
    const docker = fakeDocker(t);
    const done = answered("s1", { status: "done", handoff: "Planned." });
    fakeClaude(t, [done, done]);
    const step = () => runStep(factory, { ...factory.steps.plan!, services: "data" }, newRun("A card", checkout));
    const file = path.join(checkout, ".hive-services.env");
    const mine = path.join(file, "mine.txt");
    if (when === "between two steps that need the same services") {
      await step();
      rmSync(file);
    }
    if (when === "as the services come up") commands(t, { docker: `case "$*" in *" up "*) mkdir "${file}" && printf Mine > "${mine}" ;; esac\nPATH="${process.env.PATH}" exec docker "$@"` });
    else {
      mkdirSync(file);
      writeFileSync(mine, "Mine");
    }
    await assert.rejects(step(), (error: Error) => {
      assert.ok(error instanceof HiveError, String(error));
      assert.equal(error.message, `.hive-services.env in ${checkout} is a folder, and hive writes a file there that says where the services are. Remove the folder.`);
      return true;
    });
    assert.equal(docker.calls().filter((call) => call.includes(" up ")).length, ups);
    if (when === "as the services come up") assert.match(docker.calls().at(-1)!, / down -v$/, "what came up is brought down");
    const project = `hive-${path.basename(checkout)}`;
    const before = docker.calls().length;
    servicesDown(checkout);
    assert.equal(stackDown(checkout, { project, worktree: checkout }), null);
    assert.deepEqual(docker.calls().slice(before), [`compose -p ${project} down -v`, `compose -p ${project} down -v`]);
    assert.equal(readFileSync(mine, "utf8"), "Mine");
  });
}

/** Each row is a step of the test factory, its x-services, what ~/.hive/address holds, whether it gives a card beside what it asks, and the line that its hand-off ends with, or null when it ends as the agent gave it, and with the card. */
const APP_LINES: [step: string, wanted: StepServices, address: string | null, gives: boolean, line: string | null][] = [
  ["review", "all", "::1\n", false, "Running on the tailnet: web at http://[::1]:56009"],
  ["review", "all", "::1\n", true, "Running on the tailnet: web at http://[::1]:56009"],
  ["review", "all", null, false, null],
  ["review", "data", "::1\n", false, null],
  ["plan", "all", "::1\n", false, null],
];

for (const [step, wanted, address, gives, line] of APP_LINES) {
  test(`the hand-off of ${step}, with x-services ${String(wanted)} and ${address === null ? "no ~/.hive/address" : "a tailnet address"}${gives ? ", which gives a card," : ""} ${line === null ? "says nothing of the app" : "ends with where the app is on the tailnet"}`, async (t) => {
    const { checkout, commitToOrigin } = clonedRepo(t);
    commitToOrigin("hive.yaml", SERVICES_YAML);
    holdAddress(t, address);
    fakeDocker(t);
    fakeClaude(t, [answered("s1", { status: gives ? "needs-human" : "done", handoff: "Looked at it.\n", ...(gives && { cards: [timer] }) })]);
    const run = { ...newRun("A card", checkout), handoffs: step === "plan" ? [] : [{ step: "build", text: "Built.", next: "review", session: "s0", answers: [] }] };
    const ended = await runStep(factory, { ...factory.steps[step]!, services: wanted, ...(gives && { card: "Flow/research" }) }, run);
    const own = `Looked at it.${gives ? cardsShown([timer], "Flow/research") : ""}`;
    assert.equal(ended.text, line === null ? own : `${own}\n\n${line}`);
  });
}

/** Each row is a step's x-services that can't be had, what docker fails with, if it is asked, what the step fails with, whether what came up is brought down, and the step's x-without-app, if it has one. */
const NO_SERVICES: [what: string, wanted: StepServices, fails: { when: string; says: string } | undefined, error: RegExp, downs: boolean, withoutApp?: string][] = [
  ["names a service the repo doesn't have", ["db", "queue"], undefined, /needs the service queue, which the repo's hive\.yaml doesn't name\. It names only db, cache, web\./, false],
  ["has a stack that doesn't come up healthy", "data", { when: " up ", says: "container db is unhealthy" }, /The services db, cache didn't come up healthy:\ncontainer db is unhealthy/, true],
  ["has x-without-app and misspells its one service", ["wbe"], undefined, /needs the service wbe, which the repo's hive\.yaml doesn't name\. It names only db, cache, web\./, false, "build"],
];

for (const [what, wanted, fails, error, downs, stage] of NO_SERVICES) {
  test(`a step that ${what} fails with why before its agent starts, and leaves nothing up`, async (t) => {
    const { checkout, commitToOrigin } = clonedRepo(t);
    commitToOrigin("hive.yaml", SERVICES_YAML);
    const docker = fakeDocker(t, fails);
    const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Planned." })]);
    const step = { ...factory.steps.plan!, services: wanted, ...(stage !== undefined && { withoutApp: { stage, way: { step: stage } } }) };
    await assert.rejects(runStep(factory, step, newRun("A card", checkout)), error);
    assert.equal(claude.calls().length, 0);
    assert.equal(docker.calls().at(-1), downs ? `compose -p hive-${path.basename(checkout)} down -v` : undefined);
    assert.equal(existsSync(path.join(checkout, ".hive-services.env")), false);
  });
}

/** Each row is what the repo's hive.yaml has, and the step that runs, of the test factory. */
const NO_DOCKER: [what: string, yaml: string | null, step: string][] = [
  ["a repo with no services, at a step that wants data", null, "build"],
  ["a repo with services, at a step that wants none", SERVICES_YAML, "plan"],
];

for (const [what, yaml, step] of NO_DOCKER) {
  test(`in ${what}, a step runs no docker, has no word of services, and its commands may reach no host`, async (t) => {
    const { checkout, commitToOrigin } = clonedRepo(t);
    if (yaml !== null) commitToOrigin("hive.yaml", yaml);
    commitToOrigin(".claude/settings.json", OPEN_NETWORK);
    const docker = fakeDocker(t, { when: "", says: "Docker isn't running" });
    const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Done." })]);
    await runStep(factory, factory.steps[step]!, newRun("A card", checkout));
    assert.equal(docker.wasAsked(), false);
    assert.equal(existsSync(path.join(checkout, ".hive-services.env")), false);
    const prompt = claude.calls()[0]!.args.find((arg) => arg.startsWith("--append-system-prompt="))!;
    assert.ok(!prompt.includes("The repo's services"), prompt);
    assert.equal("network" in settingsIn(claude.calls()[0]!.args).sandbox, false);
  });
}

const SKIPPED: Handoff = { step: "qa", text: "hive skipped qa: none of the services that it would bring up runs a command, so there is no app to try.", next: "pr", needsHuman: false, skipped: true, answers: [] };

/** Each row is what the repo's hive.yaml has, the x-services of qa, which has x-without-app, and what docker is asked to bring up, or null when hive skips the step. */
const WITHOUT_APP: [what: string, yaml: string | null, wanted: StepServices, ups: string | null][] = [
  ["a repo with no services", null, "all", null],
  ["a repo that names only a postgres service", "services:\n  db: { recipe: postgres }\n", "all", null],
  ["a repo that names an app, at a step that wants only data", SERVICES_YAML, "data", null],
  ["a repo that names an app, at a step that wants all", SERVICES_YAML, "all", "db cache web"],
  ["a repo that names an app, at a step that names it", SERVICES_YAML, ["web"], "db web"],
];

for (const [what, yaml, wanted, ups] of WITHOUT_APP) {
  test(`in ${what}, a step with x-without-app ${ups === null ? "is skipped: no agent runs and Docker isn't asked" : "runs its agent, which isn't told that the step ran when it was skipped before"}`, async (t) => {
    const { checkout, commitToOrigin } = clonedRepo(t);
    if (yaml !== null) commitToOrigin("hive.yaml", yaml);
    const docker = fakeDocker(t);
    const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Tried it.", next: "build" })]);
    const its = readFactory(withoutApp(t));
    const handoff = await runStep(its, { ...its.steps.qa!, services: wanted }, { ...newRun("A card", checkout), handoffs: [SKIPPED] });
    if (ups === null) {
      assert.deepEqual(handoff, SKIPPED);
      assert.deepEqual([docker.wasAsked(), claude.calls()], [false, []]);
      return;
    }
    assert.deepEqual([handoff.text, handoff.next, handoff.session, handoff.skipped], ["Tried it.", "build", "s1", undefined]);
    assert.ok(docker.calls()[0]!.endsWith(` up --wait ${ups}`), docker.calls()[0]);
    assert.doesNotMatch(claude.calls()[0]!.message, /This step has run/);
  });
}

const TO_SHIP = BY_LABEL.replace("prompt: Triage it.,", "prompt: Triage it., x-without-app: ship,");
/** Each row is a blueprint with steps inside a step, the step of it that has x-without-app, the card's labels, and the step that it goes on to. */
const SKIPPED_NESTED: [what: string, blueprint: string, name: string, labels: string[], step: string][] = [
  ["whose x-without-app names a step with steps inside it", TO_SHIP, "triage", [], "plan"],
  ["whose x-without-app names a step with steps inside it", TO_SHIP, "triage", ["Flow/fast"], "fast"],
  ["inside a step, whose x-without-app names one beside it", NESTED.replace("prompt: Build it.,", "prompt: Build it., x-without-app: check,"), "build", [], "check"],
];
for (const [what, blueprint, name, labels, step] of SKIPPED_NESTED) {
  test(`a skipped step ${what} goes to ${step} there, for a card with ${labels.join() || "no labels"}`, async (t) => {
    const { checkout } = clonedRepo(t);
    const claude = fakeClaude(t, []);
    const its = readFactory(nested(copyOfFactory(t), blueprint));
    const { next, skipped } = await runStep(its, its.steps[name]!, { ...newRun("A card", checkout), labels });
    assert.deepEqual([next, skipped, claude.calls().length], [step, true, 0]);
  });
}

/** An event that Claude Code's retry watchdog prints before a retry, with the usage limit that it waits for, if any. */
const retry = (usage?: object) => JSON.stringify({ type: "system", subtype: "api_retry", attempt: 1, max_retries: 10, retry_delay_ms: 60_000, error: "rate_limit", ...(usage === undefined ? {} : { usage_limit: usage }) });
/** When the weekly limit resets in LIMIT_RETRIES, in Unix seconds: in three days. */
const WEEKLY_RESETS = Math.floor(Date.now() / 1000) + 3 * 24 * 3600;
const WEEK_LIMIT = { resets_at: WEEKLY_RESETS, rate_limit_type: "seven_day" };
/** Each row is what the session prints before it waits for the test, and whether that is a wait for a usage limit. */
const LIMIT_RETRIES: [what: string, retries: string[], waits: boolean][] = [
  ["an api_retry with a usage_limit", [retry(WEEK_LIMIT)], true],
  ["the same api_retry twice", [retry(WEEK_LIMIT), retry(WEEK_LIMIT)], true],
  ["an api_retry with no usage_limit", [retry()], false],
];

for (const [what, retries, waits] of LIMIT_RETRIES) {
  test(`a session that prints ${what} ${waits ? "notes one wait for the limit, says so once, and clears it when it goes on" : "notes no wait and says nothing of it"}`, async (t) => {
    const { checkout } = clonedRepo(t);
    const bin = commands(t, {});
    const [go, printed] = [path.join(bin, "go"), path.join(bin, "printed")];
    const said = event("assistant", { type: "text", text: "Going on." }).trim();
    commands(t, {
      claude: [
        "cat > /dev/null",
        ...retries.map((line) => `echo '${line}'`),
        `touch "${printed}"`,
        `while [ ! -e "${go}" ]; do sleep 0.05; done`,
        `echo '${said}'`,
        `echo '${answered("s1", { status: "done", handoff: "Built.", next: "review" })}'`,
      ].join("\n"),
    });
    const doing: string[] = [];
    const waited: LimitWait[] = [];
    const ran = runStep(factory, factory.steps.build!, newRun("A card", checkout), { doing: (text) => doing.push(text), waiting: (wait) => waited.push(wait) });
    const resets = new Date(Math.round(WEEKLY_RESETS / 60) * 60_000);
    const line = `waits for the weekly limit, until ${resetClock(resets, new Date())}`;
    if (waits) await until("the wait is noted", () => readLimitWait(checkout) !== null);
    else {
      await until("the session has printed its retry", () => existsSync(printed));
      await sleep(300); // For hive to read it.
    }
    const wait = readLimitWait(checkout);
    assert.deepEqual(wait === null ? null : { limit: wait.limit, resets: wait.resets }, waits ? { limit: "weekly", resets } : null);
    assert.deepEqual(doing, waits ? [line] : []);
    writeFileSync(go, "");
    await ran;
    assert.equal(readLimitWait(checkout), null, "the note is gone once the session goes on");
    assert.deepEqual(doing, waits ? [line, "Going on."] : ["Going on."]);
    assert.deepEqual(waited, waits ? [{ limit: "weekly", resets }] : []);
  });
}
