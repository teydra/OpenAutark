"""Count arbitrary CSS (or enforce PR 1's colour boundary with --check)."""
import argparse
import collections
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[2]
HEX = re.compile(r'(?<![\w-])#[\da-fA-F]{3,8}(?![\w-])')
LITERAL = re.compile(HEX.pattern + r'|\brgba?\(')
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('paths', nargs='*', type=Path)
parser.add_argument('--check', action='store_true')
args = parser.parse_args()
css = sorted((ROOT / 'src/ui').rglob('*.css'))
tokens = ROOT / 'src/ui/styles/tokens.css'
native = [ROOT / 'src/main' / name for name in ('title-bar.ts', 'float-bar-page.ts')]
if args.check:
    offenders = [str(file.relative_to(ROOT)) for file in [*css, *native]
                 if file != tokens and LITERAL.search(re.sub(r'/\*[\s\S]*?\*/', '', file.read_text()))]
    assert not offenders, f'Colour literals outside tokens.css: {offenders}'
    sheet = tokens.read_text()
    assert sheet.count(':root[data-color-theme=dark]') == 1, 'Expected one dark palette'
    assert '[data-theme=system]' not in sheet and '@media (prefers-color-scheme' not in sheet, 'Duplicate system palette'
    assert not re.search(r'--call-[\w-]+:', sheet), 'Call palette roles belong to shared tokens'
    print('Colour boundary: no raw hex or RGB in UI CSS outside tokens.css or in native palette consumers.')
s = '\n'.join(file.read_text() for file in (args.paths or css))

def top(name,vals,n=12):
    c=collections.Counter(vals); tot=sum(c.values())
    cum=0;k=0
    for v,x in c.most_common():
        cum+=x;k+=1
        if cum>=0.9*tot: break
    print(f"## {name}: {tot} uses, {len(c)} distinct, top {k} cover 90%")
    print("   "+", ".join(f"{v}×{x}" for v,x in c.most_common(n)))
fs=[v.strip() for v in re.findall(r'font-size:\s*([^;}!]+)',s)]
top("font-size",fs)
px=[v for v in fs if re.fullmatch(r'[0-9.]+px',v)]
top("font-size literal px",px)
top("border-radius",[v.strip() for v in re.findall(r'border-radius:\s*([^;}!]+)',s)])
hexes=[h.lower() for h in HEX.findall(s)]
def norm(h):
    h=h[1:]
    if len(h) in(3,4): h=''.join(c*2 for c in h)
    return '#'+h[:6]
top("hex colours (rgb part, alpha dropped)",[norm(h) for h in hexes])
rgb=re.findall(r'rgba?\([^)]*\)',s); print("## rgb()/rgba() literals:",len(rgb),"distinct",len(set(rgb)))
print("## color-mix() uses:",len(re.findall(r'color-mix\(',s)))
print("## var(--…) uses:",len(re.findall(r'var\(--',s)))
sp=[]
for prop in ['padding','margin','gap','row-gap','column-gap']:
    for v in re.findall(r'(?<![-\w])'+prop+r':\s*([^;}!]+)',s):
        sp+=re.findall(r'(-?[0-9.]+)px',v)
top("spacing px (padding/margin/gap)",[x+'px' for x in sp],16)
on4=sum(1 for x in sp if float(x)%4==0); on2=sum(1 for x in sp if float(x)%2==0)
print(f"   on 4px grid: {on4}/{len(sp)} = {100*on4/max(1,len(sp)):.0f}%, on 2px: {100*on2/max(1,len(sp)):.0f}%")
spv=re.findall(r'(?<![-\w])(?:padding|margin|gap)[a-z-]*:\s*var\((--[a-z0-9-]+)',s)
print("## spacing via var():",len(spv), collections.Counter(spv).most_common(8))
top("box-shadow",[v.strip() for v in re.findall(r'box-shadow:\s*([^;}!]+)',s)],6)
top("transition durations",re.findall(r'transition:[^;}]*?([0-9.]+m?s)',s),8)
top("font-weight",[v.strip() for v in re.findall(r'font-weight:\s*([^;}!]+)',s)],8)
top("font-family",[v.strip()[:50] for v in re.findall(r'font-family:\s*([^;}!]+)',s)],6)
