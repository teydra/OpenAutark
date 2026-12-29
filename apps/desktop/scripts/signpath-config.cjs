// Owns: electron-builder's configuration for a build whose own files SignPath signs (scripts/signpath.mjs).
// Never: holds a credential or signs anything itself.
const fs = require('node:fs');
const path = require('node:path');
const base = JSON.parse(fs.readFileSync(path.join(__dirname, '../package.json'), 'utf8')).build;
module.exports = {
  ...base,
  nsis: { ...base.nsis, include: path.resolve(__dirname, '../assets/installer.nsh') },
  win: {
    ...base.win,
    verifyUpdateCodeSignature: true,
    signtoolOptions: {
      sign: './scripts/signpath.mjs',
      signingHashAlgorithms: ['sha256'],
      // An installed app takes an update signed by either name, so a release can go out with either certificate.
      publisherName: ['Open Source Developer Meral Anna Hees', 'SignPath Foundation'],
    },
  },
};
