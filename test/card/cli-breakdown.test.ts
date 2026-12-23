// Starts hive: run, answer, resume, watch
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { git } from "../../src/git/git.ts";
import { newWatch, pass } from "../../src/watch/watch.ts";
import { didOf, ghIssue, until } from "../fake-claude.ts";
import { CLI, FACTORY, cardsIn, hive, leftSliced, stops, twoSlices } from "../fake-cli.ts";
import "../leftovers.ts";

test("a card of more than one slice is broken down without asking, and goes once all its sub-issues are made", async (t) => {
  const { gh, claude, checkout, folder, folderOf, orders, csv, filters, link, made } = twoSlices(t);
  gh.answers = [ghIssue(orders), ghIssue(orders), made(csv), new Error("No access."), ghIssue({ ...orders, subIssues: [csv] }), made(filters), "{}", ghIssue({ ...csv, parent: orders }), new Error("It is down.")];
  const failed = hive(checkout, "run", FACTORY, link(12));
  assert.equal(failed.status, 1);
  assert.match(failed.stdout, /It is more than one slice\./);
  assert.match(failed.stderr, /couldn't make the sub-issue Keep the filters: No access\./);
  assert.ok(failed.stderr.includes(`Made so far:\n- #13 Download a CSV, ${link(13)}\n`), failed.stderr);
  assert.ok(failed.stderr.endsWith(`:\n  cd "${folder}"\n  node ${CLI} resume\n  node ${CLI} answer "<what to do instead>"\n`), failed.stderr);

  writeFileSync(path.join(folder, "notes.txt"), "Mine");
  const kept = hive(folder, "resume");
  assert.equal(kept.status, 0, kept.stderr);
  assert.ok(kept.stdout.includes(`Nothing blocks:\n- #13 Download a CSV, ${link(13)}\n  It has started.\n\nBlocked:\n- #14 Keep the filters, ${link(14)}\n  It waits for #13 Download a CSV.`), kept.stdout);
  assert.match(kept.stdout, /worktree is still there, since it has changes that aren't committed\./);
  assert.ok(existsSync(folder));
  await stops(folderOf("13-download-a-csv"));

  rmSync(path.join(folder, "notes.txt"));
  const { status, stdout, stderr } = hive(folder, "resume");
  assert.equal(status, 0, stderr);
  assert.ok(stdout.includes(`Every sub-issue is made:\n- #13 Download a CSV, ${link(13)}\n- #14 Keep the filters, ${link(14)}\n`), stdout);
  assert.ok(stdout.endsWith("worktree and branch are gone.\n"), stdout);
  assert.equal(existsSync(folder), false);
  assert.equal(git(checkout, "branch", "--format=%(refname:short)"), "card/13-download-a-csv\nmain");
  assert.deepEqual([claude.calls().length, gh.calls().length], [2, 8], "no step runs again, nothing is made or started twice, and once all are the tracker isn't asked");
});

test("a sub-issue that hive resume starts gets a copy of the files that were saved for the card it is a part of, and not of the repo's designs", async (t) => {
  const { gh, checkout, folder, folderOf, orders, csv, filters, link, made } = twoSlices(t);
  gh.answers = [ghIssue(orders), ghIssue(orders), made(csv), new Error("No access."), ghIssue({ ...orders, subIssues: [csv] }), made(filters), "{}", ghIssue({ ...csv, parent: orders }), new Error("It is down.")];
  assert.equal(hive(checkout, "run", FACTORY, link(12)).status, 1);
  for (const file of ["project/A.dc.html", "prototypes/x.html"]) {
    mkdirSync(path.dirname(path.join(folder, ".hive-design", file)), { recursive: true });
    writeFileSync(path.join(folder, ".hive-design", file), `<html>${file}</html>`);
  }

  const { status, stderr } = hive(folder, "resume");
  assert.equal(status, 0, stderr);
  const sub = folderOf("13-download-a-csv");
  await stops(sub);
  assert.equal(readFileSync(path.join(sub, ".hive-design/project/A.dc.html"), "utf8"), "<html>project/A.dc.html</html>");
  assert.equal(existsSync(path.join(sub, ".hive-design/prototypes")), false, "the repo's designs aren't kept");
  assert.equal(git(sub, "status", "--porcelain", "--untracked-files=all"), "");
});

test("a card that can't be broken down goes back to its step with an answer", (t) => {
  const { gh, claude, checkout, folder, orders, link } = twoSlices(t);
  gh.answers = [ghIssue(orders), ghIssue(orders), new Error("No access.")];
  assert.doesNotMatch(hive(checkout, "run", FACTORY, link(12)).stderr, /Made so far/);
  hive(folder, "answer", "Do it in one piece.");
  assert.match(claude.calls()[1]!.message, /\*\*The human answered:\*\* Do it in one piece\./);
});

test("a card that goes back to its step after a breakdown that failed gets each of its new slices made, and hive says which old ones to close", async (t) => {
  const { gh, checkout, folder, folderOf, orders, csv, filters, link, made } = twoSlices(t, { times: 2 });
  const again = { ...csv, number: 15 };
  gh.answers = [ghIssue(orders), ghIssue(orders), made(csv), new Error("No access."), ghIssue({ ...orders, subIssues: [csv] }), made(again), made(filters), "{}", ghIssue({ ...again, parent: orders })];
  hive(checkout, "run", FACTORY, link(12));
  const { status, stdout, stderr } = hive(folder, "answer", "Cut it in another way.");
  assert.equal(status, 0, stderr);
  await stops(folderOf("15-download-a-csv"));
  assert.deepEqual(cardsIn(checkout), ["15-download-a-csv"], "an old one isn't started");
  assert.ok(
    stdout.includes(`Closed so far: 0 of 2.

Nothing blocks:
- #15 Download a CSV, ${link(15)}
  It has started.

Blocked:
- #14 Keep the filters, ${link(14)}
  It waits for #15 Download a CSV.

Left from before the card was sent back, and still open. Close each one, or it looks like a card to start:
- #13 Download a CSV, ${link(13)}
`),
    stdout,
  );
});

test("the watch prints the sub-issues that it broke a card down into, which of them it started, and what the others wait for", async (t) => {
  const { gh, checkout, folder, orders, csv, filters, link, made, noPull } = leftSliced(t);
  const first = ghIssue({ ...csv, parent: orders }); // It is read as a card, and then for who wrote it.
  gh.answers = [noPull, ghIssue(orders), made(csv), made(filters), "{}", first, first, noPull];
  const watching = spawn(process.execPath, [CLI, "watch"], { cwd: checkout, stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => watching.kill("SIGKILL")); // A watch that is left running would keep the tests from ending.
  let printed = "";
  watching.stdout.setEncoding("utf8").on("data", (text) => (printed += text));
  await until("the watch has broken the card down, and lists what it started", () => /was broken down[^]*plan asks you: /.test(printed));
  watching.kill("SIGINT");
  await once(watching, "exit", { signal: AbortSignal.timeout(10_000) });
  const own = path.join(`${checkout}-worktrees`, "13-download-a-csv");
  assert.ok(printed.includes(`\n#13 has started, since #12 was broken down and nothing blocks it. It runs in ${own}, on the branch card/13-download-a-csv, through the factory in ${FACTORY}.\n`), printed);
  const stands = `
12-export-orders was broken down.

#12 Export orders is broken down into sub-issues, so hive runs those as cards, and never the issue itself. Closed so far: 0 of 2.

Nothing blocks:
- #13 Download a CSV, ${link(13)}
  It has started.

Blocked:
- #14 Keep the filters, ${link(14)}
  It waits for #13 Download a CSV.

This card's own worktree and branch are gone.
`;
  assert.ok(printed.includes(stands), printed);
  assert.ok(!printed.includes("<link>"), "nothing is left for the human to start");
  assert.equal(existsSync(folder), false);
});

test("when the watch can't finish breaking a card down, it lists the card with why, and hive resume makes only the rest", async (t) => {
  const { gh, checkout, folder, folderOf, orders, csv, filters, made, noPull } = leftSliced(t);
  gh.answers = [noPull, ghIssue(orders), made(csv), new Error("No access."), noPull, ghIssue({ ...orders, subIssues: [csv] }), made(filters), "{}", ghIssue({ ...csv, parent: orders })];
  const watch = newWatch(checkout);
  await pass(watch);
  await Promise.all(watch.working.values());
  const [status] = await pass(watch);
  assert.match(status!.text, /^its breakdown into sub-issues isn't finished: gh couldn't make the sub-issue Keep the filters: No access\./);
  assert.deepEqual([status!.needsYou, status!.resume, watch.working.size, gh.calls().length], [true, true, 0, 5], "it isn't tried again by itself");
  assert.equal(didOf(checkout).at(-1), "#12: Couldn't be broken down: gh couldn't make the sub-issue Keep the filters: No access.");

  const { status: code, stderr } = hive(folder, "resume");
  assert.equal(code, 0, stderr);
  await stops(folderOf("13-download-a-csv"));
  assert.equal(existsSync(folder), false);
  const tried = (title: string) => gh.calls().filter((call) => JSON.stringify(call).includes(`"title=${title}"`)).length;
  assert.deepEqual([tried(csv.title), tried(filters.title)], [1, 2], "the one that was made isn't made again");
});
