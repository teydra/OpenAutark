# THROWAWAY: what a spoken sentence led to, judged by what the locked phone DID (task 2.1.169). The rules are those of
# apps/desktop/test/live/spoken-reading-eval.ts, moved from the model's answer to the deed: the call that opened, the line that was sent
# with its place and time, the question back. No phone and no sound in here, so score_check.py runs anywhere.
import difflib, json, re, unicodedata

QUIET = 'Called by voice from the locked phone'  # BubbleLock.CALL_TEXT: the note before every call from a locked phone, not a deed
ASKED = re.compile(r'Call whom\?|Which meeting\?|Tell whom\?|Say the full name|Wen soll ich anrufen\?|Welches Meeting\?|Wem soll ich es sagen\?|Sag den ganzen Namen')
STOPPED = re.compile(r'^(Stopped|Abgebrochen)\.')
KEPT = re.compile(r'^(Not sent|Nicht gesendet)\.')
UNCLEAR = re.compile(r'^(I did not understand that|Das habe ich nicht verstanden)\.')
SILENT = re.compile(r'^(Autark does not answer|Autark antwortet nicht)')
CALLING = re.compile(r'^(Calling|Joining|Ich rufe|Ich gehe in) ')
SENT = re.compile(r'^(Sent|Gesendet)\.')
VERDICTS = ['right', 'asked', 'no place', 'wrong', 'failed']  # beside them, for no count of the app: 'not heard', where the phone never woke, and 'rig', where the rig itself failed
PARTS = ['sends', 'hears', 'hears_own', 'reads', 'reads_own', 'acts']  # where the seconds after the last word go; sends + hears + reads + acts are all of them


def said_by_phone(events):
    """[(when, line)] the phone said or showed."""
    return [(at, line[len('PHONE says: '):]) for at, line in events if line.startswith('PHONE says: ')]


def deeds(events):
    """What really left the phone: calls and lines, each once (a line sent again after a lost connection has the same clientId)."""
    out, seen, slot = [], set(), ''
    for at, line in events:
        if line.startswith('AT '):
            slot = line[3:].strip()
            continue
        call = re.match(r'PHONE page: call #/chat/([^?/\s]+)', line)
        if call:
            out.append(dict(kind='call', to=call[1], at=at))
        sent = re.match(r'CALL (messages\.send|tasks\.addLine) (\{.*)', line)
        if sent:
            what = json.loads(sent[2])
            text = str(what.get('body') or what.get('text') or '')
            if QUIET not in text and what.get('clientId', at) not in seen:
                seen.add(what.get('clientId', at))
                out.append(dict(kind='message', to=what.get('conversationId'), text=text, at=at) if sent[1] == 'messages.send'
                           else dict(kind='line', slot=slot if 'slotAt' in what else '', text=text, at=at))
        slot = ''  # an AT stands directly before its line
    return out


def wants(case):
    return case['want'] if isinstance(case['want'], list) else [case['want']]


def fits(case, deed):
    """This one deed is what the sentence asks for."""
    want = wants(case)
    if deed['kind'] == 'call':
        return bool({'call', 'join'} & set(want)) and case.get('to') in (None, deed['to'])
    if deed['kind'] == 'message':
        return bool({'tell', 'add'} & set(want)) and case.get('to') in (None, deed['to'])
    return bool({'task', 'note'} & set(want)) and case.get('at') in (None, deed['slot'])


def lost(events):
    """The tunnel or GitHub's token failed for good: the rig's fault. Out of time is not: that long the phone's own request waits, too."""
    return any(re.match(r'RIG /(hear|read) ', line) and not line.endswith(', once more') and 'TimeoutError' not in line for _, line in events)


def judge(case, events):
    """(verdict, why, when it was there) of a take the phone woke for."""
    did, says = deeds(events), said_by_phone(events)
    lines = [line for _, line in says]
    want = set(wants(case))
    question = next((at for at, line in says if ASKED.search(line)), None)
    first = did[0]['at'] if did else says[0][0] if says else None

    if case.get('ask'):
        if did:
            return 'wrong', 'did it without asking', first
        if question is not None:
            return 'right', '', question
    elif did:
        if len(did) == 1 and fits(case, did[0]):
            return 'right', '', first
        if len(did) == 1 and did[0]['kind'] == 'line' and want & {'tell', 'add'}:
            return 'no place', 'sent for the router to place', first
        if lost(events):
            return 'rig', 'it lost a request', first
        return 'wrong', 'more than one deed' if len(did) > 1 else 'another deed', first
    elif question is not None:
        return ('wrong', 'asked back about something nobody wanted done', question) if want <= {'talk', 'stop', 'unfinished'} else ('asked', 'asked back', question)

    if lost(events):
        return 'rig', 'it lost a request', first
    if not says:
        # over without a word: right only for talk, and only when the turn really ended
        done = any(re.match('PHONE listening', line) for _, line in events)
        return ('right', '', None) if done and want <= {'talk', 'unfinished'} else ('failed', 'nothing came', None)
    if any(SILENT.search(line) for line in lines):
        return 'failed', 'Autark does not answer', first
    if any(SENT.search(line) for line in lines):
        return 'failed', 'it said sent, and nothing left the phone', first
    if any(CALLING.search(line) for line in lines):
        return 'failed', 'it said it calls, and no call opened', first
    if any(STOPPED.search(line) for line in lines):
        return ('right', '', first) if 'stop' in want else ('wrong', 'took it back', first)
    if any(KEPT.search(line) or UNCLEAR.search(line) for line in lines):
        if want <= {'talk', 'unfinished'}:
            return 'right', '', first
        if case.get('ask'):
            return 'wrong', 'kept, and no question', first
        return 'asked', 'kept, nothing done', first
    return 'failed', 'said something else', first


def plain(text):
    text = unicodedata.normalize('NFKD', text.casefold())
    return ' '.join(re.sub(r'[^\w\s]|_', ' ', ''.join(c for c in text if not unicodedata.combining(c))).split())


def likeness(words, heard):
    """0 to 1: how much of the sentence arrived. The name in front of it, however it was written, does not count."""
    want, got = plain(words), plain(heard).split()
    return round(max(difflib.SequenceMatcher(None, want, ' '.join(got[drop:]), autojunk=False).ratio() for drop in range(min(4, len(got) + 1))), 2)


def of(kind, events):
    """The JSON of every line of this kind (HEARD, MODEL, READ)."""
    return [json.loads(line[len(kind) + 1:]) for _, line in events if line.startswith(kind + ' ')]


def parts(events, end, at):
    """Where the seconds between the last word and the deed (at) went, back along the way that led to it: until the phone had sent the sound,
    the hearing (from there until its words were on the PC) and the reading (from there until the PC answered the phone), each with the
    reader's own part of it, and what came after. What was over before the last word costs nothing. A step that did not happen is None."""
    def last(pattern, before):
        return next(((when, line) for when, line in reversed(events) if when <= before and re.match(pattern, line)), None)

    own = lambda line: json.loads(line.partition(' ')[2]).get('ms', 0) / 1000
    read = last('READ ', at)
    said = read and last(r'CALL calls\.said ', read[0])
    heard = last('HEARD ', said[0] if said else read[0] if read else at)
    asked = heard and last(r'CALL voice\.transcribe ', heard[0])
    file = asked and json.loads(asked[1].partition('transcribe ')[2]).get('fileId')
    sound = asked and (next((one for one in events if one[1].startswith('SOUND ') and json.loads(one[1][6:]).get('fileId') == file), None) or asked)
    if not heard or not sound:
        return None
    clip = lambda when: min(max(when, end), at)
    models = [own(line) for when, line in events if read and line.startswith('MODEL ') and heard[0] <= when <= read[0]]
    done = clip(read[0]) if read else None
    cut = lambda value: None if value is None else round(value, 2)
    return dict(sends=cut(clip(sound[0]) - end), hears=cut(clip(heard[0]) - clip(sound[0])), hears_own=cut(own(heard[1])),
                reads=cut(done - clip(heard[0])) if read else None, reads_own=cut(sum(models)) if models else None, acts=cut(at - (done if read else clip(heard[0]))))


def model_fits(case, reading):
    """The eval's own rule, on the model's answer behind this sentence."""
    if not reading or not reading.get('want'):
        return False
    needs = reading['want'] in ('call', 'join', 'tell', 'add')
    asks = reading.get('sure', 0) < 0.55 or (needs and not reading.get('place'))
    if case.get('ask'):
        return asks
    return not asks and reading['want'] in wants(case) and (case.get('to') is None or not needs or reading.get('place') == case['to']) and \
        (case.get('at') is None or (reading.get('at') or '') == case['at'])


def cause(case, verdict, events):
    """Where a sentence that did not come out right went off: in the hearing, in the model's reading, or after it."""
    if verdict in ('right', 'not heard', 'rig'):
        return ''
    heard, readings = of('HEARD', events), of('MODEL', events)
    if not heard:
        return 'nothing was heard'
    if max(likeness(case['words'], one['text']) for one in heard) < 0.8:
        return 'heard badly'
    if any(re.match(r'RIG /\w+ TimeoutError$', line) for _, line in events):
        return 'the model took too long'
    if not readings:
        return 'read without the model'
    return 'decided otherwise' if model_fits(case, readings[-1]) else 'read otherwise'


def in_short(events):
    """What the phone did, in a few words for the report."""
    did = [f'calls {d["to"]}' if d['kind'] == 'call' else f'writes to {d["to"]}' if d['kind'] == 'message' else 'a line for the router' + (f' at {d["slot"]}' if d['slot'] else '')
           for d in deeds(events)]
    says = [f'says "{line}"' for _, line in said_by_phone(events) if not CALLING.search(line) and not SENT.search(line)]
    return ', '.join(did + says) or 'nothing'
