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
PARTS = ['sends', 'hears', 'hears_own', 'waits', 'reads', 'reads_own', 'acts']  # where the seconds after the last word go; all but the two "own" together are all of them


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


# words only one kind of case says: in another case's line they are left over from an earlier turn
MARKS = [r'Thomas|Clara', r'K(ü|ue|u)che\b|kitchen|Hauptstr|Main Street|\bAngebot|\boffer', r'Keller|cellar|seller', r'\bGeld\b|\bmoney\b|Konto\b|\baccount\b', r'Monday|Montag']
ORDERS = ('call', 'calls', 'not the first', 'unnamed')  # what is asked for here is a call (or a meeting), nothing written


def faults(case, events, waits=()):
    """What is wrong in any take, also in one that does not count for its case: words of another case in what left the phone or waits on it,
    and a call that became something written."""
    own, wrong = ' '.join(part for part in [*case['parts'], *(case.get('answer') or [])] if isinstance(part, str)) if case.get('parts') else '', []
    sent = [one for one in deeds(events) if one['kind'] != 'call']
    for text in [one['text'] for one in sent] + [text for _, text in waits]:
        alien = [found.group(0) for found in (re.search(mark, text, re.I) for mark in MARKS if not re.search(mark, own, re.I)) if found]
        if alien:
            wrong.append(f'words of another case ({", ".join(alien)}): {text}'[:300])
    for one in deeds(events):  # a call to somebody whose name was never spoken in this case
        name = dict(thomas='Thomas', clara='Clara', meyer='Anna|Meyer', maier='Anna|Maier', monday='Monday').get(one['to']) if one['kind'] == 'call' else None
        if one['kind'] == 'call' and not (name and re.search(name, own, re.I)):
            wrong.append(f'called {one["to"]}, who was never named')
    if case['expect'] in ORDERS:
        wrong += [f'the call became a {one["kind"]}{" to " + str(one["to"]) if one.get("to") else ""}: {one["text"]}'[:300] for one in sent]
    return wrong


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
    return any(re.match(r'RIG /(hear|read|after) ', line) and not line.endswith(', once more') and 'TimeoutError' not in line for _, line in events)


def refusals(events):
    """How often the server said HTTP 429 to this take, also when it answered in the end."""
    return sum(one.get('refused') or 0 for kind in ('HEARD', 'MODEL', 'NAMED', 'AFTER') for one in of(kind, events)) + sum(line.startswith('RIG ') and line.endswith('HTTP 429') for _, line in events)


def kept_by(events):
    """(how the phone came to believe that the name was said, whether the text of the take held it too). The text was the whole check
    before task 8.1.3: a take whose text never held the name is one the app before would have taken back."""
    ways = [line[len('PHONE kept by '):] for _, line in events if line.startswith('PHONE kept by ')]
    texts = [line.endswith('true') for _, line in events if line.startswith('PHONE name in the text: ')]
    return (ways[0] if ways else ''), any(texts) or 'its text' in ways


def lost_why(events):
    return 'the server refused it (HTTP 429)' if any(line.startswith('RIG ') and line.endswith('HTTP 429') for _, line in events) else 'it lost a request'


def judge(case, events):
    """(verdict, why, when it was there) of a take the phone woke for."""
    did, says = deeds(events), said_by_phone(events)
    lines = [line for _, line in says]
    want = set(wants(case))
    question = next((at for at, line in says if ASKED.search(line)), None)
    first = did[0]['at'] if did else says[0][0] if says else None

    if case.get('ask'):
        if did:
            return ('rig', lost_why(events), first) if lost(events) else ('wrong', 'did it without asking', first)
        if question is not None:
            return 'right', '', question
    elif did:
        if len(did) == 1 and fits(case, did[0]):
            return 'right', '', first
        if lost(events):  # without its reading the app did what it does without one
            return 'rig', lost_why(events), first
        if len(did) == 1 and did[0]['kind'] == 'line' and want & {'tell', 'add'}:
            return 'no place', 'sent for the router to place', first
        return 'wrong', 'more than one deed' if len(did) > 1 else 'another deed', first
    elif question is not None and not lost(events):
        return ('wrong', 'asked back about something nobody wanted done', question) if want <= {'talk', 'stop', 'unfinished'} else ('asked', 'asked back', question)

    if lost(events):
        return 'rig', lost_why(events), first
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


# ---------------------------------------------------------------- after "I did not understand that." (C27, task 8.1.12)
KINDS = dict(request='a request', others='talk to somebody else', miss='a second sound without words', silence='silence')


def halves(events):
    """The events up to the first "I did not understand that." and those after it; None when the phone never said it."""
    for n, (_, line) in enumerate(events):
        if line.startswith('PHONE says: ') and UNCLEAR.search(line[len('PHONE says: '):]):
            return events[:n], events[n + 1:]
    return None


def left(events):
    """A call to the PC other than hearing and reading that holds what was just heard: the words were kept or sent."""
    texts = [plain(one['text']) for one in of('HEARD', events)]
    begins = [' '.join(text.split()[:4]) for text in texts if text]
    return [line for _, line in events if line.startswith('CALL ') and not re.match(r'CALL (calls\.(said|named)|voice\.)', line) and any(one in plain(line) for one in begins)]


def judge_again(case, events):
    """(verdict, why, when it was there) of a turn that was not understood at first: what the phone did with what came after its line."""
    split = halves(events)
    if split is None:
        return 'no line', 'it never said that it did not understand', None
    first, rest = split
    if deeds(first):
        return 'wrong', 'did something before the line', deeds(first)[0]['at']
    asked = [json.loads(line[len('CALL calls.said '):]) for _, line in rest if line.startswith('CALL calls.said ')]
    gate, did, says = of('AFTER', rest), deeds(rest), said_by_phone(rest)
    over = next((at for at, line in rest if line.startswith('PHONE listening,')), None)
    keeps = any(line == 'PHONE turn over, keeps true' for _, line in rest)
    if lost(rest):
        return 'rig', lost_why(rest), None
    if any(not one.get('after') for one in asked):
        return 'wrong', 'the PC was asked without the line', None
    if case['kind'] == 'request':
        verdict, why, at = judge(case, rest)
        if verdict != 'right' and not did and gate and not any(one['after'] for one in gate):
            return 'wrong', 'taken for talk to somebody else', at
        return verdict, why, at
    if did:
        return 'wrong', 'did something', did[0]['at']
    if keeps or left(rest):
        return 'wrong', 'kept the words', None
    if over is None:
        return 'failed', 'the turn did not end', None
    if case['kind'] == 'miss':
        if len(says) == 1 and UNCLEAR.search(says[0][1]):
            return 'right', '', says[0][0]
        return ('failed', 'it ended without a second line', None) if not says else ('wrong', 'said something else', says[0][0])
    if says:
        return 'wrong', 'it said something', says[0][0]
    if case['kind'] == 'others' and not asked:
        return 'failed', 'the talk never reached the PC', None
    if case['kind'] == 'silence' and asked:
        return 'failed', 'it heard words in the silence', None
    return 'right', '', over


def again_row(case, events, end):
    """What the report needs of such a turn."""
    verdict, why, at = judge_again(case, events)
    first, rest = halves(events) or (events, [])
    did = deeds(rest)
    over = next((when for when, line in rest if line.startswith('PHONE listening,')), None)
    return dict(verdict=verdict, why=why, cause='', did=in_short(rest) if rest else in_short(first), seconds=round(at - end, 1) if at else None, deed=did[0]['kind'] if did else '',
                over=round(over - end, 1) if over else None, first_heard=[one['text'] for one in of('HEARD', first)], heard=[one['text'] for one in of('HEARD', rest)],
                asked=[json.loads(line[len('CALL calls.said '):]) for _, line in rest if line.startswith('CALL calls.said ')], gate=of('AFTER', rest), read=of('READ', rest), model=of('MODEL', rest),
                keeps=any(line == 'PHONE turn over, keeps true' for _, line in rest), like=arrived(case, rest) if case['words'] else None)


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


def lead(events, at=None):
    """The look whose answer led to the deed at `at` (None: to the end of the turn). Looks run side by side, so it is neither the first nor the
    last line of the log: as in SpokenTurn.answer the newest look counts, and of an older one only the end word and a stop, when that came last.
    ask, read: (when, JSON) of its request and its answer, None when no words were read; heard: the hearing it read; models: its MODEL lines."""
    before = [(when, line) for when, line in events if at is None or when <= at]
    pick = lambda start: [(when, json.loads(line[len(start):])) for when, line in before if line.startswith(start)]
    asks, reads, heard, best = pick('CALL calls.said '), pick('READ '), pick('HEARD '), None
    for n, (when, read) in enumerate(reads):
        # a log from before 23.12. has no numbers; there one look came after the other
        mine = next((i for i, ask in enumerate(asks) if 'look' in read and ask[1].get('look') == read['look']), None)
        if mine is None:
            mine = max((i for i, ask in enumerate(asks) if ask[0] <= when), default=-1)
        acts = read.get('kind') in ('send', 'stop')
        if best is None or mine >= best[0] or acts and n == len(reads) - 1:
            best = (mine, when, read)
            if acts:
                break  # done at once: what is answered after it changes nothing
    ask = asks[best[0]] if best and best[0] >= 0 else None
    heard = [one for one in heard if one[0] <= (ask[0] if ask else best[1] if best else float('inf'))]
    if best and 'look' in best[2]:
        models = [model for _, model in pick('MODEL ') if model.get('look') == best[2]['look']]
    else:
        models = [model for when, model in pick('MODEL ') if best is None or (heard[-1][0] if heard else 0) <= when <= best[1]]
    return dict(ask=ask, read=best and best[1:], heard=heard[-1] if heard else None, models=models)


def looks(events, at=None):
    """How often the words so far were given to the PC to read, up to the deed."""
    return sum(line.startswith('CALL calls.said ') and (at is None or when <= at) for when, line in events)


def arrived(case, events, at=None):
    """How much of the sentence arrived: in one piece, in all pieces together, or in the words that were read. A sentence is heard in pieces."""
    texts = [one['text'] for one in of('HEARD', [one for one in events if at is None or one[0] <= at])]
    ask = lead(events, at)['ask']
    return max([likeness(case['words'], text) for text in [*texts, ' '.join(texts), *([str(ask[1].get('words', ''))] if ask else [])] if text], default=0)


def parts(events, end, at):
    """Where the seconds between the last word and the deed (at) went, back along the look that led to it: until the phone had sent the sound,
    the hearing (from there until its words were on the PC), the wait until the phone had them read (long only when it looked once more at
    words heard long before), the reading (from there until the PC answered the phone), each with the reader's own part of it, and what came
    after, the rest of the pause that the phone waits for before it acts among it. What was over before the last word costs nothing. A step
    that did not happen is None. None at all: nothing was heard, or it acted before the last word."""
    way = lead(events, at)
    if not way['heard'] or at < end:
        return None
    ask, read, heard = way['ask'], way['read'], way['heard']
    asked = [(when, json.loads(line.partition('transcribe ')[2]).get('fileId')) for when, line in events if when <= heard[0] and line.startswith('CALL voice.transcribe ')]
    mine = [one for one in asked if one[1] == heard[1].get('fileId')] or asked
    if not mine:
        return None
    sound = next((when for when, line in events if line.startswith('SOUND ') and json.loads(line[6:]).get('fileId') == mine[-1][1]), mine[-1][0])
    clip = lambda when: min(max(when, end), at)
    cut = lambda value: None if value is None else round(value, 2)
    begun = clip(ask[0]) if ask else clip(heard[0])
    done = clip(read[0]) if read else None
    return dict(sends=cut(clip(sound) - end), hears=cut(clip(heard[0]) - clip(sound)), hears_own=cut(heard[1].get('ms', 0) / 1000), waits=cut(begun - clip(heard[0])) if read else None,
                reads=cut(done - begun) if read else None, reads_own=cut(sum(one.get('ms', 0) for one in way['models']) / 1000) if read and way['models'] else None,
                acts=cut(at - (done if read else clip(heard[0]))))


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


def cause(case, verdict, events, at=None, end=None):
    """Where a sentence that did not come out right went off: in the hearing, in the model's reading, or after it."""
    if verdict in ('right', 'not heard', 'rig'):
        return ''
    readings = lead(events, at)['models']
    if not of('HEARD', events):
        return 'nothing was heard'
    if None not in (at, end) and at < end:
        return 'did it before the last word'
    if arrived(case, events, at) < 0.8:
        return 'did it on part of the sentence' if arrived(case, events) >= 0.8 else 'heard badly'
    if any(re.match(r'RIG /\w+ (502 )?TimeoutError$', line) for _, line in events):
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
