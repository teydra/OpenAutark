#!/bin/bash
# Several joins in a row, each on an erased Simulator, so each is a phone the company has never seen. All but the last end with the chat
# open and write nothing; the last asks the questions. The first that fails ends the row: every try counts.
# usage: reviewer-joins.sh <simulator-udid> <derived-data-dir> <setup.json from reviewer-id.mjs, with "joins": n>   (run in the app's apps/ios)
# Prints fixed lines and, per join, when the app's own UDP packets went and came (udp-lines.mjs), no address.
UDID=$1; DD=$2; FROM=$3
HERE=$(cd "$(dirname "$0")" && pwd)
umask 077
JOINS=$(node -p 'Number(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).joins) || 1' "$FROM")
SHOTS="$RUNNER_TEMP/reviewer-shots"; KEEP="$RUNNER_TEMP/reviewer-kept"
mkdir -p "$SHOTS" "$KEEP"
IFACE=$(route -n get default | awk '/interface:/{print $2}')
STATUS=0; IN=0
for ((i = 1; i <= JOINS; i++)); do
  if ((i > 1)); then
    xcrun simctl shutdown "$UDID" > /dev/null 2>&1
    xcrun simctl erase "$UDID" > /dev/null 2>&1 || { echo "AUTARK-E2E-STATUS the Simulator was not erased"; STATUS=1; break; }
    xcrun simctl boot "$UDID" > /dev/null 2>&1
    xcrun simctl bootstatus "$UDID" -b > /dev/null 2>&1
  fi
  ROUND="$RUNNER_TEMP/round.json"
  node -e '
    const fs = require("node:fs"); const [from, to, last] = process.argv.slice(1);
    const setup = JSON.parse(fs.readFileSync(from, "utf8"));
    if (last === "0") { setup.until = "chat"; delete setup.questions; }
    fs.writeFileSync(to, JSON.stringify(setup));
  ' "$FROM" "$ROUND" "$((i == JOINS))"
  echo "AUTARK-E2E-STATUS join $i of $JOINS"
  sudo tcpdump -i "$IFACE" -s 120 -U -w "$RUNNER_TEMP/udp.pcap" udp and not port 53 and not port 443 and not port 5353 > /dev/null 2>&1 &
  sleep 2
  bash "$HERE/reviewer-sim.sh" live "$UDID" "$DD" "$ROUND" || STATUS=$?
  sudo pkill -INT tcpdump; sleep 1; sudo chmod a+r "$RUNNER_TEMP/udp.pcap"
  node "$HERE/udp-lines.mjs" "$RUNNER_TEMP/udp.pcap" 2> /dev/null || echo "AUTARK-E2E-STATUS no packet record"
  sudo rm -f "$RUNNER_TEMP/udp.pcap"; rm -f "$ROUND"
  for f in "$SHOTS"/*.png; do [ -e "$f" ] && mv "$f" "$KEEP/join$i-$(basename "$f")"; done
  if [ "$STATUS" != 0 ]; then echo "AUTARK-E2E-STATUS join $i failed, the row ends"; break; fi
  IN=$((IN + 1))
done
mv "$KEEP"/*.png "$SHOTS"/ 2> /dev/null
echo "AUTARK-E2E-STATUS joins in a row: $IN of $JOINS"
exit "$STATUS"
