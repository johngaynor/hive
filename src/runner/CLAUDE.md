# Working on the tests' runs

## The tests' sandbox on a Mac

The Mac `SANDBOXED` rows of `test/runner/worker-sandbox.test.ts` are skipped in the agents' runs (`isSealed()`) and on CI's Linux, so no step sees them fail or pass, or sees `sandbox.sb` compile. A change to `src/runner/sandbox.sb`, to `src/runner/sandbox.sh` or to how `src/runner/worker.sh` sandboxes a run asks the human at the build step, and is planned as `Shown by: nobody`, naming `just test runner/worker-sandbox` for the human to run on a Mac outside hive's sandbox.
