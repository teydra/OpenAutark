// Reviewed download mapping. Every platform serves 0.3.69; both macOS downloads contain the notarized 0.3.69 app.
export default {
  "windows": {
    "key": "v0.3.69/autark-windows-x64.exe",
    "name": "autark-windows-x64.exe",
    "bytes": 138048408
  },
  "mac": {
    "key": "v0.3.69/notarized-d76ba36e8a819eb5.dmg",
    "name": "Autark-0.3.69-mac-universal-notarized.dmg",
    "bytes": 304862008
  },
  "mac-zip": {
    "key": "v0.3.69/autark-mac-universal-notarized.zip",
    "name": "autark-mac-universal-notarized.zip",
    "bytes": 273376574
  },
  "linux": {
    "key": "v0.3.69/autark-linux-x64.AppImage",
    "name": "autark-linux-x64.AppImage",
    "bytes": 153753951
  },
  "linux-deb": {
    "key": "v0.3.69/autark-linux-x64.deb",
    "name": "autark-linux-x64.deb",
    "bytes": 129645632
  },
  "android": {
    "key": "v0.3.69/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6518039
  },
  "android-lite": {
    "key": "v0.3.69/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6518039
  },
  "android-full": {
    "key": "v0.3.69/autark-android.apk",
    "name": "autark-android.apk",
    "bytes": 6518039
  },
  "checksums": {
    "key": "v0.3.69/SHA256SUMS-e3b00e30f698bbf7-filename-v3.txt",
    "name": "SHA256SUMS.txt",
    "bytes": 652
  }
};

// The Mac DMG of this release in R2, or null. It has no /get/ id of its own: only "mac" above can serve it.
export const MAC_DMG = {
  "key": "v0.3.69/notarized-d76ba36e8a819eb5.dmg",
  "name": "Autark-0.3.69-mac-universal-notarized.dmg",
  "bytes": 304862008
};
