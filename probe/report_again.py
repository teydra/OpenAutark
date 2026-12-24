# THROWAWAY: the page for the rows of C27 (task 8.1.12): after "I did not understand that." the phone listens once more, without the name.
import score

cell = lambda text: str(text).replace('|', '/').replace('\n', ' ')
short = lambda value: '–' if value is None else f'{value:.1f}'
WANTED = dict(request='it is carried out', others='it ends without a word and keeps nothing', miss='it says the line a second time and ends', silence='it ends without a word')


def middle(values):
    values = sorted(value for value in values if value is not None)
    return f'{values[len(values) // 2]:.1f} s ({values[-1]:.1f} at most)' if values else '–'


def page(rows):
    rig = [row for row in rows if row['verdict'] in ('rig', 'not heard', 'no line')]
    counted = [row for row in rows if row not in rig]
    print('# After "I did not understand that.": a second try without the name\n')
    print(f'{len(rows)} turns on a locked phone. Each begins with "Hey Autark" and a sound without words; the rest is said only after the phone\'s line, by another voice and without the name. '
          'Judged on what the phone did.\n')
    print('| what came after the line | what is right | turns | right | not right | no turn to judge | until it acted | until the turn was over |')
    print('|---|---|---|---|---|---|---|---|')
    for lang in [*dict.fromkeys(row['lang'] for row in rows), None]:
        for kind, name in score.KINDS.items():
            some = [row for row in rows if row['kind'] == kind and lang in (None, row['lang'])]
            real = [row for row in some if row in counted]
            good = [row for row in real if row['verdict'] == 'right']
            print(f'| {"**all**" if lang is None else lang}: {name} | {WANTED[kind]} | {len(some)} | **{len(good)}** | {len(real) - len(good)} | {len(some) - len(real)} | '
                  + f'{middle([row.get("seconds") for row in good]) if kind == "request" else "–"} | {middle([row.get("over") for row in good])} |')

    gate = [(row, one) for row in counted for one in row.get('gate') or []]
    print(f'\nThe PC was asked {len(gate)} times whether the words go on with the line; half of the answers came within {middle([one["ms"] / 1000 for _, one in gate])}. '
          f'It was asked without the line {sum(not one.get("after") for row in counted for one in row.get("asked") or [])} times.\n')

    print('## Every turn\n')
    print('| language | after the line | voice | said | heard as | the PC: goes on with it? | read as | the phone | judged | s |')
    print('|---|---|---|---|---|---|---|---|---|---|')
    for row in rows:
        says = ', '.join(f'{"yes" if one["after"] else "no"}{", names " + one["known"] if one.get("known") else ""} ({"/".join("–" if s.get("sure") is None else str(s["sure"]) for s in one["sures"])})' for one in row.get('gate') or []) or '–'
        read = ', '.join(one.get('kind', '?') for one in row.get('read') or []) or '–'
        print('| ' + ' | '.join(cell(one) for one in [row['lang'], row['kind'], row.get('second') or '–', row['words'] or '–', ' / '.join(row.get('heard') or []) or '–', says, read, row.get('did') or '–',
                                                        row['verdict'] + (f': {row["why"]}' if row['why'] else ''), short(row.get('seconds') if row['kind'] == 'request' else row.get('over'))]) + ' |')

    print('\n## The first miss\n')
    takes = [(row, take) for row in rows for take in row.get('takes') or []]
    print('| take | how many | heard as |')
    print('|---|---|---|')
    for outcome in dict.fromkeys(take['outcome'] for _, take in takes):
        mine = [take for _, take in takes if take['outcome'] == outcome]
        words = sorted({text for take in mine for text in (take.get('heard') or [])[:1]}) if not outcome.startswith('the rig') and outcome != 'not heard' else []
        print(f'| {cell(outcome)} | {len(mine)} | {cell(" / ".join(words[:12])) or "–"} |')
    opened = [row for row in counted if (row.get('after') or {}).get('keyguard') != 'true']
    looked = [row for row in counted if row['kind'] == 'others' and row.get('files') is not None]
    print(f'\nAfter talk to somebody else the app\'s own files were searched for the words {len(looked)} times; they stood there {sum(bool(row["files"]) for row in looked)} times.')
    print(f'\nThe phone was still locked after {len(counted) - len(opened)} of {len(counted)} turns.')
