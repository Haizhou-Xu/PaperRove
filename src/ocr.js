// Tesseract consumes a PNG on stdin. No image is written to a temp file.
export const languages = {
  eng: '英语',
  chi_sim: '简体中文',
  'chi_sim+eng': '中英混合',
  chi_tra: '繁体中文',
};
const approved = new Set();
export async function localOCR(win, image, lang, signal) {
  if (!Object.hasOwn(languages, lang) || !image.startsWith('data:image/png;base64,'))
    throw Error('OCR 输入无效。');
  const sp = ChromeUtils.importESModule('resource://gre/modules/Subprocess.sys.mjs').Subprocess;
  const path = Zotero.isWin
    ? Services.env.get('PATH')
    : '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin';
  const command = await sp
    .pathSearch(Zotero.isWin ? 'tesseract.exe' : 'tesseract', { PATH: path })
    .catch(() => null);
  if (!command) throw Error('未找到 Tesseract，请安装本地 OCR 引擎与语言包。');
  if (!approved.has(command)) {
    if (
      !win.confirm(
        `允许使用以下本地程序识别本页？\n${command}\n仅将当前页图片传给本机程序，不调用模型。`,
      )
    )
      return '';
    approved.add(command);
  }
  if (signal.aborted) throw Error('已取消');
  const bytes = Uint8Array.from(atob(image.split(',')[1]), (c) => c.charCodeAt(0));
  const environment = { PATH: path, OMP_THREAD_LIMIT: '2' };
  for (const key of ['TESSDATA_PREFIX', 'SystemRoot', 'TMPDIR', 'TEMP', 'TMP'])
    if (Services.env.exists(key)) environment[key] = Services.env.get(key);
  const child = await sp.call({
    command,
    arguments: ['stdin', 'stdout', '-l', lang],
    environment,
    stderr: 'pipe',
    workdir: PathUtils.tempDir,
  });
  const stop = () => child.kill().catch(() => {});
  const read = async (pipe) => {
    let out = '';
    const decoder = new TextDecoder();
    for (;;) {
      const data = await pipe.read();
      if (!data.byteLength) return out + decoder.decode();
      out += decoder.decode(data, { stream: true });
      if (out.length > 1000000) throw Error('识别内容过长。');
    }
  };
  signal.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(stop, 60000);
  try {
    if (signal.aborted) throw Error('已取消');
    const [text, err, status] = await Promise.all([
      read(child.stdout),
      read(child.stderr),
      child.wait(),
      child.stdin.write(bytes.buffer).finally(() => child.stdin.close()),
    ]);
    if (signal.aborted) throw Error('已取消');
    if (status.exitCode !== 0 || /failed loading language/i.test(err))
      throw Error(`无法识别，请检查 Tesseract 语言包：${lang}。`);
    if (!text.trim()) throw Error('本页没有识别出文字。');
    return text.trim();
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
    await stop();
  }
}
