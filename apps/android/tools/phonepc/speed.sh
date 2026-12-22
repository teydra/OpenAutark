#!/bin/sh
# What proot costs: the same few jobs, timed, on the phone, through proot on a Linux machine, and there without it (docs/PHONE_RUNTIME.md).
# Owns: the jobs and their one-line results. Never: judges them, or leaves its folder behind.
# Run: sh speed.sh (needs node, git and ripgrep)
work="$(mktemp -d)"; cd "$work" || exit 1
job() {
  name="$1"; shift
  from="$(date +%s%N)"; "$@" >/dev/null 2>&1; code=$?
  echo "$(( ($(date +%s%N) - from) / 1000000 )) ms  $name$([ $code = 0 ] || echo " (exit $code)")"
}
job 'calculating in Node' node -e 'let x = 0; for (let i = 0; i < 3e8; i++) x += i'
job 'starting Node' node -e 0
job '200 short programs' sh -c 'i=0; while [ $i -lt 200 ]; do /bin/true; i=$((i+1)); done'
job 'writing 1000 small files' sh -c 'i=0; while [ $i -lt 1000 ]; do echo $i > f$i; i=$((i+1)); done'
job 'git init' git init -q .
job 'git add, 1000 files' git add .
job 'git commit' git -c user.name=a -c user.email=a@example.invalid commit -qm all
job 'git status' git status
job 'ripgrep over them' rg -c 7 .
cd / && rm -rf "$work"
