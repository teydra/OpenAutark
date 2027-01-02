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
#   net.sh wall               the meeting server's addresses are closed too, for whoever does not ask /etc/hosts
#   net.sh walled             how many packets went to those addresses since `wall`
#   net.sh direct public      ppa gets an address of its own "on the internet", as a PC without a home router has one; the
#                             guest, behind its router, reaches every port there
#   net.sh direct closed      the same address, but only the port a PC passes meetings on at is open there; nothing else goes
#                             from one side to the other, by no address
#   net.sh direct open        as before
#   net.sh passed             packets from ppb to that address since then: to the port to pass on at, to others, refused
#   net.sh exit               do both sides leave by one public address? (yes, no, not known)
#   net.sh passes             does one side reach the other by that address? (yes, no, not known)
#   net.sh down
set -euo pipefail

MEETING=telecoding-relay.onrender.com
BRIDGE=ppbr0
SUBNET=10.213.7
SIDES=(ppa ppb)
# Ordinary addresses, led to ppa and ppb inside this machine only. Not from the blocks kept for examples (RFC 5737): those
# are the made-up addresses our own relay gives out (allocations.ts), and browsers do not take them for the internet.
PUBLIC=93.184.216.34
GUEST_PUBLIC=93.184.216.35
# The port a PC passes meetings on at, as the app has it.
PASS_PORT=$(sed -nE 's/^export const RELAY_PORT = ([0-9]+)_?([0-9]*);.*/\1\2/p' "$(dirname "${BASH_SOURCE[0]}")/../../src/runtime/calls/relay/relay-host.ts")
[[ $PASS_PORT =~ ^[0-9]{5}$ ]] || { echo 'net.sh: RELAY_PORT not found in relay-host.ts' >&2; exit 1; }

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

# Every rule of a kind carries its name as a comment, so that it is counted and taken back by that name.
rule() { # rule NAME TABLE CHAIN MATCH...
  local name=$1 table=$2 chain=$3
  shift 3
  sudo iptables -t "$table" -I "$chain" "$@" -m comment --comment "$name"
}
unrule() {
  local table line
  for table in filter nat; do
    sudo iptables -t "$table" -S | { grep -- "--comment $1" || true; } | sed 's/^-A/-D/' | while read -r line; do
      # shellcheck disable=SC2086 # the rule's own words
      sudo iptables -t "$table" $line < /dev/null
    done
  done
}

wall() {
  local address addresses
  unrule pp-wall
  addresses=$(getent ahostsv4 "$MEETING" | awk '{print $1}' | sort -u)
  [[ -n $addresses ]] || fail "the runner itself finds no address of the meeting server"
  for address in $addresses; do rule pp-wall filter FORWARD -s "$SUBNET.0/24" -d "$address" -j DROP; done
  echo "the meeting server's own addresses are closed too: $(wc -w <<< "$addresses")"
}

walled() { sudo iptables -L FORWARD -v -n -x | awk '/pp-wall/ { sum += $1 } END { print sum + 0 }'; }

# Does ppa answer ppb at this port?  answers udp|tcp PORT   prints yes or no. Plain sockets: Python's http.server looks up the
# name of its address before it listens, which can take longer than anybody waits here.
answers() {
  local ready
  ready=$(mktemp -u)
  sudo ip netns exec ppa timeout 20 python3 -I -c '
import socket, sys
kind, host, port, ready = sys.argv[1:]
s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM if kind == "udp" else socket.SOCK_STREAM)
s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
s.bind((host, int(port)))
if kind == "tcp": s.listen()
open(ready, "w").close()
while True:
    if kind == "udp":
        data, back = s.recvfrom(99); s.sendto(data, back)
    else:
        line, _ = s.accept(); line.sendall(line.recv(99)); line.close()' "$1" "$PUBLIC" "$2" "$ready" > /dev/null 2>&1 &
  for _ in {1..50}; do [[ -e $ready ]] && break; sleep 0.2; done
  [[ -e $ready ]] || fail "nothing could listen at port $2 of ppa"
  sudo ip netns exec ppb python3 -I -c '
import socket, sys
kind, host, port = sys.argv[1:]
heard = False
for _ in range(4):
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM if kind == "udp" else socket.SOCK_STREAM)
    s.settimeout(1.5)
    try: s.connect((host, int(port))); s.send(b"proof"); heard = s.recv(99) == b"proof"
    except OSError: pass
    s.close()
    if heard: break
print("yes" if heard else "no")' "$1" "$PUBLIC" "$2"
  sudo ip netns pids ppa | xargs -r sudo kill -9 || true
  wait || true
}

direct() {
  local exit_address port want tcp udp
  unrule pp-direct
  sudo ip route del "$PUBLIC/32" 2> /dev/null || true
  sudo ip -n ppa addr del "$PUBLIC/32" dev eth0 2> /dev/null || true
  [[ $1 == open ]] && return 0
  [[ $1 == closed || $1 == public ]] || fail "direct open, public or closed"
  sudo sysctl -qw net.ipv4.conf.all.send_redirects=0 "net.ipv4.conf.$BRIDGE.send_redirects=0"
  sudo ip -n ppa addr add "$PUBLIC/32" dev eth0
  sudo ip route add "$PUBLIC/32" via "$SUBNET.2" dev "$BRIDGE"
  # ppa sees the guest come from its router's address, so the answers find the way back although the two ports are isolated.
  rule pp-direct nat POSTROUTING -s "$SUBNET.3" -d "$PUBLIC" -j SNAT --to-source "$GUEST_PUBLIC"
  rule pp-direct nat POSTROUTING -s "$PUBLIC" ! -o "$BRIDGE" -j MASQUERADE
  if [[ $1 == public ]]; then
    rule pp-direct-other filter FORWARD -s "$SUBNET.3" -d "$PUBLIC" -j ACCEPT
    rule pp-direct-pass filter FORWARD -s "$SUBNET.3" -d "$PUBLIC" -p udp --dport "$PASS_PORT" -j ACCEPT
    rule pp-direct-pass filter FORWARD -s "$SUBNET.3" -d "$PUBLIC" -p tcp --dport "$PASS_PORT" -j ACCEPT
    udp=$(answers udp $((PASS_PORT - 1)))
    echo "ppb reaches ppa at any port, UDP: $udp"
    [[ $udp == yes ]] || fail "there is no direct way"
    sudo iptables -Z FORWARD
    return 0
  fi
  # Inserted at the top, so the last one written comes first.
  rule pp-direct-refused filter FORWARD -s "$SUBNET.3" -d "$PUBLIC" -j DROP
  rule pp-direct-pass filter FORWARD -s "$SUBNET.3" -d "$PUBLIC" -p udp --dport "$PASS_PORT" -j ACCEPT
  rule pp-direct-pass filter FORWARD -s "$SUBNET.3" -d "$PUBLIC" -p tcp --dport "$PASS_PORT" -j ACCEPT
  # And not by the address both leave by.
  exit_address=$(sudo ip netns exec ppa curl -s --max-time 15 https://api.ipify.org || true)
  [[ $exit_address =~ ^[0-9.]+$ ]] || fail "the address both sides leave by is not known, so that way cannot be closed"
  rule pp-direct filter FORWARD -s "$SUBNET.0/24" -d "$exit_address" -j DROP
  # One port answers the other side, its neighbour does not.
  for port in "$PASS_PORT" $((PASS_PORT - 1)); do
    tcp=$(answers tcp "$port")
    udp=$(answers udp "$port")
    echo "ppb reaches ppa at port $port: TCP $tcp, UDP $udp"
    want=$([[ $port == "$PASS_PORT" ]] && echo yes || echo no)
    [[ $tcp == "$want" && $udp == "$want" ]] || fail "port $port is not as meant: it should answer $want"
  done
  sudo iptables -Z FORWARD # the checks above are not the guest's
}

passed() {
  sudo iptables -L FORWARD -v -n -x | awk '
    /pp-direct-pass/ { if ($0 ~ /udp dpt/) udp += $1; else tcp += $1 } /pp-direct-other/ { other += $1 } /pp-direct-refused/ { refused += $1 }
    END { printf "to the port to pass on at %d UDP and %d TCP, to other ports %d, refused %d\n", udp, tcp, other, refused }'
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
  unrule pp-wall
  unrule pp-direct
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
  wall) wall ;;
  walled) walled ;;
  direct) direct "${2:?open, public or closed}" ;;
  passed) passed ;;
  exit) same_exit ;;
  passes) passes ;;
  down) down ;;
  *) echo "usage: net.sh up|block NAME...|refuse NAME...|refused|apart|together|check apart|together|wall|walled|direct open|public|closed|passed|exit|passes|down" >&2; exit 2 ;;
esac
