// A fresh line after every visit, a cross for the middle one, and the two other unsent tasks after a cold start.
import { FRONT } from '../../emulator-phone.mjs';

export default async function ({ phone, shell, APP, fact, sleep, film, sheet, until }) {
  const field = 'textarea[aria-label="New task"]', row = 'li.todo-row.waiting[data-entry]';
  const lines = ['A: Buy rye bread', 'B: Water the plants', 'C: Return the book'];
  const state = () => phone.page.eval(`({
    newTask: document.querySelector('${field}')?.value,
    rows: [...document.querySelectorAll('${row}')].map(el => ({
      id: el.dataset.entry, text: el.querySelector('textarea[aria-label="Unsent task"]')?.value,
      cross: !!el.querySelector('button[aria-label="Delete unsent task"]:enabled')
    }))
  })`);
  async function check(name, expected) {
    const seen = await until(state, s => s?.newTask === '' && s.rows.length === expected.length &&
      s.rows.every((r, i) => r.text === expected[i] && r.cross), name, 30000);
    fact(name + ': ' + JSON.stringify(seen));
    await sleep(1200);
    await phone.picture(name);
    return seen;
  }
  async function open() {
    await phone.open();
    await sleep(2500);
    await until(() => shell(FRONT), s => typeof s === 'string' && s.includes(APP), 'Autark in front', 30000);
    await phone.page.go('#/tasks');
  }
  async function tap(selector) {
    await until(async () => {
      const spot = await phone.page.spot(selector);
      return spot?.hit && (await phone.page.tapAimed(spot)) === 0;
    }, ok => ok === true, 'tap ' + selector, 15000);
  }
  await open();
  await check('fresh', []);
  let three;
  const clip = await film('drafts', async () => {
    for (const [i, line] of lines.entries()) {
      await tap(field);
      await sleep(1000);
      const typed = await phone.page.type(line);
      if (typed !== line) throw new Error('in New task: ' + typed);
      await sleep(1600);
      await phone.page.go('#/chats');
      await until(() => phone.page.spot(field), spot => spot === null, 'left Tasks', 15000);
      await sleep(1200);
      await phone.page.go('#/tasks');
      three = await check('back-' + (i + 1), lines.slice(0, i + 1));
    }
  });
  await sheet(clip, 'drafts');
  const left = [lines[0], lines[2]];
  const deletion = await film('delete-B', async () => {
    await tap(row + '[data-entry=' + JSON.stringify(three.rows[1].id) + '] button[aria-label="Delete unsent task"]');
    await check('without-B', left);
  });
  await sheet(deletion, 'delete-B');
  await sleep(2500);
  const restart = await film('restart', async () => {
    await shell('am force-stop ' + APP);
    await sleep(1800);
    await open();
    await check('after-restart', left);
  });
  await sheet(restart, 'restart');
}
