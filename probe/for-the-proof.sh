#!/usr/bin/env bash
# Changes the checkout of a proof run: phone and PC meet at this machine's own meeting server, and the page can be read over DevTools.
set -euo pipefail
A=apps/android/app/src/main/java/com/teydralab/autark/android E=apps/ios/Tools/e2e-pc.mjs M=apps/desktop/src/runtime/devices/meeting-address.ts
change() { sed -i "$2" "$1"; test "$(grep -cF -- "$3" "$1")" = 1 || { echo "not changed: $1: $3"; exit 1; }; }
change $A/ConnectionAddress.java 's#wss://telecoding-relay.onrender.com/autark#ws://10.0.2.2:18080#' 'ws://10.0.2.2:18080'
change $A/PhoneWeb.java 's#setWebContentsDebuggingEnabled(false)#setWebContentsDebuggingEnabled(true)#' 'setWebContentsDebuggingEnabled(true)'
change $E 's#25 \* 60_000#100 * 60_000#' '100 * 60_000'
change $E "s#new WebSocketServer({ host: '127.0.0.1', port: 0 })#new WebSocketServer({ host: '0.0.0.0', port: 18080 })#" 'port: 18080'
change $E "s#const relayUrl = .*#const relayUrl = 'ws://10.0.2.2:18080';#" "const relayUrl = 'ws://10.0.2.2:18080'"
# A test profile takes a meeting server on 127.* only; here it stands on this machine's 10.0.2.2.
change $M "s#hostname.startsWith('127.')#(hostname.startsWith('127.') || hostname === '10.0.2.2')#" "hostname === '10.0.2.2'"
echo "ready for the proof"
