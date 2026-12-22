#!/usr/bin/env bash
# The stages of the second ear (throwaway, ci/hey-autark-ear2-*): run.sh <stage> [arguments], one job each. What a stage makes
# for others goes to $W/out and becomes the artifact named after it.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); REPO=$(cd "$HERE/../.." && pwd); HOT=$REPO/apps/android/hotword
mkdir -p "$W"/{out,down}; cd "$W"
HF=https://huggingface.co; CV=$HF/datasets/fsicoli/common_voice_17_0/resolve/main
get() { curl -sSfL --retry 5 --retry-delay 10 "$@"; }
venv() { python3 -m venv "$W/$1"; local p=$W/$1/bin/pip; shift; "$p" -q install "$@"; }

case "$1" in
words) # which words real people have said
  venv plain numpy; mkdir -p down/check; plain/bin/python -I "$HERE/check.py" "$HERE/probe.py" "$W/down/check/s.tar.gz" | tee -a out/words.txt
  for l in de en; do
    mkdir -p "down/words-$l"; get "$HF/datasets/MLCommons/ml_spoken_words/resolve/main/data/splits/$l/splits.tar.gz" -o "down/words-$l/s.tar.gz"
    plain/bin/python -I "$HERE/probe.py" words "$W/down/words-$l/s.tar.gz" $l | tee -a out/words.txt; rm "down/words-$l/s.tar.gz"
  done
  mkdir -p down/yodas; get "$HF/datasets/espnet/yodas/resolve/main/data/de000/audio/00000100.tar.gz" -o down/yodas/a.tar.gz
  tar -tvzf down/yodas/a.tar.gz | awk '{ n++; s+=$3; if (n<6) print } END { print n, "files", s/1e6, "MB" }' | tee -a out/words.txt
  mkdir -p down/yodas/x; tar -xzf down/yodas/a.tar.gz -C down/yodas/x; file "$(find down/yodas/x -type f | head -1)" | tee -a out/words.txt
  mkdir -p down/rooms; get https://openslr.elda.org/resources/28/rirs_noises.zip -o down/rooms/r.zip
  unzip -l down/rooms/r.zip | awk '{print $4}' | grep real_rirs | sed 's/[0-9]\+/N/g' | sort | uniq -c | sort -rn | head -60 | tee -a out/words.txt ;;
clone) # clone <engine> <lang> <count>: a few voices of real people, timed and read back by the app's recognizer
  E=$2; L=$3; N=$4
  P=$W/$E/bin/python; sudo apt-get -qq install -y ffmpeg libsndfile1 >/dev/null
  if [ "$E" = moss ]; then
    venv moss --extra-index-url https://download.pytorch.org/whl/cpu 'torch' 'torchaudio' 'transformers==4.57.1' sentencepiece soundfile scipy numpy accelerate einops
  else venv chatterbox --extra-index-url https://download.pytorch.org/whl/cpu chatterbox-tts soundfile scipy 'setuptools<81'; fi
  "$W/$E/bin/pip" list 2>/dev/null | grep -iE '^(torch|transformers|chatterbox|numpy)'
  mkdir -p down/cv; get "$CV/transcript/$L/dev.tsv" -o down/cv/t.tsv; get "$CV/audio/$L/dev/${L}_dev_0.tar" -o down/cv/a.tar
  $P -I "$HERE/probe.py" people "$W/down/cv/t.tsv" "$W/down/cv/a.tar" "$W/people" "$N"; rm down/cv/a.tar
  $P "$HERE/probe.py" "$E" "$W/people" "$W/out/$E" "$L" "$N" 2>&1 | grep -v Warning | tail -120
  venv read numpy soundfile scipy sherpa-onnx
  A=https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2
  mkdir -p down/p; get "$A" -o down/p.tar.bz2; echo "a2bc508667e1016024d4a335627c1f3d866a0b9e70a2279fed299b18e756e3d1  down/p.tar.bz2" | sha256sum -c -
  tar -xjf down/p.tar.bz2 -C down/p; rm down/p.tar.bz2
  "$W/read/bin/python" -I "$HERE/read.py" "$W/down/p/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8" "$W/out/$E" | tee "out/$E-$L.txt" ;;
*) echo "no stage $1"; exit 2 ;;
esac
