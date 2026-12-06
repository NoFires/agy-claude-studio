> [!IMPORTANT]
> **请务必基于 `dev` 分支开发，并将本 PR 的目标分支（base）设为 `dev`（不要直接提向 `main`）。**
> *Please branch off `dev` and set this PR's base branch to `dev` (do not open feature/fix PRs directly against `main`).*

## 关联 Issue / Related Issue

<!-- 如：Closes #123 或 Refs #123；若无对应 Issue 可留空说明原因 -->
Closes #

## 变更摘要 / Summary

<!-- 简述本次修改了什么、为什么这样改；涉及界面变化时请附前后对比截图或录屏 -->

## 变更类型 / Type of Change

- [ ] `feat` 新功能 / New feature
- [ ] `fix` 缺陷修复 / Bug fix
- [ ] `perf` 性能优化 / Performance improvement
- [ ] `i18n` 汉化词库或翻译保护 / Localization or translation protection
- [ ] `refactor` 内部重构 / Refactoring (no functional change)
- [ ] `docs` 文档与模板 / Documentation
- [ ] `chore` 构建、CI 或测试 / Build, CI, or tests

## 自检清单 / Verification Checklist

- [ ] 已基于最新 `dev` 分支开发，且 PR 目标分支已设为 `dev`
- [ ] 已在 Node.js `>= 22` 运行 `npm test` 且全部通过（如修改了 `.cs` 安装器源码，已同步验证 `npm run build:installer`）
- [ ] 涉及运行时 UI / CSS / CDP / Sidecar 的改动，已绑定到对应配置开关，并已在本机真实 Antigravity 窗口完成端到端实测，控制台无新增报错，关闭开关或停用插件后可无损还原
- [ ] 严格遵守零外部 npm 依赖、MIT 许可证合规，以及 [CONTRIBUTING.md](https://github.com/eosglyph/agy-claude-studio/blob/dev/CONTRIBUTING.md) 与 [AGENTS.md](https://github.com/eosglyph/agy-claude-studio/blob/dev/AGENTS.md) 中的代码红线
- [ ] 确认本次 diff 不包含个人隐私路径、API Key、推送密钥或测试临时文件

## AI 辅助编写声明 / AI-Assisted Contribution

<!-- 我们欢迎借助 AI / Vibe Coding 参与贡献，但贡献者须对每一行提交的代码负责 -->
- [ ] 未使用 AI 辅助编写
- [ ] 使用了 AI 辅助编写，且我已审阅全部 diff、理解实现细节并完成了真实环境验证
