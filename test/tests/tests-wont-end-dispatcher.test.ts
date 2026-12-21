// Starts hive: test, dispatcher
import { DISPATCHED, overdue, overdueLoad } from "../fake-machines.ts";
import "../leftovers.ts";

overdue(DISPATCHED);
overdueLoad(DISPATCHED);
