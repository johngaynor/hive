// Starts hive: none
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { lstatSync, mkdirSync, mkdtempSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { quoted } from "../../src/plain.ts";
import { scriptText } from "../../src/tests/tests.ts";

/** A new folder of the test's own, by its real path. */
function ownFolder(t: TestContext, prefix: string): string {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
  t.after(() => rmSync(folder, { recursive: true }));
  return folder;
}

/** `text` as a regular expression that matches only itself, as sandbox.sh's plain_regex has it. */
const plain = (text: string) => text.replace(/[.\\^$|?*+()[\]{}]/g, "\\$&");

/** The real path of `place`, which may be a link to what isn't there, or not be there at all. */
function realOf(place: string): string {
  try {
    return realpathSync(place);
  } catch {
    let stat;
    try {
      stat = lstatSync(place);
    } catch {
      return path.join(realpathSync(path.dirname(place)), path.basename(place));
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
  test(`with ${how}, the sandbox is given Docker's sockets, the ssh-agent's and launchd's by their real paths, those of the links and of where they lead, as what the tests can't connect to or open`, (t) => {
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
    const settings = `sandbox_profile=profile\nhive_checkout=${quoted(path.join(home, "hive"))}\nagent_socket=${quoted(hasAgent ? agent : "")}\nsealed=${quoted(path.join(home, "sealed"))}\n${scriptText("sandbox.sh")}`;
    const said = spawnSync("/bin/bash", ["-c", `${settings}\nsandbox_args\nfor arg in "\${args[@]}"; do case $arg in SOCKETS=*) printf '%s' "\${arg#SOCKETS=}" ;; esac; done`], {
      encoding: "utf8",
      env: { HOME: home, PATH: process.env.PATH },
    });
    assert.equal(said.status, 0, said.stderr);
    const dockerSock = path.join(realpathSync("/var/run"), "docker.sock");
    const places = [path.join(home, ".docker/run"), path.join(elsewhere, "run"), dockerSock, realOf("/var/run/docker.sock")];
    const agents = hasAgent ? [agent, path.join(elsewhere, "agent")].map((place) => `^${plain(place)}$`) : [];
    assert.deepEqual(said.stdout.split("\n"), [...places.map((place) => `^${plain(place)}(/|$)`), ...agents, LISTENERS]);
  });
}
