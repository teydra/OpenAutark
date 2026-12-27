#!/usr/bin/env bash
# What voice.mjs needs beside the app: the phone's microphone and loudspeaker as a program (sound.jar, from PhoneSound.java) and a test
# voice, nobody's own: piper with an English voice, both held to one version. Never: a recording of a person.
# Run: ANDROID_HOME=<sdk> bash kit.sh <folder for sound.jar, python/ and voice.onnx>
set -euo pipefail
mkdir -p "$1"; to="$(cd "$1" && pwd)"; cd "$(dirname "$0")"
tools="$(ls -d "$ANDROID_HOME"/build-tools/36* | tail -1)"; jar="$ANDROID_HOME/platforms/android-36/android.jar"
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
javac -nowarn --release 11 -cp "$jar" -d "$work" PhoneSound.java
"$tools/d8" --min-api 34 --lib "$jar" --output "$to/sound.jar" $(find "$work" -name '*.class')
python3 -m venv "$to/python"
"$to/python/bin/pip" install --quiet --disable-pip-version-check --retries 5 piper-tts==1.9.2
from=https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium/en_US-lessac-medium.onnx
for end in '' .json; do curl -sfL --retry 5 --retry-all-errors --max-time 300 -o "$to/voice.onnx$end" "$from$end"; done
echo "5efe09e69902187827af646e1a6e9d269dee769f9877d17b16b1b46eeaaf019f  $to/voice.onnx" | sha256sum --check --quiet
ls -l "$to"
