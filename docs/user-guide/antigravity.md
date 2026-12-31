# 让 Google Antigravity 驱动 AI-Light

AI-Light 0.7.0 支持**本机运行**的 Google Antigravity App、CLI（`agy`）和 IDE。三端共用一份用户级原生 Hook，只需连接一次。先在「状态」页观察软件灯效，再用实体灯牌复核。

## 安装与连接

1. 从 [AI-Light v0.7.0](https://github.com/LeonDevLifeLog/ai-light/releases/tag/v0.7.0) 下载对应安装包。macOS 按芯片选 `aarch64` 或 `x64` 的 DMG，Windows x64 选安装 EXE 或 MSI，Linux x64 选 AppImage、DEB 或 RPM。保留原有用户目录。
2. 确认电脑能运行 Node.js 20 或更新版本和 npm。AI-Light 的工具链会检查两者。Antigravity 所需的 Adapter 0.1.8 已随应用提供，即使外部 Adapter 显示缺失也可连接。无需从 npm 下载这个版本。
3. 启动 AI-Light，选择 Default 经典主题。在「设备」中连接 USB HID 或蓝牙灯牌，用「试听」检查工作、等待、完成和错误灯效，然后停止试听。没有灯牌也可继续验证软件状态。
4. 打开「接入 → Google Antigravity → 连接」。AI-Light 只向 `~/.gemini/config/hooks.json` 添加名为 `ai-light` 的定义。Windows 的 `~` 指用户主目录。修改现有文件前，原文备份到 `~/.ailight/backups/config/`。备份可能含其他工具的私有命令，请勿分享。
5. 重新打开 Antigravity 并新建本地任务。CLI 可输入 `/hooks`，IDE 可在智能体侧栏选「… → Customizations → Hooks」。确认 `ai-light` 未被停用。App 可检查全局配置的 `enabled`，省略时默认开启。尊重组织策略和项目的信任设置，无需关闭安全检查。

「配置已写入」只说明四个处理器完整，真实任务引起状态变化才能确认客户端已加载。Antigravity 全局配置独立于 Gemini CLI 的 `~/.gemini/settings.json` 和 Antigravity CLI 的 `~/.gemini/antigravity-cli/settings.json`。工具不会改动项目的 `.agents/hooks.json`。Google 对受限模式下的工作区 Hook 另有信任要求。

## 逐项实测

| 操作 | Default 经典主题的预期 |
|---|---|
| 请它「用三句话解释冒泡排序，不改文件」 | 调用模型时三灯依次蓝色呼吸。正常回合结束后绿色常亮 5 秒，默认不鸣响，随后琥珀色慢呼吸，等待下一轮 |
| 在同一会话追问「再给个例子」 | 重新蓝色呼吸。模型仅返回一次回答时，蓝灯可能很短 |
| 请它「用 ask_question 工具给出两个选项并等我选择」 | 实际调用该工具才会提前亮琥珀灯，答复后恢复蓝灯。普通文字提问和系统授权弹窗没有对应的独立事件 |
| 在工作中取消，或观察自然出现的错误 | 收到明确取消且已完全空闲时熄灯。明确错误或达到限制时红灯闪 8 次后常亮，支持蜂鸣且未静音时短响一次 |
| A、B 先后发起首次模型调用，让 B 提问时 A 继续调用工具或模型并结束 | B 仍在等待。A 后续的非零调用、工具回调和结束不会让 B 变色或鸣响。答复 B 后蓝色呼吸恢复 |
| 退出 AI-Light 后再运行一次低风险任务 | Antigravity 仍可照常响应，不应有 Hook 决策或额外对话 |

## 事件规则和边界

依据 Google 的[原生 Hook 协议](https://antigravity.google/docs/hooks/)和[版本记录](https://antigravity.google/docs/changelog/)，2026-12-31 核对的参考版本为 App 2.43.1、CLI 1.6.7、IDE 2.10.0。Google 未在该协议页统一规定三端的最低兼容版本。建议按这些版本或更新版本复验。另见 [CLI 配置说明](https://antigravity.google/docs/settings/?tab=cli) 和 [Gemini CLI 迁移说明](https://antigravity.google/docs/cli/gcli-migration/)。

| 原生 `hookEventName` 与条件 | 处理 |
|---|---|
| `SessionStart` | 只在新会话开始时出现。无需订阅，避免仅打开窗口就抢灯 |
| `PreInvocation` | 每次调用模型前上报 `WORKING`。只有数字 `invocationNum: 0` 可接管其他会话。后续调用、缺号、字符串 `"0"` 和其他无效编号只能延续当前会话或在尚无持有者时开始工作 |
| `PreToolUse` / `PostToolUse` | 仅匹配 `toolCall.name = ask_question`，依次上报 `WAITING` / `WORKING` |
| `PostInvocation` | 可能还有工具和后续调用，无需订阅 |
| `Stop` 且 `terminationReason = NO_TOOL_CALL` | 仅 `fullyIdle === true` 且 `error` 缺省或为空字符串时上报 `SUCCESS`。尚有后台任务时保持工作，非空错误字符串上报 `ERROR` |
| `Stop` 且 `USER_CANCELED` | 已空闲上报 `IDLE`，仍有后台任务时保持工作 |
| `Stop` 且 `ERROR`、`MAX_INVOCATIONS`、`MAX_FORCED_INVOCATIONS` 或 `MAX_TOKEN_BUDGET_EXCEEDED` | 上报 `ERROR` |
| `TERMINAL_STEP_TYPE`、`TERMINAL_CUSTOM_HOOK`、`INJECTED_RESPONSE`、未知原因、缺少布尔型 `fullyIdle` 或错误字段类型不符 | 忽略，不猜测结果 |

原生协议没有独立的审批、关闭会话或后台任务全部退出通知。如果客户端未发出明确终态，当前状态会保留到下次有效事件。可在「试听」里停止灯效。其他 Hook 也可能要求模型继续执行，之后的模型调用会重新亮蓝灯。

- 仅接受带 `conversationId` 的原生驼峰字段。提供 `rootConversationId` 时必须与当前 ID 相同。旧客户端缺少根 ID 时按当前 ID 区分会话，无法可靠辨认所有嵌套任务。子任务隔离建议使用带根 ID 的版本。
- `invocationNum` 是模型调用序号，`executionNum` 是执行尝试序号。Google 未承诺每轮重新编号，也没有给出跨轮唯一的配对键。切到其他任务后，原会话若一直没有数字 `0` 的调用，就不会自动抢回灯效。提问、答复和结束只能更新仍持有灯效的会话，不能自行接管。
- **同一会话的跨轮限制。** 人工重放时，若新一轮已开始、上一轮的正常 `Stop` 才到达，相同 `conversationId` 可能导致提前显示成功。已用脱敏样本复现，尚未证实真实宿主会这样发送。组件等待本次上报完成或超时后退出，不异步重试，也不靠时间窗口推断回合。
- 只传递状态、来源、时间、会话 ID 的 SHA-256 摘要与必要事件标记。不会读取会话文件或转发提示词、目录、参数、结果、模型回复和错误原文。Hook 只向本机回环地址发送，HTTP 超时 300 毫秒。输入上限 1 MiB，Hook 处理器超时 2 秒。处理器始终以 0 退出。已识别的 `Stop` 按协议提供字符串 `decision`，返回 `{"decision":"stop"}` 允许原本的结束，只有 `continue` 才会触发续跑。其他事件或不可解析输入返回 `{}`，不修改审批、工具结果或对话。
- 不涵盖 SDK 回调、Agent Plugins 便携格式、远程运行端或没有执行本机 Hook 的任务。Windows 的原生命令经 `cmd.exe` 启动系统 PowerShell，macOS 和 Linux 经 `sh` 运行。所选 Node 和脚本路径必须允许执行。

## 配置保护

安装、修复和断开前，AI-Light 会检查现有 Antigravity 文件能否无损改写。文件缺失时可新建，空文件或损坏的 JSON 不会当作空配置重建。无效 UTF-8、同一对象内的重复键（含转义后的同名键）、超出安全整数范围、溢出、下溢或舍入的小数会阻止改写。原文件保留，不会先写入备份或临时文件。请在本机按配置来源核对，不要为了绕过检查删除第三方内容。

该检查只允许空白和字符串转义方式改变。合法的数字写法如 `1.0`、`1e0`、`-0` 或某些顺序会被重排的数字键也可能触发保护。字符串中的大整数、不同对象的同名属性、合法的 Unicode 字符和 `0.5` 均可保留。断开时保留之后新增或调整的第三方命令、顺序和停用设置。

## 排障、卸载与回退

1. **配置没有写入。** 在「接入」重新检测 Node.js 和 npm。若报告同名冲突、无效 JSON 或符号链接，先备份再核对原文件。不要清空整个文件，也不要把其他人的 Hook 标记成 AI-Light 管理。若提示备份失败，原配置未更改，先排查备份目录占用和权限。若提示保存失败，先检查目标文件和写入权限，必要时对照可用备份恢复。替换成功即完成保存，替换前失败会尝试清理本次创建的临时文件。若清理也失败，同目录可能残留包含私有命令的临时文件，请勿分享。新建配置时可能没有备份。
2. **写入后不亮。** 核对是否在本机执行、`ai-light` 是否启用、脚本路径是否仍有效。应用更新后会刷新已有的 `~/.ailight/antigravity-adapter/cli.mjs`。若 Node 路径发生变化，请点「更新配置」，然后重新打开客户端。使用自定义 `AILIGHT_HOME` 时，桌面端与运行 Hook 的进程需指向同一目录。
3. **软件变了但灯牌没变。** 查看「设备」是否仍在线，检查主题与静音设置，单独试听。故障反馈只需系统和客户端版本、接入类型、主题、事件名、终止原因枚举、`fullyIdle`、预期和实际的状态顺序及时间。不要提交原始 JSON、截图中的项目内容、完整日志、设备序列号、会话 ID、令牌、`runtime.json` 或备份。
4. **断开。** 在 AI-Light「接入」中选择 Google Antigravity 的「断开」。只有带完整托管命令标记的处理器会被移除，包括与其他处理器共享匹配组的情况。重新打开客户端并确认其他 Hook 仍在。应用的私有缓存与备份可以保留。
5. **回退。** 先断开上述接入，再退出 AI-Light，安装 [v0.6.0](https://github.com/LeonDevLifeLog/ai-light/releases/tag/v0.6.0) 同平台版本。保留用户主题、记忆设备和其他工具配置。如果已先卸载或保护检查拒绝自动断开，先按下方说明停用自己的处理器。不要用整份旧备份覆盖现有配置，以免丢掉后来新增的内容。

### 自动断开受阻时只停用 AI-Light

即使最初连接成功，后来加入的第三方属性也可能触发保护，例如 `1.0`、指数写法或顺序会改变的数字键。

1. 关闭正在执行任务的本机客户端。先将**当前** `~/.gemini/config/hooks.json` 按原始字节复制到自己的安全目录。使用保留编码和原文的纯文本编辑器，关闭自动格式化。不要用会把整份 JSON 重新序列化的工具。
2. 只检查顶层名为 `ai-light` 的定义。检查 `PreInvocation` 和 `Stop` 的直接处理器，以及 `PreToolUse`、`PostToolUse` 下 `matcher` 为 `ask_question` 的 `hooks` 数组。共四个命令，路径和参数必须同时匹配。macOS 或 Linux 的示意如下，实际使用已选 Node 和用户目录的绝对路径。

   ```text
   '/path/to/node' '/path/to/.ailight/antigravity-adapter/cli.mjs' 'hook' 'antigravity' '--managed-by' 'ai-light' '--schema' '1'
   ```

   Windows 使用 `powershell.exe -NoLogo -NoProfile -NonInteractive -EncodedCommand`。只在本地将其末尾的 Base64 按 UTF-16LE 解码为文本，对照相同的脚本路径和连续参数。不要执行解码内容或把命令发到在线解码站点。
3. 如果定义中只有已确认属于 AI-Light 的处理器，保留其余内容，仅在该定义内将 `enabled` 改为 `false`，缺少该字段时添加一次。若同一定义或匹配组还有其他人的处理器，**不要停用整个定义**。只把核实到的 AI-Light 命令对象移出活动配置，保持其余命令顺序和停用设置。无法确认归属、键名冲突或编码损坏时停止手动修改，请配置维护者核对。
4. 对比刚保存的原文副本，确认其他内容未改变，再重新打开客户端检查其余 Hook。确认 AI-Light 的命令不再运行后再回退桌面版本。

## 验证范围

开发时在 macOS arm64 隔离环境核验了 Google 签名和 CLI 1.6.7 版本。本地源码检查使用 Node.js 26，托管构建使用 Node.js 24，最低版本 Node.js 20 未实跑。无登录环境在模型执行前要求认证。自动测试使用按官方协议构造的脱敏事件，分别覆盖接入命令到本机 HTTP 以及 Hook Server 到主题场景队列。登录后的真实三端回合、组织策略和实体 USB／蓝牙灯效仍需按上表实测。
