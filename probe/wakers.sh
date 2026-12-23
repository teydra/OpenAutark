# THROWAWAY: who wakes the threads of one process, as root: wakers.sh <pid> <seconds>. Its own trace instance, taken away afterwards.
T=/sys/kernel/tracing; [ -d $T/instances ] || T=/sys/kernel/debug/tracing
I=$T/instances/rig; mkdir $I || exit 1
echo 16384 > $I/buffer_size_kb
F=''; for t in $(ls /proc/$1/task); do F="$F${F:+ || }pid==$t"; done
echo "$F" > $I/events/sched/sched_waking/filter || echo 'no filter'
echo 1 > $I/events/sched/sched_waking/enable; echo 1 > $I/tracing_on
sleep $2
echo 0 > $I/tracing_on; echo 0 > $I/events/sched/sched_waking/enable
grep sched_waking $I/trace | sed -E 's/^ *//; s/-[0-9]+ .*sched_waking: comm=/ => /; s/ pid=([0-9]+) .*/ \1/' | sort | uniq -c | sort -rn | head -80
rmdir $I
