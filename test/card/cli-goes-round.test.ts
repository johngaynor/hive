// Starts hive: run, resume, answer
import { answered } from "../fake-claude.ts";
import { picksUp } from "../fake-cli.ts";
import "../leftovers.ts";

picksUp(["it keeps going round", answered("main", { status: "done", handoff: "Built again.", next: "build" }), 0]);
