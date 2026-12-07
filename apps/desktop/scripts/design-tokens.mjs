// Exports the CSS source's small native palette as hex. No browser, package or
// handwritten palette copy is needed in main. Only the syntax used by these
// roles (hex, aliases and sRGB color-mix) is supported; other syntax fails loudly.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const cssFile = new URL('../src/ui/styles/tokens.css', import.meta.url);
const jsonFile = new URL('../src/main/tokens.json', import.meta.url);
const nativeRoles = [
  'caption-bg', 'caption-ink', 'caption-dim-bg', 'caption-dim-ink',
  'text', 'text-muted', 'bg-canvas', 'bg-elevated', 'bg-hover', 'bg-selected-hover',
  'line-strong', 'accent', 'accent-ink', 'accent-hover', 'success', 'danger',
  'danger-hover', 'danger-subtle', 'ink-on-status',
];

export function palette(css, theme) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const props = {};
  const rules = /^(:root(?:\[data-color-theme=dark\])?)\s*\{([^}]+)\}/gm;
  for (const [, selector, body] of clean.matchAll(rules)) {
    if (selector !== ':root' && theme !== 'dark') continue;
    // The exported values do not contain semicolons. Skip declarations inside quoted data URLs.
    for (const [, name, value] of body.matchAll(/(?:^|;)\s*(--[\w-]+):\s*((?:"[^"]*"|[^;"])+)/g)) props[name] = value.trim();
  }

  const get = (name) => {
    if (props[name] === undefined) throw new Error(`Missing ${theme} CSS token: ${name}`);
    return props[name];
  };
  const rgba = (value, seen = new Set()) => {
    const ref = /^var\((--[\w-]+)\)$/.exec(value);
    if (ref) {
      const [, name] = ref;
      if (seen.has(name)) throw new Error(`Circular colour token: ${name}`);
      return rgba(get(name), new Set([...seen, name]));
    }
    const literal = /^#([\da-f]{3}|[\da-f]{6})$/i.exec(value);
    if (literal) {
      const hex = literal[1].length === 3 ? literal[1].replace(/./g, '$&$&') : literal[1];
      return [...hex.match(/../g).map((channel) => Number.parseInt(channel, 16) / 255), 1];
    }
    if (value === 'transparent') return [0, 0, 0, 0];
    const blend = /^color-mix\(in srgb, (\S+) ((?:\d+(?:\.\d+)?%|var\(--[\w-]+\))), (\S+)\)$/.exec(value);
    if (!blend) throw new Error(`Unsupported ${theme} CSS colour: ${value}`);
    const a = rgba(blend[1], seen);
    const b = rgba(blend[3], seen);
    const percent = blend[2].startsWith('var(') ? get(blend[2].slice(4, -1)) : blend[2];
    if (!/^\d+(?:\.\d+)?%$/.test(percent)) throw new Error(`Expected percentage, got ${percent}`);
    const wa = a[3] * Number.parseFloat(percent) / 100;
    const wb = b[3] * (1 - Number.parseFloat(percent) / 100);
    const alpha = wa + wb;
    return [
      ...[0, 1, 2].map((i) => alpha ? (a[i] * wa + b[i] * wb) / alpha : 0),
      alpha,
    ];
  };
  return (role) => rgba(`var(--${role})`);
}

const hex = (rgba) => '#' + rgba.slice(0, rgba[3] === 1 ? 3 : 4)
  .map((channel) => Math.round(channel * 255).toString(16).padStart(2, '0')).join('');

export function nativeTokens(css = readFileSync(cssFile, 'utf8')) {
  return Object.fromEntries(['light', 'dark'].map((theme) => {
    const resolve = palette(css, theme);
    return [theme, Object.fromEntries(nativeRoles.map((role) => [role, hex(resolve(role))]))];
  }));
}

export function formattedTokens() {
  return JSON.stringify(nativeTokens(), null, 2) + '\n';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const next = formattedTokens();
  if (process.argv.includes('--check')) {
    if (readFileSync(jsonFile, 'utf8') !== next) throw new Error('Run npm run design-tokens and commit the regenerated tokens.json.');
  } else {
    writeFileSync(jsonFile, next);
  }
}
