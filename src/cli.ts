#!/usr/bin/env node
// The command line: parses the command and dispatches it to a function of its
// group's file in src/cli/, which calls the engine and prints what it gives
// back.

import { inspect } from "node:util";
import { CARRY_ON } from "./card/detach.ts";
import { HiveError } from "./error.ts";
import { expanded } from "./factory/expand.ts";
import { graphOf, mermaid, readFactory } from "./factory/factory.ts";
import { pair, sendTest, unpair } from "./notify/run.ts";
import { listSpaces } from "./space/space.ts";
import { wrongWith } from "./git/worktree.ts";
import { benchAdd, benchRun, benchShow } from "./cli/bench.ts";
import { answer, carryOn, doNamed, follow, log, missed, outliving, resume, run, start, stop, take, watch, watching } from "./cli/cards.ts";
import { design, designCard, designSaved } from "./cli/design.ts";
import { expandedText, factoriesText, fetchImports, show } from "./cli/factories.ts";
import { mcpAllow, mcpForget, mcpHeaders, mcpServe, mcpText } from "./cli/mcp.ts";
import { cardCheckout, checkout, complain, fail, say, tellWatch } from "./cli/out.ts";
import { addDispatcher, addNotifier, addRemote, addWatches, addWorker, dispatcher, dispatcherCancel, dispatcherPurge, machinePrice, machinePrices, machineSwitch, machineTier, paired, removeKind, removeWatches, remote, runNotifier, runNotifierChat, switchThreads, unpaired, worker } from "./cli/install.ts";
import { rent, rentDown, rentIdle, rentLevel, rentProfile, rentProfileMake, rentReset, rentSet, rentShards, rentSpike, rentUp, rentUsage } from "./cli/rent.ts";
import { secretRemove, secretSet, secretStands } from "./cli/secret.ts";
import { spaceFactory, spaceNew, spaceRemove, spaceRename, spaceRepo, spaceSetDesign } from "./cli/space.ts";
import { compute, runTests, testChanged } from "./cli/tests.ts";
import { USAGE } from "./cli/usage.ts";
import { nodeFits, oldNode } from "./node.ts";

// Before anything else, so that no command runs on a Node that hive can't run on.
if (!nodeFits(process.versions.node)) {
  complain(oldNode(process.versions.node, process.execPath));
  process.exit(1);
}

process.on("uncaughtException", crash); // Such as one thrown in a callback, which the catch below doesn't get.

const [command, ...args] = process.argv.slice(2);
try {
  if (command !== "space" && command !== "secret" && !(command === "log" && args[0] === "--missed") && !(command === "rent" && (args[0] === "profile" || args[0] === "spike" || args[0] === "idle" || args[0] === "set" || args[0] === "reset" || (args[0] === "shards" && args.length <= 2))) && args.some((arg) => arg.trim() === "")) fail(USAGE, 2); // hive space, hive secret, hive log --missed, hive rent profile, hive rent idle, hive rent set, hive rent reset and hive rent shards with one word say themselves what is wrong with an empty name, day, time or other word, and hive rent spike ends with 1 for any argument.
  else if (command === "show" && args.length === 1) say(await show(readFactory(expanded(args[0]!))));
  else if (command === "show" && args.length === 2 && args[1] === "--mermaid") say(mermaid(graphOf(readFactory(expanded(args[0]!)))));
  else if (command === "expand" && args.length === 1) say(expandedText(args[0]!));
  else if (command === "mcp" && args[0] === "allow") args.length === 3 ? say(mcpAllow(args[1]!, args[2]!)) : fail(USAGE, 2); // Before the last one of these, which would take allow for a factory, as it would forget, serve and headers.
  else if (command === "mcp" && args[0] === "forget") args.length === 3 ? say(mcpForget(args[1]!, args[2]!)) : fail(USAGE, 2);
  else if (command === "mcp" && args[0] === "serve") args.length === 2 ? (process.exitCode = await mcpServe(args[1]!)) : fail(USAGE, 2);
  else if (command === "mcp" && args[0] === "headers") args.length === 2 ? say(await mcpHeaders(args[1]!)) : fail(USAGE, 2);
  else if (command === "mcp" && args.length === 1) say(mcpText(args[0]!));
  else if (command === "secret" && args[0] === "set") await (args.length === 2 ? secretSet(args[1]!) : fail(USAGE, 2)); // Before the last one of these, which would take set for a secret's name, as it would rm.
  else if (command === "secret" && args[0] === "rm") await (args.length === 2 ? secretRemove(args[1]!) : fail(USAGE, 2));
  else if (command === "secret" && args.length === 1) await secretStands(args[0]!);
  else if (command === "factories" && args.length === 0) say(factoriesText(listSpaces()));
  else if (command === "factories" && args.length === 1 && args[0] === "--json") say(JSON.stringify({ spaces: listSpaces() }, null, 2));
  else if (command === "imports" && args.length === 1) fetchImports(args[0]!);
  else if (command === "space" && args[0] === "new") spaceNew(args.slice(1));
  else if (command === "space" && args[0] === "factory") spaceFactory(args.slice(1));
  else if (command === "space" && args[0] === "design") spaceSetDesign(args.slice(1));
  else if (command === "space" && args[0] === "repo") spaceRepo(args.slice(1));
  else if (command === "space" && args[0] === "rename") await spaceRename(args.slice(1));
  else if (command === "space" && args[0] === "remove") spaceRemove(args.slice(1));
  else if (command === "run" && args[0] === "--repo") await (args.length === 3 ? run(args[2]!, args[1]!) : fail(USAGE, 2)); // Before the next two, which would take --repo for a card or a factory.
  else if (command === "run" && args.length === 1) await run(args[0]!);
  else if (command === "run" && args.length === 2) await outliving(() => start(args[0]!, args[1]!));
  else if (command === "run" && args[2] === "--from" && (args.length === 4 || (args.length === 6 && args[4] === "--imports"))) await outliving(() => start(args[0]!, args[1]!, undefined, args[3]!, null, args[5]));
  else if (command === "answer" && args.length > 0) await outliving(() => answer(args.join(" ")), cardCheckout);
  else if (command === "resume" && args.length === 0) await outliving(resume, cardCheckout);
  else if (command === "take" && args.length === 0) await take();
  else if (command === "stop" && args.length === 0) await stop();
  else if (command === "follow" && args.length === 0) await follow();
  else if (command === "test" && args.includes("--changed") && args.length > 1) fail("hive test --changed picks the areas itself, so it takes nothing else. Run hive test --changed, or hive test with the names of areas.", 2);
  else if (command === "test" && args[0] === "--changed") process.exitCode = await testChanged(checkout());
  else if (command === "test") process.exitCode = await runTests(checkout(), [...new Set(args)]);
  else if (command === "dispatcher" && args[0] === "purge" && (args.length === 1 || (args.length === 2 && args[1] === "--waiting"))) await dispatcherPurge(args[1] === "--waiting");
  else if (command === "dispatcher" && args[0] === "cancel" && args.length === 2 && /^\d+$/.test(args[1]!)) await dispatcherCancel(args[1]!);
  else if (command === "dispatcher" && args.length === 0) await dispatcher();
  else if (command === "worker" && (args.length === 1 || args.length === 2)) await worker(args[0]!, args[1]);
  else if (command === "install" && args[0] === "worker" && (args.length === 2 || args.length === 3)) await addWorker(args[1]!, args[2]);
  else if (command === "install" && args[0] === "dispatcher" && args.length === 1) await addDispatcher();
  else if (command === "install" && args[0] === "notifier" && args.length === 1) await addNotifier();
  else if (command === "install" && args[0] === "remote" && args.length === 1) await addRemote();
  else if (command === "uninstall" && (args[0] === "worker" || args[0] === "dispatcher" || args[0] === "notifier" || args[0] === "remote") && args.length === 1) await removeKind(args[0]);
  else if (command === "machine" && (args[0] === "off" || args[0] === "on") && args.length === 2) await machineSwitch(args[1]!, args[0] === "off");
  else if (command === "machine" && args[0] === "tier" && args.length === 3) await machineTier(args[1]!, args[2]!);
  else if (command === "machine" && args[0] === "price" && args.length === 1) await machinePrices();
  else if (command === "machine" && args[0] === "price" && args.length === 3) await machinePrice(args[1]!, args[2]!);
  else if (command === "rent" && args.length === 0) await rent();
  else if (command === "rent" && args[0] === "up" && args.length <= 2) await rentUp(args[1]);
  else if (command === "rent" && args[0] === "down" && args.length === 2) await rentDown(args[1]!);
  else if (command === "rent" && args[0] === "level" && args.length <= 2 && args[1] !== "--for") await rentLevel(args[1]);
  else if (command === "rent" && args[0] === "level" && args.length === 4 && args[2] === "--for") await rentLevel(args[1], args[3]);
  else if (command === "rent" && args[0] === "set" && (args.length === 1 || args.length === 4)) await rentSet(args[1], args[2], args[3]);
  else if (command === "rent" && args[0] === "reset" && (args.length === 2 || args.length === 3)) await rentReset(args[1]!, args[2]);
  else if (command === "rent" && args[0] === "idle" && args.length <= 2) await rentIdle(args[1]);
  else if (command === "rent" && args[0] === "spike") await (args.length === 1 ? rentSpike() : fail(USAGE));
  else if (command === "rent" && args[0] === "shards") await rentShards(args.slice(1));
  else if (command === "rent" && args[0] === "profile" && (args.includes("--make") || args.includes("--yes"))) await (["--make", "--make --yes"].includes(args.slice(1).sort().join(" ")) ? rentProfileMake(args.includes("--yes")) : fail(USAGE, 2)); // Before the next one, which would take either for a profile's name.
  else if (command === "rent" && args[0] === "profile" && args.length <= 2) await rentProfile(args[1]);
  else if (command === "rent" && args[0] === "usage" && args.length === 1) rentUsage();
  else if (command === "notifier" && args.length === 0) await runNotifier();
  else if (command === "notifier" && args.length === 1 && args[0] === "pair") say(paired(await pair()));
  else if (command === "notifier" && args.length === 1 && args[0] === "unpair") say(unpaired(await unpair()));
  else if (command === "notifier" && args.length === 1 && args[0] === "test") say(`The test message was sent to the chat ${await sendTest()}.`);
  else if (command === "notifier" && args.length === 2 && args[0] === "threads" && args[1] === "on") await switchThreads();
  else if (command === "notifier" && args[0] === "chat" && args.length === 2 && /^\d+-\d+$/.test(args[1]!)) await runNotifierChat(args[1]!);
  else if (command === "remote" && args.length === 0) await remote();
  else if (command === "install" && args[0] === "watch" && args.length > 1) addWatches(args.slice(1));
  else if (command === "uninstall" && args[0] === "watch") removeWatches(args.slice(1));
  else if (command === "do" && args[0] === "--repo") await (args.length === 3 ? doNamed(args[2]!, args[1]!) : fail(USAGE, 2)); // Before the next one, which would take --repo for a routine.
  else if (command === "do" && args.length <= 1) await doNamed(args[0]);
  else if (command === "compute" && args.length === 0) say(compute());
  else if (command === "log" && args[0] === "--repo") args.length === 2 ? say(await log(args[1]!)) : fail(USAGE, 2);
  else if (command === "log" && args[0] === "--missed") args.length <= 3 ? say(missed(args[1], args[2])) : fail(USAGE, 2);
  else if (command === "log" && args.length === 0) say(await log());
  else if (command === "watch" && args.length === 0) await watch();
  else if (command === "watching" && args.length === 0) say(watching());
  else if (command === "design" && args.length === 0) say(design());
  else if (command === "design" && args[0] === "saved" && args.length === 2) say(designSaved(args[1]!));
  else if (command === "design" && args[0] === "card" && args[1] === "--repo") args.length === 4 ? say(await designCard(args[3]!, args[2]!)) : fail(USAGE, 2); // Before the next one, which would take --repo for an issue.
  else if (command === "design" && args[0] === "card" && args.length === 2) say(await designCard(args[1]!));
  else if (command === "bench" && args[0] === "add" && args.length === 3) say(await benchAdd(args[1]!, args[2]!));
  else if (command === "bench" && args[0] === "show") benchShow(args.slice(1)); // Before the next one, which would take show for a suite's folder.
  else if (command === "bench" && args[0] !== "add") await benchRun(args);
  else if (command === CARRY_ON && args.length === 0) await carryOn();
  else fail(USAGE, 2);
} catch (error) {
  if (!(error instanceof HiveError)) crash(error);
  fail(error.message);
}

/** Ends hive at once on an error that it doesn't expect, as node would, but with what it prints made safe. */
function crash(error: unknown): never {
  complain(inspect(error));
  tellWatch(wrongWith(error));
  process.exit(1);
}
