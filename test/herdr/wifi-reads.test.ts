import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeHerdr, newWorld } from "../fake-herdr.ts";

newWorld();
fakeHerdr();
const { latencyText }: any = await import("../../herdr/mods/hive/wifi-reads.js");

/** Each row is the latency read now, the answered latencies kept, the latest among them, and what the figure says, at which level. */
const LEVELS: [what: string, latency: object | null, history: number[], text: string, level: string][] = [
  ["before the first read ends", null, [], "–", "normal"],
  ["usual", { ms: 18.4, lost: 0 }, [17, 19, 18.4], "18 ms", "normal"],
  ["10× the usual, with fewer than 3 reads in", { ms: 180, lost: 0 }, [18, 180], "180 ms", "normal"],
  ["2× the median, but under 20 ms above it", { ms: 30, lost: 0 }, [15, 15, 15, 30], "30 ms", "normal"],
  ["2× the median and over 20 ms above it", { ms: 40, lost: 0 }, [18, 19, 20, 40], "40 ms", "warning"],
  ["just 2× the median and 20 ms above it", { ms: 40, lost: 0 }, [20, 20, 40], "40 ms", "warning"],
  ["over 20 ms above the median, but under 2×", { ms: 70, lost: 0 }, [40, 40, 40, 70], "70 ms", "normal"],
  ["2× the median of an even count, the mean of its middle two", { ms: 50, lost: 0 }, [10, 20, 30, 50], "50 ms", "warning"],
  ["under 2× the median of an even count, which isn't its lower middle", { ms: 39, lost: 0 }, [10, 20, 30, 39], "39 ms", "normal"],
  ["with loss, which is critical though the figure is usual", { ms: 18.2, lost: 33.3 }, [18, 18, 18.2], "18 ms · 33% lost", "critical"],
  ["with loss and high", { ms: 90, lost: 66.7 }, [18, 18, 90], "90 ms · 67% lost", "critical"],
  ["with no answer", { ms: null, lost: 100 }, [18, 18, 18], "no answer", "critical"],
  ["when the read failed", { problem: "node ended with 3" }, [18, 18, 18], "node ended with 3", "critical"],
];
for (const [what, latency, history, text, level] of LEVELS) {
  test(`the latency's figure ${what} says "${text}", at ${level}`, () => {
    assert.deepEqual(latencyText(latency, history), { text, level });
  });
}
