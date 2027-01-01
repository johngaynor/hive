// Starts hive: none
// How worker.sh runs the tests on a rented machine whose image has a user for
// them, with stand-ins for sudo, id, pgrep and that user's bash. All is one user
// here, so what only a second one shows, such as that it can't read the workers'
// token, isn't tested. Also what it does where there is neither that user nor a
// sandbox, and what a worker says of that at its start.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { markReader } from "../../src/runner/marks.ts";
import { collector } from "../../src/runner/pictures.ts";
import { scriptText } from "../../src/runner/tests.ts";
import { runScript, sandboxNote } from "../../src/runner/worker.ts";
import { isGoing, ownHome, repoWithFile, test, until } from "../dispatching.ts";
import { commands, setEnv } from "../fake-claude.ts";
import { clock } from "../fake-machines.ts";
import { remember } from "../leftovers.ts";

/** The processes in $BOX/started that still run are all that the tests' user has. No other is ever stopped. */
const RUNNING = 'for pid in $(cat "$BOX/started" 2> /dev/null); do ! kill -0 "$pid" 2> /dev/null || echo "$pid"; done';

/**
 * Notes each call, and does it as this user. pkill reaches only what is noted in
 * $BOX/started, where each shell that it starts as the tests' user is too, and
 * nothing when there is a file $BOX/survives. What it starts as that user gets a
 * home folder of its own and nothing of the environment, as with the real one.
 * The firewall's rules are the lines of $BOX/rules, and none can be added when
 * there is a file $BOX/unruled, which has what is said then.
 */
const SUDO = `echo "$*" | head -n 1 >> "$BOX/calls"
[ ! -e "$BOX/refuses" ] || { echo "sudo: a password is required" >&2; exit 1; }
[ "$1" = -n ] || exit 1
shift
case $1 in
  install) while [ "$1" != -m ]; do shift; done; exec mkdir -m "$2" "$3" ;;
  pkill)
    [ "$3 $4" = "-U tester" ] || exit 2
    [ ! -e "$BOX/survives" ] || exit 0
    for pid in $(${RUNNING}); do kill "$2" "$pid"; done
    exit ;;
  rm | env) exec "$@" ;;
  iptables)
    how=$2
    shift 2
    case $how in
      --check) grep -qxF -- "$*" "$BOX/rules" 2> /dev/null || { echo "iptables: Bad rule (does a matching rule exist in that chain?)." >&2; exit 1; } ;;
      --append)
        [ ! -e "$BOX/unruled" ] || { cat "$BOX/unruled" >&2; exit 1; }
        echo "$*" >> "$BOX/rules" ;;
      *) exit 2 ;;
    esac
    exit ;;
esac
[ "$1" != -H ] || shift
[ "$1 $2" = "-u tester" ] || exit 1
shift 2
case $1 in bash | env) echo $$ >> "$BOX/started" ;; esac
exec env -i RUNS_AS=tester BOX="$BOX" HOME="$BOX/tester" PATH="$BOX/bin:$PATH" "$@"`;

/** The bash of the tests' user. As a login shell, it reads the user's profile, but not the system's, which could change the PATH, and sets a key that a profile may set. */
const BASH = `[ "$1" = -lc ] || exec /bin/bash "$@"
[ ! -e "$HOME/.bash_profile" ] || . "$HOME/.bash_profile"
export GH_TOKEN=from-a-profile
exec sh -c "$2"`;

/**
 * An apt-get for which the packages that are installed are the lines of
 * $BOX/installed. update fails with what is in $BOX/down, only once when there is
 * a file $BOX/down-once. install says that it began in $BOX/installing and, while
 * there is a file $BOX/slow, goes on until there is one $BOX/go, and then says so
 * in $BOX/finished. It fails with what is in $BOX/broken, and leaves out the
 * package that $BOX/lost names, with no error.
 */
const APT_GET = `[ "$DEBIAN_FRONTEND $NEEDRESTART_SUSPEND" = "noninteractive 1" ] || { echo "E: it could ask or restart something" >&2; exit 100; }
[ "$1 $2 $3" = "-o DPkg::Lock::Timeout=300 --yes" ] || { echo "E: other options" >&2; exit 100; }
shift 3
case $1 in
  update)
    [ "$*" = "update --error-on=any" ] || { echo "E: update could fetch nothing and pass" >&2; exit 100; }
    if [ -e "$BOX/down" ]; then
      cat "$BOX/down" >&2
      [ ! -e "$BOX/down-once" ] || rm "$BOX/down"
      exit 100
    fi ;;
  install)
    [ "$2 $3" = "--no-install-recommends --no-remove" ] || { echo "E: install could do more" >&2; exit 100; }
    shift 3
    echo $$ > "$BOX/installing"
    if [ -e "$BOX/slow" ]; then
      until [ -e "$BOX/go" ]; do sleep 0.05; done
      pwd > "$BOX/finished"
    fi
    if [ -e "$BOX/broken" ]; then cat "$BOX/broken" >&2; exit 100; fi
    for name in "$@"; do [ "$name" = "$(cat "$BOX/lost" 2> /dev/null)" ] || echo "$name" >> "$BOX/installed"; done ;;
esac`;

/** A dpkg-query that knows those, and says of the package old that it was removed, but not its settings. */
const DPKG_QUERY = `[ "$1 $2" = '--show --showformat=\${db:Status-Status}' ] || exit 2
if grep -qxF -- "$3" "$BOX/installed" 2> /dev/null; then printf installed
elif [ "$3" = old ]; then printf config-files
else echo "dpkg-query: no packages found matching $3" >&2; exit 1
fi`;

/** A Mac's sandbox-exec, which here only runs the command after its options. */
const SANDBOX_EXEC = `while [ "$1" = -p ] || [ "$1" = -D ]; do shift 2; done
exec "$@"`;

interface Machine {
  at: (...parts: string[]) => string;
  home: string;
  /** Starts worker.sh with these arguments after the machine's name. */
  start: (...args: string[]) => Running;
  calls: () => string[];
}

interface Running {
  said: () => string;
  /** Closes stdin as the worker does to stop a run, and gives back how the script then ended. */
  stop: () => Promise<number | null>;
  ended: Promise<number | null>;
}

interface Made {
  /** What the mark says, or null for none. */
  mark?: string | null;
  /** Whether it has a sandbox-exec, as only a Mac does. */
  isMac?: boolean;
  /** Whether its owner lets the tests run with no sandbox, by the file for that. */
  allows?: boolean;
  /** Which shard its runs are, such as 2/4. */
  shard?: string;
  /** The areas that its runs are to leave out, with a space between them. */
  without?: string;
  /** The apt packages that its runs need, with a space between them. */
  packages?: string;
  /** Whether the pictures that its tests make are to come back. */
  pictures?: boolean;
  /** How many seconds apt-get update is tried again for, which it is at once here. */
  updateLimit?: number;
  /** Whether stdin ends after half of a run's archive, as when the worker is killed while it sends that. */
  isCut?: boolean;
}

/** A rented machine whose tests do `just`. */
function machine(t: TestContext, just: string, { mark = "tester\n", isMac = false, allows = false, shard = "", without = "", packages = "", pictures = false, updateLimit = 300, isCut = false }: Made = {}): Machine {
  const box = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-box-")));
  t.after(() => rmSync(box, { recursive: true, force: true }));
  const at = (...parts: string[]) => path.join(box, ...parts);
  for (const folder of ["runs", "tester", "bin"]) mkdirSync(at(folder));
  writeFileSync(at("bin/bash"), `#!/bin/sh\n${BASH}\n`, { mode: 0o755 });
  if (mark !== null) writeFileSync(at("mark"), mark);
  if (isMac) writeFileSync(at("sandbox-exec"), `#!/bin/sh\n${SANDBOX_EXEC}\n`, { mode: 0o755 });
  const home = ownHome(t, `BOX='${box}'\n${just}`);
  const file = path.join(home, ".hive/unsandboxed-tests");
  if (allows) writeFileSync(file, "no\n"); // What it holds doesn't count.
  else rmSync(file);
  setEnv(t, "GH_TOKEN", "from-the-worker");
  commands(t, {
    sudo: `BOX='${box}'\n${SUDO}`,
    id: '[ "$2" != tester ] || set -- "$1"; exec /usr/bin/id "$@"',
    pgrep: `BOX='${box}'\n[ "$*" = "-U tester" ] || exit 2\nleft=$(${RUNNING})\n[ -n "$left" ] && echo "$left"`,
    "apt-get": `BOX='${box}'\n${APT_GET}`,
    "dpkg-query": `BOX='${box}'\n${DPKG_QUERY}`,
  });
  let text = `shard=${shard}\nwithout='${without}'\npackages='${packages}'\npictures=${pictures ? "yes" : ""}\n${runScript()}`; // As worker.ts gives it.
  const PLACES = [["=/usr/bin/sandbox-exec", `=${at("sandbox-exec")}`], ["=/etc/hive-tests-user", `=${at("mark")}`], ["=/var/lib/hive-tests", `=${at("runs")}`], ["update_pause=10", "update_pause=0"], ["update_limit=300", `update_limit=${updateLimit}`]] as const;
  for (const [real, own] of PLACES) {
    assert.ok(text.includes(`${real}\n`), `the script has ${real}`);
    text = text.replaceAll(`${real}\n`, `${own}\n`);
  }
  // More than all pipes on the way hold, as nearly every real checkout is, so that a script that leaves some of it unread doesn't see its stdin end.
  const { checkout } = repoWithFile(t);
  writeFileSync(path.join(checkout, "random"), randomBytes(2 ** 20));
  const files = execFileSync("tar", ["-czf", "-", "-C", checkout, "justfile", "random"], { maxBuffer: Infinity });
  assert.ok(files.length > 2 ** 20, `${files.length} bytes`);
  const start = (...args: string[]) => {
    const script = spawn("bash", ["-c", text, "hive", "mini", ...args], { stdio: ["pipe", "pipe", "pipe"] });
    let said = "";
    for (const output of [script.stdout, script.stderr]) output.on("data", (chunk: Buffer) => (said += chunk));
    script.stdin.on("error", () => {}); // It may end without reading it all.
    script.stdin.write(`${files.length}\n`);
    if (isCut) script.stdin.end(files.subarray(0, files.length / 2));
    else script.stdin.write(files); // It stays open, since the script stops the tests when it ends.
    const ended = once(script, "close").then(([code]) => code as number | null);
    const stop = async () => {
      script.stdin.destroy();
      await until("the stopped run has ended", () => script.exitCode !== null); // Rather than wait for good for one that hasn't heard it.
      return ended;
    };
    return { said: () => said, stop, ended };
  };
  return { at, home, start, calls: () => (existsSync(at("calls")) ? readFileSync(at("calls"), "utf8").trim().split("\n") : []) };
}

/** What the script said without what differs from run to run: the processor time, and the load. */
const steady = (said: string) => said.replace(/\x1e\d+m[^\x1e]*\x1e/g, "<time>").replace(/\x1eload\n[^\x1e]*\x1e/g, "<load>").replace(/\x1e0 0 0\x1e|\x1e1 1 2\x1e(?=.*\x1e1 1 2\x1e)/gs, "");

const REPORTS = `echo "$RUNS_AS" >> "$BOX/ran-as"
echo "given: $*, shard \${TEST_SHARD-none}, without \${TEST_WITHOUT-none}, token \${GH_TOKEN-none}"
git log --format=%s; git status --porcelain; ls
printf 'total 2\\npassed one\\nfailed two\\n  a.test.ts:1\\n  no\\n' >> "$HIVE_TESTS_REPORT"
exit 3`;

/** Each row is a machine, and the user that its tests run as through sudo, or "" when they run as the script's own. */
const MACHINES: [made: Made, user: string][] = [
  [{ mark: "tester\n" }, "tester"],
  [{ mark: "tester\n", allows: true }, "tester"],
  [{ mark: null, allows: true }, ""],
  [{ mark: `${userInfo().username}\n` }, ""],
  [{ mark: "tester\n", isMac: true }, ""],
];

test("the tests run as the user that the image made for them, with the output, count, areas, shard, areas to leave out and result that they have without one and on a Mac, where a missing package isn't installed", async (t) => {
  const results: string[] = [];
  for (const [made, user] of MACHINES) {
    const { at, start, calls } = machine(t, REPORTS, { ...made, shard: "2/4", without: "herdr/mod-check watch/watch-main", packages: "zip" });
    const run = start("run", "card", "watch");
    assert.equal(await run.ended, 3, run.said());
    results.push(steady(run.said()));
    assert.equal(readFileSync(at("ran-as"), "utf8").trim(), user);
    const asTester = calls().filter((call) => /^-n -H -u tester env HOME=\/ bash -lc .*just test card watch$/.test(call));
    assert.equal(asTester.length, user === "" ? 0 : 1);
    assert.equal(existsSync(at("installed")), user !== "", "only a machine with a user for the tests installs the package");
    if (user === "") assert.deepEqual(calls(), [], "sudo isn't called, also not for the firewall, with no mark, when the script runs as that user already, or on a Mac");
  }
  assert.match(results[0]!, /given: test card watch, shard 2\/4, without herdr\/mod-check watch\/watch-main, token none\nThe checkout as it stood\njustfile\n/);
  assert.match(results[0]!, /\x1e1 1 2\x1e/);
  assert.match(results[0]!, /\x1efailed\nfailed two\n {2}a\.test\.ts:1\n {2}no\n\x1e/);
  assert.deepEqual(results, MACHINES.map(() => results[0]));
});

/** What hive test makes of the pictures in what the script said. */
function picturesIn(said: string): ReturnType<ReturnType<typeof collector>["all"]> {
  const back = collector();
  markReader({ count: () => {}, ...back.marks }).read(Buffer.from(said));
  return back.all();
}

const PNG = "printf '\\211PNG\\r\\n\\032\\nthe rest'";

/** Makes a picture and a file that is none, and where the tests have no user of their own also a folder that rm can't empty, as root's could. */
const MAKES = `cd "\${HIVE_TESTS_PICTURES:?}" || exit 9
${PNG} > home.png; echo no > notes.txt
ls -ld . | cut -c 1-10 > "$BOX/mode" # A Mac may add an @ after those.
[ -n "$RUNS_AS" ] || { mkdir shut; touch shut/in; chmod 000 shut; }
exit 3`;

test("the pictures that the tests make are sent after their output, as the user that made them where that is another one, from a folder that root made for it, and nothing stays of them", async (t) => {
  for (const [made, user] of MACHINES) {
    const { at, home, start, calls } = machine(t, MAKES, { ...made, pictures: true });
    const run = start("run");
    assert.equal(await run.ended, 3, run.said());
    const { taken, leftOut, more, failed } = picturesIn(run.said());
    assert.deepEqual(taken, [{ name: "home.png", bytes: Buffer.from("\x89PNG\r\n\x1a\nthe rest", "latin1") }], run.said());
    assert.deepEqual(leftOut, [{ name: "notes.txt", why: "its name can't be one of a picture" }, ...(user === "" ? [{ name: "shut", why: "it is a folder" }] : [])]);
    assert.deepEqual([more, failed], [0, null]);
    if (user !== "") assert.equal(readFileSync(at("mode"), "utf8"), "drwx------\n"); // Anywhere else, only this user can open the folder above it.
    assert.equal(calls().filter((call) => /^-n install -d -o tester -g tester -m 700 .*\/pictures$/.test(call)).length, user === "" ? 0 : 1);
    const sends = calls().flatMap((call, at) => (call.startsWith("-n -H -u tester bash -c no_pictures ") ? [at] : []));
    assert.equal(sends.length, user === "" ? 0 : 1);
    if (user !== "") assert.equal(calls().slice(0, sends[0]).filter((call) => call === "-n pkill -TERM -U tester").length, 2, "what an earlier run left is stopped, and what these tests left, which could print in between");
    for (const folder of [at("runs"), path.join(home, "hive-tests"), path.join(home, ".hive/test-runs")]) assert.deepEqual(existsSync(folder) ? readdirSync(folder) : [], [], folder);
  }
});

test("something that the tests left running and that prints all the time lands in no mark of the pictures, of the files left out or of the load, and no picture over the limit is sent", async (t) => {
  const names = Array.from({ length: 51 }, (_, i) => `p${i + 10}.png`);
  const { start } = machine(
    t,
    `cd "\${HIVE_TESTS_PICTURES:?}" || exit 9
for name in ${names.join(" ")}; do ${PNG} > $name; done
n=10; while [ $n -lt 21 ]; do echo no > a$n.txt; n=$((n + 1)); done
while echo "GET /"; do :; done 2> /dev/null &
exit 3`,
    { mark: null, allows: true, pictures: true },
  );
  const run = start("run");
  assert.equal(await run.ended, 3);
  const [sent, leftOut, more, loads]: [string[], string[], number[], string[]] = [[], [], [], []];
  const reader = markReader({ count: () => {}, picture: (name) => sent.push(name), leftOut: (name, reason) => leftOut.push(`${name} ${reason}`), leftOutMore: (count) => more.push(count), load: (lines) => loads.push(lines) });
  const printed = reader.read(Buffer.from(run.said())) + reader.rest();
  const others = printed.split("\n").filter((line) => line !== "" && line !== "GET /");
  assert.deepEqual(others.slice(0, 5), [], "nothing of a mark shows");
  assert.ok(printed.includes("GET /\n"));
  assert.deepEqual(sent, names.slice(0, 50));
  assert.deepEqual(leftOut, Array.from({ length: 10 }, (_, i) => `a${i + 10}.txt name`));
  assert.deepEqual([more, loads.length], [[2], 1], "a20.txt, and the last picture");
  assert.deepEqual(picturesIn(run.said()).taken.map(({ name }) => name), names.slice(0, 50), "each is whole");
});

test("each mark of a picture has at most 512 bytes, as much as every pipe takes whole, also when the picture is big and its name as long as it can be", async (t) => {
  const name = `${"p".repeat(96)}.png`;
  const { start } = machine(t, `cd "\${HIVE_TESTS_PICTURES:?}" && { ${PNG}; head -c 20000 /dev/zero; } > ${name}; echo no > ${"n".repeat(250)}; exit 3`, { mark: null, allows: true, pictures: true });
  const run = start("run");
  assert.equal(await run.ended, 3);
  const marks = run.said().match(/\x1e(?:picture|piece|left-out)\n[^\x1e]*\x1e/g) ?? [];
  assert.ok(marks.length > 50, `${marks.length} marks`);
  assert.deepEqual(marks.filter((mark) => mark.length > 512).map((mark) => mark.length), []);
  assert.deepEqual(picturesIn(run.said()).taken.map(({ name, bytes }) => [name, bytes.length]), [[name, 20016]]);
});

test("the load of a run of an hour is a mark that nothing lands in, also while something that the tests left running prints all the time", async (t) => {
  const file = path.join(ownHome(t, ""), "printed"); // Each write to the end of a file is whole, so what lands in between shows that there were two.
  const script = `${scriptText("overdue.sh")}
exec >> "$1"
load=$(awk 'BEGIN { for (i = 0; i <= 720; i++) printf "%d %d.25\\n", i * 5, i }')
while echo "GET /"; do :; done &
for n in 1 2 3 4 5 6 7 8 9 10; do load_mark; done
kill $!`;
  execFileSync("bash", ["-c", script, "hive", file], { stdio: "ignore" });
  const loads: string[] = [];
  const printed = markReader({ count: () => {}, load: (lines) => loads.push(lines) }).read(readFileSync(file));
  assert.deepEqual(loads.map((lines) => lines.split("\n").length), Array(10).fill(723), "the processors, 721 lines of the load, and the end of the last");
  assert.ok(printed.includes("GET /\n"));
  assert.deepEqual(printed.split("\n").filter((line) => line !== "" && line !== "GET /"), []);
});

/** Each row is what the tests do to their folder for pictures, in the one above it, and why none can be sent then. */
const SPOILT: [how: string, does: string, why: RegExp][] = [
  ["removed", "rm -r pictures", /^the tests replaced their folder$/],
  ["replaced by a link", `mkdir "$BOX/mine"; ${PNG} > "$BOX/mine/secret.png"; rm -r pictures; ln -s "$BOX/mine" pictures`, /^the tests replaced their folder$/],
  ["closed", "chmod 000 pictures", /Permission denied$/],
];

for (const [how, does, why] of SPOILT) {
  test(`when the tests have ${how} their folder for pictures, none is sent, what is said is why, and the run ends as they did`, async (t) => {
    for (const made of [{ mark: "tester\n" }, { mark: null, allows: true }]) {
      const { start } = machine(t, `cd "\${HIVE_TESTS_PICTURES:?}/.." || exit 9\n${does}\nexit 3`, { ...made, pictures: true });
      const run = start("run");
      assert.equal(await run.ended, 3, run.said());
      const { taken, leftOut, more, failed } = picturesIn(run.said());
      assert.deepEqual([taken, leftOut, more], [[], [], 0]);
      assert.match(failed ?? "nothing", why);
    }
  });
}

/** How sudo is called for what comes after it, as APT_GET takes it. */
const APT = "-n env DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1 apt-get -o DPkg::Lock::Timeout=300 --yes";
const UPDATE = `${APT} update --error-on=any`;
const INSTALL = `${APT} install --no-install-recommends --no-remove`;
const aptIn = (calls: string[]) => calls.filter((call) => call.includes("apt-get"));

/** Each row is how often apt-get update fails before it works, and the calls of apt-get that a run then makes. */
const INSTALLS: [fails: "never" | "once", apt: string[]][] = [
  ["never", [UPDATE, `${INSTALL} g++ old`]],
  ["once", [UPDATE, UPDATE, `${INSTALL} g++ old`]],
];

for (const [fails, apt] of INSTALLS) {
  test(`a run has root install only the packages that are missing, once nothing of an earlier run goes on and before its checkout is unpacked, and the next run calls no apt-get, when apt-get update fails ${fails}`, async (t) => {
    const { at, start, calls } = machine(t, 'cat "$BOX/installed"', { packages: "zip g++ old" });
    writeFileSync(at("installed"), "zip\n");
    if (fails === "once") for (const name of ["down", "down-once"]) writeFileSync(at(name), "E: Could not get lock /var/lib/apt/lists/lock\n");
    const first = start("run");
    assert.equal(await first.ended, 0, first.said());
    assert.match(first.said(), /zip\ng\+\+\nold\n/, "all are there once the tests run");
    assert.doesNotMatch(first.said(), /mini: /, "nothing is said of the install");
    const all = calls();
    assert.deepEqual(aptIn(all), apt);
    assert.ok(all.indexOf("-n pkill -TERM -U tester") < all.indexOf(UPDATE), all.join("\n"));
    assert.ok(all.lastIndexOf(apt.at(-1)!) < all.findIndex((call) => / install -d /.test(call)), all.join("\n"));
    const second = start("run");
    assert.equal(await second.ended, 0, second.said());
    assert.deepEqual(aptIn(calls().slice(all.length)), []);
  });
}

test("a run that is stopped while apt-get installs ends at once, and leaves apt-get to its end", async (t) => {
  const { at, start } = machine(t, 'touch "$BOX/ran"', { packages: "zip" });
  writeFileSync(at("slow"), "");
  const run = start("run");
  await until("it installs", () => existsSync(at("installing")) && readFileSync(at("installing"), "utf8").endsWith("\n"));
  const apt = Number(readFileSync(at("installing"), "utf8"));
  remember(apt);
  assert.equal(await run.stop(), 143, run.said());
  assert.deepEqual([isGoing(apt), existsSync(at("finished")), readdirSync(at("runs"))], [true, false, []]);
  writeFileSync(at("go"), "");
  await until("apt-get has ended", () => !isGoing(apt));
  assert.deepEqual([readFileSync(at("finished"), "utf8"), readFileSync(at("installed"), "utf8")], ["/\n", "zip\n"], "it isn't in the run's folder, which has gone");
  assert.equal(existsSync(at("ran")), false);
});

const CANT_INSTALL = "mini: couldn't install the packages in test-packages: ";
/** Each row is why the packages can't be installed, the packages, what is done to the machine for that, what the script says after CANT_INSTALL, and the calls of apt-get. */
const NO_INSTALLS: [why: string, packages: string, spoil: (at: Machine["at"]) => void, says: string, apt: string[]][] = [
  ["apt-get update never works", "zip", (at) => writeFileSync(at("down"), "Err:1 http://ports.ubuntu.com noble InRelease\nE: Some index files failed to download.\n\n"), "E: Some index files failed to download.", [UPDATE]],
  ["apt-get install fails", "zip nosuch", (at) => writeFileSync(at("broken"), "Reading package lists...\nE: Unable to locate package nosuch\n"), "E: Unable to locate package nosuch", [UPDATE, `${INSTALL} zip nosuch`]],
  ["apt-get says nothing of why it fails", "zip", (at) => writeFileSync(at("broken"), ""), "apt-get install failed and didn't say why", [UPDATE, `${INSTALL} zip`]],
  ["one still isn't installed after it", "zip mail-agent", (at) => writeFileSync(at("lost"), "mail-agent"), "mail-agent still isn't installed", [UPDATE, `${INSTALL} zip mail-agent`]],
  ["one has a name that would remove it", "zip git-", () => {}, "a name there isn't one that a package can have", []],
  ["one has a name with a capital", "Zip", () => {}, "a name there isn't one that a package can have", []],
  ["one is an option", "--purge", () => {}, "a name there isn't one that a package can have", []],
];

for (const [why, packages, spoil, says, apt] of NO_INSTALLS) {
  test(`a run doesn't start, and says why, when ${why}`, async (t) => {
    const { at, start, calls } = machine(t, 'touch "$BOX/ran"', { packages, updateLimit: 0 });
    spoil(at);
    const run = start("run");
    assert.deepEqual([await run.ended, run.said()], [255, `${CANT_INSTALL}${says}\n`]);
    assert.deepEqual(aptIn(calls()), apt);
    assert.deepEqual([existsSync(at("ran")), readdirSync(at("runs"))], [false, []]);
  });
}

test("a machine with no sandbox, no user for the tests and no file that lets them run without takes no runs, says why and how to let them, and never starts them", async (t) => {
  const { at, start, calls } = machine(t, 'touch "$BOX/ran"', { mark: null });
  for (const what of ["check", "run"]) {
    const script = start(what);
    assert.deepEqual([await script.ended, script.said()], [255, "mini: this computer has no sandbox for them, so they would run with all your rights. To let them, make the file ~/.hive/unsandboxed-tests on it\n"], what);
  }
  assert.equal(existsSync(at("ran")), false);
  assert.deepEqual(calls(), []);
});

for (const what of ["check", "run"]) {
  test(`on a machine that takes no runs, since nothing lets the tests run with no sandbox, a ${what} still stops what an earlier run left whose script was killed, and removes its folders`, async (t) => {
    const { home, start } = machine(t, "", { mark: null });
    const dead = `1000000001-${process.pid}`; // Of no other test, or each would stop the other's.
    const folders = [path.join(home, "hive-tests", dead), path.join(home, ".hive/test-runs", dead)];
    for (const folder of folders) mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folders[1]!, "holder"), "1 long ago\n");
    // It says so once it runs, since ps shows the mark only from then on.
    const left = spawn(process.execPath, ["-e", 'console.log("on"); setTimeout(() => {}, 300000)'], { detached: true, stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, [`HIVE_TEST_RUN_${dead.replace("-", "_")}`]: "1" } });
    const ended = once(left, "exit");
    remember(left.pid!);
    await once(left.stdout, "data");
    const script = start(what);
    assert.equal(await script.ended, 255, script.said());
    assert.match(script.said(), /this computer has no sandbox for them/);
    assert.deepEqual(folders.filter((folder) => existsSync(folder)), []);
    assert.deepEqual(await ended, [null, "SIGTERM"]);
  });
}

test("a run that waits for its turn doesn't start once the owner has removed the file that lets the tests run with no sandbox, and says why", async (t) => {
  const { at, home, start } = machine(t, 'echo ran >> "$BOX/ran"; until [ -e "$BOX/go" ]; do sleep 0.05; done', { mark: null, allows: true });
  const first = start("run");
  await until("the first runs", () => existsSync(at("ran")));
  const second = start("run");
  await until("the second waits", () => second.said().includes("waiting for the test runs ahead of this one: 1"));
  rmSync(path.join(home, ".hive/unsandboxed-tests"));
  writeFileSync(at("go"), "");
  assert.equal(await first.ended, 0, first.said());
  assert.equal(await second.ended, 255, second.said());
  assert.ok(second.said().endsWith("mini: this computer has no sandbox for them, so they would run with all your rights. To let them, make the file ~/.hive/unsandboxed-tests on it\n"), second.said());
  assert.equal(readFileSync(at("ran"), "utf8"), "ran\n");
});

/** Each row is which of the three places that a worker goes by are there, and whether it says at its start that its tests aren't sandboxed. */
const NOTED: [there: ("sandbox" | "mark" | "file")[], isSaid: boolean][] = [
  [["sandbox", "file"], false],
  [["mark"], false],
  [["file"], true],
  [["mark", "file"], false],
  [[], false],
];

test("a worker says at its start that its tests aren't sandboxed only where its owner's file alone lets them run", async (t) => {
  for (const [there, isSaid] of NOTED) {
    const folder = mkdtempSync(path.join(tmpdir(), "hive-"));
    t.after(() => rmSync(folder, { recursive: true }));
    for (const name of there) writeFileSync(path.join(folder, name), "");
    const note = sandboxNote({ sandbox: path.join(folder, "sandbox"), mark: path.join(folder, "mark"), file: path.join(folder, "file") });
    assert.equal(note, isSaid ? " Its tests aren't sandboxed, since this computer has no sandbox-exec and has the file ~/.hive/unsandboxed-tests." : "", there.join(" and "));
  }
});

/** The firewall's rule as rent/boot.sh sets it, here where this user is the machine's own. */
function ruleOfBoot(): string {
  const boot = readFileSync(path.join(import.meta.dirname, "../../rent/boot.sh"), "utf8");
  const [, address] = /^metadata_address=(\S+)$/m.exec(boot) ?? [];
  const [, rule] = /^ *rule=\((.+)\)$/m.exec(boot) ?? [];
  assert.ok(address !== undefined && rule !== undefined, "rent/boot.sh has the rule and its address");
  return rule.replace('"$metadata_address"', address).replace('"$me"', userInfo().username);
}

/** The rule that rent/boot.sh and the worker set before, which refuses only the tests' user. */
const OLDER_RULE = "OUTPUT --proto tcp --destination 169.254.169.254 --match owner --uid-owner tester --jump REJECT";

/** Whether a call of sudo starts a shell, as all that is of the tests is started. */
const startsShell = (call: string) => /(^| )bash /.test(call);

test("a check, the tools and a run each look for the firewall's rule that rent/boot.sh sets, and set it when it is missing, also beside the older one, before they start a shell as the tests' user", async (t) => {
  const rule = ruleOfBoot();
  const { at, start, calls } = machine(t, "");
  for (const what of ["check", "tools", "run"]) {
    for (const there of [`${OLDER_RULE}\n`, ""]) { // As when an older rent/boot.sh has set its rule, and as after a reboot.
      writeFileSync(at("rules"), there);
      for (const asks of [["--check", "--append"], ["--check"]]) {
        const before = calls().length;
        const script = start(what);
        assert.equal(await script.ended, 0, script.said());
        const all = calls().slice(before);
        const firewall = all.filter((call) => call.includes(" iptables "));
        assert.deepEqual(firewall, asks.map((how) => `-n iptables ${how} ${rule}`), what);
        assert.ok(all.findIndex(startsShell) > all.indexOf(firewall.at(-1)!), `${what}: ${all.join("\n")}`);
        assert.equal(readFileSync(at("rules"), "utf8"), `${there}${rule}\n`, "the rule is there once");
      }
    }
  }
});

test("nothing that hive starts as the tests' user reads a profile that tests left in the user's home folder, which the tests still have as theirs", async (t) => {
  const { at, start, calls } = machine(t, 'echo "$HOME" > "$BOX/home"');
  writeFileSync(at("tester/.bash_profile"), 'touch "$BOX/profile-ran"\n');
  for (const what of ["check", "tools", "run"]) {
    const before = calls().length;
    const script = start(what);
    assert.equal(await script.ended, 0, script.said());
    assert.equal(existsSync(at("profile-ran")), false, what);
    if (what === "tools") assert.match(script.said(), /, just 1\.0, git version /);
    assert.ok(calls().slice(before).some((call) => call.startsWith("-n -H -u tester env HOME=/ bash -lc ")), `${what} starts its login shell as the tests' user`);
  }
  assert.equal(readFileSync(at("home"), "utf8"), `${at("tester")}\n`);
});

/** Starts a process that goes on after a TERM, and notes it in the file $1. */
const stubborn = (seconds: number, file: string) => `(trap "" TERM; exec sleep ${seconds}) < /dev/null > /dev/null 2>&1 & echo $! >> "${file}"`;

/** Starts a process in a group of its own, whose parent has ended by the time that the tests go on. */
const LEAVES = `"${process.execPath}" -e 'const left = require("node:child_process").spawn("sleep", ["300"], { detached: true, stdio: "ignore" }); left.unref(); console.log(left.pid)' >> "$BOX/left.new"
cat "$BOX/left.new" >> "$BOX/started"
mv "$BOX/left.new" "$BOX/left"`;

/** Each row is how a run ends, what its tests do before they leave a process and after it, how many they leave, how it exits, and whether it is stopped from outside. */
const ENDS: [how: string, first: string, then: string, leaves: number, code: number, isStopped: boolean][] = [
  ["passes", "", "exit 0", 1, 0, false],
  ["fails, and leaves a process that goes on after a TERM", stubborn(300, "$BOX/left.new"), "exit 1", 2, 1, false],
  ["is stopped", "", "while :; do sleep 0.05; done", 1, 143, true],
];

for (const [how, first, then, leaves, code, isStopped] of ENDS) {
  test(`when a run of the tests' user ${how}, all that the user still runs is stopped, and root removes its folder`, async (t) => {
    const { at, home, start, calls } = machine(t, `${first}\n${LEAVES}\n${then}`);
    const run = start("run");
    await until("the tests have left what they leave", () => existsSync(at("left")));
    const left = readFileSync(at("left"), "utf8").trim().split("\n");
    assert.equal(left.length, leaves);
    remember(...left.map(Number));
    assert.equal(await (isStopped ? run.stop() : run.ended), code, run.said());
    await until("all has stopped", () => !left.some(isGoing), 5);
    // Here, this user's own KILL reaches all of it too, so what root's has done is only seen by these.
    assert.doesNotMatch(run.said(), /can't be stopped/);
    assert.equal(calls().includes("-n pkill -KILL -U tester"), leaves > 1);
    for (const folder of [at("runs"), path.join(home, ".hive/test-runs")]) assert.deepEqual(readdirSync(folder), []);
    assert.match(calls().at(-1)!, new RegExp(`^-n rm -rf -- ${at("runs")}/\\d+-\\d+$`)); // Here, this user could remove it too.
  });
}

test("a run that still goes on after its last test is ended through sudo, as the tests' user, also what goes on after a TERM, and sends none of its pictures", async (t) => {
  const { home, start, calls } = machine(t, `${stubborn(1002, "$BOX/started")}
sleep 1001 & echo $! >> "$BOX/started"
${PNG} > "$HIVE_TESTS_PICTURES/home.png" || exit 9
printf "total 1\\npassed one\\n" >> "$HIVE_TESTS_REPORT"
wait`, { pictures: true });
  const setAhead = clock(t);
  const run = start("run");
  await until("its test has reported", () => run.said().includes("\x1e1 0 1\x1e"));
  // The script writes this file anew at the end of each look, once it has noted since when nothing has changed.
  const looked = () => {
    const books = path.join(home, ".hive/test-runs");
    const file = statSync(path.join(books, readdirSync(books)[0]!, "ours"), { throwIfNoEntry: false });
    return file && `${file.ino} ${file.mtimeMs}`;
  };
  const before = looked();
  await until("it has looked again", () => looked() !== before);
  setAhead(61);
  assert.equal(await run.ended, 254, run.said());
  assert.doesNotMatch(run.said(), /pictures?\n/);
  for (const seconds of [1001, 1002]) assert.match(run.said(), new RegExp(`^ {2}\\d+ sleep ${seconds}$`, "m"));
  for (const signal of ["TERM", "KILL"]) assert.ok(calls().some((call) => call.startsWith(`-n -u tester kill -${signal} `)), `${signal}: ${calls().join("\n")}`);
});

test("what a run whose worker was killed has left is stopped, and root removes its folder, before the next one starts", async (t) => {
  const { at, home, start, calls } = machine(t, 'ls "$BOX/runs" > "$BOX/listed"; ! kill -0 "$(cat "$BOX/before")" 2> /dev/null');
  const before = spawn("sleep", ["300"], { stdio: "ignore" });
  for (const name of ["before", "started"]) writeFileSync(at(name), `${before.pid}\n`);
  const dead = "1000000000-1";
  for (const folder of [at("runs", dead), path.join(home, ".hive/test-runs", dead)]) mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(home, ".hive/test-runs", dead, "holder"), "1 long ago\n");
  const run = start("run");
  assert.equal(await run.ended, 0, run.said());
  assert.doesNotMatch(readFileSync(at("listed"), "utf8"), new RegExp(dead));
  assert.ok(calls().includes(`-n rm -rf -- ${at("runs", dead)}`), calls().join("\n"));
});

test("a run doesn't start beside what can't be stopped of an earlier one, and says so", async (t) => {
  const { at, start } = machine(t, 'touch "$BOX/ran"');
  const before = spawn("sleep", ["300"], { stdio: "ignore" });
  writeFileSync(at("started"), `${before.pid}\n`);
  writeFileSync(at("survives"), "");
  const run = start("run");
  assert.deepEqual([await run.ended, run.said()], [255, `mini: what tester still runs can't be stopped, which is process ${before.pid}\n`]);
  assert.equal(existsSync(at("ran")), false);
});

test("a run whose tests leave what can't be stopped says so after their output, and ends as they did", async (t) => {
  const { at, start } = machine(t, `${LEAVES}; touch "$BOX/survives"; exit 3`);
  const run = start("run");
  assert.equal(await run.ended, 3, run.said());
  const left = readFileSync(at("left"), "utf8").trim();
  remember(Number(left));
  assert.ok(run.said().endsWith(`mini: what tester still runs can't be stopped, which is process ${left}. No run starts here until it has ended\n`), run.said());
});

test("a run that is stopped as it unpacks stops what does that", async (t) => {
  const { at, start, calls } = machine(t, 'touch "$BOX/ran"');
  writeFileSync(at("bin/tar"), '#!/bin/sh\necho $$ > "$BOX/unpacking"\nexec sleep 300\n', { mode: 0o755 });
  const run = start("run");
  await until("it unpacks", () => existsSync(at("unpacking")) && readFileSync(at("unpacking"), "utf8").endsWith("\n"));
  const tar = Number(readFileSync(at("unpacking"), "utf8"));
  remember(tar);
  const stops = () => calls().filter((call) => call === "-n pkill -TERM -U tester").length;
  assert.equal(stops(), 1, "it has stopped what was there before");
  assert.equal(await run.stop(), 143, run.said());
  assert.ok(stops() > 1, calls().join("\n"));
  await until("tar has ended", () => !isGoing(tar));
  assert.deepEqual([existsSync(at("ran")), readdirSync(at("runs"))], [false, []]);
});

test("a run whose archive can't be kept, as when the disk is full, doesn't start, and says why", async (t) => {
  const { at, start } = machine(t, 'touch "$BOX/ran"');
  commands(t, {
    head: '[ "$1" != -c ] || { /usr/bin/head -c 4096; echo "head: No space left on device" >&2; exit 1; }\nexec /usr/bin/head "$@"',
    // While the part that was kept fills the disk, nothing that is said can be kept either.
    cat: 'case ${1-} in */said) [ ! -e "${1%said}archive" ] || exit 0 ;; esac\nexec /bin/cat "$@"',
  });
  const run = start("run");
  assert.deepEqual([await run.ended, run.said()], [255, "mini: couldn't unpack the checkout: head: No space left on device\n"]);
  assert.deepEqual([existsSync(at("ran")), readdirSync(at("runs"))], [false, []]);
});

test("a run whose stdin ends before all of its archive has come is stopped, and unpacks nothing", async (t) => {
  const { at, start, calls } = machine(t, 'touch "$BOX/ran"', { isCut: true });
  commands(t, { cat: '[ $# != 0 ] || sleep 1\nexec /bin/cat "$@"' }); // So that the script would have the time to unpack it before it hears the end.
  const run = start("run");
  assert.equal(await run.ended, 143, run.said());
  assert.deepEqual(calls().filter((call) => call.startsWith("-n -H -u tester bash -c ")), []);
  assert.deepEqual([existsSync(at("ran")), readdirSync(at("runs"))], [false, []]);
});

test("a run that waits for its turn and is stopped stops nothing of the run ahead of it", async (t) => {
  const { at, start } = machine(t, `echo $$ > "$BOX/ran"; until [ -e "$BOX/go" ]; do sleep 0.05; done`);
  const first = start("run");
  await until("the first runs", () => existsSync(at("ran")));
  const second = start("run");
  await until("the second waits", () => second.said().includes("waiting for the test runs ahead of this one: 1"));
  assert.equal(await second.stop(), 143, second.said());
  writeFileSync(at("go"), "");
  assert.equal(await first.ended, 0, first.said());
});

test("the tests can add to their report, but not put a link in its place, since they get only the folder of their checkout as their own", async (t) => {
  const { at, start, calls } = machine(t, 'cd "$(dirname "$HIVE_TESTS_REPORT")"; ls -ld "$BOX/runs" . report repo | cut -c 1-10 > "$BOX/modes"; pwd > "$BOX/folder"');
  const run = start("run");
  assert.equal(await run.ended, 0, run.said());
  assert.deepEqual(readFileSync(at("modes"), "utf8").trim().split("\n").sort(), ["-rw-rw-rw-", "drwx--x--x", "drwx--x--x", "drwx------"].sort());
  const own = readFileSync(at("folder"), "utf8").trim();
  assert.equal(path.dirname(own), at("runs"));
  assert.ok(calls().includes(`-n install -d -o tester -g tester -m 700 ${own}/repo`), calls().join("\n"));
});

const CANT = "mini: its tests can't run as the user that rent/image.sh made for them: ";
const NO_NAME = (at: Machine["at"]) => `${at("mark")} doesn't have the name of a user`;
const NO_FOLDER = (at: Machine["at"]) => `there is no folder ${at("runs")} that this user can write`;
const NO_RULE = "mini: its tests can't be kept from this machine's AWS role: ";
const NO_MATCH = "iptables: No chain/target/match by that name.";
/** What sudo says before it runs the command all the same. */
const WARNS = "sudo: unable to resolve host rent-7: Name or service not known";
const NOT_THERE = "sudo: iptables: command not found";
/** Each row is why the tests can't run as their user, what the mark says or null for none, what is done to the machine for that, what the script says after CANT, and what it says in place of that, if anything. */
const CANTS: [why: string, mark: string | null, spoil: (at: Machine["at"]) => void, says: (at: Machine["at"]) => string, cant?: string][] = [
  ["sudo refuses", "tester\n", (at) => writeFileSync(at("refuses"), ""), () => "sudo: a password is required"],
  ["the mark can't be read, as a folder can't", null, (at) => mkdirSync(at("mark")), (at) => `cat: ${at("mark")}: Is a directory`],
  ["the mark is empty", "", () => {}, NO_NAME],
  ["the mark has no name in it", "-u root\n", () => {}, NO_NAME],
  ["the folder of the runs is missing", "tester\n", (at) => rmSync(at("runs"), { recursive: true }), NO_FOLDER],
  ["the folder of the runs can't be written", "tester\n", (at) => chmodSync(at("runs"), 0o555), NO_FOLDER],
  ["the firewall's rule that keeps them from the machine's AWS role can't be set", "tester\n", (at) => writeFileSync(at("unruled"), `${NO_MATCH}\nTry iptables --help for more information.\n`), () => NO_MATCH, NO_RULE],
  ["that rule can't be set, and sudo warned of something else first", "tester\n", (at) => writeFileSync(at("unruled"), `${WARNS}\n${NO_MATCH}\nTry iptables --help for more information.\n`), () => NO_MATCH, NO_RULE],
  ["there is no iptables to set that rule, and sudo warned of something else first", "tester\n", (at) => writeFileSync(at("unruled"), `${WARNS}\n${NOT_THERE}\n`), () => NOT_THERE, NO_RULE],
];

for (const [why, mark, spoil, says, cant = CANT] of CANTS) {
  test(`a machine takes no runs, says why, starts nothing of the tests and never runs them as the worker's user when ${why}`, async (t) => {
    const { at, start, calls } = machine(t, 'touch "$BOX/ran"', { mark, allows: true }); // With the file, only the mark keeps them from running as that user.
    spoil(at);
    for (const what of ["check", "run"]) {
      const run = start(what);
      assert.deepEqual([await run.ended, run.said()], [255, `${cant}${says(at)}\n`]);
    }
    assert.equal(existsSync(at("ran")), false);
    assert.deepEqual(calls().filter(startsShell), []);
  });
}
