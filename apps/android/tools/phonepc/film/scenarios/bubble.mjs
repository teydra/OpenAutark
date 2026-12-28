// The bubble over every app (phoneuse/TodoButton), over Android's Settings: opened by a tap and closed by a tap on its mark, at the
// right edge, in the middle, at the left edge low, and once with the keyboard and a few words. Each at normal speed and again with
// everything that moves slowed by config.slow. Per place and step a film, its frames in one picture (a red frame where the dot rested)
// and, in summary.txt, where the dot and the panel's mark stand.

const WORDS = [
  'Ask the bakery whether the rye bread for Saturday can be picked up early, ',
  'then water the two plants on the balcony and bring the blue folder back to the library ',
  'before it closes on Friday evening',
];

export default async function ({ phone, fact, shell, sleep, film, sheet, findNode, windows, speed, config, size: [width, height] }) {
  const isDot = (node) => node['content-desc'].startsWith('Autark to-do') && node.right - node.left < width / 4;
  const isMark = (node) => node['resource-id'].endsWith('autark_action_collapse') || node['content-desc'] === 'Collapse';
  const isField = (node) => node.package.includes('autark') && (node.class.endsWith('EditText') || node.text === 'Write a task' || node.hint === 'Write a task');
  const dot = () => findNode(isDot, 'the bubble’s dot on the screen', 45_000);
  const mark = () => findNode(isMark, 'the mark of the open panel', 20_000);
  const tap = (node) => shell(`input tap ${node.x} ${node.y}`);
  const at = (node) => `${node.x},${node.y} (${node.right - node.left}x${node.bottom - node.top})`;
  /** The dot dragged so that its middle comes to x,y. A slow emulator drops the last moves of a swipe, so again until it is there. */
  const move = async (x, y) => {
    let from = await dot();
    for (let go = 0; go < 5 && Math.hypot(from.x - x, from.y - y) > 16; go++) {
      await shell(`input swipe ${from.x} ${from.y} ${Math.round(x)} ${Math.round(y)} 1500`);
      await sleep(2500);
      from = await dot();
    }
    return from;
  };
  // a few words at a time: a long line lost characters on the slow emulator
  const type = async (words) => { for (const part of words.join('').match(/(\S+\s*){1,3}/g)) { await shell(`input text '${part.replaceAll(' ', '%s')}'`); await sleep(500); } };
  /** A plain app under the bubble, the same for both paces. */
  const settings = async () => { await shell('am start -W -a android.settings.SETTINGS'); await sleep(4000); };

  await settings();
  const places = [
    ['1-right', width - 34, height / 3],
    ['2-middle', width / 2, height / 2],
    ['3-left-low', 36, height * 0.8],
    ['4-typing', width - 34, height / 3],
  ];
  // once without a film: what only the first opening does is not what is looked at
  await tap(await dot()); await sleep(5000); await phone.picture('first-opening'); await tap(await mark()); await sleep(3000);

  for (const [pace, scale] of [['normal', 1], ['slow', config.slow]]) {
    await settings();
    await speed(scale);
    const after = scale === 1 ? 2500 : 1500 + 600 * scale;
    for (const [place, x, y] of places) {
      const name = `${pace}-${place}`, rest = await move(x, y);
      await phone.picture(`${name}-closed`);
      const opening = await film(`${name}-a-open`, () => tap(rest), after);
      await sleep(1000);
      await phone.picture(`${name}-open`);
      let inPanel = await mark();
      const panel = inPanel.window;
      fact(`${name}: the dot rests at ${at(rest)}; open, the mark stands at ${at(inPanel)}: ${inPanel.x - rest.x} px right and ${inPanel.y - rest.y} px below the dot's middle; the panel ${panel.bounds} (screen ${width}x${height})`);
      const crop = [Math.min(rest.top, panel.top) - 40, Math.max(rest.bottom, panel.bottom) + 40];
      await sheet(opening, `${name}-a-open`, { box: rest, crop });
      if (place === '4-typing') {
        const field = await findNode(isField, 'the panel’s text field', 20_000);
        const keyboard = await film(`${name}-b-keyboard`, async () => { await tap(field); await sleep(after); await type(WORDS); }, 1500);
        await sleep(1000);
        await phone.picture(`${name}-typed`);
        inPanel = await mark();
        fact(`${name}: with the keyboard and the words the mark stands at ${at(inPanel)}, the panel ${inPanel.window.bounds}`);
        await sheet(keyboard, `${name}-b-keyboard`, { box: rest });
      }
      const closing = await film(`${name}-c-close`, () => tap(inPanel), after);
      await sleep(1000);
      const then = await dot();
      await phone.picture(`${name}-closed-again`);
      if (then.x !== rest.x || then.y !== rest.y) fact(`${name}: after closing the dot stands at ${at(then)}, before at ${at(rest)}`);
      await sheet(closing, `${name}-c-close`, { box: rest, crop: place === '4-typing' ? undefined : crop });
      if (place === '4-typing') { // the words would stay for the next opening
        await tap(then); await sleep(after);
        await tap(await findNode(isField, 'the panel’s text field', 20_000)); await sleep(after);
        await shell('input keycombination 113 29; input keyevent DEL'); await sleep(1000);
        await tap(await mark()); await sleep(after);
        const left = (await windows()).find(isMark);
        if (left) { fact(`${name}: after clearing the words the panel did not close by its mark`); await shell('input keyevent BACK'); await sleep(2000); }
      }
    }
  }
}
