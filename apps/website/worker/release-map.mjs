// Reviewed download mapping. Every platform serves 0.3.66; both macOS downloads contain the notarized 0.3.66 app.
export default {
  "windows": {
    "key": "v0.3.66/autark-windows-x64.exe",
    "name": "autark-windows-x64.exe",
    "bytes": 137976544
  },
  "mac": {
    "key": "v0.3.66/notarized-6cd646bd667e797a.dmg",
    "name": "Autark-0.3.66-mac-universal-notarized.dmg",
    "bytes": 304169618
  },
  "mac-zip": {
    "key": "v0.3.66/autark-mac-universal-notarized.zip",
    "name": "autark-mac-universal-notarized.zip",
    "bytes": 273297436
  },
  "linux": {
    "key": "v0.3.66/autark-linux-x64.AppImage",
    "name": "autark-linux-x64.AppImage",
    "bytes": 153684109
  },
  "linux-deb": {
    "key": "v0.3.66/autark-linux-x64.deb",
    "name": "autark-linux-x64.deb",
    "bytes": 129519424
  },
  "android": {
    "key": "v0.3.66/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6493520
  },
  "android-lite": {
    "key": "v0.3.66/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6493520
  },
  "android-full": {
    "key": "v0.3.66/autark-android.apk",
    "name": "autark-android.apk",
    "bytes": 6493520
  },
  "checksums": {
    "key": "v0.3.66/SHA256SUMS-6e8d35deb02f1e93-filename-v3.txt",
    "name": "SHA256SUMS.txt",
    "bytes": 652
  }
};

// The Mac DMG of this release in R2, or null. It has no /get/ id of its own: only "mac" above can serve it.
export const MAC_DMG = {
  "key": "v0.3.66/notarized-6cd646bd667e797a.dmg",
  "name": "Autark-0.3.66-mac-universal-notarized.dmg",
  "bytes": 304169618
};
