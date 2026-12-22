// Starts hive: none
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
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

for (const stop of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  test(`a hive that hears ${stop} itself is ended by one that comes just before the new code takes its place`, () => {
    const code = pathToFileURL(path.join(import.meta.dirname, "../../src/git/code.ts")).href;
    const script = `
      import { startAgain } from ${JSON.stringify(code)};
      process.on("${stop}", () => {});
      const { execve } = process;
      process.execve = (file, args, env) => {
        process.kill(process.pid, "${stop}");
        execve.call(process, file, [file, "--eval", "console.log('the new code runs')"], env);
      };
      startAgain();`;
    const { signal, stdout } = spawnSync(process.execPath, ["--input-type=module", "--eval", script], { encoding: "utf8", timeout: 30_000, killSignal: "SIGKILL" });
    assert.deepEqual([signal, stdout], [stop, ""]);
  });
}
