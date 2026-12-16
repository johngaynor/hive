import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { END } from "../src/factory.ts";
import { git, saveRun } from "../src/store.ts";
import { newWatch, pass } from "../src/watch.ts";
import { makeWorktree } from "../src/worktree.ts";
import { answered, clonedRepo, didOf, fakeClaude, fakeGhIssues, ghIssue, newRun, until } from "./fake-claude.ts";
import type { Told } from "./fake-claude.ts";
import { CLI, FACTORY, asks, hive } from "./fake-cli.ts";
import "./leftovers.ts";

/** A card from an issue that its first step breaks down into two. Set what gh answers, in turn, as `gh.answers`. */
function twoSlices(t: TestContext) {
  const link = (number: number) => `https://github.com/acme/api/issues/${number}`;
  const made = ({ number, title }: Told) => JSON.stringify({ data: { createIssue: { issue: { id: `id-${number}`, number, title, url: link(number), state: "OPEN" } } } });
  const [orders, csv, filters] = [{ number: 12, title: "Export orders" }, { number: 13, title: "Download a CSV" }, { number: 14, title: "Keep the filters" }];
  const slices = [{ title: csv.title, text: "A button.", needs: [] }, { title: filters.title, text: "The ones on screen.", needs: [1] }];
  const claude = fakeClaude(t, [answered("main", { status: "done", handoff: "It is more than one slice.", slices })]);
  const { checkout } = clonedRepo(t);
  let calls = () => [] as object[];
  const gh = { set answers(answers: (string | Error)[]) { calls = fakeGhIssues(t, answers).calls; }, calls: () => calls() };
  return { gh, claude, checkout, folder: path.join(`${checkout}-worktrees`, "12-export-orders"), orders, csv, filters, link, made };
}

test("a card of more than one slice is broken down without asking, and goes once all its sub-issues are made", (t) => {
  const { gh, claude, checkout, folder, orders, csv, filters, link, made } = twoSlices(t);
  gh.answers = [ghIssue(orders), ghIssue(orders), made(csv), new Error("No access."), ghIssue({ ...orders, subIssues: [csv] }), made(filters), "{}", new Error("It is down.")];
  const failed = hive(checkout, "run", FACTORY, link(12));
  assert.equal(failed.status, 1);
  assert.match(failed.stdout, /It is more than one slice\./);
  assert.match(failed.stderr, /couldn't make the sub-issue Keep the filters: No access\./);
  assert.ok(failed.stderr.includes(`Made so far:\n- #13 Download a CSV, ${link(13)}\n`), failed.stderr);
  assert.ok(failed.stderr.endsWith(`:\n  cd "${folder}"\n  node ${CLI} resume\n  node ${CLI} answer "<what to do instead>"\n`), failed.stderr);

  writeFileSync(path.join(folder, "notes.txt"), "Mine");
  const kept = hive(folder, "resume");
  assert.equal(kept.status, 0, kept.stderr);
  assert.ok(kept.stdout.includes(`Nothing blocks:\n- #13 Download a CSV, ${link(13)}\n\nBlocked:\n- #14 Keep the filters, ${link(14)}\n  It waits for #13 Download a CSV.`), kept.stdout);
  assert.match(kept.stdout, /worktree is still there, since it has changes that aren't committed\./);
  assert.ok(existsSync(folder));

  rmSync(path.join(folder, "notes.txt"));
  const { status, stdout, stderr } = hive(folder, "resume");
  assert.equal(status, 0, stderr);
  assert.ok(stdout.includes(`Every sub-issue is made:\n- #13 Download a CSV, ${link(13)}\n- #14 Keep the filters, ${link(14)}\n`), stdout);
  assert.match(stdout, /worktree and branch are gone\./);
  assert.ok(stdout.endsWith(`\n  cd "${checkout}"\n  node ${CLI} run "${FACTORY}" <link>\n`), stdout);
  assert.equal(existsSync(folder), false);
  assert.equal(git(checkout, "branch", "--format=%(refname:short)"), "main");
  assert.deepEqual([claude.calls().length, gh.calls().length], [1, 7], "no step runs again, nothing is made twice, and once all are made the tracker isn't asked");
});

test("a card that can't be broken down goes back to its step with an answer", (t) => {
  const { gh, claude, checkout, folder, orders, link } = twoSlices(t);
  gh.answers = [ghIssue(orders), ghIssue(orders), new Error("No access.")];
  assert.doesNotMatch(hive(checkout, "run", FACTORY, link(12)).stderr, /Made so far/);
  hive(folder, "answer", "Do it in one piece.");
  assert.match(claude.calls()[1]!.message, /\*\*The human answered:\*\* Do it in one piece\./);
});

test("a card that goes back to its step after a breakdown that failed gets each of its new slices made, and hive says which old ones to close", (t) => {
  const { gh, checkout, folder, orders, csv, filters, link, made } = twoSlices(t);
  gh.answers = [ghIssue(orders), ghIssue(orders), made(csv), new Error("No access."), ghIssue({ ...orders, subIssues: [csv] }), made({ ...csv, number: 15 }), made(filters), "{}"];
  hive(checkout, "run", FACTORY, link(12));
  const { status, stdout, stderr } = hive(folder, "answer", "Cut it in another way.");
  assert.equal(status, 0, stderr);
  assert.ok(
    stdout.includes(`Closed so far: 0 of 2.

Nothing blocks:
- #15 Download a CSV, ${link(15)}

Blocked:
- #14 Keep the filters, ${link(14)}
  It waits for #15 Download a CSV.

Left from before the card was sent back, and still open. Close each one, or it looks like a card to start:
- #13 Download a CSV, ${link(13)}
`),
    stdout,
  );
});

/** As twoSlices, with the card where a watch that started it was stopped, just before its sub-issues were made. `gh.answers` begin with that it has no pull request. */
function leftSliced(t: TestContext) {
  const two = twoSlices(t);
  const { csv, filters, link } = two;
  const slices = [{ title: csv.title, text: "A button.", needs: [] }, { title: filters.title, text: "The ones on screen.", needs: [1] }];
  const card = `#12 Export orders\n\nLink: ${link(12)}`;
  const { folder } = makeWorktree(two.checkout, card);
  saveRun({ ...newRun(card, folder), issue: link(12), byWatch: true, handoffs: [{ step: "plan", text: "It is more than one slice.", next: END, slices, session: "main", answers: [] }] });
  return { ...two, folder, noPull: new Error("no pull requests found for branch") };
}

test("the watch prints the sub-issues that it broke a card down into, which of them it started, and what the others wait for", async (t) => {
  const { gh, checkout, folder, orders, csv, filters, link, made, noPull } = leftSliced(t);
  fakeClaude(t, [asks]);
  gh.answers = [noPull, ghIssue(orders), made(csv), made(filters), "{}", ghIssue({ ...csv, parent: orders }), noPull];
  const watching = spawn(process.execPath, [CLI, "watch"], { cwd: checkout, stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => watching.kill("SIGKILL")); // A watch that is left running would keep the tests from ending.
  let printed = "";
  watching.stdout.setEncoding("utf8").on("data", (text) => (printed += text));
  await until("the watch has broken the card down, and lists what it started", () => /was broken down[^]*plan asks you: /.test(printed));
  watching.kill("SIGINT");
  await once(watching, "exit", { signal: AbortSignal.timeout(10_000) });
  const own = path.join(`${checkout}-worktrees`, "13-download-a-csv");
  assert.ok(printed.includes(`\n#13 has started, since #12 was broken down and nothing blocks it. It runs in ${own}, on the branch card/13-download-a-csv.\n`), printed);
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
  const { gh, checkout, folder, orders, csv, filters, made, noPull } = leftSliced(t);
  gh.answers = [noPull, ghIssue(orders), made(csv), new Error("No access."), noPull, ghIssue({ ...orders, subIssues: [csv] }), made(filters), "{}"];
  const watch = newWatch(checkout);
  await pass(watch);
  await Promise.all(watch.working.values());
  const [status] = await pass(watch);
  assert.match(status!.text, /^its breakdown into sub-issues isn't finished: gh couldn't make the sub-issue Keep the filters: No access\./);
  assert.deepEqual([status!.needsYou, status!.resume, watch.working.size, gh.calls().length], [true, true, 0, 5], "it isn't tried again by itself");
  assert.equal(didOf(checkout).at(-1), "#12: Couldn't be broken down: gh couldn't make the sub-issue Keep the filters: No access.");

  const { status: code, stderr } = hive(folder, "resume");
  assert.equal(code, 0, stderr);
  assert.equal(existsSync(folder), false);
  const tried = (title: string) => gh.calls().filter((call) => JSON.stringify(call).includes(`"title=${title}"`)).length;
  assert.deepEqual([tried(csv.title), tried(filters.title)], [1, 2], "the one that was made isn't made again");
});
