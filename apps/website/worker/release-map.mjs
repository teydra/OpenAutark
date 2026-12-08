// Reviewed download mapping. Every platform serves 0.3.39; both macOS downloads contain the notarized 0.3.39 app.
export default {
  "windows": {
    "key": "v0.3.39/autark-windows-x64.exe",
    "name": "autark-windows-x64.exe",
    "bytes": 138036592
  },
  "mac": {
    "key": "v0.3.39/notarized-ff1e3b17e3f63a07.dmg",
    "name": "Autark-0.3.39-mac-universal-notarized.dmg",
    "bytes": 305878822
  },
  "mac-zip": {
    "key": "v0.3.39/autark-mac-universal-notarized.zip",
    "name": "autark-mac-universal-notarized.zip",
    "bytes": 273371567
  },
  "linux": {
    "key": "v0.3.39/autark-linux-x64.AppImage",
    "name": "autark-linux-x64.AppImage",
    "bytes": 153762438
  },
  "android": {
    "key": "v0.3.39/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6427632
  },
  "android-lite": {
    "key": "v0.3.39/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6427632
  },
  "android-full": {
    "key": "v0.3.39/autark-android.apk",
    "name": "autark-android.apk",
    "bytes": 6427632
  },
  "checksums": {
    "key": "v0.3.39/SHA256SUMS-5470626aef879c15-filename-v3.txt",
    "name": "SHA256SUMS.txt",
    "bytes": 565
  }
};

// The Mac DMG of this release in R2, or null. It has no /get/ id of its own: only "mac" above can serve it.
export const MAC_DMG = {
  "key": "v0.3.39/notarized-ff1e3b17e3f63a07.dmg",
  "name": "Autark-0.3.39-mac-universal-notarized.dmg",
  "bytes": 305878822
};
