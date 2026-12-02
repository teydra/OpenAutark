#!/bin/bash
# Runs the Swift phone (Linux build) against the REAL meeting server and a REAL headless desktop runtime (Tools/link-pc.mjs), in WSL:
# RealPcInteropTests pairs by code, links through a real tunnel and makes RPC calls over the link.
# usage: interop-linux.sh <apps/ios as a WSL path> <link-pc's out dir as a WSL path>
#   1. on Windows: node apps/ios/Tools/link-pc.mjs <checkout-root> <out-dir> --bridge 47991   (apps/desktop built: --only cli,ui)
#   2. in WSL:     bash apps/ios/Tools/interop-linux.sh /mnt/c/…/apps/ios /mnt/c/…/<out-dir>
# WSL (NAT) may not reach the Windows host, while the host reaches WSL: a small forwarder here takes the phone's connections on
# 127.0.0.1:47990 and hands each to one of the harness's idle connections on 47991 (link-pc.mjs --bridge), which joins it to the
# meeting server. At the end the harness is told to stop (<out-dir>/stop).
export PATH=$HOME/swift/swift-6.4.3-RELEASE-ubuntu24.04/usr/bin:/usr/local/bin:/usr/bin:/bin
SRC="$1"; OUT="$2"
[ -d "$SRC" ] && [ -n "$OUT" ] || { echo "usage: interop-linux.sh <apps/ios> <out-dir>"; exit 2; }
mkdir -p ~/ios-interop
rsync -a --delete --exclude .build "$SRC/" ~/ios-interop/
python3 - <<'PY' > ~/interop-forwarder.log 2>&1 &
import asyncio
idle = asyncio.Queue()
async def pipe(reader, writer):
    try:
        while data := await reader.read(65536):
            writer.write(data); await writer.drain()
    except Exception:
        pass
    finally:
        writer.close()
async def bridge(reader, writer):  # an idle connection of the harness
    await idle.put((reader, writer))
async def phone(reader, writer):   # the Swift phone's socket: joined to an idle harness connection
    try:
        r2, w2 = await asyncio.wait_for(idle.get(), 10)
    except asyncio.TimeoutError:
        writer.close(); return
    w2.write(b'\x01'); await w2.drain()
    await asyncio.gather(pipe(reader, w2), pipe(r2, writer))
async def main():
    await asyncio.start_server(bridge, '0.0.0.0', 47991)
    await asyncio.start_server(phone, '127.0.0.1', 47990)
    print('forwarding', flush=True)
    await asyncio.sleep(3600)
asyncio.run(main())
PY
FWD=$!
for i in $(seq 1 300); do grep -q '"event":"ready"' "$OUT/pc.log" 2>/dev/null && break; sleep 1; done
READY=$(grep '"event":"ready"' "$OUT/pc.log" | head -1)
if [ -z "$READY" ]; then echo "the harness did not get ready"; tail -5 "$OUT/pc.log" 2>/dev/null; kill $FWD; exit 1; fi
export AUTARK_REAL_RELAY="ws://127.0.0.1:47990"
export AUTARK_REAL_CODE=$(echo "$READY" | sed -E 's/.*"code":"([0-9]+)".*/\1/')
export AUTARK_REAL_LOG="$OUT/pc.log"
echo "harness ready: code $AUTARK_REAL_CODE"
cd ~/ios-interop
swift test --filter RealPcInteropTests > ~/interop-test.log 2>&1
grep -E "error:|passed|failed|Executed|skipped|AUTARK-INTEROP" ~/interop-test.log | sed 's#/home/[^/]*/ios-interop/##' | head -40
echo "--- harness events"
grep -vE '"event":"(poll-error)"' "$OUT/pc.log" | cut -c1-220 | head -30
touch "$OUT/stop"
kill $FWD 2>/dev/null
