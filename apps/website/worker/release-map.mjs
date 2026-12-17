// Reviewed download mapping. Every platform serves 0.3.65; both macOS downloads contain the notarized 0.3.65 app.
export default {
  "windows": {
    "key": "v0.3.65/autark-windows-x64.exe",
    "name": "autark-windows-x64.exe",
    "bytes": 137974984
  },
  "mac": {
    "key": "v0.3.65/notarized-5a8414d869b78b53.dmg",
    "name": "Autark-0.3.65-mac-universal-notarized.dmg",
    "bytes": 304977716
  },
  "mac-zip": {
    "key": "v0.3.65/autark-mac-universal-notarized.zip",
    "name": "autark-mac-universal-notarized.zip",
    "bytes": 273295202
  },
  "linux": {
    "key": "v0.3.65/autark-linux-x64.AppImage",
    "name": "autark-linux-x64.AppImage",
    "bytes": 153684387
  },
  "linux-deb": {
    "key": "v0.3.65/autark-linux-x64.deb",
    "name": "autark-linux-x64.deb",
    "bytes": 129518636
  },
  "android": {
    "key": "v0.3.65/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6489424
  },
  "android-lite": {
    "key": "v0.3.65/autark-android-lite.apk",
    "name": "autark-android-lite.apk",
    "bytes": 6489424
  },
  "android-full": {
    "key": "v0.3.65/autark-android.apk",
    "name": "autark-android.apk",
    "bytes": 6489424
  },
  "checksums": {
    "key": "v0.3.65/SHA256SUMS-c25cdda761c20acc-filename-v3.txt",
    "name": "SHA256SUMS.txt",
    "bytes": 652
  }
};

// The Mac DMG of this release in R2, or null. It has no /get/ id of its own: only "mac" above can serve it.
export const MAC_DMG = {
  "key": "v0.3.65/notarized-5a8414d869b78b53.dmg",
  "name": "Autark-0.3.65-mac-universal-notarized.dmg",
  "bytes": 304977716
};
