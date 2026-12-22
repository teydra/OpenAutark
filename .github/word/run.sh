#!/usr/bin/env bash
# run.sh tools | say <part> | hear – the spoken half of choosing the end word (throwaway, ci/hey-autark-word-*). W: work folder, L: de or en.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); REPO=$(cd "$HERE/../.." && pwd); HOT=$REPO/apps/android/hotword
PY=$W/venv/bin/python; HF=https://huggingface.co
RUNS=$(tr -d '\r\n ' < "$HERE/runs"); ONLY=$(tr -d '\r\n' < "$HERE/only"); ENGINES=${LONG:-$(tr -d '\r\n' < "$HERE/engines")}
get() { curl -sSfL --retry 5 --retry-delay 10 "$@"; }
case "$1" in
tools)
  mkdir -p "$W"/{voices,down,texts,music}
  python3 -m venv "$W/venv"
  "$W/venv/bin/pip" -q install numpy scipy onnxruntime piper-tts faster-whisper sherpa-onnx pyroomacoustics
  "$W/venv/bin/pip" list 2>/dev/null | grep -iE '^(numpy|scipy|onnx|piper|faster|sherpa|pyroom)'
  if [ "${LONG:-}" ]; then V=""; elif [ "$L" = de ]; then V="kerstin:de/de_DE/kerstin/medium/de_DE-kerstin-medium thorsten:de/de_DE/thorsten/high/de_DE-thorsten-high eva_k:de/de_DE/eva_k/x_low/de_DE-eva_k-x_low karlsson:de/de_DE/karlsson/low/de_DE-karlsson-low pavoque:de/de_DE/pavoque/low/de_DE-pavoque-low ramona:de/de_DE/ramona/low/de_DE-ramona-low" # no mls: its single words nobody understands
  else V="vctk:en/en_GB/vctk/medium/en_GB-vctk-medium libritts:en/en_US/libritts/high/en_US-libritts-high"; fi
  for v in $V; do
    d=$W/voices/${v%%:*}; mkdir -p "$d"
    get "$HF/rhasspy/piper-voices/resolve/main/${v#*:}.onnx" -o "$d/v.onnx"; get "$HF/rhasspy/piper-voices/resolve/main/${v#*:}.onnx.json" -o "$d/v.onnx.json"
  done
  A=https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models # the app's own (shared/model/local-speech-models.ts; Parakeet's sum as of 14.12.2026)
  while read -r to folder sum; do
    [[ " $ENGINES " == *" $to "* ]] || continue
    if [ "$to" = fastconformer ] && [ "$L" != de ]; then continue; fi
    get "$A/$folder.tar.bz2" -o "$W/down/m.tar.bz2"; echo "$sum  $W/down/m.tar.bz2" | sha256sum -c -
    mkdir -p "$W/down/m"; tar -xjf "$W/down/m.tar.bz2" -C "$W/down/m"; mv "$W/down/m/$folder" "$W/$to"; rm -r "$W/down/m" "$W/down/m.tar.bz2"
  done <<'END'
parakeet sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8 a2bc508667e1016024d4a335627c1f3d866a0b9e70a2279fed299b18e756e3d1
fastconformer sherpa-onnx-nemo-transducer-stt_de_fastconformer_hybrid_large_pc-int8 73b3cce9f94a19fc04bc54b55abd576b622e3925a84ddd554a95e5984bc11677
canary sherpa-onnx-nemo-canary-180m-flash-en-es-de-fr-int8 7a38ed8b13f014ad632b09ff8d22e0c6f1359dd046af9235d281dfae841b9ab9
END
  if [ "${LONG:-}" ]; then # speech without the word instead of voices: VoxPopuli, 10 hours a language
    "$W/venv/bin/pip" -q install pyarrow soundfile; V=$HF/datasets/facebook/voxpopuli/resolve
    get "$V/main/$L/validation-00000-of-00001.parquet" -o "$W/down/v.parquet"; $PY -I "$HERE/prep.py" vox "$W/long" vox-a 6 "$W/down/v.parquet"
    get "$V/refs%2Fconvert%2Fparquet/$L/test/0000.parquet" -o "$W/down/v.parquet"; $PY -I "$HERE/prep.py" vox "$W/long" vox-b 6 "$W/down/v.parquet"
    rm "$W/down/v.parquet"; exit 0
  fi
  set +o pipefail # music is read only as far as needed
  get https://openslr.elda.org/resources/17/musan.tar.gz | $PY -I "$REPO/.github/word/prep.py" musan "$W/music" 60 || true
  ls -la "$W/music" ;;
say) $PY "$HERE/say.py" "$HOT" "$W/voices" "$L" "$2" "$RUNS" "$W/clips" "$W/music/music.raw" "$ONLY"; du -sh "$W/clips" ;;
long)
  for s in vox-a vox-b; do $PY "$HERE/hear.py" long "$ENGINES" "$L" "$W/long/$s.raw" "$W/texts/$L-${ENGINES/:/-}-$s.tsv" 7 6; done ;;
hear)
  for e in $ENGINES; do
    if [ "$e" = fastconformer ] && [ "$L" != de ]; then continue; fi
    $PY "$HERE/hear.py" clips "$e" "$L" "$W/clips" "$W/texts/$L-${e/:/-}.tsv"
    $PY "$HERE/count.py" "$W/texts/$L-${e/:/-}.tsv"
  done ;;
esac
