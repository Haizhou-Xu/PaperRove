// Usage: npm run test:host -- <absolute path to the Zotero executable>
// All writes and application shutdown are restricted to the freshly created profile.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { Script } from 'node:vm';
import { setTimeout as delay } from 'node:timers/promises';
import manifest from '../static/manifest.json' with { type: 'json' };
import './verify-host-input.mjs';
const app = process.argv[2];
const temp = (process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_TEMP) || os.tmpdir();
const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(temp, 'paperrove-test-')));
const data = path.join(dir, 'data'),
  profile = path.join(dir, 'profile'),
  extensions = path.join(profile, 'extensions');
fs.mkdirSync(data);
fs.mkdirSync(extensions, { recursive: true });
const packageId = manifest.applications.zotero.id;
fs.copyFileSync(new URL('../paperrove.xpi', import.meta.url), path.join(extensions, packageId + '.xpi'));
const prefs = {
  'extensions.autoDisableScopes': 0,
  'extensions.enabledScopes': 15,
  'extensions.zotero.useDataDir': true,
  'extensions.zotero.dataDir': data,
  'extensions.zotero.httpServer.enabled': false,
  'extensions.zotero.firstRun': false,
  'extensions.zotero.firstRun2': false,
  'extensions.zotero.sync.autoSync': false,
  'extensions.zotero.integration.skipInstallation': true,
  'extensions.zotero.automaticScraperUpdates': false,
  'app.update.auto': false,
  'extensions.update.enabled': false,
  'network.proxy.type': 0,
};
fs.writeFileSync(
  path.join(profile, 'user.js'),
  Object.entries(prefs)
    .map(([key, value]) => `user_pref(${JSON.stringify(key)},${JSON.stringify(value)});`)
    .join('\n'),
);
function pdf() {
  const stream = 'BT /F1 14 Tf 50 690 Td (Sample size is 240.) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let file = '%PDF-1.4\n',
    index = 'xref\n0 6\n0000000000 65535 f \n';
  objects.forEach((obj, i) => {
    index += String(file.length).padStart(10, '0') + ' 00000 n \n';
    file += `${i + 1} 0 obj\n${obj}\nendobj\n`;
  });
  return `${file}${index}trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n${file.length}\n%%EOF\n`;
}
fs.writeFileSync(path.join(dir, 'sample.pdf'), pdf());
let received = false;
const server = http.createServer((req, res) => {
  if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
    res.writeHead(404);
    res.end();
    return;
  }
  let text = '';
  req.setEncoding('utf8');
  req.on('data', (c) => {
    text += c;
  });
  req.on('end', () => {
    received = text.includes('Sample size is 240') && text.includes('[1:1#1]');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    setTimeout(
      () =>
        res.end(
          JSON.stringify({
            choices: [
              { message: { content: '## Findings\n\nSample size: 240 [1:1#1]' }, finish_reason: 'stop' },
            ],
          }),
        ),
      300,
    );
  });
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const fixture = {
  ...manifest,
  name: 'PaperRove local test',
  applications: { zotero: { ...manifest.applications.zotero, id: 'isolated-test@paperrove.local' } },
};
delete fixture.icons;
fixture.applications.zotero.update_url = 'https://example.invalid/fixture.json';
const settings = {
  profiles: [
    {
      id: 'mock',
      name: 'mock',
      model: 'test',
      provider: 'chat',
      stream: false,
      url: `http://127.0.0.1:${server.address().port}/v1`,
    },
  ],
  active: 'mock',
};
const code = `function startup(){(async()=>{
  const root=${JSON.stringify(dir)}, profile=${JSON.stringify(profile)},data=${JSON.stringify(data)};
  const result=PathUtils.join(root,'result.json');
  const delay=ms=>new Promise(r=>setTimeout(r,ms));
  const until=async(fn,msg)=>{for(let i=0;i<170;i++){if(fn())return;await delay(100);}throw Error(msg);};
  await Zotero.initializationPromise;
  const equal=(a,b)=>Zotero.isWin?a.toLowerCase()===b.toLowerCase():a===b;
  if(!equal(Zotero.Profile.dir,profile)||!equal(Zotero.DataDirectory.dir,data)){Zotero.debug('PaperRove: refused unrecognized test profile');return;}
  const status={version:Zotero.version,platform:Zotero.platformMajorVersion,success:false};
  try{
    await Zotero.uiReadyPromise;const win=Zotero.getMainWindow();
    await until(()=>win.ZoteroPane?.itemsView&&win.ZoteroPane.collectionsView?.itemTreeView&&win.document.getElementById('paper-lens-toggle'),'library tree or launcher missing');
    await win.ZoteroPane.itemsView.waitForLoad?.();
    Zotero.Prefs.set('paperLens.settings',${JSON.stringify(JSON.stringify(settings))});
    const item=new Zotero.Item('journalArticle');item.setField('title','Sample article');await item.saveTx();await win.ZoteroPane.selectItem(item.id);
    win.document.getElementById('paper-lens-toggle').click();
    const q=s=>win.document.getElementById('paper-lens-host')?.shadowRoot?.querySelector(s);
    await until(()=>q('.side')?.offsetWidth,'library sidebar unavailable');
    const doc=await Zotero.Attachments.importFromFile({file:PathUtils.join(root,'sample.pdf'),parentItemID:item.id});
    const reader=await Zotero.Reader.open(doc.id);await reader._initPromise;
    await delay(1450);
    await until(()=>q('.starters button')&&q('.caption')?.textContent==='Sample article','reader sidebar unavailable');
    const analyze=[...q('.starters').querySelectorAll('button')].find(b=>b.textContent.includes('分析文献'));analyze.click();
    await until(()=>q('.generating'),'no pending state');
    const question=q('textarea[aria-label="提问"]');question.value='Next question';question.dispatchEvent(new win.Event('input',{bubbles:true}));
    await until(()=>q('.assistant:not(.generating) .cite'),'no verified citation');
    if(question.value!=='Next question')throw Error('draft overwritten');
    q('.assistant .cite').click();await until(()=>q('.source-preview .matched'),'PDF quote not matched');
    q('[title="关闭引用出处"]').click();const original=win.confirm;
    try{win.confirm=s=>s.includes('新建子笔记')&&s.includes('Sample article');q('[title="保存为笔记"]').click();await until(()=>item.getNotes().length===1,'note not saved');}finally{win.confirm=original;}
    const note=Zotero.Items.get(item.getNotes()[0]);
    if(!note.getNote().includes(doc.key+'?page=1'))throw Error('invalid note link');
    await until(()=>q('[title="打开笔记"]'),'saved note control missing');q('[title="打开笔记"]').click();
    await until(()=>[...Services.wm.getEnumerator(null)].some(w=>[...w.document.querySelectorAll('note-editor')].some(el=>el._editorInstance&&(el._editorInstance.itemID??el._editorInstance._item?.id??el.item?.id)===note.id)),'saved note did not open');
    status.success=true;
  }catch(e){status.error=String(e);}finally{await IOUtils.writeJSON(result,status,{tmpPath:result+'.tmp'});setTimeout(()=>Services.startup.quit(Components.interfaces.nsIAppStartup.eForceQuit),400);}
})()}`;
new Script(code);
const fixtureDirectory = path.join(dir, 'fixture');
fs.mkdirSync(fixtureDirectory);
fs.writeFileSync(path.join(fixtureDirectory, 'manifest.json'), JSON.stringify(fixture));
fs.writeFileSync(path.join(fixtureDirectory, 'bootstrap.js'), code);
fs.writeFileSync(path.join(extensions, fixture.applications.zotero.id), fixtureDirectory + '\n');
const logFile = path.join(dir, 'test-log.txt'),
  log = fs.openSync(logFile, 'w');
const windows = process.platform === 'win32';
const child = spawn(
  app,
  [
    ...(windows ? ['-wait-for-browser'] : []),
    '-no-remote',
    '-profile',
    profile,
    '-datadir',
    data,
    '-ZoteroDebugText',
  ],
  {
    stdio: ['ignore', log, log],
    env: { ...process.env, MOZ_NO_REMOTE: '1', CODEX_HOME: path.join(dir, 'codex-test') },
  },
);
fs.closeSync(log);
const timeout = setTimeout(() => child.kill(), 150000);
const deadline = Date.now() + 150000;
const resultPath = path.join(dir, 'result.json');
try {
  await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', resolve);
  });
  // A Windows launcher can exit while the process holding the profile is still running.
  if (windows) {
    while (Date.now() < deadline && !fs.existsSync(resultPath)) await delay(300);
    if (fs.existsSync(resultPath)) await delay(1800);
  }
  if (!fs.existsSync(resultPath)) {
    console.error(
      fs
        .readFileSync(logFile, 'utf8')
        .split('\n')
        .filter((x) =>
          /isolated-test@|Error:|refused unrecognized|paper-lens@local|JavaScript error/.test(x),
        )
        .slice(-14)
        .map((x) => x.slice(0, 200))
        .join('\n'),
    );
    throw Error('Test host ended before writing result');
  }
  const result = JSON.parse(fs.readFileSync(resultPath, 'utf8'));
  console.log({ os: process.platform, arch: process.arch, ...result, received });
  if (!result.success || !received) throw Error('Host verification failed');
} finally {
  clearTimeout(timeout);
  server.close();
  if (!windows || fs.existsSync(resultPath)) {
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 });
  }
}
