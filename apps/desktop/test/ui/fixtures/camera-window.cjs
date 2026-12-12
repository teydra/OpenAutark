// Owns: the isolated Electron process for the camera-window test: Chromium's fake camera only. Never starts the app.
const { app, BrowserWindow, protocol, session } = require('electron');
const assert = require('node:assert/strict');
const root = process.env.CAMERA_PROFILE;
assert.ok(root, 'test-owned profile directory');
app.setPath('userData', root);
app.setPath('sessionData', root);
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('use-fake-device-for-media-stream'); // never a real camera
const { CameraCapture, CAMERA_ORIGIN, CAMERA_PARTITION, electronAnalyzerWindows, PRIVILEGED_SCHEMES } = require('./camera-under-test.cjs');
protocol.registerSchemesAsPrivileged(PRIVILEGED_SCHEMES);
app.on('window-all-closed', () => {}); // the job's window goes after each job

async function main() {
  const fromPartition = (partition, options) => session.fromPartition(partition, options);
  const camera = new CameraCapture({ open: electronAnalyzerWindows({ BrowserWindow, fromPartition }, { partition: CAMERA_PARTITION, origin: CAMERA_ORIGIN, camera: true }) });
  const photo = await camera.capture({ seconds: 0 });
  assert.equal(photo.pictures.length, 1);
  assert.deepEqual([...photo.pictures[0].data.slice(0, 3)], [0xff, 0xd8, 0xff], 'a JPEG');
  assert.ok(photo.pictures[0].width >= 320 && photo.pictures[0].height >= 240);
  assert.equal(photo.black, false, 'the fake camera draws a bright picture: real frames arrived');
  assert.equal(BrowserWindow.getAllWindows().length, 0, 'no window stays, so no camera stays on');

  const clip = await camera.capture({ seconds: 2 });
  assert.equal(clip.pictures.length, 2);
  assert.deepEqual([...clip.clip.data.slice(0, 4)], [0x1a, 0x45, 0xdf, 0xa3], 'a WebM');
  assert.ok(clip.clip.durationMs >= 1900 && clip.clip.durationMs < 10_000, `duration ${clip.clip.durationMs}`);
  camera.dispose();
}

app.whenReady().then(main).then(() => app.exit(0), (error) => { console.error(error); app.exit(1); });
