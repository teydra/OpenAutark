#!/usr/bin/env bash
# The whole measurement, one step per name (throwaway, ci/hey-autark-ear-*): run.sh tools|sound|check|false|voices|count
# W: the work folder outside the checkout; SIZE: small or full (file `size` beside this).
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); REPO=$(cd "$HERE/../.." && pwd); HOT=$REPO/apps/android/hotword
NET=$W/net.bin; mkdir -p "$W"; cp "$REPO/apps/android/app/src/main/res/raw/hey_autark.bin" "$NET" # the app's net, with the limit of file `limit` beside this
python3 -I -c 'import struct,sys; b=bytearray(open(sys.argv[1],"rb").read()); print("limit", struct.unpack_from("<f",b,4)[0], "->", sys.argv[2], file=sys.stderr); struct.pack_into("<f",b,4,float(sys.argv[2])); open(sys.argv[1],"wb").write(b)' "$NET" "$(tr -d '\r\n ' < "$HERE/limit")"
PY=$W/venv/bin/python; HF=https://huggingface.co
export BACK=$(grep -oP 'BACK_MS = \K[0-9_]+' "$REPO/apps/android/app/src/main/java/com/teydralab/autark/android/phoneuse/Hotword.java" | tr -d _)
# After the take's 4 s: about 1.5 s for the recognizer's answer and on average 1 s until TodoButton looks again (every 2 s).
export PAUSE=2500
ear() { java -Xmx1g -cp "$W/classes" com.teydralab.autark.android.phoneuse.Ear "$@"; }
get() { curl -sSfL --retry 5 --retry-delay 10 "$@"; }
if [ "$SIZE" = small ]; then FILES=40; MUSAN=60; VOX=0.1; SAY=150; elif [ "$SIZE" = middle ]; then FILES=0; MUSAN=60; VOX=3; SAY=150; else FILES=0; MUSAN=0; VOX=3; SAY=150; fi

judge() { # name language: what the app's own words check says about each text of its own local model; the others' texts are kept
  $PY "$HERE/hear.py" "$W/judged/$1-$2.text" "$2" "$W/parakeet" "$W/judged/$1.list"
  [ "$2" != de ] || $PY "$HERE/hear.py" "$W/judged/$1-$2.fastconformer.text" "$2" "$W/fastconformer" "$W/judged/$1.list"
  ear words < "$W/judged/$1-$2.text" > "$W/judged/$1-$2.tsv"
}

case "$1" in
tools)
  mkdir -p "$W"/{sets,hits,judged,clips,voices,down}
  python3 -m venv "$W/venv"
  "$W/venv/bin/pip" -q install numpy scipy onnxruntime 'piper-tts[alignment]' faster-whisper pyarrow soundfile sherpa-onnx
  "$W/venv/bin/pip" list 2>/dev/null | grep -iE 'numpy|scipy|onnx|piper|whisper|ctranslate|pyarrow|sherpa'
  javac -encoding UTF-8 -d "$W/classes" -sourcepath "$REPO/apps/android/app/src/main/java" "$HERE/Ear.java"
  java -version 2>&1 | head -1; nproc; grep -m1 'model name' /proc/cpuinfo; df -h "$W" | tail -1
  for v in kerstin:de/de_DE/kerstin/medium/de_DE-kerstin-medium vctk:en/en_GB/vctk/medium/en_GB-vctk-medium libritts:en/en_US/libritts/high/en_US-libritts-high; do
    d=$W/voices/${v%%:*}; mkdir -p "$d"
    get "$HF/rhasspy/piper-voices/resolve/main/${v#*:}.onnx" -o "$d/v.onnx"; get "$HF/rhasspy/piper-voices/resolve/main/${v#*:}.onnx.json" -o "$d/v.onnx.json"
  done
  A=https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models # the app's own (shared/model/local-speech-models.ts; Parakeet as the release holds it since 14.12.2026)
  while read -r to folder sum; do
    get "$A/$folder.tar.bz2" -o "$W/down/m.tar.bz2"; echo "$sum  $W/down/m.tar.bz2" | sha256sum -c -
    mkdir -p "$W/down/m"; tar -xjf "$W/down/m.tar.bz2" -C "$W/down/m"; mv "$W/down/m/$folder" "$W/$to"; rm -r "$W/down/m" "$W/down/m.tar.bz2" # one of them starts its names with ./
  done <<'END'
parakeet sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8 a2bc508667e1016024d4a335627c1f3d866a0b9e70a2279fed299b18e756e3d1
fastconformer sherpa-onnx-nemo-transducer-stt_de_fastconformer_hybrid_large_pc-int8 73b3cce9f94a19fc04bc54b55abd576b622e3925a84ddd554a95e5984bc11677
END
  ;;
sound)
  set +o pipefail # a small run stops reading early; prep.py itself says when a set is short
  F=$HF/datasets/google/fleurs/resolve/main/data
  get "$F/de_de/audio/test.tar.gz" | $PY -I "$HERE/prep.py" fleurs "$W/sets" de-reading $FILES
  get "$F/en_us/audio/test.tar.gz" | $PY -I "$HERE/prep.py" fleurs "$W/sets" en-reading $FILES
  mkdir -p "$W/people"
  get "$F/de_de/audio/dev.tar.gz" | $PY -I "$HERE/prep.py" fleurs "$W/people" de 100
  get "$F/en_us/audio/dev.tar.gz" | $PY -I "$HERE/prep.py" fleurs "$W/people" en 100
  for l in de en; do
    mkdir -p "$W/down/$l"
    get "$HF/datasets/facebook/voxpopuli/resolve/main/$l/validation-00000-of-00001.parquet" -o "$W/down/$l/v.parquet"
    $PY -I "$HERE/prep.py" vox "$W/sets" $l-parliament $VOX "$W/down/$l/v.parquet"; rm "$W/down/$l/v.parquet"
  done
  get https://openslr.elda.org/resources/17/musan.tar.gz | $PY -I "$HERE/prep.py" musan "$W/sets" $MUSAN
  ls -la "$W/sets"; df -h "$W" | tail -1 ;;
check) # one known clip is heard once, a minute of silence never; the clip is the test's own, behind its 44-byte header
  { head -c 1920000 /dev/zero; tail -c +45 "$REPO/apps/android/test/phoneuse/hotword/kerstin-1.wav"; head -c 160000 /dev/zero; } > "$W/known.raw"
  ear stream "$NET" "$BACK" "$PAUSE" "$W/known.raw" "$W/known" | tee "$W/known.tsv"
  [ "$(grep -c '^raw' "$W/known.tsv")" = 1 ] && [ "$(grep -c '^app' "$W/known.tsv")" = 1 ]
  awk '$1=="raw" && $2 <= 960000 { exit 1 }' "$W/known.tsv"
  printf 'a\tHey Autark, ruf Thomas an.\nb\tDas Wetter ist schön.\n' | ear words | tee /dev/stderr | tr '\n' ' ' | grep -q 'true.*false'
  : > "$W/cpu.txt"; for i in 1 2 3; do ear cpu "$NET" "$W/sets/de-reading.raw" >> "$W/cpu.txt"; done; cat "$W/cpu.txt" ;;
false)
  export -f ear; export NET W
  for f in "$W"/sets/*.raw; do if [ -s "$f" ]; then basename "$f" .raw; fi; done | xargs -P 4 -I{} bash -c 'set -e; ear stream "$NET" "$BACK" "$PAUSE" "$W/sets/{}.raw" "$W/takes/{}" > "$W/hits/{}.part" && mv "$W/hits/{}.part" "$W/hits/set-{}.tsv"'
  for f in "$W"/hits/set-*.tsv; do
    s=$(basename "$f" .tsv); s=${s#set-}; echo "$s: $(grep -c '^raw' "$f" || true) hits, $(grep -c '^app' "$f" || true) with the pause"
    awk -F'\t' '$1=="app" && $4=="voice" { print $5 }' "$f" > "$W/judged/$s.list"
    [ -s "$W/judged/$s.list" ] || continue
    case $s in de-*) judge "$s" de ;; en-*) judge "$s" en ;; *) judge "$s" de; judge "$s" en ;; esac
  done ;;
voices)
  M=$W/sets/music.raw; [ -s "$M" ] || M=$W/sets/noise.raw; [ -s "$M" ] || M=$W/sets/en-hearings.raw # only a small run has no music
  $PY "$HERE/voices.py" "$HOT" "$W/voices/kerstin" kerstin $SAY "$W/clips/kerstin" "$W/people/de.raw" "$M"
  $PY "$HERE/voices.py" "$HOT" "$W/voices/vctk" vctk $SAY "$W/clips/vctk" "$W/people/en.raw" "$M"
  $PY "$HERE/voices.py" "$HOT" "$W/voices/libritts" libritts $SAY "$W/clips/libritts" "$W/people/en.raw" "$M"
  for v in kerstin vctk libritts; do
    ear clips "$NET" "$BACK" "$W/clips/$v" "$W/takes/clips-$v" > "$W/hits/clips-$v.tsv"
    awk -F'\t' '$4=="voice" { print $5 }' "$W/hits/clips-$v.tsv" > "$W/judged/clips-$v.list"
    judge "clips-$v" "$([ $v = kerstin ] && echo de || echo en)"
  done ;;
count)
  $PY "$HERE/summary.py" "$W" "$REPO/result"
  mkdir -p "$REPO/result/texts"; cp "$W"/judged/*.text "$REPO/result/texts/"; cp "$W"/hits/*.tsv "$REPO/result/texts/" ;;
esac
