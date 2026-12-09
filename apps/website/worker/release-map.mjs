// Reviewed download mapping. Every platform serves 0.3.40; both macOS downloads contain the notarized 0.3.40 app.
export default {
  "windows": {
    "key": "v0.3.40/autark-windows-x64.exe",
    "name": "autark-windows-x64.exe",
    "bytes": 138054712
  },
  "mac": {
    "key": "v0.3.40/notarized-1102026c44fa8296.dmg",
    "name": "Autark-0.3.40-mac-universal-notarized.dmg",
    "bytes": 305902306
  },
  "mac-zip": {
    "key": "v0.3.40/autark-mac-universal-notarized.zip",
    "name": "autark-mac-universal-notarized.zip",
    "bytes": 273394061
  },
  "linux": {
    "key": "v0.3.40/autark-linux-x64.AppImage",
    "name": "autark-linux-x64.AppImage",
    "bytes": 153795166
  },
  "android": {
    "key": "v0.3.40/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6431728
  },
  "android-lite": {
    "key": "v0.3.40/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6431728
  },
  "android-full": {
    "key": "v0.3.40/autark-android.apk",
    "name": "autark-android.apk",
    "bytes": 6431728
  },
  "checksums": {
    "key": "v0.3.40/SHA256SUMS-2e0ed7cd25012d81-filename-v3.txt",
    "name": "SHA256SUMS.txt",
    "bytes": 565
  }
};

// The Mac DMG of this release in R2, or null. It has no /get/ id of its own: only "mac" above can serve it.
export const MAC_DMG = {
  "key": "v0.3.40/notarized-1102026c44fa8296.dmg",
  "name": "Autark-0.3.40-mac-universal-notarized.dmg",
  "bytes": 305902306
};
