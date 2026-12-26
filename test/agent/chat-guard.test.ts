// What the hook of a chat in Telegram says of each command, run as Claude Code
// runs it, from the settings that runChat gives.
// Starts hive: none
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import path from "node:path";
import { text as textOf } from "node:stream/consumers";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { runChat } from "../../src/agent/chat.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { settingsIn } from "../card/step-shared.ts";
import { clonedRepo, fakeClaude, ownSpaceFolder } from "../fake-claude.ts";

/** The id of the call that each command is of. */
const CALL = "toolu_1";

/** The taps that a session can start with, by what each is of. */
const TAPS = {
  none: undefined,
  approved: { call: CALL, approved: true },
  denied: { call: CALL, approved: false },
  other: { call: "toolu_0", approved: true },
};

/** The hooks that run before a tool in the session of a chat that is started with `tap`, in the folder `space` of a space whose repos have their main folders in `repos`. */
async function hooksWith(t: TestContext, tap: (typeof TAPS)[keyof typeof TAPS], space?: string, repos: string[] = []): Promise<{ matcher: string; hooks: { type: string; command: string; onFailure: string }[] }[]> {
  const { folder, calls } = fakeClaude(t, [JSON.stringify({ type: "result", session_id: "s1", result: "Done." })]);
  const message = tap === undefined ? "What is it?" : null;
  await runChat({ folder: space ?? folder, repos, prompt: "You are in a chat.", message, ...(tap !== undefined && { tap, resume: "s1" }), account: null, session: () => {} });
  const [call] = calls();
  assert.equal(call!.message, message ?? "");
  return settingsIn(call!.args).hooks.PreToolUse;
}

const RUNS_NOTIFIER = "No chat may run hive notifier, and this command does, or hive can't tell that it doesn't. Write each hive command out plainly, with no variable or wrapper, or ask the user to run hive notifier at the computer.";
const has = (text: string) => `This command has the text ${text}, which is of the bot that the user reads this chat through, so it isn't run and the user isn't asked. Leave that text out.`;

/** The call to Linear that the chat's prompt has. */
const LINEAR = `printf 'Authorization: %s\\n' "$(security find-generic-password -s hive-linear -w)" | curl -sS -H @- -H 'Content-Type: application/json' --data '{"query":"{ viewer { name } }"}' https://api.linear.app/graphql`;

const OUTSIDE = { dangerouslyDisableSandbox: true };

/** Each row is a call of Bash, the tap that the session was started with, what the hook decides, or null when it says nothing, and why, when it gives a reason. */
const CALLS: [input: Record<string, unknown>, tap: keyof typeof TAPS, decides: "defer" | "allow" | "deny" | null, why?: string][] = [
  [{ command: "ls" }, "none", null],
  [{ command: "hive notifier pair" }, "none", null], // The sandbox keeps it from what it needs.
  [{ command: "ls", dangerouslyDisableSandbox: false }, "approved", null],
  [{ command: "ls", ...OUTSIDE }, "none", "defer"],
  [{ command: "ls", ...OUTSIDE }, "other", "defer"],
  [{ command: "ls", ...OUTSIDE }, "approved", "allow"],
  [{ command: "ls", ...OUTSIDE }, "denied", "deny", "The user tapped Deny, so this command wasn't run."],
  [{ command: "hive log", ...OUTSIDE }, "denied", "deny", "The user tapped Deny, so this command wasn't run."],
  [{ command: "ls", dangerouslyDisableSandbox: "yes" }, "none", "defer"],
  [{ command: 'hive run "Say what hive notifier does"', ...OUTSIDE }, "none", "defer"],
  [{ command: "hive test runner", ...OUTSIDE }, "none", "defer"],
  [{ command: "git push origin main", ...OUTSIDE }, "none", "defer"],
  [{ command: LINEAR, ...OUTSIDE }, "none", "defer"],
  [{ ...OUTSIDE }, "none", "deny", "This call has no command."],
  [{ command: " ", ...OUTSIDE }, "none", "deny", "This call has no command."],
  [{ command: 'echo "$HIVE_TELEGRAM_TOKEN"', ...OUTSIDE }, "none", "deny", has("HIVE_TELEGRAM_TOKEN")],
  [{ command: "security find-generic-password -s hive-telegram -w", ...OUTSIDE }, "none", "deny", has("hive-telegram")],
  [{ command: "cat ~/.hive/notifier/chat", ...OUTSIDE }, "none", "deny", has(".hive/notifier")],
  [{ command: 'hive run "Say where hive-telegram is saved"', ...OUTSIDE }, "none", "deny", has("hive-telegram")],
  [{ command: "cat ~/.hive/notifier/chat", ...OUTSIDE }, "approved", "deny", has(".hive/notifier")],
  [{ command: "hive notifier pair", ...OUTSIDE }, "none", "deny", RUNS_NOTIFIER],
  [{ command: "hive notifier pair", ...OUTSIDE }, "approved", "deny", RUNS_NOTIFIER],
  [{ command: "ls && ~/projects/hive/bin/hive notifier", ...OUTSIDE }, "none", "deny", RUNS_NOTIFIER],
  [{ command: "nice hive notifier", ...OUTSIDE }, "none", "deny", RUNS_NOTIFIER],
  [{ command: "sh -c 'hive notifier unpair'", ...OUTSIDE }, "none", "deny", RUNS_NOTIFIER],
  [{ command: "X=notifier; hive $X", ...OUTSIDE }, "none", "deny", RUNS_NOTIFIER],
];

test("the hook of a chat has each command outside the sandbox wait for a tap, but for those on the bot's token and its pairing, which it refuses", async (t) => {
  for (const tap of Object.keys(TAPS) as (keyof typeof TAPS)[]) {
    const [entry, ...others] = await hooksWith(t, TAPS[tap]);
    assert.deepEqual([others, entry!.matcher, entry!.hooks.length, entry!.hooks[0]!.type, entry!.hooks[0]!.onFailure], [[], "Bash|Monitor", 1, "command", "block"]);
    for (const [input, , decides, why] of CALLS.filter(([, one]) => one === tap)) {
      const what = `${JSON.stringify(input)}, with the tap ${tap}`;
      const { status, stdout, stderr } = spawnSync("sh", ["-c", entry!.hooks[0]!.command], { encoding: "utf8", input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: input, tool_use_id: CALL }) });
      assert.deepEqual([status, stderr], [0, ""], what);
      if (decides === null) assert.equal(stdout, "", what);
      else assert.deepEqual(JSON.parse(stdout), { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: decides, ...(why !== undefined && { permissionDecisionReason: why }) } }, what);
    }
  }
});

/** The commands that only look at cards and pull requests, and so need no tap on their own or in a repo's main folder. */
const LOOKS = [
  "hive log",
  "hive log --repo api",
  "hive log --repo 'my api'",
  "hive watching",
  "hive factories",
  "hive factories --json",
  "git fetch origin",
  "gh pr view",
  "gh pr view 12 --comments",
  "gh pr view '#12'",
  "gh pr view card/x --json state --jq '.state'",
  "gh pr checks",
  "gh pr checks card/x",
  "gh pr checks 12 --required",
];

/** Those that need none in the worktree of a card, after its `hive log`. */
const LOOKS_AT_CARD = [
  "gh pr view",
  "gh pr view 12",
  "gh pr view card/x",
  "gh pr view --comments",
  "gh pr view --json createdAt,state,mergeable,mergeStateStatus,reviewDecision",
  "gh pr checks",
  "gh pr checks 12",
  "gh pr checks card/x --json name,state",
  "git branch --show-current",
  "git rev-parse --path-format=absolute --git-path hive-run.json",
  "git rev-parse --path-format=absolute --git-path hive-pull.json",
  "git rev-parse --path-format=absolute --git-common-dir",
];

/** Commands that ask, though each is much like one of those above. */
const ASKS = [
  "gh pr merge 1",
  "gh pr merge",
  "hive show",
  "gh run view 1",
  "hive log web",
  "hive log --repo",
  "hive log --repo ''",
  "hive log --repo --json",
  "hive log --repo api web",
  "hive log --repo $X",
  "hive factories --json x",
  "hive 'log'",
  "/tmp/hive log",
  "hive log && ls",
  "hive log && hive watching",
  "hive log &&",
  "hive log | cat",
  "hive log; ls",
  "hive log &",
  "hive log\nls",
  "hive log # and more",
  "(hive log)",
  "hive log > /dev/null",
  "hive log > out.txt",
  "hive log 2> /dev/null",
  "hive log < /dev/null",
  "HOME=/tmp hive log",
  "GIT_DIR=/tmp git fetch origin",
  "git fetch",
  "git fetch other",
  "git fetch --upload-pack=x origin",
  "git fetch origin --upload-pack=x",
  "git -C /tmp fetch origin",
  "git branch --show-current",
  "git rev-parse --path-format=absolute --git-common-dir",
  "gh pr view --web",
  "gh pr view -w",
  "gh pr view 1 2",
  "gh pr view $X",
  "gh pr view $(id)",
  "gh pr view `id`",
  'gh pr view "$(id)"',
  "gh pr view 1*",
  "gh pr view\u0000",
  "gh pr view https://github.com/other/repo/pull/1",
  "gh pr view other:branch",
  "gh pr view 1 --repo other/repo",
  "gh pr view 1 -R other/repo",
  "gh pr checks --web",
  "gh 'pr' view",
  // gh's jq gives the environment, which can have a key in it.
  "gh pr view --json number --jq env",
  "gh pr view 1 --json number --jq '.number, $ENV.GH_TOKEN'",
  "gh pr checks --json name -q '\"\\(env)\"'",
  "gh pr checks --json=name --jq=env",
];

/** Runs git in `folder`, for a repo that a test has made. */
const gitIn = (folder: string, ...args: string[]) => execFileSync("git", args, { cwd: folder, stdio: "pipe" });

/** A command, the folder that the shell is in, or null when the hook isn't told, and what the hook decides. */
type Row = [command: string, cwd: string | null, decides: "allow" | "defer"];

/** The rows of which the hook of a chat in the folder `space`, whose repos have their main folders in `repos`, decides something else, each with what it decides. `env` is added to the hook's environment. */
async function wrongAmong(t: TestContext, rows: Row[], space: string, repos: string[], env: NodeJS.ProcessEnv = {}): Promise<string> {
  const [entry] = await hooksWith(t, undefined, space, repos);
  const wrong: string[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: 2 * availableParallelism() }, async () => {
      while (next < rows.length) {
        const [command, cwd, decides] = rows[next++]!;
        const child = spawn("sh", ["-c", entry!.hooks[0]!.command], { stdio: ["pipe", "pipe", "inherit"], env: { ...process.env, ...env } });
        child.stdin.end(JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command, ...OUTSIDE }, tool_use_id: CALL, ...(cwd !== null && { cwd }) }));
        const said = await textOf(child.stdout);
        const decided = said === "" ? "nothing" : (JSON.parse(said) as { hookSpecificOutput: { permissionDecision: string } }).hookSpecificOutput.permissionDecision;
        if (decided !== decides) wrong.push(`${JSON.stringify(command)} in ${cwd} is ${decided}, not ${decides}`);
      }
    }),
  );
  return wrong.join("\n");
}

/** A command in the worktree `folder` of a card, as the chat's prompt has it. */
const at = (folder: string, command: string) => `cd "${folder}" && hive log > /dev/null && ${command}`;

test("git and gh ask in a chat where they would go by a repo that isn't of the space, and hive doesn't", async (t) => {
  const { checkout: around } = clonedRepo(t);
  const [space, gone, headless, empty] = ["space", "gone", "headless", "empty"].map((name) => path.join(around, name)) as [string, string, string, string];
  for (const folder of [space, gone, headless, path.join(empty, ".git")]) mkdirSync(folder, { recursive: true });
  for (const folder of [gone, headless]) gitIn(folder, "init", "--quiet");
  rmSync(path.join(gone, ".git"), { recursive: true });
  rmSync(path.join(headless, ".git/HEAD"));
  const looks = ["git fetch origin", "gh pr view", "gh pr checks 12"];
  const rows: Row[] = [
    ["hive log", space, "allow"],
    ["hive factories", space, "allow"],
    ...looks.map((command): Row => [command, space, "defer"]),
    ...[gone, headless, empty].flatMap((main) => looks.flatMap((command): Row[] => [[command, main, "defer"], [`cd "${main}" && ${command}`, space, "defer"]])),
    ...looks.map((command): Row => [`cd "${around}" && ${command}`, space, "allow"]),
  ];
  assert.equal(await wrongAmong(t, rows, space, [around, gone, headless, empty]), "");

  const apart = ownSpaceFolder(around); // No repo is around this one.
  const worktree = makeWorktree(around, "A card").folder;
  for (const name of ["GH_REPO", "GIT_DIR", "GIT_COMMON_DIR"]) {
    const steered: Row[] = [
      ...[around, apart].flatMap((cwd): Row[] => [["hive log", cwd, "allow"], ...looks.map((command): Row => [command, cwd, "defer"])]),
      ...["gh pr view", "gh pr checks 12", "git branch --show-current"].map((command): Row => [at(worktree, command), apart, "defer"]),
    ];
    assert.equal(await wrongAmong(t, steered, apart, [around], { [name]: "github.com/other/repo" }), "", `with ${name} set`);
  }
});

test("a chat's git fetch asks where git would take its hooks from a place that a card's agent can write, and nothing else does", async (t) => {
  const { checkout: main } = clonedRepo(t);
  const space = ownSpaceFolder(main);
  const worktree = makeWorktree(main, "A card").folder;
  const above = path.dirname(main);
  const [inWorktree, outside, unlisted] = [path.join(worktree, ".husky"), path.join(above, "hooks of the user"), path.join(above, "hooks unlisted")];
  for (const folder of [inWorktree, outside, unlisted]) mkdirSync(folder);
  gitIn(main, "config", "core.hooksPath", inWorktree);
  /** Another repo of the space, with core.hooksPath set to `hooksPath`, if that isn't null, once `put` has made what it needs there. */
  const repo = (name: string, hooksPath: string | null, put: (folder: string) => void = () => {}) => {
    const folder = path.join(above, name);
    mkdirSync(folder);
    gitIn(folder, "init", "--quiet");
    mkdirSync(path.join(folder, ".git/hooks"), { recursive: true }); // git makes none from an empty template.
    if (hooksPath !== null) gitIn(folder, "config", "core.hooksPath", hooksPath);
    put(folder);
    return folder;
  };
  const link = (to: string, from: string) => (folder: string) => {
    rmSync(path.join(folder, from), { recursive: true, force: true });
    mkdirSync(path.dirname(path.join(folder, from)), { recursive: true });
    symlinkSync(to, path.join(folder, from));
  };
  const open = [
    main,
    repo("in the git folder", ".git/husky"),
    repo("optional in the git folder", ":(optional).git/husky"),
    repo("in the worktree of another repo", inWorktree),
    repo("the git folder of another repo", path.join(main, ".git/husky")),
    repo("a link to the git folder", ".husky", link("../a link to the git folder/.git/husky", ".husky")),
    repo("hooks a link", null, link("husky", ".git/hooks")),
    repo("a hook a link", null, link(path.join(inWorktree, "reference-transaction"), ".git/hooks/reference-transaction")),
    repo("a hook of husky's a link", ".husky", link("../.git/husky/reference-transaction", ".husky/reference-transaction")),
    repo("links in a circle", "round", link("round", "round")),
    ...(process.getuid?.() === 0 ? [] : [repo("a folder that hive can't list", unlisted)]), // git still finds each hook in it by its name. Root can list every folder.
    repo("settings that git can't read", null, (folder) => writeFileSync(path.join(folder, ".git/config"), "[core\n")),
  ];
  const closed = [
    repo("no setting", null),
    repo("no folder", ""),
    repo("husky", ".husky", (folder) => mkdirSync(path.join(folder, ".husky"))),
    repo("husky not there yet", ".husky/_"),
    repo("husky in full", path.join(above, "husky in full/.husky")),
    repo("the hooks of the git folder", ".git/hooks"),
    repo("outside", outside),
    repo("hooks a link outside", null, link(outside, ".git/hooks")),
    repo("no folder but dev null", "/dev/null"),
    repo("hooks a link to dev null", null, link("/dev/null", ".git/hooks")),
    repo("a file in place of the folder", ".husky", (folder) => writeFileSync(path.join(folder, ".husky"), "")),
  ];
  const rows = (folders: string[], decides: Row[2]) => folders.flatMap((folder): Row[] => [["git fetch origin", folder, decides], [`cd "${folder}" && git fetch origin`, space, decides]]);
  const others = ["hive log", "gh pr view"].map((command): Row => [command, main, "allow"]);
  chmodSync(unlisted, 0o300);
  try {
    assert.equal(await wrongAmong(t, [...rows(open, "defer"), ...rows(closed, "allow"), ...others], space, [...open, ...closed]), "");
  } finally {
    chmodSync(unlisted, 0o700); // So that the test's folder can be removed.
  }
});

test("a command that only looks at cards and pull requests needs no tap, on its own, in a repo of the space or in the worktree of a card, and any other form of it does", async (t) => {
  const { checkout: main } = clonedRepo(t);
  const { checkout: broken } = clonedRepo(t);
  const { checkout: elsewhere } = clonedRepo(t);
  const space = ownSpaceFolder(main);
  const worktree = makeWorktree(main, "A card").folder;
  const others = makeWorktree(elsewhere, "Another card").folder;
  const replaced = makeWorktree(main, "A replaced card").folder;
  const [byHand, replacedByHand] = ["by-hand", "replaced by hand"].map((name) => path.join(path.dirname(main), name)) as [string, string];
  for (const folder of [byHand, replacedByHand]) gitIn(main, "worktree", "add", "--quiet", "--detach", folder); // hive has no note of these.
  for (const folder of [replaced, replacedByHand]) writeFileSync(path.join(folder, ".git"), `gitdir: ${path.join(elsewhere, ".git")}\n`);
  writeFileSync(path.join(broken, ".git/commondir"), `${path.join(elsewhere, ".git")}\n`);
  const [below, link] = [path.join(main, "below"), path.join(path.dirname(main), "link")];
  mkdirSync(below);
  symlinkSync(main, link);
  const rows: Row[] = [
    ...[space, main].flatMap((cwd) => LOOKS.map((command): [string, string, "allow"] => [command, cwd, "allow"])),
    ...LOOKS.map((command): [string, string, "allow"] => [`cd "${main}" && ${command}`, space, "allow"]),
    [`cd ${main} && hive log`, space, "allow"],
    [`cd '${main}' && hive log`, elsewhere, "allow"],
    ...LOOKS_AT_CARD.map((command): [string, string, "allow"] => [at(worktree, command), space, "allow"]),
    [at(byHand, "gh pr view"), space, "allow"],

    ...ASKS.map((command): [string, string, "defer"] => [command, main, "defer"]),
    ...ASKS.map((command): [string, string, "defer"] => [`cd "${main}" && ${command}`, space, "defer"]),
    ...ASKS.filter((command) => !LOOKS_AT_CARD.includes(command)).map((command): [string, string, "defer"] => [at(worktree, command), space, "defer"]),
    ...[elsewhere, below, worktree, path.dirname(main), null].map((cwd): [string, string | null, "defer"] => ["git fetch origin", cwd, "defer"]),
    ...["~", "repos/repo", ".", "-", "$HOME", elsewhere, below, link, `${main}/`, `${main}/../repo`, worktree, space, broken].map((folder): [string, string, "defer"] => [`cd ${folder} && git fetch origin`, space, "defer"]),
    ...["git fetch origin", "hive log"].map((command): Row => [command, broken, "defer"]),
    [`cd "${main}"`, space, "defer"],
    [`cd "${main}"; hive log`, space, "defer"],
    [`cd "${main}" > /dev/null && hive log`, space, "defer"],
    [`cd -P "${main}" && hive log`, space, "defer"],
    [`"cd" "${main}" && hive log`, space, "defer"],
    [`hive log && cd "${main}"`, space, "defer"],
    [`cd "${main}" && hive log && gh pr view`, space, "defer"],
    [at(main, "gh pr view"), space, "defer"],
    [at(main, "git branch --show-current"), space, "defer"],
    ...[others, replaced, replacedByHand, elsewhere, path.join(worktree, ".."), `${worktree}/`, "$X"].map((folder): [string, string, "defer"] => [at(folder, "gh pr view"), space, "defer"]),
    [at(worktree, "git fetch origin"), space, "defer"],
    [at(worktree, "hive watching"), space, "defer"],
    [at(worktree, "git rev-parse --path-format=absolute --git-path config"), space, "defer"],
    [at(worktree, "git rev-parse --git-path hive-run.json"), space, "defer"],
    [at(worktree, "git branch --show-current x"), space, "defer"],
    [at(worktree, "gh pr view > /dev/null"), space, "defer"],
    [at(worktree, "gh pr view && gh pr checks"), space, "defer"],
    [`cd "${worktree}" && gh pr view`, space, "defer"],
    [`cd "${worktree}" && hive log`, space, "defer"],
    [`cd "${worktree}" && hive log && gh pr view`, space, "defer"],
    [`cd "${worktree}" && hive log 2> /dev/null && gh pr view`, space, "defer"],
    [`cd "${worktree}" && hive log > out.txt && gh pr view`, space, "defer"],
    [`cd "${worktree}" && hive log >> /dev/null && gh pr view`, space, "defer"],
    [`cd "${worktree}" && hive log > /dev/null 2>&1 && gh pr view`, space, "defer"],
    [`cd "${worktree}" && hive log > /dev/null; gh pr view`, space, "defer"],
    [`cd "${worktree}" && hive log > /dev/null || gh pr view`, space, "defer"],
    [`cd "${worktree}" && hive watching > /dev/null && gh pr view`, space, "defer"],
  ];
  assert.equal(await wrongAmong(t, rows, space, [main, broken]), "");

  const linked = path.join(path.dirname(main), "a link to the space");
  symlinkSync(space, linked);
  const inLinked = [space, linked].flatMap((cwd) => ["hive log", "git fetch origin", "gh pr view"].map((command): Row => [command, cwd, "allow"]));
  assert.equal(await wrongAmong(t, inLinked, linked, [main]), "", "in a space whose folder is a link"); // The hook is told the real folder.
});

/** Each row is what is wrong with the result of a claude that stopped for a command. */
const ODD: [what: string, call: unknown][] = [
  ["no call", undefined],
  ["no id", { name: "Bash", input: { command: "ls" } }],
  ["no command", { id: CALL, name: "Bash", input: {} }],
];
for (const [what, call] of ODD) {
  test(`a claude that stops for a command with ${what} in its result gives no reply`, async (t) => {
    const { folder } = fakeClaude(t, [JSON.stringify({ type: "result", session_id: "s1", result: "", stop_reason: "tool_deferred", deferred_tool_use: call })]);
    await assert.rejects(runChat({ folder, repos: [], prompt: "You are in a chat.", message: "What is it?", account: null, session: () => {} }), { message: "claude stopped to ask for a command, but didn't say which" });
  });
}
