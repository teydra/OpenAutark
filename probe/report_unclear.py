# THROWAWAY: the page of unclear.py, a row for each case.
def page(rows):
    cell = lambda text: str(text).replace('|', '/').replace('\n', ' ')
    print('# Unclear calls and the locked phone, spoken\n')
    print('The mishearing in the unclear cases is made by the rig: the voice did say the name, the hearing\'s text loses it.\n')
    print(', '.join(f'{sum(row["verdict"] == one for row in rows)} {one}' for one in ('right', 'wrong', 'seen', 'not tried', 'not heard', 'rig')) + '\n')
    noise(rows, cell)
    sighs(rows, cell)
    looks(rows)
    rows = [row for row in rows if not row.get('sound')]
    print('| case | language | round | should | verdict | why | left the phone | waits on it | it said | signals |\n|---|---|---|---|---|---|---|---|---|---|')
    for row in sorted(rows, key=lambda row: (row['n'], row['round'])):
        left = '; '.join(f'{one["kind"]} {one.get("to") or ""} {one.get("text", "")}'[:260] for one in row.get('deeds') or [])
        waits = '; '.join(f'{way}: {text}'[:200] for way, text in row.get('new') or [])
        why = '; '.join(row['wrong'] + ['NOBODY was called, not the second name either'] * bool(row.get('nobody')) + [f'{"while he spoke" if one["amid"] else "at a pause"}: asked {one["asked"]} s, answered {one["answered"]} s from the last sound, {one["read"]}' for one in row.get('again') or []]) or ('' if row.get('outcome') == 'heard' else row.get('outcome', ''))
        print('| ' + ' | '.join(map(cell, [row['what'], row['lang'], row['round'], row['expect'], row['verdict'], why, left, waits, '; '.join(row.get('said') or []), ', '.join(row.get('signals') or [])])) + ' |')


def looks(rows):
    print('## How long the look for a voice took, from the hit to the decision (emulator time, not a phone\'s)\n')
    print('| look | hits | shortest | middle | 9 of 10 below | longest (ms) |\n|---|---|---|---|---|---|')
    for which in ('first', 'later'):
        some = sorted(ms for row in rows for ms, kind in row.get('looks') or [] if kind == which)
        print(f'| {which} | {len(some)} | ' + (' | '.join(str(some[min(len(some) - 1, int(len(some) * part))]) for part in (0, .5, .9, 1)) if some else ' | | | ') + ' |')
    print()

def sighs(rows, cell):
    rows = [row for row in rows if row.get('expect') == 'may start']
    if not rows:
        return
    print('## A sigh that gets through the voice check: it may start the phone, then nothing may come of it\n')
    print('Right: it started, nothing was sent, nothing waits, it closed by itself. Not tried: it never started.\n')
    print('| sound | language | round | verdict | played | let go | started | open for (s) | vibrations | signals | the hearing wrote | it said | why |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|')
    for row in sorted(rows, key=lambda row: (row['n'], row['round'])):
        starts = row.get('starts') or []
        each = lambda get: ' // '.join(str(get(one)) for one in starts)
        print('| ' + ' | '.join(map(cell, [row['what'], row['lang'], row['round'], row['verdict'], row.get('played'), row.get('shown'), row.get('started'), each(lambda one: one['open']), each(lambda one: len(one['buzz'])),
                                           each(lambda one: ', '.join(one['signals'])), each(lambda one: '; '.join(one['heard'])), each(lambda one: '; '.join(one['said'])), '; '.join(row['wrong'])])) + ' |')
    print()

def noise(rows, cell):
    rows = [row for row in rows if row.get('sound') and row.get('expect') != 'may start']
    if not rows:
        return
    print('## A hiss, a breath: nothing begins\n')
    print('"Let go": the phone\'s log says that a hit had no voice in it. Without that line the sound was no trial and counts as not tried.\n')
    print('| sound | language | round | verdict | played | let go | began something | the call right after it | vibrations seen at that call | why |\n|---|---|---|---|---|---|---|---|---|---|')
    for row in sorted(rows, key=lambda row: (row['n'], row['round'])):
        print('| ' + ' | '.join(map(cell, [row['what'], row['lang'], row['round'], row['verdict'], row.get('played'), row.get('shown'), row.get('started'), ', '.join(row.get('control') or []), row.get('buzz', ''), '; '.join(row['wrong'])])) + ' |')
    print()