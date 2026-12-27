#!/usr/bin/env bash
# Shapes one person's line, both ways: line.sh <person> <name>. The same command serves every product that is measured.
#   good       no limit
#   slow-1000  1 Mbit/s each way, 60 ms round trip, a queue of 200 ms (then packets are dropped, as in a home router)
#   slow-300   the same with 300 kbit/s
#   loss-5     5 % of the packets lost at random, 100 ms round trip, each way 50 ms ± 20
#   burst-10   10 % lost in bursts of 4 on average, the same delay
# With -start behind it (slow-1000-start) it is the same line; run.mjs then sets it before the two meet.
set -euo pipefail
person=$1 name=${2%-start}
shape() { # <device> <how to reach it …>
  local device=$1; shift
  sudo "$@" tc qdisc del dev "$device" root 2>/dev/null || true
  # A rate in netem keeps the packets in order: jitter without it would swap neighbours, which real lines hardly do.
  case $name in
    good) ;;
    slow-*)
      sudo "$@" tc qdisc add dev "$device" root handle 1: netem delay 30ms limit 10000
      sudo "$@" tc qdisc add dev "$device" parent 1:1 handle 2: tbf rate "${name#slow-}kbit" burst 3000 latency 200ms ;;
    loss-5) sudo "$@" tc qdisc add dev "$device" root netem delay 50ms 20ms loss random 5% rate 100mbit limit 10000 ;;
    burst-10) sudo "$@" tc qdisc add dev "$device" root netem delay 50ms 20ms loss gemodel 2.78% 25% 100% 0% rate 100mbit limit 10000 ;;
    *) echo "unknown line: $name" >&2; exit 2 ;;
  esac
}
shape "$person-out" ip netns exec "$person" # up
shape "$person-line" env # down
