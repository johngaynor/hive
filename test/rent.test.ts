// Starts hive: none
// Checks the scripts in rent/, which set up a rented Linux machine, make it
// ready to become an image, start its worker at boot, and shut it down in the
// end. rent/setup.sh doesn't run whole: CI's Linux is an Ubuntu too, where it
// would install packages. One part of it runs, with a stand-in for every command
// that it calls. The others run whole, as copies in a folder of the test's, with
// a PATH that has only stand-ins and a few harmless tools. bin/hive is a
// stand-in there too.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { plain } from "../src/plain.ts";

const RENT = path.join(import.meta.dirname, "../rent");
const SETUP = path.join(RENT, "setup.sh");

for (const script of ["setup.sh", "image.sh", "boot.sh", "end.sh"]) {
  test(`bash can read rent/${script}, which can be run`, () => {
    const { status, stderr } = spawnSync("bash", ["-n", path.join(RENT, script)], { encoding: "utf8" });
    assert.equal(status, 0, stderr);
    assert.equal(statSync(path.join(RENT, script)).mode & 0o111, 0o111);
  });
}

test("rent/setup.sh pins just, with the SHA-256 sum of its download for each architecture", () => {
  const text = readFileSync(SETUP, "utf8");
  assert.match(text, /^just_version=1\.60\.0$/m);
  assert.match(text, /^ *x86_64\) just_sum=c8f0c3c43a4ad4061857a491dce23427f2828f24cff2ebb6dd8d8024ba79a131 ;;$/m);
  assert.match(text, /^ *aarch64\) just_sum=0f87f3faa0b6de4316e75e599543d9011476299702015191ad085870466125ca ;;$/m);
});

test("rent/setup.sh pins the SHA-256 sum of NodeSource's script for its version of Node", () => {
  const text = readFileSync(SETUP, "utf8");
  assert.match(text, /^node_major=26$/m);
  assert.match(text, /^node_sum=4b735bb6ffba89e2965fa4219ec24c598b19d7ca63796ff6afaa324583333384$/m);
});

test("rent/image.sh pins the SHA-256 sum of Tailscale's install script", () => {
  assert.match(readFileSync(path.join(RENT, "image.sh"), "utf8"), /^tailscale_sum=361bef21cb4bd5d6a5d09d00863231dec9da07a0d17a8cd9f39bc55e62628558$/m);
});

/**
 * Stand-ins for what the part of the script that installs packages calls, on a
 * machine that has all but Node, or Node too when $node_state says so.
 * NodeSource's script always exits with 0, and apt offers Node 26 only once it
 * has run $offered times. Before that, apt offers Ubuntu's own. curl says what
 * it is asked for, and its download holds $download. With no folder on the PATH,
 * nothing real can run but the test's own Node, by its path, which works out a
 * sum since a Mac may have no sha256sum.
 */
const STAND_INS = `
set -euo pipefail
PATH=/nonexistent
offered=$1 work=$2 node_sum=$3 node=$4 download=$5 node_state=$6 ran=0 node_major=26
sudo() {
  case "$*" in
    *nodesource.sh) ran=$((ran + 1)); echo "NodeSource's script" ;;
    *"install nodejs") echo "install nodejs" ;;
  esac
}
apt-cache() { if [ "$ran" -ge "$offered" ]; then echo "  Candidate: 26.1.0-1nodesource1"; else echo "  Candidate: 18.19.1+dfsg-6ubuntu5"; fi; }
dpkg-query() { case "$*" in *nodejs) [ -n "$node_state" ] && echo "$node_state" ;; *) echo "installed 1.0" ;; esac; }
curl() { while [ "$1" != --output ]; do shift; done; printf %s "$download" > "$2"; echo "curl $3"; }
sha256sum() { "$node" -e 'console.log(crypto.createHash("sha256").update(fs.readFileSync(0)).digest("hex") + "  -")'; }
sleep() { SECONDS=$((SECONDS + $1)); }
`;

const sumOf = (text: string) => createHash("sha256").update(text).digest("hex");
/** What NodeSource's script holds when it is the one whose sum the setup has. */
const RIGHT = "the right script\n";
const DOWNLOADS = "curl https://deb.nodesource.com/setup_26.x";

/** Runs the part of the script that installs packages, on a machine whose dpkg-query says `state` of Node, or fails when that is empty. */
function installs(t: TestContext, { offered = 1, download = RIGHT, state = "" }) {
  const part = /^(patiently\(\) \{$.*?)^# Ubuntu's own just/ms.exec(readFileSync(SETUP, "utf8"))?.[1];
  assert.ok(part !== undefined, "the part of the script that installs packages is there");
  const work = mkdtempSync(path.join(tmpdir(), "hive-"));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const { status, stdout, stderr } = spawnSync("bash", ["-c", `${STAND_INS}${part}`, "setup", String(offered), work, sumOf(RIGHT), process.execPath, download, state], { encoding: "utf8" });
  return { status, stderr, lines: stdout.split("\n").slice(0, -1) };
}

/** Each row is how often NodeSource's script has to run before apt offers Node 26, how often it does run, and whether Node is installed then. */
const NODE: [what: string, offered: number, runs: number, installs: boolean][] = [
  ["installs Node once apt offers version 26", 1, 1, true],
  ["runs NodeSource's script again when it exits with 0 and apt still offers Ubuntu's Node", 3, 3, true],
  ["stops after 5 minutes, and never installs Ubuntu's Node", 1000, 31, false],
];

for (const [what, offered, runs, works] of NODE) {
  test(`rent/setup.sh ${what}`, (t) => {
    const { status, stderr, lines } = installs(t, { offered });
    assert.deepEqual(lines, [DOWNLOADS, ...Array(runs).fill("NodeSource's script"), ...(works ? ["install nodejs"] : [])], stderr);
    assert.equal(status, works ? 0 : 1, stderr);
  });
}

test("rent/setup.sh runs nothing of a NodeSource script with another SHA-256 sum, and doesn't try again", (t) => {
  const other = "another script\n";
  const { status, stderr, lines } = installs(t, { download: other });
  assert.deepEqual([status, stderr, lines], [1, `Node isn't installed: the SHA-256 sum of NodeSource's script is ${sumOf(other)}, and not ${sumOf(RIGHT)}.\n`, [DOWNLOADS]]);
});

test("rent/setup.sh downloads nothing for Node on a machine that has version 26", (t) => {
  assert.deepEqual(installs(t, { state: "installed 26.1.0-1nodesource1" }), { status: 0, stderr: "", lines: [] });
});

const KEY = "tskey-auth-kQ1/x*[y]-SECRET";
/** The secret of an OAuth client, which can be in the place of the key, and what goes after it for Tailscale. */
const CLIENT = "tskey-client-kQ1/x*[y]-SECRET";
const ASKED = "?ephemeral=true&preauthorized=true";
const TOKEN = "t0ken\\with&all?";
/** What the clock says, in seconds since 1970. */
const NOW = 1_798_000_000;
/** What Tailscale's install script holds here, unless a test has another in its place. The download ends it with a line break. */
const INSTALLER = "the install script";

/**
 * The stand-in for each command, which goes by the name that it is called by.
 * It adds what it is given to the file calls. A call that fits the pattern
 * $FAILS fails $TIMES times, and says $SAYS. Before that, aws shows the value
 * that it was asked for, and tailscale up what its key file holds. One that fits
 * $ANSWERS works and prints $ANSWER. The download of Tailscale's install script
 * holds $INSTALLER. sudo runs only other stand-ins.
 */
const STAND_IN = `#!/bin/bash
me=\${0##*/} call="\${0##*/} $*"
case $me in
  id)
    if [ "$#" = 2 ]; then [ -e "$BOX/tests-user" ] && echo 1001; exit; fi # The tests' user, once that is there.
    if [ "$1" = -un ]; then echo ubuntu; else echo "$USER_ID"; fi
    exit
    ;;
  uname) echo "$PROCESSOR"; exit ;;
  date) [ "$*" = +%s ] && echo "$NOW"; exit ;;
esac
echo "$call" >> "$BOX/calls"
case $call in
  *tailscale-key*) value=$KEY ;;
  *hive/rent/token*) value=$TOKEN ;;
  *hive/rent/dispatcher*) value=100.101.102.103 ;;
esac
if [[ $call == $KILLS ]]; then kill -TERM "$SCRIPT"; fi
if [[ $call == $FAILS ]]; then
  failed=0
  [ ! -e "$BOX/failed" ] || read -r failed < "$BOX/failed"
  if [ "$failed" -lt "$TIMES" ]; then
    echo $((failed + 1)) > "$BOX/failed"
    [ "$me" != aws ] || echo "$value"
    [ "$me $1" != "tailscale up" ] || echo "$(cat "\${2#--auth-key=file:}")"
    printf 'It broke: %s' "$SAYS" >&2
    exit 1
  fi
fi
if [[ $call == $ANSWERS ]]; then echo "$ANSWER"; exit; fi
case $call in
  curl*/api/token) echo a-session ;;
  curl*/tags/instance/Name) if [ -n "$NAME" ]; then printf '%s\\n200' "$NAME"; else printf 'Not Found\\n404'; fi ;;
  curl*/placement/region) printf 'us-east-2\\n200' ;;
  curl*/install.sh) while [ "$1" != --output ]; do shift; done; echo "$INSTALLER" > "$2" ;;
  aws*) echo "$value" ;;
  "sudo sh "*) [ "$(cat "$2")" = "the install script" ] && ln -s "$BOX/stand-in" "$BOX/bin/tailscale" ;;
  "sudo test -e /var/lib/tailscale/tailscaled.state") [ -e "$BOX/state" ] ;;
  "sudo rm -f /var/lib/tailscale/tailscaled.state") rm -f "$BOX/state" ;;
  "sudo useradd "*) echo > "$BOX/tests-user" ;;
  "sudo -n -u hive-tests sudo "*) exit 1 ;;
  "sudo grep "*) [ -e "$BOX/etc/\${call##*/}" ] ;;
  "sudo tee "*) cat >> "$BOX/etc/\${call##*/}" ;;
  "sudo rm -f /etc/hive-tests-user") rm -f "$BOX/etc/hive-tests-user" ;;
  "sudo tailscale "* | "sudo snap "* | "sudo loginctl "* | "sudo systemctl "* | "sudo iptables "*) exec "$@" ;;
  "sudo env "*" install iptables") ln -s "$BOX/stand-in" "$BOX/bin/iptables" ;;
  "iptables --check "*) [ -e "$BOX/rules" ] && [ "$(cat "$BOX/rules")" = "\${*:2}" ] || { echo "iptables: Bad rule" >&2; exit 1; } ;;
  "iptables --append "*) echo "\${*:2}" >> "$BOX/rules" ;;
  "snap install "*) ln -s "$BOX/stand-in" "$BOX/bin/aws" ;;
  "tailscale up "*) file=\${2#--auth-key=file:}; cp -p "$file" "$BOX/key-given" ;;
  "tailscale status "*) echo "$STATUS" ;;
  git* | npm*) [ "$PWD" = "$BOX/100% hive" ] ;;
esac
`;

/** A machine that isn't one: a copy of rent/ in a checkout, a home and a PATH of its own. */
function machine(t: TestContext, missing: string[] = []) {
  const box = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
  t.after(() => rmSync(box, { recursive: true, force: true }));
  const at = (...parts: string[]) => path.join(box, ...parts);
  for (const folder of ["bin", "etc", "home", "run", "100% hive/bin"]) mkdirSync(at(folder), { recursive: true });
  cpSync(RENT, at("100% hive/rent"), { recursive: true });
  writeFileSync(at("stand-in"), STAND_IN, { mode: 0o755 });
  writeFileSync(at("os-release"), UBUNTU);
  const image = at("100% hive/rent/image.sh");
  writeFileSync(image, readFileSync(image, "utf8").replace("/etc/os-release", at("os-release")).replace(/^tailscale_sum=.*$/m, `tailscale_sum=${sumOf(`${INSTALLER}\n`)}`));
  const boot = at("100% hive/rent/boot.sh");
  writeFileSync(boot, readFileSync(boot, "utf8").replace("/etc/hive-tests-user", at("etc/hive-tests-user")));
  const end = at("100% hive/rent/end.sh");
  writeFileSync(end, readFileSync(end, "utf8").replace("/proc/uptime", at("uptime")));
  for (const command of ["aws", "curl", "date", "git", "id", "iptables", "loginctl", "npm", "snap", "sudo", "systemctl", "tailscale", "uname"]) {
    if (!missing.includes(command)) symlinkSync(at("stand-in"), at("bin", command));
  }
  symlinkSync(at("stand-in"), at("100% hive/bin/hive"));
  for (const tool of ["bash", "cat","chmod", "cp", "dirname", "ln", "mkdir", "mktemp", "mv", "perl", "rm", "sed"]) {
    const real = ["/bin", "/usr/bin"].map((folder) => path.join(folder, tool)).find((file) => existsSync(file));
    assert.ok(real !== undefined, `${tool} is on this computer`);
    writeFileSync(at("bin", tool), `#!/bin/bash\nexec ${real} "$@"\n`, { mode: 0o755 }); // No link, since a Mac's perl looks for the rest of itself beside it.
  }
  // A Mac may have no sha256sum, so this one works out the sum of its input with Node.
  const sums = 'process.stdout.write(crypto.createHash("sha256").update(fs.readFileSync(0)).digest("hex") + "  -\\n")';
  writeFileSync(at("bin/sha256sum"), `#!/bin/bash\nexec "${process.execPath}" -e '${sums}'\n`, { mode: 0o755 });
  /** Runs a script of rent/ whole. A sleep only moves the clock on, and is in the calls too. */
  function run(script: string, env: Record<string, string> = {}, ...args: string[]) {
    rmSync(at("calls"), { force: true });
    const start = `export SCRIPT=$$; sleep() { echo "sleep $1" >> "$BOX/calls"; SECONDS=$((SECONDS + $1)); }; script=$1; shift; . "$script"`; // Without the shift, the script would have its own path as its first argument.
    const { status, stdout, stderr } = spawnSync("/bin/bash", ["-c", start, "bash", at("100% hive/rent", script), ...args], {
      encoding: "utf8",
      env: { BOX: box, HOME: at("home"), XDG_RUNTIME_DIR: at("run"), TMPDIR: at("run"), PATH: at("bin"), KEY, TOKEN, NAME: "rent-7", KILLS: "", FAILS: "", TIMES: "1000", SAYS: "", ANSWERS: "", ANSWER: "", STATUS: "", USER_ID: "1000", PROCESSOR: "aarch64", NOW: String(NOW), INSTALLER, ...env },
    });
    const all = existsSync(at("calls")) ? readFileSync(at("calls"), "utf8") : "";
    for (const secret of [env["KEY"] ?? KEY, TOKEN]) assert.ok(!`${stdout}${stderr}${all}`.includes(secret), plain(`a secret is shown, or given to a command: ${stdout}${stderr}${all}`));
    assert.equal(`${stdout}${stderr}`, plain(`${stdout}${stderr}`), "each control character is shown as a sign");
    assert.deepEqual(readdirSync(at("run")), [], "the script leaves no file of its own");
    const calls = all.replaceAll(box, "").replace(/hive-boot\.\w+/g, "hive-boot.X").split("\n").slice(0, -1);
    return { status, stdout, stderr, calls: calls.filter((call) => !call.startsWith("sleep ")), sleeps: calls.filter((call) => call === "sleep 10").length };
  }
  return { at, run };
}

/** In place of a file, a folder that has its name, which nobody can read as a file. */
const UNREADABLE = Symbol("a folder");

/** One from an image on which rent/image.sh has made the tests' user, whose name is in `mark`. */
function withTestsUser(t: TestContext, mark: string | typeof UNREADABLE = "hive-tests\n") {
  const made = machine(t);
  const file = made.at("etc/hive-tests-user");
  if (mark === UNREADABLE) mkdirSync(file);
  else writeFileSync(file, mark);
  return made;
}

const mode = (file: string) => statSync(file).mode & 0o777;

const asks = (rest: string) => `curl --silent --show-error --max-time 10 --header X-aws-ec2-metadata-token: a-session --write-out \\n%{http_code} http://169.254.169.254/latest/meta-data/${rest}`;
const reads = (name: string) => `aws ssm get-parameter --region us-east-2 --name /hive/rent/${name} --with-decryption --query Parameter.Value --output text --cli-connect-timeout 10 --cli-read-timeout 20`;
const JOINS = "tailscale up --auth-key=file:/run/hive-boot.X/key --hostname=rent-7 --timeout=30s";
const SESSION = "curl --silent --show-error --max-time 10 --fail --request PUT --header X-aws-ec2-metadata-token-ttl-seconds: 300 http://169.254.169.254/latest/api/token";
const NAMED = [SESSION, asks("tags/instance/Name")];
/** What starts the timer that ends the machine. */
const TIMED = ["systemctl --user daemon-reload", "systemctl --user enable --now hive.rent-end.timer"];
/** The firewall's rule that keeps every user but the machine's own, which is ubuntu here, from the machine's role. */
const RULE = "OUTPUT --proto tcp --destination 169.254.169.254 --match owner ! --uid-owner ubuntu --jump REJECT";
const ADDS_RULE = [`sudo iptables --append ${RULE}`, `iptables --append ${RULE}`];
/** What sets that rule when it isn't there yet. */
const RULED = [`sudo iptables --check ${RULE}`, `iptables --check ${RULE}`, ...ADDS_RULE];
/** All that rent/boot.sh calls, in order, on a machine on which each step works at once. */
const BOOT = [
  ...TIMED,
  ...RULED,
  ...NAMED,
  asks("placement/region"),
  reads("tailscale-key"),
  reads("token"),
  reads("dispatcher"),
  `sudo ${JOINS}`,
  JOINS,
  "git pull --ff-only",
  "npm install --no-save --ignore-scripts",
  "hive install worker 100.101.102.103 ubuntu@rent-7",
];

/** Each row is what the parameter tailscale-key holds, that value, what the file that tailscale reads holds then, and whether it asks for the tag. */
const KEYS: [what: string, key: string, file: string, tagged: boolean][] = [
  ["an auth key", KEY, KEY, false],
  ["an OAuth client's secret", CLIENT, `${CLIENT}${ASKED}`, true],
];

for (const [what, key, file, tagged] of KEYS) {
  test(`rent/boot.sh has a timer end the machine, keeps the tests' user from its role, finds its name and secrets, joins Tailscale with ${what}, updates hive and installs the worker, and when run again leaves one firewall rule`, (t) => {
    const { at, run } = withTestsUser(t);
    const token = at("home/.hive/dispatcher/token");
    const log = at("home/.hive/rent-boot.log");
    for (const boot of ["first", "second"]) {
      const { status, stdout, stderr, calls, sleeps } = run("boot.sh", { KEY: key });
      assert.deepEqual([status, stdout, stderr, sleeps], [0, "The worker ubuntu@rent-7 is installed.\n", "", 0], boot);
      const expected = boot === "first" ? BOOT : BOOT.filter((call) => !ADDS_RULE.includes(call));
      assert.deepEqual(calls, expected.map((call) => (tagged && call.endsWith(JOINS) ? `${call} --advertise-tags=tag:rent` : call)));
      assert.equal(readFileSync(at("rules"), "utf8"), `${RULE}\n`);
      assert.deepEqual([readFileSync(at("key-given"), "utf8"), mode(at("key-given"))], [file, 0o600]);
      assert.deepEqual([readFileSync(token, "utf8"), mode(token), mode(path.dirname(token))], [`${TOKEN}\n`, 0o600, 0o700]);
      assert.deepEqual(readdirSync(path.dirname(token)), ["token"]);
      assert.equal(mode(log), 0o600);
      for (const one of [token, log]) chmodSync(one, 0o644); // The next boot has to take this back.
    }
  });
}

/** Each row is a machine whose tests run as its own user, as in src/runner/worker.sh, and that machine. That user needs the role, so there is no rule for it. */
const OWN_USER: [what: string, make: (t: TestContext) => ReturnType<typeof machine>][] = [
  ["from an older image, which has no user for the tests", (t) => machine(t)],
  ["whose mark names its own user", (t) => withTestsUser(t, "ubuntu\n")],
];

for (const [what, make] of OWN_USER) {
  test(`rent/boot.sh sets no firewall rule and still installs the worker on a machine ${what}`, (t) => {
    const { status, stderr, calls } = make(t).run("boot.sh");
    assert.deepEqual([status, stderr, calls], [0, "", BOOT.filter((call) => !RULED.includes(call))]);
  });
}

test("rent/end.sh install writes the units of the timer that runs it once a minute, and starts that", (t) => {
  const { at, run } = machine(t);
  const { status, stdout, stderr, calls } = run("end.sh", {}, "install");
  assert.deepEqual([status, stdout, stderr, calls], [0, "", "", TIMED]);
  const units = at("home/.config/systemd/user");
  assert.deepEqual(readdirSync(units).sort(), ["hive.rent-end.service", "hive.rent-end.timer"]);
  assert.equal(readFileSync(path.join(units, "hive.rent-end.service"), "utf8"), `[Unit]
Description=hive: ends this rented machine when it is up too long or has lost the dispatcher

[Service]
Type=oneshot
ExecStart=":${at("100%% hive/rent/end.sh")}"
StandardOutput=append:%h/.hive/rent-boot.log
StandardError=append:%h/.hive/rent-boot.log
`);
  assert.equal(readFileSync(path.join(units, "hive.rent-end.timer"), "utf8"), `[Unit]
Description=hive: looks once a minute whether this rented machine is to end

[Timer]
OnCalendar=minutely
AccuracySec=1s

[Install]
WantedBy=timers.target
`);
});

const SHUTS = ["sudo shutdown -h now"];
const TOO_LONG = "This machine ends itself: it has been up for 12 hours.\n";
const NO_ANSWER = "This machine ends itself: the dispatcher hasn't answered for 30 minutes.\n";
const [HALF_AN_HOUR, HALF_A_DAY] = [30 * 60, 12 * 60 * 60];
const ago = (seconds: number) => `${NOW - seconds}\n`;
/** Each row is a machine, for how many seconds it is up, the worker's note of when the dispatcher last answered or null for none, and what the log has then, or "" when the machine goes on. */
const ENDS: [what: string, up: number, note: string | typeof UNREADABLE | null, says: string][] = [
  ["is up for 12 hours, with an answer just now", HALF_A_DAY, ago(0), TOO_LONG],
  ["is up for a second less than 12 hours, with an answer just now", HALF_A_DAY - 1, ago(0), ""],
  ["is up for 12 hours and had no answer either", HALF_A_DAY, null, TOO_LONG],
  ["had its last answer 30 minutes ago", 5000, ago(HALF_AN_HOUR), NO_ANSWER],
  ["had its last answer a second less than 30 minutes ago", 5000, ago(HALF_AN_HOUR - 1), ""],
  ["never had an answer, and is up for 30 minutes", HALF_AN_HOUR, null, NO_ANSWER],
  ["never had an answer, and is up for a second less than 30 minutes", HALF_AN_HOUR - 1, null, ""],
  ["has a note that is no number", HALF_AN_HOUR, "08x\n", NO_ANSWER],
  ["has a note that is empty", HALF_AN_HOUR, "", NO_ANSWER],
  ["has a note that can't be read", HALF_AN_HOUR, UNREADABLE, NO_ANSWER],
  ["has a note from before it was started again", HALF_AN_HOUR - 1, ago(HALF_A_DAY), ""],
];

for (const [what, up, note, says] of ENDS) {
  test(`rent/end.sh ${says === "" ? "leaves a machine up" : "shuts a machine down"} that ${what}`, (t) => {
    const { at, run } = machine(t);
    const log = at("home/.hive/rent-boot.log");
    mkdirSync(path.dirname(log));
    writeFileSync(log, "from before\n");
    writeFileSync(at("uptime"), `${up}.99 12345.67\n`);
    if (note === UNREADABLE) mkdirSync(at("home/.hive/answered"));
    else if (note !== null) writeFileSync(at("home/.hive/answered"), note);
    const { status, stdout, stderr, calls } = run("end.sh");
    assert.deepEqual([status, stdout, stderr, calls], [0, "", "", says === "" ? [] : SHUTS]);
    assert.equal(readFileSync(log, "utf8"), `from before\n${says}`);
  });
}

test("rent/end.sh shuts the machine down also when it can't write why", (t) => {
  const { at, run } = machine(t);
  writeFileSync(at("home/.hive"), ""); // A file, so that there is no log in it.
  writeFileSync(at("uptime"), `${HALF_A_DAY}.00 0.00\n`);
  const { status, calls } = run("end.sh");
  assert.deepEqual([status, calls], [0, SHUTS]);
});

const NO_TAG = "This machine has no Name tag that it can read, so this script installs no worker. Its launch template has to allow tags in the instance metadata.";
/** What a terminal would act on, with characters of each kind that plain has a sign for, and some that stay. */
const CONTROLS = "\u001b[2J\u0007\b\u000b\r\u001f\u007f\u0080\u009f é\t☕";
// A carriage return at the end is a sign too, and only one before a line break is a part of that.
for (const name of ["web-1", "rent-0", "rent-01", "rent-7x", "my-rent-7", "rent-", `rent-7${CONTROLS}`, "rent-7\r", "rent-7\r\nrent-8", ""]) {
  test(`rent/boot.sh starts no worker and reads no parameter with ${name === "" ? "no Name tag" : `the Name tag ${plain(JSON.stringify(name))}`}`, (t) => {
    const { status, stdout, stderr, calls, sleeps } = withTestsUser(t).run("boot.sh", { NAME: name });
    const why = name === "" ? NO_TAG : `This machine's Name tag is "${plain(name)}", and not rent-<number>, so this script installs no worker.`;
    assert.deepEqual([status, stdout, stderr, calls, sleeps], [1, "", `${why}\n`, [...TIMED, ...RULED, ...NAMED], 0]);
  });
}

/** How the last line begins, which holds also after a reboot, when the worker that an earlier boot installed has started by itself. */
const NO_WORKER = "This script installs no worker, though one from an earlier boot may still run:";
const STILL = (step: string) => `${NO_WORKER} ${step} still fails after 5 minutes.`;
const RULING = STILL("keeping the tests from this machine's AWS role");
const NO_NAME = "/etc/hive-tests-user doesn't have the name of a user.";
const BOTH = `${KEY}${CONTROLS} and ${TOKEN}\r`;
const BOTH_HIDDEN = `It broke: <hidden>${plain(CONTROLS)} and <hidden>␍`;
const NAMING = STILL("reading its name and region from AWS");
const PARAMETERS = STILL("reading its parameters from Parameter Store");
const UPDATE = STILL("updating hive");
/** What the boot says when it goes on without the timer, as in the row where ~/.hive is a file, so that neither the timer's log nor the token can be written. */
const NOT_TIMED = "This machine doesn't end itself, since its timer can't be set up.";
/** Each row is what never works, what the stand-ins do for that, a line that says why, how often the script waits at most, its last line, and the commands that it has called by then, after those for the timer and the firewall's rule. A row with a mark, which is what is in the place of the name of the tests' user, never gets to that rule. */
const NEVER: [what: string, env: Record<string, string>, why: string, waits: number, last: string, commands: string[], mark?: string | typeof UNREADABLE][] = [
  ["the firewall's rule", { FAILS: "iptables*", SAYS: CONTROLS }, `It broke: ${plain(CONTROLS)}`, 30, RULING, []],
  ["the read of the tests' user, whose mark is a folder", {}, "cat: /etc/hive-tests-user: Is a directory", 30, RULING, [], UNREADABLE],
  ["the read of the tests' user, whose mark is empty", {}, NO_NAME, 30, RULING, [], ""],
  ["the read of the tests' user, whose mark holds no user's name", {}, NO_NAME, 30, RULING, [], "hive tests\n"],
  ["the metadata service", { FAILS: "curl*", SAYS: CONTROLS }, `It broke: ${plain(CONTROLS)}`, 30, NAMING, ["curl"]],
  ["the read of the Name tag, with a 500", { ANSWERS: "curl*/instance/Name", ANSWER: "Oops\n500" }, "The instance metadata service answered 500 for tags/instance/Name.", 30, NAMING, ["curl"]],
  ["the read of the region, with a 500", { ANSWERS: "curl*/region", ANSWER: "Oops\n500" }, "The instance metadata service answered 500 for placement/region.", 30, NAMING, ["curl"]],
  ["the read of the region, which there is none of", { ANSWERS: "curl*/region", ANSWER: "Not Found\n404" }, "The instance metadata service doesn't say the region.", 30, NAMING, ["curl"]],
  ["the read of the key, which aws shows", { FAILS: "aws*tailscale-key*", SAYS: KEY }, "It broke: <hidden>", 30, PARAMETERS, ["curl", "aws"]],
  ["the read of the token, which is empty", { ANSWERS: "aws*/hive/rent/token*" }, "The parameter /hive/rent/token is empty.", 30, PARAMETERS, ["curl", "aws"]],
  ["the read of the dispatcher", { FAILS: "aws*dispatcher*", SAYS: BOTH }, BOTH_HIDDEN, 30, PARAMETERS, ["curl", "aws"]],
  ["Tailscale", { FAILS: "tailscale*", SAYS: BOTH }, BOTH_HIDDEN, 30, STILL("joining Tailscale"), ["curl", "aws", "sudo", "tailscale"]],
  ["Tailscale, which shows the OAuth client's secret that it was given", { KEY: CLIENT, FAILS: "tailscale*" }, `<hidden>${ASKED}`, 30, STILL("joining Tailscale"), ["curl", "aws", "sudo", "tailscale"]],
  ["the write of the token", {}, NOT_TIMED, 30, STILL("writing the workers' token"), ["curl", "aws", "sudo", "tailscale"]],
  ["git", { FAILS: "git*", SAYS: BOTH }, BOTH_HIDDEN, 30, UPDATE, ["curl", "aws", "sudo", "tailscale", "git"]],
  ["npm", { FAILS: "npm*", SAYS: BOTH }, BOTH_HIDDEN, 30, UPDATE, ["curl", "aws", "sudo", "tailscale", "git", "npm"]],
  ["the install of the worker", { FAILS: "hive*", SAYS: BOTH }, BOTH_HIDDEN, 0, `${NO_WORKER} the install fails.`, ["curl", "aws", "sudo", "tailscale", "git", "npm", "hive"]],
];

for (const [what, env, why, waits, last, commands, mark] of NEVER) {
  test(`rent/boot.sh ends with 1, hides the secrets and does nothing after it when this never works: ${what}`, (t) => {
    const { at, run } = withTestsUser(t, mark);
    const isFile = why === NOT_TIMED;
    if (isFile) writeFileSync(at("home/.hive"), ""); // So that the folder in it can't be made.
    const { status, stdout, stderr, calls, sleeps } = run("boot.sh", env);
    assert.deepEqual([status, stdout, stderr.trimEnd().split("\n").at(-1)], [1, "", last]);
    // The clock also has the time that the calls take, so that there can be fewer waits on a slow computer.
    assert.ok(sleeps <= waits && sleeps >= waits - 10, `it waited ${sleeps} times`);
    assert.deepEqual([...new Set(calls.map((call) => call.split(" ")[0]))], [...new Set([...(isFile ? [] : ["systemctl"]), ...(mark === undefined ? ["sudo", "iptables"] : []), ...commands])]);
    const said = stderr.replaceAll(at(), "").replace(/^\/bin\/cat: /gm, "cat: "); // Linux's cat gives the path that it was started by.
    assert.ok(said.split("\n").includes(why), stderr);
  });
}

test("rent/boot.sh goes on once a step works, here at its third try", (t) => {
  const { status, calls, sleeps } = withTestsUser(t).run("boot.sh", { FAILS: "tailscale*", TIMES: "2" });
  const joins = BOOT.indexOf(JOINS) + 1;
  assert.deepEqual([status, sleeps], [0, 2]);
  assert.deepEqual(calls, [...BOOT.slice(0, joins), `sudo ${JOINS}`, JOINS, `sudo ${JOINS}`, JOINS, ...BOOT.slice(joins)]);
});

test("rent/boot.sh removes the file with the key also when it is stopped, and installs no worker", (t) => {
  const { status, calls } = withTestsUser(t).run("boot.sh", { KILLS: "tailscale*" });
  assert.deepEqual([status, calls], [143, BOOT.slice(0, BOOT.indexOf(JOINS) + 1)]);
});

const TESTS_STATE = "sudo test -e /var/lib/tailscale/tailscaled.state";
const ASKS_STATUS = "tailscale status --json";
const DOWNLOADS_INSTALLER = "curl --fail --silent --show-error --location --retry 3 --output <file> https://tailscale.com/install.sh";
const MAKES_USER = "sudo useradd --create-home --user-group --shell /bin/bash hive-tests";
const DENIES = ["/etc/cron.deny", "/etc/at.deny"].map((file) => [`sudo grep -qxF hive-tests ${file}`, `sudo tee -a ${file}`] as const);
/** What the script calls for the tests' user, up to where it asks whether that one can use sudo, when `isNew` says that the user isn't there yet. */
const asksUser = (isNew: boolean) => [
  "sudo rm -f /etc/hive-tests-user",
  ...(isNew ? [MAKES_USER] : []),
  "sudo usermod --groups  hive-tests",
  "sudo install -d -o ubuntu -m 711 /var/lib/hive-tests",
  "sudo systemctl mask user@1001.service",
  "systemctl mask user@1001.service",
  ...DENIES.flatMap(([asks, adds]) => (isNew ? [asks, adds] : [asks])),
  "sudo -n -u hive-tests true",
  "sudo -n -u hive-tests sudo -n true",
];
/** All that it calls once the machine has what it installs. */
const ready = (isNew: boolean) => [
  ...asksUser(isNew),
  "sudo tee /etc/hive-tests-user",
  "sudo chmod 644 /etc/hive-tests-user",
  "sudo systemctl stop tailscaled",
  "systemctl stop tailscaled",
  "sudo rm -f /var/lib/tailscale/tailscaled.state",
  "sudo loginctl enable-linger ubuntu",
  "loginctl enable-linger ubuntu",
  "systemctl --user daemon-reload",
  "systemctl --user enable hive.rent-boot.service",
];

test("rent/image.sh installs what is missing and has rent/boot.sh run at each boot but not now, and can run again", (t) => {
  const { at, run } = machine(t, ["aws", "iptables", "tailscale"]);
  const done = "This machine is ready to become an image. Stop it and make the image now, before anything joins it to Tailscale.\n";
  const log = at("home/.hive/rent-boot.log");
  const first = run("image.sh");
  assert.deepEqual([first.status, first.stdout, first.stderr], [0, done, ""]);
  assert.deepEqual(first.calls.map((call) => call.replace(/\S+\/tailscale\.sh/, "<file>")), [
    "sudo true",
    DOWNLOADS_INSTALLER,
    "sudo sh <file>",
    "sudo snap install aws-cli --classic",
    "snap install aws-cli --classic",
    "sudo env DEBIAN_FRONTEND=noninteractive apt-get -o DPkg::Lock::Timeout=300 --yes install iptables",
    ...ready(true),
  ]);
  const inEtc = () => ["cron.deny", "at.deny", "hive-tests-user"].map((name) => readFileSync(at("etc", name), "utf8"));
  assert.deepEqual(inEtc(), Array(3).fill("hive-tests\n"));
  assert.equal(mode(at("home")) & 0o007, 0, "the tests' user can't enter the home folder of the worker's user");
  const unit = readFileSync(at("home/.config/systemd/user/hive.rent-boot.service"), "utf8");
  assert.equal(unit, `[Unit]
Description=hive: has this rented machine take test runs

[Service]
Type=exec
ExecStart=":${at("100%% hive/rent/boot.sh")}"
StandardOutput=append:%h/.hive/rent-boot.log
StandardError=append:%h/.hive/rent-boot.log

[Install]
WantedBy=default.target
`);
  assert.equal(mode(log), 0o600);

  chmodSync(log, 0o644);
  writeFileSync(at("state"), ""); // As when Tailscale has run since, and nobody has joined it.
  const second = run("image.sh", { STATUS: '{\n  "BackendState": "NeedsLogin"\n}' });
  assert.deepEqual([second.status, second.stdout, second.stderr], [0, done, ""]);
  assert.deepEqual(second.calls, ["sudo true", TESTS_STATE, ASKS_STATUS, ...ready(false)]);
  assert.deepEqual(inEtc(), Array(3).fill("hive-tests\n"));
  assert.deepEqual([existsSync(at("state")), mode(log)], [false, 0o600]);
});

test("rent/image.sh runs nothing of an install script of Tailscale's with another sum, and does nothing after it", (t) => {
  const { at, run } = machine(t, ["aws", "iptables", "tailscale"]);
  const { status, stdout, stderr, calls } = run("image.sh", { INSTALLER: "another script" });
  assert.deepEqual(calls.map((call) => call.replace(/\S+\/tailscale\.sh/, "<file>")), ["sudo true", DOWNLOADS_INSTALLER]);
  assert.deepEqual([status, stdout, stderr], [1, "", `Tailscale isn't installed: the SHA-256 sum of its install script is ${sumOf("another script\n")}, and not ${sumOf(`${INSTALLER}\n`)}.\n`]);
  assert.deepEqual(readdirSync(at("home")), []);
});

test("rent/image.sh refuses when the tests' user can use sudo after all, and leaves no mark, also none from before", (t) => {
  const { at, run } = machine(t);
  writeFileSync(at("etc/hive-tests-user"), "hive-tests\n");
  const { status, stdout, stderr, calls } = run("image.sh", { ANSWERS: "sudo -n -u hive-tests sudo*" });
  assert.deepEqual([status, stdout.trim(), stderr], [1, "", "The tests' user hive-tests can use sudo on this machine, so tests could take it over. Look in /etc/sudoers and /etc/sudoers.d for what lets it, and run this again.\n"]);
  assert.deepEqual(calls, ["sudo true", TESTS_STATE, ...asksUser(true)]);
  assert.equal(existsSync(at("etc/hive-tests-user")), false);
});

const UBUNTU = "ID=ubuntu\nVERSION_ID=24.04\n";
/** Each row is a machine, its /etc/os-release or null when it has none, its user's ID, its processor, and whether the script takes it. */
const MACHINES: [what: string, release: string | null, user: string, processor: string, takes: boolean][] = [
  ["an x86_64 processor", UBUNTU, "1000", "x86_64", true],
  ["another processor", UBUNTU, "1000", "riscv64", false],
  ["root as its user", UBUNTU, "0", "aarch64", false],
  ["another version of Ubuntu", "ID=ubuntu\nVERSION_ID=22.04\n", "1000", "aarch64", false],
  ["another system", "ID=debian\nVERSION_ID=24.04\n", "1000", "aarch64", false],
  ["no /etc/os-release", null, "1000", "aarch64", false],
];

for (const [what, release, user, processor, takes] of MACHINES) {
  test(`rent/image.sh ${takes ? "takes" : "refuses, and changes nothing on,"} a machine with ${what}`, (t) => {
    const { at, run } = machine(t);
    if (release === null) rmSync(at("os-release"));
    else writeFileSync(at("os-release"), release);
    const { status, stderr, calls } = run("image.sh", { USER_ID: user, PROCESSOR: processor });
    if (takes) assert.deepEqual([status, stderr, calls], [0, "", ["sudo true", TESTS_STATE, ...ready(true)]]);
    else assert.deepEqual([status, stderr, calls, readdirSync(at("home"))], [1, "This script gets Ubuntu 24.04 ready to become an image, for a user who isn't root.\n", [], []]);
  });
}

const JOINED = "This machine is joined to Tailscale. Run sudo tailscale logout first, so that the image isn't.";
const CANT_TELL = "This script can't tell whether this machine is joined to Tailscale, so it changed nothing: ";
/** Each row is what the machine has, the file that shows it, what the stand-ins do for that, why the script refuses, and what it has called by then. */
const HOLDS: [what: string, file: string, env: Record<string, string>, why: string, calls: string[]][] = [
  ["the workers' token", "home/.hive/dispatcher/token", {}, "This machine has the workers' token, in ~/.hive/dispatcher/token. An image of it would hold that secret. Remove it first.", []],
  ["Tailscale, joined and running", "state", { STATUS: '{"BackendState": "Running"}' }, JOINED, [TESTS_STATE, ASKS_STATUS]],
  ["Tailscale, joined and stopped", "state", { STATUS: '{"BackendState": "Stopped"}' }, JOINED, [TESTS_STATE, ASKS_STATUS]],
  ["a Tailscale whose service is off", "state", { FAILS: "tailscale status*", SAYS: `${CONTROLS}\r` }, `${CANT_TELL}It broke: ${plain(CONTROLS)}␍`, [TESTS_STATE, ASKS_STATUS]],
  ["a Tailscale that doesn't say whether it is joined", "state", { STATUS: "{}" }, `${CANT_TELL}{}`, [TESTS_STATE, ASKS_STATUS]],
  ["a Tailscale that is still starting", "state", { STATUS: '{"BackendState": "NoState"}' }, `${CANT_TELL}{"BackendState": "NoState"}`, [TESTS_STATE, ASKS_STATUS]],
  ["a worker", "home/.config/systemd/user/hive.worker.service", {}, "A hive worker is installed on this machine. Run bin/hive uninstall worker first, so that the image starts none under this name.", [TESTS_STATE]],
];

for (const [what, file, env, why, asked] of HOLDS) {
  test(`rent/image.sh refuses a machine with ${what}, and changes nothing`, (t) => {
    const { at, run } = machine(t);
    mkdirSync(path.dirname(at(file)), { recursive: true });
    writeFileSync(at(file), "");
    const { status, stdout, stderr, calls } = run("image.sh", env);
    assert.deepEqual([status, stdout, stderr, calls], [1, "", `${why}\n`, ["sudo true", ...asked]]);
    assert.deepEqual([existsSync(at("home/.config/systemd/user/hive.rent-boot.service")), existsSync(at("home/.hive/rent-boot.log"))], [false, false]);
  });
}
