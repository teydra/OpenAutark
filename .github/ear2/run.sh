#!/usr/bin/env bash
# The stages of the second ear (throwaway, ci/hey-autark-ear2-*): run.sh <stage> [arguments], one job each. What a stage makes
# for others goes to $W/out and becomes the artifact named after it, spaces as "-", or as its last word as:<name> says; a file
# "done" in it says it is whole.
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
fetch() { # fetch <artifact> <folder>: the newest whole one that my own branches made
  local id
  for id in $(gh api "repos/$GITHUB_REPOSITORY/actions/artifacts?name=$1&per_page=20" --jq '.artifacts[] | select(.expired | not) | select(.workflow_run.head_branch | startswith("ci/hey-autark-ear2-")) | select(.workflow_run.head_repository_id == .workflow_run.repository_id) | .id'); do
    mkdir -p "$2"; gh api "repos/$GITHUB_REPOSITORY/actions/artifacts/$id/zip" > down/a.zip
    if unzip -l down/a.zip | grep -q ' done$'; then unzip -qo down/a.zip -d "$2" || return 1; rm down/a.zip "$2/done"; echo "$1: artifact $id"; return; fi
  done
  echo "no whole artifact $1"; return 1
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
blend() { # blend <copies> <artifact>...: rows/ for a training. talk-* and rows* are rows already; over all others come rooms and noise. A clean* comes last: its lists replace the full ones
  local copies=$1 a c part; shift
  mkdir -p dry/{train,choose} rows/{train,choose} sound
  for a in "$@"; do case ${a#try:} in talk-*|rows*) ;; *) fetch base sound; break ;; esac; done
  for a in "$@"; do case ${a#try:} in talk-*) bring "$a" sound ;; rows*) bring "$a" rows ;; others-*) bring "$a" dry/choose ;; *) bring "$a" dry ;; esac; done; rm -f dry/*/*-mls*; lap fetched
  for part in train choose; do
    find sound -maxdepth 1 \( -name "$part-*.u8" -o -name "$part-*.npy" \) -exec mv -t "rows/$part" {} +
    c=$copies; [ $part = train ] || c=2
    # a list whose sound was left out ("try:") is no set
    find "dry/$part" -name '*.npy' -printf '%s %f\n' | sort -rn | cut -d' ' -f2 | sed 's/\.npy$//' | xargs -P 4 -I{} bash -c 'set -e; [ -s "$W/dry/'$part'/{}.pcm" ] || { echo "no sound for {}"; exit 0; }
      go net sounds.py mix "$W/dry/'$part'" "$W/sound" '$part' {} '"$c"' "$W/rows/'$part'"'
  done; lap mixed; du -sh rows/* dry sound; rm -r dry sound
}
ears() { # the app's own Java, as the function ear, and what its text check says of read texts
  javac -encoding UTF-8 -d "$W/classes" -sourcepath "$REPO/apps/android/app/src/main/java" "$HOT/Ear.java"
  python3 -I "$HERE/eight.py" "$REPO/apps/android/app/src/main/java/com/teydralab/autark/android/phoneuse/WordEar.java" "$W/eight/com/teydralab/autark/android/phoneuse/WordEar.java"
  javac -encoding UTF-8 -d "$W/classes8" -sourcepath "$W/eight:$REPO/apps/android/app/src/main/java" "$HOT/Ear.java"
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
voices) # voices <de|en|de,en> <percent of the full count> [marvin | short,hurried,slow]: Piper's voices, for the training and for the choice. short ("Hey 'tark" in one breath), hurried and slow are for the training only; the sets of each count together as one more voice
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
  model https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8 a2bc508667e1016024d4a335627c1f3d866a0b9e70a2279fed299b18e756e3d1 parakeet
  tr -d '\r' < "$HERE/autark.txt" > autark.txt
  one() { d=$(mktemp -d "$W/down/t.XXXX"); Y=https://huggingface.co/datasets/espnet/yodas/resolve/main/data/$1
    get "$Y/audio/$2.tar.gz" -o "$d/a.tar.gz"; get "$Y/text/$2.txt" -o "$d/c.txt"; go ear joined.py find "$W/autark.txt" "$1" "$2" "$d/a.tar.gz" "$d/c.txt" "$W/found"; rm -r "$d"; }; export -f one
  cut -d' ' -f1,2 autark.txt | sort -u | xargs -P 6 -L 1 bash -c 'set -e; one "$@" || echo "FAILED $*"' _; lap found
  go ear joined.py join "$W/parakeet" "$W/found" "$W/out/train" "$2"; lap joined; ls -la out/train ;;
clean) # clean <artifact of dry clips>...: their lists without the calls nobody would understand. The sound stays in the artifact it came in
  shift; space; venv ear sherpa-onnx numpy scipy soundfile
  model https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8 a2bc508667e1016024d4a335627c1f3d866a0b9e70a2279fed299b18e756e3d1 parakeet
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
  model $S/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8 a2bc508667e1016024d4a335627c1f3d866a0b9e70a2279fed299b18e756e3d1 parakeet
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
  if [ $K = chatterbox ]; then go box others.py chatterbox "$W/people" "$L" "$W/out" "$5"; else go ear others.py $K "$W/engine" "$L" "$W/out" "${4:-autark}"; fi; lap spoken
  go ear others.py read "$W/parakeet" "$W/out"; ears; share out; lap read; ls -la out ;;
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
  model https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8 a2bc508667e1016024d4a335627c1f3d866a0b9e70a2279fed299b18e756e3d1 parakeet
  mkdir -p dry; for a in "$@"; do fetch "$a" dry; done; ears
  go ear others.py read "$W/parakeet" "$W/dry/train" "$MOST"; share dry/train; cp dry/train/*.txt out/ ;;
measure) # measure <choose|final> <de|en|both> <most calls of a voice set> <hours of each archive> <name>=<artifact of train>[,...] <artifact with the limits, or -> <artifact of others>...; each net also as INT8, <name>.8
  space; PART=$2; L=$3; MOST=$4; H=$5; NEW=$6; LIMITS=$7; shift 7; [ "$L" != both ] || L='de|en'
  venv ear sherpa-onnx numpy scipy soundfile pyarrow
  model https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8 a2bc508667e1016024d4a335627c1f3d866a0b9e70a2279fed299b18e756e3d1 parakeet
  fetch base sound; mkdir -p said hours nets work/hits; for a in "$@"; do bring "$a" said; done; lap fetched
  ears
  BACK=$(grep -oP 'BACK_MS = \K[0-9_]+' "$REPO/apps/android/app/src/main/java/com/teydralab/autark/android/phoneuse/Hotword.java" | tr -d _); export BACK
  cp "$REPO/apps/android/app/src/main/res/raw/hey_autark.bin" nets/old.bin; plain=(old); eights=()
  for pair in ${NEW//,/ }; do
    n=${pair%%=*}; bring "${pair#*=}" "trained/$n"; [ -s "trained/$n/hey_autark.bin" ] || continue; cp "trained/$n/hey_autark.bin" "nets/$n.bin"; cp "nets/$n.bin" "nets/$n.8.bin"; plain+=("$n"); eights+=("$n.8")
  done; for n in "${plain[@]}" "${eights[@]}"; do mkdir -p "work/scores/$n"; done
  { head -c 1920000 /dev/zero; tail -c +45 "$REPO/apps/android/test/phoneuse/hotword/kerstin-1.wav"; head -c 160000 /dev/zero; } > known.raw # a minute of silence, a call
  for n in "${plain[@]}"; do ear stream nets/$n.bin "$BACK" 2500 known.raw "$W/takes/known-$n" > known-$n.tsv; echo "known clip, $n: $(awk '$1 == "raw" { printf "%.2f s ", $2 / 16000 }' known-$n.tsv)"; done
  [ "$(grep -c '^raw' known-old.tsv)" = 1 ]; if awk '$1 == "raw" && $2 <= 960000' known-*.tsv | grep .; then echo "heard something in silence"; exit 1; fi
  one() { d=$(mktemp -d "$W/down/t.XXXX"); f=$d/$(basename "$2"); get "$2" -o "$f"; go ear measure.py hours "$f" "$W/hours/$1.raw" "$3"; rm "$f"; }; export -f one
  go ear split.py talk "$PART" | grep -E -- "-($L)-" | awk -v h="$H" '{ print $0, h }' | xargs -P 3 -L 1 bash -c 'set -e; one "$@"' _
  for f in hours/*.raw; do ln -s "$W/$f" "sound/talk-$(basename "$f" .raw).pcm"; done
  case $L in en) ;; *) ln -s "$W/sound/music-$PART.pcm" "hours/$PART-music.raw" ;; esac; lap hours there
  go ear measure.py calls "$W/said" "$W/sound" "$PART" "$W/work" "$MOST"; lap calls made
  for n in "${plain[@]}"; do for i in 1 2 3; do echo "cpu $n $(ear cpu nets/$n.bin "$(ls hours/*.raw | head -1)")"; done; done | tee out/cpu.txt
  if [ "$LIMITS" = - ]; then
    printf '%s\n' "${eights[@]}" | xargs -P 4 -I{} bash -c 'set -e; LEARN="$W/nets/{}.tops" ear scores "$W/nets/{}.bin" "$W/work/clips" 0.99 > /dev/null; echo "{}: $(tr "\n" " " < "$W/nets/{}.tops")"'
    for n in "${plain[@]}" "${eights[@]}"; do for f in hours/*.raw; do echo "$n $(basename "$f" .raw)"; done; done | xargs -P 4 -L 1 bash -c 'set -e; ear scores "$W/nets/$0.bin" "$W/hours/$1.raw" 0.2 > "$W/work/scores/$0/set-$1.tsv"'
    go ear measure.py limits "$W/work" 0.85 0.70 | tee out/limits.txt; lap limits chosen
  else fetch "$LIMITS" before; cp before/*.tops nets/; while IFS=$'\t' read -r n name value; do [ ! -s "nets/$n.bin" ] || printf '%s\t%s\t%s\n' "$n" "$name" "$value"; done < before/limits.tsv > work/limits.tsv; cat work/limits.tsv; fi # the nets of this test only
  cp work/limits.tsv nets/*.tops out/
  while read -r n name value; do
    go ear measure.py limit "$W/nets/$n.bin" "$W/nets/$n@$name-$value.bin" "$value"; mkdir -p "work/hits/$n@$name-$value"
    echo "$n@$name-$value clips"; for f in hours/*.raw; do echo "$n@$name-$value $(basename "$f" .raw)"; done
  done < work/limits.tsv | xargs -P 4 -L 1 bash -c 'set -e; h=$W/work/hits/$0
    if [ "$1" = clips ]; then ear clips "$W/nets/$0.bin" "$BACK" "$W/work/clips" "$W/takes/$0/clips" > "$h/clips.tsv"
    else ear stream "$W/nets/$0.bin" "$BACK" 2500 "$W/hours/$1.raw" "$W/takes/$0/$1" > "$h/set-$1.tsv"; fi'; lap listened
  case $NEW in *marvin*) : > work/texts.tsv ;; *) go ear measure.py read "$W/parakeet" "$W/work" ;; esac; ear words < work/texts.tsv > work/judged.tsv
  awk -F'\t' '!was[$7]++ { print $7 "\t" $8 }' work/clips.tsv | ear words > work/clear.tsv; lap read
  go ear measure.py count "$W/work" "$W/out"; cp work/{texts,clear,clips}.tsv out/; cp -r work/hits out/ ;;
mix) # mix <copies> <artifact>...: as in train, but only the mixing, once for many trainings: they name what comes out (as:rows...) beside the talk-*, which is needed here too
  space; shift; venv net numpy scipy soundfile
  blend "$@"; rm -f rows/train/train-* rows/choose/choose-*; mv rows/* out/; for part in train choose; do echo "$part: $(find "out/$part" -name '*.u8' | wc -l) sets"; done ;;
train) # train <steps> <wide> <back> <copies> <artifact, or word of train.py>...: rooms and noise over the clips, then the training. from= and teach= name artifacts of train
  space; STEPS=$2; WIDE=$3; BACK=$4; COPIES=$5; shift 5
  venv net --extra-index-url https://download.pytorch.org/whl/cpu torch numpy scipy soundfile
  words=(); parts=()
  for a in "$@"; do case $a in
    from=*|teach=*) nets=; for n in $(echo "${a#*=}" | tr , ' '); do fetch "$n" "nets/$n"; nets+=",$W/nets/$n/hey_autark.bin.pt"; done; words+=("${a%%=*}=${nets#,}") ;;
    *=*) words+=("$a") ;;
    *) parts+=("$a") ;;
  esac; done
  go net train.py check "${words[@]}"; blend "$COPIES" "${parts[@]}"
  # a job may last 355 minutes; a training that is not through after 325 ends, and its best net so far counts
  timeout -k 60 $((19500 - SECONDS)) bash -c 'go net train.py "$@"' _ "$W/rows/train" "$W/rows/choose" "$STEPS" "$W/out/hey_autark.bin" "$WIDE" "$BACK" 4 "${words[@]}" | tee out/train.txt || { echo "ENDED EARLY"; [ -s out/hey_autark.bin ]; }
  lap trained; ls -la out ;;
still) # still <train|choose> [coughvid]: still sounds without the words (still.py). train: rows for a training; choose: rows of other people's, and the same as raw/ to count wrong hits an hour. coughvid: 2.3 GB more from Zenodo, which can take very long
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
    printf '%s\n' 'breath 2' 'hiss 1.5' 'handling 1.5' 'room 1' 'cough 1' 'event 1' | xargs -P 4 -L 1 bash -c 'set -e; go plain still.py choose "$W/pools" "$W/sound" "$1" "$2" "$W/out"' _
  fi; lap made; du -sh out/*; ls -la out/* ;;
quiet) # quiet <artifact of still choose> [<name>=<artifact of train>...]: wrong hits an hour on still sounds, of the net in the app on main and of others, by the app's own Java on main
  space; venv plain numpy scipy; shift; fetch "$1" given; shift; mkdir -p nets scores main
  git -C "$REPO" fetch -q --depth 1 origin main; git -C "$REPO" archive FETCH_HEAD apps/android/app/src/main apps/android/hotword/Ear.java | tar -x -C main
  # main's Ear.java still calls words() as it was before WakeCheck became an object; the scores do not use it
  sed -i 's/WakeCheck\.words(first,/new WakeCheck().words(first,/' main/apps/android/hotword/Ear.java
  javac -encoding UTF-8 -d classes -sourcepath main/apps/android/app/src/main/java main/apps/android/hotword/Ear.java
  cp main/apps/android/app/src/main/res/raw/hey_autark.bin nets/today.bin; sha256sum nets/today.bin
  for pair in "$@"; do fetch "${pair#*=}" "trained/${pair%%=*}"; cp "trained/${pair%%=*}/hey_autark.bin" "nets/${pair%%=*}.bin"; done
  for n in nets/*.bin; do n=$(basename "$n" .bin); mkdir -p "scores/$n"; for f in given/raw/*.raw; do echo "$n $(basename "$f" .raw)"; done; done |
    xargs -P 4 -L 1 bash -c 'set -e; java -Xmx1g -cp "$W/classes" com.teydralab.autark.android.phoneuse.Ear scores "$W/nets/$1.bin" "$W/given/raw/$2.raw" 0.3 > "$W/scores/$1/$2.tsv"' _; lap listened
  go plain still.py count "$W/scores" "$W/given/raw" | tee out/count.txt; cp -r scores out/ ;;
*) echo "no stage $1"; exit 2 ;;
esac
echo "$*" > "$W/out/done"
