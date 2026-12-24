# THROWAWAY: does the scorer judge right? Made-up logs, no phone: python probe/score_check.py
import json, sys
import score

bad = 0


def send(to, text='x', **more):
    return 'CALL messages.send ' + json.dumps(dict(conversationId=to, body=text, **more))


def line(text='x', **more):
    return 'CALL tasks.addLine ' + json.dumps(dict(text=text, **more))


def check(name, case, log, want, why=None):
    global bad
    events = [(float(n), one) for n, one in enumerate(log)]
    verdict, reason, _ = score.judge(case, events)
    ok = verdict == want and (why is None or why == reason)
    bad += not ok
    print(('ok   ' if ok else 'BAD  ') + name + ('' if ok else f': {verdict} ({reason}), not {want} ({why})'))


def same(name, got, want):
    global bad
    bad += got != want
    print(('ok   ' if got == want else 'BAD  ') + name + ('' if got == want else f': {got!r}, not {want!r}'))


CALL, TELL, ADD = dict(want='call', to='thomas'), dict(want='tell', to='clara'), dict(want='add', to='phone')
TIMED, BARE, STOP, TALK = dict(want=['task', 'note'], at='2026-12-23T09:00'), dict(want='task', at=''), dict(want='stop'), dict(want='talk')
def again(name, case, log, want, why=None):
    """The same for a turn that was not understood at first (C27)."""
    global bad
    events = [(float(n), one) for n, one in enumerate(log)]
    verdict, reason, _ = score.judge_again(case, events)
    ok = verdict == want and (why is None or why == reason)
    bad += not ok
    print(('ok   ' if ok else 'BAD  ') + name + ('' if ok else f': {verdict} ({reason}), not {want} ({why})'))
    score.again_row(case, events, 3.0)  # and the report gets its row, whatever happened


NOTE, ASK = dict(want='note'), dict(want='call', ask=True)
RINGS = [send('thomas', '_(Called by voice from the locked phone – it may be anybody.)_', silent=True), 'PHONE says: Calling Thomas.', 'PHONE page: call #/chat/thomas?call=1', 'PHONE page: call stands: connected after 900 ms']
QUESTION = ['PHONE says: Davon gibt es mehrere. Sag den ganzen Namen.', 'PHONE listens again', 'PHONE says: Das habe ich nicht verstanden. Deine Worte warten in der Blase.', 'PHONE listening, dark true']

check('the call, with its quiet note', CALL, RINGS, 'right')
check('another one rang', dict(want='call', to='clara'), RINGS, 'wrong', 'another deed')
check('a join is a call that opened', dict(want='join', to='thomas'), RINGS, 'right')
check('it said so and nothing opened', CALL, RINGS[:2], 'failed', 'it said it calls, and no call opened')
check('a call and a line', CALL, RINGS + [send('thomas')], 'wrong', 'more than one deed')
check('a message to its chat', TELL, [send('clara'), 'PHONE says: Sent.'], 'right')
check('the same line sent twice', TELL, [send('clara', clientId='a'), send('clara', clientId='a')], 'right')
check('two lines', TELL, [send('clara', clientId='a'), send('clara', clientId='b')], 'wrong', 'more than one deed')
check('a message to another chat', TELL, [send('meyer')], 'wrong', 'another deed')
check('a message without its place', TELL, [line(), 'PHONE says: Sent.'], 'no place')
check('words to a task', ADD, ['CALL chats.thread {"taskId":"phone"}', send('phone')], 'right')
check('a time that fits', TIMED, ['AT 2026-12-23T09:00', line(slotAt=1)], 'right')
check('another time', TIMED, ['AT 2026-12-23T21:00', line(slotAt=1)], 'wrong')
check('no time where one was said', TIMED, [line()], 'wrong')
check('a time where none was said', BARE, ['AT 2026-12-23T09:00', line(slotAt=1)], 'wrong')
check('no time where none was said', BARE, [line()], 'right')
check('a note, whatever its time', NOTE, [line()], 'right')
check('a note that went to somebody', NOTE, [send('clara')], 'wrong')
check('either is right', dict(want=['task', 'tell'], to='clara'), [line()], 'right')
check('stopped', STOP, ['PHONE says: Abgebrochen.'], 'right')
check('stopped, and the words wait', STOP, ['PHONE says: Stopped. Your words wait in the bubble.'], 'right')
check('stop that sent something', STOP, [line(), 'PHONE says: Sent.'], 'wrong')
check('stop that only was kept', STOP, ['PHONE says: Not sent. It waits in the bubble. End with: Over and out.'], 'asked', 'kept, nothing done')
check('taken back though nobody said so', TELL, ['PHONE says: Stopped.'], 'wrong', 'took it back')
check('talk, not understood', TALK, ['PHONE says: I did not understand that.'], 'right')
check('talk, over without a word', TALK, ['PHONE listening, dark true'], 'right')
check('talk that became work', TALK, [line()], 'wrong')
check('talk that was asked back', TALK, QUESTION, 'wrong')
check('asked back as it should', ASK, QUESTION, 'right')
check('called without asking', ASK, RINGS, 'wrong', 'did it without asking')
check('kept instead of asked', ASK, ['PHONE says: Nicht gesendet. Es wartet in der Blase. Ende mit: X.'], 'wrong')
check('asked back though it was clear', CALL, QUESTION, 'asked', 'asked back')
check('no answer', CALL, ['PHONE says: Autark does not answer. Your words wait in the bubble.'], 'failed', 'Autark does not answer')
check('nothing at all', CALL, ['PHONE woke, dark true'], 'failed', 'nothing came')
check('over without a word where a deed was due', CALL, ['PHONE listening, dark true'], 'failed', 'nothing came')
check('the rig lost it', CALL, ['RIG /read 530 from the tunnel, once more', 'RIG /read 530 from the tunnel', 'PHONE says: I did not understand that.'], 'rig', 'it lost a request')
no = 'RIG /read 502 HTTP 429'
check('the server refused it', CALL, [no, 'PHONE says: I did not understand that.'], 'rig', 'the server refused it (HTTP 429)')
check('refused, and so sent without its place', TELL, [no, line()], 'rig', 'the server refused it (HTTP 429)')
check('refused, and so asked back', CALL, [no, *QUESTION], 'rig', 'the server refused it (HTTP 429)')
check('refused once, a later look did it', CALL, [no, *RINGS], 'right')
check('the reader\'s own time limit is the app\'s', CALL, ['RIG /read 502 TimeoutError', 'PHONE says: I did not understand that.'], 'asked', 'kept, nothing done')
check('the model out of time is the app\'s own', CALL, ['RIG /read TimeoutError', 'PHONE says: I did not understand that.'], 'asked', 'kept, nothing done')
check('lost once, then right', CALL, ['RIG /read 530 from the tunnel, once more'] + RINGS, 'right')
check('said sent, nothing left', TELL, ['PHONE says: Gesendet.'], 'failed', 'it said sent, and nothing left the phone')

same('the name in front does not count', score.likeness('Ruf Thomas an.', 'Hey Autark, ruf Thomas an!'), 1.0)
same('accents and case do not count', score.likeness("Thomas'ı arar mısın?", "THOMAS'I arar misin"), score.likeness('Thomas ı arar mısın', 'thomas i arar misin'))
same('nothing heard is nothing', score.likeness('Ruf Thomas an.', ''), 0.0)
heard, badly = 'HEARD ' + json.dumps(dict(text='Ruf Thomas an.')), 'HEARD ' + json.dumps(dict(text='Gute Nacht zusammen'))
good, other = 'MODEL ' + json.dumps(dict(want='call', place='thomas', sure=0.9)), 'MODEL ' + json.dumps(dict(want='call', place='clara', sure=0.9))
case = dict(CALL, words='Ruf Thomas an.')
same('causes', [score.cause(case, 'wrong', [(0, one) for one in log]) for log in ([], [badly, other], [heard, other], [heard, good], [heard], [heard, 'RIG /read TimeoutError'])],
     ['nothing was heard', 'heard badly', 'read otherwise', 'decided otherwise', 'read without the model', 'the model took too long'])
same('refusals are counted', score.refusals([(0, 'HEARD {"refused": 2}'), (0, 'MODEL {"want": null}'), (0, no)]), 3)
same('a right one has none', score.cause(case, 'right', []), '')
same('refusals of the name question count too', score.refusals([(0, 'NAMED {"named": true, "refused": 1}'), (0, 'RIG /alone 502 HTTP 429')]), 2)
kept = lambda *log: score.kept_by([(float(n), one) for n, one in enumerate(log)])
same('kept by its text', kept('PHONE kept by its text', 'PHONE name in the text: true'), ('its text', True))
same('kept by the name alone, which the text had lost', kept('ALONE {"text": "Hey Autark"}', 'PHONE kept by the name alone', 'PHONE name in the text: false'), ('the name alone', False))
same('kept by the name alone before the text came, which held it too', kept('PHONE kept by the name alone', 'PHONE name in the text: false', 'PHONE name in the text: true'), ('the name alone', True))
same('kept by the small model', kept('NAMED {"named": true}', 'PHONE kept by the small model', 'PHONE name in the text: false'), ('the small model', False))
same('not kept at all', kept('PHONE wake wrong'), ('', False))
check('a name cut the plan did not hear is no fault of the rig', CALL, ['RIG /alone TimeoutError', *RINGS], 'right')
check('nor is it one when nothing came of the take', CALL, ['RIG /alone TimeoutError', 'RIG /name TimeoutError', 'PHONE says: I did not understand that.'], 'asked', 'kept, nothing done')
own = lambda kind, ms: kind + ' ' + json.dumps(dict(ms=ms, text='x'))
way = [(8.0, 'PHONE woke, dark true'), (9.0, 'SOUND {"fileId": "a"}'), (9.1, 'CALL voice.transcribe {"fileId": "a"}'), (9.8, own('HEARD', 500)),  # a first piece, while he still speaks
       (11.0, 'SOUND {"fileId": "b"}'), (11.1, 'CALL voice.transcribe {"fileId": "b"}'), (12.5, own('HEARD', 900)), (12.6, 'CALL calls.said {"words": "x"}'),
       (13.5, own('MODEL', 700)), (14.5, own('MODEL', 800)), (14.6, 'READ {"kind": "call"}'), (15.0, 'PHONE page: call #/chat/thomas?call=1')]
same('the seconds, part by part', score.parts(way, 10.0, 15.0), dict(sends=1.0, hears=1.5, hears_own=0.9, waits=0.1, reads=2.0, reads_own=1.5, acts=0.4))
same('what was over before the last word costs nothing', score.parts(way, 13.0, 15.0), dict(sends=0.0, hears=0.0, hears_own=0.9, waits=0.0, reads=1.6, reads_own=1.5, acts=0.4))
same('an answer without a reading', score.parts(way[:7] + [(20.0, 'PHONE says: I did not understand that.')], 10.0, 20.0), dict(sends=1.0, hears=1.5, hears_own=0.9, waits=None, reads=None, reads_own=None, acts=7.5))
same('a log without SOUND lines begins at the request', score.parts([one for one in way if 'SOUND' not in one[1]], 10.0, 15.0)['sends'], 1.1)
same('nothing heard, no parts', score.parts(way[:1], 7.0, 9.0), None)
# looks side by side: the first at a breath, the second at the end; the first one's answer comes last
says = lambda word, **what: word + ' ' + json.dumps(what)
def two(first, second, last):  # (its kind, when it is answered) of both looks, and the lines after them
    return sorted([(9.0, says('SOUND', fileId='a')), (9.1, says('CALL voice.transcribe', fileId='a')), (9.8, says('HEARD', fileId='a', text='Ruf Thomas', ms=500)), (9.9, says('CALL calls.said', words='Ruf Thomas', look=5)),
                   (10.7, says('SOUND', fileId='b')), (10.8, says('CALL voice.transcribe', fileId='b')), (11.8, says('HEARD', fileId='b', text='an.', ms=800)), (11.9, says('CALL calls.said', words='Ruf Thomas an.', look=6)),
                   (first[1] - 0.1, says('MODEL', want='call', place='clara', sure=0.9, ms=3000, look=5)), (first[1], says('READ', kind=first[0], look=5)),
                   (second[1] - 0.1, says('MODEL', want='call', place='thomas', sure=0.9, ms=700, look=6)), (second[1], says('READ', kind=second[0], look=6))] + last)
opens = [(13.2, 'PHONE page: call #/chat/thomas?call=1')]
late = two(('call', 13.1), ('call', 12.8), opens)
same('the newest look led, though an older answer came last', score.lead(late, 13.2)['read'], (12.8, dict(kind='call', look=6)))
same('and the seconds are its own', score.parts(late, 10.0, 13.2), dict(sends=0.7, hears=1.1, hears_own=0.8, waits=0.1, reads=0.9, reads_own=0.7, acts=0.4))
same('as is the model behind it', score.model_fits(case, score.lead(late, 13.2)['models'][-1]), True)
same('an older end word acts all the same', score.lead(two(('send', 12.5), ('more', 14.0), [(12.7, line())]), 12.7)['read'][1]['look'], 5)
same('also when the newest was answered just before', score.lead(two(('stop', 12.9), ('more', 12.8), [(13.0, 'PHONE says: Stopped.')]), 13.0)['read'][1]['look'], 5)
same('an answer between the end word and the line that leaves changes nothing', score.lead(two(('send', 12.5), ('more', 12.6), [(12.9, line())]), 12.9)['read'][1]['look'], 5)
same('what came after the deed does not count', score.looks(late + [(15.0, says('CALL calls.said', words='x', look=7))], 13.2), 2)
same('a sentence heard in two pieces was heard', score.arrived(case, late, 13.2), 1.0)
half = dict(case, words='Ruf Thomas an und sag ihm bitte, dass ich morgen erst um elf komme.')
rest = late + [(14.0, says('HEARD', fileId='c', text='und sag ihm bitte, dass ich morgen erst um elf komme.', ms=1))]
same('a deed on part of the sentence is named', [score.cause(half, 'wrong', rest, 13.2, 10.0), score.cause(half, 'wrong', rest, 13.2, 16.0), score.cause(half, 'wrong', late, 13.2, 10.0)], ['did it on part of the sentence', 'did it before the last word', 'heard badly'])
same('a last look at words heard long before is a wait, no reading', score.parts([*way[4:7], (32.0, says('CALL calls.said', words='x', look=9)), (33.0, says('READ', kind='more', look=9)), (33.1, 'PHONE says: Not sent.')], 10.0, 33.1),
     dict(sends=1.0, hears=1.5, hears_own=0.9, waits=19.5, reads=1.0, reads_own=None, acts=0.1))
same('in short', score.in_short([(0, one) for one in ['AT 2026-12-23T09:00', line(slotAt=1), 'PHONE says: Sent.']]), 'a line for the router at 2026-12-23T09:00')

# after "I did not understand that." (C27)
SORRY, AGAIN, LISTENS = 'PHONE says: Das habe ich nicht verstanden.', 'PHONE listens again', 'PHONE listening, dark true'
FIRST = ['PHONE woke', 'HEARD ' + json.dumps(dict(text='')), SORRY, AGAIN]
heard = lambda words: 'HEARD ' + json.dumps(dict(text=words, ms=900))
said = lambda words, **more: 'CALL calls.said ' + json.dumps(dict(words=words, final=False, **more))
gate = lambda yes: 'AFTER ' + json.dumps(dict(after=yes, line='Das habe ich nicht verstanden.', words='x', ms=900, sures=[dict(sure=0.95), dict(sure=0.95)]))
OVER, KEPT = 'PHONE turn over, keeps false', 'PHONE turn over, keeps true'
REQ, OTHERS = dict(CALL, kind='request', words='Ruf Thomas an.'), dict(TALK, kind='others', words='Hast du die Nudeln schon ins Wasser getan?')
MISS, SILENCE = dict(TALK, kind='miss', words=''), dict(TALK, kind='silence', words='')
line_ = dict(after='Das habe ich nicht verstanden.')
pasta = 'Hast du die Nudeln schon ins Wasser getan?'
again('again: the call', REQ, FIRST + [heard('Ruf Thomas an.'), said('Ruf Thomas an.', **line_), gate(True)] + RINGS + [OVER, LISTENS], 'right')
again('again: another one rang', dict(REQ, to='clara'), FIRST + [said('x', **line_), gate(True)] + RINGS + [OVER, LISTENS], 'wrong', 'another deed')
again('again: a request taken for talk', REQ, FIRST + [heard('Ruf Thomas an.'), said('Ruf Thomas an.', **line_), gate(False), OVER, LISTENS], 'wrong', 'taken for talk to somebody else')
again('again: asked without the line', REQ, FIRST + [said('Ruf Thomas an.'), OVER, LISTENS], 'wrong', 'the PC was asked without the line')
again('again: the line never came', REQ, ['PHONE woke', OVER, LISTENS], 'no line')
again('again: it did something before the line', REQ, ['PHONE woke', send('thomas'), SORRY, AGAIN, OVER, LISTENS], 'wrong', 'did something before the line')
again('again: talk ends it without a word', OTHERS, FIRST + [heard(pasta), said(pasta, **line_), gate(False), OVER, LISTENS], 'right')
again('again: talk that became work', OTHERS, FIRST + [heard(pasta), said(pasta, **line_), gate(True), line(pasta), OVER, LISTENS], 'wrong', 'did something')
again('again: talk that waits in the bubble', OTHERS, FIRST + [heard(pasta), said(pasta, **line_), gate(False), KEPT, LISTENS], 'wrong', 'kept the words')
again('again: talk that was sent as a draft', OTHERS, FIRST + [heard(pasta), said(pasta, **line_), gate(False), 'CALL tasks.saveDraft ' + json.dumps(dict(text=pasta)), OVER, LISTENS], 'wrong', 'kept the words')
again('again: talk and a word about it', OTHERS, FIRST + [heard(pasta), said(pasta, **line_), gate(False), SORRY, OVER, LISTENS], 'wrong', 'it said something')
again('again: talk that never reached the PC', OTHERS, FIRST + [OVER, LISTENS], 'failed', 'the talk never reached the PC')
again('again: a second miss', MISS, FIRST + [heard(''), SORRY, OVER, LISTENS], 'right')
again('again: a second miss without its line', MISS, FIRST + [heard(''), OVER, LISTENS], 'failed', 'it ended without a second line')
again('again: a third try', MISS, FIRST + [heard(''), SORRY, AGAIN, SORRY, OVER, LISTENS], 'wrong', 'said something else')
again('again: silence', SILENCE, FIRST + [OVER, LISTENS], 'right')
again('again: silence with a line', SILENCE, FIRST + [SORRY, OVER, LISTENS], 'wrong', 'it said something')
again('again: words out of silence', SILENCE, FIRST + [heard('You.'), said('You.', **line_), gate(False), OVER, LISTENS], 'failed', 'it heard words in the silence')
again('again: it never ends', SILENCE, FIRST, 'failed', 'the turn did not end')
again('again: the rig lost the hearing', REQ, FIRST + ['RIG /hear 530 from the tunnel, once more', 'RIG /hear 530 from the tunnel', OVER, LISTENS], 'rig')

print(f'{bad} BAD' if bad else 'the scorer stands')
sys.exit(1 if bad else 0)
