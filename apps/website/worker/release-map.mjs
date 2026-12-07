// Reviewed download mapping. Every platform serves 0.3.35; both macOS downloads contain the notarized 0.3.35 app.
export default {
  "windows": {
    "key": "v0.3.35/autark-windows-x64.exe",
    "name": "autark-windows-x64.exe",
    "bytes": 137911056
  },
  "mac": {
    "key": "v0.3.35/notarized-08a795f5694b08f2.dmg",
    "name": "Autark-0.3.35-mac-universal-notarized.dmg",
    "bytes": 305530748
  },
  "mac-zip": {
    "key": "v0.3.35/autark-mac-universal-notarized.zip",
    "name": "autark-mac-universal-notarized.zip",
    "bytes": 273226334
  },
  "linux": {
    "key": "v0.3.35/autark-linux-x64.AppImage",
    "name": "autark-linux-x64.AppImage",
    "bytes": 153626610
  },
  "android": {
    "key": "v0.3.35/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6419204
  },
  "android-lite": {
    "key": "v0.3.35/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6419204
  },
  "android-full": {
    "key": "v0.3.35/autark-android.apk",
    "name": "autark-android.apk",
    "bytes": 6419204
  },
  "checksums": {
    "key": "v0.3.35/SHA256SUMS-78f2372b147db2bc-filename-v3.txt",
    "name": "SHA256SUMS.txt",
    "bytes": 565
  }
};

// The Mac DMG of this release in R2, or null. It has no /get/ id of its own: only "mac" above can serve it.
export const MAC_DMG = {
  "key": "v0.3.35/notarized-08a795f5694b08f2.dmg",
  "name": "Autark-0.3.35-mac-universal-notarized.dmg",
  "bytes": 305530748
};
