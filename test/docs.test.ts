// Starts hive: none
// Checks the links of README.md and of each doc in docs/: that each relative
// one leads to a file that is there and, where it has a #, to a heading of that
// file, and that README.md lists every doc.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

const HIVE = path.join(import.meta.dirname, "..");

/** The most that README.md may weigh, in bytes, now that each subject has a doc in docs/. */
const README_MOST = 34 * 1024;

/** README.md and each doc in docs/, by their paths from `root`. */
function docsOf(root: string): string[] {
  const folder = path.join(root, "docs");
  const docs = existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith(".md")).sort().map((name) => `docs/${name}`) : [];
  return ["README.md", ...docs];
}

/** The lines of `text` outside fenced code blocks, with inline code taken out, since a link there is only shown. */
function proseOf(text: string): string[] {
  const lines: string[] = [];
  let fence: string | null = null;
  for (const line of text.split("\n")) {
    const opens = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence !== null) {
      if (opens !== null && opens[1]![0] === fence[0] && opens[1]!.length >= fence.length && line.trim() === opens[1]) fence = null;
      continue;
    }
    if (opens !== null) {
      fence = opens[1]!;
      continue;
    }
    lines.push(line.replace(/(`+)[\s\S]*?\1/g, ""));
  }
  return lines;
}

/** The anchor that GitHub gives a heading's text: lower case, with the text of links and code kept, other punctuation dropped and each space a -. */
function anchorOf(heading: string): string {
  return heading
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "")
    .replace(/ /g, "-");
}

/** The anchors of the headings of a Markdown file's text, with -1, -2 and so on after one that comes again, as GitHub gives them. */
function anchorsOf(text: string): Set<string> {
  const anchors = new Set<string>();
  const seen = new Map<string, number>();
  let fence: string | null = null;
  for (const line of text.split("\n")) {
    const opens = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence !== null) {
      if (opens !== null && opens[1]![0] === fence[0] && opens[1]!.length >= fence.length && line.trim() === opens[1]) fence = null;
      continue;
    }
    if (opens !== null) {
      fence = opens[1]!;
      continue;
    }
    const heading = /^ {0,3}#{1,6}\s+(.*?)(?:\s+#+)?\s*$/.exec(line);
    if (heading === null) continue;
    const anchor = anchorOf(heading[1]!);
    const times = seen.get(anchor) ?? 0;
    seen.set(anchor, times + 1);
    anchors.add(times === 0 ? anchor : `${anchor}-${times}`);
  }
  return anchors;
}

/** The targets of the inline links of a Markdown file's text, outside code. */
function linksOf(text: string): string[] {
  const links: string[] = [];
  for (const line of proseOf(text)) {
    for (const [, target] of line.matchAll(/\]\(\s*<?([^)\s>]*)>?(?:\s+"[^"]*")?\s*\)/g)) links.push(target!);
  }
  return links;
}

/** What is wrong with the relative links of `files` under `root`, one line for each link that leads nowhere. */
function brokenLinks(root: string, files: string[]): string[] {
  const broken: string[] = [];
  for (const file of files) {
    const text = readFileSync(path.join(root, file), "utf8");
    for (const target of linksOf(text)) {
      if (/^[a-z][a-z+.-]*:/i.test(target)) continue; // http:, https:, mailto: and the like.
      const hash = target.indexOf("#");
      const [where, anchor] = hash === -1 ? [target, null] : [target.slice(0, hash), decodeURIComponent(target.slice(hash + 1))];
      const to = where === "" ? file : path.posix.normalize(path.posix.join(path.posix.dirname(file), decodeURIComponent(where)));
      const full = path.join(root, to);
      if (to.startsWith("../") || !existsSync(full)) {
        broken.push(`${file}: ${target} leads to ${to}, which isn't there`);
        continue;
      }
      if (anchor === null) continue;
      if (!statSync(full).isFile() || !to.endsWith(".md")) {
        broken.push(`${file}: ${target} has a #, but ${to} isn't a Markdown file`);
        continue;
      }
      if (!anchorsOf(readFileSync(full, "utf8")).has(anchor)) broken.push(`${file}: ${target} leads to no heading of ${to}`);
    }
  }
  return broken;
}

test("each relative link of README.md and of the docs in docs/ leads to a file and a heading that are there", () => {
  const broken = brokenLinks(HIVE, docsOf(HIVE));
  assert.deepEqual(broken, [], broken.join("\n"));
});

test("README.md links to every doc in docs/", () => {
  const linked = new Set(linksOf(readFileSync(path.join(HIVE, "README.md"), "utf8")).map((target) => target.split("#")[0]));
  const docs = docsOf(HIVE).filter((file) => file !== "README.md");
  assert.ok(docs.length > 0, "docs/ has no docs");
  assert.deepEqual(docs.filter((doc) => !linked.has(doc)), []);
});

test(`README.md is at most ${README_MOST} bytes`, () => {
  const size = statSync(path.join(HIVE, "README.md")).size;
  assert.ok(size <= README_MOST, `README.md is ${size} bytes`);
});

/** Each row is the files of a repo, and what brokenLinks says of README.md and its docs. */
const FIXTURES: [what: string, files: Record<string, string>, broken: string[]][] = [
  [
    "links that lead somewhere, by GitHub's anchors, and links in code, which are only shown",
    {
      "README.md": "# hive\n\nSee [the tests](docs/tests.md#taking-turns-with-the-tests), [again](docs/tests.md#taking-turns-with-the-tests-1), [the top](#hive) and [the site](https://example.com).\n\n```md\n[gone](docs/gone.md)\n```\n\nAnd `[gone](docs/gone.md)` too.\n",
      "docs/tests.md": "# Taking turns with the tests\n\n## Designs on [claude.ai](https://claude.ai) and `x-web`\n\n# Taking turns with the tests\n\nBack to [the README](../README.md#hive) and [here](#designs-on-claudeai-and-x-web).\n",
    },
    [],
  ],
  [
    "a link to a file that isn't there",
    { "README.md": "# hive\n\n[Gone](docs/gone.md)\n", "docs/a.md": "# A\n\n[Up](../CLAUDE.md)\n" },
    ["README.md: docs/gone.md leads to docs/gone.md, which isn't there", "docs/a.md: ../CLAUDE.md leads to CLAUDE.md, which isn't there"],
  ],
  [
    "a link to a heading that isn't there",
    { "README.md": "# hive\n\n[Tests](docs/a.md#the-tests) and [here](#nowhere)\n", "docs/a.md": "# A\n" },
    ["README.md: docs/a.md#the-tests leads to no heading of docs/a.md", "README.md: #nowhere leads to no heading of README.md"],
  ],
];

for (const [what, files, broken] of FIXTURES) {
  test(`brokenLinks says what is wrong, for ${what}`, (t) => {
    const root = mkdtempSync(path.join(tmpdir(), "hive-docs-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), text);
    }
    assert.deepEqual(brokenLinks(root, docsOf(root)), broken);
  });
}
