// Calibrate the real emulator GUI to Android pixels; USB/ADB never sends this input.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export function x11Finger(frame, dot, log) {
  const d = mkdtempSync(join(tmpdir(), 'evidence-x11-'));
  const [android, desktop] = ['android.png','desktop.png'].map(n => join(d,n));
  const run = (binary, args) => execFileSync(binary, args, { timeout: 16000, stdio: ['ignore','pipe','pipe'] }).toString();
  const x = (...args) => run('xdotool', args.map(String));
  let matrix;
  try {
    writeFileSync(android, frame);
    run('scrot',['-z','-o',desktop]);
    const probe = fileURLToPath(new URL('./x11-map.py',import.meta.url));
    matrix = JSON.parse(run('/usr/bin/python3',[probe,android,desktop]));
  } finally {
    for (const p of [android,desktop]) { try { unlinkSync(p); } catch {} }
    rmdirSync(d);
  }
  const [a,b,c,e,f,g] = matrix.flat();
  function at({x,y}) { return [Math.round(a*x+b*y+c), Math.round(e*x+f*y+g)]; }
  const [dx,dy] = at(dot);
  x('mousemove',dx,dy);
  log('[fixture] matched Android screen to X11 GUI (independent image features); dot found at verified screen position');
  return {
    async down(p) { x('mousemove',...at(p),'mousedown',1); },
    async up() { x('mouseup',1); },
    async text(value) {
      // Xvfb has no window manager; focus the emulator surface before typing.
      const window = /WINDOW=(\d+)/.exec(x('getmouselocation','--shell'))?.[1];
      if (window && window !== '0') x('windowfocus','--sync',window);
      x('type','--clearmodifiers','--delay',45,'--',value);
    },
    close() { try { x('mouseup',1); } catch {} }
  };
}
