// Reviewed download mapping. Every platform serves 0.3.78; both macOS downloads contain the notarized 0.3.78 app.
export default {
  "windows": {
    "key": "v0.3.78/autark-windows-x64.exe",
    "name": "autark-windows-x64.exe",
    "bytes": 143472192
  },
  "mac": {
    "key": "v0.3.78/notarized-282d589ae1936439.dmg",
    "name": "Autark-0.3.78-mac-universal-notarized.dmg",
    "bytes": 312258497
  },
  "mac-zip": {
    "key": "v0.3.78/autark-mac-universal-notarized.zip",
    "name": "autark-mac-universal-notarized.zip",
    "bytes": 280087220
  },
  "linux": {
    "key": "v0.3.78/autark-linux-x64.AppImage",
    "name": "autark-linux-x64.AppImage",
    "bytes": 160124125
  },
  "linux-deb": {
    "key": "v0.3.78/autark-linux-x64.deb",
    "name": "autark-linux-x64.deb",
    "bytes": 135362236
  },
  "android": {
    "key": "v0.3.78/autark-android.apk",
    "name": "autark-android.apk",
    "bytes": 34268625
  },
  "android-lite": {
    "key": "v0.3.78/autark-android.apk",
    "name": "autark-android.apk",
    "bytes": 34268625
  },
  "android-full": {
    "key": "v0.3.78/autark-android.apk",
    "name": "autark-android.apk",
    "bytes": 34268625
  },
  "checksums": {
    "key": "v0.3.78/SHA256SUMS-3a950448d7f5a10a-filename-v3.txt",
    "name": "SHA256SUMS.txt",
    "bytes": 652
  }
};

// The Mac DMG of this release, or null. It has no /get/ id of its own: only "mac" above can lead to it.
export const MAC_DMG = {
  "key": "v0.3.78/notarized-282d589ae1936439.dmg",
  "name": "Autark-0.3.78-mac-universal-notarized.dmg",
  "bytes": 312258497
};
