// Reviewed download mapping. Every platform serves 0.3.42; both macOS downloads contain the notarized 0.3.42 app.
export default {
  "windows": {
    "key": "v0.3.42/autark-windows-x64.exe",
    "name": "autark-windows-x64.exe",
    "bytes": 138066360
  },
  "mac": {
    "key": "v0.3.42/notarized-a2bf9eabfa28cb8e.dmg",
    "name": "Autark-0.3.42-mac-universal-notarized.dmg",
    "bytes": 305927410
  },
  "mac-zip": {
    "key": "v0.3.42/autark-mac-universal-notarized.zip",
    "name": "autark-mac-universal-notarized.zip",
    "bytes": 273410108
  },
  "linux": {
    "key": "v0.3.42/autark-linux-x64.AppImage",
    "name": "autark-linux-x64.AppImage",
    "bytes": 153815157
  },
  "android": {
    "key": "v0.3.42/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6431728
  },
  "android-lite": {
    "key": "v0.3.42/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6431728
  },
  "android-full": {
    "key": "v0.3.42/autark-android.apk",
    "name": "autark-android.apk",
    "bytes": 6431728
  },
  "checksums": {
    "key": "v0.3.42/SHA256SUMS-383e1d9277b2068e-filename-v3.txt",
    "name": "SHA256SUMS.txt",
    "bytes": 565
  }
};

// The Mac DMG of this release in R2, or null. It has no /get/ id of its own: only "mac" above can serve it.
export const MAC_DMG = {
  "key": "v0.3.42/notarized-a2bf9eabfa28cb8e.dmg",
  "name": "Autark-0.3.42-mac-universal-notarized.dmg",
  "bytes": 305927410
};
