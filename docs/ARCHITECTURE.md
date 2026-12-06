# Architecture & Module Map — Claude Studio (`agy-claude-studio`)

> 本文档是仓库的**架构示意图与逐文件路牌（单一真相源）**，供人类维护者与 AI Agent 快速定位功能对应的源码模块。
>
> **维护约定**：仅在**新增、删除、重命名模块文件**，或**调整零构建装配顺序 / 数据流架构**时同步更新本文档；日常修改模块内部逻辑无需改动本文档。模块完整性与路径有效性由 `npm run test:gates`（`test/gates/repo-hygiene.test.mjs`）自动校验。

---

## 1. 系统架构与数据流

Claude Studio 采用**零构建、零外部 npm 运行时依赖**架构（Node.js `>= 22`），核心分为四条协作链路：

1. **宿主守护与 CDP 注入链路**：Antigravity 原生 MCP 宿主（`plugin/mcp-host.js`）维持单实例守护，由 `src/cdp.js` 按清单实时拼接渲染层 JS / CSS 并通过本地 CDP 注入 Antigravity 渲染进程。
2. **Sidecar 三栏控制室链路**：`sidecars/studio/main.mjs` 注册 HTTP API 并通过 `sidecars/studio/server/html-bundle.mjs` 将 `ui/` 碎片动态拼接为单次响应 HTML 提供给 `sidecar_sdk`；配置变更写入 `plugin_data` 后经 `cdp-bridge.mjs` 触发渲染进程热刷新。
3. **升级兼容过渡链路**：已运行中的旧版 `main.mjs` 在插件热更新后、宿主重启前仍直接读取 `sidecars/studio/index.html`，该文件作为零 JS 静态双语重启过渡页兜底，重启后由新版 `main.mjs` 恢复完整控制室。
4. **外围扩展链路**：Stop Hook 手机推送（`hooks.json` → `scripts/notify-stop.mjs`）、内置技能（`skills/studio-*`）、多语种词库（`locales/`）与 Windows C# 5 安装器（`installer/`）。

```mermaid
flowchart TD
    subgraph Host["Google Antigravity 宿主"]
        Renderer["渲染进程 DOM / React 界面"]
        SidecarSlot["Sidecar 控制室槽位 (sidecar_sdk)"]
        StopHook["Antigravity Stop Hook"]
    end

    subgraph Data["本地私有数据 (plugin_data, 不入库)"]
        Config["config.json / notify.json / scripts.json"]
    end

    subgraph Daemon["守护与零构建装配层"]
        MCP["plugin/mcp-host.js (单实例 MCP 宿主)"]
        Watcher["src/watcher-core.js + src/lifecycle.js"]
        CDP["src/cdp.js (RUNTIME_PARTS + STYLE_PARTS 拼装 / 注入 / 卸载)"]
    end

    subgraph RuntimeAssets["渲染层源码"]
        Cores["src/*-core.js (纯逻辑模块)"]
        RT["src/runtime/*.js (16 个功能域) + src/ui-runtime.js"]
        CSS["src/style.css + src/styles/*.css (13 个样式域)"]
    end

    subgraph Studio["Studio Sidecar 控制室 (sidecars/studio/)"]
        Main["main.mjs (入口与路由)"]
        Server["server/*.mjs (11 个后端模块)"]
        Bundle["server/html-bundle.mjs (单响应 HTML 拼装)"]
        UI["ui/index.template.html + styles/*.css (9) + scripts/*.js (13)"]
        Fallback["index.html (旧进程重启过渡静态页)"]
    end

    subgraph Extra["外围能力"]
        Notify["scripts/notify-stop.mjs (手机推送)"]
        Skills["skills/studio-* (内置技能)"]
        Locales["locales/*.json (多语种词库)"]
        Installer["installer/ (Windows C# 5 安装器)"]
    end

    MCP --> Watcher --> CDP
    Config <--> CDP
    Config <--> Server
    Cores --> CDP
    RT --> CDP
    CSS --> CDP
    CDP -- "CDP 注入 JS/CSS & 热刷新" --> Renderer

    Main --> Server
    Server --> Bundle
    UI --> Bundle
    Bundle -- "单响应 HTML + POST API" --> SidecarSlot
    Server -- "cdp-bridge 热刷新" --> CDP
    Fallback -. "升级后、重启前旧进程兜底" .-> SidecarSlot

    StopHook --> Notify
    Config --> Notify
    Locales --> Server
    Installer -. "离线构建与安装" .-> Daemon
```

### 零构建拼接清单（权威加载顺序）

新增渲染层或控制室模块时，必须同步登记到对应清单（否则不会被装配与打包）：

- 渲染层 JS 清单：`src/cdp.js` → `RUNTIME_PARTS`
- 渲染层 CSS 清单：`src/cdp.js` → `STYLE_PARTS`
- Studio 模板与前端清单：`sidecars/studio/server/html-bundle.mjs` → `STUDIO_TEMPLATE_PATH`、`STUDIO_STYLE_PARTS`、`STUDIO_SCRIPT_PARTS`
- 构建与热同步白名单：`scripts/build-installer.mjs`（自动复用 `RUNTIME_PARTS`、`STYLE_PARTS` 并递归收集 `sidecars/studio/`）

---

## 2. 按功能域快速路牌

改某个功能时，优先按此表直奔对应模块，无需通读整仓：

| 功能域 | 渲染层 JS (`src/`) | 渲染层样式 (`src/`) | Sidecar 后端 (`sidecars/studio/server/`) | Sidecar 前端 (`sidecars/studio/`) |
|---|---|---|---|---|
| 主题配色 / 毛玻璃 / 主框架与首页波纹 | `runtime/theme.js`, `runtime/host-and-home.js`, `ripple-core.js` | `style.css`, `styles/shell-and-home.css`, `styles/glass.css`, `styles/settings.css` | `studio-status.mjs`, `cdp-bridge.mjs` | `ui/styles/theme.css`, `ui/scripts/theme.js` |
| 三栏常驻 Dock 与侧栏协作 | `runtime/dock.js`, `sidecar-core.js` | `styles/dock.css` | `cdp-bridge.mjs` | `ui/styles/navigation.css`, `ui/scripts/tabs.js` |
| 输入框布局 / 用量 HUD / 上下文检查 | `runtime/composer-layout.js`, `runtime/composer-hud.js`, `runtime/context-inspector.js`, `usage-core.js` | `styles/composer.css`, `styles/token-hud.css` | `workspace-inspector.mjs`, `workspace-git.mjs` | `ui/styles/inspector.css`, `ui/scripts/inspector.js` |
| 思考强度滑块 / 打字光标 / 底栏 | `runtime/effort.js`, `runtime/caret-and-footer.js`, `effort-core.js` | `styles/effort-and-caret.css` | — | — |
| 元素周期表模型选择器 | `runtime/periodic-selector.js`, `periodic-core.js`, `periodic-sync.js` | `styles/periodic-selector.css` | `sync-apis.mjs` | `ui/scripts/settings-options.js` |
| 像素小螃蟹 Clawd / 徽章 / 对话美化 | `runtime/mascot-and-badges.js`, `mascot-core.js`, `crab-assets.js` | `styles/mascot-and-conversation.css` | — | — |
| 5 语种全局汉化 / 翻译保护 | `runtime/page-translation.js`, `i18n-core.js`, `i18n-locales.js`, `i18n-sync.js` | — | `sync-apis.mjs` | `ui/scripts/localization.js` |
| 思考链 AI 翻译 | `runtime/thought-translation.js`, `ai-translate-core.js` | `styles/thought-translation.css` | `integrations.mjs` | `ui/styles/translation.css`, `ui/scripts/translation.js` |
| 额度感知与自动重试 / 流式步骤 / 对话分叉 | `runtime/quota-retry.js`, `quota-retry-core.js`, `runtime/stream-steps.js`, `stream-steps-core.js`, `fork-core.js` | `styles/quota.css`, `styles/stream-steps-and-fork.css` | `live-tasks.mjs` | `ui/styles/activity.css`, `ui/scripts/live-tasks.js` |
| 文件链接右键菜单 / 本地脚本输出 / 手机推送 | `runtime/chat-actions.js`, `runtime/script-output.js`, `scripts-core.js`, `notify-core.js` | `styles/chat-tools.css` | `integrations.mjs`, `cdp-bridge.mjs` | `ui/styles/tasks-and-scripts.css`, `ui/scripts/scripts.js`, `ui/scripts/notifications.js` |
| Studio 设置表单 / 在线自更新 / 宿主重拉 | `cdp.js`, `watcher-core.js`, `lifecycle.js` | — | `updater.mjs`, `host-services.mjs`, `html-bundle.mjs`, `shared.mjs` | `ui/styles/settings-controls.css`, `ui/styles/settings-layout.css`, `ui/styles/responsive.css`, `ui/scripts/settings-state.js`, `ui/scripts/settings-form.js`, `ui/scripts/actions.js`, `ui/scripts/update-and-chrome.js` |

---

## 3. 完整模块清册

### 3.1 核心控制、配置与守护 (`src/` & `plugin/`)

- `src/cdp.js` — CDP 端口发现与注入引擎、`DEFAULT_CONFIG`、`CONFIG_VALIDATORS`、`sanitizeConfig`、`RUNTIME_PARTS`、`STYLE_PARTS`、`REMOVE_EXPRESSION`。
- `src/inject.js` — 手动注入与独立守护入口（`npm run inject` / `npm run launch`）。
- `src/remove.js` — 清理注入内容与停止守护入口（`npm run remove`）。
- `src/lifecycle.js` — 跨平台单实例锁、PID 归属校验、旧版扁平根目录清理。
- `src/watcher-core.js` — 宿主窗口轮询、配置/文件热重载判定逻辑。
- `plugin/mcp-host.js` — Antigravity 原生 MCP 宿主，负责接管单实例 CDP 守护生命周期。

### 3.2 纯逻辑与数据核心 (`src/*-core.js` 等)

- `src/i18n-locales.js` — 多语种元数据、语言回退与本地包路径解析。
- `src/i18n-core.js` — 文本归一化、词库匹配与第三方插件翻译保护过滤。
- `src/i18n-sync.js` — 远端语言包与 `i18n-compat.json` 保护名单同步。
- `src/ai-translate-core.js` — 思考链 AI 翻译请求构造、服务商配置与敏感凭据脱敏。
- `src/sidecar-core.js` — Sidecar 面板协作、三栏 Dock 状态辅助计算。
- `src/usage-core.js` — 首页用量看板与上下文 Token 数据解析。
- `src/ripple-core.js` — 首页字符波纹海网格与动画计算。
- `src/mascot-core.js` — 像素小螃蟹 Clawd 情绪与交互状态机。
- `src/crab-assets.js` — Clawd 像素帧与内嵌 SVG 资源。
- `src/effort-core.js` — 思考强度档位解析与滑块映射。
- `src/periodic-core.js` — Gemini 4 元素周期表模型元数据、分组与同步提示词。
- `src/periodic-sync.js` — 元素周期表模型清单远程拉取与合并。
- `src/quota-retry-core.js` — 额度池状态读取与自动重试退避状态机。
- `src/stream-steps-core.js` — 流式工具步骤折叠、摘要提取与归类。
- `src/fork-core.js` — 对话分叉提示与跳转数据构造。
- `src/notify-core.js` — Stop Hook 手机推送多通道分发与配置校验。
- `src/scripts-core.js` — 本地脚本工具箱清单读写、参数校验与执行封装。

### 3.3 渲染层功能域 (`src/runtime/*.js` + `src/ui-runtime.js`)

按 `cdp.RUNTIME_PARTS` 加载顺序：

- `src/runtime/theme.js` — 主题调色板切换、宿主亮暗态同步与主题变量绑定。
- `src/runtime/host-and-home.js` — 宿主顶栏/壳层适配、首页用量看板与字符波纹海挂载。
- `src/runtime/composer-hud.js` — 输入区上下文用量双环 HUD 与快捷操作胶囊。
- `src/runtime/context-inspector.js` — 对话上下文检查器浮层与 `/compact` / `/btw` 交互协同。
- `src/runtime/mascot-and-badges.js` — 像素小螃蟹 Clawd 渲染、协作模式徽章与对话装饰。
- `src/runtime/effort.js` — 思考强度滑块与宿主原生选项同步。
- `src/runtime/periodic-selector.js` — 元素周期表模型选择器弹窗与快捷键交互。
- `src/runtime/caret-and-footer.js` — 丝滑打字光标、输入框底部信息栏与快捷预设。
- `src/runtime/dock.js` — 独立三栏常驻 Claude Studio 侧栏与防遮挡布局。
- `src/runtime/composer-layout.js` — 输入框布局、悬浮胶囊与窄宽响应式适配。
- `src/runtime/page-translation.js` — DOM 增量全局汉化与第三方区域保护跳过。
- `src/runtime/thought-translation.js` — 思考过程卡片折叠区双语翻译与流式渲染。
- `src/runtime/quota-retry.js` — 被动额度展示卡片与限流自动重试交互。
- `src/runtime/stream-steps.js` — 流式工具步骤折叠条、状态汇总与对话分叉按钮。
- `src/runtime/chat-actions.js` — 对话本地文件链接右键菜单、灯箱交互与 `FILE_MENU_CLS` 边界。
- `src/runtime/script-output.js` — 本地脚本执行结果在对话区的浮层/卡片展示。
- `src/ui-runtime.js` — 精简运行时总编排入口：初始化共享上下文、挂载 16 个功能域并导出 `clearRuntimeDom`。

### 3.4 渲染层样式表 (`src/style.css` + `src/styles/*.css`)

按 `cdp.STYLE_PARTS` 拼接顺序（遵循无宽范围 `:has()` 与无通配符 `* { scrollbar-width }` 性能红线）：

- `src/style.css` — 基础设计 Token、暖纸/炭黑/Obsidian 调色板与全局基础规则。
- `src/styles/shell-and-home.css` — 窗口壳层、侧边栏与首页波纹海/看板样式。
- `src/styles/composer.css` — 输入框、附件区与快捷预设按钮样式。
- `src/styles/mascot-and-conversation.css` — 像素小螃蟹 Clawd 与消息流排版样式。
- `src/styles/settings.css` — 宿主内设置页美化与控件覆盖样式。
- `src/styles/token-hud.css` — 上下文 Token 双环 HUD 与检查浮层样式。
- `src/styles/effort-and-caret.css` — 思考强度滑块与平滑打字光标样式。
- `src/styles/periodic-selector.css` — 元素周期表网格弹窗与分组配色样式。
- `src/styles/glass.css` — 侧栏与浮层毛玻璃视觉样式。
- `src/styles/chat-tools.css` — 本地文件右键菜单、媒体灯箱与工具浮层样式。
- `src/styles/dock.css` — 独立三栏常驻 Dock 与分屏避让样式。
- `src/styles/thought-translation.css` — 思考链翻译控件与译文区块样式。
- `src/styles/quota.css` — 额度卡片与重试提示样式。
- `src/styles/stream-steps-and-fork.css` — 流式步骤折叠与对话分叉控件样式。

### 3.5 Sidecar 控制室后端 (`sidecars/studio/main.mjs` + `sidecars/studio/server/*.mjs`)

- `sidecars/studio/main.mjs` — `SidecarApp` 启动入口、POST API 路由注册与公共导出汇总。
- `sidecars/studio/server/shared.mjs` — 公共路径常量、配置/注入辅助与跨模块共享封装。
- `sidecars/studio/server/html-bundle.mjs` — `STUDIO_TEMPLATE_PATH` / `STUDIO_STYLE_PARTS` / `STUDIO_SCRIPT_PARTS` 清单与单次偏移替换拼装器 `readStudioHtml()`。
- `sidecars/studio/server/studio-status.mjs` — 控制室状态汇总、配置热保存/重置与宿主重启接口。
- `sidecars/studio/server/cdp-bridge.mjs` — 控制室经 CDP 调用宿主窗口（打开用量面板、发送脚本输出、侧边提问）。
- `sidecars/studio/server/host-services.mjs` — 宿主服务、调试端口与代理环境状态探测。
- `sidecars/studio/server/updater.mjs` — 检查 GitHub Release、执行在线自更新与 `requiresBackendRestart` 判定。
- `sidecars/studio/server/sync-apis.mjs` — 词库包同步/重置、翻译保护名单同步与元素周期表更新 API。
- `sidecars/studio/server/integrations.mjs` — 脚本工具箱 CRUD/执行、手机推送与思考链 AI 翻译配置及测试 API。
- `sidecars/studio/server/live-tasks.mjs` — 当前会话与后台活跃任务聚合 API。
- `sidecars/studio/server/workspace-git.mjs` — 工作区 Git 分支、状态与变更读取。
- `sidecars/studio/server/workspace-inspector.mjs` — 对话工作区检查器、文件打开与环境操作 API。

### 3.6 Sidecar 控制室前端 (`sidecars/studio/ui/` + `sidecars/studio/index.html`)

- `sidecars/studio/ui/index.template.html` — 控制室三栏单页 HTML 骨架模板。
- `sidecars/studio/index.html` — 零 JS 静态双语重启过渡页（仅服务热更新后尚未重启的旧版 Sidecar 进程）。
- 样式（`sidecars/studio/ui/styles/`，按 `STUDIO_STYLE_PARTS` 顺序）：
  - `sidecars/studio/ui/styles/theme.css` — 控制室亮/暗/Obsidian 主题变量与基础排版。
  - `sidecars/studio/ui/styles/navigation.css` — 顶栏、Tab 导航与状态条样式。
  - `sidecars/studio/ui/styles/settings-controls.css` — 开关、双行下拉、滑块与胶囊 Toast 控件。
  - `sidecars/studio/ui/styles/settings-layout.css` — 窄栏设置分组、附着子项与细分隔线布局。
  - `sidecars/studio/ui/styles/translation.css` — 词库管理与思考链翻译配置区块样式。
  - `sidecars/studio/ui/styles/tasks-and-scripts.css` — 本地脚本工具箱与手机推送表单样式。
  - `sidecars/studio/ui/styles/inspector.css` — 对话检查器与工作区文件列表样式。
  - `sidecars/studio/ui/styles/activity.css` — 活跃任务与状态卡片样式。
  - `sidecars/studio/ui/styles/responsive.css` — 窄栏（`~220px`）断点与自适应样式。
- 脚本（`sidecars/studio/ui/scripts/`，按 `STUDIO_SCRIPT_PARTS` 顺序）：
  - `sidecars/studio/ui/scripts/localization.js` — 控制室多语种 UI 文案字典与切换。
  - `sidecars/studio/ui/scripts/settings-state.js` — 配置状态缓存、默认值与脏状态跟踪。
  - `sidecars/studio/ui/scripts/tabs.js` — 三栏主 Tab 切换与面板显隐管理。
  - `sidecars/studio/ui/scripts/theme.js` — 控制室跟随宿主主题切换与渲染。
  - `sidecars/studio/ui/scripts/notifications.js` — 毛玻璃胶囊 Toast 提示与友好项名映射。
  - `sidecars/studio/ui/scripts/update-and-chrome.js` — 顶栏检查更新、自更新进度与重启引导。
  - `sidecars/studio/ui/scripts/settings-options.js` — 配色、语言、模型及自定义双行下拉面板。
  - `sidecars/studio/ui/scripts/translation.js` — 词库同步、保护名单与 AI 思考链翻译表单交互。
  - `sidecars/studio/ui/scripts/settings-form.js` — 设置项绑定、条件折叠联动与即时保存。
  - `sidecars/studio/ui/scripts/actions.js` — 重注入、卸载、重置配置与宿主重拉动作。
  - `sidecars/studio/ui/scripts/live-tasks.js` — 对话活跃任务轮询与展示。
  - `sidecars/studio/ui/scripts/scripts.js` — 本地脚本工具箱增删改、运行与发送结果到对话。
  - `sidecars/studio/ui/scripts/inspector.js` — 对话上下文与工作区文件检查器交互。

### 3.7 测试夹具与卫生门禁 (`test/`)

- `test/helpers/mock-dom.mjs` — 轻量 DOM / 样式 / 窗口夹具，供渲染层单测复用。
- `test/helpers/studio-server-source.mjs` — 读取合并后的 Sidecar 服务端源码供静态契约断言使用。
- `test/helpers/passive-quota-sandbox.mjs` — 被动额度读取沙箱夹具。
- `test/helpers/native-watcher-toggle.mjs` — Windows 原生守护开关测试辅助。
- `test/helpers/run-fast-tests.mjs` — `npm run test:fast` 快速子集运行器（跳过重型编译/长耗时测试）。
- `test/gates/repo-hygiene.test.mjs` — `npm run test:gates` 仓库卫生门禁（根目录白名单、测试命名规范、5 处版本一致性、README 链接、零构建清单与 CSS 性能红线、架构路牌防漂移校验）。
