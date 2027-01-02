// Pinned installer URLs: /get/<id>/v<version> always serves this one R2 object, whatever /get/<id> leads to today.
// The Microsoft Store points its EXE package at such a URL and requires it to stay the same file, served directly (no redirect).
// Add one entry per version a store package points to; never change or remove an entry while a package still uses it.
// R2 keys are never overwritten (README), so an entry keeps serving the same bytes. Its own file: scripts rewrite release-map.mjs.
export default {
  "windows": {
    "0.3.69": {
      "key": "v0.3.69/autark-windows-x64.exe",
      "name": "autark-windows-x64.exe",
      "bytes": 138048408
    },
    "0.3.75": {
      "key": "v0.3.75/autark-windows-x64.exe",
      "name": "autark-windows-x64.exe",
      "bytes": 138320896
    },
    "0.3.76": {
      "key": "v0.3.76/autark-windows-x64.exe",
      "name": "autark-windows-x64.exe",
      "bytes": 141918888
    },
    "0.3.78": {
      "key": "v0.3.78/autark-windows-x64.exe",
      "name": "autark-windows-x64.exe",
      "bytes": 143472192
    }
  }
};
