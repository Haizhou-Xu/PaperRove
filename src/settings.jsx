import { useState, useRef, useEffect } from 'preact/hooks';
import { productName } from './brand.js';
import {
  Plus,
  Trash2,
  RefreshCw,
  Check,
  ChevronLeft,
  Square,
  Pencil,
  Terminal,
  Cloud,
  ChevronDown,
  Copy,
  AlertCircle,
  CheckCircle2,
  Plug,
  SlidersHorizontal,
  MessageSquare,
  Layers,
  Settings2,
  NotebookPen,
  PanelRight,
  LoaderCircle,
  ListFilter,
} from 'lucide-preact';
import { modes, commands, endpoint, request, templates, modelEntries } from './core.js';
import { duties, modelRate } from './routing.js';
import { ExternalLink, Star } from 'lucide-preact';
import { Select } from './select.jsx';
import {
  localModelOptions,
  isCLI,
  resolveCLI,
  listLocalModels,
  readCodexInfo,
  checkCodexLogin,
  hasLocalCatalog,
} from './cli.js';
import { effortNames, effortsFor, version } from './codex.js';
import { withCodexInfo } from './codex-config.js';
import { providers, routes, bases, checkProvider, wire } from './providers.js';
import {
  uid,
  active,
  secret,
  storeKey,
  forget,
  saveConfig,
  config,
  clearHistory,
  copy,
} from './zotero.js';
const sections = [
  ['api', '模型', MessageSquare],
  ['vector', '向量', Layers],
  ['prompts', '提示词', NotebookPen],
  ['display', '外观', PanelRight],
  ['other', '通用', Settings2],
];
const localNames = { codex: 'Codex CLI', claude: 'Claude Code', agy: 'Antigravity CLI' };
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
        <textarea
          aria-label={name}
          value={value}
          onInput={(e) => set(e.currentTarget.value)}
          {...args}
        />
      ) : (
        <input
          aria-label={name}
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
export function Settings({ win, back, saved, startCommand, expand }) {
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
    [running, R] = useState(false),
    [login, setLogin] = useState(''),
    [route, setRoute] = useState(null),
    [advanced, setAdvanced] = useState(false),
    [editing, setEditing] = useState(false),
    [overview, showOverview] = useState(false),
    [filter, setFilter] = useState(''),
    [failed, setFailed] = useState(false);
  const draft = useRef({}),
    ctrl = useRef(),
    [key, K] = useState(''),
    p = active(c),
    cmd = c.commands[index];
  const local = isCLI(p),
    catalog = hasLocalCatalog(p),
    codex = p.provider === 'codex';
  const efforts = effortsFor(p);
  const modelOptions = catalog ? localModelOptions(p) : (p.models || []).map((id) => [id, id]);
  const selectedName = p.name === providers[p.provider] && c.profiles.length === 1 ? '默认配置' : p.name;
  const hasModels = !!p.models?.length;
  const profiles = c.profiles.filter((x) =>
    [x.name, providers[x.provider || 'chat'], x.model, x.defaultModel]
      .join(' ')
      .toLowerCase()
      .includes(filter.trim().toLowerCase()),
  );
  const apiMode = route?.custom || !!route?.envKey;
  const applyInfo = (info) => {
    setRoute(info.route);
    C((prev) => ({
      ...prev,
      profiles: prev.profiles.map((q) => (q.id === p.id ? withCodexInfo(q, info) : q)),
    }));
  };
  useEffect(() => {
    if (!codex || tab !== 'api') return;
    let stale = false;
    const sync = async () => {
      if (ctrl.current) return;
      try {
        const info = await readCodexInfo();
        if (!stale && !ctrl.current) applyInfo(info);
      } catch (e) {
        if (!stale && !ctrl.current) {
          setRoute(null);
          setFailed(true);
          M(e.message);
        }
      }
    };
    sync();
    win.addEventListener('focus', sync);
    return () => {
      stale = true;
      win.removeEventListener('focus', sync);
    };
  }, [p.id, codex, tab, p.executable]);
  const chooseModel = (model) => {
    editP({ model, effort: 'auto', contextWindow: 0 });
    setFailed(false);
    M('已选择，请保存');
  };
  function clearState() {
    showOverview(false);
    setFilter('');
    setEditing(false);
    setAdvanced(false);
    setLogin('');
    setRoute(null);
    setFailed(false);
  }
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
    if (q.model !== p.model || q.executable !== p.executable || q.url !== p.url) {
      q.contextWindow = 0;
      q.effort = 'auto';
    }
    if ('executable' in patch && patch.executable !== p.executable) {
      resetRequest();
      q.models = [];
      q.modelLabels = {};
      q.defaultModel = '';
      q.modelEfforts = {};
      q.modelWindows = {};
      q.effort = 'auto';
      setLogin('');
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
    clearState();
    resetRequest();
    K(draft.current[id] || '');
    update({ active: id });
  }
  function changeProvider(provider) {
    if (provider === (p.provider || 'chat')) return;
    const local = isCLI({ provider });
    clearState();
    editP({
      provider,
      route: 'responses',
      url: bases[provider] || '',
      model: local ? 'auto' : '',
      name:
        p.name === providers[p.provider] || p.name === '新配置' || p.name === 'Ollama'
          ? providers[provider]
          : p.name,
      models: [],
      modelLabels: {},
      modelEfforts: {},
      modelWindows: {},
      contextWindow: 0,
      streamUsage: false,
      starred: [],
      rates: [],
      localCatalog: false,
      catalogScope: '',
      defaultModel: '',
      effort: 'auto',
      embedding: '',
      remember: false,
      stream: !local,
      cliStream: provider === 'codex' || provider === 'claude',
      executable: '',
    });
  }
  function newProfile() {
    clearState();
    setEditing(true);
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
  async function test(list = false, inspect = false) {
    if (ctrl.current) return;
    const localList = list && catalog;
    R(inspect ? 'inspect' : list ? 'models' : 'test');
    setFailed(false);
    M(inspect ? '正在读取本机配置…' : list ? '正在获取模型…' : '正在测试连接…');
    const ctl = new win.AbortController();
    ctrl.current = ctl;
    const timer = setTimeout(() => ctl.abort(), isCLI(p) && !list && !inspect ? 120000 : 30000);
    try {
      const start = Date.now();
      const info = codex ? await readCodexInfo() : null;
      if (info) {
        if (ctrl.current !== ctl) return;
        applyInfo(info);
        if (inspect) {
          const { route } = info;
          if (route.missingEnv) throw Error(`Zotero 未检测到 ${route.envKey}，请检查密钥环境变量。`);
          if (route.custom || route.envKey) {
            await resolveCLI(p);
            if (ctrl.current !== ctl) return;
            M('已识别 API 配置，尚未测试连接');
          } else {
            const state = await checkCodexLogin(p, ctl.signal);
            if (ctrl.current !== ctl) return;
            setLogin(state);
            M(state === 'signed-out' ? '' : '已检查 CLI 凭据，尚未测试连接');
          }
          return;
        }
      }
      const probe = local && !list ? 'LENS-' + uid().slice(0, 7) : 'OK';
      const result = localList
        ? await listLocalModels(p, ctl.signal, info)
        : await request(
            { ...p, probe: true },
            keyFor(p),
            [{ role: 'user', content: `Reply with exactly ${probe} and nothing else.` }],
            ctl.signal,
            undefined,
            list ? 'models' : 'chat/completions',
          );
      if (ctrl.current !== ctl) return;
      if (ctl.signal.aborted) throw Error('连接超时');
      if (list) {
        const patch = localList ? result : { models: result };
        if (!patch.models.length) {
          setFailed(true);
          M('未返回模型，请手动填写模型 ID。');
          return;
        }
        C((prev) => ({
          ...prev,
          profiles: prev.profiles.map((x) => (x.id === p.id ? { ...x, ...patch } : x)),
        }));
        setFetched((n) => n + 1);
        M(`找到 ${patch.models.length} 个模型`);
      } else if (local && !result.includes(probe)) {
        setFailed(true);
        M('未收到测试短码，无法确认问题已送达。');
      } else {
        if (codex) setLogin('');
        M(`连接正常 · ${Date.now() - start} ms`);
      }
    } catch (e) {
      if (ctrl.current === ctl) {
        setFailed(true);
        M(ctl.signal.aborted ? '连接超时，请重试。' : e.message);
      }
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
        !win.confirm('关闭后将删除所有已保存的本地对话，并在各窗口开始新对话。继续吗？')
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
      setFailed(false);
      M('已保存');
      saved(next);
    } catch (e) {
      setFailed(true);
      M(e.message || String(e));
    }
  }
  return (
    <section class="settings preferences" data-tab={tab}>
      <header>
        {back && <Icon icon={ChevronLeft} action={back} title="返回" />}
        <span class="brand" />
        <b>{productName}</b>
        <span class="spacer" />
        <small>v{version}</small>
        {expand && <Icon title="独立设置窗口" icon={ExternalLink} action={expand} />}
      </header>
      <div class="tabs">
        {sections.map(([id, label, I]) => (
          <button
            key={id}
            aria-pressed={id === tab}
            class={id === tab ? 'chosen' : ''}
            onClick={() => {
              resetRequest();
              setFailed(false);
              T(id);
              setFetched(0);
              M('');
            }}
          >
            <I size={15} />
            {label}
          </button>
        ))}
      </div>
      <div key={tab} class="form scroll">
        {tab === 'api' && (
          <>
            <div class="line profile-bar">
              <Icon
                title="模型管理中心"
                icon={ListFilter}
                disabled={!!running}
                cls={overview ? 'chosen' : ''}
                action={() => {
                  setFilter('');
                  showOverview(!overview);
                }}
              />
              {editing ? (
                <div class="rename">
                  <input
                    aria-label="配置名称"
                    value={p.name}
                    onInput={(e) => editP({ name: e.currentTarget.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && p.name.trim()) setEditing(false);
                    }}
                  />
                </div>
              ) : (
                <Select
                  label="模型配置"
                  value={p.id}
                  options={Object.fromEntries(
                    c.profiles.map((x) => [x.id, x.id === p.id ? selectedName : x.name]),
                  )}
                  onChange={changeProfile}
                />
              )}
              <Icon
                icon={editing ? Check : Pencil}
                title={editing ? '完成命名' : '重命名配置'}
                action={() => setEditing(!editing)}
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
            {overview && (
              <section class="profile-overview">
                <div class="area-title">
                  <span>模型管理中心</span>
                  <small>{c.profiles.length} 个配置</small>
                </div>
                <input
                  type="search"
                  aria-label="搜索配置"
                  placeholder="搜索供应商或模型"
                  value={filter}
                  onInput={(e) => setFilter(e.currentTarget.value)}
                />
                <div class="scroll profile-results">
                  {profiles.map((x) => (
                    <button
                      type="button"
                      key={x.id}
                      aria-pressed={x.id === p.id}
                      onClick={() => changeProfile(x.id)}
                    >
                      {isCLI(x) ? <Terminal size={16} /> : <Cloud size={16} />}
                      <span>
                        <b class="truncate">{x.name}</b>
                        <small class="truncate">
                          {providers[x.provider || 'chat']} ·{' '}
                          {x.model === 'auto' ? x.defaultModel || '自动' : x.model || '未选模型'}
                        </small>
                      </span>
                      {x.id === p.id && <Check size={15} />}
                    </button>
                  ))}
                  {!profiles.length && <small>没有匹配的配置</small>}
                </div>
              </section>
            )}
            <div class="connection-block">
              <div class="area-title">
                <span>接入方式</span>
                {codex ? (
                  <small>跟随本机配置</small>
                ) : (
                  !local && <small>{p.provider === 'cc' ? '本机代理' : '独立 API'}</small>
                )}
              </div>
              <div class="provider-line">
                {local ? <Terminal size={17} /> : <Cloud size={17} />}
                <Select
                  label="接入方式"
                  options={providers}
                  value={p.provider || 'chat'}
                  onChange={changeProvider}
                />
              </div>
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
              {local ? (
                <>
                  <div class="connection-state">
                    <span class={'client-state ' + (apiMode ? 'api-config' : codex ? login : '')}>
                      <i />
                      {codex ? (
                        apiMode ? (
                          <>
                            <b>API</b>
                            <span class="truncate" title={route.host || route.provider}>
                              {route.host || route.provider}
                            </span>
                          </>
                        ) : login === 'signed-in' ? (
                          '已检测到 CLI 凭据'
                        ) : login === 'signed-out' ? (
                          '未检测到 CLI 凭据'
                        ) : route ? (
                          'Codex 默认服务'
                        ) : (
                          '读取本机配置'
                        )
                      ) : p.executable ? (
                        '已指定本地程序'
                      ) : (
                        '自动查找本地程序'
                      )}
                    </span>
                    {codex ? (
                      <button class="link" disabled={!!running} onClick={() => test(false, true)}>
                        <RefreshCw size={13} />
                        检查配置
                      </button>
                    ) : (
                      <button class="link" onClick={() => setAdvanced(true)}>
                        程序路径
                      </button>
                    )}
                  </div>
                  {codex && route?.missingEnv && (
                    <div class="login-hint">
                      <AlertCircle size={16} />
                      未检测到密钥变量 {route.envKey}
                    </div>
                  )}
                  {codex && !apiMode && login === 'signed-out' && (
                    <div class="login-hint">
                      <AlertCircle size={16} />
                      <div>
                        <b>使用官方账号时可在终端登录</b>
                        <div class="line">
                          <code>codex login</code>
                          <Icon
                            title="复制登录命令"
                            icon={Copy}
                            action={() => {
                              copy('codex login');
                              M('已复制登录命令');
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  )}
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
            </div>
            <div class="connection-block model-block">
              <div class="area-title">
                <span>对话模型</span>
                <Icon
                  icon={Star}
                  title={p.starred?.includes(p.model) ? '取消收藏模型' : '收藏模型'}
                  cls={p.starred?.includes(p.model) ? 'is-starred' : ''}
                  disabled={!p.model}
                  action={() =>
                    editP({
                      starred: p.starred?.includes(p.model)
                        ? p.starred.filter((x) => x !== p.model)
                        : [...(p.starred || []), p.model],
                    })
                  }
                />
                {(!local || catalog) && (
                  <button class="link fetch-models" disabled={!!running} onClick={() => test(true)}>
                    <RefreshCw size={13} />
                    {hasModels ? '刷新模型' : '获取模型'}
                  </button>
                )}
              </div>
              {catalog || hasModels ? (
                <div class="model-line">
                  <Select
                    key={p.id + ':catalog:' + fetched}
                    searchable
                    openOnMount={fetched > 0}
                    disabled={!!running}
                    label="选择模型"
                    value={p.model?.trim() || (local ? 'auto' : '')}
                    options={modelOptions}
                    placeholder={p.model?.trim() || `选择模型（${p.models?.length || 0}）`}
                    action={!local || catalog ? () => test(true) : undefined}
                    actionLabel={hasModels ? '刷新模型列表' : '获取模型'}
                    onChange={chooseModel}
                  />
                </div>
              ) : (
                <input
                  class="model-id"
                  aria-label="模型 ID"
                  value={p.model}
                  placeholder="填写模型 ID"
                  onInput={(e) => editP({ model: e.currentTarget.value })}
                />
              )}
              {efforts.length > 0 && (
                <div class="field effort">
                  <span>推理强度</span>
                  <Select
                    label="推理强度"
                    value={efforts.includes(p.effort) ? p.effort : 'auto'}
                    options={['auto', ...efforts].map((v) => [v, effortNames[v]])}
                    onChange={(effort) => editP({ effort })}
                  />
                </div>
              )}
              {!local && (
                <CheckBox value={p.stream} label="流式输出" change={(stream) => editP({ stream })} />
              )}
              {wire(p) === 'chat' && p.stream && (
                <CheckBox
                  value={p.streamUsage}
                  label="请求流式 Token 用量"
                  change={(streamUsage) => editP({ streamUsage })}
                />
              )}
              <Field
                name="窗口上限"
                type="number"
                value={p.contextWindow || ''}
                min="1"
                max="100000000"
                placeholder="自动检测 · Token"
                set={(value) =>
                  editP({
                    contextWindow: Math.max(0, Math.min(100000000, Math.floor(Number(value) || 0))),
                  })
                }
              />
              {(codex || p.provider === 'claude') && (
                <CheckBox
                  label="CLI 实时输出"
                  value={p.cliStream}
                  change={(cliStream) => editP({ cliStream })}
                />
              )}
              {codex && hasModels && (
                <small class="catalog-count">
                  {p.models.length} 个候选模型 ·{' '}
                  {p.model === 'auto' ? '跟随 Codex 默认模型' : '已固定模型'}
                </small>
              )}
            </div>
            <details class="research-form route-form">
              <summary>模型分工与价格</summary>
              {Object.entries(duties).map(([key, name]) => (
                <div class="field" key={key}>
                  <span>{name}</span>
                  <Select
                    label={name + '模型'}
                    value={c.assignments?.[key] || ''}
                    options={[
                      ['', '跟随当前模型'],
                      ...modelEntries(c.profiles).map(([k, label]) => [
                        k,
                        `${c.profiles.find((q) => q.id === JSON.parse(k)[0])?.name} · ${JSON.parse(k)[1]}`,
                      ]),
                    ]}
                    onChange={(v) => update({ assignments: { ...c.assignments, [key]: v } })}
                  />
                </div>
              ))}
              <CheckBox
                label="发送前预览材料与费用"
                value={c.confirmSend}
                change={(confirmSend) => update({ confirmSend })}
              />
              <small>当前模型单价 · 美元 / 百万 Token</small>
              {['input', 'output'].map((key, i) => (
                <Field
                  key={key}
                  name={i ? '输出单价' : '输入单价'}
                  type="number"
                  min="0"
                  step="any"
                  disabled={!p.model}
                  placeholder="未设置"
                  value={modelRate(p)?.[key] ?? ''}
                  set={(value) =>
                    editP({
                      rates: [
                        ...(p.rates || []).filter((r) => r.model !== p.model),
                        { ...modelRate(p), model: p.model, [key]: value },
                      ],
                    })
                  }
                />
              ))}
              <Field
                name="预估输出"
                type="number"
                value={c.expectedOutput ?? 1000}
                min="1"
                set={(value) =>
                  update({ expectedOutput: Math.min(100000, Math.max(1, Number(value) || 1)) })
                }
              />
            </details>
            {(local || hasModels) && (
              <div class="connection-block advanced">
                <button
                  class="advanced-title"
                  aria-expanded={advanced}
                  onClick={() => setAdvanced(!advanced)}
                >
                  <SlidersHorizontal size={15} />
                  高级设置
                  <span class="spacer" />
                  <ChevronDown size={15} />
                </button>
                <div class="extra-fields" hidden={!advanced}>
                  {local && (
                    <>
                      <div class="area-title">
                        <span>程序路径</span>
                        <button
                          class="link"
                          disabled={!!running}
                          onClick={async () => {
                            try {
                              const executable = await resolveCLI(p);
                              editP({ executable });
                              setFailed(false);
                              M('已找到程序，未发送请求');
                            } catch (e) {
                              setFailed(true);
                              M(e.message);
                            }
                          }}
                        >
                          检测本地程序
                        </button>
                      </div>
                      <input
                        aria-label="程序路径"
                        title={p.executable || ''}
                        class="path-input"
                        value={p.executable || ''}
                        placeholder={Zotero.isWin?'自动查找或填写 .exe 路径':'自动查找或填写绝对路径'}
                        onInput={(e) => editP({ executable: e.currentTarget.value })}
                      />
                    </>
                  )}
                  {(catalog || hasModels) && (
                    <Field
                      name="模型 ID"
                      value={p.model}
                      placeholder="填写模型 ID"
                      set={(model) => editP({ model, effort: 'auto' })}
                    />
                  )}
                </div>
              </div>
            )}
            <small class="privacy-line">
              {codex
                ? '仅文本 · 凭据由本机 Codex 管理。'
                : local
                  ? `仅文本 · 使用 ${localNames[p.provider]} 当前账号`
                  : p.provider === 'cc'
                    ? '请求通过 CC Switch 路由至所选服务商。'
                    : '所选材料将发送至配置的接口。'}
              <br />
              测试仅发送短消息，可能消耗额度。
            </small>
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
              name="独立栏宽"
              title="仅用于独立窗口；主窗口沿用 Zotero 侧栏宽度"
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
            <small>
              历史记录包含提问、回答及引用选段，本机明文保存。切换此选项会开始新对话，临时对话不会补存。
            </small>
          </>
        )}
      </div>
      {msg && (
        <div class={'feedback ' + (failed ? 'failure' : running ? 'busy' : 'done')} role="status">
          {running ? (
            <LoaderCircle class="rotating" size={15} />
          ) : failed ? (
            <AlertCircle size={15} />
          ) : (
            <CheckCircle2 size={15} />
          )}
          <span>{msg}</span>
        </div>
      )}
      <footer>
        {running ? (
          <button
            class="test-action"
            onClick={() => {
              resetRequest();
              M('已取消');
            }}
          >
            <Square size={14} />
            取消
          </button>
        ) : tab === 'api' ? (
          <button class="test-action" title="测试" onClick={() => test()}>
            <Plug size={15} />
            测试连接
          </button>
        ) : null}
        <button class="primary" onClick={submit} disabled={!!running}>
          <Check size={16} />
          保存配置
        </button>
      </footer>
    </section>
  );
}
