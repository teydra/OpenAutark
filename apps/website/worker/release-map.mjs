// Reviewed download mapping. Every platform serves 0.3.67; both macOS downloads contain the notarized 0.3.67 app.
export default {
  "windows": {
    "key": "v0.3.67/autark-windows-x64.exe",
    "name": "autark-windows-x64.exe",
    "bytes": 137994296
  },
  "mac": {
    "key": "v0.3.67/notarized-aff51bc7606c043c.dmg",
    "name": "Autark-0.3.67-mac-universal-notarized.dmg",
    "bytes": 305788675
  },
  "mac-zip": {
    "key": "v0.3.67/autark-mac-universal-notarized.zip",
    "name": "autark-mac-universal-notarized.zip",
    "bytes": 273317553
  },
  "linux": {
    "key": "v0.3.67/autark-linux-x64.AppImage",
    "name": "autark-linux-x64.AppImage",
    "bytes": 153700682
  },
  "linux-deb": {
    "key": "v0.3.67/autark-linux-x64.deb",
    "name": "autark-linux-x64.deb",
    "bytes": 129545364
  },
  "android": {
    "key": "v0.3.67/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6501712
  },
  "android-lite": {
    "key": "v0.3.67/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6501712
  },
  "android-full": {
    "key": "v0.3.67/autark-android.apk",
    "name": "autark-android.apk",
    "bytes": 6501712
  },
  "checksums": {
    "key": "v0.3.67/SHA256SUMS-b626c180ef940523-filename-v3.txt",
    "name": "SHA256SUMS.txt",
    "bytes": 652
  }
};

// The Mac DMG of this release in R2, or null. It has no /get/ id of its own: only "mac" above can serve it.
export const MAC_DMG = {
  "key": "v0.3.67/notarized-aff51bc7606c043c.dmg",
  "name": "Autark-0.3.67-mac-universal-notarized.dmg",
  "bytes": 305788675
};
