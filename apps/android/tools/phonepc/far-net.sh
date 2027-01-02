#!/usr/bin/env bash
# The phone of far.mjs in a network of its own: the emulator, and its adb with it, run inside ppb of the pairing proof's two
# namespaces (apps/desktop/test/proof-pairing/net.sh), its PC in ppa. What the phone can reach is asked from inside its Android.
# Owns: the emulator's place, and what of the network the phone itself sees. Never: the app, and no address in what it prints.
# It changes the machine's network: only for a throwaway CI runner.
#
#   far-net.sh up         both networks, apart, our meeting server refused on both sides
#   far-net.sh emulator   the AVD "phone" starts in there, until Android is up
#   far-net.sh check      the phone: internet yes, meeting server no, its PC by any address of this machine no
#   far-net.sh way        what the PC's side sent and by which way, as JSON: bytes to the address the internet sees this machine at
#                         (byInternet), and bytes that an address of this machine or its network answered (here; 0 while apart)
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
  # The kernel counts the bytes of each connection from here on, and way() knows the address by this file; it is never printed.
  sudo sysctl -qw net.netfilter.nf_conntrack_acct=1
  curl -4 -s --max-time 20 https://api.ipify.org > "$RUNNER_TEMP/public-address"
  [[ $(< "$RUNNER_TEMP/public-address") =~ ^[0-9.]{7,15}$ ]] || fail "the machine's public address is not known"
  echo "both sides leave by the same public address: $(net exit)"
  local passes listener counted
  passes=$(net passes)
  echo "one side reaches the other by that address: $passes"
  # The count has to be able to say both: the packets of that question, and a door of this machine the PC's side is answered by.
  python3 -I -m http.server "$PORT" --bind 10.213.7.1 --directory "$(mktemp -d)" > /dev/null 2>&1 &
  listener=$!
  sleep 2
  in_pc curl -s -o /dev/null --max-time 10 "http://10.213.7.1:$PORT/" || fail "the PC's side does not reach a door of this machine"
  counted=$(way)
  kill "$listener"
  echo "what the count says after both questions: $counted"
  [[ $counted =~ \"byInternet\":([0-9]+),\"here\":([0-9]+) ]] || fail "the count says nothing"
  ((BASH_REMATCH[2] > 0)) || fail "the count does not see an answer of this machine"
  [[ $passes != yes ]] || ((BASH_REMATCH[1] > 0)) || fail "the count does not see what went to the public address"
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

# Read from the machine's own network, wherever it is called. Each packet of the PC counts once, in the entry it opened.
way() {
  sudo nsenter -t 1 -n conntrack -L 2> /dev/null | awk -v pc="$PC" -v public="$(< "$RUNNER_TEMP/public-address")" '
    {
      n = 0; split("", src); split("", dst); split("", port); split("", bytes)
      for (i = 1; i <= NF; i++) {
        if ($i ~ /^src=/) src[++n] = substr($i, 5)
        else if ($i ~ /^dst=/) dst[n] = substr($i, 5)
        else if ($i ~ /^dport=/) port[n] = substr($i, 7)
        else if ($i ~ /^bytes=/) bytes[n] = substr($i, 7)
      }
      if (src[1] != pc && dst[1] != pc) next
      if (src[1] == pc && dst[1] == public) net += bytes[1]
      else if (port[1] != 53 && (src[1] == pc ? dst[1] : src[1]) ~ /^(10|192\.168|172\.(1[6-9]|2[0-9]|3[01]))\./) here += bytes[2]
    }
    END { printf "{\"byInternet\":%d,\"here\":%d}\n", net, here }'
}

case "${1:-}" in
  up) up ;;
  emulator) emulator ;;
  check) check ;;
  way) way ;;
  in) shift; inside "$@" ;;
  *) echo "usage: far-net.sh up|emulator|check|way|in CMD..." >&2; exit 2 ;;
esac
