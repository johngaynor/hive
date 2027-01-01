// Starts hive: none
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { firstLine, hiding, reason, shown } from "../../src/remote/texts.ts";
import "../fake-claude.ts"; // It gives the tests a home folder of their own as it loads.

const TOKEN = "c0ffee".repeat(10);
const HOME = homedir();
/** A repo outside the home folder, and one in it, both with spaces in their names, and a folder whose name ends a sentence. */
const HIDDEN = hiding([TOKEN], ["/srv/my work/the repo", "/srv/my work/the repo-worktrees", `${HOME}/my projects/api`, "/srv/St. John/web"]);

const PULL = "https://github.com/acme/api/pull/1";

/** Each row is a rule, a text, and what is given for it. */
const TEXTS: [rule: string, text: string, given: string][] = [
  ["a text with nothing to hide stays", "Add a --json flag, and/or 1/2 of it", "Add a --json flag, and/or 1/2 of it"],
  ["a token is hidden", `It is ${TOKEN}, twice: Bearer ${TOKEN}`, "It is <token>, twice: Bearer <token>"],
  ["a token in a link is hidden", `${PULL}?key=${TOKEN}`, `${PULL}?key=<token>`],
  ["a token in a path hides with it", `See /x/${TOKEN}/y now`, "See <path> now"],
  ["the home folder is a path, with what follows it", `In ${HOME} and ${HOME}/a/b.txt too`, "In <path> and <path> too"],
  ["a folder with a space in its name is hidden whole", "In /srv/my work/the repo/src/a.ts and /srv/my work/the repo now", "In <path> and <path> now"],
  ["so is the folder of a repo's worktrees", "In /srv/my work/the repo-worktrees/a-card now", "In <path> now"],
  ["so is one written from the home folder", "In ~/my projects/api/src now", "In <path> now"],
  ["a folder's name isn't the start of another's", "In /srv/my work/the repository", "In <path> work/the repository"],
  ["a path of two parts is hidden", "See /etc/hosts and ~/.hive/address and ~/notes", "See <path> and <path> and <path>"],
  ["a route of one part stays", "POST /mcp and /mcp/, or (/mcp/).", "POST /mcp and /mcp/, or (/mcp/)."],
  ["a path from a repo's root stays", "In src/remote/ and ./src/a.ts and docs/remote.md", "In src/remote/ and ./src/a.ts and docs/remote.md"],
  ["a link stays", `See ${PULL}, (http://127.0.0.1:4484/mcp/a) and "${PULL}"`, `See ${PULL}, (http://127.0.0.1:4484/mcp/a) and "${PULL}"`],
  ["a path beside a link is hidden", `${PULL} /etc/hosts ${PULL}`, `${PULL} <path> ${PULL}`],
  ["a path ends at each quote", "'/a/b' \"/a/b\" `/a/b` “/a/b” ‘/a/b’", "'<path>' \"<path>\" `<path>` “<path>” ‘<path>’"],
  ["a known folder ends at a quote too", `\`${HOME}/a\``, "`<path>`"],
  ["marks that end a sentence or a bracket stay", `At /a/b. (/a/b), [/a/b]: /a/b; ${HOME}/a? ${HOME}!`, "At <path>. (<path>), [<path>]: <path>; <path>? <path>!"],
  ["a path after =, : or file:// is hidden", "dir=/a/b mini:/a/b file:///a/b", "dir=<path> mini:<path> file://<path>"],
  ["so is one after a comma, a semicolon or a bar", "x,/a/b y;/a/b z|/a/b", "x,<path> y;<path> z|<path>"],
  ["so is one with two slashes, as in Claude Code's rules", "Read(//etc/nginx/**) and //a/b", "Read(<path>) and <path>"],
  ["a known folder is hidden within a word too", `Read(/${HOME}/.hive/x) -L${HOME}/lib vscode://file${HOME}/a.ts`, "Read(/<path>) -L<path> vscode://file<path>"],
  ["a glob and an import of a repo stay", "**/dist/a.js and @/ui/button", "**/dist/a.js and @/ui/button"],
  ["HTML is no path", "<b>Bold</b></i> <p>", "<b>Bold</b></i> <p>"],
  ["a control character shows as a sign", "a\u001b[31mb", "a␛[31mb"],
  ["a text of 4,000 characters stays", "é".repeat(4000), "é".repeat(4000)],
  ["a longer one is cut", "x".repeat(5210), `${"x".repeat(4000)} … (cut, 5,210 characters in all)`],
  ["no character is cut in two", "😀".repeat(4001), `${"😀".repeat(4000)} … (cut, 4,001 characters in all)`],
  ["a token across the cut leaves no half", `${"x".repeat(3990)}${TOKEN}${"y".repeat(10)}`, `${"x".repeat(3990)}<token>yyy … (cut, 4,007 characters in all)`],
  ["a path across the cut leaves no half", `${"x".repeat(3996)} ${HOME}/a`, `${"x".repeat(3996)} <pa … (cut, 4,003 characters in all)`],
];
for (const [rule, text, given] of TEXTS) {
  test(`in a text of hive remote, ${rule}`, () => {
    assert.equal(shown(text, HIDDEN), given);
  });
}

/** Each row is a rule for a tool that hides IP addresses too, a text, and what is given for it. */
const ADDRESSES: [rule: string, text: string, given: string][] = [
  ["an IPv4 address is hidden, with its port", "you@100.64.0.7 is at 127.0.0.1:4483.", "you@<address> is at <address>."],
  ["so is one within a word", "rent-10.0.0.5-b and mini.10.0.0.5.local", "rent-<address>-b and mini.<address>.local"],
  ["an IPv6 address is hidden", "you@fd7a:115c::7, [::1]:4483, fe80::1%en0 and (fe80::)", "you@<address>, [<address>]:4483, <address> and (<address>)"],
  ["what only looks like one stays", "v1.2.3.4.5, 999.1.1.1, 1.2.3 and 12:30:05 on rent-48213", "v1.2.3.4.5, 999.1.1.1, 1.2.3 and 12:30:05 on rent-48213"],
  ["one in a path or a link goes too", "/srv/10.0.0.5/a and http://10.0.0.5/a", "<path> and http://<address>/a"],
  ["one across the cut leaves no half", `${"x".repeat(3990)} 100.64.0.7${"y".repeat(10)}`, `${"x".repeat(3990)} <address> … (cut, 4,010 characters in all)`],
];
for (const [rule, text, given] of ADDRESSES) {
  test(`in a text of get_rent_usage, ${rule}`, () => {
    assert.equal(shown(text, { ...HIDDEN, addresses: true }), given);
  });
}

test("a folder that is known by a link is hidden by its real path too", (t) => {
  const real = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
  t.after(() => rmSync(real, { recursive: true }));
  mkdirSync(path.join(real, "the repo"));
  symlinkSync(path.join(real, "the repo"), path.join(real, "link"));
  assert.equal(shown(`At ${real}/the repo/a now`, hiding([], [path.join(real, "link")])), "At <path> now");
});

/** Each row is a rule for the reasons that hive gives, a reason, and what is given for it. */
const REASONS: [rule: string, text: string, given: string][] = [
  ["the first sentence is given", "The space /srv/a b has no repo. To add one, run:\n  hive space repo", "The space <path> b has no repo."],
  ["one that ends its line is given whole", "It is gone.\nRun hive resume", "It is gone."],
  ["one with no end is given up to the line's", "It is gone\nRun hive resume", "It is gone"],
  ["a mark in a name ends none", "The factory v1.2 of a.b can't be used", "The factory v1.2 of a.b can't be used"],
  ["a folder's name ends none", "hive can't read /srv/St. John/web/x. Run hive resume.", "hive can't read <path>."],
  ["a command that failed isn't named", "Command failed: git worktree list\nfatal: no", "a command failed"],
  ["nor is one after words of hive's own", "Couldn't tell whether this card is running, since ps failed: Command failed: ps -o stat= -o lstart= -p 4711", "Couldn't tell whether this card is running, since ps failed: a command failed"],
  ["the link after one stays", `It couldn't be read: Command failed: gh api graphql -f id=1, ${PULL}`, `It couldn't be read: a command failed, ${PULL}`],
  ["what hive says after one stays, and a second one isn't named", `It is behind, ${PULL}, and Command failed: gh pr update-branch ${PULL}, and the card isn't sent back, since Command failed: gh pr merge ${PULL} --disable-auto`, `It is behind, ${PULL}, and a command failed, and the card isn't sent back, since a command failed`],
  ["where its worktree is to go back to stays", "fix stopped: Command failed: git fetch origin (its worktree is on no branch, and needs to go back to card/a)", "fix stopped: a command failed (its worktree is on no branch, and needs to go back to card/a)"],
  ["a process isn't named by its id", "Couldn't tell whether the process 4711 is going, since ps failed: no", "Couldn't tell whether a process is going, since ps failed: no"],
];
for (const [rule, text, given] of REASONS) {
  test(`of a reason that hive remote gives, ${rule}`, () => {
    assert.equal(reason(text, HIDDEN), given);
  });
}

test("the first line of a text is taken once its paths are hidden, and then cut", () => {
  assert.equal(firstLine(`plan asks: is /etc/hosts right. Or not?\nMore`, HIDDEN), "plan asks: is <path> right. Or not?");
  assert.equal(firstLine(`${"x".repeat(4001)}\nMore`, HIDDEN), `${"x".repeat(4000)} … (cut, 4,001 characters in all)`);
});
