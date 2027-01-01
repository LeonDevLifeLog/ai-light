# @ai-light/adapter

Node.js adapter for connecting Google Antigravity, Claude Code, Codex, Qoder, TraeCode, and WorkBuddy hooks to the AI-Light desktop application.

## Google Antigravity

从 `@ai-light/adapter@0.1.8` 起，可用独立 CLI 为本机 Antigravity App、CLI 和 IDE 注册原生 Hook。需要 Node.js 20+ 和 npm。请运行 [AI-Light 桌面版 0.7.0](https://github.com/LeonDevLifeLog/ai-light/releases/tag/v0.7.0) 接收事件。只用桌面「接入」页时，应用自带脚本，无需全局安装。

**两个入口共享一组 Hook。任一入口执行断开都会移除当前接入，包括由另一入口写入的处理器。要保留桌面接入，请勿执行 CLI 断开。切换后不要再用旧入口断开。**

### 安装或从 0.1.7 升级

```bash
npm install --global @ai-light/adapter@0.1.8
ailight-adapter version --json
ailight-adapter detect antigravity
```

确认版本为 `0.1.8`。安装 npm 包和检测都不会改写 Hook。`detect` 的 `path` 指向用户配置 `~/.gemini/config/hooks.json`。`managedCount: 4` 仅表示找到四个托管处理器。`connected: true` 才表示四项完整、已启用且匹配当前 Node 和脚本。`connected: false` 可能表示使用了另一入口、路径已变、配置不完整或已停用。请先核对实际命令路径和启用状态。

### 注册、切换与验证

要使用独立 CLI，先预览变更，确认后再注册。

```bash
ailight-adapter install antigravity --dry-run
ailight-adapter install antigravity
ailight-adapter detect antigravity
```

CLI 写入当前 Node 和 npm 包的 `@ai-light/adapter/dist/cli.js` 绝对路径。桌面「接入 → Google Antigravity → 连接」或「更新配置」会切到内置的 `~/.ailight/antigravity-adapter/cli.mjs`。切换只需在目标入口注册一次，重复注册不会叠加命令。使用 CLI 时桌面可能显示「待更新」。

重新打开 Antigravity 并发起本机任务，在 AI-Light「状态」页核对工作、调用 `ask_question` 时等待、答复后恢复及正常完成。配置检测无法证明事件已送达。参见[事件条件、排障和手动停用](https://github.com/LeonDevLifeLog/ai-light/blob/main/docs/user-guide/antigravity.md)。

### 断开、移除与回退

- **断开整个接入**时，选择桌面「断开」或执行 `ailight-adapter uninstall antigravity`，再用 `ailight-adapter detect antigravity` 确认 `managedCount: 0`。
- **保留桌面接入**时，先确认四条命令都指向内置脚本，需要时在桌面点「更新配置」。跳过 CLI 断开。
- **移除或回退 npm 包**前，确认没有 Hook 仍依赖将被移除的脚本。其他工具也可能使用此包。执行 `npm uninstall --global @ai-light/adapter` 只移除包，配置不会自动清理。要退回旧版可执行 `npm install --global @ai-light/adapter@0.1.7`，旧版无法处理 Antigravity。

改写已有文件前默认备份到 `~/.ailight/backups/config/`。注册和切换保留已有的停用设置。断开时保留第三方命令和用户后加项。遇到同名冲突、损坏的文件或无法无损改写的配置（含部分合法数字写法，如 `1.0`）时，操作可能被拒绝。先备份当前原件，仅核对 `ai-light` 下指向上述脚本且带 `hook antigravity --managed-by ai-light --schema 1` 的命令。请勿用旧备份整份覆盖当前配置或公开配置内容。

## Other tools

### Requirements

- Node.js 20 or later
- A running AI-Light desktop application

### Installation

```bash
npm install --global @ai-light/adapter
```

The AI-Light desktop application normally manages installation and hook configuration. Manual installation is intended for diagnostics or recovery.

### Commands

```bash
ailight-adapter version --json
ailight-adapter doctor --json
ailight-adapter detect claude-code
ailight-adapter detect codex
ailight-adapter detect qoder
ailight-adapter detect trae
ailight-adapter detect workbuddy
```

Run hook installation through the AI-Light Integrations page so the desktop application can report errors and preserve existing tool configuration.

## License

MIT
