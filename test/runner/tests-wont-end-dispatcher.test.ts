// Starts hive: test, dispatcher
import { DISPATCHED, overdue, overdueLoad, overdueWithoutPs } from "../fake-machines.ts";
import "../leftovers.ts";

overdue(DISPATCHED);
overdueWithoutPs(DISPATCHED);
overdueLoad(DISPATCHED);
