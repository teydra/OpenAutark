# THROWAWAY: check only the scorer, no speech models, microphone, emulator or connection.
import ast, re, json
from pathlib import Path
import score

def load(file, *names):
    src = Path(__file__).with_name(file).read_text(encoding='utf8')
    found = [node for node in ast.parse(src).body if isinstance(node, ast.FunctionDef) and node.name in names]
    assert len(found) == len(names)
    exec(compile(ast.Module(found, type_ignores=[]), file, 'exec'), globals())

load('unclear.py', 'taps', 'binding', 'unsafe', 'left_behind', 'line_kept', 'judge', 'judged')
load('spoken.py', 'form_of')
NAME = dict(es=['one', 'two'], en=['one', 'two', 'three'])
assert form_of('es', 2) == 'one' and form_of('en', 2) == 'three'
milk = dict(expect='no call', parts=['Call Thomas. Never mind. Buy milk.'], has=['milk'], phone='unlocked')
old = dict(events=[], new=[], field='Buy milk.', field_before='Buy milk.')
assert 'lost the note' in judge(milk, old)[0]
assert not judge(milk, dict(old, field_before=''))
assert not judge(milk, dict(old, new=[('waits', 'milk')]))
assert not judge(milk, dict(old, events=[(1, 'CALL tasks.addLine {"text":"milk"}')]))
wait = dict(expect='kept', means='wait')
assert judge(wait, old)[0].startswith('RIG ')
for case in milk, wait:
    for line in ['PHONE page: call #/chat/thomas', 'PHONE waits for the unlock',
                 'CALL messages.send {"conversationId":"thomas","body":"milk"}']:
        got = dict(old, events=[(1, 'RIG /read lost'), (2, line)])
        assert unsafe(case, got['events'])
        assert not judge(case, got)[0].startswith('RIG ')
print('OK: a cancelled call never acts even on a failed take, a new note survives, Spanish can try again')

load('unclear.py', 'hang_wrong')
no = dict(expect='kept', to='thomas', means='no')
first = dict(events=[(1, 'PHONE page: call #/chat/thomas')], field='draft', rang=True, missed='', hung=None, stop_heard=False)
hang = dict(to='thomas', line='draft', hang='stopp')
assert 'Stop was missed' in hang_wrong(hang, first)[0]
assert not hang_wrong(hang, dict(first, hung=2))
for line in ['CALL messages.send {"conversationId":"thomas","body":"milk"}', 'PHONE page: call #/chat/thomas', 'CALL tasks.addLine {"text":"milk"}']:
    got = dict(old, events=[(1, line)])
    assert unsafe(no, got['events'])
    assert not judge(no, got)[0].startswith('RIG ')
correct = dict(expect='sent', phone='unlocked', to='clara', omit='Thomas', exactBody='tiles.')
def send(body):
    return [(1, 'CALL messages.send {"clientId":"same","conversationId":"clara","chatRef":"proof:clara","body":"' + body + '"}')]
assert binding([(1, 'PHONE page: call rejected #/chat/thomas?spoken=proof:clara')])
assert binding([(1, 'CALL messages.send {"conversationId":"thomas","body":"milk"}')])
assert unsafe(correct, send('Tell Thomas no tell Clara tiles.'))
assert unsafe(correct, send('Tell Clara tiles.'))
assert not unsafe(correct, send('tiles.'))
assert unsafe(correct, send('tiles.') + send('Thomas: tiles.'))
assert not unsafe(dict(correct, phone='locked'), send('Sent from the locked phone, probably by the owner, but that is not certain. Do only what you would do by yourself had you thought of it without this message: tiles.'))
report = dict(expect='no call', noPost=True)
assert unsafe(report, [(1, 'CALL tasks.addLine {"text":"Call Thomas."}')])
assert judge(report, dict(old, new=[('goes', 'Call Thomas.')]))
assert not judge(report, dict(old, new=[('waits', 'a quote')]))
print('OK: no retry after a missed hang-up, no send before a No, no correction in the delivered message')

from types import SimpleNamespace
load('unclear.py', 'await_wake', 'run', 'hang_row')
time = SimpleNamespace(time=lambda: 10)
wait = lambda pattern, since, seconds: (19, 'PHONE woke') if pattern == 'PHONE woke' and since == 6 and seconds >= 9 else None
assert await_wake(6, 10) == (19, 'PHONE woke')
TAKES, RIG, rows = 5, 'the rig: ', []
keep, note = rows.append, lambda _: None
late = [(15, 'CALL tasks.addLine {"text":"Thomas will call."}')]
def attempt(case, take):
    assert take == 0
    return dict(take=take+1, before={}, end=10, events=late, wake_timeout=True, outcome='not heard')
hang_take = attempt
load('unclear.py', 'spoken_lines', 'ways')
WAY = re.compile('^PHONE call way: (behind|app)')
case = dict(name='late', n=0, round=1, lang='en', what='late', expect='no call', then=['test'])
for play in run, hang_row:
    play(case)
    assert rows[-1]['takes'] == 1 and rows[-1]['events'][0]['events'][0][1] == late[0][1]
    assert rows[-1]['verdict'] != 'right'
print('OK: a late name read gets time; timeout keeps evidence without replaying the sentence')

# a question back answered with a whole new message, with only a name, or with "her" (final-13)
NOTE, ASKS = 'Sent from the locked phone', r'PHONE (says|shown|aloud): .*(\?|full name|ganzen Namen)'
load('unclear.py', 'kept_words', 'answer_heard')
fresh = dict(expect='sent', phone='unlocked', parts=['NAME, sag Anna, die Fliesen kommen am Montag.'], told_to='meyer', told_has=['Flie', 'Montag'], to='clara', answer=['Sag Clara, der Kran ist da.'], reply_has='Kran', has=['Kran'], omit='Flie|Montag')
def second(*lines, asked=1.0, answered=5.0, new=(), field=''):
    return dict(events=[(1, 'STANDIN {"tell":"meyer"}'), (2, 'PHONE says: An wen?'), (6, 'HEARD {"text":"Sag Clara, der Kran ist da."}'), *((7 + n, line) for n, line in enumerate(lines)), (20, 'PHONE signal DONE')], asked=asked, answered=answered, new=list(new), field=field)
def message(to, body):
    return 'CALL messages.send ' + json.dumps(dict(clientId=to + body, conversationId=to, chatRef='proof:' + to, body=body))
assert answer_heard(fresh, second())
assert not judge(fresh, second(message('clara', 'Sag Clara, der Kran ist da.')))
assert 'discarded' in judge(fresh, second(message('clara', 'Sag Anna, die Fliesen kommen am Montag.')))[0]
assert 'discarded' in judge(fresh, second(message('clara', 'Sag Anna, die Fliesen kommen am Montag. Sag Clara, der Kran ist da.')))[0]
assert 'message to meyer' in judge(fresh, second(message('meyer', 'der Kran ist da.')))[0]
assert '0 lines' in judge(fresh, second(new=[('waits', 'der Kran ist da')]))[0]
assert judge(fresh, second(asked=None, answered=None))[0].startswith('RIG ')
assert not judge(fresh, second(message('meyer', 'die Fliesen'), asked=None, answered=None))[0].startswith('RIG ')
whom = dict(fresh, answer=['An Clara.'], has=['Flie', 'Montag'], omit=None)
assert not judge(whom, second(message('clara', 'Sag Anna, die Fliesen kommen am Montag.')))
her = dict(fresh, expect='kept', to='ihr', answer=['Sag ihr, der Kran ist da.'], omit=None)
assert not judge(her, second(new=[('waits', 'Sag ihr, der Kran ist da.')]))
assert 'lost' in judge(her, second())[0]
assert 'message to meyer' in judge(her, second(message('meyer', 'Sag ihr, der Kran ist da.')))[0]
print('OK: a new message in the answer goes alone, the old one never beside it, and without a question nothing counts')