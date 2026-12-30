// The picker shared by first-start and own-phone. Changing users replaces the entire WebView:
// the old page can close even before it reports the click. Only the next screen proves the tap.
import { until } from './company.mjs';
import { Glass } from './emulator-glass.mjs';
import { APP, look } from './emulator-page.mjs';
import { sleep } from './stand-in.mjs';

export const NEW_USER = 'Create a new userStart with a name.';
export const OTHER_DEVICE = 'Connect with My IDUse the same user as on your other device.';
const NEW_COMPANY = 'New companyChoose its user first.';
export const user = (name, number) => `${name}User ${number} on this phone`;

export function picker(phone) {
  const screen = async () => {
    try {
      return await phone.page.eval(`(() => { const el = document.querySelector('[data-phone-home]'); return el?.getClientRects().length ? el.dataset.phoneHome : ''; })()`);
    } catch (error) {
      if (error.message !== 'the page is gone') throw error;
      await phone.attach();
      return '';
    }
  };
  const at = (name, ms = 60_000) => until(screen, (now) => name ? now === name : typeof now === 'string' && now && now !== 'waiting', `the phone home${name ? ' at ' + name : ''}`, ms, 200);
  const leaving = async (tap) => {
    try { await tap(); } catch (error) { if (error.message !== 'the page is gone') throw error; }
  };
  const choose = (title) => leaving(() => phone.touch(() => phone.page.spot('[data-card="phone-users"] .first-run-choice', title), `the choice "${title.slice(0, 24)}"`));
  const newCompany = async () => {
    await choose(NEW_COMPANY);
    await until(() => phone.page.eval(`document.querySelector('[data-card="phone-users"]')?.innerText.includes('Who is the new company for?')`), (ok) => ok === true, 'the company’s user choice', 15_000);
  };
  /** The app's own screens for the basic rights lie over the page right after the first yes to the terms (FirstRights). */
  const asksRights = () => look('dumpsys activity activities | grep -E "ResumedActivity.*FirstRights" || true').then((line) => /FirstRights/.test(line));
  const notNow = async () => {
    for (let n = 0; n < 8 && !await asksRights(); n++) await sleep(500);
    for (let n = 0; n < 4 && await asksRights(); n++) { await phone.pressText('Not now'); await sleep(1200); }
    if (await asksRights()) throw new Error('"Not now" does not lead past the screens for the basic rights');
  };
  const accept = async (next = 'who', rights = notNow) => { await at('terms'); await phone.tap('button', 'Accept and continue'); await rights(); await at(next); };
  // Create user is a My ID press (PersonPage). Measure before the keyboard covers the middle of the screen.
  const submitUser = async (name) => {
    await at('create');
    const glass = new Glass(phone);
    await glass.ready();
    await glass.measure();
    await phone.write('.first-run-field input', name);
    await glass.tap('[data-card="first-run-create"] button', 'Create user');
  };
  const create = async (name, next = 'home') => {
    await submitUser(name);
    await at(next);
  };
  const companyFor = async (name) => {
    await at('company');
    await until(() => phone.page.eval(`document.querySelector('[data-card="phone-company"] .first-run-lead')?.textContent`), (text) => text === `For ${name}`, `the company card for ${name}`, 60_000);
  };
  return { screen, at, leaving, choose, newCompany, accept, submitUser, create, companyFor };
}

// Each proof has just one pairing here. Read only the owner field, never the keys of the pairing.
export async function secondUserOwnsCompany() {
  const owners = () => look(`grep 'name="list"' /data/data/${APP}/shared_prefs/companies.xml | sed 's/&quot;/"/g' | grep -oE '"owner":[0-9]+'`);
  await until(owners, (found) => found === '"owner":1', 'the paired company to belong to user 2', 15_000);
}
