#!/usr/bin/env bash
# The stages of the second ear (throwaway, ci/hey-autark-ear2-*): run.sh <stage> [arguments], one job each. What a stage makes
# for others goes to $W/out and becomes the artifact named after it, spaces as "-", or as its last word as:<name> says; a file
# "done" in it says it is whole. A training that was cut has its state in it instead: no stage takes it for a net, unless it is named half:<name>.
set -euo pipefail
case "${!#}" in as:*) set -- "${@:1:$#-1}" ;; esac
HERE=$(cd "$(dirname "$0")" && pwd); REPO=$(cd "$HERE/../.." && pwd); HOT=$REPO/apps/android/hotword
mkdir -p "$W"/{out,down}; cd "$W"
HF=https://huggingface.co; export HOT W
get() { curl -sSfL --retry 5 --retry-delay 10 "$@"; }
venv() { python3 -m venv "$W/$1"; local p=$W/$1/bin/pip; shift; "$p" -q install "$@"; "$p" list 2>/dev/null | grep -iE '^(numpy|scipy|torch|onnx|piper|librosa|sherpa)' | tr -s ' \n' ' '; echo; }
go() { local v=$1; shift; "$W/$v/bin/python" -I "$HOT/go.py" "$@"; }
export -f go get
lap() { echo "== $* after $((SECONDS / 60)) min, free $(df --output=avail -BG "$W" | tail -1)"; }
space() { sudo rm -rf /usr/local/lib/android /usr/share/dotnet /opt/ghc /usr/local/.ghcup /opt/hostedtoolcache/CodeQL; }
slr() { # slr <number/file> <to>: from the mirror that is fastest right now
  local best= top=0 s m
  for m in https://openslr.elda.org https://us.openslr.org https://openslr.trmal.net; do
    s=$(curl -sL -m 12 -o /dev/null -w '%{speed_download}' "$m/resources/$1" || true); echo "$m $s bytes/s"
    if awk "BEGIN { exit !(${s:-0} > $top) }"; then top=$s; best=$m; fi
  done
  get "$best/resources/$1" -o "$2"
}
fetch() { # fetch <artifact> <folder>: the newest whole one that my own branches made; half:<artifact>, the newest training that was cut, also by a cancelled job
  local id mark=done; case $1 in half:*) mark=hey_autark.bin.state; set -- "${1#half:}" "$2" ;; esac
  for id in $(gh api "repos/$GITHUB_REPOSITORY/actions/artifacts?name=$1&per_page=20" --jq '.artifacts[] | select(.expired | not) | select(.workflow_run.head_branch | startswith("ci/hey-autark-ear2-")) | select(.workflow_run.head_repository_id == .workflow_run.repository_id) | .id'); do
    mkdir -p "$2"; gh api "repos/$GITHUB_REPOSITORY/actions/artifacts/$id/zip" > down/a.zip
    if unzip -l down/a.zip | grep -q " $mark$"; then unzip -qo down/a.zip -d "$2" || return 1; rm -f down/a.zip "$2"/{done,half}; echo "$1: with $mark, artifact $id"; return; fi
  done
  echo "no artifact $1 with $mark in it"; return 1
}
bring() { # bring <artifact> <folder>: "try:" before the name means that it goes on without it, and says so
  case $1 in try:*) fetch "${1#try:}" "$2" || echo "LEFT OUT ${1#try:}" ;; *) fetch "$1" "$2" ;; esac
}
voice() { # voice <name> <address>
  mkdir -p "down/voices/$1"; get "$2.onnx" -o "down/voices/$1/v.onnx"; get "$2.onnx.json" -o "down/voices/$1/v.onnx.json"
}
model() { # model <address without .tar.bz2> <sha256> <to>: a folder of sherpa-onnx, only if it is the one that was looked at
  mkdir -p down/m; get "$1.tar.bz2" -o down/m.tar.bz2; echo "$2  down/m.tar.bz2" | sha256sum -c -
  tar -xjf down/m.tar.bz2 -C down/m; mv "down/m/$(basename "$1")" "$3"; rm -r down/m down/m.tar.bz2; ls "$3"
}
blend() { # blend <copies> <artifact>...: rows/ for a training. talk-* and rows* are rows already; over all others come rooms and noise. "air" is the room clips beside this file (air.py). A clean* comes last: its lists replace the full ones
  local copies=$1 a c part; shift
  mkdir -p dry/{train,choose} rows/{train,choose} sound
  for a in "$@"; do case ${a#try:} in talk-*|rows*) ;; *) fetch base sound; break ;; esac; done
  for a in "$@"; do case ${a#try:} in talk-*) bring "$a" sound ;; rows*) bring "$a" rows ;; others-*) bring "$a" dry/choose ;; air) "$W/net/bin/python" -I "$HERE/air.py" "$HERE/air" "$W/dry/train" 8 ;; *) bring "$a" dry ;; esac; done; rm -f dry/*/*-mls*; lap fetched
  for part in train choose; do
    find sound -maxdepth 1 \( -name "$part-*.u8" -o -name "$part-*.npy" \) -exec mv -t "rows/$part" {} +
    c=$copies; [ $part = train ] || c=$((copies < 2 ? copies : 2))
    # a list whose sound was left out ("try:") is no set
    find "dry/$part" -name '*.npy' -printf '%s %f\n' | sort -rn | cut -d' ' -f2 | sed 's/\.npy$//' | xargs -P 4 -I{} bash -c 'set -e; [ -s "$W/dry/'$part'/{}.pcm" ] || { echo "no sound for {}"; exit 0; }
      go net sounds.py mix "$W/dry/'$part'" "$W/sound" '$part' {} '"$c"' "$W/rows/'$part'" ${LOUD:-}'
  done; lap mixed; du -sh rows/* dry sound; rm -r dry sound
}
APP=6494a0a6b30d74bab413e5213bdaba9c24adce7f # the app a measurement listens with: the one that hears the name once more by itself (WakeCheck.CUTS)
ears() { # the app's own Java, as the function ear, and what its text check says of read texts
  local java=$W/app/apps/android/app/src/main/java ear=com/teydralab/autark/android/phoneuse
  mkdir -p "$W/app"; git -C "$REPO" fetch -q --depth 1 origin $APP; git -C "$REPO" archive $APP apps/android/app/src/main/java | tar -x -C "$W/app"
  BACK=$(grep -oP 'BACK_MS = \K[0-9_]+' "$java/$ear/Hotword.java" | tr -d _); export BACK
  javac -encoding UTF-8 -d "$W/classes" -sourcepath "$java" "$HOT/Ear.java"
  python3 -I "$HERE/eight.py" "$java/$ear/WordEar.java" "$W/eight/$ear/WordEar.java"
  javac -encoding UTF-8 -d "$W/classes8" -sourcepath "$W/eight:$java" "$HOT/Ear.java"
  ear() { # a net named <name>.8 is heard with INT8 weights and numbers (eight.py); LEARN=<file> writes how large they get
    local how=(-cp "$W/classes") net=${2:-}; net=${net##*/}; net=${net%%@*}; net=${net%.bin}
    case $net in *.8) how=(-cp "$W/classes8"); if [ -n "${LEARN:-}" ]; then how+=("-Dlearn=$LEARN"); else [ -s "$W/nets/$net.tops" ]; how+=("-Dtops=$W/nets/$net.tops"); fi ;; esac
    java -Xmx1g "${how[@]}" com.teydralab.autark.android.phoneuse.Ear "$@"
  }; export -f ear
}
share() { # share <folder>: how many clips of each <name>.txt the text check takes for the words
  local f; for f in "$1"/*.txt; do echo "$(basename "$f" .txt): the words in $(ear words < "$f" | grep -c 'true$' || true) of $(wc -l < "$f")"; done
}
say() { venv say 'piper-tts[alignment]' numpy scipy onnxruntime; }
parakeet() { # the app's recognizer, file by file from one commit of 14 December: GitHub's archive was replaced under its name on 14 and on 24 December
  local at=$HF/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/resolve/47ae16ffe8296c615b38407145d645adf5f9e8c0 sha f; mkdir -p parakeet
  while read -r sha f; do
    get "$at/$f" -o "parakeet/$f" < /dev/null || return 1; echo "$sha  parakeet/$f" | sha256sum -c - || return 1
  done << 'FILES'
269c3819b33395c9a85b68afa6378d76cb52ccb2f38cb9e657285c23e0a1ebe8 encoder.int8.onnx
0222a86147299d4dee90edf95b6d13827edb42ad8b7c9cf0b2582f030937c0b5 decoder.int8.onnx
cbd02f3696e9944970111fb439d9c3fd365a80374565f13f2b9c7007d253fc98 joiner.int8.onnx
d58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d tokens.txt
FILES
  ls -la parakeet
}
machine() { printf '%s\t%s cores\t%s\n' "$(grep -m1 'model name' /proc/cpuinfo | cut -d: -f2 | xargs)" "$(nproc)" "$(grep -m1 '^flags' /proc/cpuinfo | grep -oE 'avx512_vnni|avx_vnni|avx512f|avx2' | sort -u | paste -sd' ')" | tee out/machine.txt; }
nets() { # nets <name>=<artifact of train>[,...]: today's and the new ones, each also for INT8; every one must hear a known call and nothing in a minute of silence before it
  local pair n; mkdir -p nets trained; cp "$REPO/apps/android/app/src/main/res/raw/hey_autark.bin" nets/old.bin; plain=(old); eights=()
  for pair in ${1//,/ }; do
    n=${pair%%=*}; bring "${pair#*=}" "trained/$n"; [ -s "trained/$n/hey_autark.bin" ] || continue
    cp "trained/$n/hey_autark.bin" "nets/$n.bin"; cp "nets/$n.bin" "nets/$n.8.bin"; plain+=("$n"); eights+=("$n.8")
  done
  { head -c 1920000 /dev/zero; tail -c +45 "$REPO/apps/android/test/phoneuse/hotword/kerstin-1.wav"; head -c 160000 /dev/zero; } > known.raw
  for n in "${plain[@]}"; do ear stream "nets/$n.bin" "$BACK" 2500 known.raw raw > "known-$n.tsv"; echo "known clip, $n: $(awk '$1 == "raw" { printf "%.2f s ", $2 / 16000 }' "known-$n.tsv")"; done
  [ "$(grep -c '^raw' known-old.tsv)" = 1 ]; if awk '$1 == "raw" && $2 <= 960000' known-*.tsv | grep .; then echo "heard something in silence"; exit 1; fi
}
one() { # one <name> <address> <hours> <to>: talk as one long sound
  local d f; d=$(mktemp -d "$W/down/t.XXXX"); f=$d/$(basename "$2"); get "$2" -o "$f"; go ear measure.py hours "$f" "$4" "$3"; rm "$f"
}; export -f one
ground() { # ground <part> <to>: rooms, music and noise, 25 minutes of each archive of talk, and the part's sentence in its Piper voice
  local name url text
  [ -d ear ] || venv ear numpy scipy soundfile pyarrow
  say; mkdir -p "$2/said" basis; fetch base basis; mv basis/rooms-"$1".npy basis/music-"$1"*.pcm basis/noise-"$1"*.pcm "$2/"; rm -r basis
  go ear split.py talk "$1" | awk -v to="$2" '{ print $0, .42, to "/talk-" $1 ".pcm" }' | xargs -P 3 -L 1 bash -c 'set -e; one "$@"' _
  IFS=$'\t' read -r name url text < <(go ear split.py sentence "$1"); voice "$name" "$url"
  go say measure.py sentence "$W/down/voices/$name" "$name" 200 "$2/said" "$text"
}
seconds() { # out/cpu.txt: what an hour of sound costs each net, three tries, nothing else running
  local n i s; s=$(find ground/ -name 'talk-*.pcm' | sort | head -1)
  for n in "${plain[@]}"; do for i in 1 2 3; do printf '%s\t%s\n' "$n" "$(ear cpu "nets/$n.bin" "$s")"; done; done | tee out/cpu.txt; lap seconds counted
}
judge() { # out/hits: every take through the app's text check. What nobody has read yet is read, and it is asked again, until nothing is new
  local i n; : > work/texts.tsv; mkdir -p out/hits
  if [ $READ = no ]; then ear check work/clips hours work/hits out/hits work/texts.tsv; return; fi
  for i in 1 2 3 4 5; do
    rm -rf todo; mkdir todo; ear check work/clips hours work/hits out/hits work/texts.tsv todo
    n=$(find todo -name '*.wav' | wc -l); lap "round $i: $n takes to read"; [ "$n" -gt 0 ] || break
    seq 4 | xargs -P 4 -I{} bash -c 'set -e; go ear measure.py read "$W/parakeet" "$W/todo" "$W/work/read-{}.txt" {}/4'; cat work/read-*.txt >> work/texts.tsv
  done
  if grep -lrP '\tunread\t' out/hits; then echo "takes nobody read"; exit 1; fi
}

case "$1" in
base) # base: rooms, music and noise
  space; venv plain numpy scipy soundfile
  mkdir -p down/rooms down/musan
  # the same bytes as on openslr.org, from a server that takes minutes instead of an hour
  get "$HF/datasets/EaseZh/rirs_noises/resolve/main/rirs_noises.zip" -o down/rooms/r.zip; echo "3b50cfde915b3984738169b4beb341e9f6b8062ae4c2076146c5db71c2c05dc7  down/rooms/r.zip" | sha256sum -c -; lap rooms there
  go plain sounds.py rooms "$W/down/rooms/r.zip" "$W/out"; rm down/rooms/r.zip
  get "$HF/datasets/huseinzol05/musan-mirror/resolve/main/musan.tar.gz" -o down/musan/m.tar.gz; echo "86d1061c7e15b5c9e906777685c519701df51bfde3001e1070dcc9ffac955ee1  down/musan/m.tar.gz" | sha256sum -c -; lap musan there
  go plain sounds.py musan "$W/down/musan/m.tar.gz" "$W/out"; rm down/musan/m.tar.gz; ls -la out ;;
talk) # talk <part> <copies> <hours of each archive>
  space; venv plain numpy scipy soundfile pyarrow
  fetch base out
  one() { d=$(mktemp -d "$W/down/t.XXXX"); f=$d/$(basename "$2"); get "$2" -o "$f"; go plain sounds.py talk "$f" "$W/out" "$1" "$3" "$4"; rm "$f"; }
  export -f one
  # the first two are read as they are: the others stand in front of them
  go plain split.py talk "$2" > list; head -2 list | awk -v h="$4" '{ print $0, 1, h }' | xargs -P 4 -L 1 bash -c 'set -e; one "$@"' _
  tail -n +3 list | awk -v c="$3" -v h="$4" '{ print $0, c, h }' | xargs -P 4 -L 1 bash -c 'set -e; one "$@"' _
  rm out/{rooms,music,noise}-*; ls -la out ;;
voices) # voices <de|en|de,en> <percent of the full count> [marvin | short,hurried,slow,alter]: Piper's voices, for the training and for the choice. short ("Hey 'tark" in one breath), hurried and slow are for the training only; the sets of each count together as one more voice
  say; : > jobs
  for L in ${2//,/ }; do for part in train choose; do for kind in $(echo "${4:-autark}" | tr , ' '); do
    case $kind in autark|marvin) ;; *) [ $part = train ] || continue ;; esac
    go say split.py piper $part "$L" > list
    while read -r name url first last; do
      [ -s "down/voices/$name/v.onnx.json" ] || voice "$name" "$url"
      case $kind in autark|marvin) as=${name}_ ;; *) as=$L-${kind}_${name#*-} ;; esac
      case $part-$name in
        choose-*) n=1500; pieces=1 ;; *-thorsten) n=5000; pieces=1 ;; *-mls) n=5000; pieces=4 ;; *-vctk) n=5000; pieces=2 ;; *-libritts) n=3000; pieces=4 ;; *) n=4000; pieces=1 ;;
      esac
      for ((i = 1; i <= pieces; i++)); do echo "$((n * $3 / 100)) $W/down/voices/$name $as$i $first $last $((n * $3 / 100)) $W/out/$part $kind" >> jobs; done
    done < list
  done; done; done
  sort -rn jobs | cut -d' ' -f2- | xargs -P 4 -L 1 bash -c 'set -e; go say speak.py piper "$@"' _
  lap spoken; du -sh out/* ;;
foreign) # foreign <clips of each speaker>: accents, for the training: Piper's voices of other languages
  venv say 'piper-tts[zh,ja]' numpy scipy onnxruntime; go say split.py foreign > list; : > jobs
  while read -r name url first last; do voice "$name" "$url"; echo "$(($2 * last)) $W/down/voices/$name ${name}_1 $first $last $(($2 * last)) $W/out/train" >> jobs; done < list; lap voices there
  sort -rn jobs | cut -d' ' -f2- | xargs -P 4 -L 1 bash -c 'go say speak.py foreign "$@" || { echo "FAILED $2"; rm -f "$6/$2"-*; }' _
  lap spoken; du -sh out/* ;;
joined) # joined <copies>: "hey" and "autark" of real people, cut out of YODAS and joined. autark.txt: part, archive and id of every recording with "autark" in its caption
  space; venv ear sherpa-onnx numpy scipy soundfile; mkdir -p found
  parakeet
  tr -d '\r' < "$HERE/autark.txt" > autark.txt
  one() { d=$(mktemp -d "$W/down/t.XXXX"); Y=https://huggingface.co/datasets/espnet/yodas/resolve/main/data/$1
    get "$Y/audio/$2.tar.gz" -o "$d/a.tar.gz"; get "$Y/text/$2.txt" -o "$d/c.txt"; go ear joined.py find "$W/autark.txt" "$1" "$2" "$d/a.tar.gz" "$d/c.txt" "$W/found"; rm -r "$d"; }; export -f one
  cut -d' ' -f1,2 autark.txt | sort -u | xargs -P 6 -L 1 bash -c 'set -e; one "$@" || echo "FAILED $*"' _; lap found
  go ear joined.py join "$W/parakeet" "$W/found" "$W/out/train" "$2"; lap joined; ls -la out/train ;;
clean) # clean <artifact of dry clips>...: their lists without the calls nobody would understand. The sound stays in the artifact it came in
  shift; space; venv ear sherpa-onnx numpy scipy soundfile
  parakeet
  mkdir -p dry one judged; for a in "$@"; do bring "$a" dry; done; rm -f dry/*/*-mls*; ears; lap fetched
  sift() { mkdir "one/$1"; ln -s "$W/dry/train/$1.pcm" "$W/dry/train/$1.npy" "one/$1/"; go ear others.py read "$W/parakeet" "$W/one/$1" 1000000 1 | tail -3
    ear words < "one/$1/$1.txt" > "judged/$1.tsv"; go ear others.py keep "$W/dry/train" "$1" "$W/judged/$1.tsv" "$W/out/train"; cp "one/$1/$1.txt" out/train/; }; export -f sift
  find dry/train -name '*-yes.npy' -printf '%s %f\n' | sort -rn | cut -d' ' -f2 | sed 's/\.npy$//' | xargs -P 4 -I{} bash -c 'set -e; sift {}'; lap read; ls -la out/train ;;
pocket) # pocket <which round> <clips of each of four>: Pocket TTS, for the training, German
  space; venv pocket --extra-index-url https://download.pytorch.org/whl/cpu torch 'pocket-tts==4.0.1' 'tokenizers<1' numpy scipy; lap engine there
  go pocket speak.py pocket warm 2 "$W/warm" # fetches the model once
  for i in 1 2 3 4; do echo "de-pocket_$2$i $3 $W/out/train"; done | xargs -P 4 -L 1 bash -c 'set -e; go pocket speak.py pocket "$@"' _
  lap spoken; du -sh out/* ;;
turn) # turn <lang> <which part of Common Voice's train people> <people> <clips of each voice> <seconds> [marvin | from <artifact>]: clips in real people's voices
  L=$2; say
  venv turn --extra-index-url https://download.pytorch.org/whl/cpu torch librosa soundfile scipy numpy
  turn/bin/pip -q install --no-deps git+https://github.com/myshell-ai/OpenVoice@74a1d147b17a8c3092dd5430504bd83ef6c7eb23
  mkdir -p down/turn down/cv
  for f in config.json checkpoint.pth; do get "$HF/myshell-ai/OpenVoiceV2/resolve/main/converter/$f" -o "down/turn/$f"; done; sha256sum down/turn/*
  C=$HF/datasets/fsicoli/common_voice_17_0/resolve/main
  get "$C/transcript/$L/train.tsv" -o down/cv/t.tsv; get "$C/audio/$L/train/${L}_train_$3.tar" -o down/cv/a.tar; lap people there
  go turn speak.py people "$W/down/cv/t.tsv" "$W/down/cv/a.tar" "$W/people" "$4"; rm down/cv/a.tar; lap people chosen
  go say split.py piper train "$L" > list; : > jobs
  case $L in de) these='de-thorsten de-thorsten de-eva de-ramona' ;; en) these='en-libritts en-libritts en-vctk en-vctk' ;; esac
  if [ "${7:-}" = from ]; then # clips another stage has spoken
    fetch "$8" given; mv given/train dry; for f in dry/"$L"-*-yes.npy; do echo "- $(basename "$f" -yes.npy)" >> jobs; done
  else
    i=0; for name in $these; do i=$((i + 1)); read -r _ url first last < <(grep "^$name " list); [ -d "down/voices/$name" ] || voice "$name" "$url"; echo "$W/down/voices/$name ${name}_t$3$i $first $last $5 $W/dry ${7:-autark}" >> jobs; done
    xargs -P 4 -L 1 bash -c 'set -e; go say speak.py piper "$@"' _ < jobs
  fi; lap spoken
  awk '{ print $2 }' jobs | xargs -P 4 -I{} bash -c 'set -e; go turn speak.py turn "$W/down/turn" "$W/people" "$W/dry" {} 9 "$W/out/train" '"$6"
  mkdir -p out/hear; cp people/high-0000.wav people/low-0000.wav out/hear/; lap turned; du -sh out/* ;;
others) # others <supertonic|kokoro|chatterbox> <lang> [<people> <seconds>] [marvin]: the test's voices, and what a recognizer reads in their clips
  space; K=$2; L=$3; venv ear sherpa-onnx numpy scipy soundfile
  S=https://github.com/k2-fsa/sherpa-onnx/releases/download
  parakeet
  case $K in
  supertonic) model $S/tts-models/sherpa-onnx-supertonic-3-tts-int8-2026-05-11 82fa96f91c4ef8abaae3a14a3f4153facf88bed821d1f7331cec2700f432c427 engine ;;
  kokoro) model $S/tts-models/kokoro-multi-lang-v1_0 60703707bc05ccd48d60e1eb723f38b07d6e474795a0b6a588d7220400e0f7a4 engine ;;
  chatterbox)
    sudo apt-get update -qq; sudo apt-get install -y -qq ffmpeg libsndfile1 > /dev/null
    venv box --extra-index-url https://download.pytorch.org/whl/cpu chatterbox-tts soundfile scipy 'setuptools<81'
    C=$HF/datasets/fsicoli/common_voice_17_0/resolve/main; mkdir -p down/cv
    these=$L; [ "$L" != xx ] || these='zh-CN hi ar tr fr ru es vi ja it pt fa'; mkdir -p people # xx: so many people of each language
    for l in $these; do
      get "$C/transcript/$l/test.tsv" -o down/cv/t.tsv; get "$C/audio/$l/test/${l}_test_0.tar" -o down/cv/a.tar
      go ear speak.py people "$W/down/cv/t.tsv" "$W/down/cv/a.tar" "$W/some" "$4"; rm down/cv/a.tar
      for f in some/*.wav; do b=${f##*/}; mv "$f" "people/${b%%-*}-$l-${b##*-}"; done; rmdir some
    done; ls people | wc -l ;;
  esac; lap engine there
  if [ $K = chatterbox ]; then go box others.py chatterbox "$W/people" "$L" "$W/out" "$5"; else go ear others.py $K "$W/engine" "$L" "$W/out" "${4:-autark}" 2>&1 | tee spoken.txt; fi; lap spoken
  if grep -sE 'OOV|Skip unknown' spoken.txt | sed 's/.*\(OOV\|Skip\)/\1/' | sort | uniq -c | grep .; then echo 'the engine left words out'; exit 1; fi
  go ear others.py read "$W/parakeet" "$W/out"; go ear others.py sure "$W/out"; ears; share out; lap read; ls -la out ;;
real) # real: a word that real people recorded, one clip a person, from Speech Commands (CC BY 4.0)
  space; venv ear numpy scipy soundfile; mkdir -p down/sc
  get https://storage.googleapis.com/download.tensorflow.org/data/speech_commands_v0.02.tar.gz -o down/sc/s.tar.gz
  echo "6b74f3901214cb2c2934e98196829835  down/sc/s.tar.gz" | md5sum -c -; go ear others.py real "$W/down/sc/s.tar.gz" "$W/out"; ls -la out ;;
old) # old: the calls of the measurement before this one, made by its own unchanged script and words
  space; say; say/bin/pip -q install soundfile; O=$W/before; mkdir -p "$O" down/{musan,vf} sets people out/old
  git -C "$REPO" fetch -q --depth 1 origin ci/hey-autark-ear-1; git -C "$REPO" archive FETCH_HEAD apps/android/hotword .github/ear | tar -x -C "$O"
  P="say/bin/python -I $O/.github/ear/prep.py"; F=$HF/datasets/google/fleurs/resolve/main/data
  for l in de:de_de en:en_us; do get "$F/${l#*:}/audio/dev.tar.gz" -o "down/vf/${l%:*}.tgz"; $P fleurs people "${l%:*}" 100 < "down/vf/${l%:*}.tgz"; done
  slr 17/musan.tar.gz down/musan/m.tar.gz; $P musan sets 0 < down/musan/m.tar.gz; rm down/musan/m.tar.gz; lap sound there
  for v in kerstin:de/de_DE/kerstin/medium/de_DE-kerstin-medium:de vctk:en/en_GB/vctk/medium/en_GB-vctk-medium:en libritts:en/en_US/libritts/high/en_US-libritts-high:en; do
    IFS=: read -r n url l <<< "$v"; voice "$n" "$HF/rhasspy/piper-voices/resolve/main/$url"
    say/bin/python -I "$O/.github/ear/voices.py" "$O/apps/android/hotword" "$W/down/voices/$n" "$n" 150 "$W/out/old" "$W/people/$l.raw" "$W/sets/music.raw"
  done; ls out/old | wc -l; du -sh out ;;
reads) # reads <most of each set> <artifact of voices or turn>...: what the recognizer understands of training clips
  MOST=$2; shift 2; space; venv ear sherpa-onnx numpy scipy soundfile
  parakeet
  mkdir -p dry; for a in "$@"; do fetch "$a" dry; done; ears
  go ear others.py read "$W/parakeet" "$W/dry/train" "$MOST"; share dry/train; cp dry/train/*.txt out/ ;;
ground) ground "$2" "$W/out"; lap ground made; ls -la out out/said ;; # ground <choose|final>: what stands around the calls of that part, once for all pieces of a measurement
cpu) # cpu <name>=<artifact of train>[,...] <artifact of ground>: seconds for an hour of sound, every net on this one machine
  ears; nets "$2"; fetch "$3" ground; machine; seconds ;;
paired) # paired <units, commas between>: proof1 again, all four listens on one runner with one set of inputs
  proof_units=$2
  fetch cpu-proof1 cpu-proof1; [ -s cpu-proof1/cpu.txt ]
  set -- listen choose both 60 2 wide=wide1 limits-proof1-1 1/1 others-supertonic-de others-supertonic-en try:others-supertonic-xx ground:ground-choose-proof1
  ;&
limits|listen|measure)
  # limits <choose> <de|en|both> <most calls of a voice set> <hours of each archive> <name>=<artifact of train>[,...] <units>...        the least limits at which these nets react wrongly no more often than today's
  # listen <choose|final> <de|en|both> <most> <hours> <nets> <artifacts with their limits, + between> <k/n> <units>...                 what each net hears at them: every n-th call, every n-th long sound
  # measure <choose|final> <de|en|both> <most> <hours> <nets> <artifacts with their limits, or -> <units>...                          both and the count in one job
  # Units: artifacts of others, and ground:<artifact of ground>; without that the job makes its own. Each net also as INT8, <name>.8. cut.py writes the lines
  WHAT=$1; PART=$2; L=$3; MOST=$4; H=$5; NEW=$6; shift 6; LIMITS=-; PIECE=1/1
  [ $WHAT = limits ] || { LIMITS=$1; shift; }
  [ $WHAT != listen ] || { PIECE=$1; shift; }
  [ "$L" != both ] || L='de|en'
  READ=yes; case $NEW in *marvin*) READ=no ;; esac # the text check knows only the app's own name
  [ $WHAT != limits ] || READ=no
  space > /dev/null 2>&1 &
  venv ear sherpa-onnx==2.0.4 sherpa-onnx-core==2.0.4 numpy==2.5.5 scipy==1.18.1 soundfile==0.14.0 pyarrow==27.0.0 > venv.log 2>&1 & A=$! # the versions of the proof on one machine
  B=; if [ $READ = yes ]; then parakeet > model.log 2>&1 & B=$!; fi
  machine; ears; nets "$NEW"; lap nets there
  mkdir -p said hours work/hits
  for a in "$@"; do case $a in ground:*) fetch "${a#ground:}" ground ;; *) bring "$a" "said/${a#try:}" ;; esac; done; find said -mindepth 1 -type d -empty -delete; lap fetched
  wait $A || { cat venv.log; exit 1; }; cat venv.log
  [ -z "$B" ] || wait $B || { cat model.log; exit 1; }; lap tools there
  { java -version 2>&1; ear/bin/python -V; ear/bin/python -I -m pip freeze; sha256sum nets/*.bin; } > out/runtime.txt # what this job measured with
  [ -d ground ] || { ground "$PART" "$W/ground"; lap ground made; }
  case $L in *de*) for f in ground/said/*-near.npy; do n=$(basename "$f" -near.npy); mkdir "said/$n"; cp ground/said/"$n"-near.* "said/$n/"; done ;; esac
  { go ear split.py talk "$PART" | grep -E -- "-($L)-"; case $L in en) ;; *) echo "$PART-music -" ;; esac; } > sounds
  cuts=("$PIECE")
  if [ -n "${proof_units:-}" ]; then
    cuts=(1/1 1/3 2/3 3/3)
    fetch "$LIMITS" "before/$LIMITS"
    { cat out/machine.txt; java -version 2>&1; ear/bin/python -V; ear/bin/python -I -m pip freeze; sha256sum parakeet/* nets/*.bin before/*/*.tops before/*/limits.tsv; } | tee runtime.txt
  fi
  for PIECE in "${cuts[@]}"; do
  lap "part $PIECE"
  awk -v k="${PIECE%/*}" -v n="${PIECE#*/}" 'NR % n == k % n' sounds > mine; cat mine
  if [ -d proof-hours ]; then
    while read -r s _; do ln -s "$W/proof-hours/$s.raw" "hours/$s.raw"; done < mine
  else
    awk -v h="$H" -v to="$W/hours" '$2 != "-" { print $0, h, to "/" $1 ".raw" }' mine | xargs -r -P 3 -L 1 bash -c 'set -e; one "$@"' _
    if grep -q ' -$' mine; then ln -s "$W/ground/music-$PART.pcm" "hours/$PART-music.raw"; fi
  fi; lap hours there
  find said -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | sort | xargs -P 4 -I{} bash -c 'set -e; go ear measure.py calls "$W/said/{}" "$W/ground" '"$PART"' "$W/work" '"$MOST $PIECE"
  { for d in said/*/; do printf '%s\t%s\n' "$(basename "$d")" "$PIECE"; done; awk '{ print $1 "\t1/1" }' mine; } > out/units.tsv; lap calls made
  [ $WHAT != measure ] || seconds
  if [ "$LIMITS" = - ]; then
    printf '%s\n' "${eights[@]}" | xargs -P 4 -I{} bash -c 'set -e; LEARN="$W/nets/{}.tops" ear scores "$W/nets/{}.bin" "$W/work/clips" 0.99 > /dev/null; echo "{}: $(tr "\n" " " < "$W/nets/{}.tops")"'
    for n in "${plain[@]}" "${eights[@]}"; do mkdir -p "work/scores/$n"; for f in hours/*.raw; do echo "$n $(basename "$f" .raw)"; done; done > jobs
    xargs -P 4 -L 1 bash -c 'set -e; ear scores "$W/nets/$0.bin" "$W/hours/$1.raw" 0.2 > "$W/work/scores/$0/set-$1.tsv"' < jobs
    go ear measure.py limits "$W/work" 0.85 0.70 | tee out/limits.txt; lap limits chosen
  else
    for a in ${LIMITS//+/ }; do [ -n "${proof_units:-}" ] || fetch "$a" "before/$a"; cp "before/$a"/*.tops nets/; done
    cat before/*/limits.tsv | sort -u | while IFS=$'\t' read -r n name value; do [ ! -s "nets/$n.bin" ] || printf '%s\t%s\t%s\n' "$n" "$name" "$value"; done > work/limits.tsv # the nets of this test only
  fi
  cat work/limits.tsv; for n in "${plain[@]}" "${eights[@]}"; do for k in lit locked; do [ "$(awk -F'\t' -v n="$n" -v k=$k '$1 == n && $2 == k' work/limits.tsv | wc -l)" = 1 ] || { echo "not one limit $k for $n"; exit 1; }; done; done
  cp work/limits.tsv nets/*.tops out/
  if [ $WHAT != limits ]; then
    while IFS=$'\t' read -r n name value; do
      go ear measure.py limit "$W/nets/$n.bin" "$W/nets/$n@$name-$value.bin" "$value" < /dev/null; mkdir -p "work/hits/$n@$name-$value"
      while read -r s _; do echo "$n@$name-$value $s"; done < mine; echo "$n@$name-$value clips"
    done < work/limits.tsv | awk '$2 == "clips" { last = last $0 "\n"; next } { print } END { printf "%s", last }' > jobs
    xargs -P 4 -L 1 bash -c 'set -e; h=$W/work/hits/$0
      if [ "$1" = clips ]; then ear clips "$W/nets/$0.bin" "$BACK" "$W/work/clips" > "$h/clips.tsv"
      else ear stream "$W/nets/$0.bin" "$BACK" 2500 "$W/hours/$1.raw" > "$h/set-$1.tsv"; fi' < jobs; lap listened
    judge; cp -r work/about out/; cp work/texts.tsv out/ # the texts too: a recount needs no second reading
    cat work/about/*.tsv | awk -F'\t' '$4 == "yes" && !was[$7]++ { print $7 "\t" $8 }' | ear words > out/clear.tsv
  fi
  if [ $WHAT = measure ]; then python3 -I "$HOT/go.py" tally.py count "$W/out" "$(cut -f1 out/units.tsv | paste -sd,)" "$W/out"; fi
  if [ -n "${proof_units:-}" ]; then
    # Keep only the input audio. Recreate calls, hits, transcripts and the check from scratch, even for the same clip.
    if [ "$PIECE" = 1/1 ]; then mv hours proof-hours; mv out whole
    else rm -r hours; mv out "part-${PIECE%/*}"; fi
    rm -rf work todo; mkdir -p hours work/hits out; machine
  fi
  done
  if [ -n "${proof_units:-}" ]; then
    mv runtime.txt out/; mkdir out/whole
    pieces=(part-1 part-2 part-3 cpu-proof1)
    tally() { python3 -I "$HOT/go.py" tally.py "$@"; }
    failed=0
    tally same whole "${pieces[@]}" 2>&1 | tee out/same.txt || failed=1
    tally count out/whole "$proof_units" whole cpu-proof1 || failed=1
    tally count out "$proof_units" "${pieces[@]}" || failed=1
    # Historical reference only: a different machine and a recognizer from before the pin.
    if fetch whole-proof1 previous; then
      tally same previous whole > out/previous-vs-whole.txt 2>&1 || echo "See previous-vs-whole.txt (diagnostic)"
      tally same previous "${pieces[@]}" > out/previous-vs-pieces.txt 2>&1 || echo "See previous-vs-pieces.txt (diagnostic)"
    fi
    [ "$failed" = 0 ] || exit 1
    set -- paired "$proof_units"
  fi ;;
count) # count <units, commas between> <artifacts of listen and cpu, + between>: the pieces of a measurement as one table
  for a in ${3//+/ }; do fetch "$a" "pieces/$a"; done; python3 -I "$HOT/go.py" tally.py count "$W/out" "$2" pieces/* ;;
same) # same <artifact of measure> <artifacts of listen and cpu, + between>: is every row the same, in one piece and in many
  fetch "$2" whole; for a in ${3//+/ }; do fetch "$a" "pieces/$a"; done; python3 -I "$HOT/go.py" tally.py same whole pieces/* | tee out/same.txt ;;
ways) # ways <calls of each way>: each way people say the call (ways.py), by the voices of the choice, and what a recognizer reads in the first of them
  space; say; go say split.py piper choose en > list; [ "$(wc -l < list)" = 1 ]; read -r name url first last < list; voice "$name" "$url"
  go say ways.py names | xargs -P 4 -I{} bash -c 'set -e; go say ways.py speak {} "$W/down/voices/'"$name"'" '"$first $last $2"' "$W/out"'; lap spoken
  venv ear sherpa-onnx numpy scipy soundfile
  parakeet
  go ear others.py read "$W/parakeet" "$W/out" 30; lap read; ls -la out ;;
heard) # heard <artifact of ways> <artifact of count for the choice>[,...] <its artifact of ground> <name>=<artifact of train>[,...] [<surroundings>]: misses of each way at the limits of that choice, beside the wrong ones an hour it counted. The names are those it had
  space; venv ear numpy==2.5.5 scipy==1.18.1 soundfile==0.14.0; mkdir -p said nets work/scores chosen
  fetch "$4" ground; fetch "$2" said; for a in ${3//,/ }; do fetch "$a" "chosen/$a"; done; lap fetched
  ears; cp "$REPO/apps/android/app/src/main/res/raw/hey_autark.bin" nets/old.bin
  for pair in ${5//,/ }; do bring "${pair#*=}" "trained/${pair%%=*}"; [ ! -s "trained/${pair%%=*}/hey_autark.bin" ] || cp "trained/${pair%%=*}/hey_autark.bin" "nets/${pair%%=*}.bin"; done
  go ear measure.py calls "$W/said" "$W/ground" choose "$W/work" 1000000 1/1 "${6:-quiet,room,tv10}"; lap calls made; rm -r ground
  ls nets | sed 's/\.bin$//' | xargs -P 4 -I{} bash -c 'set -e; ear scores "$W/nets/{}.bin" "$W/work/clips" 0.2 > "$W/work/scores/{}.tsv"'; lap listened
  go ear ways.py table "$W/work" "$W/out" chosen/*/results.json; cp -r work/about out/ ;;
alike) # alike <artifact of dry clips>...: how many clips of each set remain when of each group that is nearly the same to the net one is kept. One that is not there is left out
  shift; space; say; go say split.py piper train de > list; export OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 # four voices are compared side by side
  while read -r name url _; do case $name in de-thorsten|de-eva) voice "$name" "$url" ;; esac; done < list
  go say alike.py known "$W/down/voices/de-thorsten" "$W/down/voices/de-eva" "$W/out"; lap limits set
  for a in "$@"; do
    if ! fetch "$a" dry; then echo "LEFT OUT $a"; rm -rf dry; continue; fi
    rm -f dry/*/*-mls*; go say alike.py count "$W/dry" "$W/out" "$a"; rm -r dry; lap "$a"
  done; go say alike.py table "$W/out" ;;
mix) # mix <copies> [loud] <artifact>...: as in train, but only the mixing, once for many trainings: they name what comes out (as:rows...) beside the talk-*, which is needed here too. loud: in rooms about as loud as the voice, as sets of their own
  space; shift; venv net numpy scipy soundfile; LOUD=; if [ "$2" = loud ]; then LOUD=loud; set -- "$1" "${@:3}"; fi; export LOUD
  blend "$@"; rm -f rows/train/train-* rows/choose/choose-*; mv rows/* out/; for part in train choose; do echo "$part: $(find "out/$part" -name '*.u8' | wc -l) sets"; done ;;
train) # train <steps> <wide> <back> <copies> <artifact, or word of train.py>...: rooms and noise over the clips, then the training. from= and teach= name artifacts of train.
  # A training that was cut goes on with its own line and on=<its artifact> behind it, under the same name, in a run of its own
  space; STEPS=$2; WIDE=$3; BACK=$4; COPIES=$5; shift 5
  venv net --extra-index-url https://download.pytorch.org/whl/cpu torch numpy scipy soundfile
  words=(); parts=()
  for a in "$@"; do case $a in
    from=*|teach=*) nets=; for n in $(echo "${a#*=}" | tr , ' '); do fetch "$n" "nets/$n"; nets+=",$W/nets/$n/hey_autark.bin.pt"; done; words+=("${a%%=*}=${nets#,}") ;;
    on=*) fetch "half:${a#*=}" before; cp before/train.txt out/; words+=("on=$W/before/hey_autark.bin.state") ;;
    *=*) words+=("$a") ;;
    *) parts+=("$a") ;;
  esac; done
  go net train.py check "$STEPS" "$WIDE" "$BACK" "${words[@]}"; blend "$COPIES" "${parts[@]}"
  # a job may last 355 minutes; a training that is not through after 325 ends here, and what it needs to go on is in its artifact
  code=0; END=${END:-19500}
  timeout -k 60 $((END - SECONDS)) bash -c 'go net train.py "$@"' _ "$W/rows/train" "$W/rows/choose" "$STEPS" "$W/out/hey_autark.bin" "$WIDE" "$BACK" 4 "${words[@]}" | tee -a out/train.txt || code=$?
  rm -f out/*.new; lap trained; ls -la out
  if [ $code != 0 ]; then
    [ -s out/hey_autark.bin.state ] || { echo "ENDED with $code and left nothing to go on from"; exit 1; }
    last=$(grep -oE "^(state kept after|goes on from) step [0-9]+ of [0-9]+" out/train.txt | tail -1)
    echo "HALF: ended with $code, ${last}. The same line with on=<this artifact> behind it goes on from there" > out/half
    echo "::warning title=Half a training::$(cat out/half)"
    [ $SECONDS -ge "$END" ]; exit # only the time limit is no fault
  fi ;;
still) # still <train|choose> [coughvid|<times>]: still sounds without the words (still.py). train: rows for a training; choose: rows of other people's, and the same as raw/ to count wrong hits an hour: 8 hours, or so many times that, each sound beginning with the same hours. coughvid: 2.3 GB more from Zenodo, which can take very long
  space; PART=$2; venv plain numpy scipy soundfile; go plain still.py try > try.txt || { cat try.txt; exit 1; }; lap tried
  sudo apt-get update -qq; sudo apt-get install -y -qq ffmpeg > /dev/null
  mkdir -p down/fsd down/wav down/cv pools; fetch base sound; rm -f sound/{talk,music}-*; lap base there
  Z=https://zenodo.org/records
  get "$Z/4060432/files/FSD50K.metadata.zip?download=1" -o down/fsd/meta.zip; get "$Z/4060432/files/FSD50K.ground_truth.zip?download=1" -o down/fsd/gt.zip
  printf '%s\n' 'b9ea0c829a411c1d42adb9da539ed237  down/fsd/meta.zip' 'ca27382c195e37d2269c4c866dd73485  down/fsd/gt.zip' | md5sum -c -
  go plain still.py list "$PART" "$W/down/fsd/meta.zip" "$W/down/fsd/gt.zip" "$W/out/fsd50k-$PART.tsv" > down/fsd.curl
  (cd down/wav && curl -sSfL --parallel --parallel-max 12 --retry 8 --retry-all-errors -K ../fsd.curl) || echo "some of FSD50K did not come"
  go plain still.py fsd "$PART" "$W/out/fsd50k-$PART.tsv" "$W/down/wav" "$W/pools"; rm -r down/wav; lap fsd there
  export C=https://raw.githubusercontent.com/iiscleap/Coswara-Data/4942c97e31de7180a93d17f2e7530a9c543cfd50 PART
  get "$C/combined_data.csv" -o down/people.csv
  one() { for s in $(echo {a..z} | tr ' ' '\n' | head -"$2"); do get "$C/$1/$1.tar.gz.a$s"; done | tee >(sha256sum | sed "s/-/coswara $1.tar.gz/" >> "$W/out/sums-$PART.txt") | go plain still.py coswara "$PART" "$W/down/people.csv" "$1" "$W/pools"; }; export -f one
  case $PART in train) printf '%s\n' '20200415 9' '20200416 11' '20200417 10' '20200502 9' ;; choose) printf '%s\n' '20210406 4' '20210507 3' '20210618 4' '20210816 4' ;; esac | xargs -P 4 -L 1 bash -c 'set -eo pipefail; one "$@"' _; lap coswara there
  if [ "$PART" = train ]; then
    if [ "${3:-}" != coughvid ]; then echo "without coughvid"; elif get --max-time 2400 "$Z/7024894/files/public_dataset_v3.zip?download=1" -o down/cv/c.zip && echo '7c6cdf184748a2600538c331ba0ba718  down/cv/c.zip' | md5sum -c -; then go plain still.py coughvid "$W/down/cv/c.zip" "$W/pools"; else echo "LEFT OUT coughvid"; fi; rm -f down/cv/c.zip; lap coughvid there
    for k in breath:4 handling:2 hiss:3 cough:2 room:2 event:2; do for ((i = 1; i <= ${k#*:}; i++)); do echo "${k%:*} $i"; done; done |
      xargs -P 4 -L 1 bash -c 'set -e; go plain still.py train "$W/pools" "$W/sound" "$1" "$2" 3400 "$W/out/train"' _
  else
    # more than the 8 hours: one kind after the other, because still.py holds all of a kind in memory
    awk -v t="${3:-1}" '{ print $1, $2 * t }' <<< $'breath 2\nhiss 1.5\nhandling 1.5\nroom 1\ncough 1\nevent 1' | xargs -P "$([ -n "${3:-}" ] && echo 1 || echo 4)" -L 1 bash -c 'set -e; go plain still.py choose "$W/pools" "$W/sound" "$1" "$2" "$W/out"' _
  fi; lap made; du -sh out/*; ls -la out/* ;;
quiet) # quiet <artifact of still choose> [<name>=<artifact of train>...] [tops:<artifacts of limits or measure, + between>]: wrong hits an hour on still sounds, of the net in the app on main and of others, by the app's own Java on main. With tops: each of the others also as INT8, <name>.8, at the sizes that choice found for it (the names have to be the same)
  space; venv plain numpy scipy; shift; fetch "$1" given; shift; mkdir -p nets scores main
  git -C "$REPO" fetch -q origin main; git -C "$REPO" archive FETCH_HEAD apps/android/app/src/main apps/android/hotword/Ear.java | tar -x -C main
  # main's Ear.java still calls words() as it was before WakeCheck became an object; the scores do not use it
  sed -i 's/WakeCheck\.words(first,/new WakeCheck().words(first,/' main/apps/android/hotword/Ear.java
  java=main/apps/android/app/src/main/java; own=com/teydralab/autark/android/phoneuse
  javac -encoding UTF-8 -d classes -sourcepath "$java" main/apps/android/hotword/Ear.java
  python3 -I "$HERE/eight.py" "$java/$own/WordEar.java" "$W/eight/$own/WordEar.java"
  javac -encoding UTF-8 -d classes8 -sourcepath "eight:$java" main/apps/android/hotword/Ear.java
  cp main/apps/android/app/src/main/res/raw/hey_autark.bin nets/today.bin; sha256sum nets/today.bin
  tops=; for pair in "$@"; do case $pair in tops:*) tops=${pair#tops:} ;; *) fetch "${pair#*=}" "trained/${pair%%=*}"; cp "trained/${pair%%=*}/hey_autark.bin" "nets/${pair%%=*}.bin" ;; esac; done
  if [ -n "$tops" ]; then
    for a in ${tops//+/ }; do fetch "$a" "before/$a"; cp "before/$a"/*.tops nets/; done
    for d in trained/*/; do n=$(basename "$d"); [ -s "nets/$n.8.tops" ] || { echo "$tops: no INT8 sizes for $n"; exit 1; }; cp "nets/$n.bin" "nets/$n.8.bin"; done
  fi
  for n in nets/*.bin; do n=$(basename "$n" .bin); mkdir -p "scores/$n"; for f in given/raw/*.raw; do echo "$n $(basename "$f" .raw)"; done; done |
    xargs -P 4 -L 1 bash -c 'set -e; how=(-cp "$W/classes"); case $1 in *.8) how=(-cp "$W/classes8" "-Dtops=$W/nets/$1.tops") ;; esac
      java -Xmx1g "${how[@]}" com.teydralab.autark.android.phoneuse.Ear scores "$W/nets/$1.bin" "$W/given/raw/$2.raw" 0.3 > "$W/scores/$1/$2.tsv"' _; lap listened
  go plain still.py count "$W/scores" "$W/given/raw" | tee out/count.txt; cp -r scores out/
  if [ -n "$tops" ]; then python3 -I "$HERE/keep.py" "$W/scores" "$W/given/raw" "$W/out/keep" "$W"/before/*/limits.tsv; lap kept; fi ;; # out/keep: what each net took for the words, as clips
*) echo "no stage $1"; exit 2 ;;
esac
echo "$*" > "$W/out/done"
