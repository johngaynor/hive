// Whether this process was started with a variable that has git or gh go by
// another repo than that of the folder, whatever the command is. It is read as
// this file loads, since src/git/git.ts takes git's out of the environment as it
// loads itself. So the file that asks imports this one before any that leads there.
// The hive that starts a chat has taken git's out in that way too, so of these the
// chat gets only GH_REPO from it. The others are for a hook that has them all the same.

const STEERS = ["GH_REPO", "GIT_DIR", "GIT_COMMON_DIR"];

/** Whether one of them was set, and not to nothing. */
export const IS_STEERED = STEERS.some((name) => (process.env[name] ?? "") !== "");
