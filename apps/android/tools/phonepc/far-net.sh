#!/usr/bin/env bash
# The phone of far.mjs in a network of its own: the emulator, and its adb with it, run inside ppb of the pairing proof's two
# namespaces (apps/desktop/test/proof-pairing/net.sh), its PC in ppa. What the phone can reach is asked from inside its Android.
# Owns: the emulator's place, and what of the network the phone itself sees. Never: the app, and no address in what it prints.
# It changes the machine's network: only for a throwaway CI runner.
#
#   far-net.sh up         both networks, apart, our meeting server refused on both sides
#   far-net.sh emulator   the AVD "phone" starts in there, until Android is up
#   far-net.sh check      the phone: internet yes, meeting server no, its PC by any address of this machine no
#   far-net.sh udp        does a packet of the phone reach the PC's side by the address the internet sees, and back? (yes, no, not known)
#   far-net.sh in CMD...  runs CMD where the phone's adb is
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
pairing=$here/../../../desktop/test/proof-pairing
MEETING=telecoding-relay.onrender.com
PC=10.213.7.2 # net.sh's ppa
PORT=23999

net() { bash "$pairing/net.sh" "$@"; }
in_pc() { sudo ip netns exec ppa sudo -u "$USER" env "PATH=$PATH" "$@"; }
inside() {
  sudo ip netns exec ppb sudo -u "$USER" env "PATH=$ANDROID_HOME/platform-tools:$PATH" "HOME=$HOME" "CI=${CI:-}" "ANDROID_HOME=$ANDROID_HOME" "ANDROID_SDK_ROOT=$ANDROID_HOME" \
    "ANDROID_AVD_HOME=${ANDROID_AVD_HOME:-$RUNNER_TEMP/avd}" "RUNNER_TEMP=$RUNNER_TEMP" "$@"
}
phone() { inside adb shell "$1" < /dev/null | tr -d '\r'; }
fail() { echo "NOT AS SAID: $*" >&2; exit 1; }

up() {
  net up
  net block "$MEETING"
  net refuse "$MEETING"
  net apart
  net check apart
  echo "both sides leave by the same public address: $(net exit)"
  echo "one side reaches the other by that address: $(net passes)"
}

emulator() {
  inside nohup "$ANDROID_HOME/emulator/emulator" -avd phone -no-window -no-audio -no-boot-anim -no-snapshot -gpu swangle > "$RUNNER_TEMP/emulator.log" 2>&1 < /dev/null &
  inside timeout 480 adb wait-for-device shell 'while [ "$(getprop sys.boot_completed)" != 1 ]; do sleep 2; done' < /dev/null || { tail -40 "$RUNNER_TEMP/emulator.log"; exit 1; }
  # A resolver over TLS would ask past the refused questions.
  phone 'settings put global private_dns_mode off'
}

# The HTTP answer the phone gets from ADDRESS at PORT when it asks for NAME, 000 for none. Its Android has no curl, so nc asks.
code() {
  local said
  said=$(phone "(printf 'GET ${5:-/} HTTP/1.0\\r\\nHost: $4\\r\\n\\r\\n'; sleep 3) | timeout $1 nc -w $1 $2 $3 2>/dev/null | head -n 1; true")
  if [[ $said =~ ^HTTP/1\.[01]\ ([0-9]{3}) ]]; then echo "${BASH_REMATCH[1]}"; else echo 000; fi
}

check() {
  local got before address whose listener meeting
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    got=$(code 10 connectivitycheck.gstatic.com 80 connectivitycheck.gstatic.com /generate_204)
    [[ $got != 204 ]] || break
    sleep 5
  done
  echo "phone: the internet answers: HTTP $got"
  [[ $got == 204 ]] || fail "the phone has no way out, so the block shows nothing"
  before=$(net refused)
  got=$(code 10 "$MEETING" 443 "$MEETING")
  echo "phone: the meeting server answers by its name: $([[ $got == 000 ]] && echo no || echo "yes ($got)"); packets refused on the way: $(($(net refused) - before))"
  [[ $got == 000 ]] || fail "the meeting server answers the phone"
  (($(net refused) > before)) || fail "nothing was refused, so something else kept it from answering"
  # Who knows its address already: the same door opens for another name (so the phone gets there) and not for this one.
  meeting=$(getent ahostsv4 "$MEETING" | awk 'NR == 1 { print $1 }')
  got=$(code 10 "$meeting" 443 example.com)
  echo "phone: the meeting server's address, asked for another name: HTTP $got"
  [[ $got != 000 ]] || fail "that address answers nothing at all, so a no for the name means nothing"
  before=$(net refused)
  got=$(code 10 "$meeting" 443 "$MEETING")
  echo "phone: the meeting server answers by its address: $([[ $got == 000 ]] && echo no || echo "yes ($got)"); packets refused on the way: $(($(net refused) - before))"
  [[ $got == 000 ]] || fail "the meeting server answers the phone by its address"
  (($(net refused) > before)) || fail "nothing was refused, so something else kept it from answering"

  in_pc python3 -I -m http.server "$PORT" --directory "$(mktemp -d)" > /dev/null 2>&1 &
  listener=$!
  sleep 2
  # The same question with the two networks joined: it must be able to say yes.
  net together
  got=$(code 10 "$PC" "$PORT" pc)
  net apart
  echo "phone: a door of the PC's side, the two networks joined for this question: HTTP $got"
  [[ $got == 200 ]] || fail "the phone does not reach a door that is open to it, so a no means nothing"
  for address in "$PC" 10.0.2.2 10.213.7.1; do
    case $address in "$PC") whose="the PC's own address" ;; 10.0.2.2) whose="the emulator's own machine" ;; *) whose="the machine between them" ;; esac
    got=$(code 6 "$address" "$PORT" pc)
    echo "phone: the same door, apart, by $whose: $([[ $got == 000 ]] && echo no || echo "yes ($got)")"
    [[ $got == 000 ]] || fail "the phone reaches its PC on this machine"
  done
  sudo pkill -f "[h]ttp.server $PORT" || true
  wait "$listener" 2> /dev/null || true
}

# The phone's half of passes.py with what Android brings: one UDP port for the question to a STUN server and for the other side.
udp() {
  local folder stun answer address port
  folder=$(mktemp -d)
  stun=$(getent ahostsv4 stun.cloudflare.com | awk 'NR == 1 { print $1 }')
  # a binding request; the answer's XOR-MAPPED-ADDRESS (0020 0008 0001) holds port and address, xored with the cookie
  answer=$(phone "printf '\\000\\001\\000\\000\\041\\022\\244\\102proofofphone' | timeout 6 nc -u -p 40000 -w 3 $stun 3478 | xxd -p | tr -d '\\n'; true")
  if [[ $answer =~ 002000080001([0-9a-f]{4})([0-9a-f]{8}) ]]; then
    port=$((16#${BASH_REMATCH[1]} ^ 0x2112))
    address=$((16#${BASH_REMATCH[2]} ^ 0x2112A442))
    echo "$((address >> 24 & 255)).$((address >> 16 & 255)).$((address >> 8 & 255)).$((address & 255)) $port" > "$folder/ppb"
  else
    echo "not known (no STUN answer, ${#answer} characters came)"
    return
  fi
  in_pc python3 -I "$pairing/passes.py" "$folder" ppa ppb > "$folder/pc" &
  for _ in $(seq 100); do [[ -s $folder/ppa ]] && break; sleep 0.1; done
  read -r address port < "$folder/ppa" || true # passes.py ends its line without a newline, which read calls a failure
  [[ -n ${port:-} ]] || { wait; echo "not known (the PC's side got no STUN answer)"; return; }
  answer=$(phone "for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14; do printf proof-ppb; sleep 0.5; done | timeout 12 nc -u -p 40000 -w 4 $address $port; true")
  wait
  echo "the PC's side hears the phone: $(cat "$folder/pc"); the phone hears the PC's side: $([[ $answer == *proof-ppa* ]] && echo yes || echo no)"
}

case "${1:-}" in
  up) up ;;
  emulator) emulator ;;
  check) check ;;
  udp) udp ;;
  in) shift; inside "$@" ;;
  *) echo "usage: far-net.sh up|emulator|check|udp|in CMD..." >&2; exit 2 ;;
esac
