# 配置参考 / Configuration Reference

> [简体中文](../README.zh-CN.md) · [English](../README.md) · 完整配置模板见 [config.example.json](../config.example.json)

日常偏好均可在右侧 **Claude Studio → 设置** 实时调整并自动保存至本地用户数据目录。每一项增强功能均可单独关闭；当全部功能关闭后，样式、快捷键与后台监听会彻底休眠，自动还原 Antigravity 原版界面。

Everyday preferences can be toggled live in **Claude Studio → Settings** and persist automatically. Every enhancement can be disabled individually; disabling all features puts styling, shortcuts, and background listeners to sleep and restores the stock Antigravity UI.

---

## 本地数据文件与隐私边界 / Local Data Files

所有个人配置与凭据均保存在 Antigravity 个人插件数据目录（`~/.gemini/antigravity/plugin_data/agy-claude-studio/`），升级或重装时默认无损保留：

| 文件 / File | 用途 / Purpose |
| --- | --- |
| `config.json` | 界面主题、交互与功能开关（当前 Schema：`configSchemaVersion: 3`） |
| `notify.json` | 手机推送渠道与 Webhook 密钥（严格隔离，不写入 `config.json`，不注入渲染进程） |
| `notify-state.json` | 手机推送运行时状态记录 |
| `scripts.json` | 「工具」页自定义脚本列表（自定义脚本文件保存在 `scripts/ops/`） |
| `i18n-packs/` | 按需下载并通过 SHA-256 校验的多语种离线语言包缓存 |

思考过程翻译配置的 AI Studio API Key 同样隔离保存在本地数据目录中，不会写入前端页面。

---

## 全部配置键 / All Configuration Keys

默认值以 `src/cdp.js` 中的 `DEFAULT_CONFIG`（`v2.4.1`）为准：

### 1. 基础与外观 / General & Appearance

| 配置键 / Key | 可选值 / Values | 默认值 / Default | 说明 / Description |
| --- | --- | --- | --- |
| `language` | `'zh-CN'` \| `'zh-TW'` \| `'yue'` \| `'en'` \| `'ja'` | `'zh-CN'` | 界面与控制室语言（`zh-CN` / `en` 内置，其余按需下载） / UI & sidecar language |
| `palette` | `'claude'` \| `'claude-dark'` \| `'obsidian'` \| `'obsidian-dark'` \| `'host'` | `'claude'` | 5 套对称显式浅色/深色配色，或 `'host'` 跟随宿主 / Explicit light/dark palettes or follow host |
| `glassEffect` | `boolean` | `true` | 毛玻璃质感、浮层与侧边栏半透明基础开关 / Frosted glass & translucent chrome |
| `sidebarGlassOpacity` | `number` (`0`–`100`) | `100` | 侧边栏不透明度（`100` 实色、`<100` 半透明磨砂、`0` 壁纸透底） / Sidebar opacity (`0` = full wallpaper passthrough) |
| `homeLayout` | `'studio'` \| `'classic'` \| `'off'` | `'studio'` | 新会话首页布局 / New conversation home layout |
| `homeRipple` | `boolean` | `true` | 首页字符矩阵交互水波纹 / Interactive ASCII wave ripple on home screen |
| `sidebarRestyle` | `boolean` | `true` | 侧边栏重塑与视觉统一 / Claude-style sidebar restyling |
| `sidebarCompact` | `boolean` | `true` | 侧边栏紧凑行距 / Compact sidebar spacing |
| `composerRestyle` | `boolean` | `true` | 极简输入框重塑（关闭时完全隔离原生布局） / Minimalist composer (`false` isolates stock layout) |
| `placeholderStyle` | `'studio'` \| `'host'` | `'studio'` | 输入框占位引导文案风格 / Composer placeholder style |
| `logoInk` | `'accent'` \| `'foreground'` \| `'host'` | `'accent'` | 首页与左上角 Logo 着色模式 / App logo tint mode |
| `geminiLoader` | `boolean` | `true` | 加载动效：用 Gemini 娘与 12 刻度环替换原生转圈 / Gemini-chan loader animation |

### 2. 对话、步骤流与交互 / Chat, Stream Steps & Interactions

| 配置键 / Key | 可选值 / Values | 默认值 / Default | 说明 / Description |
| --- | --- | --- | --- |
| `stepTimelineStyle` | `'card'` \| `'guide'` \| `'off'` | `'card'` | 消息流思考与工具步骤视觉风格（卡片 / 导引线 / 原生） / Stream step visual style |
| `workedForSummary` | `boolean` | `true` | 原生「已运行」折叠头右侧显示进度/工具/思考统计摘要 / Summary counts beside collapsed Worked-for header |
| `conversationFork` | `boolean` | `true` | 消息级会话分支按钮与侧栏分支标记（宿主原生启用时自动退让） / Message-level conversation forking & badges |
| `periodicSelector` | `boolean` | `true` | Gemini 4 元素周期表模型选择器 / Gemini 4 Periodic Table model picker |
| `orchestratorSwitch` | `boolean` | `true` | 底栏编排模式（Orchestrator）快捷开关 / Composer Orchestrator quick switch |
| `effortSliderStyle` | `'chatgpt'` \| `'claude'` \| `'off'` | `'chatgpt'` | 60fps 思考强度滑块（星云 / 5 行像素点阵 / 保留原生） / Effort slider style (`'off'` keeps native) |
| `effortAccent` | `boolean` | `true` | 思考强度滑块色阶高亮 / Effort slider accent color scale |
| `compactEnhance` | `boolean` | `true` | `/compact` 与 `/btw` 增强开关 / Enable `/compact` presets & `/btw` token swaps |
| `compactPreset` | `'empty'` \| `'clean'` \| `'dev'` \| `'continue'` \| `'custom'` | `'clean'` | `/compact` 默认预设指令（仅填入输入框，不自动发送） / Default `/compact` preset |
| `compactCustomText` | `string` | `''` | `compactPreset` 为 `'custom'` 时填入的自定义指令文本 / Custom `/compact` prompt text |
| `fileLinkContextMenu` | `boolean` | `true` | 对话本地文件链接右键菜单（打开 / 资源管理器定位 / 复制路径） / Chat file-link right-click menu |
| `quotaAutoRetry` | `boolean` | `true` | 配额耗尽自动重试（支持退避重试与 Claude 风格限额卡片） / Quota exhaustion auto-retry & unified card |
| `smoothCaret` | `boolean` | `true` | 中文输入法友好的丝滑打字光标 / CJK-friendly smooth typing caret |
| `mascot` | `'crab'` \| `'off'` | `'crab'` | 像素小螃蟹 Clawd 桌面挂件 / Pixel Clawd mascot |

### 3. 侧栏、顶栏与用量配额 / Dock, Titlebar & Usage HUD

| 配置键 / Key | 可选值 / Values | 默认值 / Default | 说明 / Description |
| --- | --- | --- | --- |
| `pinRightPane` | `'studio'` \| `'off'` | `'studio'` | 将 Claude Studio 固定为最右侧独立第三栏 / Pin Claude Studio as independent far-right 3rd column |
| `toolbarPluginPin` | `boolean` | `true` | 允许在 `⋮ → 插件` 中钉选任意 UI 侧栏插件至对话顶栏 / Allow pinning UI sidecar plugins to titlebar |
| `pinnedToolbarPlugins` | `string[]` | `['agy-claude-studio/studio', 'swarm/swarm_board']` | *(由 `⋮ → 插件` `📌` 管理)* 钉选在顶栏 `⋮` 左侧的插件 ID（最多 12 项） / Pinned titlebar plugin IDs |
| `usageStatsEnabled` | `boolean` | `true` | 内置用量统计总开关（关闭时不覆盖子项偏好） / Master toggle for built-in usage HUD |
| `inlineStats` | `boolean` | `true` | *(需开启总开关)* 底栏精简统计 / Inline composer usage stats |
| `ringMode` | `'quota'` \| `'quota-used'` \| `'context'` \| `'context-used'` \| `'off'` | `'quota'` | *(需开启总开关)* 右下角圆环指标（支持 5h/7d 双窗口配额或上下文） / Studio ring metric |
| `nativeContextRing` | `'auto'` \| `'hide'` | `'auto'` | 宿主原生上下文圆环协同策略（`'auto'` 启用互补双环） / Native context ring pairing (`'auto'` = dual rings) |
| `turnBadges` | `boolean` | `true` | *(需开启总开关)* 对话轮次 `#T` 徽章 / Conversation turn badges |
| `hudTopBar` | `boolean` | `true` | *(需开启总开关)* 顶部精简上下文/配额状态条 / Top HUD bar |
| `hudTopBarMode` | `'remaining'` \| `'used'` | `'remaining'` | 顶部 HUD 百分比展示口径（剩余 / 已用） / Top HUD percentage mode |
| `hudTopBarQuota` | `boolean` | `true` | 顶部 HUD 同步显示 5h / 7d 配额胶囊 / Show 5h / 7d quota pills in top HUD |
| `hudBottomBar` | `boolean` | `false` | *(需开启总开关)* 底部统计条 / Bottom HUD bar |
| `hudRimProgress` | `boolean` | `false` | *(需开启总开关)* 顶部环绕进度细条 / Top rim progress bar |

### 4. 翻译、更新与运行时 / Translation, Updates & Runtime

| 配置键 / Key | 可选值 / Values | 默认值 / Default | 说明 / Description |
| --- | --- | --- | --- |
| `thoughtTranslate` | `boolean` | `true` | 思考过程摘要按需翻译开关（三态切换，可选自备 Gemini API Key） / Thought summary translation |
| `thoughtAutoTranslate` | `boolean` | `false` | 思考块生成后自动翻译（默认关闭，避免静默外发请求） / Auto-translate thought blocks |
| `thoughtAutoExpand` | `boolean` | `true` | 思考过程翻译后自动展开展示 / Auto-expand translated thought blocks |
| `pluginPageTranslate` | `boolean` | `true` | 插件市场与「设置 → 技能」页按需翻译胶囊 / Marketplace & Skills on-demand translate pills |
| `i18nIgnoreSelectors` | `string[]` | `[]` | *(由 `studio-translation-protect` 技能或 `config.json` 管理)* 自定义免翻译 CSS 选择器 / Custom protected CSS selectors |
| `receivePrerelease` | `boolean` | `false` | 订阅测试版（prerelease）更新并解锁「实验」栏功能 / Opt in to beta channel & Labs features |
| `pollIntervalMs` | `number` | `2500` | *(高级 `config.json` 项)* 内置 HUD 轮询间隔（毫秒） / Built-in HUD poll interval (ms) |
| `autoRelaunchWithCdp` | `boolean` | `true` | *(仅独立 CLI 守护模式)* 未检测到 CDP 时自动带参数重启 / Standalone CLI watcher auto-relaunch |
| `exitOnHostClose` | `boolean` | `false` | *(仅独立 CLI 守护模式)* 宿主退出时自动结束守护进程 / Standalone CLI watcher exit on host close |

---

## 小螃蟹 Clawd 互动速览 / Clawd Interactions

| 互动 / Action | 操作方式 / Trigger | 表现 / Behavior |
| --- | --- | --- |
| 轻戳 / Poke | 单击左侧或右侧身体 | 害羞扭头反馈（`poke-left` / `poke-right`） |
| 挠痒 / Tickle | `450ms` 内连点 4 下 | 爆笑踢腿（`tickle`） |
| 拎起 / Pick up | 按住鼠标左键拖拽 | 悬空挣扎，松手轻落（`drag`） |
| 小憩 / Nap | 界面安静 60 秒以上 | 自动打盹（`sleeping`），点击或发消息伸懒腰唤醒（`waking`） |
| 状态跟随 / Live state | AI 思考 / 输出 / 报错 / 完成 | 实时切换对应动作，并在问答卡片或排队栏弹出时主动避让 |
