# 多设备用量 · Multi-Machine Usage

[English](README.md) | 简体中文

[Orca](https://www.onorca.dev) 插件：把本机和你开启的**每台远程设备**上的 Token 用量合进右侧边栏一个面板，状态栏常驻今天的用量。

<p align="center">
  <img src="images/panel.zh.png" alt="概览：今天的 Token 和费用、按设备拆分、费用相当于什么、Token 构成" width="380">
  <img src="images/activity.zh.png" alt="活动：一整年的日历、什么时候在用、项目和会话" width="380">
</p>
<p align="center">
  <img src="images/share.zh.png" alt="分享：今天用量的图，名字和文字都能改" width="380">
  <img src="images/settings.zh.png" alt="数据来源与价格：设备、provider、价格表" width="380">
</p>

<sub>截图用的是 `scripts/demo.mjs` 生成的虚构数据。</sub>

## 能看到什么

三个页签：

- **概览**：一句话说清这段时间和之前比怎么样；Token 和费用并排；按设备拆分；这些费用相当于什么（21 档，从一杯咖啡到一座小岛）。下面是 Token 构成（缓存读、缓存写、新输入、输出，按数量和按费用各一条）、趋势和模型。
- **活动**：一整年的日历（一屏半年，左右滑看全年）、什么时候在用、项目、会话与 Bot。点一天就只看那天。会话能按用量或最近使用排，再点一下反过来；Bot 派出去的会话合并到 Bot 那一行。
- **额度**：每台机器上每个来源的额度还剩多少、什么时候重置、照现在的速度大约会用到多少。没有额度的来源会列出原因，不当成 0。前几期要等插件自己记录到了才会出现。

另外还有：

- **时间和设备筛选**：今天（默认）/ 7 天 / 30 天 / 全部，或者只看某一天；设备和来源点一下就剔除。概览和活动都跟着变。
- **关怀**：歇着、熬夜、用得多的时候说一句，一天最多一句，设置里能关。
- **分享**：今天、7 天、30 天、今年各有一张图。图上只有用量、费用（可以不显示）和一个能改能清空的名字，没有设备、项目和会话。点「分享到 X」会先复制图片，再打开填好文字的 X，由你自己贴图、自己发出去；也可以把图片存下来。
- **费用**按 API 标价估算，是参考值，不是账单。
- **中英文界面**：默认跟随 Orca 的界面语言（中文以外显示英文），也可以在设置页手动选中文或 English。插件名、侧边栏标签和命令名写在插件清单里，Orca 只支持一种语言，所以固定是英文。
- **状态栏**：`今日 572M`，悬停看每台机器的占比。
- **新版本**：出了新版，页签下面会多一行，点开看更新了什么。要不要升级由你在 Orca 里决定。

## 怎么工作

```
Orca 主机上的插件 worker
  ├─ 本机：直接读
  └─ 你在设置里开启的远程设备（默认全部关闭）：经 Orca 自己的连接，在那台机器的一个工作区里开后台终端，
     跑一段采集脚本（用 Orca 远程运行时自带的 Node），再把结果读回来
```

每台机器上的采集都是同一套流程：

1. **先问 Orca**：这台机器上 Orca 用过哪些 provider、哪些模型、会话叫什么、账号目录在哪（Orca 的会话记录和模型目录）。
2. **再读各家自己的记录**：每个 provider 一个读取器，按 Orca 记下的账号目录去读。目前有 Claude Code、Codex、Pi、Antigravity、DeepSeek Harness、OpenCode（包括通过它用的 MiniMax 等模型）。
3. **读不了的不装作 0**：机器上留有会话记录、但插件还没有读取器的工具，会在面板底部和设置页写明。

provider 和模型都不写死：换一台电脑、换一个人用，面板里的列表跟着他自己的 Orca 走。

### 历史

Claude Code 等工具会清理旧的会话记录。插件每次读完，都会把每天的数字（按设备、小时、模型、项目）存进自己的存储，原始记录没了也还在。同一天读多少次都不会重复算，读到的变少了也不会盖掉已经存下的更大的数。按一台真实机器的用量估算，一年一台大约 150 KB；故意造的极端数据约 1.2 MB。Orca 给每个插件 5 MB。

文件按大小和修改时间缓存，追加写的记录只读新增部分，所以后面的刷新很快。打开 Orca 时读一次，之后每 15 分钟一次；本机 agent 跑完一轮会单独刷新本机；面板上也可以手动刷新。

### 价格

手动改价 > 官方价格页（Anthropic / OpenAI / Google / DeepSeek）> [LiteLLM](https://github.com/BerriAI/litellm) / [models.dev](https://models.dev) > 内置快照。

每天自动拉一次；在设置页点「刷新价格」会先列出哪些价格变了，确认后才应用。官方价格页上找不到的模型，按同系列价格套用（比如 `gemini-4-hydrogen-tiered-high` 套 `gemini-4-hydrogen`），并标黄提示。

## 安装

需要 Orca 1.4.300 或更新的版本。

在 Orca 里打开 **设置 → 插件 → 添加插件 → 从 Git 地址**，填：

```
https://github.com/CherryLover/orca-usage-panel
```

或者用命令行：

```sh
orca plugin install https://github.com/CherryLover/orca-usage-panel --json
```

插件会运行自己的代码，Orca 会先让你确认它要的权限：运行 Node 代码、插件自己的存储、接收 agent 状态变化。

装好后只统计本机。要加上配对的远程设备，点面板右上角的齿轮，在「设备」里逐台勾选；取消勾选就不再连接那台机器。从 0.1.0 / 0.1.1 升级上来的也要重新勾选一次。

## 需要知道的

- **远程环境要有工作区**：Orca 只允许在工作区里开远程终端。如果一台配对的机器在 Orca 里一个项目都没有，面板会标「读不了」，在那台机器上的 Orca 里随便打开一个文件夹就行。
- **统计口径**：读的是这台机器上这个 provider 的全部记录，所以在 Orca 之外直接用 CLI 或 IDE 的用量也会算进来。设置页会写出每个 provider 在 Orca 里有多少会话，不想算的可以取消勾选。
- **Antigravity**：它的对话库没有公开文档，用量字段（输入 / 缓存读取 / 输出 / 思考）是对照数据推出来的；每次生成也没有自带时间戳，按步骤时间顺序估算到小时。
- **远程采集的实现**：插件 API 只能访问本机的 Orca，所以远程环境是通过调用 Orca 自带的 `orca` 命令行（`--environment`）来开终端、读输出的。
- **额度是跟着账号走的**：几台机器登的是同一个账号，读到的就是同一份额度，不要相加。这些数字由 Orca 自己刷新；读到的数字超过 2 小时，面板会标出来。
- **复制图片**用的是系统自带的命令（见下面），Linux 上需要有 `wl-copy` 或 `xclip`。没复制成会直接说，可以改用保存图片。
- **数据去向**：远程设备的用量摘要（含会话标题、项目目录名、额度百分比）经 Orca 自己的连接传回 Orca 主机，存在插件自己的存储里，不发给任何第三方。插件自己发起的联网请求只有两种：每天拉一次上面列出的价格表；每 6 小时问一次 `https://api.github.com/repos/CherryLover/orca-usage-panel/releases/latest` 有没有新版本。查新版本的请求不带任何用量、设备或账号信息，插件也不会自己下载或安装更新。只有你点了「分享到 X」才会打开 X，链接里只带你看到的那段文字。GitHub 按钮和新版本那一行会在浏览器里打开本仓库。点「反馈」会在浏览器里打开 GitHub 的新 issue 页，只预填插件版本、Orca 版本和系统类型，你在网页上提交之前什么都不会发出去。

## 读写哪些文件

本机上始终适用；远程设备只有在你开启之后才适用。所有源文件都只读，不会修改。

**Orca 的本地数据（只读）**

Orca 数据目录 `<orcaUserData>` 是 macOS 的 `~/Library/Application Support/orca`、Linux 的 `~/.config/orca`、Windows 的 `%APPDATA%\orca`，远程运行时是 `~/.orca`。

| 路径 | 用来做什么 |
| --- | --- |
| `<orcaUserData>/agent-session-domain.db` | 用过哪些 provider、会话名、账号目录 |
| `<orcaUserData>/agent-model-catalog.db` | 模型的显示名 |
| `~/.orca/bots/*/bot.json`（没有时读 `<orcaUserData>/bots/*/bot.json`） | Bot 名字 |
| `<orcaUserData>/bot-work.sqlite`、`<orcaUserData>/orchestration.db` | 把 Bot 派出的会话归到 Bot 名下 |
| `<orcaUserData>/agy-sessions/*/conversations/*.db` | Orca 里 Antigravity 会话的用量 |

远程设备的名单来自 `orca environment list --json`，不直接读 `orca-environments.json`。

**Agent 的会话记录（只读）**

| 路径 | Provider |
| --- | --- |
| `~/.claude/projects/`、`$CLAUDE_CONFIG_DIR/projects/` | Claude Code |
| `~/.codex/sessions/`、`~/.codex/archived_sessions/`，以及 `$CODEX_HOME` 下的同名目录，包括 Codex 压缩成 `.jsonl.zst` 的会话 | Codex |
| `~/.pi/` | Pi |
| `~/.gemini/antigravity/conversations/`、`~/.gemini/antigravity-cli/conversations/` | Antigravity |
| `~/.dsh/sessions/`、`$DSH_HOME/sessions/` | DeepSeek Harness |
| `~/.local/share/opencode/`、`$XDG_DATA_HOME/opencode/`、Orca 自己的 OpenCode 账号目录（Orca 数据目录下的 `managed-data-accounts/opencode/*/data/opencode/`）里的 `opencode.db` 和 `opencode-*.db`；`$OPENCODE_DB` 指向的文件 | OpenCode |

Orca 会话记录里登记的其他账号目录，也按同样的结构读取。从记录里取的是用量、模型、时间、项目目录名，以及第一句用户输入（最多 80 个字，会话在 Orca 里没有名字时当标题用）。

**只看有没有会话文件（不打开）**

为了告诉你哪些工具没算进来，插件会列出下面这些目录，看会话文件在不在、最近什么时候改过，不读里面的内容。

| 路径 | 工具 |
| --- | --- |
| `~/.hermes/state.db`、`~/.hermes/profiles/*/state.db` | Hermes |
| `~/.grok/sessions/`、`~/.grok/agent-host/projects/`、`~/.grok/agent-host-daemon/projects/` | Grok |
| `~/.kiro/sessions/` | Kiro |
| `~/.gemini/tmp/*/chats/` | Gemini |
| `~/.copilot/session-state/` | Copilot |
| `~/.cursor/projects/` | Cursor |
| `~/.qoder/projects/` | Qoder CLI |
| `~/.codebuddy/projects/` | CodeBuddy |
| `~/.omp/agent/sessions/` | OMP |
| `~/.prime/agent/sessions/` | Prime Agent |
| `~/.openclaw/agents/`、`~/.clawdbot/agents/` | OpenClaw |
| `~/.local/share/devin/cli/transcripts/`、`~/.local/share/devin/cli/agent_logs/` | Devin |
| `~/.factory/sessions/`、`~/.factory/projects/` | Droid |
| `~/.cline/data/sessions/` | Cline |
| `~/.kimi-code/sessions/` | Kimi |
| `~/.local/share/muse/sessions/` | Muse |
| `~/.zcode/cli/db/db.sqlite` | ZCode |
| `~/.jcode/sessions/` | Jcode |
| `~/.rovodev/sessions/` | Rovo Dev |

**会运行的命令**

| 命令 | 在哪台机器 | 留下什么 |
| --- | --- | --- |
| `orca environment list --json` | 本机 | 配对设备的名字 |
| `orca status --json` | 本机 | Orca 的版本号，点「反馈」时预填 |
| `orca account list --json` | 本机和已开启的远程设备 | 每个来源的名字、状态、失败代号、读取时间，以及每个额度窗口的名字、已用百分比、时长、重置时间。返回里还有账号邮箱和 ID，在那台机器上就丢掉，不传回、不存、不写日志。不带刷新参数，不读登录凭据。 |
| `zstd -dcq` | 本机和已开启的远程设备，只在那台的 Node 低于 22.15、自己解不开压缩过的会话时 | 什么都不留；直接解到内存，不写解开后的文件 |
| `osascript`（macOS）、`powershell`（Windows）、`wl-copy` 或 `xclip`（Linux） | 本机，只在你点「分享到 X」时 | 什么都不留；把图片放进剪贴板，会换掉原来的内容 |

电脑的用户名会读出来，当分享图上的默认名字。除非你把带名字的图分享出去，否则它不会离开这台电脑。

**存在插件存储里的内容**

| 键 | 内容 |
| --- | --- |
| `history.<设备>.<YYYY-MM>` | 每天的数字，按小时、provider、模型、项目 |
| `machines` | 每台设备最近一次的摘要，含会话标题和额度 |
| `quota` | 每个额度最近 12 期：重置时间、见过的最高百分比、读取时间 |
| `remotes`、`excluded`、`unit`、`lang`、`locale`、`care`、`shareName` | 你的各项选择 |
| `prices.*` | 价格表和你改过的价格 |
| `update` | 上次查新版本的时间，和查到的最新版本号 |

**写在插件存储之外的文件**

| 路径 | 在哪台机器 | 说明 |
| --- | --- | --- |
| `~/.cache/orca-usage-panel/collect-v1.json` | 本机和已开启的远程设备 | 增量读取的缓存（写入时短暂出现 `.tmp`） |
| `~/.cache/orca-usage-panel/collector-<hash>.cjs` | 已开启的远程设备 | 采集脚本，内容就是仓库里的 [`src/worker/collector.cjs`](src/worker/collector.cjs) |
| `~/.cache/orca-usage-panel/out-<nonce>.txt` | 已开启的远程设备 | 待读回的结果，最后一页读完就删 |
| `<系统临时目录>/oup-*` | 本机和已开启的远程设备 | SQLite 库的只读快照副本，用完就删 |
| `<系统临时目录>/oup-share-*/usage.png` | 本机 | 正要放进剪贴板的分享图，放完就删 |

不想用了，删掉 `~/.cache/orca-usage-panel/` 就清干净了。

## 开发

```sh
node scripts/build.mjs          # 打包采集脚本、内联面板（需要 Node ≥ 22.15）
node --test test/*.test.mjs     # 单元测试 + 端到端测试（真实采集、真实 sh 通道；需要 Node 22.15 或更新）
node scripts/demo.mjs           # 生成演示页面 .orca/demo/*.html
orca plugin dev watch . --check --json   # 在 Orca 里加载开发目录
```

目录结构和设计决定见 [CLAUDE.md](CLAUDE.md)。

`panel/index.html` 和 `src/worker/collector.cjs` 是构建产物，也提交到仓库里，这样从 Git 安装不需要构建。

## License

[MIT](LICENSE)
