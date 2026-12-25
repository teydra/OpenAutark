# THROWAWAY: does every spoken "Hey Autark" still start (task 8.1.26)? Arguments as for spoken.py; the set file is not used.
# Only the start is looked at: the PC's hearing answers "no" at once, so there is no reader, no tunnel and no language model in this run.
# Each take ends in one of: woke | gate (the net was sure, the look for a voice said no) | net (the net itself did not hear it) | rig (no sound got in).
import wave
import base
from base import *
from cable import Cable
from spoken import LANGS, NAME, SPEAKERS_EN, broken, clock, ears, mouth, ready, reason
from spoken import spoken as voiced

AFTER = dict(de='schreib mir auf, dass ich noch Milch brauche.', en='write down that I need some milk.', es='apunta que necesito leche.', fr="note que j'ai besoin de lait.",
             tr='süt almam gerektiğini yaz.', it='scrivi che mi serve il latte.', pl='zapisz, że potrzebuję mleka.', pt='anota que eu preciso de leite.', nl='schrijf op dat ik melk nodig heb.')
WAYS = [('clear', 0, False), ('soft', -12, False), ('very soft', -20, False), ('fan', 0, True)]  # dB against somebody one metre away; a fan 12 dB under the voice
LAST = 108 * 60  # seconds after the start: no new take after this, the job has 125 minutes
RIGS = 3  # times a take is said when its sound does not get in


def people(lang):
    """[(name, voice, its speaker's number)]: none of them was in the net's training."""
    if lang == 'de':
        return [('de ' + name, voice if name == 'v' else PiperVoice.load(f'{VOICE}/{name}.onnx'), 0) for name in ('v', 'de2', 'de3')]
    if lang == 'en':
        return [(f'en {one}', mouth('en'), n) for n, one in enumerate(SPEAKERS_EN)]
    return [(lang, mouth(lang), 0)]


def clip(lang, who, speaker, form, way, alone):
    _, level, fan = way
    text = NAME[lang][form] if alone else f'{NAME[lang][form]} {AFTER[lang]}'
    sound = voiced(who, text, speaker, 1.05 + 0.05 * form) * 10 ** (level / 20)
    if fan:
        sound = np.concatenate([np.zeros(2 * RATE), sound, np.zeros(int(1.5 * RATE))])
        dull = np.convolve(np.random.default_rng(7 + form).normal(0, 1, len(sound) + 8), np.hanning(9), 'valid')[:len(sound)]
        sound = sound + dull * (650 / np.sqrt(np.mean(dull ** 2)))
    return sound


def kept(n, sound):
    """The clip of a take that did not start, to look at it afterwards: made-up voices only."""
    os.makedirs(OUT + '/missed', exist_ok=True)
    with wave.open(f'{OUT}/missed/{n}.wav', 'wb') as file:
        file.setnchannels(1); file.setsampwidth(2); file.setframerate(RATE)
        file.writeframes(np.clip(sound, -32768, 32767).astype('<i2').tobytes())


def cable(on):
    """The lit phone's sound comes over the cable (as unclear.py's wire): there the emulator's own microphone breaks."""
    if on and not base.room.cable:
        base.room.cable = Cable()
    if on != base.room.wired:
        since = time.time()
        base.room.close()
        tell(cmd='cable', on=on)
        base.room.wired = on
        wait('PHONE cable ', since, 5)
        time.sleep(1.5)


def lit():
    """Unlocked, on the home screen, listening."""
    now = state()
    if now['keyguard'] == 'true' or now['screen'] != 'Awake':
        unlock()
    adb('input keyevent 3')
    time.sleep(2)
    if not listening(time.time() - 1, 30):
        lock(); unlock(); adb('input keyevent 3')
        listening(time.time() - 1, 30)
    time.sleep(4)
    return state()


def once(sound, bright):
    before = lit() if bright else ready()
    there, began = clock(), time.time()
    away = 'nobody listens on the cable' if bright and not base.room.cable.there(20) else ''
    end = base.room.play(sound)
    woke = wait('PHONE woke', began, max(.5, end + 4 - time.time()))
    fails = 0 if bright else broken(there)
    fault = away or base.room.trouble() or (f"the emulator's microphone failed {fails} times" if fails else '')
    time.sleep(.5)
    log = adb(f"logcat -d -v epoch -T {there} -s autark | grep 'Hey Autark: '")
    gate, looks = log.count('there was no voice in it'), [int(ms) for ms in re.findall(r'look for a voice took (\d+) ms', log)]
    stopped = any('listener stopped' in line for _, line in lines(began)) and not woke
    if not woke:
        base.room.close()
    got = dict(outcome='woke' if woke else 'gate' if gate else 'rig' if fault or stopped else 'net', fault=fault or ('the listener had stopped' if stopped else ''),
               let_go=gate, looks=looks, at=woke and round(woke[0] - end, 2), line=woke and woke[1], screen=before['screen'], keyguard=before['keyguard'], mic=before.get('microphone'))
    if woke and not wait('PHONE listening,', woke[0], 75):
        note('75 s later it still does not listen again: ' + reason())
        adb('input keyevent 3')
    return got


def keep(row):
    results.append(row)
    with open(OUT + '/results.json', 'w', encoding='utf8') as file:
        json.dump(results, file, indent=1, ensure_ascii=False)
    note(f'{len(results)} {row["outcome"].upper()} {row["who"]} form {row["form"]} {row["way"]}, {"the name alone" if row["alone"] else "and a sentence"}, {"lit" if row["lit"] else "locked"}'
         f' | at {row["at"]} let go {row["let_go"]} looks {row["looks"]} said {row["said"]} {row["fault"]}')


def say_all(rows, bright):
    """Every row once. Four in a row the net did not hear: is the microphone still there? If not, those four were the rig's."""
    quiet = 0
    for row in rows:
        if time.time() - T0 > LAST:
            note(f'no time left: {len(rows) - rows.index(row)} takes were not said')
            break
        lang, name, who, speaker, form, way, alone = row
        sound = clip(lang, who, speaker, form, way, alone)
        for said in range(1, RIGS + 1):
            try:
                got = once(sound, bright)
            except Exception as error:  # a broken step is a result too, and the next take still comes
                got = dict(outcome='rig', fault=f'it broke: {type(error).__name__}: {error}'[:300], let_go=0, looks=[], at=None)
            if got['outcome'] != 'rig':
                break
        keep(dict(got, lang=lang, who=name, form=form, way=way[0], alone=alone, lit=bright, said=said, n=len(results) + 1))
        if got['outcome'] in ('gate', 'net'):
            kept(len(results), sound)
        quiet = quiet + 1 if got['outcome'] == 'net' else 0
        if quiet >= 4 and not bright:
            if ears() is None:
                note('the microphone was gone: the last four count for nothing')
                for one in results[-4:]:
                    one.update(outcome='rig', fault='the microphone was gone')
            quiet = 0


base.start()
tell(cmd='deaf', what='transcribe')
adb('locksettings set-pin 1234'); adb('settings put secure lock_screen_lock_after_timeout 0')
note('locked: ' + json.dumps(lock()))
if not listening(time.time() - 1, 60) or ears() is None:
    note('the phone does not listen, or nobody hears it: nothing after this would count. ' + reason())
    sys.exit(1)
crowd = [(lang, *one) for lang in LANGS for one in people(lang)]
say_all([(*one, form, way, alone) for form in range(3) for way in WAYS for alone in (True, False) for one in crowd if form < len(NAME[one[0]])], False)
cable(True)
say_all([(*one, 0, way, alone) for way in WAYS[:2] for alone in (True, False) for one in crowd], True)
note('RESULT ' + json.dumps({one: sum(row['outcome'] == one for row in results) for one in ('woke', 'gate', 'net', 'rig')}))
