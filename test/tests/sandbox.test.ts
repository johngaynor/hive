// Starts hive: none
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { lstatSync, mkdirSync, mkdtempSync, readlinkSync, realpathSync, rmSync, symlinkSync } from "node:fs";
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

test("the sandbox is given Docker's sockets by their real paths, those of the links and of where they lead, as what the tests can't connect to or open", (t) => {
  const home = ownFolder(t, "hive-home-");
  const elsewhere = ownFolder(t, "hive-docker-");
  mkdirSync(path.join(home, ".docker"));
  mkdirSync(path.join(elsewhere, "run"));
  symlinkSync(path.join(elsewhere, "run"), path.join(home, ".docker/run"));
  const settings = `sandbox_profile=profile\nhive_checkout=${quoted(path.join(home, "hive"))}\nsealed=${quoted(path.join(home, "sealed"))}\n${scriptText("sandbox.sh")}`;
  const said = spawnSync("/bin/bash", ["-c", `${settings}\nsandbox_args\nfor arg in "\${args[@]}"; do case $arg in SOCKETS=*) printf '%s' "\${arg#SOCKETS=}" ;; esac; done`], {
    encoding: "utf8",
    env: { HOME: home, PATH: process.env.PATH },
  });
  assert.equal(said.status, 0, said.stderr);
  const dockerSock = path.join(realpathSync("/var/run"), "docker.sock");
  const places = [path.join(home, ".docker/run"), path.join(elsewhere, "run"), dockerSock, realOf("/var/run/docker.sock")];
  assert.deepEqual(said.stdout.split("\n"), places.map((place) => `^${plain(place)}(/|$)`));
});
