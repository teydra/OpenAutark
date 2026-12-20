// Gap b5 G2 (resources/computer/linux_monitor.py) under Python without an X server: the plan – a real monitor keeps the
// screen as it is and takes our software monitor away, none at all adds one (a shrunk screen grows to 1920x1080) – and
// the honest answers without a display or in a Wayland session. Skips without a Python interpreter; the RandR calls
// themselves were checked live on Xvfb 21.1 (PR build/gs), a real X server is not covered here.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const computer = path.resolve(here, '..', '..', '..', 'resources', 'computer');
const python = ['python3', 'python'].find((command) => spawnSync(command, ['--version']).status === 0);

const SCRIPT = `
import json, os, sys
sys.path.insert(0, sys.argv[1])
import linux_monitor as m
ours = m.NAME
out = {
  'real': m.plan([b'HDMI-1'], ours, (1920, 1080)),
  'real_back': m.plan([b'HDMI-1', ours], ours, (1920, 1080)),
  'only_ours': m.plan([ours], ours, (1920, 1080)),
  'none_small': m.plan([], ours, (800, 600)),
  'none_big': m.plan([], ours, (2560, 1440)),
}
os.environ.pop('DISPLAY', None)
os.environ.pop('WAYLAND_DISPLAY', None)
out['no_display'] = m.ensure(start=lambda: sys.exit('must not start a holder'))
os.environ.update(XDG_SESSION_TYPE='wayland', WAYLAND_DISPLAY='wayland-0', DISPLAY=':0')
out['wayland'] = m.ensure(start=lambda: sys.exit('must not start a holder'))
print(json.dumps(out))
`;

test('Linux, all monitors unplugged: the plan and the answers without X11', { skip: python ? false : 'no Python interpreter' }, () => {
  const run = spawnSync(python!, ['-B', '-c', SCRIPT, computer], { encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
  assert.equal(run.status, 0, run.stderr);
  const out = JSON.parse(run.stdout) as Record<string, unknown>;
  assert.deepEqual(out.real, ['keep', null], 'a connected monitor: nothing changes');
  assert.deepEqual(out.real_back, ['remove', null], 'a real one is back: ours goes');
  assert.deepEqual(out.only_ours, ['keep', null]);
  assert.deepEqual(out.none_small, ['add', [1920, 1080]], 'a screen shrunk by the unplug grows');
  assert.deepEqual(out.none_big, ['add', [2560, 1440]], 'else the screen keeps its size');
  assert.deepEqual(out.no_display, { virtual: false, reason: 'no_display' });
  assert.deepEqual(out.wayland, { virtual: false, reason: 'wayland' });
});
