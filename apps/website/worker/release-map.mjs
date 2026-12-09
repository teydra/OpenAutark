// Reviewed download mapping. Every platform serves 0.3.43; both macOS downloads contain the notarized 0.3.43 app.
export default {
  "windows": {
    "key": "v0.3.43/autark-windows-x64.exe",
    "name": "autark-windows-x64.exe",
    "bytes": 138111408
  },
  "mac": {
    "key": "v0.3.43/notarized-1aa5d2b6fc2acdee.dmg",
    "name": "Autark-0.3.43-mac-universal-notarized.dmg",
    "bytes": 305629844
  },
  "mac-zip": {
    "key": "v0.3.43/autark-mac-universal-notarized.zip",
    "name": "autark-mac-universal-notarized.zip",
    "bytes": 273462487
  },
  "linux": {
    "key": "v0.3.43/autark-linux-x64.AppImage",
    "name": "autark-linux-x64.AppImage",
    "bytes": 153860613
  },
  "android": {
    "key": "v0.3.43/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6435824
  },
  "android-lite": {
    "key": "v0.3.43/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6435824
  },
  "android-full": {
    "key": "v0.3.43/autark-android.apk",
    "name": "autark-android.apk",
    "bytes": 6435824
  },
  "checksums": {
    "key": "v0.3.43/SHA256SUMS-cfa42b5c9be066ba-filename-v3.txt",
    "name": "SHA256SUMS.txt",
    "bytes": 565
  }
};

// The Mac DMG of this release in R2, or null. It has no /get/ id of its own: only "mac" above can serve it.
export const MAC_DMG = {
  "key": "v0.3.43/notarized-1aa5d2b6fc2acdee.dmg",
  "name": "Autark-0.3.43-mac-universal-notarized.dmg",
  "bytes": 305629844
};
