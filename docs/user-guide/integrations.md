# 接入 AI 编程工具

AI Light 当前面向最终用户提供 [Google Antigravity](./antigravity.md)、Claude Code、Codex、Qoder、TraeCode 和 WorkBuddy 的接入。AI Light 完成配置写入后，部分工具还需要在自己的设置中放行 Hook；随后用一次真实任务确认状态已经开始同步。

## 开始之前

请确认：

- 目标 AI 编程工具已经安装；
- AI Light 应用正在运行；
- 电脑已安装 Node.js 和 npm；
- 除内置的 Antigravity 组件外，首次安装其他组件时可以访问 npm 软件源。

“接入”页面会先检查运行环境。AI Light 需要 Node.js 20 或更高版本、可执行的 npm，以及 AI-Light Adapter。检查结果会显示在“运行环境”卡片中；环境未就绪时，卡片会给出安装、升级、选择文件或恢复自动检测的操作。

Google Antigravity 使用随应用提供的适配器。对于其他工具，如果 Adapter 尚未安装或版本不兼容，点击工具卡片的“连接”后，AI Light 会先显示确认安装或升级的提示。确认后才会通过 npm 安装或升级，并继续写入该工具的 Hook。安装过程不提升权限，也不修改系统 PATH。

如果 Node.js、npm 或 Adapter 路径无法自动找到，可以展开运行环境详情，选择实际的可执行文件。选择的是文件而不是文件夹：Windows 上的 Node.js 通常是 `node.exe`，npm 可选 `npm.cmd` 或 `npm-cli.js`。完成修复后选择“重新检测”。

检查或恢复操作失败时，运行环境卡会保留上一次检测结果并显示错误；可以重新检测，或复制诊断信息用于排查。

## 连接 Google Antigravity

在「接入」点击 Google Antigravity 的「连接」，重新打开客户端并发起本机任务。CLI 可在 `/hooks` 确认，IDE 可在「… → Customizations → Hooks」检查。请按 [安装、逐项实测与无损回退](./antigravity.md) 验证多轮对话、提问和正常结束。

## 连接 Claude Code

1. 打开“接入”页面。
2. 找到 Claude Code 卡片。
3. 选择“连接”。
4. 等待卡片显示“配置已写入”。
5. 通常无需额外设置，直接新建一次低风险任务，检查 AI Light 状态是否变化。

如果状态没有变化，可在 Claude Code 中输入 `/hooks`，确认 AI-Light Hook 已被加载。企业环境若启用了只允许受管 Hook 的策略，用户级 Hook 可能被组织策略阻止，需要联系管理员确认；普通用户无需执行这项检查。

## 连接 Codex

1. 打开“接入”页面。
2. 找到 Codex 卡片。
3. 选择“连接”。
4. 等待卡片显示“配置已写入”。
5. 打开 Codex 桌面客户端的“设置”，进入“Hooks”。
6. 找到标记为“新钩子”的 AI-Light Hook，检查命令来源后选择“信任”。
7. 新建一次低风险任务，检查 AI Light 状态是否变化。

实际可用能力取决于本机 Codex 版本及其 Hook 支持情况。云端运行、没有经过本机 Hook 的任务不会自动同步。

## 连接 Qoder

1. 打开“接入”页面。
2. 找到 Qoder 卡片。
3. 选择“连接”。
4. 等待卡片显示“配置已写入”。
5. 无需开启其他设置或执行额外配置操作，直接在 Qoder 桌面端或 Qoder CLI 新建一次低风险任务，检查 AI Light 状态是否变化。

AI Light 只合并用户级配置中由自己管理的 Hook：国际版使用 `~/.qoder/settings.json`，国内版使用 `~/.qoder-cn/settings.json`；两个目录都存在时会同时接入，两个目录都不存在时默认创建国际版路径。Qoder 的“设置 → 钩子”显示配置只代表文件已写入；必须运行真实任务，才能确认 Runtime 已加载并成功执行。项目级 `.qoder/settings.json` 与 `.qoder/settings.local.json` 会继续由 Qoder 合并，AI Light 不修改它们。

## 连接 TraeCode

1. 打开 AI Light 的“接入”页面。
2. 找到 TraeCode 卡片并选择“连接”。
3. 等待卡片显示“配置已写入”。
4. 打开 TraeCode 的“设置”，进入“Hooks”并开启全局 Hook 开关。
5. 无需开启“导入 CLAUDE 中的 Hooks 配置”。
6. 新建一次低风险任务，检查 AI Light 状态是否变化。

AI Light 只管理 `~/.trae-cn/hooks.json` 中带有 AI-Light 标记的全局 Hook，不要求开启“导入 CLAUDE 中的 Hooks 配置”。TraeCode 当前可以同步会话开始、工作、等待交互和本轮完成；没有可靠的失败事件，因此不会根据输出或工具结果猜测“出错了”。若 TraeCode 将 Hook 设置为沙箱运行，必须确保沙箱允许执行已检测到的 Node.js 与 Adapter 路径。

## 连接 WorkBuddy

1. 打开“接入”页面。
2. 找到 WorkBuddy 卡片。
3. 选择“连接”。
4. 等待卡片显示“配置已写入”。
5. 新建一次 WorkBuddy 任务，检查 AI Light 状态是否变化。

AI Light 只修改 `~/.workbuddy/settings.json`。WorkBuddy 当前提供的 Hook 可以同步工作、等待提问、本轮完成和会话结束，但没有可靠的失败事件，因此不会根据输出内容猜测“出错了”。

## 连接操作会修改什么

AI Light 会安装或调用配套组件，并在目标工具的配置中加入由 AI Light 管理的 Hook。配置写入采用合并方式：

- 不覆盖已有的其他 Hook；
- 重复连接不会反复添加相同配置；
- 配置变更前会保留必要备份；
- AI Light 不可用时，不应阻断 AI 编程工具本身的运行。

日常使用不需要知道服务端口，也不需要手动填写网络地址。

## 断开接入

在已连接的工具卡片中选择“断开”。AI Light 只删除自己管理的 Hook，保留工具中的其他配置。

断开 AI 编程工具不会：

- 卸载 AI Light 应用；
- 断开 AI Light 设备；
- 删除用户主题；
- 删除目标工具的其他 Hook。

## 如何确认同步正常

不要只看“配置已写入”标签：它只表示 AI Light 已经写入配置，不能证明目标工具已经允许并执行 Hook。完整验证应包含：

1. 发起真实任务；
2. “状态”页面变为“工作中”；
3. 支持相应事件的客户端请求授权或输入时变为“等你回复”。Antigravity 只识别 `ask_question` 提问。
4. 任务结束时变为“已完成”或“出错了”；
5. 已连接的实体状态灯同步变化。

如果卡片显示配置已写入但任务状态不变化，请查看[配置已写入，但任务状态不更新](./troubleshooting.md#配置已写入但任务状态不更新)。
