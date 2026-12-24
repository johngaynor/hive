// Starts hive: none
import assert from "node:assert/strict";
import { test } from "node:test";
import { git } from "../../src/git/git.ts";
import { githubRepoOf, isOnlyOnDisk, originRepoOf } from "../../src/git/github-repo.ts";
import { clonedRepo } from "../fake-claude.ts";

const at = (repo: string) => `https://github.com/${repo}.git`;

/** Each row is what a checkout has besides an origin that is a local folder: remotes by name, and settings of git's, and the repo on GitHub that it is of then. */
const REMOTES: [what: string, remotes: Record<string, string>, settings: Record<string, string>, repo: string | null][] = [
  ["no other remote", {}, {}, null],
  ["a remote on another host", { upstream: "https://gitlab.com/acme/api.git" }, {}, null],
  ["an upstream on another host, and a github", { upstream: "https://gitlab.com/acme/api.git", github: at("me/api") }, {}, "me/api"],
  ["an upstream, a github and an origin on GitHub", { github: at("me/api"), upstream: at("acme/api") }, { "remote.origin.url": at("you/api") }, "acme/api"],
  ["a github and an origin on GitHub", { github: at("me/api") }, { "remote.origin.url": at("you/api") }, "me/api"],
  ["an origin on GitHub, and a remote of another name", { another: at("me/api") }, { "remote.origin.url": at("you/api") }, "you/api"],
  ["only a remote of another name on GitHub", { another: at("me/api") }, {}, "me/api"],
  ["a remote that gh repo set-default marked, beside an upstream", { "my.fork": at("me/api"), upstream: at("acme/api") }, { "remote.my.fork.gh-resolved": "base" }, "me/api"],
  ["a remote that gh repo set-default marked with another repo", { upstream: at("acme/api") }, { "remote.upstream.gh-resolved": "parent/api" }, "parent/api"],
  ["a mark of gh's on a remote on another host", { another: "https://gitlab.com/me/api.git", upstream: at("acme/api") }, { "remote.another.gh-resolved": "base" }, "acme/api"],
  ["an origin that is pushed to GitHub", {}, { "remote.origin.pushurl": at("acme/api") }, "acme/api"],
  ["an upstream that is fetched from one repo on GitHub and pushed to another", { upstream: at("acme/api") }, { "remote.upstream.pushurl": at("me/api") }, "acme/api"],
  ["an address that insteadOf makes one on GitHub", { upstream: "hub:acme/api" }, { "url.https://github.com/.insteadOf": "hub:" }, "acme/api"],
];
for (const [what, remotes, settings, repo] of REMOTES) {
  test(`with ${what}, a checkout is of ${repo ?? "no repo on GitHub"}`, (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    for (const [name, url] of Object.entries(remotes)) git(checkout, "remote", "add", name, url);
    for (const [name, value] of Object.entries(settings)) git(checkout, "config", name, value);
    assert.equal(githubRepoOf(checkout), repo);
  });
}

/** Each row is what a checkout has as above, and the repo on GitHub that its origin alone leads to. */
const ORIGINS: [what: string, remotes: Record<string, string>, settings: Record<string, string>, repo: string | null][] = [
  ["an origin on GitHub beside an upstream", { upstream: at("acme/api") }, { "remote.origin.url": at("you/api") }, "you/api"],
  ["an origin on no GitHub beside an upstream", { upstream: at("acme/api") }, {}, null],
];
for (const [what, remotes, settings, repo] of ORIGINS) {
  test(`with ${what}, its origin leads to ${repo ?? "no repo on GitHub"}`, (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    for (const [name, url] of Object.entries(remotes)) git(checkout, "remote", "add", name, url);
    for (const [name, value] of Object.entries(settings)) git(checkout, "config", name, value);
    assert.equal(originRepoOf(checkout), repo);
  });
}

/** Each row is what a checkout has as above, and whether all of its remotes lead to folders on this computer. */
const ON_DISK: [what: string, remotes: Record<string, string>, settings: Record<string, string>, is: boolean][] = [
  ["an origin that is a folder", {}, {}, true],
  ["other folders too, by a path from here, by file:// and with a colon after a slash", { near: "../near.git", file: "file:///srv/api.git", odd: "/srv/a:b.git" }, {}, true],
  ["a remote with no address", {}, { "remote.bare.fetch": "+refs/heads/*:refs/remotes/bare/*" }, true],
  ["a remote on GitHub", { github: at("acme/api") }, {}, false],
  ["a remote on another host, which may be a GitHub Enterprise", { upstream: "https://github.acme.test/acme/api.git" }, {}, false],
  ["a remote by ssh's short form", { upstream: "git@work:acme/api.git" }, {}, false],
  ["an origin that is pushed to another host", {}, { "remote.origin.pushurl": "ssh://git@github.acme.test/acme/api.git" }, false],
  ["an address like a folder's that insteadOf makes one on GitHub", { upstream: "/hub/acme/api" }, { "url.https://github.com/.insteadOf": "/hub/" }, false],
];
for (const [what, remotes, settings, is] of ON_DISK) {
  test(`with ${what}, a checkout ${is ? "has only remotes on this computer" : "has a remote elsewhere"}`, (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    for (const [name, url] of Object.entries(remotes)) git(checkout, "remote", "add", name, url);
    for (const [name, value] of Object.entries(settings)) git(checkout, "config", name, value);
    assert.equal(isOnlyOnDisk(checkout), is);
  });
}

test("a checkout with no remote has none elsewhere", (t) => {
  const { checkout } = clonedRepo(t, { space: false });
  git(checkout, "remote", "remove", "origin");
  assert.equal(isOnlyOnDisk(checkout), true);
});

test("each form of an address on github.com gives its repo, and no other address does", (t) => {
  const { checkout } = clonedRepo(t, { space: false });
  git(checkout, "remote", "add", "upstream", "none");
  const addresses: [url: string, repo: string | null][] = [
    ["https://github.com/acme/api", "acme/api"],
    ["https://github.com/acme/api.git", "acme/api"],
    ["https://github.com/acme/api/", "acme/api"],
    ["https://GitHub.com/Acme/API.git", "Acme/API"],
    ["https://www.github.com/acme/api", "acme/api"],
    ["https://me:secret@github.com/acme/api.git", "acme/api"],
    ["https://github.com/acme/my.api_2-x.git", "acme/my.api_2-x"],
    ["git@github.com:acme/api.git", "acme/api"],
    ["git@github.com:acme/api", "acme/api"],
    ["github.com:acme/api.git", "acme/api"],
    ["ssh://git@github.com/acme/api.git", "acme/api"],
    ["ssh://git@github.com:22/acme/api", "acme/api"],
    ["ssh://git@ssh.github.com:443/acme/api.git", "acme/api"],
    ["https://github.com.evil.test/acme/api", null],
    ["https://notgithub.com/acme/api", null],
    ["https://github.com@evil.test/acme/api", null],
    ["https://evil.test/github.com/acme/api", null],
    ["git@evil.test:github.com/acme/api", null],
    ["git@gitlab.com:acme/api.git", null],
    ["git@work:acme/api.git", null],
    ["ssh://git@gitlab.com/acme/api.git", null],
    ["https://github.com/acme", null],
    ["https://github.com/acme/api/pulls", null],
    ["/srv/github.com/acme/api", null],
  ];
  for (const [url, repo] of addresses) {
    git(checkout, "config", "remote.upstream.url", url);
    assert.equal(githubRepoOf(checkout), repo, url);
  }
});
