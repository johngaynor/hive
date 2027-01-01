// How Start on a routine runs hive do, and what tells its presses apart. It
// imports nothing of Herdr's, so that the tests can run it.

/** The key of a press of Start, which is of the routine whose row has this `id`, as startRows in routines.js gives it, from one `folder`, as startsIn gives it, or the row's own with ALL chosen in the space selector, since you can go to another space meanwhile. */
export function pressKey(folder, id) {
  return `${folder} ${id}`;
}

/** The folder that hive do starts a routine from: the main folder of the repo that was read as `at`, or that of the space when it has several repos, where hive goes by `--repo`. With ALL chosen, each routine has its own, as routinesSeen in all-spaces.js gives it. */
export function startsIn(at) {
  return at.repo ?? at.across?.folder;
}

/** The text as one word of an sh command. */
export const quoted = (text) => `'${text.replaceAll("'", "'\\''")}'`;

/**
 * The program and its arguments that run `command`, a hive do, in `folder`.
 * It exits as hive does, and prints on stderr only what hive does.
 *
 * By way of your shell, since an app opened from the Dock has none of what the
 * shell's own files set. What hive is to run gets past that shell in the
 * environment, and an sh reads it there, as your shell may be one with another
 * syntax, such as fish. Those files may go to another folder, so the sh goes
 * back to this one.
 *
 * HIVE_CHAT has hive end once the routine is under way, which then runs on by
 * itself, also when Herdr is closed.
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
