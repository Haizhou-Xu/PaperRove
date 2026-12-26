import path from 'node:path';
import fs from 'node:fs';
import '../tests/verify-package.mjs';
const app = process.argv[2];
if (
  !app ||
  !path.isAbsolute(app) ||
  !/^zotero(?:-bin|\.exe)?$/i.test(path.basename(app)) ||
  !fs.statSync(app).isFile()
)
  throw Error('Pass the absolute path to the Zotero executable.');
