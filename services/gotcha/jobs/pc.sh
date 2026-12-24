#!/usr/bin/env bash
# Starts one of our jobs in an Ubuntu on Windows, with its Node and its wrangler login:
#   wsl -d Ubuntu-24.04 -e env WRANGLER=<path> NODE_HOME=<folder> bash <this file> guard/by-login.mjs --name gotcha
# WRANGLER: the wrangler program. NODE_HOME: the folder of Node, with bin in it. Without them the PATH decides.
set -euo pipefail
if [ -n "${NODE_HOME:-}" ]; then export PATH="$NODE_HOME/bin:$PATH"; fi
export WRANGLER="${WRANGLER:-wrangler}" WRANGLER_SEND_METRICS=false
cd "$(dirname "$0")/.."
exec node "$@"
