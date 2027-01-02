// Owner 24.12.2026 ("remove the load icons from the app, on everything … it calls one thing of our system"): the phone apps'
// own screens show the same loader as the page. A SwiftUI view and an Android View cannot take the page's CSS, so each has the
// numbers written down once; these tests keep them equal to the original (shared/brand/loader.ts, ui/styles/loader.css) and
// keep the systems' own load icons out of both apps.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOADER } from '../../../src/shared/brand/loader.ts';

const APPS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const read = (file: string) => readFileSync(path.join(APPS, file), 'utf8');
const JAVA = 'android/app/src/main/java/com/teydralab/autark/android/';
const css = read('desktop/src/ui/styles/loader.css').replace(/\/\*[\s\S]*?\*\//g, '');
const natives = {
  swift: { source: read('ios/Autark/App/AutarkLoader.swift'), names: ['fade', 'leftCut', 'rightCut', 'dotX', 'dotY', 'wide', 'tall', 'left', 'right'] },
  java: { source: read(`${JAVA}AutarkLoader.java`), names: ['FADE', 'LEFT_CUT', 'RIGHT_CUT', 'DOT_X', 'DOT_Y', 'WIDE', 'TALL', 'LEFT', 'RIGHT'] },
};

type Row = number[];

/** The rows of a table or shape as the native file writes them. */
function table(source: string, name: string): Row[] {
  const text = new RegExp(`\\b${name} = (?:track|polygon)\\("([^"]+)"\\)`).exec(source)?.[1];
  assert.ok(text, `${name} stands in the file`);
  return text.split(', ').map((row) => row.split(' ').map(Number));
}

/** A @keyframes rule as the same rows; `value` reads one step's declaration. A curve between equal values says nothing. */
function keyframes(name: string, value: (step: string) => number): Row[] {
  const body = new RegExp(`@keyframes ${name} \\{((?:[^{}]*\\{[^{}]*\\})*)`).exec(css)?.[1];
  assert.ok(body, `@keyframes ${name} is in loader.css`);
  const rows: Row[] = [];
  for (const [, at, step] of body.matchAll(/([\d.%,\s]+)\{([^}]*)\}/g)) {
    const curve = /cubic-bezier\(([^)]+)\)/.exec(step!)?.[1]!.split(',').map(Number) ?? [];
    for (const time of at!.split(',')) rows.push([parseFloat(time), value(step!), ...curve]);
  }
  rows.sort((a, b) => a[0]! - b[0]!);
  return rows.map((row, i) => (rows[i + 1]?.[1] === row[1] || !rows[i + 1] ? row.slice(0, 2) : row));
}

const way = (step: string) => Number(/translate[XY]\((-?[\d.]+)%\)/.exec(step)?.[1] ?? 0);
const scale = (axis: 1 | 2) => (step: string) => Number(/scale\(([\d.]+), ([\d.]+)\)/.exec(step)?.[axis] ?? 1);

/** "M12 50 28.5 12H35.5L32 20.5Z" as its corners. */
function corners(d: string): Row[] {
  const points: Row[] = [];
  for (const [, command, rest] of d.matchAll(/([MLHZ])([^MLHZ]*)/g)) {
    const numbers = rest!.trim().split(/\s+/).filter(Boolean).map(Number);
    if (command === 'H') points.push([numbers[0]!, points.at(-1)![1]!]);
    else for (let i = 0; i < numbers.length; i += 2) points.push([numbers[i]!, numbers[i + 1]!]);
  }
  return points;
}

for (const [language, { source, names }] of Object.entries(natives)) {
  test(`the ${language} loader moves by the page's own keyframes`, () => {
    const [fade, leftCut, rightCut, dotX, dotY, wide, tall] = names.map((name) => table(source, name));
    assert.deepEqual(fade, keyframes('spur-a', (step) => Number(/opacity: ([\d.]+)/.exec(step)![1])));
    assert.deepEqual(leftCut, keyframes('spur-l', way));
    assert.deepEqual(rightCut, keyframes('spur-r', way));
    assert.deepEqual(dotX, keyframes('spur-x', way));
    assert.deepEqual(dotY, keyframes('spur-y', way));
    assert.deepEqual(wide, keyframes('spur-dot', scale(1)));
    assert.deepEqual(tall, keyframes('spur-dot', scale(2)));
    const round = /animation: ([\d.]+)s linear infinite/.exec(css)![1]!;
    assert.match(source, language === 'swift' ? new RegExp(`seconds = ${round}\\b`) : new RegExp(`ROUND_MS = ${(Number(round) * 1000).toLocaleString('en-US').replace(',', '_')};`));
  });

  test(`the ${language} loader has the page's shapes, dot and colour`, () => {
    assert.deepEqual(table(source, names[7]!), corners(LOADER.left));
    assert.deepEqual(table(source, names[8]!), corners(LOADER.right));
    assert.equal(LOADER.view, '9 8 46 46', 'the native drawing counts from this box');
    const number = (name: string) => Number(new RegExp(`\\b${name} = ([\\d.]+)`, 'i').exec(source)?.[1]);
    assert.equal(number(language === 'swift' ? 'restX' : 'REST_X'), LOADER.rest.x);
    assert.equal(number(language === 'swift' ? 'restY' : 'REST_Y'), LOADER.rest.y);
    assert.equal(number('dot'), LOADER.dot);
    const signal = /--signal: #([0-9a-f]{6});/i.exec(read('desktop/src/ui/styles/tokens.css'))![1]!;
    assert.match(source, new RegExp(`0x(?:FF)?${signal}\\b`, 'i'));
  });
}

test('it stands still where the person wants no movement', () => {
  assert.match(natives.swift.source, /accessibilityReduceMotion/);
  assert.match(natives.java.source, /ValueAnimator\.areAnimatorsEnabled\(\)/);
});

function files(dir: string, end: RegExp): string[] {
  return readdirSync(path.join(APPS, dir), { withFileTypes: true }).flatMap((entry) => {
    const file = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === 'build' ? [] : files(file, end);
    return end.test(entry.name) ? [file] : [];
  });
}

test('no other load icon in the phone apps: AutarkLoader is the only one', () => {
  const code = (file: string) => read(file).replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, '').replace(/(^|\s)\/\/.*$/gm, '');
  const swift = files('ios/Autark', /\.swift$/), java = files('android/app/src', /\.(java|kt|xml)$/);
  assert.ok(swift.length > 20 && java.length > 100, 'both apps are read');
  for (const file of swift) assert.doesNotMatch(code(file), /\bProgressView\b|\bUIActivityIndicatorView\b|\brepeatForever\b|\brotationEffect\b/, `${file}: use AutarkLoader`);
  // UpdateBar's and UpdateScreen's bars show the download's real percentage; that is no load icon.
  for (const file of java) {
    const source = code(file).replace(/new ProgressBar\([^;]*progressBarStyleHorizontal\)/g, '');
    assert.doesNotMatch(source, /new ProgressBar\(|<ProgressBar\b|setIndeterminate\(true\)|\bProgressDialog\b|CircularProgressIndicator|\bRotateAnimation\b|\.INFINITE\b|android:indeterminate|<(?:animated-)?rotate\b/, `${file}: use AutarkLoader`);
  }
  // iOS brings its own spinner with a pull. The control is masked whole (a clear tint colour did not hide the spinner), and
  // Autark's loader stands under the safe area: at the control's own place it would be behind the status bar or Dynamic Island.
  const pull = code('ios/Autark/App/PageBridge.swift');
  assert.match(pull, /refresh\.layer\.mask = CALayer\(\)/);
  assert.match(pull, /webView\.addSubview\(mark\)[\s\S]{0,400}mark\.topAnchor\.constraint\(equalTo: webView\.safeAreaLayoutGuide\.topAnchor\)/);
  // Unseen at rest, seen while the page is pulled down, and kept until the dot has landed however soon the page is back.
  assert.match(pull, /mark\.alpha = 0\n/);
  assert.match(pull, /observe\(\\\.contentOffset\)[^\n]*\n[^\n]*showPullMark\(\)/);
  // A new page puts the scroll view back to its top at once, so the place alone must not decide while it refreshes.
  assert.match(pull, /alpha = refreshing \? 1 : min\(1, max\(0, \(-webView\.scrollView\.contentOffset\.y/);
  assert.match(pull, /refreshing = true\s+reload\(\)/);
  // The pull hands the loader the moment its round counts from, so the round and the 1.7 s start together. A start the view
  // noted itself at the change of `moves` was not what the first pull drew from: its frames still counted from the view's
  // coming, so the round stood anywhere when the timer ended.
  assert.match(pull, /pullMark\.rootView = AutarkLoader\(moves: true, since: Date\(\)\)/);
  assert.match(natives.swift.source, /timeIntervalSince\(since \?\? start\)/);
  assert.doesNotMatch(natives.swift.source, /onChange\(of: moves\)/);
  assert.equal(pull.match(/endRefreshing\(\)/g)?.length, 1);
  assert.match(pull, /\.now\(\) \+ 1\.7\)[\s\S]{0,160}refreshing = false\s+control\.endRefreshing\(\)[\s\S]{0,160}showPullMark\(\)/);
});

test('the native screens that wait show it', () => {
  for (const [file, uses] of [['ios/Autark/App/Views.swift', 2], ['ios/Autark/App/Quick/DictationView.swift', 1], ['ios/Autark/App/Quick/StoreDraftReview.swift', 2],
    ['ios/Autark/Share/ShareViewController.swift', 1], [`${JAVA}EntranceScreen.java`, 1], [`${JAVA}UpdateScreen.java`, 1], [`${JAVA}pair/PairScreens.java`, 1],
    [`${JAVA}feedback/FeedbackForm.java`, 1], [`${JAVA}phoneuse/TodoButton.java`, 1]] as const) {
    assert.equal(read(file).match(/(?<!\w)(?:new )?AutarkLoader\((?!moves)/g)?.length, uses, file);
  }
  assert.match(read('ios/project.yml'), /- path: Autark\/Share\n\s+- path: Autark\/App\/AutarkLoader\.swift/, 'the share sheet is a program of its own and needs the file too');
  assert.doesNotMatch(read(`${JAVA}phoneuse/TodoButton.java`), /quickRow\("…"/, 'rows on their way are the loader, not three dots');
});
