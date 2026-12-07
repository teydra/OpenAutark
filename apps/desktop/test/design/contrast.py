"""Contrast checks for the shipped roles, including the colour-only call UI changes.
Resolves the real CSS inputs and mixes via the same reader as the native palette.
For tinted layers, composite over what the component actually paints underneath.
"""
import json
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[2]

def luminance(rgb):
    def channel(v):
        return v / 12.92 if v <= .04045 else ((v + .055) / 1.055) ** 2.4
    r, g, b = map(channel, rgb)
    return .2126 * r + .7152 * g + .0722 * b

def ratio(a, b):
    high, low = sorted([luminance(a), luminance(b)], reverse=True)
    return (high + .05) / (low + .05)

def over(rgba, bg):
    return [colour * rgba[3] + base * (1 - rgba[3]) for colour, base in zip(rgba, bg)]

# First role is text unless the threshold is 3 (a graphic only). Background roles are bottom to top.
pairs = [
    ('text', ['bg-canvas'], 4.5), ('text', ['surface'], 4.5), ('text', ['chrome'], 4.5),
    ('secondary', ['surface'], 4.5), ('secondary', ['sidebar'], 4.5), ('secondary', ['elevated'], 4.5),
    ('muted', ['surface'], 4.5), ('muted', ['sidebar'], 4.5), ('muted', ['elevated-selected'], 4.5),
    ('muted', ['sidebar', 'bg-selected'], 4.5), ('muted', ['field-disabled'], 4.5),
    ('secondary', ['surface', 'bg-selected'], 4.5),
    ('text', ['surface', 'accent-subtle'], 4.5),
    ('text', ['sidebar', 'accent-subtle'], 4.5), ('accent', ['sidebar', 'accent-subtle'], 3),
    ('accent', ['surface'], 4.5), ('accent-text', ['chrome'], 4.5), ('badge-fg', ['badge-bg'], 4.5),
    ('accent-text', ['surface'], 4.5),
    ('accent-text', ['hover'], 4.5), ('accent-text', ['selected'], 4.5),
    ('danger', ['sidebar'], 4.5), ('danger', ['hover'], 4.5), ('danger', ['selected'], 4.5),
    ('badge-fg', ['update-hover'], 4.5), ('danger-fill-fg', ['danger-fill'], 4.5),
    ('ink-on-status', ['danger-hover'], 4.5), ('ink-on-status', ['success'], 4.5),
    ('success', ['elevated'], 4.5), ('info', ['elevated'], 4.5),
    ('warn', ['elevated'], 4.5), ('danger', ['elevated'], 4.5),
    ('text', ['elevated', 'warning-subtle'], 4.5),
    ('success', ['surface', 'success-subtle'], 4.5), ('warning', ['surface', 'warning-subtle'], 4.5),
    ('info', ['surface', 'info-subtle'], 4.5), ('danger', ['surface', 'danger-subtle'], 4.5),
    ('muted', ['surface', 'warning-subtle'], 4.5),
    ('tooltip-fg', ['tooltip-bg'], 4.5), ('human-fg', ['human-bg'], 4.5),
    *[(f'av-{i}-fg', [f'av-{i}-bg'], 4.5) for i in range(6)],
]
roles = sorted({role for fg, bg, _ in pairs for role in [fg, *bg]})
resolver = """import { palette } from './scripts/design-tokens.mjs';
import { readFileSync } from 'node:fs';
const css = readFileSync('src/ui/styles/tokens.css', 'utf8');
console.log(JSON.stringify(Object.fromEntries(['light', 'dark'].map(theme => {
  const resolve = palette(css, theme);
  return [theme, Object.fromEntries(JSON.parse(process.argv[1]).map(role => [role, resolve(role)]))];
}))));
"""
themes = json.loads(subprocess.check_output(
    ['node', '--input-type=module', '-e', resolver, json.dumps(roles)], cwd=ROOT, text=True))
failures = 0
min_text = 21.0
for theme, colours in themes.items():
    print(f'## {theme}')
    for fg, layers, minimum in pairs:
        assert colours[layers[0]][3] == 1, 'Each pair needs its opaque base layer'
        bg = colours[layers[0]][:3]
        for layer in layers[1:]:
            bg = over(colours[layer], bg)
        result = ratio(over(colours[fg], bg), bg)
        ok = result >= minimum
        failures += not ok
        if minimum == 4.5:
            min_text = min(min_text, result)
        print(f"  {'OK ' if ok else 'LOW'} {result:5.2f}:1 {fg} on {' + '.join(layers)} ({minimum:g}:1)")
print(f'{len(pairs)*len(themes)} checks; lowest text contrast {min_text:.2f}:1; failures: {failures}')
raise SystemExit(bool(failures))
