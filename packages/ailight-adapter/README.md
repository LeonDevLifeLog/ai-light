# @ai-light/adapter

Node.js adapter for connecting Claude Code, Codex, Qoder, TraeCode, and WorkBuddy hooks to the AI-Light desktop application.

## Google Antigravity

AI-Light 桌面版 0.7.0 随包提供基于此源码的内置组件，直接在接入页连接即可。全局 npm 发行线独立，下面的安装命令不保证包含 Antigravity。参见[配置、验证与卸载](https://github.com/LeonDevLifeLog/ai-light/blob/main/docs/user-guide/antigravity.md)。

## Requirements

- Node.js 20 or later
- A running AI-Light desktop application

## Installation

```bash
npm install --global @ai-light/adapter
```

The AI-Light desktop application normally manages installation and hook configuration. Manual installation is intended for diagnostics or recovery.

## Commands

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
