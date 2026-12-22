#!/bin/bash
# Throwaway: gives the emulator an echo canceller, as real phones have one: only then does the web view put the phone into call
# mode and play a call as a call (USAGE_VOICE_COMMUNICATION) instead of as media. Fails softly: the run then says so and goes on.
out=$1
adb root; sleep 5; adb wait-for-device
adb shell 'ls -l /vendor/lib64/soundfx /vendor/etc/audio_effects*; id' > "$out/effects-before.txt" 2>&1
adb pull /vendor/etc/audio_effects.xml "$out/effects-old.xml" || exit 0
python3 - "$out/effects-old.xml" "$out/effects-new.xml" <<'END'
import re, sys
text = re.sub(r'<!--.*?-->', '', open(sys.argv[1]).read(), flags=re.S)
text = text.replace('</libraries>', '  <library name="pre_processing" path="libaudiopreprocessing.so"/>\n    </libraries>', 1)
text = text.replace('</effects>', '''  <effect name="agc" library="pre_processing" uuid="aa8130e0-66fc-11e0-bad0-0002a5d5c51b"/>
        <effect name="aec" library="pre_processing" uuid="bb392ec0-8d4d-11e0-a896-0002a5d5c51b"/>
        <effect name="ns" library="pre_processing" uuid="c06c8400-8e06-11e0-9cb6-0002a5d5c51b"/>
    </effects>''', 1)
open(sys.argv[2], 'w').write(text)
END
adb push "$out/effects-new.xml" /data/local/tmp/audio_effects.xml
adb shell 'cd /data/local/tmp && chmod 644 audio_effects.xml && chown root:root audio_effects.xml && chcon u:object_r:vendor_configs_file:s0 audio_effects.xml && mount -o bind /data/local/tmp/audio_effects.xml /vendor/etc/audio_effects.xml && echo mounted; getprop | grep "init.svc.*audio"' | tee -a "$out/effects-after.txt"
for one in $(adb shell getprop | grep -oE 'init\.svc\.[a-z.-]*audio[a-z.-]*' | sed 's/init\.svc\.//' | grep -v audioserver); do adb shell "setprop ctl.restart $one"; done
sleep 3; adb shell 'setprop ctl.restart audioserver'; sleep 12
adb shell 'dumpsys media.audio_flinger | grep -i -A3 -E "preprocess|echo|Libraries" | head -40; logcat -d | grep -i -E "EffectsFactory|audio_effects" | tail -10' >> "$out/effects-after.txt" 2>&1
exit 0
