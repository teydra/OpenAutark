// Reviewed download mapping. Every platform serves 0.3.64; both macOS downloads contain the notarized 0.3.64 app.
export default {
  "windows": {
    "key": "v0.3.64/autark-windows-x64.exe",
    "name": "autark-windows-x64.exe",
    "bytes": 138021264
  },
  "mac": {
    "key": "v0.3.64/notarized-d1e0010b3419be5a.dmg",
    "name": "Autark-0.3.64-mac-universal-notarized.dmg",
    "bytes": 305855582
  },
  "mac-zip": {
    "key": "v0.3.64/autark-mac-universal-notarized.zip",
    "name": "autark-mac-universal-notarized.zip",
    "bytes": 273352309
  },
  "linux": {
    "key": "v0.3.64/autark-linux-x64.AppImage",
    "name": "autark-linux-x64.AppImage",
    "bytes": 153737068
  },
  "linux-deb": {
    "key": "v0.3.64/autark-linux-x64.deb",
    "name": "autark-linux-x64.deb",
    "bytes": 129576896
  },
  "android": {
    "key": "v0.3.64/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6481200
  },
  "android-lite": {
    "key": "v0.3.64/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6481200
  },
  "android-full": {
    "key": "v0.3.64/autark-android.apk",
    "name": "autark-android.apk",
    "bytes": 6481200
  },
  "checksums": {
    "key": "v0.3.64/SHA256SUMS-5e89cad346d1387f-filename-v3.txt",
    "name": "SHA256SUMS.txt",
    "bytes": 652
  }
};

// The Mac DMG of this release in R2, or null. It has no /get/ id of its own: only "mac" above can serve it.
export const MAC_DMG = {
  "key": "v0.3.64/notarized-d1e0010b3419be5a.dmg",
  "name": "Autark-0.3.64-mac-universal-notarized.dmg",
  "bytes": 305855582
};
