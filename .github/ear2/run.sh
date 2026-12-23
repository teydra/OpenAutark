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
PARAKEET=(https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8 a2bc508667e1016024d4a335627c1f3d866a0b9e70a2279fed299b18e756e3d1)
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
  slr 28/rirs_noises.zip down/rooms/r.zip; lap rooms there
  go plain sounds.py rooms "$W/down/rooms/r.zip" "$W/out"; rm down/rooms/r.zip
  slr 17/musan.tar.gz down/musan/m.tar.gz; lap musan there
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
voices) # voices <lang> <percent of the full count> [marvin]: Piper's voices, for the training and for the choice
  say; L=$2; : > jobs
  for part in train choose; do
    go say split.py piper $part "$L" > list
    while read -r name url first last; do
      voice "$name" "$url"
      case $part-$name in
        choose-*) n=1500; pieces=1 ;; *-thorsten) n=5000; pieces=1 ;; *-mls) n=5000; pieces=4 ;; *-vctk) n=5000; pieces=2 ;; *-libritts) n=3000; pieces=4 ;; *) n=4000; pieces=1 ;;
      esac
      for ((i = 1; i <= pieces; i++)); do echo "$((n * $3 / 100)) $W/down/voices/$name ${name}_$i $first $last $((n * $3 / 100)) $W/out/$part ${4:-autark}" >> jobs; done
    done < list
  done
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
    fetch "$8" given; mv given/train dry; for f in dry/*-yes.npy; do echo "- $(basename "$f" -yes.npy)" >> jobs; done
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
  model https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8 a2bc508667e1016024d4a335627c1f3d866a0b9e70a2279fed299b18e756e3d1 parakeet
  mkdir -p dry; for a in "$@"; do fetch "$a" dry; done; ears
  go ear others.py read "$W/parakeet" "$W/dry/train" "$MOST"; share dry/train; cp dry/train/*.txt out/ ;;
ground) ground "$2" "$W/out"; lap ground made; ls -la out out/said ;; # ground <choose|final>: what stands around the calls of that part, once for all pieces of a measurement
cpu) # cpu <name>=<artifact of train>[,...] <artifact of ground>: seconds for an hour of sound, every net on this one machine
  ears; nets "$2"; fetch "$3" ground; machine; seconds ;;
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
  venv ear sherpa-onnx numpy scipy soundfile pyarrow > venv.log 2>&1 & A=$!
  B=; if [ $READ = yes ]; then model "${PARAKEET[@]}" parakeet > model.log 2>&1 & B=$!; fi
  machine; ears; nets "$NEW"; lap nets there
  mkdir -p said hours work/hits
  for a in "$@"; do case $a in ground:*) fetch "${a#ground:}" ground ;; *) bring "$a" "said/${a#try:}" ;; esac; done; find said -mindepth 1 -type d -empty -delete; lap fetched
  wait $A || { cat venv.log; exit 1; }; cat venv.log
  [ -z "$B" ] || wait $B || { cat model.log; exit 1; }; lap tools there
  [ -d ground ] || { ground "$PART" "$W/ground"; lap ground made; }
  case $L in *de*) for f in ground/said/*-near.npy; do n=$(basename "$f" -near.npy); mkdir "said/$n"; cp ground/said/"$n"-near.* "said/$n/"; done ;; esac
  { go ear split.py talk "$PART" | grep -E -- "-($L)-"; case $L in en) ;; *) echo "$PART-music -" ;; esac; } > sounds
  awk -v k="${PIECE%/*}" -v n="${PIECE#*/}" 'NR % n == k % n' sounds > mine; cat mine
  awk -v h="$H" -v to="$W/hours" '$2 != "-" { print $0, h, to "/" $1 ".raw" }' mine | xargs -r -P 3 -L 1 bash -c 'set -e; one "$@"' _
  if grep -q ' -$' mine; then ln -s "$W/ground/music-$PART.pcm" "hours/$PART-music.raw"; fi; lap hours there
  find said -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | sort | xargs -P 4 -I{} bash -c 'set -e; go ear measure.py calls "$W/said/{}" "$W/ground" '"$PART"' "$W/work" '"$MOST $PIECE"
  { for d in said/*/; do printf '%s\t%s\n' "$(basename "$d")" "$PIECE"; done; awk '{ print $1 "\t1/1" }' mine; } > out/units.tsv; lap calls made
  [ $WHAT != measure ] || seconds
  if [ "$LIMITS" = - ]; then
    printf '%s\n' "${eights[@]}" | xargs -P 4 -I{} bash -c 'set -e; LEARN="$W/nets/{}.tops" ear scores "$W/nets/{}.bin" "$W/work/clips" 0.99 > /dev/null; echo "{}: $(tr "\n" " " < "$W/nets/{}.tops")"'
    for n in "${plain[@]}" "${eights[@]}"; do mkdir -p "work/scores/$n"; for f in hours/*.raw; do echo "$n $(basename "$f" .raw)"; done; done > jobs
    xargs -P 4 -L 1 bash -c 'set -e; ear scores "$W/nets/$0.bin" "$W/hours/$1.raw" 0.2 > "$W/work/scores/$0/set-$1.tsv"' < jobs
    go ear measure.py limits "$W/work" 0.85 0.70 | tee out/limits.txt; lap limits chosen
  else
    for a in ${LIMITS//+/ }; do fetch "$a" "before/$a"; cp "before/$a"/*.tops nets/; done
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
    judge; cp -r work/about out/
    cat work/about/*.tsv | awk -F'\t' '$4 == "yes" && !was[$7]++ { print $7 "\t" $8 }' | ear words > out/clear.tsv
  fi
  if [ $WHAT = measure ]; then python3 -I "$HOT/go.py" tally.py count "$W/out" "$(cut -f1 out/units.tsv | paste -sd,)" "$W/out"; fi ;;
count) # count <units, commas between> <artifacts of listen and cpu, + between>: the pieces of a measurement as one table
  for a in ${3//+/ }; do fetch "$a" "pieces/$a"; done; python3 -I "$HOT/go.py" tally.py count "$W/out" "$2" pieces/* ;;
same) # same <artifact of measure> <artifacts of listen and cpu, + between>: is every row the same, in one piece and in many
  fetch "$2" whole; for a in ${3//+/ }; do fetch "$a" "pieces/$a"; done; python3 -I "$HOT/go.py" tally.py same whole pieces/* | tee out/same.txt ;;
train) # train <steps> <wide> <back> <copies> <artifact>...: rooms and noise over the clips, then the training. A clean-* comes last: its lists replace the full ones
  space; STEPS=$2; WIDE=$3; BACK=$4; COPIES=$5; shift 5
  venv net --extra-index-url https://download.pytorch.org/whl/cpu torch numpy scipy soundfile
  mkdir -p dry/{train,choose} rows/{train,choose}; fetch base sound
  for a in "$@"; do case ${a#try:} in talk-*) bring "$a" sound ;; others-*) bring "$a" dry/choose ;; *) bring "$a" dry ;; esac; done; rm -f dry/*/*-mls*; lap fetched
  mv sound/train-*.{u8,npy} rows/train/; mv sound/choose-*.{u8,npy} rows/choose/
  for part in train choose; do
    c=$COPIES; [ $part = train ] || c=2
    find "dry/$part" -name '*.npy' -printf '%s %f\n' | sort -rn | cut -d' ' -f2 | sed 's/\.npy$//' | xargs -P 4 -I{} bash -c 'set -e; go net sounds.py mix "$W/dry/'$part'" "$W/sound" '$part' {} '"$c"' "$W/rows/'$part'"'
  done; lap mixed; du -sh rows/* dry sound; rm -r dry sound
  # a job may last 355 minutes; a training that is not through after 325 ends, and its best net so far counts
  timeout -k 60 $((19500 - SECONDS)) bash -c 'go net train.py "$@"' _ "$W/rows/train" "$W/rows/choose" "$STEPS" "$W/out/hey_autark.bin" "$WIDE" "$BACK" 4 | tee out/train.txt || { echo "ENDED EARLY"; [ -s out/hey_autark.bin ]; }
  lap trained; ls -la out ;;
*) echo "no stage $1"; exit 2 ;;
esac
echo "$*" > "$W/out/done"
