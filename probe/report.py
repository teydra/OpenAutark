# THROWAWAY: one page out of every job's results.json: python probe/report.py <folder with the artifacts> > report.md
import glob, json, sys
import score

rows = sorted((row for name in glob.glob(sys.argv[1] + '/**/results.json', recursive=True) for row in json.load(open(name, encoding='utf8'))), key=lambda row: row['n'])
langs = list(dict.fromkeys(row['lang'] for row in rows))
cell = lambda text: str(text).replace('|', '/').replace('\n', ' ')


if any(row.get('case') for row in rows):
    import report_unclear
    report_unclear.page(rows)
    sys.exit(0)


if any(row.get('kind') for row in rows):
    import report_again
    report_again.page(rows)
    sys.exit(0)


def at(share, values):
    values = sorted(values)
    return f'{values[min(len(values) - 1, int(share * len(values)))]:.1f} s' if values else '–'


def count(some, verdict):
    return sum(row['verdict'] == verdict for row in some)


print('# Spoken to a locked phone: what it did\n')
print(f'{len(rows)} sentences. "Right" is judged on what the phone did, not on what the model answered. Seconds run from the end of speech to the deed (or to the answer), through the rig\'s tunnel.\n')
print('| language | sentences | right | asked back or kept | sent without its place | wrong | failed | name not heard | refused by the server | the rig failed | the model\'s reading behind it fits |')
print('|---|---|---|---|---|---|---|---|---|---|---|')
no = lambda row: row['verdict'] == 'rig' and 'refused' in row['why']
for name, some in [*((lang, [row for row in rows if row['lang'] == lang]) for lang in langs), ('**all**', rows)]:
    woke = [row for row in some if row['verdict'] not in ('not heard', 'rig')]
    print(f'| {name} | {len(some)} | ' + ' | '.join(str(count(some, verdict)) for verdict in score.VERDICTS) + f' | {count(some, "not heard")} | {sum(map(no, some))} | {count(some, "rig") - sum(map(no, some))} | {sum(bool(row.get("model_fits")) for row in woke)} of {len(woke)} |')
woke = [row for row in rows if row['verdict'] not in ('not heard', 'rig')]
print(f'\nOf the {len(woke)} sentences the phone woke for, **{count(woke, "right")} came out right**.\n')

held = [row for row in woke if row.get('refused')]
often = sum(score.refusals(take['events']) for row in rows for take in row['takes'])
print(f'The server refused {often} requests (HTTP 429). {len(held)} sentences got their answer only after that: they count above, but not in the seconds, which would hold the rig\'s waiting.\n')
print('| seconds after the last word | how many | half of them within | 95 of 100 within |')
print('|---|---|---|---|')
free = [row for row in woke if not row.get('refused')]
for name, values in [('a call opens', [row['seconds'] for row in free if row.get('deed') == 'call' and row.get('seconds') is not None]),
                     ('the call stands', [row['stands'] for row in free if row.get('stands') is not None]),
                     ('a line leaves the phone', [row['seconds'] for row in free if row.get('deed') in ('message', 'line') and row.get('seconds') is not None]),
                     ('only an answer', [row['seconds'] for row in free if row.get('deed') == '' and row.get('seconds') is not None])]:
    print(f'| {name} | {len(values)} | {at(0.5, values)} | {at(0.95, values)} |')

twice = [row for row in woke if (row.get('looks') or 0) > 1]
print(f'\nThe phone has the words so far read at every pause, sometimes side by side. In {len(twice)} of {len(woke)} sentences it did so more than once before the deed (at most {max([row.get("looks") or 0 for row in woke], default=0)} times); the hearing and the reading below are those of the look whose answer led to it.')

print('\n| seconds until it acts (call, line or answer) | how many | half of them within | 95 of 100 within |')
print('|---|---|---|---|')
for name in langs:
    values = [row['seconds'] for row in free if row['lang'] == name and row.get('seconds') is not None]
    print(f'| {name} | {len(values)} | {at(0.5, values)} | {at(0.95, values)} |')

print('\n## Where the seconds go\n')
print('Middle value (95 of 100 within) of every part, from the last word to the deed or the answer. "Its own" is what the reader needed on its PC; the rest of that way is the tunnel and the phone\'s link.\n')
timed = [row for row in free if row.get('parts') and row.get('seconds') is not None]
kinds = [('everything', timed)] + [(name, [row for row in timed if row.get('deed') in deeds]) for name, deeds in (('a call opens', ['call']), ('a line leaves', ['message', 'line']), ('only an answer', ['']))]
both = lambda values: f'{at(0.5, values)} ({at(0.95, values)})' if values else '–'
print('| part | ' + ' | '.join(f'{name} ({len(some)})' for name, some in kinds) + ' |')
print('|---|' + '---|' * len(kinds))
names = dict(sends='until the phone has sent the sound', hears='hearing, the whole way', hears_own='– its own', waits='until the phone has them read', reads='reading, the whole way', reads_own='– its own', acts='from there until the deed')
for part in score.PARTS:
    print(f'| {names[part]} | ' + ' | '.join(both([row['parts'][part] for row in some if row['parts'].get(part) is not None]) for _, some in kinds) + ' |')
print('| **all of it** | ' + ' | '.join(both([row['seconds'] for row in some]) for _, some in kinds) + ' |')
print('\nThe middles of the parts need not add up to the middle of the whole. Sentence by sentence they do, the slowest first:\n')
print('| language | said | the phone | all | sent | hearing (own) | looks | wait | reading (own) | until the deed |')
print('|---|---|---|---|---|---|---|---|---|---|')
short = lambda value: '–' if value is None else f'{value:.1f}'
for row in sorted(timed, key=lambda row: -row['seconds']):
    p = row['parts']
    print('| ' + ' | '.join(cell(one) for one in [row['lang'], row['words'], row['did'], short(row['seconds']), short(p['sends']), f'{short(p["hears"])} ({short(p["hears_own"])})', row.get('looks', '–'), short(p.get('waits')),
                                                    f'{short(p["reads"])} ({short(p["reads_own"])})', short(p['acts'])]) + ' |')

misses = [row for row in rows if row['verdict'] not in ('right', 'not heard', 'rig')]
print(f'\n## What did not come out right ({len(misses)})\n')
if misses:
    print('| language | said | wanted | the phone | judged | where it went off | heard as |')
    print('|---|---|---|---|---|---|---|')
for row in misses:
    want = ' or '.join(score.wants(row)) + (f' {row["to"]}' if row.get('to') else '') + (f' at {row["at"]}' if row.get('at') else '') + (', to be asked back' if row.get('ask') else '')
    print('| ' + ' | '.join(cell(one) for one in [row['lang'], row['words'], want, row['did'], f'{row["verdict"]}: {row["why"]}', row['cause'], ' / '.join(row.get('heard') or [])]) + ' |')

print('\n## The name (not this part\'s measure)\n')
RIG = 'the rig: '
last = [row['takes'][-1]['take'] for row in woke if row['takes']]
print('Said up to five times. In a language other than German and English the first two are in the sentence\'s own accent, the other three have a German voice for the name alone. '
      + 'Heard at the ' + ', '.join(f'{name}: {last.count(n)}' for n, name in enumerate(['first', 'second', 'third', 'fourth', 'fifth'], 1)) + f'; never: {count(rows, "not heard")}.\n')
every = [(row, take) for row in rows for take in row['takes']]
kept = [(row, take) for row, take in every if take['outcome'] == 'heard']
saved = [(row, take) for row, take in kept if not take.get('in_text')]
ways = [take.get('kept') or 'nothing it said' for _, take in kept]
alone = [json.loads(line[6:]) for _, take in every for _, line in take['events'] if line.startswith('ALONE ')]
asked = [json.loads(line[6:]) for _, take in every for _, line in take['events'] if line.startswith('NAMED ')]
gone = {way: sum(line.startswith(f'RIG /{way} ') and not line.endswith(', once more') for _, take in every for _, line in take['events']) for way in ('alone', 'name')}
print(f'The phone kept {len(kept)} takes: ' + ', '.join(f'{ways.count(way)} by {way}' for way in sorted(set(ways), key=lambda way: -ways.count(way))) + '. '
      + f'**In {len(saved)} of them the text never held the name: the check before 8.1.3 would have taken those back.** It took back {sum(take["outcome"] == "taken back" for _, take in every)}.\n')
print(f'The name alone was heard {len(alone)} times, half of them within {at(0.5, [one["ms"] / 1000 for one in alone])} and 95 of 100 within {at(0.95, [one["ms"] / 1000 for one in alone])} through the tunnel (two seconds are the phone\'s limit); {gone["alone"]} more gave nothing. '
      + f'The small model was asked for the name {len(asked)} times, yes {sum(one["named"] for one in asked)} times, half of them within {at(0.5, [one["ms"] / 1000 for one in asked])}; {gone["name"]} answers never came.\n')
if saved:
    print('| language | said | take | kept by | the text of the take |')
    print('|---|---|---|---|---|')
    for row, take in saved:
        print('| ' + ' | '.join(cell(one) for one in [row['lang'], row['words'], take['take'], take.get('kept'), ' / '.join(take.get('heard') or ['nothing'])]) + ' |')
    print()
missed = [(row, take) for row, take in every if take['outcome'] in ('taken back', 'not heard')]
if missed:
    print('| language | said | take | the name as | what happened | heard as |')
    print('|---|---|---|---|---|---|')
for row, take in missed:
    back = take['outcome'] == 'taken back'
    print('| ' + ' | '.join(cell(one) for one in [row['lang'], row['words'], take['take'], take['name'], 'woke, and took it back' if back else 'did not wake',
                                                    ' / '.join(take.get('heard') or ['nothing']) if back else 'no words: nothing left the phone']) + ' |')

faults = [(row, take) for row, take in every if take['outcome'].startswith(RIG)]
print(f'\n## The rig\'s own faults: {len(faults)} takes said again, {count(rows, "rig")} sentences without a result\n')
for row, take in faults:
    print(f'- [{row["lang"]}] {cell(row["words"])}, take {take["take"]}: {cell(take["outcome"].removeprefix(RIG))}')
for row in rows:
    if row['verdict'] == 'rig':
        print(f'- **without a result** [{row["lang"]}] {cell(row["words"])}: {cell(row["why"])}')
late = [take['late'] for _, take in every if take.get('late') is not None]
if late:
    print(f'\nThe emulator had taken a clip in {at(0.5, late)} after its last word in the middle, {at(1, late)} at most (0.6 s of that is the silence after it).')
opened = [row for row in woke if (row.get('after') or {}).get('keyguard') not in (None, 'true')]
print(f'The phone was still locked after {sum((row.get("after") or {}).get("keyguard") == "true" for row in woke)} of {len(woke)} sentences' + (f'; not after: {", ".join(cell(row["words"]) for row in opened)}' if opened else '') + '.')
print('\nWhat the deed cannot show: a line without a place leaves the phone the same way as a task and as a note, so those two count as one.')
