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
same('a right one has none', score.cause(case, 'right', []), '')
own = lambda kind, ms: kind + ' ' + json.dumps(dict(ms=ms, text='x'))
way = [(8.0, 'PHONE woke, dark true'), (9.0, 'SOUND {"fileId": "a"}'), (9.1, 'CALL voice.transcribe {"fileId": "a"}'), (9.8, own('HEARD', 500)),  # a first piece, while he still speaks
       (11.0, 'SOUND {"fileId": "b"}'), (11.1, 'CALL voice.transcribe {"fileId": "b"}'), (12.5, own('HEARD', 900)), (12.6, 'CALL calls.said {"words": "x"}'),
       (13.5, own('MODEL', 700)), (14.5, own('MODEL', 800)), (14.6, 'READ {"kind": "call"}'), (15.0, 'PHONE page: call #/chat/thomas?call=1')]
same('the seconds, part by part', score.parts(way, 10.0, 15.0), dict(sends=1.0, hears=1.5, hears_own=0.9, reads=2.1, reads_own=1.5, acts=0.4))
same('what was over before the last word costs nothing', score.parts(way, 13.0, 15.0), dict(sends=0.0, hears=0.0, hears_own=0.9, reads=1.6, reads_own=1.5, acts=0.4))
same('an answer without a reading', score.parts(way[:7] + [(20.0, 'PHONE says: I did not understand that.')], 10.0, 20.0), dict(sends=1.0, hears=1.5, hears_own=0.9, reads=None, reads_own=None, acts=7.5))
same('a log without SOUND lines begins at the request', score.parts([one for one in way if 'SOUND' not in one[1]], 10.0, 15.0)['sends'], 1.1)
same('nothing heard, no parts', score.parts(way[:1], 7.0, 9.0), None)
same('in short', score.in_short([(0, one) for one in ['AT 2026-12-23T09:00', line(slotAt=1), 'PHONE says: Sent.']]), 'a line for the router at 2026-12-23T09:00')
print(f'{bad} BAD' if bad else 'the scorer stands')
sys.exit(1 if bad else 0)
