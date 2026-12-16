# Prints what a machine's system says of how busy its processors and memory are,
# for reading.ts to read. hive gives ssh the whole of this script as its command, so
# nothing of hive has to be there. It needs a Mac or a machine with /proc, and
# prints nothing on another.
#
# It prints parts that each start with a line `@@ name`, which takes a second. A
# tool that fails leaves its part out.

exec < /dev/null 2> /dev/null
export LC_ALL=C
PATH=$PATH:/usr/bin:/bin:/usr/sbin:/sbin # sysctl and iostat are in one that not every shell has.

case "$(uname -s)" in
  Darwin)
    echo "@@ darwin"
    echo "@@ iostat"; iostat -w 1 -c 2 # Its first row is since the machine started, so it prints a second.
    echo "@@ vm_stat"; vm_stat
    echo "@@ sysctl"; sysctl hw.memsize kern.memorystatus_vm_pressure_level vm.swapusage # load.ts reads the swap too
    ;;
  Linux)
    echo "@@ linux"
    echo "@@ stat"; head -n 1 /proc/stat; sleep 1
    echo "@@ stat"; head -n 1 /proc/stat
    echo "@@ meminfo"; cat /proc/meminfo
    ;;
esac
exit 0
