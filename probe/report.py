# THROWAWAY: one page out of every job's results.json: python probe/report.py <folder with the artifacts> > report.md
import glob, json, sys
import score

rows = sorted((row for name in glob.glob(sys.argv[1] + '/**/results.json', recursive=True) for row in json.load(open(name, encoding='utf8'))), key=lambda row: row['n'])
langs = list(dict.fromkeys(row['lang'] for row in rows))
cell = lambda text: str(text).replace('|', '/').replace('\n', ' ')


def at(share, values):
    values = sorted(values)
    return f'{values[min(len(values) - 1, int(share * len(values)))]:.1f} s' if values else '–'


def count(some, verdict):
    return sum(row['verdict'] == verdict for row in some)


print('# Spoken to a locked phone: what it did\n')
print(f'{len(rows)} sentences. "Right" is judged on what the phone did, not on what the model answered. Seconds run from the end of speech to the deed (or to the answer), through the rig\'s tunnel.\n')
print('| language | sentences | right | asked back or kept | sent without its place | wrong | failed | name not heard | the model\'s last reading fits |')
print('|---|---|---|---|---|---|---|---|---|')
for name, some in [*((lang, [row for row in rows if row['lang'] == lang]) for lang in langs), ('**all**', rows)]:
    woke = [row for row in some if row['verdict'] != 'not heard']
    print(f'| {name} | {len(some)} | ' + ' | '.join(str(count(some, verdict)) for verdict in score.VERDICTS) + f' | {count(some, "not heard")} | {sum(bool(row.get("model_fits")) for row in woke)} of {len(woke)} |')
woke = [row for row in rows if row['verdict'] != 'not heard']
print(f'\nOf the {len(woke)} sentences the phone woke for, **{count(woke, "right")} came out right**.\n')

print('| seconds after the last word | how many | half of them within | 95 of 100 within |')
print('|---|---|---|---|')
for name, values in [('a call opens', [row['seconds'] for row in woke if row.get('deed') == 'call' and row.get('seconds') is not None]),
                     ('the call stands', [row['stands'] for row in woke if row.get('stands') is not None]),
                     ('a line leaves the phone', [row['seconds'] for row in woke if row.get('deed') in ('message', 'line') and row.get('seconds') is not None]),
                     ('only an answer', [row['seconds'] for row in woke if row.get('deed') == '' and row.get('seconds') is not None])]:
    print(f'| {name} | {len(values)} | {at(0.5, values)} | {at(0.95, values)} |')

misses = [row for row in rows if row['verdict'] not in ('right', 'not heard')]
print(f'\n## What did not come out right ({len(misses)})\n')
if misses:
    print('| language | said | wanted | the phone | judged | where it went off | heard as |')
    print('|---|---|---|---|---|---|---|')
for row in misses:
    want = ' or '.join(score.wants(row)) + (f' {row["to"]}' if row.get('to') else '') + (f' at {row["at"]}' if row.get('at') else '') + (', to be asked back' if row.get('ask') else '')
    print('| ' + ' | '.join(cell(one) for one in [row['lang'], row['words'], want, row['did'], f'{row["verdict"]}: {row["why"]}', row['cause'], ' / '.join(row.get('heard') or [])]) + ' |')

print('\n## The name (not this part\'s measure)\n')
first = {n: sum(1 for row in woke if row['takes'] and row['takes'][-1]['take'] == n) for n in (1, 2, 3)}
print(f'Heard the first time it was said: {first[1]}, the second: {first[2]}, the third: {first[3]}, never: {len(rows) - len(woke)}.')
for row in rows:
    if row['verdict'] == 'not heard':
        print(f'- [{row["lang"]}] {cell(row["words"])}: {row["why"]}')
back = sum(take['outcome'] == 'taken back' for row in rows for take in row['takes'])
print(f'\nWoke and took it back, because the hearing found no name: {back} times.')
opened = [row for row in woke if (row.get('after') or {}).get('keyguard') not in (None, 'true')]
print(f'The phone was still locked after {sum((row.get("after") or {}).get("keyguard") == "true" for row in woke)} of {len(woke)} sentences' + (f'; not after: {", ".join(cell(row["words"]) for row in opened)}' if opened else '') + '.')
print(f'Said again because the rig\'s tunnel lost a request: {sum(row.get("again", 0) for row in rows)}.')
print('\nWhat the deed cannot show: a line without a place leaves the phone the same way as a task and as a note, so those two count as one.')
