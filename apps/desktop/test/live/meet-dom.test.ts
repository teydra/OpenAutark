// F4 (meetings, PR 2): meet-dom.ts in a REAL Chrome, on a local stand-in for Meet's page (no Meet, no host, no network): the seat browser
// opens it off-screen, the snapshot script reads the visible controls (a hidden one is left out), the name is typed with trusted
// keyboard input, "Ask to join" is clicked with trusted mouse input only once the page enables it, and the state goes prejoin → lobby
// (its hang-up button is NOT "in the meeting") → in-call. Opt-in (WORKFORCE_LIVE=1), needs Chrome or Edge and a display.
// Owns: this check. Never: a real Meet room.

import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { askToJoin, leaveCall, meetState, readMeet, typeName } from '../../src/runtime/calls/meet/meet-dom.ts';
import { openSeatBrowser } from '../../src/runtime/calls/meet/seat-browser.ts';
import { seatOf, sleep } from './meet-seat-harness.ts';

const PAGE = `<!doctype html><meta charset=utf-8><title>stand-in</title><body style="margin:0">
<div id="prejoin"><input type="text" id="name" placeholder="Ihr Name" style="margin:40px;width:300px" oninput="document.getElementById('ask').disabled = !this.value">
<button id="ask" disabled aria-label="Teilnahme erbitten" style="margin:40px;width:200px;height:40px">Teilnahme erbitten</button>
<button aria-label="Weitere Möglichkeiten zur Teilnahme" style="display:none">hidden</button></div>
<div id="room" style="display:none"><p>Bitte warten Sie, bis Sie vom Organisator der Besprechung in den Anruf eingelassen werden</p>
<button id="leave" aria-label="Anruf verlassen" style="margin:40px;width:120px;height:40px">x</button><div id="more"></div></div>
<script>
window.knocks = 0; window.left = 0;
document.getElementById('ask').addEventListener('click', (e) => { if (!e.isTrusted) return; window.knocks += 1;
  document.getElementById('prejoin').style.display = 'none'; document.getElementById('room').style.display = 'block';
  setTimeout(() => { document.querySelector('#room p').textContent = '17:34 | abc-defg-hij 2';
    document.getElementById('more').innerHTML = '<button aria-label="Hand heben" style="margin:10px;width:100px;height:40px">h</button><button aria-label="Jetzt präsentieren" style="margin:10px;width:100px;height:40px">p</button>'; }, 1500); });
document.getElementById('leave').addEventListener('click', (e) => { if (e.isTrusted) { window.left += 1; document.body.innerHTML = '<p>Du hast den Anruf verlassen</p>'; } });
</script>`;

const live = process.env.WORKFORCE_LIVE === '1';

test('meet-dom in a real off-screen Chrome: snapshot, name, knock once, lobby is not "in", then the meeting, then leave', { skip: live ? false : 'live: set WORKFORCE_LIVE=1', timeout: 120_000 }, async () => {
  const server = http.createServer((_request, response) => { response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(PAGE); });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'meet-dom-'));
  const browser = await openSeatBrowser({ dataDir, callId: 'dom', lang: 'de' });
  const seat = seatOf(browser);
  try {
    await seat.send('Page.enable');
    await seat.send('Page.navigate', { url: `http://127.0.0.1:${(server.address() as { port: number }).port}/` });
    let snapshot = await readMeet(seat);
    for (let i = 0; i < 40 && !snapshot.field; i += 1) { await sleep(250); snapshot = await readMeet(seat); }
    assert.equal(meetState(snapshot), 'prejoin');
    assert.ok(!snapshot.controls.some((control) => /Weitere/.test(control.label)), 'a hidden control is not read');
    assert.equal(await askToJoin(seat, snapshot), false, 'greyed out until a name is there');
    assert.equal(await typeName(seat, snapshot, 'Ava (AI)'), true);
    assert.equal(await seat.ev('document.getElementById("name").value'), 'Ava (AI)');
    snapshot = await readMeet(seat);
    assert.equal(await askToJoin(seat, snapshot), true, 'the trusted click lands on the button');
    assert.equal(await seat.ev('window.knocks'), 1);
    snapshot = await readMeet(seat);
    assert.equal(meetState(snapshot), 'lobby', 'a lobby has a hang-up button but is not the meeting');
    for (let i = 0; i < 40 && meetState(snapshot) !== 'in-call'; i += 1) { await sleep(250); snapshot = await readMeet(seat); }
    assert.equal(meetState(snapshot), 'in-call');
    assert.equal(await leaveCall(seat, snapshot), true);
    assert.equal(await seat.ev('window.left'), 1);
    assert.equal(meetState(await readMeet(seat)), 'ended');
  } finally {
    await browser.close();
    server.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
