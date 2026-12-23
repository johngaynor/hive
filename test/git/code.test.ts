// Starts hive: none
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { startAgain } from "../../src/git/code.ts";

type Execve = Required<NodeJS.Process>["execve"];

test("a hive that starts again gives the new code the same file, arguments and environment", async (t) => {
  const calls: { file: string; args?: readonly string[]; env?: NodeJS.ProcessEnv }[] = [];
  const fake = (file: string, args?: readonly string[], env?: NodeJS.ProcessEnv) => void calls.push({ file, args, env });
  t.mock.method(process as Required<NodeJS.Process>, "execve", fake as unknown as Execve);
  await startAgain(new AbortController().signal);
  assert.equal(calls.length, 1);
  const { file, args, env } = calls[0]!;
  assert.equal(file, process.execPath);
  assert.deepEqual(args, [process.execPath, ...process.execArgv, ...process.argv.slice(1)]);
  assert.notEqual(env, undefined, "the new code gets no environment");
  assert.equal(env?.HOME, process.env.HOME);
  assert.deepEqual({ ...env }, { ...process.env });
});

/** Each row is when a stop comes, the method of process that hive calls right after it, and whether hive itself ends then, with its own code, or the signal ends it. */
const COMES: [when: string, method: string, byItself: boolean][] = [
  ["just before hive gives up its listeners", "removeAllListeners", true],
  ["just before the new code takes its place", "execve", false],
];

for (const stop of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  for (const [when, method, byItself] of COMES) {
    test(`a hive that hears ${stop} itself is ended by one that comes ${when}`, async (t) => {
      const code = pathToFileURL(path.join(import.meta.dirname, "../../src/git/code.ts")).href;
      const script = `
        import { startAgain } from ${JSON.stringify(code)};
        const stop = new AbortController();
        process.on("${stop}", () => stop.abort());
        const { execve } = process;
        process.execve = (file, args, env) => execve.call(process, file, [file, "--eval", "console.log('the new code runs')"], env);
        const { ${method}: does } = process;
        process.${method} = (...args) => {
          process.${method} = does;
          process.kill(-process.pid, "${stop}"); // To its whole process group, as Ctrl-C and the panel's Stop do.
          return does.apply(process, args);
        };
        await startAgain(stop.signal);
        process.exit(130);`;
      const hive = spawn(process.execPath, ["--input-type=module", "--eval", script], { stdio: ["ignore", "pipe", "inherit"], detached: true, timeout: 30_000, killSignal: "SIGKILL" });
      t.after(() => hive.kill("SIGKILL"));
      let said = "";
      hive.stdout.on("data", (chunk: Buffer) => (said += chunk));
      const [exit, signal] = await once(hive, "close");
      assert.deepEqual([said, exit, signal], ["", ...(byItself ? [130, null] : [null, stop])]);
    });
  }
}
