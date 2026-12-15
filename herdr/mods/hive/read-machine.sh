# Prints what a machine is and how it stands, for machine.ts to read. hive gives
# ssh the whole of this script as its command, so nothing of hive is installed
# there, and one connection takes all the readings. It writes no file, and needs
# only bash and what macOS ships.
#
# Each tool's output comes after a line with its name, and before one with how
# it ended, both of which start with the character 1e. What the tool says on
# stderr comes there after its name too. So one that fails leaves the others.

exec < /dev/null
export LC_ALL=C
PATH=$PATH:/usr/bin:/bin:/usr/sbin:/sbin # sysctl is in one that not every shell has.

said=
tool() {
  local name=$1 code
  shift
  printf '\036%s\n' "$name" >&2
  said=$("$@")
  code=$?
  printf '\036%s\n%s\n\036%s\n' "$name" "$said" "$code"
}

tool facts sysctl machdep.cpu.brand_string hw.ncpu hw.memsize kern.boottime
tool now date +%s
tool swVers sw_vers -productVersion
tool vmStat vm_stat
tool swap sysctl vm.swapusage
tool df df -k /System/Volumes/Data
tool diskutil diskutil info disk0
tool defaults defaults read /Library/Preferences/com.apple.SoftwareUpdate RecommendedUpdates
tool ioreg ioreg -r -d 1 -w 0 -c IOAccelerator
case $said in
  *'"gpu-core-count"'*) ;;
  *) tool profiler system_profiler SPDisplaysDataType ;; # It is slow.
esac
# Last, so that it has none of what the others take. The first of its two samples is since the Mac started.
tool top top -l 2 -n 0 -s 1
exit 0
