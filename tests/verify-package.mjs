import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { unzipSync, strFromU8 } from 'fflate';
const read = (name) => readFileSync(new URL('../' + name, import.meta.url));
const xpi = read('paperrove.xpi'),
  files = unzipSync(xpi);
const manifest = JSON.parse(strFromU8(files['manifest.json']));
assert.deepEqual(manifest, JSON.parse(read('static/manifest.json')));
const {
  version,
  applications: { zotero },
} = manifest;
if (process.env.GITHUB_REF_TYPE === 'tag') assert.equal(process.env.GITHUB_REF_NAME, `v${version}`);
const update = JSON.parse(read('updates.json')).addons[zotero.id].updates[0];
const hash = createHash('sha256').update(xpi).digest('hex');
assert.equal(update.version, version);
assert.equal(update.update_hash, 'sha256:' + hash);
assert.equal(update.update_link, `${manifest.homepage_url}/releases/download/v${version}/paperrove.xpi`);
assert.equal(read('SHA256SUMS').toString().trim(), `${hash}  paperrove.xpi`);
for (const key of ['strict_min_version', 'strict_max_version'])
  assert.equal(update.applications.zotero[key], zotero[key]);
for (const f of ['icon.svg', 'prefs.xhtml', 'NOTICE.txt', 'bootstrap.js']) assert(files[f]?.length);
console.log(
  `Verified ${version} [${zotero.strict_min_version}, ${zotero.strict_max_version}] sha256:${hash}`,
);
