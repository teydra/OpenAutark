// Reviewed download mapping. Every platform serves 0.3.62; both macOS downloads contain the notarized 0.3.62 app.
export default {
  "windows": {
    "key": "v0.3.62/autark-windows-x64.exe",
    "name": "autark-windows-x64.exe",
    "bytes": 137989088
  },
  "mac": {
    "key": "v0.3.62/notarized-fbd9345a3957563b.dmg",
    "name": "Autark-0.3.62-mac-universal-notarized.dmg",
    "bytes": 304951983
  },
  "mac-zip": {
    "key": "v0.3.62/autark-mac-universal-notarized.zip",
    "name": "autark-mac-universal-notarized.zip",
    "bytes": 273317245
  },
  "linux": {
    "key": "v0.3.62/autark-linux-x64.AppImage",
    "name": "autark-linux-x64.AppImage",
    "bytes": 153699754
  },
  "linux-deb": {
    "key": "v0.3.62/autark-linux-x64.deb",
    "name": "autark-linux-x64.deb",
    "bytes": 129542992
  },
  "android": {
    "key": "v0.3.62/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6477104
  },
  "android-lite": {
    "key": "v0.3.62/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6477104
  },
  "android-full": {
    "key": "v0.3.62/autark-android.apk",
    "name": "autark-android.apk",
    "bytes": 6477104
  },
  "checksums": {
    "key": "v0.3.62/SHA256SUMS-4cb8f6b47164fe47-filename-v3.txt",
    "name": "SHA256SUMS.txt",
    "bytes": 652
  }
};

// The Mac DMG of this release in R2, or null. It has no /get/ id of its own: only "mac" above can serve it.
export const MAC_DMG = {
  "key": "v0.3.62/notarized-fbd9345a3957563b.dmg",
  "name": "Autark-0.3.62-mac-universal-notarized.dmg",
  "bytes": 304951983
};
