// Starts hive: none
import assert from "node:assert/strict";
import { test } from "node:test";
import { aboutSpace } from "../../src/agent/chat-prompt.ts";

const SPACE = "/Users/jo/.hive/spaces/acme";
const NO_REPO = `The space ${SPACE} has no repo, so hive can't tell which one this is for.\nTo add one, name the repo's main folder:\n  hive space repo "acme" "<repo's main folder>"`;
const REPOS = [{ name: "api", folder: "/Users/jo/projects/api" }, { name: "web", folder: "/Users/jo/projects/shop-web" }];
const SEVERAL = `The space ${SPACE} has more than one repo, so hive can't tell which one this is for.`;

/** Each row is what was read of a chat's folder, and what the chat is told of its space, if anything. */
const ABOUTS: [what: string, read: Parameters<typeof aboutSpace>[0], says: string | null][] = [
  [
    "a space with one repo",
    { repo: "/Users/jo/projects/api", space: SPACE, noRepo: null },
    `This chat is in the folder of the hive space acme, ${SPACE}. Its one repo is api, whose main folder is /Users/jo/projects/api: the code is there. \`hive\` commands that you run in the space's folder act on that repo.`,
  ],
  [
    "a space with several repos",
    { repo: null, space: SPACE, noRepo: SEVERAL, repos: REPOS },
    `This chat is in the folder of the hive space acme, ${SPACE}. It has several repos, each here with its name and its main folder, where its code is:\n\n- api: /Users/jo/projects/api\n- web: /Users/jo/projects/shop-web`,
  ],
  ["a space that can't be used", { repo: null, space: SPACE, noRepo: NO_REPO, repos: null }, `This chat is in the folder of the hive space acme, ${SPACE}. hive can't work from there, and says why:\n\n${NO_REPO}`],
  ["a folder that is no space's", { repo: "/Users/jo/projects/api", space: null, noRepo: null }, null],
  ["a folder of which nothing says whether it is a space's", { repo: "/Users/jo/projects/api" }, null],
];
for (const [what, read, says] of ABOUTS) {
  test(`a chat in ${what} is told ${says === null ? "nothing of it" : "of it"}`, () => {
    assert.equal(aboutSpace(read), says);
  });
}
