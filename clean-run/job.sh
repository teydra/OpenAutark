#!/usr/bin/env bash
# The cloud job: builds the headless runtime twice (before the change, and the change), then runs drive.mjs.
#   bash job.sh small|full|big-trial|big      beside it: drive.mjs, big.mjs, big-check.mjs, clock.cjs, latency.mjs, change.patch
# Runs as a user of its own: the runtime then finds no login of the machine, and root's rights do not hide a refused write.
set -u
SIZE=${1:-small}
BASE=5491e758ba44066d015a5775f8c1957421f7ee34   # public commit (train 18 on main), the build "before the update"
HEAD_NAME=6de33a798a                             # the commit under test, not public: it comes as change.patch
TREE=4e8e3f98deeb8fda6e2834c8e2638a00b705e3f2    # its tree: what lies here has to be exactly that
U=cleanrun; H=/home/$U
if [ "$(id -u)" = 0 ]; then
  j=$PWD; echo "machine: $(uname -r), $(nproc) processors, $(free -m | awk '/Mem/{print $2" MB, free "$7}'), $(df -h / | awk 'NR==2{print $4" disk free"}')"
  id $U > /dev/null 2>&1 || useradd -m -s /bin/bash $U || { echo 'NOTHING RAN: no user of its own.'; exit 75; }
  alone() { for p in /proc/[0-9]*; do [ "$(stat -c %U "$p" 2>/dev/null)" != $U ] || kill -9 "${p#/proc/}" 2>/dev/null; done; }
  alone; rm -rf $H/job $H/tmp $H/run; mkdir -m 1777 $H/tmp; mkdir $H/job
  cp job.sh drive.mjs big.mjs big-check.mjs clock.cjs latency.mjs change.patch $H/job/ || { echo 'NOTHING RAN: a file of the job is missing.'; exit 75; }
  # The machine's way to the network needs its certificate file, which lies in root's folder: certificates only, never a key.
  mkdir -p $H/certs; certs=()
  while IFS='=' read -r name value; do
    case "$value" in /root/*.crt|/root/*.pem|/root/*.cer) if grep -q 'BEGIN CERTIFICATE' "$value" 2>/dev/null && ! grep -q 'PRIVATE KEY' "$value"; then install -m 644 "$value" "$H/certs/$name.crt" && certs+=("$name=$H/certs/$name.crt"); fi;; esac
  done < <(env)
  chown -R $U: $H/job $H/certs; cd $H/job || exit 75
  unshare --mount --pid --fork --kill-child --mount-proc bash -c "mount --bind $H/tmp /tmp || { echo 'NOTHING RAN: no /tmp of its own.'; exit 75; }; \"\$@\"; exit \$?" run \
    setpriv --reuid $U --regid $U --init-groups env -u AUTARK_JOB -u TMPDIR -u TEMP -u TMP "${certs[@]}" HOME=$H USER=$U LOGNAME=$U SHELL=/bin/bash bash job.sh "$SIZE"; code=$?
  alone; mkdir -p "$j/out"; cp -r $H/job/out/. "$j/out/" 2>/dev/null; rm -rf $H/tmp $H/run
  exit "$code"
fi

J=$PWD; mkdir -p "$J/out"; LOG="$J/out/job.log"; : > "$LOG"; S="$HOME/build"; mkdir -p "$S"
nothing() { echo "NOTHING RAN: $*"; tail -n 12 "$LOG" | tail -c 1200; exit 75; }
again() { "$@" >> "$LOG" 2>&1 || { sleep 5; "$@" >> "$LOG" 2>&1; }; }

if [ ! -d "$S/repo/.git" ]; then rm -rf "$S/repo"; again git clone --quiet --filter=blob:none --no-checkout https://github.com/teydra/OpenAutark.git "$S/repo" || nothing 'GitHub gave no clone.'; fi
cd "$S/repo" || nothing 'no repo'; rm -f .git/index.lock
git cat-file -e "$BASE^{commit}" 2>/dev/null || again git fetch --quiet origin "$BASE" || nothing "GitHub has no commit $BASE."
git worktree prune
for side in old new; do
  if [ ! -d "$S/$side" ]; then again git worktree add --force --detach "$S/$side" "$BASE" || nothing "no checkout for $side"; fi
  git -C "$S/$side" reset --quiet --hard "$BASE" >> "$LOG" 2>&1 && git -C "$S/$side" clean -ffdxq -e node_modules >> "$LOG" 2>&1 || nothing "$side could not be set back"
done
git -C "$S/new" apply --index --unidiff-zero --whitespace=nowarn "$J/change.patch" >> "$LOG" 2>&1 || nothing 'the change does not fit on the public commit.'
is=$(git -C "$S/new" write-tree); [ "$is" = "$TREE" ] || nothing "the tree here is $is, that of $HEAD_NAME is $TREE."
git -C "$S/old" diff --quiet HEAD || nothing 'the old build is not the public commit'

V=$(sed -n "s/.*node-version: *'\([0-9.]*\)'.*/\1/p" "$S/new/.github/workflows/build.yml" | head -1); V=${V:-24.22.2}
if [ ! -x "$S/node-$V/bin/node" ]; then
  f="node-v$V-linux-x64.tar.xz"; rm -rf "$S/node.new" "$S/fetch"; mkdir -p "$S/node.new" "$S/fetch"
  again curl -fsSL -o "$S/fetch/$f" "https://nodejs.org/dist/v$V/$f" && curl -fsSL "https://nodejs.org/dist/v$V/SHASUMS256.txt" | grep " $f\$" > "$S/fetch/sum" && (cd "$S/fetch" && sha256sum -c sum) >> "$LOG" 2>&1 \
    && tar -xJf "$S/fetch/$f" -C "$S/node.new" --strip-components=1 && mv "$S/node.new" "$S/node-$V" || nothing "Node $V could not be fetched."
  rm -rf "$S/fetch"
fi
open=$S/node-$V/bin; IFS=: read -ra dirs <<< "$PATH"; for dir in "${dirs[@]}"; do [ ! -x "$dir" ] || open+=":$dir"; done; export PATH="$open"

want="$(sha256sum < "$S/new/apps/desktop/package-lock.json" | cut -c1-20)-$V"
[ "$(sha256sum < "$S/old/apps/desktop/package-lock.json" | cut -c1-20)-$V" = "$want" ] || nothing 'the two builds need different packages'
for side in new old; do
  A="$S/$side/apps/desktop"
  if [ "$(cat "$A/node_modules/.clean-run" 2>/dev/null)" != "$want" ]; then
    rm -rf "$A/node_modules"
    if [ "$side" = new ]; then (cd "$A" && again npm ci --ignore-scripts --no-audit --no-fund) || nothing 'npm ci failed.'; else cp -al "$S/new/apps/desktop/node_modules" "$A/node_modules" || nothing 'no packages for the old build'; fi
    echo "$want" > "$A/node_modules/.clean-run.new" && mv "$A/node_modules/.clean-run.new" "$A/node_modules/.clean-run"
  fi
  (cd "$A" && node scripts/build.mjs --only cli) >> "$LOG" 2>&1 || nothing "the build of $side failed"
  [ -s "$A/app/runtime-cli.mjs" ] || nothing "the build of $side made no runtime"
  mkdir -p "$A/app/ui"
done
cmp -s "$S/old/apps/desktop/app/runtime-cli.mjs" "$S/new/apps/desktop/app/runtime-cli.mjs" && nothing 'both builds are the same file'
echo "built: old ${BASE:0:10}, new $HEAD_NAME (tree checked), node $(node -v), after $SECONDS s"

rm -rf "$HOME/run"; mkdir -p "$HOME/run"; flag=(); case "$SIZE" in small) flag=(--small);; big) flag=(--big);; big-trial) flag=(--big --trial);; esac
node --disable-warning=ExperimentalWarning "$J/drive.mjs" --old "$S/old/apps/desktop" --new "$S/new/apps/desktop" --work "$HOME/run" --out "$J/out" "${flag[@]}" > "$J/out/drive.log" 2>&1 < /dev/null; code=$?
for f in "$HOME"/run/stderr-*.log; do echo "== $(basename "$f")"; tail -n 6 "$f" | cut -c1-300; done > "$J/out/stderr-ends.txt" 2>/dev/null
for f in "$J"/out/*; do [ "$(stat -c %s "$f")" -le 1500000 ] || { tail -c 1400000 "$f" > "$f.cut"; mv "$f.cut" "$f"; echo "$(basename "$f") was cut to its last 1.4 MB"; }; done
tail -n 5 "$J/out/drive.log" | cut -c1-330; echo "CLEAN RUN $SIZE exit $code after $SECONDS s"
exit "$code"
