// Reviewed download mapping. Every platform serves 0.3.51; both macOS downloads contain the notarized 0.3.51 app.
export default {
  "windows": {
    "key": "v0.3.51/autark-windows-x64.exe",
    "name": "autark-windows-x64.exe",
    "bytes": 138244120
  },
  "mac": {
    "key": "v0.3.51/notarized-0d8f010081b948ae.dmg",
    "name": "Autark-0.3.51-mac-universal-notarized.dmg",
    "bytes": 305329435
  },
  "mac-zip": {
    "key": "v0.3.51/autark-mac-universal-notarized.zip",
    "name": "autark-mac-universal-notarized.zip",
    "bytes": 273639379
  },
  "linux": {
    "key": "v0.3.51/autark-linux-x64.AppImage",
    "name": "autark-linux-x64.AppImage",
    "bytes": 154016673
  },
  "linux-deb": {
    "key": "v0.3.51/autark-linux-x64.deb",
    "name": "autark-linux-x64.deb",
    "bytes": 129852408
  },
  "android": {
    "key": "v0.3.51/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6481206
  },
  "android-lite": {
    "key": "v0.3.51/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6481206
  },
  "android-full": {
    "key": "v0.3.51/autark-android.apk",
    "name": "autark-android.apk",
    "bytes": 6481206
  },
  "checksums": {
    "key": "v0.3.51/SHA256SUMS-7b52318d887c7d72-filename-v3.txt",
    "name": "SHA256SUMS.txt",
    "bytes": 652
  }
};

// The Mac DMG of this release in R2, or null. It has no /get/ id of its own: only "mac" above can serve it.
export const MAC_DMG = {
  "key": "v0.3.51/notarized-0d8f010081b948ae.dmg",
  "name": "Autark-0.3.51-mac-universal-notarized.dmg",
  "bytes": 305329435
};
