// Starts hive: none
import assert from "node:assert/strict";
import { test } from "node:test";
import { startAgain } from "../../src/git/code.ts";

type Execve = Required<NodeJS.Process>["execve"];

test("a hive that starts again gives the new code the same file, arguments and environment", (t) => {
  const calls: { file: string; args?: readonly string[]; env?: NodeJS.ProcessEnv }[] = [];
  const fake = (file: string, args?: readonly string[], env?: NodeJS.ProcessEnv) => void calls.push({ file, args, env });
  t.mock.method(process as Required<NodeJS.Process>, "execve", fake as unknown as Execve);
  startAgain();
  assert.equal(calls.length, 1);
  const { file, args, env } = calls[0]!;
  assert.equal(file, process.execPath);
  assert.deepEqual(args, [process.execPath, ...process.execArgv, ...process.argv.slice(1)]);
  assert.notEqual(env, undefined, "the new code gets no environment");
  assert.equal(env?.HOME, process.env.HOME);
  assert.deepEqual({ ...env }, { ...process.env });
});
