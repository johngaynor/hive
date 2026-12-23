// Starts hive: none
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { lstatSync, mkdirSync, mkdtempSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { quoted } from "../../src/plain.ts";
import { hidden } from "../../src/agent/hidden.ts";
import { scriptText } from "../../src/runner/tests.ts";
import { setEnv } from "../fake-claude.ts";

/** A new folder of the test's own, by its real path. */
function ownFolder(t: TestContext, prefix: string): string {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
  t.after(() => rmSync(folder, { recursive: true }));
  return folder;
}

/** `text` as a regular expression that matches only itself, as sandbox.sh's plain_regex has it. */
const plain = (text: string) => text.replace(/[.\\^$|?*+()[\]{}]/g, "\\$&");

/** The real path of `place`, which may be a link to what isn't there, or not be there at all, nor its folders, as /private on Linux, as sandbox.sh's real_path has it. */
function realOf(place: string): string {
  try {
    return realpathSync(place);
  } catch {
    let stat;
    try {
      stat = lstatSync(place);
    } catch {
      const folder = path.dirname(place);
      return folder === place ? place : path.join(realOf(folder), path.basename(place));
    }
    if (!stat.isSymbolicLink()) throw new Error(`${place} can't be resolved`);
    return realOf(path.resolve(path.dirname(place), readlinkSync(place)));
  }
}

/** launchd's sockets, which hold the ssh-agent's among them, as sandbox.sh always gives them. */
const LISTENERS = "^/private/var/run/com\\.apple\\.launchd\\.[^/]+/Listeners$";

/** Each row is whether the ssh-agent's socket, which SSH_AUTH_SOCK named when the profile was built, is a link in the home folder to a socket elsewhere, or there is none. */
const AGENTS: [how: string, hasAgent: boolean][] = [
  ["an ssh-agent's socket that is a link", true],
  ["no ssh-agent", false],
];

for (const [how, hasAgent] of AGENTS) {
  test(`with ${how}, the sandbox is given Docker's sockets, the ssh-agent's and launchd's by their real paths, those of the links and of where they lead, as what the tests can't connect to or open, and Docker's and the ssh-agent's also as what they can't write, so that they can't move away a folder above one`, (t) => {
    const home = ownFolder(t, "hive-home-");
    const elsewhere = ownFolder(t, "hive-docker-");
    mkdirSync(path.join(home, ".docker"));
    mkdirSync(path.join(elsewhere, "run"));
    symlinkSync(path.join(elsewhere, "run"), path.join(home, ".docker/run"));
    const agent = path.join(home, "agent");
    if (hasAgent) {
      writeFileSync(path.join(elsewhere, "agent"), "");
      symlinkSync(path.join(elsewhere, "agent"), agent);
    }
    const settings = `sandbox_profile=profile\nhive_checkout=${quoted(path.join(home, "hive"))}\nagent_socket=${quoted(hasAgent ? agent : "")}\nsealed=${quoted(path.join(home, "sealed"))}\nhidden_places=${quoted(hidden({}).join("\n"))}\n${scriptText("sandbox.sh")}`;
    const said = spawnSync("/bin/bash", ["-c", `${settings}\nsandbox_args\nfor arg in "\${args[@]}"; do case $arg in SOCKETS=* | UNWRITABLE=*) printf '%s\\n--\\n' "\${arg#*=}" ;; esac; done`], {
      encoding: "utf8",
      env: { HOME: home, PATH: process.env.PATH },
    });
    assert.equal(said.status, 0, said.stderr);
    const dockerSock = path.join(realpathSync("/var/run"), "docker.sock");
    const places = [path.join(home, ".docker/run"), path.join(elsewhere, "run"), dockerSock, realOf("/var/run/docker.sock")];
    const agents = hasAgent ? [agent, path.join(elsewhere, "agent")] : [];
    const [unwritable, sockets] = said.stdout.split("\n--\n").map((given) => given.split("\n"));
    assert.deepEqual(sockets, [...places.map((place) => `^${plain(place)}(/|$)`), ...agents.map((place) => `^${plain(place)}$`), LISTENERS]);
    assert.deepEqual([...places, ...agents].filter((place) => !unwritable!.includes(place)), [], "each is among what the tests can't write");
    assert.ok(!unwritable!.includes("/"), "the root isn't");
  });
}

/** What sandbox.sh's places gives for `place`: the real path of its folder with its own name, and its own real path, which differ where it is a link. */
const placesOf = (place: string) => [path.join(realOf(path.dirname(place)), path.basename(place)), realOf(place)];

/** Each row is whose run it is, what TMPDIR is: a folder, a link to one elsewhere, empty or not set, and the folders that it makes writable for the tests, under `base`, each a link to a folder elsewhere or a folder itself, by name. */
const WRITABLES: [whose: string, tmpdirIs: "a folder" | "a link" | "empty" | "not set", folders: [name: string, isLink: boolean][]][] = [
  ["a worker's run, whose own folder and TMPDIR are links", "a link", [["hive-tests/1000000000-1", true]]],
  ["a worker's run with no TMPDIR", "not set", [["hive-tests/1000000000-1", false]]],
  ["a worker's run with an empty TMPDIR", "empty", [["hive-tests/1000000000-1", false]]],
  [
    "a run in the checkout, whose shared git folder is a link",
    "a folder",
    [
      ["checkout", false],
      ["checkout/.git/worktrees/card", false],
      ["shared", true],
    ],
  ],
];

for (const [whose, tmpdirIs, folders] of WRITABLES) {
  test(`for ${whose}, the sandbox is given what the tests can write, by real paths, those of the links and of where they lead: the run's own folders, the temporary ones, /dev and the package caches in the home folder, and of these only the run's own and TMPDIR as the folders whose sockets they can connect to`, (t) => {
    const home = ownFolder(t, "hive-home-");
    const base = ownFolder(t, "hive-run-");
    const elsewhere = ownFolder(t, "hive-elsewhere-");
    mkdirSync(path.join(home, "Library"));
    const writable = folders.map(([name, isLink]) => {
      const place = path.join(base, name);
      mkdirSync(path.dirname(place), { recursive: true });
      if (isLink) {
        mkdirSync(path.join(elsewhere, path.basename(name)));
        symlinkSync(path.join(elsewhere, path.basename(name)), place);
      } else mkdirSync(place, { recursive: true });
      return place;
    });
    const settings = `sandbox_profile=profile\nhive_checkout=${quoted(path.join(home, "hive"))}\nsealed=${quoted(path.join(home, "sealed"))}\nwritable=${quoted(writable.join("\n"))}\n${scriptText("sandbox.sh")}`;
    const tmp = path.join(home, "tmp");
    const hasTmp = tmpdirIs === "a folder" || tmpdirIs === "a link";
    const given = hasTmp ? { TMPDIR: `${tmp}/` } : tmpdirIs === "empty" ? { TMPDIR: "" } : {};
    if (tmpdirIs === "a link") {
      mkdirSync(path.join(elsewhere, "tmp"));
      symlinkSync(path.join(elsewhere, "tmp"), tmp);
    }
    const said = spawnSync("/bin/bash", ["-c", `${settings}\nsandbox_args\nfor arg in "\${args[@]}"; do case $arg in WRITABLE=* | SOCKET_FOLDERS=*) printf '%s\\n--\\n' "$arg" ;; esac; done`], {
      encoding: "utf8",
      env: { HOME: home, PATH: process.env.PATH, ...given },
    });
    assert.equal(said.status, 0, said.stderr);
    const own = [...writable, ...(hasTmp ? [tmp] : [])];
    const fixed = ["/private/tmp", "/private/var/tmp", "/private/var/folders", "/dev", ...[".npm", ".cache", "Library/Caches"].map((cache) => path.join(home, cache))];
    assert.deepEqual(said.stdout.split("\n--\n"), [`SOCKET_FOLDERS=${own.flatMap(placesOf).join("\n")}`, `WRITABLE=${[...own, ...fixed].flatMap(placesOf).join("\n")}`, ""]);
  });
}

/** The folders of the package caches, from the home folder, that npx and corepack run code from. */
const RUN_FROM = [".npm/_npx", ".cache/node/corepack"];

/** Each row is what the home folder has of the package caches: which folder is a link to one elsewhere, and which is a file, so that nothing can be made in it. */
const CACHES: [which: string, has: { link?: string; file?: string }][] = [
  ["no package caches", {}],
  ...[".npm", ".cache", ".cache/node", ...RUN_FROM].map((link): [string, { link: string }] => [`a ~/${link} that is a link`, { link }]),
  ...[".npm", ".cache"].map((file): [string, { file: string }] => [`a ~/${file} that is a file`, { file }]),
];

for (const [which, { link, file }] of CACHES) {
  test(`in a home folder with ${which}, the folders that npx and corepack run code from are made where they can be, and given to the sandbox as what the tests can't write, with a link that is above them or one of them, and the rest of the caches isn't`, (t) => {
    const home = ownFolder(t, "hive-home-");
    const elsewhere = ownFolder(t, "hive-cache-");
    if (link !== undefined) {
      mkdirSync(path.dirname(path.join(home, link)), { recursive: true });
      symlinkSync(elsewhere, path.join(home, link));
    }
    if (file !== undefined) writeFileSync(path.join(home, file), "");
    const settings = `sandbox_profile=profile\nhive_checkout=${quoted(path.join(home, "hive"))}\nsealed=${quoted(path.join(home, "sealed"))}\n${scriptText("sandbox.sh")}`;
    const said = spawnSync("/bin/bash", ["-c", `${settings}\nsandbox_args\nfor arg in "\${args[@]}"; do case $arg in UNWRITABLE=*) printf '%s' "\${arg#UNWRITABLE=}" ;; esac; done`], {
      encoding: "utf8",
      env: { HOME: home, PATH: process.env.PATH },
    });
    assert.deepEqual([said.status, said.stderr], [0, ""]);
    const caches = [path.join(home, ".npm"), path.join(home, ".cache"), path.join(home, "Library/Caches"), elsewhere];
    const given = said.stdout.split("\n").filter((place) => caches.some((cache) => place === cache || place.startsWith(`${cache}/`)));
    const isIn = (folder: string, above?: string) => above !== undefined && `${folder}/`.startsWith(`${above}/`);
    const expected = RUN_FROM.map((folder) => (isIn(folder, link) ? path.join(elsewhere, folder.slice(link!.length)) : path.join(home, folder)));
    if (link !== undefined) expected.push(path.join(home, link));
    assert.deepEqual([...new Set(given)].sort(), expected.sort());
    for (const folder of [...RUN_FROM, "Library/Caches"].filter((one) => !isIn(one, file))) assert.ok(statSync(path.join(home, folder)).isDirectory(), folder);
  });
}

/** Each row is where hive test runs, and the folders of Claude Code that its environment names, from the home folder, each a link to one elsewhere: its CLAUDE_CONFIG_DIR, and the user's own that a chat on an account handed on beside that, if any. */
const CLAUDES: [where: string, configDir: string, handed?: string][] = [
  ["in a terminal", "claude-link"],
  ["in a chat on an account", ".hive/accounts/second", "claude-link"],
];

for (const [where, ...folders] of CLAUDES) test(`${where}, the tests can't read what the agents can't, at its default place in the home folder and where GH_CONFIG_DIR, XDG_CONFIG_HOME and CLAUDE_CONFIG_DIR moved it, by its real paths, nor the keychains or the sealed file`, (t) => {
  const home = ownFolder(t, "hive-home-");
  setEnv(t, "HOME", home); // An account's folder is told by it.
  const elsewhere = ownFolder(t, "hive-moved-");
  for (const folder of [".config/git", ".claude", ".docker", ".kube", "Library"]) mkdirSync(path.join(home, folder), { recursive: true });
  mkdirSync(path.join(elsewhere, "xdg/git"), { recursive: true });
  mkdirSync(path.join(elsewhere, "gh"));
  symlinkSync(path.join(elsewhere, "gh"), path.join(home, "gh-link"));
  const claudes = folders.filter((folder) => folder !== undefined);
  for (const folder of claudes) {
    mkdirSync(path.join(elsewhere, folder), { recursive: true });
    mkdirSync(path.dirname(path.join(home, folder)), { recursive: true });
    symlinkSync(path.join(elsewhere, folder), path.join(home, folder));
  }
  const [configDir, handed] = claudes.map((folder) => `${path.join(home, folder)}/`);
  const env = { HOME: home, GH_CONFIG_DIR: path.join(home, "gh-link"), XDG_CONFIG_HOME: path.join(elsewhere, "xdg"), CLAUDE_CONFIG_DIR: configDir, HIVE_OWN_CLAUDE_CONFIG_DIR: handed };
  const sealed = path.join(home, "sealed");
  const settings = `sandbox_profile=profile\nhive_checkout=${quoted(path.join(home, "hive"))}\nagent_socket=\nsealed=${quoted(sealed)}\nhidden_places=${quoted(hidden(env).join("\n"))}\n${scriptText("sandbox.sh")}`;
  const said = spawnSync("/bin/bash", ["-c", `${settings}\nsandbox_args\nfor arg in "\${args[@]}"; do case $arg in UNREADABLE*=*) printf '%s\\n--\\n' "$arg" ;; esac; done`], {
    encoding: "utf8",
    env: { ...env, PATH: process.env.PATH },
  });
  assert.equal(said.status, 0, said.stderr);
  const all = hidden({}).map((place) => path.join(home, place.slice("~/".length)));
  const defaults = all.filter((place) => !place.endsWith("*"));
  const defaultStarts = all.filter((place) => place.endsWith("*")).map((place) => place.slice(0, -1));
  const moved = [path.join(home, "gh-link"), path.join(elsewhere, "xdg/git/credentials"), ...claudes.flatMap((folder) => [".claude.json", "history.jsonl", "projects"].map((file) => path.join(home, folder, file)))];
  const unreadable = [...defaults, ...moved, path.join(home, "Library/Keychains"), sealed].flatMap(placesOf);
  for (const place of ["gh", ...claudes.map((folder) => `${folder}/projects`)]) assert.ok(unreadable.includes(path.join(elsewhere, place)), "where a link leads is there");
  for (const place of [".aws", ".gnupg", ".vault-token", ".terraform.d", ".terraformrc", ".okta", ".pgpass", ".pypirc"]) assert.ok(defaults.includes(path.join(home, place)), `${place} is among them`);
  assert.deepEqual(defaultStarts, [path.join(home, ".claude/.credentials.json")], "Claude Code's sign-in is the start of a path");
  const start = [...defaultStarts, ...claudes.map((folder) => path.join(home, folder, ".credentials.json"))].flatMap(placesOf).map((place) => `^${plain(place)}`);
  assert.deepEqual(said.stdout.split("\n--\n"), [`UNREADABLE=${unreadable.join("\n")}`, `UNREADABLE_START=${start.join("\n")}`, ""]);
});
