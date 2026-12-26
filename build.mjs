import { build } from 'esbuild';
import { zipSync, strToU8 } from 'fflate';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const bundle = await build({
  absWorkingDir: process.cwd(),
  entryPoints: ['src/main.jsx'],
  format: 'iife',
  globalName: 'LensAddon',
  bundle: true,
  platform: 'browser',
  target: 'firefox115',
  write: false,
  jsx: 'automatic',
  jsxImportSource: 'preact',
  charset: 'utf8',
  loader: { '.css': 'text', '.svg': 'base64' },
  banner: { js: 'var document;' },
  footer: {
    js: `
function startup(data,reason){return LensAddon.startup(data,reason)}
function shutdown(data,reason){return LensAddon.shutdown(data,reason)}
function onMainWindowLoad({window}){LensAddon.attach(window)}
function onMainWindowUnload({window}){LensAddon.detach(window)}
function onLibraryViewLoad({window,libraryView}){LensAddon.libraryViewChanged(window,libraryView,true)}
function onLibraryViewUnload({window,libraryView}){LensAddon.libraryViewChanged(window,libraryView,false)}
function install(){} function uninstall(){}`,
  },
});
const files = { 'bootstrap.js': bundle.outputFiles[0].contents };
for (const f of ['icon.svg', 'manifest.json', 'prefs.xhtml']) files[f] = fs.readFileSync('static/' + f);
files['NOTICE.txt'] = strToU8(
  ['preact/LICENSE', 'lucide-preact/LICENSE', 'marked/LICENSE.md', 'katex/LICENSE', 'smol-toml/LICENSE']
    .map((f) => f + '\n' + fs.readFileSync('node_modules/' + f, 'utf8'))
    .join('\n\n'),
);
fs.mkdirSync('dist', { recursive: true });
for (const [k, v] of Object.entries(files)) fs.writeFileSync('dist/' + k, v);
const bytes = zipSync(files, { level: 9, mtime: new Date(2026, 0, 1) });
const {
  version,
  homepage_url: homepage,
  applications: { zotero },
} = JSON.parse(files['manifest.json'].toString());
if (
  version !== JSON.parse(fs.readFileSync('package.json', 'utf8')).version ||
  !/^\d+\.\d+\.\d+$/.test(version)
)
  throw Error('Invalid release version');
if (zotero.update_url !== `${homepage}/releases/latest/download/updates.json`)
  throw Error('Update manifest must point to the release repository');
const asset = 'paperrove.xpi';
const hash = createHash('sha256').update(bytes).digest('hex');
const updates = {
  addons: {
    [zotero.id]: {
      updates: [
        {
          version,
          update_link: `${homepage}/releases/download/v${version}/${asset}`,
          update_hash: `sha256:${hash}`,
          applications: {
            zotero: {
              strict_min_version: zotero.strict_min_version,
              strict_max_version: zotero.strict_max_version,
            },
          },
        },
      ],
    },
  },
};
fs.writeFileSync(asset, bytes);
fs.writeFileSync('updates.json', JSON.stringify(updates, null, 2) + '\n');
fs.writeFileSync('SHA256SUMS', `${hash}  ${asset}\n`);
console.log(`Built ${asset} v${version}`);
