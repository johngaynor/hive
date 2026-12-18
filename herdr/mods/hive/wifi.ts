// How this Mac's Wi-Fi link stands, for the Wi-Fi cell of the Work sidebar: the
// rate of its link with the router, in Mbps, and the signal, in dBm. It reads
// only what system_profiler says of the interface, which sends nothing over the
// network, so a read costs no data, also on a tethered connection. Run as a
// script, it prints that as JSON. An error ends it with one line that says why.

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/** The link and signal, or Wi-Fi that is off, or no Wi-Fi interface, or why it can't be read. */
export type Wifi = { rate: number; signal: number } | { off: true } | { none: true } | { problem: string };

/** The one command that the read runs. */
export const COMMAND: [file: string, args: string[]] = ["/usr/sbin/system_profiler", ["SPAirPortDataType", "-json"]];

interface Interface {
  spairport_status_information?: string;
  spairport_current_network_information?: { spairport_network_rate?: unknown; spairport_signal_noise?: unknown };
}

/** Reads what `system_profiler SPAirPortDataType -json` prints. It throws when that can't be read. */
export function wifiOf(json: string): Wifi {
  let said: { SPAirPortDataType?: { spairport_airport_interfaces?: Interface[] }[] };
  try {
    said = JSON.parse(json);
  } catch {
    throw new Error("macOS didn't say how its Wi-Fi stands");
  }
  // Other interfaces, such as awdl0, are listed too, with no status.
  const wifi = (said?.SPAirPortDataType?.[0]?.spairport_airport_interfaces ?? []).find((each) => typeof each?.spairport_status_information === "string");
  if (wifi === undefined) return { none: true };
  const status = wifi.spairport_status_information!;
  if (status === "spairport_status_off") return { off: true };
  if (status === "spairport_status_disconnected") return { problem: "Wi-Fi is on, but joined to no network" };
  if (status !== "spairport_status_connected") return { problem: `macOS said that Wi-Fi is ${status.replace(/^spairport_status_/, "").replaceAll("_", " ")}` };
  const network = wifi.spairport_current_network_information ?? {};
  const rate = Number(network.spairport_network_rate);
  if (network.spairport_network_rate === undefined || !Number.isFinite(rate)) throw new Error("macOS didn't say the Wi-Fi link's rate");
  const signal = /(-?\d+)\s*dBm/.exec(String(network.spairport_signal_noise ?? ""))?.[1];
  if (signal === undefined) throw new Error("macOS didn't say the Wi-Fi signal");
  return { rate, signal: Number(signal) };
}

/** Reads this Mac's Wi-Fi. */
export async function readWifi(): Promise<Wifi> {
  const [file, args] = COMMAND;
  return wifiOf((await run(file, args)).stdout);
}

if (import.meta.main) {
  try {
    console.log(JSON.stringify(await readWifi()));
  } catch (error) {
    // One line, which work.js shows as why.
    console.error(`Error: ${(error instanceof Error ? error.message : String(error)).split("\n")[0]}`);
    process.exitCode = 1;
  }
}
