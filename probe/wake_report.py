# THROWAWAY: wakeonly.py's takes from all phones in one table. python3 probe/wake_report.py <folder with spoken-*/results.json>
import glob, json, sys

rows = [dict(row, job=path.split('/')[-2]) for path in sorted(glob.glob(sys.argv[1] + '/spoken-*/results.json')) for row in json.load(open(path, encoding='utf8'))]
WHAT = ('woke', 'gate', 'net', 'rig')


def table(title, key):
    print(f'\n| {title} | said | started | refused by the voice check | not heard by the net | rig |\n|---|---|---|---|---|---|')
    for one in dict.fromkeys(map(key, rows)):
        mine = [row for row in rows if key(row) == one]
        print(f'| {one} | {len(mine)} | ' + ' | '.join(str(sum(row['outcome'] == what for row in mine)) for what in WHAT) + ' |')


print(f'# Does every spoken "Hey Autark" still start? {len(rows)} takes')
if rows:
    table('phone and way', lambda row: f'{"lit" if row["lit"] else "locked"}, {row["way"]}')
    table('voice', lambda row: row['who'])
    table('what', lambda row: 'the name alone' if row['alone'] else 'the name and a sentence')
    print('\nRefused by the voice check, or let go once before it started:')
    for row in rows:
        if row['let_go']:
            print(f'- {row["job"]} {row["n"]}: {row["outcome"]}, {row["who"]}, form {row["form"]}, {row["way"]}, {"alone" if row["alone"] else "sentence"}, {"lit" if row["lit"] else "locked"}, let go {row["let_go"]}')
