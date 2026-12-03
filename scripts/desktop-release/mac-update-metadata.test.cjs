const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const yaml = require('js-yaml');
const { generate } = require('./mac-update-metadata.cjs');
test('metadata and blockmaps describe final bytes without modifying them', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mac-meta-'));
  try {
    const zip = path.join(dir, 'Autark-1.2.3-mac.zip'), dmg = path.join(dir, 'Autark-1.2.3.dmg'), out = path.join(dir, 'out');
    const data = [crypto.randomBytes(90000), crypto.randomBytes(55000)];
    await fs.writeFile(zip, data[0]); await fs.writeFile(dmg, data[1]);
    await generate('1.2.3', zip, dmg, out);
    const meta = yaml.load(await fs.readFile(path.join(out, 'latest-mac.yml'), 'utf8'));
    assert.equal(meta.version, '1.2.3'); assert.equal(meta.path, path.basename(zip));
    assert.equal(meta.sha512, meta.files[0].sha512);
    const sums = await fs.readFile(path.join(out, 'SHA256SUMS-mac.txt'), 'utf8');
    for (const [i, file] of [zip, dmg].entries()) {
      assert.deepEqual(await fs.readFile(file), data[i]);
      assert.equal(meta.files[i].url, path.basename(file));
      assert.equal(meta.files[i].size, data[i].length);
      assert.equal(meta.files[i].sha512, crypto.createHash('sha512').update(data[i]).digest('base64'));
      assert.ok(sums.includes(crypto.createHash('sha256').update(data[i]).digest('hex') + '  ' + path.basename(file)));
      const map = JSON.parse(zlib.gunzipSync(await fs.readFile(path.join(out, path.basename(file) + '.blockmap'))));
      assert.equal(map.version, '2'); assert.equal(map.files[0].sizes.reduce((a,b) => a+b, 0), data[i].length);
    }
    await assert.rejects(generate('oops', zip, dmg, out));
  } finally { await fs.rm(dir, {recursive:true, force:true}); }
});
