#!/bin/bash
# usage: check-linux.sh build|test [swift args...] - copies this apps/ios into ~/ios (no .build) and builds or tests it there (WSL, Linux Swift).
export PATH=$HOME/swift/swift-6.4.3-RELEASE-ubuntu24.04/usr/bin:/usr/local/bin:/usr/bin:/bin
SRC="$(cd "$(dirname "$0")/.." && pwd)"
mkdir -p ~/ios
rsync -a --delete --exclude .build "$SRC/" ~/ios/
cd ~/ios
mode=$1; shift
if [ "$mode" = build ]; then swift build "$@" 2>&1 | tail -${LINES_MAX:-80}; else swift test "$@" 2>&1 | tail -${LINES_MAX:-120}; fi
