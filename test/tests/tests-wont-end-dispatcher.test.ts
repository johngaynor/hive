// Starts hive: test, dispatcher
import { DISPATCHED, overdue } from "../fake-machines.ts";
import "../leftovers.ts";

overdue(DISPATCHED);
