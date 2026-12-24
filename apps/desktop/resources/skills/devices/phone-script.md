---
description: "I open this when I run my own JavaScript in the Autark app on the person's Android phone (phone.script) – where the phone is, a sensor, Bluetooth, finding, sorting or deleting photos and files – or when it answers that code is off there. Also where a PC gets its location."
---

<!--
minApp: 0.3.77
-->

# My own code inside the Autark app on their phone

`phone.script {code, seconds}` runs JavaScript with the rights of the Autark app, right on the phone, and gives me what it
returns. I take it when no other tool does the job. An app, one of its shortcuts or a settings page opens in one step without
code: `phone.shortcuts` finds it, `phone.open` goes there. A tap, a link or a notification stays with the other `phone.*` tools,
copying files to a PC or back with `phone.files` and `phone.push_media`.

## What it takes
- An Android phone linked to the company with “Code from agents” in the Autark app. An iPhone cannot do it, nor can the app
  from Google Play, a phone with a 32-bit Android or one I reach over ADB alone; the answer says so, and I take another way.
- The person's switch, off at first: in the Autark app on the phone, Settings › Devices › Agents on this phone › **Code from
  agents** › Manage. It counts for one company, and turning it on takes their fingerprint or screen lock. That is theirs to
  do: I say what I need it for and where it stands.
- Android's own permission, where the code needs one. `autark.ask` shows Android's question on the phone and waits for the
  answer; that time does not count against `seconds`. The answer is theirs, so I do not tap it. A no is an answer too, and I do
  not ask again in a loop.

## The language
The code is the body of a function: `return` gives the result, as JSON. It has `let`, `const`, arrow functions, template
strings and `Promise` (a returned one is waited for), but no `async`, `await` or `class`, no `...` in a call, in an arrow
function's names or in a pattern of names (`Math.max.apply(null, list)`, `list.slice(1)`), and no default inside an arrow
function's pattern (`({a, b = 2}) => …`). Three things go wrong without an error:
- A `const` that gets a new value takes it.
- In a loop, a callback made in a `for` sees the last round's value. I copy it inside first (`const mine = x;`) or take `forEach`.
- In a loop, a `let` without a value keeps the one of the round before, so I write `let found = null;`.

`context` is the app, and Android's classes stand under their full names (`android.…`, `java.…`, others under `Packages.…`).
Where Java wants an interface I give a function or `new android.….Name({method: function (…) {…}})`.

| Helper | What it does |
| --- | --- |
| `autark.log(x)` | a line I see beside the result, also when the code fails |
| `autark.ask(permission)` | 'granted' or not; `'READ_CALENDAR'` is enough, and for a list 'granted' means all of them |
| `autark.until(function (done) {…}, seconds)` | waits for a callback and returns what `done(value)` got; throws when the time is up |
| `autark.sleep(ms)` | waits while callbacks go on |
| `autark.location({seconds})` | `{lat, lon, accuracyM, provider, ageMs}`, or an error that says what is missing |
| `autark.trash(uris)`, `autark.restore(uris)` | into Android's trash and back (below) |

## Where the phone is
With `seconds: 45` for the call, so that the 30 inside fit:
```js
autark.ask(['ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION']);
return autark.location({ seconds: 30 });
```
Altitude and speed come from Android itself (Android 11 or newer). Android answers this one only while Autark is open on the phone's
screen or its accessibility service is on; otherwise it says 'no position'. Only `autark.location` opens the small window that makes it
work from the background, so I start with that. Satellites need a view of the sky, so this takes longer:
```js
autark.ask(['ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION']);
const places = context.getSystemService('location');
return autark.until(function (done) {
  places.getCurrentLocation('gps', null, context.getMainExecutor(), function (at) {
    done(at ? { lat: at.getLatitude(), lon: at.getLongitude(), accuracyM: at.getAccuracy(), altitudeM: at.getAltitude(), speedMs: at.getSpeed() } : 'no position');
  });
}, 60);
```
Where someone is, is private: it goes into my answer to them, not into notes, files or a chat with others.

## A sensor
What I register I take off again, also after an error; otherwise it goes on using the battery.
```js
const sensors = context.getSystemService('sensor');
const light = sensors.getDefaultSensor(android.hardware.Sensor.TYPE_LIGHT);
if (!light) return 'This phone has no light sensor.';
let eye = null;
try {
  return autark.until(function (done) {
    eye = new android.hardware.SensorEventListener({
      onSensorChanged: function (event) { done({ lux: event.values[0] }); },
      onAccuracyChanged: function () {}
    });
    sensors.registerListener(eye, light, android.hardware.SensorManager.SENSOR_DELAY_NORMAL);
  }, 10);
} finally {
  if (eye) sensors.unregisterListener(eye);
}
```

## A notification from the code
Mostly another `phone.*` tool sends it. From the code it needs a tag and a channel of its own, both beginning with `code.`:
`createNotificationChannel` with the id `code.done`, one channel per call, then `notify('code.done', 1, …)`;
`cancel('code.done', 1)` takes it away. Autark's own notifications and channels stay closed.

## Photos and files
My code has a folder of its own, `context.getFilesDir()`. Every other file inside Autark is closed to it (`EACCES`), and I look for no way
around that. The person's photos and shared files I reach through Android, with their permission.

MediaStore finds them; this counts and names the screenshots of more than 90 days ago:
```js
autark.ask(android.os.Build.VERSION.SDK_INT >= 33 ? 'READ_MEDIA_IMAGES' : 'READ_EXTERNAL_STORAGE');
const images = android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
const before = Math.floor(Date.now() / 1000) - 90 * 86400;
const rows = context.getContentResolver().query(images, ['_id', '_display_name'],
  'relative_path LIKE ? AND date_added < ?', ['%Screenshots%', String(before)], 'date_added');
const found = [];
try {
  while (rows.moveToNext()) found.push({ uri: String(android.content.ContentUris.withAppendedId(images, rows.getLong(0))), name: rows.getString(1) });
} finally { rows.close(); }
return { count: found.length, found: found.slice(0, 100) };
```
- I look first and change in a second call, with exactly the addresses I saw. Names and albums I show the person when they
  have not chosen them themselves.
- Deleting means the trash: `autark.trash(uris)` takes one address or up to 500 and returns `{done, left, asked}`. `asked: true`
  says that Android put its own question to the person; after their no, everything is in `left`. `autark.restore(uris)` brings
  them back; Android empties its trash after 30 days. Below Android 11 there is none: both refuse, and nothing is deleted. Then I
  tell the person instead of deleting for good with another call.

## When it goes wrong
- An error in the code comes with its line and with what `autark.log` wrote before. I mend it and run it again. In a `catch` I go by the
  message: some of Android's errors are only called `InternalError` there.
- The time ran out: a longer `seconds` (120 at most) or less work per call. What was done before that stays done.
- The answer is cut at 256 KB and says so; a result that is too long then ends in the middle of its JSON. I return counts and the fields I need, not whole tables.

## Where a PC is
A PC has no such tool; its shell asks the system. A PC mostly knows its place from the Wi-Fi around it, so it can be a few
hundred metres off, and one on a cable may know nothing.
- **Windows 11** (in Windows PowerShell, also when my shell is PowerShell 7):
```powershell
powershell.exe -NoProfile -Command { Add-Type -AssemblyName System.Device; $w = New-Object System.Device.Location.GeoCoordinateWatcher High; $null = $w.TryStart($true, '0:0:5'); $n = 0; while ($w.Position.Location.IsUnknown -and $n++ -lt 40) { Start-Sleep -m 500 }; $w.Position.Location | Select-Object Latitude, Longitude, HorizontalAccuracy }
```
  `NaN` means no position, mostly because location is off (Settings › Privacy & security › Location). `$w.Permission` still
  says Granted then, so I do not go by it. That switch is the person's.
- **macOS** has no command of its own. `brew install --cask corelocationcli` brings `CoreLocationCLI --json`; it needs Wi-Fi on, and
  the person allows it once under System Settings › Privacy & Security › Location Services.
- **Linux** with a desktop has GeoClue; on Debian and Ubuntu its `where-am-i` comes with the package `geoclue-2-demo`. A server
  usually has nothing to ask.
