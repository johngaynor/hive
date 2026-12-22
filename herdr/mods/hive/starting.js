// How Start on an issue runs hive run, and what a press of it means for the
// issue's row, and how Start on a routine runs hive do. It imports nothing of
// Herdr's, so that the tests can run it.

/** How long a row still says that it is starting once hive run has ended well, in ms. The panel sees the card within about five seconds. */
export const SHOWS_MS = 20_000;

/** The key of a press of Start, which is of one issue, or one routine's row, from one `folder`, a repo's or that of a space with several, since you can go to another space meanwhile. */
export function pressKey(folder, identifier) {
  return `${folder} ${identifier}`;
}

/** The folder that hive run starts an issue from, and hive do a routine: the main folder of the repo that was read as `at`, or that of the space when it has several repos. There, hive run goes by the issue's `Repo/` label, and hive do by `--repo`. */
export function startsIn(at) {
  return at.repo ?? at.across?.folder;
}

/**
 * Whether the issue can be started, whether it is starting, and why its last
 * start failed, or null. `press` is the last press of its Start, if there was
 * one: once hive run has ended, it has when that `ended`, and `why` if it
 * failed. The row goes by itself once the issue has a card.
 */
export function startOf(press, now) {
  if (press === undefined) return { can: true, starting: false, why: null };
  const why = press.why ?? null;
  const starting = press.ended === undefined || (why === null && now - press.ended < SHOWS_MS);
  return { can: !starting, starting, why };
}

/** The text as one word of an sh command. */
const quoted = (text) => `'${text.replaceAll("'", "'\\''")}'`;

/**
 * The program and its arguments that run `command`, a hive run or a hive do, in `folder`.
 * It exits as hive does, and prints on stderr only what hive does.
 *
 * By way of your shell, since an app opened from the Dock has none of what the
 * shell's own files set. What hive is to run gets past that shell in the
 * environment, and an sh reads it there, as your shell may be one with another
 * syntax, such as fish. Those files may go to another folder, so the sh goes
 * back to this one.
 *
 * HIVE_CHAT has hive end once the card or the routine is under way, which then
 * runs on by itself, also when Herdr is closed.
 *
 * What hive says goes through a file. What the shell's files print goes
 * nowhere, and a program that they leave running has no pipe to hold open,
 * which would keep this from ending.
 */
export function startWith(command, folder) {
  const start = `exec 2> "$HIVE_START_SAID"; unset HIVE_START HIVE_START_SAID; cd ${quoted(folder)} || exit; export HIVE_CHAT=1; exec ${command.map(quoted).join(" ")}`;
  return ["/bin/sh", ["-c", `said=$(mktemp) || exit
HIVE_START="$1" HIVE_START_SAID="$said" "\${SHELL:-/bin/zsh}" -lic "exec /bin/sh -c 'eval \\"\\$HIVE_START\\"'" < /dev/null > /dev/null 2>&1
code=$?
cat "$said" >&2
rm -f "$said"
exit $code`, "sh", start]];
}
