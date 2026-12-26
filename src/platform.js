// Never feed shell launchers, user text, or command strings to cmd.exe or /bin/sh.
const npmEntries = {
  codex: ['@openai', 'codex', 'bin', 'codex.js'],
  claude: ['@anthropic-ai', 'claude-code', 'cli.js'],
};
export function absoluteProgramPath(file, windows) {
  if (typeof file !== 'string' || !file || /[\0\r\n]/.test(file)) return false;
  if (!windows) return file.startsWith('/') && !file.includes(':');
  return (
    /^[a-z]:[\\/]/i.test(file) &&
    !/[;:"<>|?*]/.test(file.slice(2)) &&
    !/(^|[\\/])\.\.([\\/]|$)/.test(file)
  );
}
export function programDirs({ win, mac, home, env, nvm = [], join }) {
  const entries = [],
    used = new Set();
  function add(dir, ...sub) {
    if (!absoluteProgramPath(dir, win)) return;
    const file = sub.length ? join(dir, ...sub) : dir;
    const key = win ? file.toLowerCase().replaceAll('/', '\\') : file;
    if (used.has(key)) return;
    used.add(key);
    entries.push(file);
  }
  add(home, '.local', 'bin');
  add(home, '.npm-global', 'bin');
  if (win) {
    add(env('LOCALAPPDATA'), 'Programs', 'Antigravity', 'bin');
    add(env('LOCALAPPDATA'), 'Programs', 'Antigravity CLI', 'bin');
    add(env('LOCALAPPDATA'), 'Microsoft', 'WinGet', 'Links');
    add(home, 'scoop', 'shims');
    add(env('ProgramFiles'), 'nodejs');
    add(env('APPDATA'), 'npm');
    add(env('NVM_SYMLINK'));
    add(env('VOLTA_HOME'), 'bin');
  } else {
    for (const dir of nvm) add(dir, 'bin');
    add(home, '.volta', 'bin');
    add(home, '.cargo', 'bin');
    add(home, '.local', 'share', 'pnpm');
    if (mac) {
      add('/opt/homebrew/bin');
      add('/Applications/Antigravity.app/Contents/Resources/app/bin');
    }
    add('/usr/local/bin');
    add('/usr/bin');
    add('/bin');
    if (!mac) {
      add('/snap/bin');
      add('/home/linuxbrew/.linuxbrew/bin');
      add(home, '.linuxbrew', 'bin');
      add(home, '.nix-profile', 'bin');
      add('/run/current-system/sw/bin');
    }
  }
  for (const entry of (env('PATH') || '').split(win ? ';' : ':'))
    add(entry.trim().replace(/^"(.*)"$/, '$1'));
  return entries;
}
export function windowsCandidates(tool, dirs, join, explicit = '') {
  if (!['codex', 'claude', 'agy'].includes(tool)) throw Error('未知的 CLI。');
  const exe = tool + '.exe',
    entry = npmEntries[tool];
  if (explicit) {
    if (!absoluteProgramPath(explicit, true)) return [];
    const file = explicit.replaceAll('/', '\\'),
      base = file.split('\\').at(-1).toLowerCase();
    if (base === exe) return [file];
    if (!entry) return [];
    if (base === tool + '.cmd')
      return [join(file.slice(0, file.lastIndexOf('\\')), 'node_modules', ...entry)];
    return file.toLowerCase().endsWith('\\node_modules\\' + entry.join('\\')) ? [file] : [];
  }
  const paths = dirs.map((dir) => join(dir, exe));
  if (entry) for (const dir of dirs) paths.push(join(dir, 'node_modules', ...entry));
  return paths;
}
export async function windowsLaunch(tool, dirs, join, exists, explicit = '') {
  const candidates = windowsCandidates(tool, dirs, join, explicit);
  if (!candidates.length) throw Error(`请填写 ${tool}.exe 的本地完整路径。`);
  for (const file of candidates) {
    if (!(await exists(file))) continue;
    if (!file.toLowerCase().endsWith('.js')) return { command: file, entry: file, prefix: [] };
    for (const dir of dirs) {
      const node = join(dir, 'node.exe');
      if (await exists(node)) return { command: node, entry: file, prefix: [file] };
    }
    throw Error('已找到 npm 程序，但没有找到 node.exe。');
  }
  throw Error(`未找到 ${tool}.exe 或可验证的 npm 入口，请在设置中指定程序路径。`);
}
