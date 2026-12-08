// Reviewed download mapping. Every platform serves 0.3.38; both macOS downloads contain the notarized 0.3.38 app.
export default {
  "windows": {
    "key": "v0.3.38/autark-windows-x64.exe",
    "name": "autark-windows-x64.exe",
    "bytes": 138002896
  },
  "mac": {
    "key": "v0.3.38/notarized-33e8d37cb5d9c963.dmg",
    "name": "Autark-0.3.38-mac-universal-notarized.dmg",
    "bytes": 305611069
  },
  "mac-zip": {
    "key": "v0.3.38/autark-mac-universal-notarized.zip",
    "name": "autark-mac-universal-notarized.zip",
    "bytes": 273332782
  },
  "linux": {
    "key": "v0.3.38/autark-linux-x64.AppImage",
    "name": "autark-linux-x64.AppImage",
    "bytes": 153729415
  },
  "android": {
    "key": "v0.3.38/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6431728
  },
  "android-lite": {
    "key": "v0.3.38/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6431728
  },
  "android-full": {
    "key": "v0.3.38/autark-android.apk",
    "name": "autark-android.apk",
    "bytes": 6431728
  },
  "checksums": {
    "key": "v0.3.38/SHA256SUMS-7381ec21ce3603b4-filename-v3.txt",
    "name": "SHA256SUMS.txt",
    "bytes": 565
  }
};

// The Mac DMG of this release in R2, or null. It has no /get/ id of its own: only "mac" above can serve it.
export const MAC_DMG = {
  "key": "v0.3.38/notarized-33e8d37cb5d9c963.dmg",
  "name": "Autark-0.3.38-mac-universal-notarized.dmg",
  "bytes": 305611069
};
