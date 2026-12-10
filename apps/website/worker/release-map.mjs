// Reviewed download mapping. Every platform serves 0.3.44; both macOS downloads contain the notarized 0.3.44 app.
export default {
  "windows": {
    "key": "v0.3.44/autark-windows-x64.exe",
    "name": "autark-windows-x64.exe",
    "bytes": 138128960
  },
  "mac": {
    "key": "v0.3.44/notarized-c51cb3fe3b7f1820.dmg",
    "name": "Autark-0.3.44-mac-universal-notarized.dmg",
    "bytes": 306010684
  },
  "mac-zip": {
    "key": "v0.3.44/autark-mac-universal-notarized.zip",
    "name": "autark-mac-universal-notarized.zip",
    "bytes": 273489204
  },
  "linux": {
    "key": "v0.3.44/autark-linux-x64.AppImage",
    "name": "autark-linux-x64.AppImage",
    "bytes": 153880712
  },
  "linux-deb": {
    "key": "v0.3.44/autark-linux-x64.deb",
    "name": "autark-linux-x64.deb",
    "bytes": 129675148
  },
  "android": {
    "key": "v0.3.44/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6452208
  },
  "android-lite": {
    "key": "v0.3.44/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6452208
  },
  "android-full": {
    "key": "v0.3.44/autark-android.apk",
    "name": "autark-android.apk",
    "bytes": 6452208
  },
  "checksums": {
    "key": "v0.3.44/SHA256SUMS-de7ca1eaf40c6a57-filename-v3.txt",
    "name": "SHA256SUMS.txt",
    "bytes": 652
  }
};

// The Mac DMG of this release in R2, or null. It has no /get/ id of its own: only "mac" above can serve it.
export const MAC_DMG = {
  "key": "v0.3.44/notarized-c51cb3fe3b7f1820.dmg",
  "name": "Autark-0.3.44-mac-universal-notarized.dmg",
  "bytes": 306010684
};
