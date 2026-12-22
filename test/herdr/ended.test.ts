import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { endedLine } from "../../herdr/mods/hive/ended.js";
import { THEME, context, fakeHerdr, newWorld, read, world } from "../fake-herdr.ts";

const NOW = new Date(2026, 0, 5, 18, 0).getTime();
const LINK = "https://linear.app/acme/issue/LAB-12";
const issue = { name: "LAB-12", title: "Fix the timer's test", link: LINK };
const ROUTINE = { id: "flaky-tests-1", name: "flaky-tests", time: new Date(2026, 0, 5, 14, 2).toISOString(), passed: 7, failed: 3, problem: null, card: { what: "none" }, file: "/code/api/.git/hive-reports/flaky-tests-1/report.md" };

/** Each row is what differs in a routine that ended, what its row says below its name, whether that is a fault, and the link that Open issue has. */
const CARDS: [what: string, more: object, text: string, fault?: boolean, link?: string][] = [
  ["that had no card to make", {}, "There was no card to make."],
  ["whose card was only printed", { card: { what: "printed" } }, "Its card was only printed, since hive.yaml names no place for it."],
  ["whose card is a new issue", { card: { what: "made", issue } }, "hive made its card an issue: LAB-12 Fix the timer's test", false, LINK],
  ["whose card went to an open issue", { card: { what: "added", issue } }, "hive added its card to an open issue, as a comment: LAB-12 Fix the timer's test", false, LINK],
  ["whose card couldn't be started", { card: { what: "made", issue, why: "It is down." } }, "hive made its card an issue, LAB-12 Fix the timer's test, but couldn't start it: It is down.", true, LINK],
  ["whose card is in no issue", { card: { what: "failed", why: "There is no key." } }, "hive couldn't put its card in an issue: There is no key.", true],
  ["whose card hive has said nothing of", { card: null }, "hive hasn't said what became of its card."],
  ["whose agent gave no report", { card: null, problem: "The agent gave no report: Not logged in" }, "The agent gave no report: Not logged in", true],
];
for (const [what, more, text, fault = false, link = null] of CARDS) {
  test(`the Routines tab says of a routine ${what}: ${text}`, () => {
    assert.deepEqual(endedLine({ ...ROUTINE, ...more }, NOW), { when: "14:02", counts: "7 passed, 3 failed", text, fault, link });
  });
}

test("the Routines tab says of a routine that ran no tests that it made no runs, and gives the day of one that ended on another", () => {
  const { when, counts } = endedLine({ ...ROUTINE, passed: 0, failed: 0, time: new Date(2025, 11, 14, 9, 5).toISOString() }, NOW);
  assert.deepEqual([when, counts], ["Dec 14 09:05", "no test runs"]);
});

const CUT = { id: "flaky-tests-2", name: "flaky-tests", how: "stopped", began: new Date(2026, 0, 5, 13, 50).toISOString(), time: new Date(2026, 0, 5, 14, 2).toISOString(), runs: 4, why: null };

/** Each row is what differs in a routine that left no report, and what its row says: when it ended, how many of its runs had, and below its name, with whether that is a fault. */
const CUT_SHORT: [what: string, more: object, when: string, counts: string, text: string, fault: boolean][] = [
  ["that was stopped", {}, "14:02", "4 runs ended", "Stopped, so there is no report.", false],
  ["that was stopped after one run", { runs: 1 }, "14:02", "1 run ended", "Stopped, so there is no report.", false],
  ["that was stopped, no one knows after how many runs", { runs: null }, "14:02", "", "Stopped, so there is no report.", false],
  ["that was killed before any run had ended", { how: "killed", runs: 0 }, "14:02", "0 runs ended", "Killed, so there is no report.", true],
  ["that was killed with kill -9", { how: "killed", time: null, runs: null }, "", "", "Killed, so there is no report. It ran since 13:50, and hive couldn't note when it ended.", true],
  ["that failed", { how: "failed", runs: 0, why: "The tests couldn't be run: just isn't installed" }, "14:02", "0 runs ended", "Failed, with no report: The tests couldn't be run: just isn't installed", true],
];
for (const [what, more, when, counts, text, fault] of CUT_SHORT) {
  test(`the Routines tab says of a routine ${what}: ${text}`, () => {
    assert.deepEqual(endedLine({ ...CUT, ...more }, NOW), { when, counts, text, fault, link: null });
  });
}

/** The Routines tab, or with `of` the Dashboard, of what the panel read as `at`, and what a person does to it. */
async function drawn(at: object, of: "routines" | "dashboard" = "routines") {
  newWorld({ kept: { "hive-seen": at } });
  fakeHerdr();
  await import("../../herdr/mods/hive/agents.js"); // First, as main.js has it, since the two import each other.
  const { Dashboard } = await import("../../herdr/mods/hive/dashboard.js");
  const { RoutinesView } = await import("../../herdr/mods/hive/routineview.js");
  const made: any = of === "routines" ? new RoutinesView() : new Dashboard(context());
  const draw = () => read(made.draw(THEME));
  return {
    draw,
    says: () => draw().texts.map(({ text }) => text),
    /** A click on the element with this id. What it opened in the browser is in `opened`. */
    click: (id: string) => {
      const opened: string[] = [];
      const cx = Object.assign(context(), { open_url: (link: string) => void opened.push(link) });
      draw().ids.get(id).click({}, cx);
      cx.open = false;
      return { cx, opened };
    },
  };
}

/** The Routines tab of a repo with these routines. */
const routinesTab = (routines: object | undefined) => drawn({ repo: "/code/api", cards: [], watch: null, routines });

const ROW = `ended-${ROUTINE.id}`;
const TEXT = "10 runs: 7 passed, 3 failed.\n\n# One flaky test\n\nIt waits for a timer.\n";
/** Each row is how the read of a report ended, and what the Routines tab then shows of it. */
const READS: [what: string, ended: object, shows: string][] = [
  ["whole", { code: 0, stdout: TEXT, stderr: "" }, TEXT],
  ["as gone when it was deleted", { code: 1, stdout: "", stderr: `cat: ${ROUTINE.file}: No such file or directory\n` }, "The report is gone, since it was deleted."],
  ["with why it can't be read", { code: 1, stdout: "", stderr: "cat: report.md: Permission denied\n" }, "Couldn't read the report: cat: report.md: Permission denied"],
];
for (const [what, ended, shows] of READS) {
  test(`a click on a routine shows its report ${what}, and another puts it away`, async () => {
    const { says, click } = await routinesTab({ ended: [ROUTINE, { ...ROUTINE, id: "other", file: "/other" }] });
    assert.ok(!says().includes(shows));
    click(ROW);
    assert.deepEqual(world.asked, [["cat", [ROUTINE.file]]]);
    world.reads[0](ended);
    await setImmediate();
    assert.equal(says().filter((text) => text === shows).length, 1);
    click(ROW);
    assert.ok(!says().includes(shows));
    assert.equal(world.asked.length, 1);
  });
}

test("a routine with no report has a row that can't be clicked", async () => {
  const { draw } = await routinesTab({ ended: [ROUTINE, CUT] });
  const { ids } = draw();
  const has = (id: string) => ["click", "tip"].map((part) => part in ids.get(id)); // Any other name reads as a method of the kit's.
  assert.deepEqual(has(ROW), [true, true], "one with a report can");
  assert.deepEqual(has(`ended-${CUT.id}`), [false, false]);
});

test("a routine that ended has no Tag in a repo", async () => {
  const { draw } = await routinesTab({ ended: [ROUTINE, CUT] });
  assert.deepEqual([...draw().ids.keys()].filter((id) => String(id).startsWith("ended-repo-")), []);
});

test("a report that is put away before it was read stays away", async () => {
  const { says, click } = await routinesTab({ ended: [ROUTINE] });
  click(ROW);
  click(ROW);
  world.reads[0]({ code: 0, stdout: TEXT, stderr: "" });
  await setImmediate();
  assert.ok(!says().includes(TEXT));
});

test("Open issue opens the issue of a routine's card in the browser, and not its report", async () => {
  const { draw, click } = await routinesTab({ ended: [{ ...ROUTINE, card: { what: "made", issue } }, { ...ROUTINE, id: "other" }] });
  assert.ok(!draw().ids.has("ended-issue-other"), "there is no issue to open");
  assert.deepEqual(click(`ended-issue-${ROUTINE.id}`).opened, [LINK]);
  assert.ok(click(`ended-issue-box-${ROUTINE.id}`).cx.stopped, "the row doesn't get the click");
  assert.deepEqual(world.asked, []);
});

test("the Dashboard has no Routines, also while routines run and have ended", async () => {
  const running = { name: "flaky-tests", pid: 7, since: NOW, ended: 4, waiting: 2 };
  const { draw } = await drawn({ repo: "/code/api", cards: [], watch: null, routines: { running: [running], ended: [ROUTINE, CUT] } }, "dashboard");
  const { texts, ids } = draw();
  assert.deepEqual(texts.map(({ text }) => text).filter((text) => /Routines|flaky-tests/.test(text)), []);
  assert.deepEqual([...ids.keys()].filter((id) => typeof id === "string" && /^(routine|ended)-/.test(id)), []);
});

/** What the panel read in the folder of a space with two repos, with these routines. */
const across = (routines: object) => ({ repo: null, repos: ["api", "web"].map((name) => ({ name, folder: `/code/${name}` })), noRepo: "The space /s has more than one repo.", cards: [{}], routines: { running: [], ended: [], can: [], start: null, issues: null, unread: [], ...routines } });

test("in the folder of a space with two repos, a click on a routine that ended shows its own report, also when one of the other repo has the same id, and each has its repo's name in a Tag", async () => {
  const files = ["api", "web"].map((repo) => `/code/${repo}/.git/hive-reports/${ROUTINE.id}/report.md`);
  const ended = ["api", "web"].map((repo, i) => ({ ...ROUTINE, repo, file: files[i], card: { what: "made", issue } }));
  const { draw, says, click } = await drawn(across({ ended: [...ended, { ...CUT, repo: "web" }] }));
  const { ids } = draw();
  for (const [repo, id] of [["api", ROUTINE.id], ["web", ROUTINE.id], ["web", CUT.id]]) {
    assert.ok(ids.has(`ended-${repo} ${id}`), `${id} of ${repo} has a row of its own`);
    const tag = ids.get(`ended-repo-${repo} ${id}`);
    assert.deepEqual([read(tag).texts[0]!.text, tag.tip, tag.high, tag.fill], [repo, repo, 18, "surface"]);
  }
  for (const repo of ["api", "web"]) assert.ok(ids.has(`ended-issue-${repo} ${ROUTINE.id}`), "so has each Open issue");

  click(`ended-web ${ROUTINE.id}`);
  assert.deepEqual(world.asked, [["cat", [files[1]]]]);
  world.reads.shift()({ code: 0, stdout: "The report of web", stderr: "" });
  await setImmediate();
  assert.deepEqual(says().filter((text) => text.startsWith("The report")), ["The report of web"], "and not in the other's row too");
  click(`ended-api ${ROUTINE.id}`);
  world.reads.shift()({ code: 0, stdout: "The report of api", stderr: "" });
  await setImmediate();
  assert.deepEqual(says().filter((text) => text.startsWith("The report")), ["The report of api", "The report of web"]);
  click(`ended-web ${ROUTINE.id}`);
  assert.deepEqual(says().filter((text) => text.startsWith("The report")), ["The report of api"]);
});

const UNREAD_LINES = ["Couldn't read the routines of admin: fatal: It is broken.", "Couldn't read the routines of web: EISDIR"];
/** Each row is what the panel read when the routines of admin and of web can't be, and the names of the routines that the tab then has a row for. */
const WITH_UNREAD: [what: string, at: object, names: string[]][] = [
  ["one of the other repo runs and one has ended", across({ running: [{ name: "guard", pid: 7, since: NOW, ended: 4, waiting: 2, repo: "api" }], ended: [{ ...ROUTINE, repo: "api" }] }), ["guard", "flaky-tests"]],
  ["the other repo has none", across({}), []],
  ["git opens only the other repo, which has one", { repo: "/code/api", repos: null, cards: [], routines: { running: [], ended: [ROUTINE] } }, ["flaky-tests"]],
];
for (const [what, at, names] of WITH_UNREAD) {
  test(`the Routines tab names in red each repo of a space whose routines can't be read, and says why, when ${what}`, async () => {
    const routines = { ...(at as { routines: object }).routines, unread: [{ name: "admin", why: "fatal: It is broken." }, { name: "web", why: "EISDIR" }] };
    const { texts } = (await drawn({ ...at, routines })).draw();
    assert.deepEqual(texts.slice(0, 2), UNREAD_LINES.map((text) => ({ text, color: "ansi1" })), "over the rows");
    assert.deepEqual(texts.filter(({ text }) => ["guard", "flaky-tests"].includes(text)).map(({ text }) => text), names);
    assert.ok(!texts.some(({ text }) => text.startsWith("No routine")), "it can't say that there are none");
  });
}

const NONE = "No routine runs or has ended on this repo.";
/** Each row is what the panel read, and what the Routines tab says with no row to show. */
const EMPTY: [what: string, at: object, says: string][] = [
  ["an older cards.ts read the repo", { repo: "/code/api", cards: [] }, NONE],
  ["none runs or ended", { repo: "/code/api", cards: [], routines: { running: [], ended: [] } }, NONE],
  ["the cards couldn't be read", { repo: "/code/api", cards: [], problem: "node ended with 1" }, "Couldn't read the cards: node ended with 1"],
  ["the folder is in no repo", { repo: null, cards: [], routines: null }, "Open a terminal in a repo to see its cards."],
  ["none runs or ended on any of the space's several repos", across({}), "No routine runs or has ended on any repo of this space."],
  ["the cards couldn't be read, after a look that found a repo it couldn't read", { repo: null, cards: [], routines: across({ unread: [{ name: "web", why: "It is broken." }] }).routines, problem: "node ended with 1" }, "Couldn't read the cards: node ended with 1"],
  ["nothing is read yet", {}, "Looking for cards."],
];
for (const [what, at, says] of EMPTY) {
  test(`the Routines tab says "${says}" when ${what}`, async () => {
    const { draw } = await drawn(at);
    assert.deepEqual(draw().texts.map(({ text }) => text), [says]);
  });
}
