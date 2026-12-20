// The clock that a lease goes by, for the dispatcher that gives a run out and for
// the worker that has it.

/**
 * Calls `look` about every second, until the function it gives back is called.
 * When this process was stopped in between for a good part of `lease`, in
 * milliseconds, as when the computer slept, `look` is told so. Whoever was silent
 * meanwhile may only not have been heard, so that time isn't to count.
 */
export function everyTick(lease: number, look: (slept: boolean) => void): () => void {
  let last = Date.now();
  const timer = setInterval(() => {
    const now = Date.now();
    const slept = now - last > lease / 3;
    last = now;
    look(slept);
  }, Math.min(1000, lease / 10));
  return () => clearInterval(timer);
}
