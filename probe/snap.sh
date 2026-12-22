# THROWAWAY: one reading of what runs, as root on the phone: snap.sh <the app's uid>. dark_report.py reads it.
# Few processes on purpose: a reading must not become a part of what it reads.
U=$1
echo '== uptime'; cat /proc/uptime
echo '== cpu'; grep -E '^(cpu|ctxt)' /proc/stat
echo '== suspend'; cat /sys/power/suspend_stats/success 2>/dev/null
echo '== ps'; ps -A -o PID,UID,PPID,NAME
echo '== stat'; grep -H '' /proc/[0-9]*/stat 2>/dev/null
echo '== threads'
for p in $(ps -A -o PID,UID,NAME | awk -v u="$U" '$2 == u || $3 ~ /audio|^system_server$|sandboxed_process/ { print $1 }'); do
  grep -H '' /proc/$p/task/*/stat /proc/$p/task/*/schedstat 2>/dev/null
  grep -HE 'ctxt_switches' /proc/$p/task/*/status 2>/dev/null
done
echo '== tcp'; cat /proc/net/tcp /proc/net/tcp6
echo '== end'; cat /proc/uptime
