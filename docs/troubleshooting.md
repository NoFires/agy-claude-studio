# 常见问题与排障 / Troubleshooting & FAQ

> [简体中文](#常见问题) · [English](#faq) · [返回中文 README](../README.zh-CN.md) · [Back to English README](../README.md)

遇到异常时，最快捷的方式是在 Antigravity 对话框中直接输入「**帮我诊断 Claude Studio**」（触发内置 `studio-doctor` 技能自动排查 CDP 端口、权限、代理与进程状态）。

---

## 常见问题

### 1. 升级到 Antigravity `2.33.0+` 后没有自动注入？
Antigravity 从 `2.33.0` 起默认不再开启 CDP 远程调试端口。请彻底退出 Antigravity（含系统托盘），携带 `--remote-debugging-port=0` 重新启动；也可以使用 Windows 安装器生成的快捷方式、右侧面板的一键重启按钮，或在插件目录执行 `npm run launch`（`node src/inject.js --launch`）。

### 2. 如何搭配 `Usage Monitor` 等第三方侧栏插件？
Claude Studio 默认常驻在窗口最右侧的**独立第三栏**（`pinRightPane: 'studio'`），不再抢占原生辅助面板（Aux Pane）槽位，可直接与 [yuhuan-dev/antigravity-usage-monitor](https://github.com/yuhuan-dev/antigravity-usage-monitor)、浏览器预览、文件或终端并排共存。
- 在对话右上角 `⋮ → 插件` 中点击 `Usage Monitor`（或任意 UI 侧栏插件）旁的 `📌`，即可将其图标钉选到对话顶栏 `⋮` 左侧，实现一键展开、切换与收起。
- 翻译引擎已通过 `i18n-compat.json` 永久避让 `#ag-usage-monitor-*` 节点；如只需外部用量面板，可在 **设置 → 用量** 关闭内置用量统计总开关。

### 3. 为什么左侧会话列表的右键菜单仍是英文？
左侧会话列表右键菜单由 Electron 调用操作系统原生 API（Win32 / NSMenu）绘制，不在网页 DOM 树内，纯内存无损 CDP 注入无法修改系统原生菜单文案。应用内所有 DOM 界面、设置页、浮窗与 `/swarm` 侧栏均已覆盖 5 语种本地化。

### 4. 如何彻底还原 Antigravity 原生界面？
- **临时全关休眠**：在 **Claude Studio → 设置** 关掉所有功能开关，界面样式、快捷键与后台监听将彻底休眠，无需卸载即可恢复原生体验。
- **停用或卸载**：点击右侧面板的「还原原生」，或在 Antigravity **Customizations → Plugins** 禁用 `Claude Studio`，或运行 `npm run remove`。全程未修改任何宿主安装文件。

### 5. Windows 非 TUN / 进程级代理环境下，检查更新超时或控制室白屏？
如果你在 Windows 下未开启系统全局代理或 TUN 模式，而是通过本地代理脚本为 Antigravity 注入进程级环境变量：

1. **快捷方式透传**：将桌面或开始菜单中的 `Antigravity (Claude Studio).lnk` 指向你的代理启动脚本（需支持 `%*` 参数透传），并在参数中保留 `--remote-debugging-port=0`。
2. **推荐环境变量**（以本地端口 `127.0.0.1:7890` 为例）：
   ```bat
   set HTTP_PROXY=http://127.0.0.1:7890
   set HTTPS_PROXY=http://127.0.0.1:7890
   set NODE_USE_ENV_PROXY=1
   set NO_PROXY=localhost,127.0.0.1,::1
   ```
   - `NODE_USE_ENV_PROXY=1`：让 Node.js 22+ 原生 `fetch` 自动走代理，保证检查更新、元素周期表同步与按需语言包下载正常联网。
   - `NO_PROXY=localhost,127.0.0.1,::1`：保证本地 CDP 端口、Sidecar 控制室与 `language_server` 回环通信直连不白屏。
   - 如使用 SOCKS5 代理，可按需附加 `ALL_PROXY`。
3. **面板重启自动透传**：从 Claude Studio 控制室触发重启时，插件会自动提取上述代理变量并透传给重启后的 `Antigravity.exe` 进程，随后清理临时启动脚本；直连或 TUN 模式用户不受影响。

### 6. 第三方插件界面被误翻译了怎么办？
在对话框中对 Gemini 说「**把 XX 加入翻译保护名单**」（唤起内置 `studio-translation-protect` 技能），或手动将目标 CSS 选择器写入 `config.json` 的 `i18nIgnoreSelectors`。

---

## FAQ

### 1. Not injecting after updating to Antigravity `2.33.0+`?
Antigravity disables the CDP debugging port by default since `2.33.0`. Fully quit Antigravity (including the system tray icon) and relaunch with `--remote-debugging-port=0`, use the installer shortcut / Studio relaunch button, or run `npm run launch` (`node src/inject.js --launch`). You can also ask Gemini *"Diagnose Claude Studio"* to run `studio-doctor`.

### 2. How do I pair Claude Studio with `Usage Monitor` or other sidecar plugins?
Claude Studio docks as an independent far-right 3rd column (`pinRightPane: 'studio'`), so it coexists side-by-side with [yuhuan-dev/antigravity-usage-monitor](https://github.com/yuhuan-dev/antigravity-usage-monitor), browser previews, files, and terminals. Click `📌` next to any UI sidecar plugin inside `⋮ → Plugins` to pin its icon to the conversation titlebar for 1-click toggling.

### 3. Why is the sidebar conversation context menu still in English?
That right-click menu is rendered by Electron via native OS APIs (Win32 / NSMenu) outside the web DOM, so non-invasive CDP injection cannot rewrite its strings. All in-app DOM views, dialogs, settings, and `/swarm` sidebars support 5-language localization.

### 4. How do I restore the stock Antigravity UI?
Toggle off all features in **Claude Studio → Settings** for instant dormancy, click **Restore Stock UI** in the Studio panel, disable `Claude Studio` under **Customizations → Plugins**, or run `npm run remove`. Host installation files are never modified.

### 5. Windows non-TUN / process-level proxy setup?
If you launch Antigravity through a proxy wrapper script instead of TUN/system proxy, forward `%*` with `--remote-debugging-port=0` and set:
```bat
set HTTP_PROXY=http://127.0.0.1:7890
set HTTPS_PROXY=http://127.0.0.1:7890
set NODE_USE_ENV_PROXY=1
set NO_PROXY=localhost,127.0.0.1,::1
```
`NODE_USE_ENV_PROXY=1` enables proxying for Node 22+ `fetch` (updates, locale packs, AI Studio sync), while `NO_PROXY` keeps loopback CDP and the Studio sidecar direct. Relaunching from the Studio panel preserves these proxy variables automatically.
