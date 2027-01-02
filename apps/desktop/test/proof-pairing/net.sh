#!/usr/bin/env bash
# Owns: the two network namespaces the two app instances of the pairing proof run in (ppa, ppb): their link, the way
# out to the internet, the names that are blocked, and the checks that show what each side can reach.
# Never: touches the app. It changes the machine's network: only for a throwaway CI runner.
#
#   net.sh up                 two namespaces on one bridge, both with a way out
#   net.sh block NAME...      each NAME answers with loopback inside both namespaces (their own /etc/hosts)
#   net.sh refuse NAME...     the same for a side with a resolver of its own, which reads no /etc/hosts (an emulator's Android):
#                             on the way out of both, the question for the name and a TLS greeting with it are refused
#   net.sh refused            how many packets that stopped so far
#   net.sh apart | together   the two sides cannot / can reach each other directly (the internet stays)
#   net.sh check apart|together [NAME...]   shows that the blocked meeting server does not answer and the link is as said
#   net.sh exit               do both sides leave by one public address? (yes, no, not known)
#   net.sh passes             does one side reach the other by that address? (yes, no, not known)
#   net.sh down
set -euo pipefail

MEETING=telecoding-relay.onrender.com
BRIDGE=ppbr0
SUBNET=10.213.7
SIDES=(ppa ppb)

up() {
  sudo ip link add "$BRIDGE" type bridge
  sudo ip addr add "$SUBNET.1/24" dev "$BRIDGE"
  sudo ip link set "$BRIDGE" up
  sudo sysctl -qw net.ipv4.ip_forward=1
  sudo iptables -t nat -A POSTROUTING -s "$SUBNET.0/24" ! -o "$BRIDGE" -j MASQUERADE
  sudo iptables -I FORWARD -i "$BRIDGE" -j ACCEPT
  sudo iptables -I FORWARD -o "$BRIDGE" -j ACCEPT
  local n=2 ns
  for ns in "${SIDES[@]}"; do
    sudo ip netns add "$ns"
    sudo ip link add "v-$ns" type veth peer name eth0 netns "$ns"
    sudo ip link set "v-$ns" master "$BRIDGE"
    sudo ip link set "v-$ns" up
    sudo ip -n "$ns" addr add "$SUBNET.$n/24" dev eth0
    sudo ip -n "$ns" link set lo up
    sudo ip -n "$ns" link set eth0 up
    sudo ip -n "$ns" route add default via "$SUBNET.1"
    sudo mkdir -p "/etc/netns/$ns"
    # The runner's own resolver listens on the runner's loopback, which a namespace cannot reach.
    sudo cp /run/systemd/resolve/resolv.conf "/etc/netns/$ns/resolv.conf"
    sudo cp /etc/hosts "/etc/netns/$ns/hosts"
    n=$((n + 1))
  done
}

block() {
  local ns name
  for ns in "${SIDES[@]}"; do
    {
      cat /etc/hosts
      for name in "$@"; do printf '127.0.0.1 %s\n::1 %s\n' "$name" "$name"; done
    } | sudo tee "/etc/netns/$ns/hosts" > /dev/null
  done
}

# Not the question to a name server, and not the greeting either, should the address be known from before.
refuse() {
  local name
  for name in "$@"; do
    name=${name%%.*} # a name in a DNS question is cut at its dots
    sudo iptables -I FORWARD -i "$BRIDGE" -p udp --dport 53 -m string --algo bm --icase --string "$name" -j REJECT
    sudo iptables -I FORWARD -i "$BRIDGE" -p tcp --dport 53 -m string --algo bm --icase --string "$name" -j REJECT --reject-with tcp-reset
    sudo iptables -I FORWARD -i "$BRIDGE" -p tcp --dport 443 -m string --algo bm --icase --string "$name" -j REJECT --reject-with tcp-reset
  done
}

refused() { sudo iptables -L FORWARD -v -n -x | awk '/STRING match/ { sum += $1 } END { print sum + 0 }'; }

# Isolated bridge ports pass nothing to each other, only to the bridge itself: the way out stays.
link() {
  local ns
  for ns in "${SIDES[@]}"; do sudo bridge link set dev "v-$ns" isolated "$1"; done
}

status() { curl -s -o /dev/null -w '%{http_code}' --max-time "$1" "$2" || true; }

# Prints yes, no or not known. Never the address itself.
same_exit() {
  local a b
  a=$(sudo ip netns exec ppa curl -s --max-time 15 https://api.ipify.org || true)
  b=$(sudo ip netns exec ppb curl -s --max-time 15 https://api.ipify.org || true)
  if [[ -z $a || -z $b ]]; then echo "not known"; elif [[ $a == "$b" ]]; then echo yes; else echo no; fi
}

# Without it a direct connection between the two is impossible here, for any app.
passes() {
  local folder here
  folder=$(mktemp -d)
  here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
  sudo ip netns exec ppb python3 -I "$here/passes.py" "$folder" ppb ppa > /dev/null &
  sudo ip netns exec ppa python3 -I "$here/passes.py" "$folder" ppa ppb || echo "not known"
  wait
}

fail() { echo "NOT AS SAID: $*" >&2; exit 1; }

check() {
  local mode=$1 ns code address
  echo "meeting server, asked from the runner itself (not blocked there): HTTP $(status 60 "https://$MEETING/")"
  for ns in "${SIDES[@]}"; do
    address=$(sudo ip netns exec "$ns" getent ahosts "$MEETING" | awk '{print $1}' | sort -u | tr '\n' ' ')
    echo "$ns: $MEETING resolves to $address"
    case "$address" in *.*.*.*) [[ $address == *127.0.0.1* ]] || fail "$ns resolves the meeting server elsewhere" ;; esac
    code=$(sudo ip netns exec "$ns" curl -s -o /dev/null -w '%{http_code}' --max-time 15 "https://$MEETING/" || true)
    echo "$ns: the meeting server answers: $([[ $code == 000 ]] && echo no || echo "yes ($code)")"
    [[ $code == 000 ]] || fail "the meeting server answers inside $ns"
    code=$(sudo ip netns exec "$ns" curl -s -o /dev/null -w '%{http_code}' --max-time 20 https://api.github.com/zen || true)
    echo "$ns: the internet answers: HTTP $code"
    [[ $code != 000 ]] || fail "$ns has no way out, so the block shows nothing"
  done
  if sudo ip netns exec ppa ping -c 1 -W 2 "$SUBNET.3" > /dev/null 2>&1; then code=together; else code=apart; fi
  echo "the two sides reach each other directly: $([[ $code == together ]] && echo yes || echo no)"
  [[ $code == "$mode" ]] || fail "the sides are $code, asked for $mode"
  # Further names that are meant to be blocked (a few of the relays).
  shift
  for name in "$@"; do
    for ns in "${SIDES[@]}"; do
      address=$(sudo ip netns exec "$ns" getent ahosts "$name" | awk '{print $1}' | sort -u | tr '\n' ' ')
      case "$address" in "127.0.0.1 " | "::1 " | "127.0.0.1 ::1 " | "::1 127.0.0.1 ") echo "$ns: $name is blocked too" ;; *) fail "$ns resolves $name to $address" ;; esac
    done
  done
}

down() {
  local ns
  for ns in "${SIDES[@]}"; do
    sudo ip netns pids "$ns" 2> /dev/null | xargs -r sudo kill -9 || true
    sudo ip netns del "$ns" 2> /dev/null || true
    sudo rm -rf "/etc/netns/$ns"
  done
  sudo ip link del "$BRIDGE" 2> /dev/null || true
}

case "${1:-}" in
  up) up ;;
  block) shift; block "$@" ;;
  refuse) shift; refuse "$@" ;;
  refused) refused ;;
  apart) link on ;;
  together) link off ;;
  check) shift; : "${1:?apart or together}"; check "$@" ;;
  exit) same_exit ;;
  passes) passes ;;
  down) down ;;
  *) echo "usage: net.sh up|block NAME...|refuse NAME...|refused|apart|together|check apart|together|exit|passes|down" >&2; exit 2 ;;
esac
