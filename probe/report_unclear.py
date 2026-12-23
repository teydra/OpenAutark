# THROWAWAY: the page of unclear.py, a row for each case.
def page(rows):
    cell = lambda text: str(text).replace('|', '/').replace('\n', ' ')
    print('# Unclear calls and the locked phone, spoken\n')
    print('The mishearing in the unclear cases is made by the rig: the voice did say the name, the hearing\'s text loses it.\n')
    print(', '.join(f'{sum(row["verdict"] == one for row in rows)} {one}' for one in ('right', 'wrong', 'seen', 'not heard', 'rig')) + '\n')
    print('| case | language | round | should | verdict | why | left the phone | waits on it | it said | signals |\n|---|---|---|---|---|---|---|---|---|---|')
    for row in sorted(rows, key=lambda row: (row['n'], row['round'])):
        left = '; '.join(f'{one["kind"]} {one.get("to") or ""} {one.get("text", "")}'[:260] for one in row.get('deeds') or [])
        waits = '; '.join(f'{way}: {text}'[:200] for way, text in row.get('new') or [])
        why = '; '.join(row['wrong']) or ('' if row.get('outcome') == 'heard' else row.get('outcome', ''))
        print('| ' + ' | '.join(map(cell, [row['what'], row['lang'], row['round'], row['expect'], row['verdict'], why, left, waits, '; '.join(row.get('said') or []), ', '.join(row.get('signals') or [])])) + ' |')
