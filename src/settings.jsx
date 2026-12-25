import { useState, useRef, useEffect } from 'preact/hooks';
import { Plus, Trash2, RefreshCw, Check, ChevronLeft, ArrowDownToLine, Square } from 'lucide-preact';
import { modes, commands, endpoint, request, templates } from './core.js';
import { Select } from './select.jsx';
import { agyModelOptions, isCLI, resolveCLI, listAgyModels } from './cli.js';
import { providers, routes, bases, checkProvider, wire } from './providers.js';
import { uid, active, secret, storeKey, forget, saveConfig, config, clearHistory } from './zotero.js';
export function Icon({ title, icon: I, action, disabled, children, cls = '' }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={disabled}
      class={'ic ' + cls}
      onClick={action}
    >
      <I size={16} strokeWidth={1.75} />
      {children}
    </button>
  );
}
function Field({ name, value, set, type = 'text', ...args }) {
  return (
    <label class="field">
      <span>{name}</span>
      {type === 'area' ? (
        <textarea value={value} onInput={(e) => set(e.currentTarget.value)} {...args} />
      ) : (
        <input
          type={type}
          value={value}
          autocomplete="off"
          spellCheck={false}
          onInput={(e) => set(e.currentTarget.value)}
          {...args}
        />
      )}
    </label>
  );
}
function CheckBox({ label, value, change }) {
  return (
    <label class="checkbox">
      <input type="checkbox" checked={!!value} onChange={(e) => change(e.currentTarget.checked)} />
      {label}
    </label>
  );
}
export function Settings({ win, back, saved, startCommand }) {
  const [c, C] = useState(config),
    [tab, T] = useState(startCommand ? 'prompts' : 'api'),
    [index, J] = useState(
      Math.max(
        0,
        c.commands.findIndex((x) => x.id === startCommand),
      ),
    ),
    [msg, M] = useState(''),
    [fetched, setFetched] = useState(0),
    [running, R] = useState(false);
  const draft = useRef({}),
    ctrl = useRef(),
    [key, K] = useState(''),
    p = active(c),
    cmd = c.commands[index];
  useEffect(() => () => ctrl.current?.abort(), []);
  function resetRequest() {
    ctrl.current?.abort();
    ctrl.current = null;
    R(false);
    setFetched(0);
    M('');
  }
  const update = (patch) => C((v) => ({ ...v, ...patch }));
  const editP = (patch) => {
    const q = { ...p, ...patch };
    if ('executable' in patch && patch.executable !== p.executable) {
      resetRequest();
      q.models = [];
      q.modelLabels = {};
    }
    if ('url' in patch) {
      K('');
      resetRequest();
      q.models = [];
      delete draft.current[p.id];
    }
    update({ profiles: c.profiles.map((v) => (v.id === p.id ? q : v)) });
  };
  const editCmd = (patch) =>
    update({ commands: c.commands.map((v, j) => (j === index ? { ...v, ...patch } : v)) });
  function changeProfile(id) {
    resetRequest();
    K(draft.current[id] || '');
    update({ active: id });
  }
  function changeProvider(provider) {
    if (provider === (p.provider || 'chat')) return;
    const local = isCLI({ provider });
    editP({
      provider,
      route: 'responses',
      url: bases[provider] || '',
      model: local ? 'auto' : '',
      name: providers[provider],
      models: [],
      modelLabels: {},
      embedding: '',
      remember: false,
      stream: !local,
      executable: '',
    });
  }
  function newProfile() {
    const id = uid();
    update({
      profiles: [...c.profiles, { id, name: '新配置', url: '', model: '', stream: true }],
      active: id,
    });
    K('');
    resetRequest();
  }
  function existing(q) {
    return config().profiles.find((x) => x.id === q.id && x.url === q.url);
  }
  function keyFor(q) {
    return draft.current[q.id] ?? (existing(q) ? secret(existing(q)) : '');
  }
  async function test(list = false) {
    if (ctrl.current) return;
    const agyList = list && p.provider === 'agy';
    R(true);
    M(agyList ? '正在读取模型列表…' : '连接中…');
    const ctl = new win.AbortController();
    ctrl.current = ctl;
    const timer = setTimeout(() => ctl.abort(), isCLI(p) && !list ? 120000 : 30000);
    try {
      const start = Date.now();
      const probe = p.provider === 'agy' && !list ? 'LENS-' + uid().slice(0, 7) : 'OK';
      const result = agyList
        ? await listAgyModels(p, ctl.signal)
        : await request(
            p,
            keyFor(p),
            [{ role: 'user', content: `Reply with exactly ${probe} and nothing else.` }],
            ctl.signal,
            undefined,
            list ? 'models' : 'chat/completions',
          );
      if (ctrl.current !== ctl) return;
      if (ctl.signal.aborted) throw Error('连接超时');
      if (list) {
        const patch = agyList ? result : { models: result };
        if (!patch.models.length) {
          M('未返回模型，请手动填写模型 ID。');
          return;
        }
        C((prev) => ({
          ...prev,
          profiles: prev.profiles.map((x) => (x.id === p.id ? { ...x, ...patch } : x)),
        }));
        setFetched((n) => n + 1);
        M(`找到 ${patch.models.length} 个模型`);
      } else if (p.provider === 'agy' && !result.includes(probe)) {
        M('未收到测试短码，无法确认问题已送达。');
      } else M(`连接正常 · ${Date.now() - start} ms`);
    } catch (e) {
      if (ctrl.current === ctl) M(ctl.signal.aborted ? '连接超时' : e.message);
    } finally {
      clearTimeout(timer);
      if (ctrl.current === ctl) {
        R(false);
        ctrl.current = null;
      }
    }
  }
  async function submit() {
    try {
      const before = config();
      for (const q of c.profiles) {
        if (!isCLI(q)) {
          endpoint(q.url);
          checkProvider(q);
        } else if (!q.model.trim()) q.model = 'auto';
        if (!q.name.trim()) throw Error('请填写配置名称。');
      }
      if (c.commands.some((x) => !x.prompt.trim() || !x.name.trim()))
        throw Error('命令名称和内容不能为空。');
      if (
        !c.saveHistory &&
        before.saveHistory &&
        !win.confirm('关闭后将删除所有已保存的本地对话，继续吗？')
      )
        return;
      for (const q of c.profiles) {
        const old = before.profiles.find((x) => x.id === q.id),
          k = keyFor(q);
        if (old && (old.url !== q.url || old.remember !== q.remember)) forget(old);
        if (!isCLI(q) && (q.id in draft.current || old?.remember !== q.remember)) await storeKey(q, k);
      }
      for (const old of before.profiles) if (!c.profiles.some((q) => q.id === old.id)) forget(old);
      const clamp = (x, min, max) => Math.min(max, Math.max(min, Math.round(Number(x) || 0)));
      const next = {
        ...c,
        budget: clamp(c.budget, 2000, 500000),
        history: clamp(c.history, 0, 30),
        width: clamp(c.width, 305, 760),
        size: clamp(c.size, 12, 22),
      };
      saveConfig(next);
      if (!next.saveHistory) await clearHistory();
      draft.current = {};
      K('');
      C(next);
      M('已保存');
      saved(next);
    } catch (e) {
      M(e.message || String(e));
    }
  }
  return (
    <section class="settings">
      <header>
        {back && <Icon icon={ChevronLeft} action={back} title="返回" />}
        <b>Paper Lens</b>
        <span class="spacer" />
        <small>1.1.2</small>
      </header>
      <div class="tabs">
        {Object.entries({
          api: '对话模型',
          vector: '向量模型',
          prompts: '提示词',
          display: '侧边栏',
          other: '其它',
        }).map(([id, label]) => (
          <button
            class={id === tab ? 'chosen' : ''}
            onClick={() => {
              T(id);
              setFetched(0);
              M('');
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <div class="form scroll">
        {tab === 'api' && (
          <>
            <div class="line">
              <Select
                label="模型配置"
                value={p.id}
                options={Object.fromEntries(c.profiles.map((x) => [x.id, x.name]))}
                onChange={changeProfile}
              />
              <Icon icon={Plus} title="新增配置" action={newProfile} />
              <Icon
                icon={Trash2}
                title="移除配置"
                disabled={c.profiles.length === 1}
                action={() => {
                  if (win.confirm('从列表移除此配置？保存后生效。')) {
                    const profiles = c.profiles.filter((x) => x.id !== p.id);
                    update({ profiles });
                    changeProfile(profiles[0].id);
                  }
                }}
              />
            </div>
            <div class="field">
              <span>接入方式</span>
              <Select
                label="接入方式"
                options={providers}
                value={p.provider || 'chat'}
                onChange={changeProvider}
              />
            </div>
            <Field name="配置名称" value={p.name} set={(name) => editP({ name })} />
            {p.provider === 'cc' && (
              <div class="field">
                <span>代理路由</span>
                <Select
                  label="代理路由"
                  options={routes}
                  value={p.route || 'responses'}
                  onChange={(route) => {
                    resetRequest();
                    editP({ route, models: [], model: '', embedding: '' });
                  }}
                />
              </div>
            )}
            {isCLI(p) ? (
              <>
                <Field
                  name="程序路径"
                  value={p.executable || ''}
                  set={(executable) => editP({ executable })}
                  placeholder="自动查找或填写绝对路径"
                />
                <button
                  class="soft"
                  disabled={running}
                  onClick={async () => {
                    try {
                      const executable = await resolveCLI(p);
                      editP({ executable });
                      M('已找到程序，未发送请求');
                    } catch (e) {
                      M(e.message);
                    }
                  }}
                >
                  检测本地程序
                </button>
                <small>使用 CLI 当前登录。测试会向它发送一条简短请求，可能消耗额度。仅支持文本。</small>
              </>
            ) : (
              <>
                <Field
                  name="Base URL"
                  value={p.url}
                  placeholder="https://example.com/v1"
                  set={(url) => editP({ url })}
                />
                <Field
                  name="API Key"
                  type="password"
                  value={key}
                  placeholder={
                    existing(p) && !(p.id in draft.current)
                      ? '留空沿用现有密钥（如有）'
                      : '本地服务可留空'
                  }
                  set={(v) => {
                    resetRequest();
                    K(v);
                    draft.current[p.id] = v;
                    editP({ models: [] });
                  }}
                />
                <div class="line">
                  <CheckBox
                    value={p.remember}
                    label="记住密钥"
                    change={(remember) => editP({ remember })}
                  />
                  <span class="spacer" />
                  <button
                    class="link"
                    onClick={() => {
                      resetRequest();
                      editP({ models: [] });
                      draft.current[p.id] = '';
                      K('');
                      M('保存后清除密钥');
                    }}
                  >
                    清除密钥
                  </button>
                </div>
              </>
            )}
            {p.provider === 'agy' && (
              <div class="field">
                <span>模型</span>
                <Select
                  key={p.id + ':agy:' + fetched}
                  searchable
                  openOnMount={fetched > 0}
                  disabled={running}
                  label="选择模型"
                  value={p.model?.trim() || 'auto'}
                  options={agyModelOptions(p)}
                  action={() => test(true)}
                  actionLabel={p.models?.length ? '刷新模型列表' : '获取模型'}
                  onChange={(model) => {
                    editP({ model });
                    M('已选择，请保存');
                  }}
                />
              </div>
            )}
            <Field
              name={p.provider === 'agy' ? '模型 ID' : '模型名称'}
              value={p.model}
              placeholder="填写模型 ID"
              set={(model) => editP({ model })}
            />
            {p.provider !== 'agy' && !!p.models?.length && (
              <Select
                key={p.id + ':' + fetched}
                searchable
                openOnMount={fetched > 0}
                label="选择模型"
                placeholder={`选择模型（${p.models.length}）`}
                value={p.model}
                onChange={(model) => {
                  editP({ model });
                  M('已选择，请保存');
                }}
                options={p.models.map((m) => [m, m])}
              />
            )}
            <div class="line connection-actions">
              {!isCLI(p) && (
                <CheckBox value={p.stream} label="流式输出" change={(stream) => editP({ stream })} />
              )}
              <span class="spacer" />
              {(!isCLI(p) || p.provider === 'agy') && (
                <button class="soft" disabled={running} onClick={() => test(true)}>
                  <ArrowDownToLine size={13} />
                  {p.provider === 'agy' && p.models?.length ? '刷新模型' : '获取模型'}
                </button>
              )}
              {running ? (
                <button
                  class="soft"
                  onClick={() => {
                    resetRequest();
                    M('已取消');
                  }}
                >
                  <Square size={13} />
                  取消
                </button>
              ) : (
                <button class="soft" onClick={() => test()}>
                  测试
                </button>
              )}
            </div>
            {!isCLI(p) && (
              <small>
                {p.provider === 'cc'
                  ? '所选材料将经 CC Switch 本地路由转发给当前供应商。'
                  : '提问将把所选材料发送至该地址。测试仅发送一条简短消息。'}
              </small>
            )}
          </>
        )}
        {tab === 'vector' && !['chat', 'responses'].includes(wire(p)) && (
          <small>此配置使用本地关键词检索，不调用向量模型。</small>
        )}
        {tab === 'vector' && ['chat', 'responses'].includes(wire(p)) && (
          <>
            <b>{p.name} · AskPDF</b>
            <Field
              name="向量模型"
              value={p.embedding || ''}
              placeholder="留空仅使用本地关键词检索"
              set={(embedding) => editP({ embedding })}
            />
            <small>
              向量接口与对话模型共用地址和密钥。启用后，问题与最多 32 段候选原文会发送给该服务。
            </small>
          </>
        )}
        {tab === 'prompts' && (
          <>
            <div class="line">
              <Select
                label="快捷命令"
                options={Object.fromEntries(c.commands.map((x, i) => [i, x.name]))}
                value={index}
                onChange={(v) => J(+v)}
              />
              <Icon
                icon={Plus}
                title="添加命令"
                action={() => {
                  J(c.commands.length);
                  update({
                    commands: [...c.commands, { id: uid(), name: '新命令', mode: 'full', prompt: '' }],
                  });
                }}
              />
              <Icon
                icon={Trash2}
                title="删除自定义命令"
                disabled={commands.some((x) => x.id === cmd.id)}
                action={() => {
                  J(0);
                  update({ commands: c.commands.filter((x) => x !== cmd) });
                }}
              />
            </div>
            <Field name="命令名称" value={cmd.name} set={(name) => editCmd({ name })} />
            <div class="field">
              <span>材料</span>
              <Select
                label="材料来源"
                value={cmd.mode}
                onChange={(mode) => editCmd({ mode })}
                options={modes}
              />
            </div>
            <Field
              type="area"
              name="提示词"
              rows={cmd.id === 'analyze' ? 10 : 5}
              value={cmd.prompt}
              set={(prompt) => editCmd({ prompt })}
            />
            <div class="field">
              <span>模板预设</span>
              <Select
                label="模板预设"
                value={Object.keys(templates).find((k) => templates[k] === c.template) || ''}
                placeholder="自定义"
                options={Object.fromEntries(Object.keys(templates).map((k) => [k, k]))}
                onChange={(key) => {
                  if (
                    Object.values(templates).includes(c.template) ||
                    win.confirm('用选定预设替换当前模板？')
                  )
                    update({ template: templates[key] });
                }}
              />
            </div>
            <Field
              type="area"
              name="笔记模板"
              rows={6}
              value={c.template}
              set={(template) => update({ template })}
            />
            <button
              class="soft"
              onClick={() => {
                const original = commands.find((v) => v.id === cmd.id);
                if (original) editCmd(original);
              }}
              disabled={!commands.some((v) => v.id === cmd.id)}
            >
              <RefreshCw size={14} />
              重置当前命令
            </button>
          </>
        )}
        {tab === 'display' && (
          <>
            <div class="field">
              <span>外观</span>
              <Select
                label="外观"
                value={c.theme}
                onChange={(theme) => update({ theme })}
                options={{ auto: '跟随系统', light: '浅色', dark: '深色' }}
              />
            </div>
            <div class="field">
              <span>对话背景</span>
              <Select
                label="背景"
                value={c.paper}
                onChange={(paper) => update({ paper })}
                options={{ default: '默认', warm: '米白', green: '浅绿', blue: '雾蓝' }}
              />
            </div>
            <Field
              name="字号 (px)"
              type="number"
              min="12"
              max="22"
              value={c.size}
              set={(size) => update({ size })}
            />
            <Field
              name="宽度 (px)"
              type="number"
              min="305"
              max="760"
              value={c.width}
              set={(width) => update({ width })}
            />
          </>
        )}
        {tab === 'other' && (
          <>
            <Field name="回答语言" value={c.language} set={(language) => update({ language })} />
            <Field
              name="材料字符上限"
              type="number"
              min="2000"
              max="500000"
              value={c.budget}
              set={(budget) => update({ budget })}
            />
            <Field
              name="上下文轮数"
              type="number"
              min="0"
              max="30"
              value={c.history}
              set={(history) => update({ history })}
            />
            <Field
              name="系统提示词"
              type="area"
              rows={5}
              value={c.system}
              set={(system) => update({ system })}
            />
            <CheckBox
              label="在本机保留对话记录"
              value={c.saveHistory}
              change={(saveHistory) => update({ saveHistory })}
            />
            <small>历史记录包含提问、回答及引用选段，在当前 Zotero 配置目录以明文保存，不同步。</small>
          </>
        )}
      </div>
      <footer>
        <span role="status">{msg}</span>
        <button class="primary" onClick={submit} disabled={running}>
          <Check size={15} />
          保存
        </button>
      </footer>
    </section>
  );
}
