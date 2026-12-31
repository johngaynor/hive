// Starts hive: none
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { git } from "../../src/git/git.ts";
import { settingsAgentsCanWrite } from "../../src/git/open-settings.ts";
import { clonedRepo, setEnv } from "../fake-claude.ts";

/** The places of a test: a worktree, the main folder of its repo, its own git folder and the shared one, the home folder, a temporary folder, and one that no agent can write. */
type Places = Record<"checkout" | "main" | "own" | "shared" | "home" | "temporary" | "safe", string>;

/** Puts a file with a setting there, or with `text`, and gives back its path. */
function put(file: string, text = "[a]\n\tb = c\n"): string {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
}

/** Has the repo's own settings include `value`, and gives that back. */
function include(main: string, value: string, key = "include.path"): string {
  git(main, "config", "--add", key, value);
  return value;
}

/** Each row is where git has a setting from, what puts it there, and the file that is found, or null for none. */
const PLACES: [where: string, set: (at: Places) => string | null][] = [
  ["the repo's own settings and an ordinary ~/.gitconfig", ({ home }) => (put(path.join(home, ".gitconfig"), "[user]\n\tname = Test\n"), null)],
  ["the settings of each worktree", ({ checkout, main }) => {
    git(main, "config", "extensions.worktreeConfig", "true");
    for (const folder of [main, checkout]) git(folder, "config", "--worktree", "a.b", "c");
    return null;
  }],
  ["a file that is included from a folder that no agent can write", ({ main, safe }) => (include(main, put(path.join(safe, "a.cfg"))), null)],
  ["a file that isn't there where git itself is installed", ({ main }) => (include(main, "%(prefix)/no-such-settings"), null)],
  ["the checkout", ({ main, checkout }) => include(main, put(path.join(checkout, "a.cfg")))],
  ["the repo's main folder", ({ main }) => include(main, put(path.join(main, "a.cfg")))],
  ["the checkout's own git folder", ({ main, own }) => include(main, put(path.join(own, "a.cfg")))],
  ["the shared git folder, by a path from there", ({ main, shared }) => (include(main, "a.cfg"), put(path.join(shared, "a.cfg")))],
  ["a temporary folder", ({ main, temporary }) => include(main, put(path.join(temporary, "a.cfg")))],
  ...[".npm", ".cache", "Library/Caches"].map((cache): (typeof PLACES)[number] => [`the package cache ~/${cache}`, ({ main, home }) => (include(main, `~/${cache}/a.cfg`), put(path.join(home, cache, "a.cfg")))]),
  ["a file that isn't there yet", ({ main, temporary }) => include(main, path.join(temporary, "a.cfg"))],
  ["a file that is empty", ({ main, temporary }) => include(main, put(path.join(temporary, "a.cfg"), ""))],
  ["a file that is included only on another branch", ({ main, temporary }) => include(main, path.join(temporary, "a.cfg"), "includeIf.onbranch:none.path")],
  ["a file that an included one includes", ({ main, safe, temporary }) => {
    const file = path.join(temporary, "b.cfg");
    include(main, put(path.join(safe, "a.cfg"), `[include]\n\tpath = ${file}\n`));
    return file;
  }],
  ["a link in a temporary folder that leads out of it", ({ main, safe, temporary }) => {
    symlinkSync(put(path.join(safe, "a.cfg")), path.join(temporary, "link"));
    return include(main, path.join(temporary, "link"));
  }],
  ["a link in a temporary folder that leads to the repo's own settings", ({ main, shared, temporary }) => {
    symlinkSync(path.join(shared, "config"), path.join(temporary, "link"));
    include(main, path.join(temporary, "link"), "includeIf.onbranch:none.path"); // Never read here, or git would include it in itself.
    return path.join(temporary, "link");
  }],
  ["a link that leads into a temporary folder, where nothing is yet", ({ main, safe, temporary }) => {
    symlinkSync(path.join(temporary, "a.cfg"), path.join(safe, "link"));
    return include(main, path.join(safe, "link"));
  }],
  ["a folder that is a link into a temporary folder", ({ main, safe, temporary }) => {
    symlinkSync(temporary, path.join(safe, "folder"));
    put(path.join(temporary, "a.cfg"));
    return include(main, path.join(safe, "folder/a.cfg"));
  }],
  ["a ~/.gitconfig that is a link into the checkout", ({ home, checkout }) => {
    symlinkSync(put(path.join(checkout, "a.cfg")), path.join(home, ".gitconfig"));
    return path.join(home, ".gitconfig");
  }],
  ["a ~/.gitconfig that is a link to an empty file in the checkout", ({ home, checkout }) => {
    symlinkSync(put(path.join(checkout, "a.cfg"), ""), path.join(home, ".gitconfig"));
    return path.join(home, ".gitconfig");
  }],
  ["a ~/.config that is a link into the main folder, where nothing is yet", ({ home, main }) => {
    symlinkSync(path.join(main, "dotfiles"), path.join(home, ".config"));
    return path.join(home, ".config/git/config");
  }],
  ["an empty file in the checkout, by XDG_CONFIG_HOME", ({ checkout }) => {
    process.env.XDG_CONFIG_HOME = path.join(checkout, "xdg");
    return put(path.join(checkout, "xdg/git/config"), "");
  }],
  ["an empty file in the checkout, by GIT_CONFIG_GLOBAL, in place of the one in the home folder", ({ checkout, home }) => {
    symlinkSync(path.join(checkout, "b.cfg"), path.join(home, ".gitconfig"));
    process.env.GIT_CONFIG_GLOBAL = path.join(checkout, "a.cfg");
    return put(path.join(checkout, "a.cfg"), "");
  }],
  ["a file that is included by one that is included only on another branch", ({ main, safe, temporary }) => {
    const file = path.join(temporary, "b.cfg");
    include(main, put(path.join(safe, "a.cfg"), `[include]\n\tpath = ${file}\n`), "includeIf.onbranch:none.path");
    return file;
  }],
  ["a file that is included only on another branch, and includes itself and one that isn't there, where no agent can write", ({ main, safe }) => {
    const file = path.join(safe, "a.cfg");
    include(main, put(file, "[include]\n\tpath = a.cfg\n\tpath = b.cfg\n"), "includeIf.onbranch:none.path");
    return null;
  }],
  ["the repo's own settings, as a link to elsewhere",({ shared, safe }) => {
    const file = path.join(shared, "config");
    renameSync(file, path.join(safe, "config"));
    symlinkSync(path.join(safe, "config"), file);
    return file;
  }],
];

for (const [where, set] of PLACES) {
  test(`whether an agent can write a file that git takes settings from is told for ${where}`, (t) => {
    const main = clonedRepo(t).checkout;
    const checkout = `${main}-worktree`;
    git(main, "worktree", "add", "--quiet", "--detach", checkout);
    const [home, temporary, safe] = ["home", "temporary", "safe"].map((name) => {
      const folder = realpathSync(mkdtempSync(path.join(tmpdir(), `hive-${name}-`)));
      t.after(() => rmSync(folder, { recursive: true }));
      return folder;
    }) as [string, string, string];
    setEnv(t, "HOME", home);
    for (const name of ["GIT_CONFIG_GLOBAL", "XDG_CONFIG_HOME"]) setEnv(t, name, undefined);
    const file = set({ checkout, main, own: git(checkout, "rev-parse", "--absolute-git-dir"), shared: path.join(main, ".git"), home, temporary, safe });
    assert.equal(settingsAgentsCanWrite(checkout, [temporary]), file);
  });
}

test("the folders that count as temporary, when none are given, have the system's own among them", (t) => {
  const { checkout } = clonedRepo(t);
  setEnv(t, "GIT_CONFIG_GLOBAL", "/dev/null"); // The tests' home folder is in a temporary folder too.
  const outside = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-outside-")));
  t.after(() => rmSync(outside, { recursive: true }));
  assert.equal(settingsAgentsCanWrite(checkout), null, "the repo is in it, but its own settings are guarded");
  const file = include(checkout, put(path.join(outside, "a.cfg")));
  assert.equal(settingsAgentsCanWrite(checkout), file);
});
