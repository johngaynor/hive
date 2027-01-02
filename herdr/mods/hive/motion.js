// Whether macOS has Reduce motion on, for the comb of the tile Needs you, which then stands
// still. Herdr doesn't say so itself, so this asks macOS for the setting.
import { exec, window } from "herdr";
import { Reads } from "./reads.js";

export class MotionReads extends Reads {
  /** Whether Reduce motion is on, as far as is known: false before the first read, and when it can't be read, as where it was never set. */
  still = false;

  /** Reads it, on a Mac alone. */
  read(cx) {
    if (window()?.platform === "macos") super.read(cx);
  }

  async take() {
    let still = false;
    try {
      const { code, stdout } = await exec("defaults", ["read", "com.apple.universalaccess", "reduceMotion"]);
      still = code === 0 && stdout.trim() === "1";
    } catch {
      // It couldn't be run.
    }
    this.still = still;
  }
}
