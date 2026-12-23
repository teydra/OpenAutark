# Owns: driving the probe in the emulator: which languages there are, fetching the wanted ones (with a tap on Android's own question), the
# test sounds, and the questions about the phone's state (locked, two at once, changing language, does it touch microphone or speaker).
import re, subprocess, sys, time

sounds, out, langs = sys.argv[1], sys.argv[2], sys.argv[3].split()
extra = '--extra' in sys.argv
TAGS = {'de': 'de-DE', 'en': 'en-US', 'es': 'es-ES', 'fr': 'fr-FR', 'it': 'it-IT', 'pl': 'pl-PL', 'tr': 'tr-TR', 'ru': 'ru-RU'}
WORDS = {'de': 'ruf;an;anrufen;schick;sende;Aufgabe;Meeting;tritt dem Meeting bei;stopp;hör auf;schreib das auf;erinnere mich', 'en': 'call;send;task;join the meeting;stop;take a note;remind me'}

def adb(*words, wait=60):
    try: return subprocess.run(['adb', *words], capture_output=True, text=True, timeout=wait, errors='replace').stdout
    except subprocess.TimeoutExpired: return ''
def shell(line, wait=60): return adb('shell', line, wait=wait)
def log(): return adb('logcat', '-d', '-s', 'liveear')
def tell(*parts): print(*parts, flush=True)

count = 0
def order(op, wait, taps=False, **more):
    """One order to the probe; waits for its DONE. True when it came."""
    global count
    count += 1
    id = more.pop('id', f'o{count}')
    line = f"am broadcast -a liveear.DO -p live.ear --es op {op} --es id {id}" + ''.join(f" --es {k} '{v}'" for k, v in more.items())
    shell(line)
    until = time.time() + wait
    while time.time() < until:
        if f'DONE {id}\n' in log().replace('\r', ''): return True
        if taps: tap()
        time.sleep(2)
    tell('NO END', op, id, more)
    return False

seen = set()
def tap():
    """Android asks the person before it fetches a language: says what stands there once, and taps the yes."""
    shell('uiautomator dump /sdcard/ui.xml'); page = shell('cat /sdcard/ui.xml')
    texts = tuple(t for t in re.findall(r'text="([^"]+)"', page))
    if texts and texts not in seen: seen.add(texts); tell('SCREEN', texts[:12])
    for node in re.findall(r'<node [^>]*>', page):
        text = re.search(r'text="([^"]*)"', node).group(1)
        if text.strip().lower() in ('download', 'continue', 'ok', 'allow', 'update', 'yes', 'got it'):
            a, b, c, d = map(int, re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', node).groups())
            tell('TAP', text); shell(f'input tap {(a + c) // 2} {(b + d) // 2}'); return

def run(name, lang, sound, seconds, **more):
    ok = order('run', seconds + 40, id=name, lang=TAGS[lang], file=f'/data/local/tmp/s/{lang}-{sound}.raw', **more)
    adb('pull', f'/sdcard/Android/data/live.ear/files/{name}.tsv', f'{out}/{name}.tsv')
    return ok

def length(lang, sound):
    import os
    return os.path.getsize(f'{sounds}/{lang}-{sound}.raw') / 32000

tell(shell('getprop ro.build.fingerprint'), shell('cmd package query-services -a android.speech.RecognitionService --brief'))
tell(shell('settings get secure voice_recognition_service'), shell('cmd package dump com.google.android.as | grep -m2 versionName'), shell('cmd package dump com.google.android.tts | grep -m2 versionName'))
tell(shell('getprop | grep -i -E "ondevicespeech|recogn"'), shell('cmd overlay list | head -0; dumpsys package config 2>/dev/null | head -0'))
shell('mkdir -p /data/local/tmp/s')
shell('am start -W -n live.ear/.Main'); time.sleep(6)
order('support', 30, lang='en-US')
tell(log())
for lang in langs:
    order('download', 240, taps=True, lang=TAGS[lang])
order('support', 30, lang='en-US')
tell(log())
for lang in langs:
    for sound in ('normal', 'quiet', 'tv10', 'tv5', 'talk', 'tvonly'):
        adb('push', f'{sounds}/{lang}-{sound}.raw', f'/data/local/tmp/s/{lang}-{sound}.raw', wait=120)
        shell(f'chmod 644 /data/local/tmp/s/{lang}-{sound}.raw')
        tell(lang, sound, run(f'android-{lang}-{sound}', lang, sound, length(lang, sound)))
if extra:
    lang = langs[0]; long = length(lang, 'normal')
    if lang in WORDS: tell('with words', run(f'biased-{lang}-tv5', lang, 'tv5', long, bias=WORDS[lang]), run(f'biased-{lang}-talk', lang, 'talk', length(lang, 'talk'), bias=WORDS[lang]))
    if len(langs) > 1:
        both = ';'.join(TAGS[l] for l in langs[:2])
        tell('switching', run(f'switch-{langs[1]}-normal', lang, 'normal', length(lang, 'normal'), switch=both))
        shell(f"am broadcast -a liveear.DO -p live.ear --es op run --es id pair-a --es ear a --es lang {TAGS[langs[0]]} --es file /data/local/tmp/s/{langs[0]}-normal.raw")
        tell('two at once', run('pair-b', langs[1], 'normal', length(langs[1], 'normal'), ear='b')); time.sleep(20)
        adb('pull', '/sdcard/Android/data/live.ear/files/pair-a.tsv', f'{out}/pair-a.tsv')
    shell('locksettings set-pin 1234'); shell('input keyevent 223'); time.sleep(8)
    tell('before the locked run', shell('dumpsys power | grep -m1 mWakefulness='), shell('dumpsys window | grep -m2 -i -E "mDreamingLockscreen|showing="'))
    tell('locked', run(f'locked-{lang}-normal', lang, 'normal', long), shell('dumpsys power | grep -m1 mWakefulness='))
    tell(shell('dumpsys audio | grep -i -A3 "recording activity" | head -20'))
open(f'{out}/probe.log', 'w', encoding='utf8').write(log())
tell(log())
