// Starts hive: none
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { test } from "node:test";
import { fakeGh, ghPull } from "./fake-claude.ts";

const OTHER = "https://gh.test/2";
const ROUNDS = 50;

/** Runs the fake gh, which `fakeGh` put first on the PATH, and gives back how it ended and what it printed. */
function gh(...args: string[]): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolve, reject) => {
    const run = spawn("gh", args, { stdio: ["ignore", "pipe", "pipe"] });
    let [out, err] = ["", ""];
    run.stdout.on("data", (chunk: Buffer) => (out += chunk));
    run.stderr.on("data", (chunk: Buffer) => (err += chunk));
    run.on("error", reject);
    run.on("close", (code) => resolve({ code, out, err }));
  });
}

const CREATE = "mutation($parent: ID!, $title: String!, $text: String!) { createIssue(input: { parentIssueId: $parent, title: $title, body: $text }) { issue { id number } } }";
const READ = "query($id: ID!) { node(id: $id) { id } }";
const subIssuesOf = (out: string) => (JSON.parse(out) as { data: { repository: { issueOrPullRequest: { subIssues: { nodes: { number: number; title: string }[] } } } } }).data.repository.issueOrPullRequest.subIssues.nodes;

test("two of the fake gh's changes at once both land, and a read beside them sees the file whole", async (t) => {
  for (const { name, start, calls, ended } of [
    {
      name: "auto-merge on two pull requests",
      start: (fake: ReturnType<typeof fakeGh>) => fake.set({ "card/a": ghPull(), "card/b": ghPull({ url: OTHER }) }),
      calls: [["pr", "merge", "https://gh.test/1", "--auto", "--squash"], ["pr", "merge", OTHER, "--auto", "--squash"], ["pr", "view", "card/a"]],
      ended: async () => {
        const seen = await Promise.all(["card/a", "card/b"].map((branch) => gh("pr", "view", branch)));
        return seen.map(({ out }) => (JSON.parse(out) as { autoMergeRequest: unknown }).autoMergeRequest !== null);
      },
    },
    {
      name: "two sub-issues of one issue",
      start: (fake: ReturnType<typeof fakeGh>) => fake.tell([{ number: 1, title: "Parent" }]),
      calls: [
        ["api", "graphql", "-f", `query=${CREATE}`, "-f", "parent=id-1", "-f", "title=One", "-f", "text=a"],
        ["api", "graphql", "-f", `query=${CREATE}`, "-f", "parent=id-1", "-f", "title=Two", "-f", "text=b"],
        ["api", "graphql", "-f", `query=${READ}`, "-f", "id=id-1"],
      ],
      ended: async () => {
        const subIssues = subIssuesOf((await gh("api", "graphql", "-f", `query=${READ}`, "-f", "id=id-1")).out);
        return [subIssues.map(({ title }) => title).sort().join(), new Set(subIssues.map(({ number }) => number)).size === 2];
      },
    },
  ]) {
    await t.test(name, async (t) => {
      const fake = fakeGh(t);
      const failed: string[] = [];
      const lost: unknown[] = [];
      for (let round = 0; round < ROUNDS; round++) {
        start(fake);
        for (const { code, err } of await Promise.all(calls.map((args) => gh(...args)))) if (code !== 0) failed.push(err);
        const seen = await ended();
        if (!seen.every((each) => each === true || each === "One,Two")) lost.push(seen);
      }
      assert.deepEqual({ failed, lost }, { failed: [], lost: [] });
    });
  }
});

test("a fake gh that ends early while it holds the lock frees it for the next one", async (t) => {
  const fake = fakeGh(t);
  fake.set({ "card/a": ghPull({ refuses: "GraphQL: Pull request is in clean status" }), "card/b": ghPull({ url: OTHER }) });
  assert.equal((await gh("pr", "merge", "https://gh.test/1", "--auto", "--squash")).code, 1);
  assert.equal((await gh("pr", "merge", "https://gh.test/3", "--auto", "--squash")).code, 1); // There is no such pull request, so the script throws.
  const started = Date.now();
  assert.equal((await gh("pr", "merge", OTHER, "--auto", "--squash")).code, 0);
  assert.ok(Date.now() - started < 3000, `it waited ${Date.now() - started}ms`);
});
