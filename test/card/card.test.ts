// Starts hive: none
import assert from "node:assert/strict";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { afterStarts, breakDown, closeIssue, endsOf, fromOfCase,putInIssue, readCard, statusTypesOf, whoPutThere } from "../../src/card/card.ts";
import type { Slice } from "../../src/card/run-types.ts";
import { HiveError } from "../../src/error.ts";
import { checkKey, openIssues, teamOf, type OpenIssue } from "../../src/trackers/linear.ts";
import { cardName } from "../../src/git/worktree.ts";
import { KEY, OTHER, STATES, all, clonedRepo, closing, closingLinear, fakeGhIssue, fakeGhIssues, fakeKeychain, fakeLinear, ghIssue, ghLink, linearIssue, setEnv } from "../fake-claude.ts";
import type { Told } from "../fake-claude.ts";

const GITHUB = "https://github.com/acme/api/issues/12";
const LINEAR = "https://linear.app/acme/issue/LAB-123";

/** What Linear says of the issue that LINEAR leads to. */
const ISSUE = { ...linearIssue({ number: 123, title: "Export orders", text: "As a CSV." }), url: `${LINEAR}/export-orders` };

/** Each row is a way to give a Linear issue, what differs in the issue, and the description its card gets. */
const LINKS: [what: string, given: string, issue: object, description: string][] = [
  ["link with the title", `${LINEAR}/export-orders`, {}, "\n\nAs a CSV."],
  ["link without the title", LINEAR, {}, "\n\nAs a CSV."],
  ["link to a comment", `${LINEAR}/export-orders?from=inbox#comment-1a2b`, {}, "\n\nAs a CSV."],
  ["link to an issue with no description", ` ${LINEAR}/\n`, { description: null }, ""],
  ["name", "LAB-123", {}, "\n\nAs a CSV."],
  ["name in small letters", " lab-123\n", {}, "\n\nAs a CSV."],
];

for (const [what, given, differs, description] of LINKS) {
  test(`a Linear ${what} gives the issue's card`, async (t) => {
    const requests = fakeLinear(t, { data: { issue: { ...ISSUE, ...differs } } });
    const { card, issue } = await readCard(given);
    assert.equal(issue, `${LINEAR}/export-orders`, "it can be broken down");
    assert.equal(card, `LAB-123 Export orders\n\nLink: ${LINEAR}/export-orders${description}`);
    assert.equal(cardName(card), "lab-123-export-orders");

    assert.equal(requests.length, 1);
    const { url, init } = requests[0]!;
    assert.equal(url, "https://api.linear.app/graphql");
    assert.equal(new Headers(init.headers).get("Authorization"), KEY);
    const { query, variables } = JSON.parse(init.body as string);
    assert.deepEqual(variables, { id: "LAB-123" });
    assert.doesNotMatch(query, /comment/);
    assert.match(query, /fragment name on Issue \{[^}]* trashed state \{ type \}/, "hive can tell which issues are closed");
  });
}

test("a GitHub issue's number gives the card of that issue in the repo hive is run from", async (t) => {
  const gh = fakeGhIssue(t, ghIssue({ number: 12, title: "Export orders", text: "As a CSV." }));
  const byLink = await readCard(GITHUB);
  assert.deepEqual(await readCard(" #12\n"), byLink);
  assert.equal(byLink.issue, GITHUB, "what is kept is the link, which is good from any folder");
  assert.equal(byLink.begin, undefined, "GitHub has no status for work in hand");
  assert.deepEqual(byLink.labels, [], "GitHub has no groups of labels");
  const given = gh.calls().map(({ args }) => args.filter((arg) => /^(owner|repo|number)=/.test(arg)));
  assert.deepEqual(given, [["owner=acme", "repo=api", "number=12"], ["owner={owner}", "repo={repo}", "number=12"]]);
  const { args } = gh.calls()[1]!;
  assert.match(args.find((arg) => arg.startsWith("query="))!, /nameWithOwner[^]*fragment name on Issue \{[^}]* state \}/, "hive can say which repo that was, and which issues are closed");
  assert.deepEqual(["owner={owner}", "repo={repo}"].map((arg) => args[args.indexOf(arg) - 1]), ["-F", "-F"], "gh fills them in only after -F");
});

test("a GitHub issue's number is of the repo in the folder that readCard is given, wherever hive is run", async (t) => {
  const gh = fakeGhIssue(t, ghIssue({ number: 12, title: "Export orders" }));
  const { checkout } = clonedRepo(t);
  assert.equal((await readCard("#12", undefined, checkout)).issue, GITHUB);
  await readCard("#12");
  assert.deepEqual(gh.calls().map(({ cwd }) => cwd), [checkout, process.cwd()]);
});

test("GitHub is asked who wrote an issue and its parent, who edited each last, who changed its title last, and when, and which account gh is signed in as", async (t) => {
  const gh = fakeGhIssue(t, ghIssue({ number: 12, title: "Export orders" }));
  assert.deepEqual(await whoPutThere(GITHUB).put, { by: "owner", did: "wrote", partOf: null });
  const { args } = gh.calls()[0]!;
  for (const arg of ["--hostname=github.com", "owner=acme", "repo=api", "number=12"]) assert.ok(args.includes(arg), arg);
  const { query } = givenIn(args);
  assert.match(query!, /\bviewer \{ login \}/);
  assert.match(query!, /\.\.\. on Issue \{ \.\.\.written parent \{ id number \.\.\.written \} \}/, "both the issue and its parent are asked for it");
  const [, written] = query!.split("fragment written on Issue");
  for (const field of [/\bviewerDidAuthor\b/, /\bauthor \{ login \}/, /^ +createdAt$/m, /\beditor \{ login \}/, /\blastEditedAt\b/, /\brepository \{ nameWithOwner \}/]) assert.match(written!, field);
  assert.ok(written!.includes("timelineItems(last: 1, itemTypes: [RENAMED_TITLE_EVENT]) { nodes { ... on RenamedTitleEvent { actor { login } createdAt } } }"), "the newest change of the title is asked for");
});

/** Each row is what hive asks of an issue by its link, and what it says when no tracker has that link. */
const NO_TRACKER: [what: string, ask: (link: string) => Promise<unknown>, says: string][] = [
  ["whose issue it is", async (link) => whoPutThere(link).put, "hive can't tell whose issue it is, since it knows no tracker that has https://example.com/issues/1"],
  ["whether it is closed", (link) => endsOf([{ id: "id-1", name: "#1", title: "Export orders", link }]), "hive can't tell whether #1 is closed, since it knows no tracker that has https://example.com/issues/1"],
];

for (const [what, ask, message] of NO_TRACKER) {
  test(`hive says that it can't tell ${what} for a link that no tracker has`, async () => {
    await assert.rejects(ask("https://example.com/issues/1"), (error) => {
      assert.ok(error instanceof HiveError);
      assert.equal(error.message, message);
      return true;
    });
  });
}

test("typed text is the card as it is, even with a link or a name in it", async (t) => {
  const gh = fakeGhIssue(t, "{}");
  const requests = fakeLinear(t, {}, 200, null);
  for (const text of ["  Add a --json flag\n", `Do what ${GITHUB} says`, `${LINEAR}\n\nOnly the first part.`, "Fix #12", "Fix LAB-123", "LAB-123: only the first part", "12", "#12 #13", "add-json"]) {
    assert.deepEqual(await readCard(text), { card: text, labels: [] });
  }
  assert.deepEqual([gh.calls(), requests], [[], []]);
});

const RESEARCH = { name: "research", group: "Flow" };

/** Each row is what differs in a Linear issue, and the labels that its card has. */
const LABELS: [what: string, differs: Partial<Told>, labels: string[]][] = [
  ["with a label of a group, beside another", { labels: [{ name: "Bug" }, RESEARCH] }, ["Bug", "Flow/research"]],
  ["with no label", {}, []],
  ["with a label of the same name in no group", { labels: [{ name: "research" }] }, ["research"]],
  ["with a label of the same name in another group", { labels: [{ ...RESEARCH, group: "Type" }] }, ["Type/research"]],
  ["whose parent has the label", { parent: { number: 10, title: "Export orders", labels: [RESEARCH] } }, []],
];

for (const [what, differs, labels] of LABELS) {
  test(`a Linear issue ${what} gives its card its own labels, each with its group`, async (t) => {
    const requests = fakeLinear(t, { data: { issue: linearIssue({ number: 123, title: "Export orders", ...differs }) } });
    assert.deepEqual((await readCard(LINEAR)).labels, labels);
    assert.match(requests[0]!.init.body as string, /labels\(first: 50\) \{ nodes \{ name parent \{ name \} \} \}/, "it is asked for them, which the stand-in gives unasked");
  });
}

/** Each tracker: what it calls an issue, the issue's link, and how it is made to tell of one. */
const TRACKERS: [tracker: string, name: (number: number) => string, link: (number: number) => string, tell: (t: TestContext, told: Told) => void][] = [
  ["GitHub", (number) => `#${number}`, (number) => `https://github.com/acme/api/issues/${number}`, (t, told) => fakeGhIssue(t, ghIssue(told))],
  ["Linear", (number) => `LAB-${number}`, (number) => `https://linear.app/acme/issue/LAB-${number}`, (t, told) => fakeLinear(t, { data: { issue: linearIssue(told) } })],
];

for (const [tracker, name, link, tell] of TRACKERS) {
  const orders: Told = { number: 10, title: "Export orders", text: "Managers want a spreadsheet." };
  const csv: Told = { number: 11, title: "Download a CSV" };
  const filters: Told = { number: 12, title: "Keep the filters", text: "The ones on screen." };
  const dates: Told = { number: 13, title: "Pick the dates" };
  const login: Told = { number: 9, title: "Log in" };

  const refuses = async (t: TestContext, told: Told): Promise<string> => {
    tell(t, told);
    const error = await readCard(link(told.number)).then(() => assert.fail("it was read"), (error: unknown) => error);
    assert.ok(error instanceof HiveError, String(error));
    return error.message;
  };

  test(`a ${tracker} issue that is part of another has both in its card, and is named after itself`, async (t) => {
    tell(t, { ...filters, parent: orders, blockers: [{ ...csv, closed: true }] });
    const { card, issue } = await readCard(link(12));
    assert.equal(issue, undefined, "a part isn't broken down again");
    const own = `${name(12)} Keep the filters\n\nLink: ${link(12)}\n\nThe ones on screen.\n\n## The issue this card is a part of\n\n`;
    assert.ok(card.startsWith(`${own}This card is one part of ${name(10)} Export orders, ${link(10)}. Do only what the card asks.`), card);
    assert.ok(card.endsWith("\n\nManagers want a spreadsheet."), card);
    assert.equal(cardName(card), cardName(`${name(12)} Keep the filters`));

    tell(t, { ...filters, parent: { ...orders, text: "" } });
    assert.match((await readCard(link(12))).card, /Export orders, [^]* The other parts are cards of their own\.$/);
  });

  test(`a ${tracker} issue with sub-issues isn't a card, and hive says which of them can start`, async (t) => {
    const subIssues = [{ ...csv, closed: true }, { ...filters, blockers: [{ ...csv, closed: true }] }, { ...dates, blockers: [filters, login] }];
    assert.equal(
      await refuses(t, { ...orders, subIssues }),
      `${name(10)} Export orders is broken down into sub-issues, so hive runs those as cards, and never the issue itself. Closed so far: 1 of 3.

Nothing blocks:
- ${name(12)} Keep the filters, ${link(12)}

Blocked:
- ${name(13)} Pick the dates, ${link(13)}
  It waits for ${name(12)} Keep the filters and ${name(9)} Log in.

To start one that nothing blocks, give hive its link in place of this one.`,
    );
  });

  test(`a blocked ${tracker} issue blocks its sub-issues too`, async (t) => {
    const message = await refuses(t, { ...orders, blockers: [login], subIssues: [csv, { ...dates, blockers: [login] }] });
    assert.doesNotMatch(message, /Nothing blocks:|To start one/);
    assert.equal(message.split(`  It waits for ${name(9)} Log in.`).length, 3, message);
  });

  test(`a ${tracker} issue whose sub-issues are all closed has nothing left to start`, async (t) => {
    const closed = [csv, dates].map((told) => ({ ...told, closed: true }));
    assert.match(await refuses(t, { ...orders, subIssues: closed }), /Closed so far: 2 of 2, so there is nothing left to start\.$/);
  });

  test(`a closed ${tracker} issue doesn't start, unless it is a closed one's open part`, async (t) => {
    assert.equal(
      await refuses(t, { ...filters, closed: true, blockers: [csv] }),
      `${name(12)} Keep the filters is closed, so hive doesn't start it: ${link(12)}\nIf it is to be built after all, reopen it, and then start this again.`,
    );
    tell(t, { ...filters, parent: { ...orders, closed: true } });
    assert.match((await readCard(link(12))).card, /^\S+ Keep the filters\n/);
  });

  test(`a closed ${tracker} issue with sub-issues still tells how they stand`, async (t) => {
    assert.match(await refuses(t, { ...orders, closed: true, subIssues: [csv] }), /is broken down into sub-issues[^]*Nothing blocks:/);
  });

  test(`a blocked ${tracker} issue doesn't start, and hive says what it waits for`, async (t) => {
    const message = await refuses(t, { ...filters, blockers: [csv, { ...dates, closed: true }], parent: { ...orders, blockers: [login, csv] } });
    assert.ok(
      message.startsWith(`${name(12)} Keep the filters is blocked, so hive doesn't start it yet. It waits for:
- ${name(11)} Download a CSV, ${link(11)}
- ${name(9)} Log in, ${link(9)}. It blocks ${name(10)}, which this is a part of.
`),
      message,
    );
  });
}

/** What a mutation gives the tracker's API, under the API's own names. A field whose variable isn't given is left out, as GraphQL does. */
function inputOf(query: string, variables: Record<string, string>): object {
  const fields = /input: \{([^}]*)\}/.exec(query)![1]!.split(",").map((field) => field.trim().split(": ") as [string, string]);
  const given = fields.filter(([, value]) => !value.startsWith("$") || value.slice(1) in variables);
  return Object.fromEntries(given.map(([name, value]) => [name, value.startsWith("$") ? variables[value.slice(1)] : value]));
}

/** The query and its variables, by name, in the arguments that gh was given. With `-F` as the flag, it is those that gh fills in. */
function givenIn(args: string[], flag = "-f"): Record<string, string> {
  return Object.fromEntries(args.filter((_, i) => args[i - 1] === flag).map((arg) => [arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)]));
}

/** What a tracker says of the page `page` of `pages`. */
const pageInfo = (pages: unknown[], page: number) => ({ hasNextPage: page < pages.length - 1, endCursor: `cursor-${page + 1}` });

/** A tracker, as hive breaks an issue of it down. */
interface Maker {
  link: (number: number) => string;
  /** Has it give each answer in turn. Gives back what it was asked to make. */
  tell: (t: TestContext, answers: (Told | "blocked" | Error)[], unstarted?: boolean) => () => object[];
  /** What it is asked for a sub-issue of id-10, and for one issue that blocks another. */
  make: (title: string, text: string) => object;
  block: (issue: string, blocker: string) => object;
}

const MAKERS: Record<string, Maker> = {
  GitHub: {
    link: (number) => `https://github.com/acme/api/issues/${number}`,
    tell: (t, answers) => {
      const made = ({ data }: { data: { repository: { issueOrPullRequest: object } } }) => ({ data: { createIssue: { issue: data.repository.issueOrPullRequest } } });
      const gh = fakeGhIssues(
        t,
        answers.map((answer, i) => {
          if (answer instanceof Error) return answer;
          if (answer === "blocked") return JSON.stringify({ data: { addBlockedBy: { issue: { id: "id" } } } });
          return i === 0 ? ghIssue(answer) : JSON.stringify(made(JSON.parse(ghIssue(answer))));
        }),
      );
      return () => gh.calls().slice(1).map(({ args }) => inputOf(givenIn(args).query!, givenIn(args)));
    },
    make: (title, body) => ({ repositoryId: "home", parentIssueId: "id-10", title, body }),
    block: (issue, blocker) => ({ issueId: issue, blockingIssueId: blocker }),
  },
  Linear: {
    link: (number) => `https://linear.app/acme/issue/LAB-${number}`,
    // The team's statuses are asked for apart from the answers, as the team has them, or with none of the type unstarted.
    tell: (t, answers, unstarted = true) => {
      const requests = fakeLinear(t, {});
      let told = 0;
      t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
        requests.push({ url, init });
        const { query, variables } = JSON.parse(init.body as string) as { query: string; variables: Record<string, string> };
        if (/team\(/.test(query)) return new Response(JSON.stringify({ data: { team: { states: { nodes: unstarted ? STATES[variables.type!] : [] } } } }));
        const answer = answers[told++]!;
        if (answer instanceof Error) return new Response(JSON.stringify({ errors: [{ message: `${answer.message} ${KEY}` }] }));
        if (answer === "blocked") return new Response(JSON.stringify({ data: { issueRelationCreate: { success: true } } }));
        const issue = linearIssue(answer);
        return new Response(JSON.stringify({ data: told === 1 ? { issue } : { issueCreate: { issue } } }));
      });
      return () => requests.map(({ init }) => JSON.parse(init.body as string)).filter(({ query }) => query.startsWith("mutation")).map(({ query, variables }) => inputOf(query, variables));
    },
    // The first of the team's statuses of the type unstarted, by position.
    make: (title, description) => ({ teamId: "home", parentId: "id-10", stateId: "todo", title, description, labelIds: [] }),
    // Linear's relation goes from the issue that blocks.
    block: (issue, blocker) => ({ issueId: blocker, relatedIssueId: issue, type: "blocks" }),
  },
};

for (const [tracker, { link, tell, make, block }] of Object.entries(MAKERS)) {
  const orders: Told = { number: 10, title: "Export orders" };
  const [csv, filters, dates]: [Told, Told, Told] = [{ number: 11, title: "Download a CSV" }, { number: 12, title: "Keep the filters" }, { number: 13, title: "Pick the dates" }];
  /** The slices as a step hands them off, or as they are kept once the first `done` are made. */
  const slices = (done = 0): Slice[] =>
    [
      { title: "Download a CSV", text: "A button.", needs: [] },
      { title: "Keep the filters", text: "The ones on screen.", needs: [1] },
      { title: "Pick the dates", text: "@home, from a calendar.", needs: [1, 2] },
    ].map((slice, i) => (i < done ? { ...slice, made: { id: `id-${11 + i}`, name: "", title: slice.title, link: link(11 + i) }, linked: true } : slice));
  const makeDates = make("Pick the dates", "@home, from a calendar.");
  const breakDownTo = async (own: Slice[]) => (await breakDown(link(10), own, [], () => {}, [])).subIssues.map((sub) => [sub.link, sub.blockers.map((blocker) => blocker.link)]);

  test(`a ${tracker} issue is broken down into a sub-issue for each slice, blocked by those it needs`, async (t) => {
    const asked = tell(t, [orders, csv, filters, "blocked", dates, "blocked", "blocked"]);
    assert.deepEqual(await breakDownTo(slices()), [[link(11), []], [link(12), [link(11)]], [link(13), [link(11), link(12)]]]);
    assert.deepEqual(asked(), [
      make("Download a CSV", "A button."),
      make("Keep the filters", "The ones on screen."),
      block("id-12", "id-11"),
      makeDates,
      block("id-13", "id-11"),
      block("id-13", "id-12"),
    ]);
  });

  test(`when ${tracker} fails midway, what it made is kept, and the next time makes only the rest`, async (t) => {
    const own = slices();
    const saved: string[][] = [];
    const save = () => saved.push(own.map(({ made, linked }) => `${made?.id ?? "none"}${linked ? " linked" : ""}`));
    tell(t, [orders, csv, filters, new Error("It is down.")]);
    await assert.rejects(breakDown(link(10), own, [], save, []), (error) => {
      assert.ok(error instanceof HiveError, String(error));
      assert.match(error.message, /couldn't mark \S+ as blocked by \S+: It is down\./);
      assert.ok(!error.message.includes(KEY), "the key is never shown");
      return true;
    });
    assert.deepEqual(saved, [["id-11", "none", "none"], ["id-11 linked", "none", "none"], ["id-11 linked", "id-12", "none"]]);

    const asked = tell(t, [{ ...orders, subIssues: [csv, { ...filters, title: "Renamed" }] }, "blocked", dates, "blocked", "blocked"]);
    await breakDown(link(10), own, [], save, []);
    assert.deepEqual(asked(), [block("id-12", "id-11"), makeDates, block("id-13", "id-11"), block("id-13", "id-12")]);
    assert.ok(own.every(({ linked }) => linked));
  });

  test(`a ${tracker} sub-issue that was renamed, freed, closed or deleted since is left so, and only an open one blocks`, async (t) => {
    const renamed = { ...csv, title: "CSV" };
    let asked = tell(t, [{ ...orders, subIssues: [renamed, filters] }, dates, "blocked", "blocked"]);
    await breakDownTo(slices(2));
    assert.deepEqual(asked(), [makeDates, block("id-13", "id-11"), block("id-13", "id-12")], "a blocker that was taken off stays off");

    asked = tell(t, [{ ...orders, subIssues: [renamed, { ...filters, closed: true }] }, dates, "blocked"]);
    await breakDownTo(slices(2));
    assert.deepEqual(asked(), [makeDates, block("id-13", "id-11")]);

    asked = tell(t, [{ ...orders, subIssues: [renamed] }]);
    assert.deepEqual(await breakDownTo(slices(3)), [[link(11), []]]);
    assert.deepEqual(asked(), [], "once all are made, nothing is made again");

    asked = tell(t, [{ ...orders, subIssues: [{ ...csv, title: filters.title }] }, filters, "blocked"]);
    await breakDownTo(slices(1).slice(0, 2));
    assert.deepEqual(asked(), [make("Keep the filters", "The ones on screen."), block("id-12", "id-11")], "one renamed to what a later slice is called isn't taken for it");
  });

  for (const closed of [true, false]) {
    test(`a ${tracker} sub-issue that slices before these were made, ${closed ? "closed" : "still open"}, is never taken for one of these`, async (t) => {
      const asked = tell(t, [{ ...orders, subIssues: [{ ...csv, closed }] }, { ...csv, number: 14 }, filters, "blocked"]);
      const before = slices(1).slice(0, 1);
      const issue = await breakDown(link(10), slices().slice(0, 2), before, () => {}, []);
      assert.deepEqual(asked(), [make("Download a CSV", "A button."), make("Keep the filters", "The ones on screen."), block("id-12", "id-14")]);
      const [now, left] = afterStarts(issue, before, []).stands.split("Left from before");
      assert.match(now!, /Closed so far: 0 of 2\./);
      assert.deepEqual([now!.includes(link(14)), now!.includes(link(12)), now!.includes(link(11))], [true, true, false]);
      assert.equal(left?.includes(link(11)) ?? false, !closed, "only one that is still open is named");
    });
  }

  test(`a ${tracker} sub-issue that was made just as hive stopped is known by its title, and by what blocks it`, async (t) => {
    const asked = tell(t, [{ ...orders, subIssues: [csv, { ...filters, blockers: [csv] }, dates] }, "blocked", "blocked"]);
    await breakDownTo(slices());
    assert.deepEqual(asked(), [block("id-13", "id-11"), block("id-13", "id-12")]);
  });
}

test("a breakdown goes on where it stopped when Linear gives the issue's sub-issues in several pages", async (t) => {
  const { link, make, block } = MAKERS.Linear!;
  const old: Told[] = Array.from({ length: 107 }, (_, i) => ({ number: 100 + i, title: `Old part ${i + 1}` }));
  const [csv, filters, dates]: [Told, Told, Told] = [{ number: 11, title: "Download a CSV" }, { number: 12, title: "Keep the filters" }, { number: 13, title: "Pick the dates" }];
  const noted = ({ number, title }: Told): Slice => ({ title, text: "", needs: [], made: { id: `id-${number}`, name: `LAB-${number}`, title, link: link(number) }, linked: true });
  const pages = [old.slice(0, 50), [...old.slice(50, 99), csv], [...old.slice(99), filters]];
  const requests = fakeLinear(t, (query: string, { after }: Record<string, string>) => {
    if (query.includes("issueCreate")) return { data: { issueCreate: { issue: linearIssue(dates) } } };
    if (query.includes("issueRelationCreate")) return { data: { issueRelationCreate: { success: true } } };
    if (/team\(/.test(query)) return closing(dates)(query, { type: "unstarted" });
    const page = after === undefined ? 0 : Number(after.replace("cursor-", ""));
    const children = { nodes: pages[page]!.map(linearIssue), pageInfo: { hasNextPage: page < 2, endCursor: `cursor-${page + 1}` } };
    return { data: { issue: { ...linearIssue({ number: 10, title: "Export orders" }), children } } };
  });
  // The first is noted as made. The second was made just as hive stopped, so only its title tells.
  const own = [noted(csv), { title: filters.title, text: "The ones on screen.", needs: [1] }, { title: dates.title, text: "From a calendar.", needs: [1, 2] }];
  const issue = await breakDown(link(10), own, old.map(noted), () => {}, []);

  const asked = requests.map(({ init }) => JSON.parse(init.body as string) as { query: string; variables: Record<string, string> });
  const reads = asked.filter(({ query }) => query.startsWith("query") && !/team\(/.test(query));
  assert.deepEqual(reads.map(({ variables }) => variables.after), [undefined, "cursor-1", "cursor-2"], "each page is asked for once, from where the one before ended");
  for (const { query } of reads) assert.match(query, /children\([^)]*includeArchived: true\)/, "an archived one isn't made again");
  assert.deepEqual(
    asked.filter(({ query }) => query.startsWith("mutation")).map(({ query, variables }) => inputOf(query, variables)),
    [block("id-12", "id-11"), make("Pick the dates", "From a calendar."), block("id-13", "id-11"), block("id-13", "id-12")],
  );
  assert.equal(issue.subIssues.length, old.length + 3);
});

test("the statuses of many cards' issues are read with one query, page by page, each by its team, its number and its workspace", async (t) => {
  const link = (name: string, workspace = "acme") => `https://linear.app/${workspace}/issue/${name}`;
  const card = (name: string, at = link(name)) => `${name} A card\n\nLink: ${at}\n\nWhat it asks.`;
  const node = (name: string, type: string) => ({ url: `${link(name)}/its-title`, state: { type } });
  const pages = [[node("LAB-12", "canceled"), node("WEB-3", "started")], [node("LAB-7", "duplicate"), node("LAB-9", "canceled")]];
  const requests = fakeLinear(t, (_query: string, { after }: Record<string, string>) => {
    const page = after === undefined ? 0 : 1;
    return { data: { issues: { nodes: pages[page], pageInfo: { hasNextPage: page === 0, endCursor: "cursor-1" } } } };
  });
  const elsewhere = link("LAB-9", "other");
  const types = await statusTypesOf([card("LAB-12"), card("WEB-3", `${link("WEB-3")}/old-title`), card("LAB-7"), card("LAB-8"), card("LAB-9", elsewhere), card("#12", GITHUB), "A text"]);
  assert.deepEqual([...types], [[link("LAB-12"), "canceled"], [`${link("WEB-3")}/old-title`, "started"], [link("LAB-7"), "duplicate"]], "LAB-8 isn't listed, and the LAB-9 that is listed is another one");

  const asked = requests.map(({ init }) => JSON.parse(init.body as string));
  const filter = { or: [{ team: { key: { eq: "LAB" } }, number: { in: [12, 7, 8, 9] } }, { team: { key: { eq: "WEB" } }, number: { in: [3] } }] };
  assert.deepEqual(asked.map(({ variables }) => variables), [{ filter }, { filter, after: "cursor-1" }]);
  assert.match(asked[0].query, /issues\([^)]*includeArchived: true/, "Linear archives what was cancelled");
});

/** A label as Linear tells of it. It is the whole workspace's when `team` is null, and in no group when `group` is. */
const labelled = (id: string, group: string | null, team: string | null, name = "research") => ({ id, name, parent: group && { name: group }, team: team && { id: team } });
const ELSEWHERE = labelled("other-team", "Flow", "web");

/** An issue that a routine's card may have been put in. `other` is whether another account than hive's wrote it. */
interface Kept {
  number: number;
  text: string;
  closed?: boolean;
  other?: boolean;
}

/** A tracker, as hive puts a routine's card in an issue in the place that hive.yaml calls by its name here. The issue that it makes has the number 12. */
interface Keeper {
  tracker: string;
  made: { name: string; link: string };
  readsLabels: boolean;
  /** Has it give `pages` as the open issues there, and `labels` as its labels. Gives back each query that it got, with its variables. */
  tell: (t: TestContext, pages: Kept[][], labels: object[]) => () => { query: string; variables: Record<string, string> }[];
  /** The variables of what it is asked before it makes an issue, and what the last of those asks of the label. */
  reads: (line: string, label: string) => object[];
  label: RegExp;
  /** What it is asked to make, for an issue and for a comment on one, each with the name of the mutation. */
  issue: [name: string, make: (title: string, text: string, labels: string[]) => object];
  comment: [name: string, make: (issue: string, text: string) => object];
  /** The variables of the query for the open issues, and what it has in it. */
  finds: [variables: (line: string) => object, has: RegExp[]];
}

const HERE = { owner: "{owner}", repo: "{repo}" };

const KEEPERS: Record<"LAB" | "github", Keeper> = {
  LAB: {
    tracker: "Linear",
    made: { name: "LAB-12", link: "https://linear.app/acme/issue/LAB-12" },
    readsLabels: true,
    tell: (t, [open], labels) => {
      const nodes = open!.map(({ number, text, closed }) => ({ ...linearIssue({ number, title: "Fix the timer", closed }), description: text || null, createdAt: `2026-0${number}-01T10:00:00.000Z` }));
      const requests = fakeLinear(t, forRoutine(nodes, labels));
      return () => requests.map(({ init }) => JSON.parse(init.body as string));
    },
    // The routine's label, and then the space's.
    reads: (line, label) => [{ team: "LAB", line }, { key: "LAB" }, { team: "home", type: "unstarted" }, { name: label.split("/").at(-1) }, { name: "acme" }],
    label: /nodes \{ id name parent \{ name \} team \{ id \} \}/,
    // The first of the team's statuses of the type unstarted, by position.
    issue: ["issueCreate", (title, description, labelIds) => ({ teamId: "home", stateId: "todo", title, description, labelIds })],
    comment: ["commentCreate", (issueId, body) => ({ issueId, body })],
    finds: [
      (line) => ({ team: "LAB", line }),
      [
        /team: \{ key: \{ eq: \$team \} \}/,
        /type: \{ in: \["triage", "backlog", "unstarted", "started"\] \}/,
        /description: \{ contains: \$line \}/,
        /nodes \{ id identifier title url trashed state \{ type \} description createdAt \}/,
      ],
    ],
  },
  github: {
    tracker: "GitHub",
    made: { name: "#12", link: ghLink(12) },
    readsLabels: false,
    tell: (t, pages, labels) => {
      const gh = fakeGhIssues(t, [...pages.map((_, i) => ghOpen(pages, i)), ghHome(labels), GH_MADE]);
      return () => gh.calls().map(({ args }) => {
        const { query, ...variables } = { ...givenIn(args), ...givenIn(args, "-F") };
        return { query: query!, variables };
      });
    },
    reads: (_, label) => [HERE, { ...HERE, label }],
    label: /label\(name: \$label\) \{ id name \}/,
    // GitHub takes the one id as a list of one, and with none, gh isn't given it.
    issue: ["createIssue", (title, body, [labelIds]) => ({ repositoryId: "home", title, body, ...(labelIds === undefined ? {} : { labelIds }) })],
    comment: ["addComment", (subjectId, body) => ({ subjectId, body })],
    finds: [
      () => HERE,
      [/issues\(states: OPEN, first: 50, after: \$after, orderBy: \{ field: CREATED_AT, direction: DESC \}\)/, /nodes \{ \.\.\.name body viewerDidAuthor \}/, /\bviewerPermission\b/],
    ],
  },
};

/** What gh prints when hive asks it for the page `i` of a repo's open issues, the newest first, as an account that has `permission` there. */
const ghOpen = (pages: Kept[][], i = 0, permission: string | null = "WRITE") => {
  const nodes = pages[i]!.toSorted((a, b) => b.number - a.number).map(({ number, text, other = false }) => ({ id: `id-${number}`, number, title: "Fix the timer", url: ghLink(number), state: "OPEN", body: text, viewerDidAuthor: !other }));
  return JSON.stringify({ data: { repository: { nameWithOwner: "acme/api", viewerPermission: permission, issues: { nodes, pageInfo: pageInfo(pages, i) } } } });
};
/** What it prints for the repo and its label, when there is one. */
const ghHome = (labels: object[]) => JSON.stringify({ data: { repository: { id: "home", nameWithOwner: "acme/api", viewerPermission: "WRITE", label: labels[0] ?? null } } });
/** What it prints once it has made the issue. */
const GH_MADE = JSON.stringify({ data: { createIssue: { issue: { id: "id-12", number: 12, title: "Fix the timer", url: ghLink(12), state: "OPEN" } } } });

/** The name of the mutation in each query that is one. */
const changesOf = (asked: { query: string }[]) => asked.filter(({ query }) => query.startsWith("mutation")).map(({ query }) => [...query.matchAll(/(\w+)\(input/g)].map(([, name]) => name).join());

/** Each row is the labels that a tracker has of the name that a routine's card asks for, and the ids of those that its issue gets. It is Linear, unless `place` says otherwise. */
const PICKED: [what: string, label: string, has: object[], gets: string[], place?: "github"][] = [
  ["has the label in the team", "Flow/research", [ELSEWHERE, labelled("own", "Flow", "home")], ["own"]],
  ["has the label in the whole workspace", "Flow/research", [ELSEWHERE, labelled("all", "Flow", null)], ["all"]],
  ["has no such label", "Flow/research", [], []],
  ["has the label only in another team", "Flow/research", [ELSEWHERE], []],
  ["has one of that name in another group, and one in none", "Flow/research", [labelled("type", "Type", "home"), labelled("alone", null, "home")], []],
  ["has the label, which is in no group", "research", [labelled("flow", "Flow", "home"), labelled("alone", null, "home")], ["alone"]],
  ["has the label", "Flow/research", [{ id: "own", name: "Flow/research" }], ["own"], "github"],
  ["has no such label", "Flow/research", [], [], "github"],
  ["has the label only in other capitals", "Flow/research", [{ id: "small", name: "flow/research" }], [], "github"],
];

/** What Linear answers as a routine's card is put in an issue, with `open` as what it finds of the issues there, and `labels` as its labels, of which it gives those with the name asked for. An issue that it makes is LAB-12. The team has the statuses of STATES, or none of the type unstarted when `unstarted` is false. */
const forRoutine = (open: object[], labels: object[], unstarted = true) => (query: string, variables: Record<string, string>) => ({
  data: /issues\(/.test(query) ? { issues: { nodes: open } }
    : /teams\(/.test(query) ? { teams: { nodes: [{ id: "home", key: "LAB", name: "Lab" }] } }
    : /team\(/.test(query) ? { team: { states: { nodes: unstarted ? STATES[variables.type!] : [] } } }
    : /issueLabels\(/.test(query) ? { issueLabels: { nodes: labels.filter((label) => (label as { name: string }).name === variables.name) } }
    : /commentCreate\(/.test(query) ? { commentCreate: { success: true } }
    : { issueCreate: { issue: linearIssue({ number: 12, title: "Fix the timer" }) } },
});

for (const [what, label, has, gets, place = "LAB"] of PICKED) {
  const { tracker, made, readsLabels, tell, reads, label: asksLabel, issue: [mutation, make] } = KEEPERS[place];
  test(`a routine's card becomes a ${tracker} issue that is part of no other, ${gets.length > 0 ? "with" : "without"} its label, when ${tracker} ${what}`, async (t) => {
    const told = tell(t, [[]], has);
    const put = await putInIssue(place, { title: "Fix the timer", text: "It failed in 3 of 10 runs.", label, from: "Made by a routine." }, ["Space/acme"]);
    assert.deepEqual(put, { issue: { id: "id-12", title: "Fix the timer", ...made }, isNew: true, labelled: gets.length > 0, readsLabels });

    const asked = told();
    assert.deepEqual(asked.slice(0, -1).map(({ variables }) => variables), reads("Made by a routine.", label));
    assert.match(asked.at(-2)!.query, asksLabel, "it is asked for them, which the stand-in gives unasked");
    // All that it changes is the new issue, so it makes no label.
    assert.deepEqual(changesOf(asked), [mutation]);
    const { query, variables } = asked.at(-1)!;
    assert.deepEqual(inputOf(query, variables), make("Fix the timer", "It failed in 3 of 10 runs.\n\nMade by a routine.", gets));
  });
}

const FLOW = labelled("flow", "Flow", "home");
/** The name of a label in its group. */
const nameIn = (label: string) => label.split("/")[1]!;
const REPO = labelled("repo", "Repo", "home", "api");
/** Each row is the labels that Linear has, beside those of other names, the labels of the repo's space and of the repo in it, or none when it is in none, the ids that a routine's issue gets, and whether it has the routine's own label. */
const SPACED: [what: string, has: object[], labels: string[], gets: string[], labelled: boolean][] = [
  ["the team has the space's label", [FLOW, labelled("space", "Space", "home", "acme")], ["Space/acme"], ["flow", "space"], true],
  ["the whole workspace has the space's label", [FLOW, labelled("space", "Space", null, "acme")], ["Space/acme"], ["flow", "space"], true],
  ["only another team has the space's label", [FLOW, labelled("space", "Space", "web", "acme")], ["Space/acme"], ["flow"], true],
  ["there is no label for the space", [FLOW, labelled("other", "Type", "home", "acme")], ["Space/acme"], ["flow"], true],
  ["there is the space's label, and not the routine's", [labelled("space", "Space", "home", "acme")], ["Space/acme"], ["space"], false],
  ["the repo is in no space", [FLOW, labelled("space", "Space", "home", "acme")], [], ["flow"], true],
  ["the team has the space's label and the repo's", [FLOW, labelled("space", "Space", "home", "acme"), REPO], ["Space/acme", "Repo/api"], ["flow", "space", "repo"], true],
  ["the team has the space's label, and none for the repo", [FLOW, labelled("space", "Space", "home", "acme")], ["Space/acme", "Repo/api"], ["flow", "space"], true],
  ["there is the repo's label, and neither the routine's nor the space's", [REPO], ["Space/acme", "Repo/api"], ["repo"], false],
];

for (const [what, has, labels, gets, isLabelled] of SPACED) {
  test(`when ${what}, a routine's Linear issue gets ${gets.join(" and ")}, and hive makes no label`, async (t) => {
    const requests = fakeLinear(t, forRoutine([], has));
    const put = await putInIssue("LAB", { title: "Fix the timer", text: "It failed in 3 of 10 runs.", label: "Flow/research", from: "Made by a routine." }, labels);
    assert.equal(put.isNew && put.labelled, isLabelled);

    const asked = requests.map(({ init }) => JSON.parse(init.body as string) as { query: string; variables: Record<string, string> });
    const names = asked.filter(({ query }) => /issueLabels\(/.test(query)).map(({ variables }) => variables.name);
    assert.deepEqual(names, ["research", ...labels.map(nameIn)]);
    assert.deepEqual(changesOf(asked), ["issueCreate"]);
    const { query, variables } = asked.at(-1)!;
    assert.deepEqual(inputOf(query, variables), KEEPERS.LAB.issue[1]("Fix the timer", "It failed in 3 of 10 runs.\n\nMade by a routine.", gets));
  });
}

/** Each row is the labels that Linear has, the labels of the repo's space and of the repo in it, or none when it is in none, and the ids that each sub-issue of a breakdown gets. */
const SUB_SPACED: [what: string, has: object[], labels: string[], gets: string[]][] = [
  ["the team has the space's label", [labelled("space", "Space", "home", "acme"), labelled("type", "Type", "home", "acme")], ["Space/acme"], ["space"]],
  ["the whole workspace has the space's label", [labelled("space", "Space", null, "acme")], ["Space/acme"], ["space"]],
  ["only another team has the space's label", [labelled("space", "Space", "web", "acme")], ["Space/acme"], []],
  ["there is no label for the space", [labelled("other", "Type", "home", "acme")], ["Space/acme"], []],
  ["the repo is in no space", [labelled("space", "Space", "home", "acme")], [], []],
  ["the team has the space's label and the repo's", [labelled("space", "Space", "home", "acme"), REPO], ["Space/acme", "Repo/api"], ["space", "repo"]],
  ["the team has the space's label, and none for the repo", [labelled("space", "Space", "home", "acme")], ["Space/acme", "Repo/api"], ["space"]],
];

for (const [what, has, labels, gets] of SUB_SPACED) {
  test(`when ${what}, each sub-issue of a Linear breakdown gets ${gets.length > 0 ? gets.join(" and ") : "no label"}, and hive makes no label`, async (t) => {
    let made = 10;
    const requests = fakeLinear(t, (query: string, variables: Record<string, string>) => ({
      data: /team\(/.test(query) ? { team: { states: { nodes: STATES[variables.type!] } } }
        : /issueLabels\(/.test(query) ? { issueLabels: { nodes: has.filter((label) => (label as { name: string }).name === variables.name) } }
        : /issueRelationCreate\(/.test(query) ? { issueRelationCreate: { success: true } }
        : /issueCreate\(/.test(query) ? { issueCreate: { issue: linearIssue({ number: ++made, title: variables.title! }) } }
        : { issue: linearIssue({ number: 10, title: "Export orders" }) },
    }));
    const own: Slice[] = [{ title: "Download a CSV", text: "A button.", needs: [] }, { title: "Keep the filters", text: "The ones on screen.", needs: [1] }];
    await breakDown("https://linear.app/acme/issue/LAB-10", own, [], () => {}, labels);

    const asked = requests.map(({ init }) => JSON.parse(init.body as string) as { query: string; variables: Record<string, string> });
    const names = asked.filter(({ query }) => /issueLabels\(/.test(query)).map(({ variables }) => variables.name);
    assert.deepEqual(names, [...labels, ...labels].map(nameIn), "it looks up only the labels that it is given");
    assert.deepEqual(changesOf(asked), ["issueCreate", "issueCreate", "issueRelationCreate"]);
    const creates = asked.filter(({ query }) => /issueCreate\(/.test(query)).map(({ query, variables }) => inputOf(query, variables));
    assert.deepEqual(creates, [
      { teamId: "home", parentId: "id-10", stateId: "todo", title: "Download a CSV", description: "A button.", labelIds: gets },
      { teamId: "home", parentId: "id-10", stateId: "todo", title: "Keep the filters", description: "The ones on screen.", labelIds: gets },
    ]);
  });
}

/** Each row is an issue that hive makes in Linear, made in a team with no status of the type unstarted. It gives back what Linear was asked to make. */
const UNSTARTED_NONE: [what: string, make: (t: TestContext) => Promise<object[]>, made: object][] = [
  [
    "a breakdown's sub-issue",
    async (t) => {
      const asked = MAKERS.Linear!.tell(t, [{ number: 10, title: "Export orders" }, { number: 11, title: "Download a CSV" }], false);
      await breakDown(MAKERS.Linear!.link(10), [{ title: "Download a CSV", text: "A button.", needs: [] }], [], () => {}, []);
      return asked();
    },
    { teamId: "home", parentId: "id-10", title: "Download a CSV", description: "A button.", labelIds: [] },
  ],
  [
    "a routine's issue",
    async (t) => {
      const requests = fakeLinear(t, forRoutine([], [labelled("own", "Flow", "home")], false));
      await putInIssue("LAB", { title: "Fix the timer", text: "It failed in 3 of 10 runs.", label: "Flow/research", from: "Made by a routine." }, []);
      const asked = requests.map(({ init }) => JSON.parse(init.body as string)).filter(({ query }) => query.startsWith("mutation"));
      return asked.map(({ query, variables }) => inputOf(query, variables));
    },
    { teamId: "home", title: "Fix the timer", description: "It failed in 3 of 10 runs.\n\nMade by a routine.", labelIds: ["own"] },
  ],
];

for (const [what, make, made] of UNSTARTED_NONE) {
  test(`${what} in a Linear team with no status of the type unstarted is made with no status, so it goes in the team's default`, async (t) => {
    assert.deepEqual(await make(t), [made]);
  });
}

const FROM = "Made by hive's routine flaky-tests, in the repo api.";
/** An issue with the line FROM. The higher its number, the newer it is. */
const routines = (number: number, text = `It failed in 1 of 10 runs.\n\n${FROM}`, closed = false): Kept => ({ number, text, closed });

/** Each row is the issues that a tracker gives for a routine's line, and the id of the one that gets the new findings as a comment, or null when they go to a new issue. It is for each place, unless `only` names one. `then` is the next page of issues. */
const FOUND: [what: string, has: Kept[], gets: string | null, only?: "LAB" | "github", then?: Kept[]][] = [
  ["an open issue has its line", [routines(3)], "id-3"],
  ["an open issue has its line above what a human added", [routines(3, `It failed.\n\n${FROM}  \n\nSeen on CI too.`)], "id-3"],
  ["two open issues have its line, the newest last", [routines(3), routines(5)], "id-5"],
  ["the newest issue with its line is closed, and an older one is open", [routines(5, undefined, true), routines(3)], "id-3", "LAB"], // GitHub is asked only for those that are open.
  ["the issue with its line is closed", [routines(3, undefined, true)], null, "LAB"],
  ["the open issue is another routine's", [routines(3, "Made by hive's routine slow-tests, in the repo api.")], null],
  ["the open issue is another repo's", [routines(3, "Made by hive's routine flaky-tests, in the repo web.")], null],
  ["an open issue has its line only inside another", [routines(3, `It is like the one that says: ${FROM}`)], null],
  ["an open issue has no text", [routines(3, "")], null],
  ["an open issue has its line among others that were edited on the web", [routines(3, `It failed.\r\n\r\n${FROM}\r\n\r\nSeen on CI too.`)], "id-3", "github"],
  ["another account wrote the newest issue with its line", [{ ...routines(5), other: true }, routines(3)], "id-3", "github"],
  ["another account wrote the open issue with its line", [{ ...routines(3), other: true }], null, "github"],
  ["the open issue with its line is on the second page", [routines(5, "Another.")], "id-3", "github", [routines(3)]],
  ["a newer issue has more text than a child process gives by default", [routines(5, "x".repeat(2_000_000)), routines(3)], "id-3", "github"],
];

for (const place of ["LAB", "github"] as const) {
  const { tracker, tell, issue: [makes], comment: [adds, comment], finds: [variables, has] } = KEEPERS[place];
  for (const [what, open, gets, only = place, then] of FOUND) {
    if (only !== place) continue;
    test(`when ${what}, a routine's card becomes ${gets === null ? "a new issue" : "a comment on that, and no issue"} in ${tracker}`, async (t) => {
      const told = tell(t, then === undefined ? [open] : [open, then], []);
      const put = await putInIssue(place, { title: "Fix the timer", text: "It failed in 3 of 10 runs.", label: "Flow/research", from: FROM }, ["Space/acme"]);
      assert.deepEqual([put.isNew, put.issue.id], [gets === null, gets ?? "id-12"]);

      const asked = told();
      assert.deepEqual(changesOf(asked), [gets === null ? makes : adds]);
      const last = asked.at(-1)!;
      if (gets !== null) assert.deepEqual(inputOf(last.query, last.variables), comment(gets, "It failed in 3 of 10 runs."));

      assert.deepEqual(asked[0]!.variables, variables(FROM));
      for (const part of has) assert.match(asked[0]!.query, part, "it is asked for all that hive goes by, which the stand-in gives unasked");
      if (then !== undefined) assert.deepEqual(asked[1], { query: asked[0]!.query, variables: { ...variables(FROM), after: "cursor-1" } });
    });
  }
}

const CASE = "test/timer.test.ts > the timer ends";

test("the line of a step's card for a failed case is plain text, with no more of the case than a short hash", () => {
  assert.match(fromOfCase("api", CASE), /^Made by hive for the failed case [0-9a-f]{12}, in the repo api\.$/);
});

/** Each row is the case that a step's card is for, and the repo, beside an open issue that hive made for CASE in the repo api, and whether that issue is the one for it. */
const CASES: [what: string, repo: string, testCase: string, same: boolean][] = [
  ["the same case", "api", CASE, true],
  ["the same case, with its spaces made otherwise", "api", `  test/timer.test.ts  >\tthe timer   ends\n`, true],
  ["another case", "api", "test/timer.test.ts > the timer starts", false],
  ["the same case in another repo", "web", CASE, false],
];

for (const place of ["LAB", "github"] as const) {
  const { tracker, tell, issue: [makes], comment: [adds] } = KEEPERS[place];
  for (const [what, repo, testCase, same] of CASES) {
    test(`a step's card for ${what} becomes ${same ? "a comment on the open issue for the failed case" : "a new issue"} in ${tracker}`, async (t) => {
      const told = tell(t, [[{ number: 3, text: `It failed.\n\n${fromOfCase("api", CASE)}` }]], []);
      const put = await putInIssue(place, { title: "Fix the timer", text: "It failed again.", label: "Flow/research", from: fromOfCase(repo, testCase) }, []);
      assert.deepEqual([put.isNew, put.issue.id], [!same, same ? "id-3" : "id-12"]);
      assert.deepEqual(changesOf(told()), [same ? adds : makes]);
    });
  }
}

const REFUSES = /can't manage the issues of acme\/api, .*Triage/;
const DOWN = new Error("It is down.");
/** Each row is why a routine's card can't be put in an issue on GitHub: what gh answers in turn, what hive says, and what it had asked GitHub to change. */
const NOT_KEPT: [what: string, answers: (string | Error)[], why: RegExp, changes: string[]][] = [
  ["the account may only read the repo", [ghOpen([[]], 0, "READ")], REFUSES, []],
  ["the account has no role in the repo", [ghOpen([[]], 0, null)], REFUSES, []],
  ["the account may only read the repo, where it wrote the routine's open issue", [ghOpen([[routines(3)]], 0, "READ")], REFUSES, []],
  ["gh can't give the open issues", [DOWN], /couldn't look for the open issue .*: It is down\./, []],
  ["gh can't give the second page of them", [ghOpen([[], []]), DOWN], /couldn't look for the open issue .*: It is down\./, []],
  ["gh can't give the label", [ghOpen([[]]), DOWN], /: It is down\./, []],
  ["gh doesn't add the comment", [ghOpen([[routines(3)]]), DOWN], /couldn't add a comment to #3 Fix the timer, https:\/\/github\.com\/acme\/api\/issues\/3: It is down\./, ["addComment"]],
  ["gh doesn't make the issue", [ghOpen([[]]), ghHome([]), DOWN], /couldn't make the issue Fix the timer: It is down\./, ["createIssue"]],
];

for (const [what, answers, why, changes] of NOT_KEPT) {
  test(`when ${what}, a routine's card is put in no issue, and hive says why`, async (t) => {
    const gh = fakeGhIssues(t, answers);
    await assert.rejects(putInIssue("github", { title: "Fix the timer", text: "It failed in 3 of 10 runs.", label: "Flow/research", from: FROM }, ["Space/acme"]), (error) => {
      assert.ok(error instanceof HiveError, String(error));
      assert.match(error.message, why);
      return true;
    });
    assert.deepEqual(changesOf(gh.calls().map(({ args }) => ({ query: givenIn(args).query! }))), changes);
  });
}

/** Each row is why GitHub says that an issue is closed, which is null when it is open, and how the issue stands for a card that waits for it. */
const ENDS: [reason: string | null, end: string][] = [
  [null, "open"],
  ["COMPLETED", "done"],
  ["NOT_PLANNED", "dropped"],
];

for (const [reason, end] of ENDS) {
  test(`a GitHub issue that is ${reason === null ? "open" : `closed as ${reason}`} is ${end} for a card that waits for it`, async (t) => {
    const told = { number: 12, title: "Fix the timer", closed: reason !== null };
    const gh = fakeGhIssues(t, [ghIssue(told), JSON.stringify({ data: { repository: { issue: { stateReason: reason } } } })]);
    assert.deepEqual(await endsOf([{ id: "id-12", name: "#12", title: told.title, link: GITHUB }]), [end]);
    const asked = gh.calls().map(({ args }) => givenIn(args).query!.includes("stateReason"));
    assert.deepEqual(asked, reason === null ? [false] : [false, true], "only a closed one is asked for why");
  });
}

test("an issue in a repo that isn't yours to change is never broken down",async (t) => {
  fakeGhIssue(t, ghIssue({ number: 12, title: "Export orders" }));
  assert.equal((await readCard(GITHUB)).issue, GITHUB);
  fakeGhIssue(t, ghIssue({ number: 12, title: "Export orders" }).replace('"WRITE"', '"READ"'));
  assert.equal((await readCard(GITHUB)).issue, undefined);
});

/** Each tracker: what it calls an issue, the issue's link, how it is made to tell of one and then close it, and then the same of its parent when that is given, and the change it is asked for to close the one with the id `id`. `changes` is all those it was asked for. */
const CLOSERS: [tracker: string, name: string, link: string, tell: (t: TestContext, told: Told, parent?: Told) => { changes: () => object[] }, change: (id: string) => object][] = [
  [
    "GitHub",
    "#12",
    GITHUB,
    (t, told, parent) => {
      const gh = fakeGhIssues(t, [ghIssue(told), "{}", ...(parent === undefined ? [] : [ghIssue(parent), "{}"])]);
      const given = (args: string[], name: string) => args.find((arg) => arg.startsWith(`${name}=`))?.slice(name.length + 1) ?? "";
      const changes = () => gh.calls().map(({ args }) => args).filter((args) => given(args, "query").startsWith("mutation"));
      return { changes: () => changes().map((args) => inputOf(given(args, "query"), { issue: given(args, "issue") })) };
    },
    (id) => ({ issueId: id, stateReason: "COMPLETED" }),
  ],
  ["Linear", "LAB-12", "https://linear.app/acme/issue/LAB-12", closingLinear, (id) => ({ issue: id, state: "done" })],
];

for (const [tracker, name, link, tell, change] of CLOSERS) {
  const told: Told = { number: 12, title: "Keep the filters", text: "The ones on screen.", parent: { number: 10, title: "Export orders" } };

  test(`a ${tracker} issue is closed as done by its card, and the one it is part of is left open`, async (t) => {
    tell(t, told);
    const { card } = await readCard(link);
    const { changes } = tell(t, told);
    assert.deepEqual((await closeIssue(card))!.closing, { name, link, closed: "now" });
    assert.deepEqual(changes(), [change("id-12")]);
  });

  test(`the issue that a ${tracker} one was the last open part of is closed as done, also when ${tracker} still has that one as open`, async (t) => {
    const parent: Told = { number: 10, title: "Export orders", subIssues: [{ ...told, closed: false }, { number: 11, title: "Pick the dates", closed: true }] };
    const { changes } = tell(t, told, parent);
    const closed = (await closeIssue(`${name} Keep the filters\n\nLink: ${link}`))!;
    assert.deepEqual((await closed.closeParent?.())?.closing, { name: name.replace("12", "10"), link: link.replace("12", "10"), closed: "now" });
    assert.deepEqual(changes(), [change("id-12"), change("id-10")]);
  });

  test(`a ${tracker} issue that is closed already is left as it is`, async (t) => {
    const { changes } = tell(t, { ...told, closed: true });
    assert.deepEqual((await closeIssue(`${name} Keep the filters\n\nLink: ${link}`))!.closing, { name, link, closed: "before" });
    assert.deepEqual(changes(), []);
  });
}

/** Each tracker: what it calls an issue, the issue's link, what it calls the place that one is in, how it is made to tell of the issue `told` and then of each page of what that blocks, what each query for a page has in it, and what it says parks an issue in the backlog. What `tell` gives back is each query that it got, with its variables. */
const PAGED: [tracker: string, name: (number: number) => string, link: (number: number, home?: string) => string, place: string, tell: (t: TestContext, told: Told, pages: Told[][]) => () => Record<string, string>[], has: RegExp[], backlog: string | null][] = [
  [
    "GitHub",
    (number) => `#${number}`,
    ghLink,
    "repo",
    (t, told, pages) => {
      const nodes = (page: Told[]) => (JSON.parse(ghIssue(told, page)) as { data: { node: { blocking: { nodes: object[] } } } }).data.node.blocking.nodes;
      const gh = fakeGhIssues(t, [ghIssue(told), ...pages.map((page, i) => JSON.stringify({ data: { node: { blocking: { nodes: nodes(page), pageInfo: pageInfo(pages, i) } } } }))]);
      return () => gh.calls().map(({ args }) => givenIn(args));
    },
    [/\bblocking\(first: 50, after: \$after\)/, /nodes \{ \.\.\.name repository \{ id \} \}/],
    null,
  ],
  [
    "Linear",
    (number) => `LAB-${number}`,
    (number) => `https://linear.app/acme/issue/LAB-${number}`,
    "team",
    (t, told, pages) => {
      const other = [{ type: "related", relatedIssue: linearIssue({ number: 14, title: "Issue 14" }) }, { type: "duplicate", relatedIssue: linearIssue({ number: 16, title: "Issue 16" }) }];
      const requests = fakeLinear(t, (query: string, { after }: Record<string, string>) => {
        if (!/\brelations\(/.test(query)) return { data: { issue: linearIssue(told) } };
        const page = after === undefined ? 0 : Number(after.replace("cursor-", ""));
        const nodes = [...pages[page]!.map((issue) => ({ type: "blocks", relatedIssue: linearIssue(issue) })), ...other];
        return { data: { issue: { relations: { nodes, pageInfo: pageInfo(pages, page) } } } };
      });
      return () => requests.map(({ init }) => JSON.parse(init.body as string) as { query: string; variables: object }).map(({ query, variables }) => ({ query, ...variables }));
    },
    [/\brelations\(first: 50, after: \$after, includeArchived: true\)/, /relatedIssue \{ \.\.\.name team \{ id \} state \{ name type \} \}/],
    "Backlog",
  ],
];

for (const [tracker, name, link, place, tell, has, backlog] of PAGED) {
  test(`what a ${tracker} issue blocks is read from every page, also the closed, with which is in another ${place}, and which its status parks`, async (t) => {
    const blocked = (number: number, more: Partial<Told> = {}): Told => ({ number, title: `Issue ${number}`, ...more });
    const blocks = [[blocked(13)], [blocked(15, { team: "other" }), blocked(18, { state: "backlog" }), blocked(19, { state: "triage" }), blocked(20, { state: "unstarted" })], [blocked(17, { closed: true })]];
    const asked = tell(t, { number: 12, title: "Keep the filters", closed: true }, blocks);
    const { dependents } = (await closeIssue(`${name(12)} Keep the filters\n\nLink: ${link(12)}`))!;
    assert.equal(asked().length, 1, "they are read only when asked for");
    const issue = (number: number, elsewhere: string | null = null, parked: string | null = null) => ({ id: `id-${number}`, name: name(number), title: `Issue ${number}`, link: link(number, elsewhere === null ? undefined : "other"), elsewhere, parked, readsLabels: tracker === "Linear" });
    const triage = backlog === null ? null : "Triage";
    assert.deepEqual(await dependents?.(), [issue(13), issue(15, place), issue(18, null, backlog), issue(19, null, triage), issue(20), issue(17)]);
    const pages = asked().slice(1);
    assert.deepEqual(pages.map(({ query, ...variables }) => variables), [{ id: "id-12" }, { id: "id-12", after: "cursor-1" }, { id: "id-12", after: "cursor-2" }]);
    for (const { query } of pages) {
      for (const part of has) assert.match(query!, part);
      assert.doesNotMatch(query!, /fragment blockers/, `${tracker} refuses a query with a fragment that it doesn't use`);
    }
  });
}

/** Each row is a card that came from no issue, though it may look like it. */
const NO_ISSUE: [what: string, card: string][] = [
  ["is only text", "Add a --json flag"],
  ["has a link but not the issue's name", `Fix the filters\n\nLink: ${GITHUB}`],
  ["has the link of another issue than it names", `#13 Keep the filters\n\nLink: ${GITHUB}`],
  ["has a link further down", `#12 is wrong\n\nIt fails.\n\nLink: ${GITHUB}`],
  ["says more after the link", `#12 is wrong\n\nLink: ${GITHUB} and others`],
  ["has a link to what hive can't read", "#12 Keep the filters\n\nLink: https://example.com/issues/12"],
];

for (const [what, card] of NO_ISSUE) {
  test(`a card that ${what} closes nothing`, async (t) => {
    const gh = fakeGhIssue(t, "{}");
    const requests = fakeLinear(t, {});
    assert.equal(await closeIssue(card), null);
    assert.deepEqual([gh.calls(), requests], [[], []]);
  });
}

/** Each row is what LINEAR_API_KEY is, the key that Linear gets, what the keychain is asked, and what has Linear asked when that isn't reading a card. */
const KEYS: [what: string, set: string | null, key: string, asked: string[], ask?: () => Promise<unknown>][] = [
  ["isn't set", null, "lin_api_keychain", ["find-generic-password -s hive-linear -w"]],
  ["is blank", " ", "lin_api_keychain", ["find-generic-password -s hive-linear -w"]],
  ["is set", KEY, KEY, []],
  ["is set, and another key is given to check", KEY, "lin_api_pasted", [], () => checkKey(" lin_api_pasted\n", "the box")],
];

for (const [what, set, key, asked, ask = () => readCard(LINEAR)] of KEYS) {
  test(`when LINEAR_API_KEY ${what}, the keychain is asked ${asked.length === 0 ? "nothing" : "for the key"}`, async (t) => {
    const requests = fakeLinear(t, { data: { issue: ISSUE } }, 200, set);
    const keychain = fakeKeychain(t, "lin_api_keychain");
    await ask();
    assert.deepEqual(requests.map(({ init }) => new Headers(init.headers).get("Authorization")), [key]);
    assert.deepEqual(keychain(), asked);
  });
}

/** Each row is what else in Linear counts as closed, beside an issue that is completed. */
const CLOSED: [what: string, issue: object][] = [
  ["canceled", { state: { type: "canceled" } }],
  ["a duplicate", { state: { type: "duplicate" } }],
  ["in the trash", { trashed: true }],
];

for (const [what, differs] of CLOSED) {
  test(`a Linear issue that is ${what} doesn't start`, async (t) => {
    fakeLinear(t, { data: { issue: { ...ISSUE, ...differs } } });
    await assert.rejects(readCard(LINEAR), { message: /^LAB-123 Export orders is closed, so hive doesn't start it/ });
  });
}

const BEGUN: Told = { number: 12, title: "Keep the filters" };

/** A team whose first started status is Needs Human, where an issue goes only when its card asks. */
const NEEDS_HUMAN_FIRST = { ...STATES, started: [...STATES.started!, { id: "needs", name: "Needs Human", position: 0.5 }] };

/** Each row is an issue that no one is at work on, what differs in it, and its team's states. The issue is moved to the first of the team's started states by position, which the fake has second, other than Needs Human. */
const UNSTARTED: [what: string, differs: Partial<Told>, states?: typeof STATES][] = [
  ["in triage", { state: "triage" }],
  ["in the backlog", { state: "backlog" }],
  ["to do", { state: "unstarted" }],
  ["a sub-issue", { state: "backlog", parent: { number: 10, title: "Export orders" } }],
  ["to do, in a team whose Needs Human comes first,", { state: "unstarted" }, NEEDS_HUMAN_FIRST],
];

for (const [what, differs, states] of UNSTARTED) {
  test(`beginning a card of a Linear issue that is ${what} moves it to the team's In Progress`, async (t) => {
    const { changes } = closingLinear(t, { ...BEGUN, ...differs }, undefined, states);
    const { begin } = await readCard("LAB-12");
    assert.deepEqual(changes(), [], "reading moves nothing");
    assert.equal(await begin!(), "LAB-12 is now In Progress.");
    assert.deepEqual(changes(), [{ issue: "id-12", state: "progress" }]);
  });
}

test("a Linear issue that is in progress or in review gives nothing to begin, and is moved by nothing", async (t) => {
  const { requests, changes } = closingLinear(t, { ...BEGUN, state: "started" });
  const { begin } = await readCard("LAB-12");
  assert.equal(begin, undefined);
  assert.deepEqual([requests.length, changes()], [1, []]);
});

test("a blocked Linear issue in the backlog is refused, and moves nothing", async (t) => {
  const { requests, changes } = closingLinear(t, { ...BEGUN, state: "backlog", blockers: [{ number: 9, title: "Export orders" }] });
  await assert.rejects(readCard("LAB-12"), { message: /is blocked/ });
  assert.deepEqual([requests.length, changes()], [1, []]);
});

const begun = (query: RegExp, answer: object) => (asked: string, variables?: Record<string, string>) => (query.test(asked) ? answer : closing({ ...BEGUN, state: "backlog" })(asked, variables));

/** Each row is why an issue can't be moved: how that comes about, and what the one line says after the issue's name. */
const NOT_MOVED: [what: string, spoil: (t: TestContext) => void, reason: RegExp][] = [
  ["the key may not write, and Linear quotes it", (t) => fakeLinear(t, begun(/^mutation/, { errors: [{ message: `Invalid scope for ${KEY}` }] })), /Invalid scope for <the key> Check that the key in LINEAR_API_KEY may write/],
  ["there is no network", (t) => t.mock.method(globalThis, "fetch", () => Promise.reject(new TypeError(`fetch failed ${KEY}`))), /Couldn't reach Linear/],
  ["the team has no started status", (t) => fakeLinear(t, begun(/team\(/, { data: { team: { states: { nodes: [] } } } })), /no status that is for work in hand/],
  ["Linear doesn't do it", (t) => fakeLinear(t, begun(/^mutation/, { data: { issueUpdate: { success: false } } })), /it gave no reason/],
];

for (const [what, spoil, reason] of NOT_MOVED) {
  test(`when ${what}, a card can begin all the same, and one line says why the issue is not moved`, async (t) => {
    closingLinear(t, { ...BEGUN, state: "backlog" });
    const { begin } = await readCard("LAB-12");
    spoil(t);
    const line = await begin!();
    assert.match(line, /^hive couldn't move LAB-12 to In Progress, so move it yourself: https:\/\/linear\.app\/acme\/issue\/LAB-12\. /);
    assert.match(line, reason);
    assert.doesNotMatch(line, /\n/);
    assert.ok(!line.includes(KEY), line);
  });
}

test("a Linear issue in the trash is no one's sub-issue or blocker", async (t) => {
  const trashed = { ...OTHER, trashed: true, inverseRelations: all([]) };
  fakeLinear(t, { data: { issue: { ...ISSUE, inverseRelations: all([{ type: "blocks", issue: trashed }]), children: all([trashed]) } } });
  assert.match((await readCard(LINEAR)).card, /^LAB-123 Export orders\n/);
});

const missing = { errors: [{ message: "Entity not found: Issue" }] };
const refused = { errors: [{ message: "Authentication required", extensions: { code: "AUTHENTICATION_ERROR" } }] };
const pull = JSON.stringify({ data: { repository: { nameWithOwner: "acme/api", issueOrPullRequest: { __typename: "PullRequest" } } } });
const unread = { nodes: [], pageInfo: { hasNextPage: true } };

/** Each row is a card that can't be read: what is wrong, the link or name given, how that comes about, and what hive says. */
const UNREADABLE: [what: string, link: string, spoil: (t: TestContext) => void, reason: RegExp][] = [
  ["gh is missing", GITHUB, (t) => setEnv(t, "PATH", "/nowhere"), /gh isn't installed.*cli\.github\.com/],
  ["gh is signed out", GITHUB, (t) => fakeGhIssue(t, "", 4, "To get started"), /isn't signed in.*gh auth login/],
  ["GitHub has no such issue", GITHUB, (t) => fakeGhIssue(t, "", 1, "Could not resolve to an issue"), /Could not resolve to an issue\nCheck the link.*gh auth status/],
  ["GitHub's issue is a pull request", GITHUB, (t) => fakeGhIssue(t, pull), /is a pull request/],
  ["a number is a pull request's", "#12", (t) => fakeGhIssue(t, pull), /^acme\/api#12 is a pull request, not an issue/],
  ["a number is given outside a GitHub repo", "#12", (t) => fakeGhIssue(t, "", 1, "unable to expand placeholder in query: no git remotes found"), /no git remotes found\nCheck the link or the name/],
  ["a name is given and there is no Linear key", "LAB-123", (t) => fakeLinear(t, {}, 200, null), /LINEAR_API_KEY isn't set.*Create a key/],
  ["a text is taken for a Linear name", "utf-8", (t) => fakeLinear(t, missing), /give UTF-8: Entity not found[^]*\nIf utf-8 isn't an issue but what you want done, say it in a few more words\.$/],
  ["there is no Linear key, and none in the keychain", LINEAR, (t) => fakeLinear(t, {}, 200, null), /LINEAR_API_KEY isn't set, .*keychain.*hive-linear.*Create a key/],
  ["Linear refuses the key in the keychain", LINEAR, (t) => (fakeLinear(t, refused, 400, null), fakeKeychain(t, KEY)), /refused the key in the keychain item hive-linear.*Create a new one/],
  ["the Linear key is empty", LINEAR, (t) => fakeLinear(t, {}, 200, " "), /LINEAR_API_KEY isn't set/],
  ["Linear refuses the key", LINEAR, (t) => fakeLinear(t, refused, 400), /refused the key in LINEAR_API_KEY.*Create a new one/],
  ["Linear refuses the key with no reason", LINEAR, (t) => fakeLinear(t, "", 401), /refused the key in LINEAR_API_KEY/],
  ["the Linear key can't be sent", LINEAR, (t) => fakeLinear(t, {}, 200, `${KEY}\n${KEY}`), /in LINEAR_API_KEY isn't a key.*Create a new one/],
  ["Linear has no such issue", LINEAR, (t) => fakeLinear(t, missing), /Entity not found: Issue\nCheck the link/],
  ["Linear quotes the key", LINEAR, (t) => fakeLinear(t, { errors: [{ message: `No access for ${KEY}` }] }), /No access for/],
  ["Linear is down", LINEAR, (t) => fakeLinear(t, "<html>", 503), /HTTP 503/],
  [
    "the Linear key is for another workspace",
    LINEAR,
    (t) => fakeLinear(t, { data: { issue: { ...ISSUE, url: "https://linear.app/other/issue/LAB-123/paint" } } }),
    /is for the workspace other, and the link is to acme/,
  ],
  [
    "Linear can't be reached",
    LINEAR,
    (t) => {
      fakeLinear(t, {});
      t.mock.method(globalThis, "fetch", () => Promise.reject(new TypeError(`fetch failed ${KEY}`)));
    },
    /Couldn't reach Linear/,
  ],
  ["an issue has too many relations", LINEAR, (t) => fakeLinear(t, { data: { issue: { ...ISSUE, inverseRelations: unread } } }), /LAB-123 has more relations than hive can read/],
  ["the page isn't an issue", "https://github.com/acme/api/pull/12", () => {}, /can't read a card from https:.*\/pull\/12\. .*paste/s],
  ["the link is broken", "https://[", () => {}, /can't read a card from/],
];

for (const [what, link, spoil, reason] of UNREADABLE) {
  test(`when ${what}, hive says why and what to do`, async (t) => {
    spoil(t);
    await assert.rejects(readCard(link), (error) => {
      assert.ok(error instanceof HiveError, String(error));
      assert.match(error.message, reason);
      assert.ok(!error.message.includes(KEY), "the key is never shown");
      return true;
    });
  });
}

const LISTED = (id: string, createdAt: string): OpenIssue => ({ id, identifier: `LAB-${id}`, title: `Issue ${id}`, url: `https://linear.app/acme/issue/LAB-${id}`, createdAt, state: { name: "Todo", type: "unstarted", position: 1 }, parent: null, labels: [], blockers: [], subIssues: [] });
/** A label as Linear gives it, from its name as hive gives it, which has its group in front when it has one. */
const labelIn = (full: string) => {
  const [group, name] = full.includes("/") ? full.split("/") as [string, string] : [null, full];
  return { name, parent: group === null ? null : { name: group } };
};
/** An open issue as Linear gives it, with relations of the types and from the issues in `relations`. `more` says that it has others too. Linear gives null for a sub-issue that isn't trashed. */
const inLinear = ({ blockers: _ours, labels, subIssues, ...issue }: OpenIssue, relations: [type: string, id: string][] = [], more = false) =>
  ({ ...issue, labels: { nodes: labels.map(labelIn) }, children: { nodes: subIssues.map(({ type, trashed }) => ({ trashed: trashed || null, state: { type } })) }, inverseRelations: { nodes: relations.map(([type, id]) => ({ type, issue: { id } })), pageInfo: { hasNextPage: more } } });

test("the open issues of a team are asked for by its key and the types of state in hand, and come newest first with their blockers, labels and sub-issues", async (t) => {
  const older = { ...LISTED("1", "2026-01-01T10:00:00.000Z"), subIssues: [{ type: "completed", trashed: false }, { type: "started", trashed: true }, { type: "backlog", trashed: false }] };
  const newest = { ...LISTED("3", "2026-03-01T10:00:00.000Z"), parent: { id: "id-1" }, labels: ["Space/api", "Bug"], blockers: [{ id: "2" }, { id: "1" }] };
  const middle = { ...LISTED("2", "2026-02-01T10:00:00.000Z"), blockers: [{ id: "1" }] };
  const answered = [
    inLinear(older),
    inLinear(newest, [["related", "7"], ["blocks", "2"], ["duplicate", "8"], ["blocks", "1"]]),
    inLinear(middle, [["blocks", "1"]], true),
  ];
  const requests = fakeLinear(t, { data: { issues: all(answered) } });
  assert.deepEqual(await openIssues("LAB"), [newest, middle, older], "every field is kept, the newest first whatever the order of Linear's answer, and one with more relations than are read is there too");
  const { query, variables } = JSON.parse(requests[0]!.init.body as string);
  assert.deepEqual(variables, { team: "LAB" });
  assert.match(query, /team: \{ key: \{ eq: \$team \} \}/);
  assert.match(query, /type: \{ in: \["triage", "backlog", "unstarted", "started"\] \}/);
  assert.match(query, /issues\(first: 25,/, "a page at a time");
  assert.doesNotMatch(query, /\bissues\([^)]*includeArchived/, "an issue that is archived is left out");
  assert.match(query, /children\(first: 50, includeArchived: true\) \{ nodes \{ trashed state \{ type \} \} \}/, "but not an archived sub-issue, as the watch archives those that are closed");
  assert.match(query, /id identifier title url createdAt state \{ name type position \} parent \{ id \}/);
  assert.match(query, /inverseRelations\(first: 20\) \{ nodes \{ type issue \{ id \} \} \}/);
  assert.match(query, /labels\(first: 20\) \{ nodes \{ name parent \{ name \} \} \}/, "each label with its group");
});

/** A page of the open issues in Linear's answer that has another after it, which the cursor `endCursor` asks for. */
const pageOf = (nodes: object[], endCursor: string) => ({ data: { issues: { nodes, pageInfo: { hasNextPage: true, endCursor } } } });

test("a team with more open issues than a page has them all listed, the newest first across the pages", async (t) => {
  const [first, second, third, fourth] = ["1", "2", "3", "4"].map((id) => LISTED(id, `2026-0${id}-01T10:00:00.000Z`)) as [OpenIssue, OpenIssue, OpenIssue, OpenIssue];
  const requests = fakeLinear(t, (_query: string, { after }: Record<string, string>) =>
    after === undefined ? pageOf([inLinear(third), inLinear(first)], "c1") : after === "c1" ? pageOf([inLinear(fourth)], "c2") : { data: { issues: all([inLinear(second)]) } });
  assert.deepEqual(await openIssues("LAB"), [fourth, third, second, first]);
  const asked = requests.map(({ init }) => JSON.parse(init.body as string) as { query: string; variables: object });
  assert.deepEqual(asked.map(({ variables }) => variables), [{ team: "LAB" }, { team: "LAB", after: "c1" }, { team: "LAB", after: "c2" }], "each page is asked for once, and none after the last");
  assert.match(asked[0]!.query, /^query \(\$team: String!, \$after: String\)/);
  assert.match(asked[0]!.query, /issues\(first: 25, after: \$after,/);
  assert.match(asked[0]!.query, /pageInfo \{ hasNextPage endCursor \}/);
});

/** Each row is what Linear has of the key LAB, and the team that is found. */
const TEAMS: [what: string, nodes: object[], found: object | null][] = [
  ["has the team", [{ key: "LAB", name: "Lab" }], { key: "LAB", name: "Lab" }],
  ["has no such team", [], null],
];

for (const [what, nodes, found] of TEAMS) {
  test(`when Linear ${what}, a team is looked for by its key`, async (t) => {
    const requests = fakeLinear(t, { data: { teams: { nodes } } });
    assert.deepEqual(await teamOf("LAB"), found);
    assert.deepEqual(JSON.parse(requests[0]!.init.body as string).variables, { key: "LAB" });
  });
}

/** Each row is why the issues can't be listed: how that comes about, and what hive says. */
const NOT_LISTED: [what: string, spoil: (t: TestContext) => void, reason: RegExp][] = [
  ["there is no Linear key", (t) => fakeLinear(t, {}, 200, null), /LINEAR_API_KEY isn't set, .*keychain.*hive-linear.*Create a key/],
  ["Linear refuses the key", (t) => fakeLinear(t, refused, 400), /refused the key in LINEAR_API_KEY.*Create a new one/],
  ["Linear can't be reached", (t) => (fakeLinear(t, {}), t.mock.method(globalThis, "fetch", () => Promise.reject(new TypeError(`fetch failed ${KEY}`)))), /^Couldn't reach Linear/],
  ["Linear gives an error", (t) => fakeLinear(t, { errors: [{ message: `Not allowed for ${KEY}` }] }), /^Linear couldn't list the open issues of the team LAB: Not allowed for <the key>\nCheck the team's key/],
  [
    "Linear gives an error for a later page",
    (t) => fakeLinear(t, (_query: string, { after }: Record<string, string>) => (after === undefined ? pageOf([inLinear(LISTED("1", "2026-01-01T10:00:00.000Z"))], "c1") : { errors: [{ message: "Too many requests" }] })),
    /^Linear couldn't list the open issues of the team LAB: Too many requests\nCheck the team's key/,
  ],
];

for (const [what, spoil, reason] of NOT_LISTED) {
  test(`when ${what}, hive says why and what to do about the open issues`, async (t) => {
    spoil(t);
    await assert.rejects(openIssues("LAB"), (error) => {
      assert.ok(error instanceof HiveError, String(error));
      assert.match(error.message, reason);
      assert.ok(!error.message.includes(KEY), "the key is never shown");
      return true;
    });
  });
}
