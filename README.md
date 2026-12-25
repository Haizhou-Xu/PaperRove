# Paper Lens for Zotero

[![Zotero 10](https://img.shields.io/badge/Zotero-10-B23D51)](https://www.zotero.org/) [![Release](https://img.shields.io/github/v/release/Haizhou-Xu/paper-lens)](https://github.com/Haizhou-Xu/paper-lens/releases/latest) [![Build](https://github.com/Haizhou-Xu/paper-lens/actions/workflows/release.yml/badge.svg?branch=main)](https://github.com/Haizhou-Xu/paper-lens/actions/workflows/release.yml)

**[下载 paper-lens.xpi](https://github.com/Haizhou-Xu/paper-lens/releases/latest/download/paper-lens.xpi)** · [版本记录](https://github.com/Haizhou-Xu/paper-lens/releases) · [反馈问题](https://github.com/Haizhou-Xu/paper-lens/issues)

在 Zotero 内精读论文、回到原文核对引用、就证据继续追问，再把结论写入研究笔记。插件免费，无需激活。可连接自选 API、本地模型、官方命令行客户端和 CC Switch 本地路由。

Paper Lens is a Chinese-language reading assistant for Zotero 10. Read a PDF, follow citations back to the source, compare papers and save structured notes. Bring your own model provider. No subscription or credits are included.

<p align="center"><img src="docs/reader.png" width="31%" alt="PDF 阅读与公式"/> <img src="docs/evidence.png" width="31%" alt="原文出处"/> <img src="docs/providers.png" width="31%" alt="接入方式"/></p>

*Zotero 10.0.11 隔离环境实测界面。截图使用自制 PDF 和模拟模型，不包含用户资料。*

## 安装与更新

1. 从上方链接下载 `paper-lens.xpi`，不要解压。打开 Zotero → 工具 → 插件 → 齿轮 → 从文件安装插件。
2. 点击工具栏红紫色圆环，进入设置 → Paper Lens → 模型。点「+」新建配置，选择接入方式。铅笔按钮可重命名配置。「测试连接」会向所选服务发送一条简短消息，可能消耗额度。点「保存配置」应用更改。
3. 打开有文字层的 PDF，点「分析文献」。也可用 Ctrl+/ 或 ⌘+/ 打开浮窗。按回车发送，Shift+回车换行，Esc 停止。

**已有 1.0.x**：手动覆盖安装一次，不用卸载。插件 ID 保持 `paper-lens@local.zotero`。从 1.1.0 起，Zotero 可以通过 GitHub Releases 的 `updates.json` 检查后续更新。自动安装取决于客户端设置与网络；这不是账号、密钥或会话的跨设备同步。

## 连接模型

| 接入方式 | 配置 | 说明 |
| --- | --- | --- |
| Chat Completions | 兼容接口的 Base URL、模型 ID、所需密钥 | 可用本地 Ollama 的 `http://127.0.0.1:11434/v1`。先启动服务并准备模型 |
| OpenAI Responses | 选 Responses，填模型和 API Key | 请求使用 `store: false` |
| Anthropic Messages | 选 Messages，填模型 ID 和 API Key | 不将订阅令牌用作 API Key |
| Google Gemini | 填 Gemini API Key 和模型名 | 使用 `v1beta` generateContent 或流式接口 |
| 本地 · Codex CLI | 跟随本机 Codex 配置，包括第三方 API 和官方账号。选择「自动」或固定模型 | 仅文字，无需在插件重复填写密钥 |
| 本地 Claude Code、Antigravity | 先在对应 CLI 中登录。Antigravity 可点「获取模型」，Claude Code 可用 `auto` 或手填模型 ID。程序路径在「高级设置」 | 仅文字。Antigravity 支持流式显示 |
| CC Switch | 在 CC Switch 启动路由或聚合，填本机根地址，例如 `http://127.0.0.1:15721`，选路由和模型 | 可以选 Codex Responses、Claude Messages、Chat、Gemini、Antigravity。版本及可转发账号由 CC Switch 和供应商决定 |

API 只接受 HTTPS 或本机回环 HTTP。服务支持时可用「获取模型」搜索和选择；不提供列表时手填模型 ID。切换接口建议新建配置和新对话，以免携带旧的聊天正文。CC Switch 需要本地代理在运行，若启用了网关密钥，填网关允许使用的密钥。Paper Lens 不导入 CC Switch 的账号库，不代替它登录，不保证所有登录方式都允许转发。

### Codex CLI 模型选择（1.1.5）

1. **跟随本机配置**：选择「本地 · Codex CLI」。插件读取 `$CODEX_HOME/config.toml`（默认 `~/.codex/config.toml`）中的服务商、地址和默认模型，优先显示 `model_catalog_json` 指定的本机文本模型。看到「API」时核对旁边的主机名，不需要另外登录 ChatGPT。只在使用官方账号且缺少凭据时，才需要在终端运行 `codex login`。
2. **选择模型**：「自动」让 CLI 在每次请求时决定默认模型。手选模型或在「高级设置」填写模型 ID 则会固定该模型。切换模型会重置推理强度。点击「刷新模型」重读目录；没有本机目录时会询问是否运行 CLI 的 `app-server` 查询模型，可能联网，不发送论文。候选列表不代表服务商已授权所有模型。
3. **验证与保存**：「检查配置」核对本机配置和程序，使用默认服务时也可检查 CLI 凭据，不发测试问题。「测试连接」发送一次随机短码，可能消耗额度。确认显示「连接正常」后点「保存配置」。如果密钥依赖 `env_key`，Zotero 进程需要能看到对应的密钥变量。请勿把密钥发给他人。
4. **切换服务商**：CC Switch 修改同一份 Codex 配置后，下一次 CLI 调用会加载新配置。更换服务商、主机、端口或地址路径时，即使默认模型同名，也会隔离查询到的候选列表，并在首次调用新地址时重新确认。手选模型会保留；如需跟随默认模型，请选「自动」。本机文件提供的候选列表以该文件为准。若只切换代理内部的上游账号，插件只能识别代理地址。
5. **独立 API**：不想运行 CLI 时，点「+」另建配置，选供应商支持的接口（例如「OpenAI Responses」），按其文档填写地址、API Key 和模型。需要独立连接 CC Switch 代理时选择「CC Switch · 本地代理」。这两种方式都不继承 Codex 配置。

**Antigravity 模型选择**：在「模型」中选择「本地 · Antigravity CLI」，点「获取模型」，核对程序路径后，按名称或 ID 搜索并选择，最后保存。插件只调用 `agy models` 获取当前列表，不会提交论文或测试提问。保存后可从侧栏或浮窗切换模型。「自动（CLI 默认）」不传 `--model`，指定模型则传实际 ID。切换账号后请点「刷新模型」并重新选择。若列表为空或获取失败，在终端运行 `agy models` 检查登录，也可在「高级设置」手填模型 ID。查询列表和批准模型问答分开处理。

**本地 CLI 不等于离线模型。** 插件不读取 `auth.json`、浏览器 Cookie 或 CC Switch 的账号数据库。Codex 配置文件可能含密钥，插件在内存中解析配置，不把其中的密钥写入 Zotero 设置、日志或命令行参数。认证交给 CLI；若配置指定了支持的密钥环境变量，插件会将其传给获准的 Codex 进程。首次执行前核对完整路径和服务商，使用可信的官方程序。若桌面环境找不到 CLI，请将终端 `which codex`、`which claude` 或 `which agy` 给出的绝对路径填入「程序路径」。

插件不通过 shell 拼接论文，使用独立临时工作目录和标准输入。Codex 使用只读临时执行，加载本机服务商配置，同时禁用命令执行工具、钩子、插件、通知和配置中列出的 MCP 服务。Claude Code 使用安全模式和空工具集，Antigravity 使用规划模式和终端沙箱。CLI 仍可能访问其授权范围内的资源、联网和保留日志；只在可信环境使用。旧 CLI 若不支持安全参数请先升级。macOS 优先，Windows 仅接受原生 `.exe`，未实测。实际可用性取决于客户端版本、授权范围和供应商条款。

### Antigravity 没收到问题时

1. 确认设置页版本为 **1.1.2** 或更高。旧版的固定 `--print` 文本可能成为模型唯一收到的指令，1.1.2 用 `stream-json` 把问题、历史和所选材料合并为单条 `user` 消息。需要支持该输入与输出格式的 `agy` 版本。
2. 在「模型」中选择「本地 · Antigravity CLI」，点「获取模型」，选好模型并保存。「测试连接」会发送一条随机短码验证消息确实送达，会消耗一次调用。测试和问答均可取消。若有运行许可确认框，请先核对程序路径，批准或取消。
3. 旧的失败回答不会自动修复。请新建对话，打开论文后选「智能追问」或「PDF 全文」再发问题。普通「对话模式」不会自动发送论文。若请求超时或取消，输入保留，可以修改后重发。

## 阅读与追问

- **回答中断**：直接 API 接口没有正常结束或达到输出上限时，已收到的正文会临时显示为「回答不完整」，可复制或重新请求，不会自动写入历史。重新请求会再次调用模型，可能产生费用。分段分析中途失败会标出失败段号；重新分析仍会从头执行。
- **指定页码**：优先读取 PDF 文字层，阅读器可用时逐页补取遗漏。仍无文字的页码会显示在材料来源中。空白页、未做 OCR 的扫描页及超范围页码都可能没有文字。
- **快速阅读**：前两页。**分析文献**：默认 PDF 全文。**审稿人模式**：检查数据划分、基线、消融、外部验证和结论边界。AI 评价仍需核实。
- **智能追问**：从对话模式菜单选择。在当前论文文本中检索与问题相关的片段，并补充同一来源的上轮引文。普通「对话模式」只带近期对话，不自动重发 PDF。最近四份全文索引可在内存复用，附件大小或修改时间改变后重读。
- **阅读范围**：「已取字 20/20 页」并不保证图表、公式与扫描图像准确。长文分析和审稿超过字符上限时先确认调用次数，分段阅读后汇总。其他命令可能显示「材料节选」。模型上下文按 token 限制，并非字符数。扫描件请先 OCR。
- **检索与比较**：AskPDF 可在本机把「局限」「消融」「数据集」等常见中文术语扩展为英文检索词，优先保留直接命中和邻近上下文。这不是通用翻译。没有命中时会提示并分散取样，仍需核对证据。配置兼容的向量模型后会发送问题和至多 32 个候选文本片段进行排序。AskZotero 检索当前分类的条目摘要。多选文献可创建文献矩阵、综述和建议标签。
- **公式与图表**：回答区用本地 KaTeX 和 MathML 渲染公式，无法解析时保留源码。图表解读需要支持图片的 API。生成时向上滚动可暂停自动跟随。

## 引用与笔记

保存笔记时，同一 PDF 页面的不同选文片段会分别列入「引用原文」，反复引用同一片段只列一次。笔记中的链接打开对应 PDF 页，侧栏中可进一步核对原句。

点击「第 5 页 · 片段 2」定位原文。`[1:5#2]` 中的 1 是本次材料编号，5 是从封面起算的 PDF 页序，2 是该页文本片段编号，不是印刷页码或论文的文末参考文献编号。跨页标识可分别点击。只在文字层唯一匹配时临时高亮，找不到唯一原句时显示页级预览。**匹配仅验证文字位置，不验证推论。** 出处栏可复制、重新定位或单独翻译原文，翻译会先确认。

回答顶部可查看本次提示词、保存为笔记或插入当前可编辑笔记。插入可能替换选文。来自单篇文献的结果保存为子笔记，多篇材料保存为个人库独立笔记。可保存整段对话、导出 Markdown 或从文献鸟瞰导出 `.canvas`。AI 标注需打开对应 PDF 并确认，不直接修改源 PDF。设置 → 提示词提供精读笔记、方法复现、创新点分析、实验设计、综述矩阵和研究构想六种模板。

## 数据、费用与许可

调用由所选接口、代理或客户端完成，可能发送论文全文、选段、笔记、截图及近期问答。请只处理有权发送的资料，注意学校或机构的数据规定。手动网页中转使用剪贴板。更新检查访问 GitHub，不需要论文或密钥。

API Key 默认仅驻留内存，勾选记住后使用 Zotero 登录管理器。本机历史记录默认以明文保存到当前配置目录的 `paper-lens-history.json`，包括问答、提示词、来源和被引用的片段。关闭「在本机保留对话记录」并保存会删除本机对话历史。切换开关并保存时，各窗口开始新对话，重新开启不会补存期间的临时问答。此设置不影响已保存的 Zotero 笔记或模型服务商的记录。卸载前需分别清除记住的密钥。移除插件不删除已写入 Zotero 的笔记、标注或标签。

插件本身全部功能免费。第三方账号、模型和网络服务可能收费。本仓库源码公开供检查，目前未为原创代码授予开源再分发许可。第三方依赖遵循其原许可，见 [NOTICE.txt](NOTICE.txt)。本项目独立开发，与所列供应商无隶属关系。

## 构建与发布

```sh
npm ci --ignore-scripts
npm test
npm run build
```

使用 Node.js 22。输出 `paper-lens.xpi`、`updates.json` 和 `SHA256SUMS`。更新 `package.json`、锁文件、`static/manifest.json` 和设置页版本，确认版本一致、测试通过后推送 `vX.Y.Z` 标签。GitHub Actions 构建并发布。不要覆盖已发布版本。派生版本需替换插件 ID、更新地址和下载路径。

在 macOS 的 Zotero 10.0.11 隔离配置中使用自制 20 页 PDF、模拟 API 和 CLI 测试替身验收了取字、引用、笔记、公式、智能追问和进程通信；已检测三个本地 CLI 程序路径。未使用真实用户账号自动发送付费请求。报告问题时请移除密钥、论文正文和个人信息。
