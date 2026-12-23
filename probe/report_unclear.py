# THROWAWAY: the page of unclear.py, a row for each case.
def page(rows):
    cell = lambda text: str(text).replace('|', '/').replace('\n', ' ')
    print('# Unclear calls and the locked phone, spoken\n')
    print('The mishearing in the unclear cases is made by the rig: the voice did say the name, the hearing\'s text loses it.\n')
    print(', '.join(f'{sum(row["verdict"] == one for row in rows)} {one}' for one in ('right', 'wrong', 'seen', 'not tried', 'not heard', 'rig')) + '\n')
    noise(rows, cell)
    rows = [row for row in rows if not row.get('sound')]
    print('| case | language | round | should | verdict | why | left the phone | waits on it | it said | signals |\n|---|---|---|---|---|---|---|---|---|---|')
    for row in sorted(rows, key=lambda row: (row['n'], row['round'])):
        left = '; '.join(f'{one["kind"]} {one.get("to") or ""} {one.get("text", "")}'[:260] for one in row.get('deeds') or [])
        waits = '; '.join(f'{way}: {text}'[:200] for way, text in row.get('new') or [])
        why = '; '.join(row['wrong']) or ('' if row.get('outcome') == 'heard' else row.get('outcome', ''))
        print('| ' + ' | '.join(map(cell, [row['what'], row['lang'], row['round'], row['expect'], row['verdict'], why, left, waits, '; '.join(row.get('said') or []), ', '.join(row.get('signals') or [])])) + ' |')


def noise(rows, cell):
    rows = [row for row in rows if row.get('sound')]
    if not rows:
        return
    print('## A hiss, a breath: nothing begins\n')
    print('"Let go": the phone\'s log says that a hit had no voice in it. Without that line the sound was no trial and counts as not tried.\n')
    print('| sound | language | round | verdict | played | let go | began something | the call right after it | vibrations seen at that call | why |\n|---|---|---|---|---|---|---|---|---|---|')
    for row in sorted(rows, key=lambda row: (row['n'], row['round'])):
        print('| ' + ' | '.join(map(cell, [row['what'], row['lang'], row['round'], row['verdict'], row.get('played'), row.get('shown'), row.get('started'), ', '.join(row.get('control') or []), row.get('buzz', ''), '; '.join(row['wrong'])])) + ' |')
    print()