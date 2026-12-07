// Reviewed download mapping. Every platform serves 0.3.34; both macOS downloads contain the notarized 0.3.34 app.
export default {
  "windows": {
    "key": "v0.3.34/autark-windows-x64.exe",
    "name": "autark-windows-x64.exe",
    "bytes": 137799520
  },
  "mac": {
    "key": "v0.3.34/notarized-9fa1982588f291ce.dmg",
    "name": "Autark-0.3.34-mac-universal-notarized.dmg",
    "bytes": 305048090
  },
  "mac-zip": {
    "key": "v0.3.34/autark-mac-universal-notarized.zip",
    "name": "autark-mac-universal-notarized.zip",
    "bytes": 273081220
  },
  "linux": {
    "key": "v0.3.34/autark-linux-x64.AppImage",
    "name": "autark-linux-x64.AppImage",
    "bytes": 153487506
  },
  "android": {
    "key": "v0.3.34/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6386436
  },
  "android-lite": {
    "key": "v0.3.34/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6386436
  },
  "android-full": {
    "key": "v0.3.34/autark-android.apk",
    "name": "autark-android.apk",
    "bytes": 6390532
  },
  "checksums": {
    "key": "v0.3.34/SHA256SUMS-94c4c135027ab21e-filename-v3.txt",
    "name": "SHA256SUMS.txt",
    "bytes": 565
  }
};

// The Mac DMG of this release in R2, or null. It has no /get/ id of its own: only "mac" above can serve it.
export const MAC_DMG = {
  "key": "v0.3.34/notarized-9fa1982588f291ce.dmg",
  "name": "Autark-0.3.34-mac-universal-notarized.dmg",
  "bytes": 305048090
};
