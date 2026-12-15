// Reviewed download mapping. Every platform serves 0.3.58; both macOS downloads contain the notarized 0.3.58 app.
export default {
  "windows": {
    "key": "v0.3.58/autark-windows-x64.exe",
    "name": "autark-windows-x64.exe",
    "bytes": 137988368
  },
  "mac": {
    "key": "v0.3.58/notarized-a02f97b49687b904.dmg",
    "name": "Autark-0.3.58-mac-universal-notarized.dmg",
    "bytes": 305814620
  },
  "mac-zip": {
    "key": "v0.3.58/autark-mac-universal-notarized.zip",
    "name": "autark-mac-universal-notarized.zip",
    "bytes": 273315348
  },
  "linux": {
    "key": "v0.3.58/autark-linux-x64.AppImage",
    "name": "autark-linux-x64.AppImage",
    "bytes": 153696634
  },
  "linux-deb": {
    "key": "v0.3.58/autark-linux-x64.deb",
    "name": "autark-linux-x64.deb",
    "bytes": 129538728
  },
  "android": {
    "key": "v0.3.58/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6477104
  },
  "android-lite": {
    "key": "v0.3.58/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6477104
  },
  "android-full": {
    "key": "v0.3.58/autark-android.apk",
    "name": "autark-android.apk",
    "bytes": 6477104
  },
  "checksums": {
    "key": "v0.3.58/SHA256SUMS-380ee97738114e0c-filename-v3.txt",
    "name": "SHA256SUMS.txt",
    "bytes": 652
  }
};

// The Mac DMG of this release in R2, or null. It has no /get/ id of its own: only "mac" above can serve it.
export const MAC_DMG = {
  "key": "v0.3.58/notarized-a02f97b49687b904.dmg",
  "name": "Autark-0.3.58-mac-universal-notarized.dmg",
  "bytes": 305814620
};
