# AI-Light 交互组件契约（UI Interaction Spec）

| 项目 | 内容 |
|---|---|
| 文档版本 | V1.53 |
| 文档状态 | 生效。含 Google Antigravity 接入（2026-12-31） |
| 范围 | L5 展示层**组件级**行为契约（中粒度） |
| 上游 | [ui-design.md](./ui-design.md) / [ui-interactions.md](./ui-interactions.md) / [ipc-contract.md](./ipc-contract.md) / [theme-format.md](./theme-format.md) / 蓝牙硬件 V0.4 |
| 下游 | `ui-ux-pro-max` 技能 / 前端组件开发 |
| 配套原型 | [docs/design/ui-preview.html](../design/ui-preview.html) |
| 颗粒度 | L4 组件层 + L5 关键控件 + 联动矩阵 + 失败路径 |
| 不包含 | 代码实现 / CSS / 视觉细节（见 ui-design.md）/ 协议字段细节 |

> 本文是 L5 展示层的**组件视角契约**——和 [ui-interactions.md](./ui-interactions.md)（流程视角）互补。
> 任何组件调整先更新本文，再用 `ui-ux-pro-max` 技能或人工实现。

---

## 目录

- [§1 文档约定](#1-文档约定)
- [§2 组件金字塔（6 层）](#2-组件金字塔6-层)
- [§3 全局联动矩阵](#3-全局联动矩阵)
- [§4 失败路径矩阵](#4-失败路径矩阵)
- [§5 核心状态机](#5-核心状态机)
- [§6 L2 页面层组件](#6-l2-页面层组件)
- [§7 L3 区域层组件](#7-l3-区域层组件)
- [§8 L4 通用组件库](#8-l4-通用组件库)
- [§9 组件生命周期与资源清理](#9-组件生命周期与资源清理)
- [§10 变更日志](#10-变更日志)

---

## 1. 文档约定

### 1.1 命名约定

| 类别 | 命名法 | 示例 |
|---|---|---|
| 触发器（来自外部 / 用户） | `on{Event}` / `on{Action}` | `onBusinessStateChanged` / `onClickConnect` / `onSliderChange` |
| 副作用（前端发起） | `invoke{Command}` / `emit{Event}` | `invokeConnectDevice` / `emitToastError` |
| 视觉态枚举 | 小写连字符 | `default / hover / focus / active / disabled / loading / error / empty` |
| 状态机迁移 | `[From] --(条件)--> [To]` | `[Disconnected] --(scan+connect)--> [Connecting]` |
| 数据流方向 | `Rust → UI` / `UI → Rust` / `User → UI` | — |
| 字段引用 | 反引号包裹 | `businessState`、`theme.name`、`device.batteryPercent` |

### 1.2 视觉态全集（8 态）

所有可交互组件必须支持以下 8 态的语义定义，具体视觉由 [ui-design.md §10](./ui-design.md) 设计代币落地：

| 态 | 触发条件 | 语义 |
|---|---|---|
| `default` | 初始 / 数据就绪 | 常规可交互外观 |
| `hover` | 鼠标悬停 / 触控长按 | 提示"可交互"，轻微视觉提升 |
| `focus` | Tab 聚焦 / 编程聚焦 | 提示"键盘当前位置"，焦点环可见 |
| `active` | 鼠标按下 / 触发中 | 提示"正在响应"，按下反馈 |
| `disabled` | 不可用 | 不响应输入；视觉灰显 |
| `loading` | 异步进行中 | 占位骨架 / spinner；屏蔽重复触发 |
| `error` | 校验失败 / 操作失败 | 错误色边框 + 错误提示；抖动反馈 |
| `empty` | 无数据 | 主操作按钮 + 引导文案 |

### 1.3 联动表模板

本文档所有联动表采用统一 4 列模板：

| Source Event | 目标组件 | 同步字段 | 同步方式 |
|---|---|---|---|

- **Source Event**：触发源（Rust event / 用户操作 / 内部事件）
- **目标组件**：受影响的组件 ID
- **同步字段**：哪些 props/state 被刷新
- **同步方式**：`full`（全量替换） / `patch`（局部合并） / `append`（追加）/ `remove`（移除）/ `toggle`（切换布尔）

### 1.4 组件详表统一子节模板

每个 L2~L4 组件使用以下 6 子节结构：

```
A.x.1 用途
A.x.2 对外契约（Props / Emits / Invokes）
A.x.3 视觉态全集
A.x.4 联动矩阵
A.x.5 边界条件（空 / 错 / 载 / 中断）
A.x.6 无障碍（键盘 / ARIA / reduced-motion / 色盲）
```

---

## 2. 组件金字塔（6 层）

```
L1 业务域        5 个一级导航项（状态 / 设备 / 接入 / 主题 / 试听）+ 设置入口
  ↓
L2 页面层        6 个 page-section（dashboard / devices / integrations / themes / preview / settings）
  ↓
L3 区域层        每页面内的功能区块（e.g. Dashboard = StatusHero + DeviceCard + ThemeCard）
  ↓
L4 组件层        可复用 UI 组件（LightDot / TrafficBadge / DeviceCard / StateTab / MotionPresetCard / Switch ...）
  ↓
L5 控件层        子控件（color picker / slider / select / chip / tag / button ...）
  ↓
L6 状态层        每个 L4/L5 组件的 8 个视觉态
```

### 2.1 L1 业务域清单

| 路径 | 业务目标 | 一句话描述 |
|---|---|---|
| `/` | 状态总览 | "我现在啥状态？" |
| `/devices` | 设备管理 | "我连了啥灯牌？" |
| `/integrations` | 接入外部工具 | "AI 工具咋把状态告诉我？" |
| `/themes` | 主题中心 | "灯效咋变？" |
| `/preview` | 试听 | "手动试试灯效对不对" |
| `/settings` | 设置 | "调一调偏好" |

### 2.2 L2 → L3 映射

| L2 页面 | L3 区域组件 | 数量 |
|---|---|---|
| Dashboard | `StatusHero` / `DeviceCard` / `ThemeCard` | 3 |
| Devices | `ScanProgress` / `ScanResultList` / `DeviceDetailCard` / `FaultAlert` | 4 |
| Integrations | `IntegrationCard` × 6 / `HelpFooter` | 7 |
| Themes | `ThemeGrid` / `ThemeDetailPanel` / `ImportThemeDialog` / `DeleteThemeDialog` / `ThemeEditorDialog` | 5 |
| Preview | `StandardStateButtonGroup` / `CustomStateInput` / `CustomStateQuickList` / `ResetOutputsButton` | 4 |
| Settings | `SettingGroup` × N（外观 / 设备 / 主题 / 系统） | 4 |

---

## 3. 全局联动矩阵

> 核心交付物之一：列出每个 Rust event 推送到前端后，哪些组件 / 哪些字段被同步。

### 3.1 业务状态层（`business-state-changed`）

| Source Event | 目标组件 | 同步字段 | 同步方式 |
|---|---|---|---|
| `business-state-changed` | `StatusHero.SceneLightPreview` | `currentState` → 当前主题 SCENE | patch |
| `business-state-changed` | `StatusHero.stateName` | `state.text` / `state.color` | patch |
| `business-state-changed` | `StatusHero.stateSubtitle` | `state.subtitle` | patch |
| `business-state-changed` | `Dashboard.DeviceCard.realtimeTag` | `source` / `sinceTs` | patch |
| `business-state-changed` | `Preview.previewTag` | `currentState` | patch |
| `business-state-changed` | `ThemeEditor.editorPreviewState` | `editingState`（仅当用户当前未编辑） | patch |
| `business-state-changed` | 托盘菜单文字 | `currentState` | patch |

**Payload**（[ipc-contract.md §5](./ipc-contract.md)）：
```typescript
{ state: BusinessState, source: string|null, session: string|null, sinceTs: number, theme: string }
```

### 3.2 设备连接层（`device-connection-changed`）

| Source Event | 目标组件 | 同步字段 | 同步方式 |
|---|---|---|---|
| `device-connection-changed` | `Dashboard.DeviceCard` | 完整设备快照，含 `transport`、`address`、`usbUid`、`usbFaultFlags`、`connected`、`reconnecting` 和 `waitingForDevice` | full |
| `device-connection-changed` | `Sidebar.statusDot` | `connected` | patch |
| `device-connection-changed` | `Devices.ScanResultList` | 对应卡片的 `state` 字段 | patch |
| `config-changed` / 初始化 config | `Devices.ManagedDeviceCard` | `rememberedDevice` 身份与是否展示 | full |
| `device-connection-changed` | `ThemeEditor.previewSceneButton` | `disabled = !connected` | patch |
| `device-connection-changed` | `Preview.devicePreviewAction` | `disabled = !connected` | patch |

**Payload**：
```typescript
type DeviceConnectionEvent = DeviceSnapshot & { reason?: string }
```

> 连接成功、链路断连、重连放弃、启动长期等待、主动断开和忘记设备均推送事件。`reason` 值域为 `link_lost` / `reconnect_failed` / `startup_waiting` / `manual_disconnect` / `forgotten`。

### 3.3 设备电源层（`device-power-changed`）

| Source Event | 目标组件 | 同步字段 | 同步方式 |
|---|---|---|---|
| `device-power-changed` | `DeviceCard.batteryBlock` | `capabilityBits` / `batteryMv` / `batteryPercent` / `powerFlags` / `powerSource` / `chargeState` | patch |
| `device-power-changed` | `DeviceCard.lowBatteryBadge` | `batteryPercent < 20` → 显示 | toggle |
| `device-power-changed` | `DeviceCard.chargingIcon` | `chargeState == CHARGING` | toggle |
| `device-power-changed` | 全局 Toast | `batteryPercent < 10` → "电量过低警告" | emit |

**Payload**：
```typescript
{ capabilityBits: number|null, batteryMv: number|null, batteryPercent: number|null, powerSource: number|null, chargeState: number|null, powerFlags: number|null }
```

> ✅ 实现状态：握手 GET_POWER_STATUS 与运行期 POWER_CHANGED 均已 emit（无电池能力设备不发）。

### 3.4 设备故障层（`device-fault`）

| Source Event | 目标组件 | 同步字段 | 同步方式 |
|---|---|---|---|
| `device-fault` | `Devices.FaultAlert` | 蓝牙 `source` / `code` / `context`；USB `usbUid` / `faultFlags` | patch |
| `device-fault` | 全局 Toast | 蓝牙 `code`；USB `raised` 的故障说明 | emit |

**Payload**：
```typescript
type DeviceFault =
    { source: number; code: number; context: number }
  | { usbUid: string; faultFlags: number; raised: number }
```

蓝牙接收 `FAULT_EVENT`。USB 首次连接和运行中均读取故障位，告警只跟随当前 `usbUid`。故障位归零或连接解除时清除告警。`raised` 非零才为 USB 显示 Toast。见 KAD-23。

### 3.5 主题层（`theme-changed`）

| Source Event | 目标组件 | 同步字段 | 同步方式 |
|---|---|---|---|
| `theme-changed` | `Dashboard.ThemeCard` | `activeTheme.name` / 缩略灯条 | patch |
| `theme-changed` | `Themes.ThemeGrid` | 当前激活主题卡的外发光 + `当前使用` tag | patch |
| `theme-changed` | `ThemeEditor.meta` | `editingTheme.name` | patch |
| `theme-changed` | 托盘菜单文字 | `当前主题：<name>` | patch |
| `theme-changed` | `Preview.currentThemeLabel` | `<themeName>` | patch |

**Payload**：
```typescript
{ name: string }
```

### 3.6 配置层（`update_config` 成功后，前端响应）

| 配置变更 | 目标组件 | 同步字段 | 同步方式 |
|---|---|---|---|
| `badgeOrientation: 'horizontal'\|'vertical'` | `SceneLightPreview.orientation` | — | patch |
| `badgeOrientation` 变更 | `Sidebar.trayMenu` 单选 | — | patch |
| `autostart` 变更 | `Settings.autostartSwitch` | — | patch（先 OS 后 config，失败 `AUTOSTART_FAILED` 回滚） |
| `themeMode` 变更 | `html[data-theme]` + `Settings.themeModeCards` 选中卡片 | — | patch（亮/暗/跟随系统；system 实时响应 `prefers-color-scheme`） |
| `config-changed`（Rust 事件） | 全组件 | `config.badgeOrientation` / `themeMode` 等完整 Config | full sync |

> `portPreference` 热重启历史实现见 KAD-10，现由 KAD-11 取代为自动端口发现且不开放用户修改；`autostart` 真实切换已实装（KAD-09）。
>
> ✅ 实现状态：`update_config`（设置页与托盘徽章朝向共用）成功后 emit `config-changed`，前端订阅整包同步。

### 3.7 蓝牙主动事件（来自协议 V0.4 §11）

| Source Event | 目标组件 | 同步字段 | 同步方式 |
|---|---|---|---|
| `DEVICE_READY (0xE0)` | `DeviceCard` | 显示 `fw_version` / `hardware_variant` | patch |
| `POWER_CHANGED (0xE2)` | `DeviceCard.batteryBlock` | 同 3.3 | patch |
| `BUTTON_EVENT (0xE3)` | `DeviceCard` 按键记录 | `event` / `duration_ms`（V2 显示） | append |
| `FAULT_EVENT (0xEF)` | 同 3.4 | — | — |

> ✅ 实现状态：四个协议主动事件均已接线（DEVICE_READY 用于握手；POWER_CHANGED / FAULT_EVENT 已 emit；BUTTON_EVENT 当前仅记录日志，V2 展示）。

### 3.8 初始化流程（一次性）

```
窗口挂载 → invokeGetAppState → 全量快照填充所有组件
         → subscribe all events → 进入增量更新
```

**快照字段**（[ipc-contract.md §2.1](./ipc-contract.md)）：
- `service` → Sidebar 端口 / 版本号
- `device` → DeviceCard 全字段
- `business` → StatusHero / 主题卡
- `themes` → ThemeGrid 全量列表
- `activeTheme` → ThemeGrid 高亮 + 编辑器初始值

---

## 4. 失败路径矩阵

> 核心交付物之二：覆盖 ipc-contract §4 + 蓝牙 V0.4 §3.6 全部错误码到 UI 反馈。

### 4.1 ipc-contract 错误码 → UI 反馈

| 错误码 | 触发场景 | UI 反馈 | 用户操作 |
|---|---|---|---|
| `NOT_FOUND` | 主题名不存在或设备已拔出 | Toast `<对象> 不存在` | 重试 / 返回 |
| `THEME_INVALID` | 导入 / 编辑主题校验失败 | Dialog "主题校验失败" + `<details>`（缺失字段 / 非法值 / SCENE 引用缺失） | 修改 / 取消 |
| `CONFLICT` | 导入主题与内置同名或 USB 会话被占用 | 显示重名提示或设备占用 Toast | 重命名主题，或断开原控制端后重试 |
| `THEME_BUILTIN` | 尝试导出或删除内置主题 | Toast / Dialog "内置主题不可导出或删除" | 关闭 |
| `BAD_REQUEST` | 参数非法，或场景超出 USB 设备能力 | 显示无效参数或场景字段 | 修正输入 |
| `DEVICE_NOT_CONNECTED` | 试听或读回时所需设备未连接 | 显示连接提示 | 跳转 `/devices` |
| `DEVICE_DISCONNECT_FAILED` | 主动断开失败 | Toast "无法断开设备：`<reason>`" | 检查设备后重试 |
| `AUTOSTART_FAILED` | OS 登录项切换失败 | Toast "开机自启设置失败：`<reason>`"；Switch 回滚 | 检查系统权限后重试 |
| `ADAPTER_NOT_FOUND` | Adapter 不可执行 | 连接前进入安装确认。断开失败时显示原因 Toast | 检查运行环境后重试 |
| `ADAPTER_COMMAND_FAILED` / `ADAPTER_INVALID_OUTPUT` | Adapter 管理命令失败或返回无效数据 | 连接或断开失败时显示原因 Toast | 查看错误详情后重试 |
| `ADAPTER_INSTALL_FAILED` | npm 全局安装失败 | Toast「安装失败」并显示原因 | 检查 npm 后重试 |
| `NODE_NOT_FOUND` / `NODE_INCOMPATIBLE` | 工具链解析未发现 Node 或版本低于 20 | Integrations 运行环境恢复卡内联展示（非仅 Toast） | 安装 Node 20+ / [选择 Node] / [重新检测] |
| `NPM_NOT_FOUND` | 已发现 Node，但无 npm 候选能通过真实命令验证 | 运行环境恢复卡内联展示失败候选及原因 | [选择 npm] / 修复 npm 安装 |
| `TOOLCHAIN_OVERRIDE_INVALID` | 手动路径不存在或验证失败 | 内联保留所选路径错误 + 强制复验后的状态 | 重新选择 / [恢复自动检测] |
| `TOOLCHAIN_AMBIGUOUS` / `TOOLCHAIN_PERMISSION_DENIED` | 多组候选无法决策 / 权限不足 | 运行环境恢复卡内联展示 | 用户选择一组工具 / 调整权限 |
| `TOOLCHAIN_STORE_INVALID` | `toolchain.json` 损坏、非法或 schema 不兼容 | danger tag「环境配置需要重建」+ 原文件只读保护 | [重建配置并检测] |
| `ADAPTER_UPDATE_FAILED` | 主动检查 registry 或精确版本升级失败 | Settings 外部运行环境内保留原版本信息 + error Toast | 检查网络/registry 后重试 |
| `UPDATE_CHECK_FAILED` | 应用更新源均不可用或返回无效数据 | 启动检查静默，主动检查显示「暂时无法检查更新」 | 稍后重试 |
| `EXECUTABLE_TIMEOUT` | 候选验证或 Adapter 命令超时 | Toast "执行超时" + 恢复卡 [查看详情] | 选择其他路径 / 重试 |
| `INTERNAL` | Rust 侧异常（含 BLE 下发失败） | 工具链检测异常内联显示「检测失败」；其他场景 Toast "服务异常，请查看日志" | 工具链 [重新检测] / [复制诊断信息]；其他场景打开日志目录 |

### 4.2 蓝牙协议 result code → UI 反馈（V0.4 §3.6）

| Result code | 触发场景 | UI 反馈 |
|---|---|---|
| `0x00 OK` | 正常 | （silent） |
| `0x01 INVALID_LENGTH` | 帧数据区长度错 | 日志（不弹 UI） |
| `0x02 INVALID_PARAMETER` | SCENE 参数非法 | Toast "灯效参数非法：`<field>`" |
| `0x03 UNSUPPORTED_COMMAND` | 命令字未定义 | 日志（不弹 UI） |
| `0x04 BUSY` | 设备暂时忙 | Toast "设备忙，请稍后" |
| `0x05 INVALID_STATE` | 当前状态不允许 | Toast "设备当前不允许此操作" |
| `0x06 VERSION_MISMATCH` | 协议版本字节 ≠ 0x04 | Toast "设备协议版本不兼容，请升级固件" + 断开 |
| `0x07 NOT_READY` | 外设 / CCC 未就绪 | Toast "设备未就绪" |
| `0x09 LOW_BATTERY` | 低电量保护拒绝 | Toast "电量过低，灯效已停止" + 设备卡 lowBatteryBadge 高亮 |
| `0x0A INTERNAL_ERROR` | 设备内部异常 | Toast "设备内部异常" + device-fault 同步推送 |
| `0x0B NOT_SUPPORTED` | 无电池版调 POWER_OFF 等 | Toast "设备不支持此操作" |

### 4.3 蓝牙连接握手各阶段失败（V0.4 §5）

| 阶段 | 后端动作 | 失败 UI 反馈 |
|---|---|---|
| 1. BLE 连接 | `btleplug.connect` | Toast "连接失败：`<reason>`"（超时 / 权限被拒 / 距离过远） |
| 2. DIS 读取 | 协议定义 `read DIS 0x2A26`，当前固件版本经阶段 5 获取 | — |
| 3. CCC 使能 | `subscribe TX CCC` | Toast "无法使能通知通道" + 断开 |
| 4. DEVICE_READY | 等设备主动事件 | 超时 3s → Toast "设备无应答" + 断开 |
| 5. GET_DEVICE_INFO | `0x02` | Toast "读取设备信息失败" + 断开 |
| 6. GET_CAPABILITIES | `0x04` | Toast "读取设备能力失败" + 断开 |
| 7. BAS 订阅（条件） | 协议定义 `subscribe BAS 0x2A19/0x2BED`，当前电量经阶段 8 及运行期事件获取 | — |
| 8. GET_POWER_STATUS（按能力位） | `0x50` | 读写或解析异常走连接失败。设备返回非 OK 时记录日志，继续连接 |

客户端已实现阶段 1、3～6 和 8。手动连接握手失败由 `connect_device` 返回错误，前端结束连接中状态并显示失败 Toast。启动时连接失败进入 §4.4.1 的恢复流程。

### 4.3.1 USB HID 连接与状态读回

- 设备枚举、信息校验和 `OPEN_SESSION` 期间显示「正在连接」。收到匹配应答并完成状态读回后显示「连接正常」。手动连接失败显示错误原因。
- 运行中 USB 会话失效后进入重连，按同一 UID 建立新会话。快速尝试耗尽后显示「等待设备上线」。见 KAD-22。
- [读取硬件状态] 失败时在设备卡显示原因。成功时显示固件报告的场景状态、三灯 RGB、蜂鸣状态、剩余租期和故障。蜂鸣播放时显示当前频率和驱动强度。

### 4.4 蓝牙断连与宽限期（V0.4 §13）

| 时间窗口 | 设备侧行为 | UI 反馈 |
|---|---|---|
| 断开瞬间 | 当前 SCENE 继续运行 | Toast "设备已断开" + 设备卡 `Reconnecting` 态 |
| 0~60s | 等重连 | Toast "重连中..."（可关闭） |
| 60s 内重连成功 | 无感恢复 | Toast "设备已重新连接" + 设备卡恢复 |
| 60s 超时 | 设备自动 RESET_OUTPUTS | Toast "设备已离线，请手动重连" + 设备卡 `Disconnected` + [去连接] 按钮高亮 |
| 重连失败 N 次 | 退避后停止 | Toast "重连失败，请检查设备" + 设备卡保持 `Disconnected` |

> ✅ 实现状态：断连监听与客户端退避重连（5 次，约 75s 窗口，期间已手动连接则放弃）已实现；前端 `Reconnecting` 视觉态（Devices 页重连中卡 + Dashboard 摘要）与断连/重连 Toast 已实装（2026-08-21）。

### 4.4.1 启动期长期恢复（ADR-0007）

```text
StartupInitialConnect
  ├─ success → Connected
  └─ failure → FastRecovery(5 次)
                    ├─ success → Connected
                    └─ exhausted → WaitingForDevice(60～75s 循环)
                                         ├─ success → Connected
                                         └─ generation changed → Cancelled
```

- `WaitingForDevice` 由 Rust 快照字段 `waitingForDevice` 表达，与 `reconnecting` 互斥。
- 进入该阶段时 emit `reason:"startup_waiting"`。USB 运行中重连也可进入该阶段。后续重试失败记录日志。
- 快照初始化可恢复前端错过的阶段变化，不依赖页面持续存活。

### 4.5 主题相关失败路径

| 场景 | UI 反馈 |
|---|---|
| 导入文件 > 1MB | Dialog "文件过大（>1MB）" |
| 导入文件非 `.ailight-theme.json` 扩展名 | 文件选择器过滤（前置拦截） |
| JSON 解析失败 | Dialog "JSON 解析失败：第 X 行 Y 列 `<reason>`" |
| 顶层多键 / 缺键（theme / scenes / states） | Dialog "校验失败：缺少/多余键 `<key>`" |
| SCENE 引用不存在 | Dialog "校验失败：states[`<state>`].scene 引用 `<scene>` 不存在" |
| 字段非法（如 brightness=101、duration_ms=0） | Dialog "校验失败：`<field>` 值非法：`<value>`" |
| 编辑保存失败（写文件失败） | Toast "保存失败：`<reason>`" + 编辑器保留输入 |
| 导出内置主题 | Toast "内置主题不可导出"（UI 不展示入口，Rust 返回 `THEME_BUILTIN`） |
| 导出用户主题读取 / 校验 / 写入失败 | Toast "主题导出失败：`<reason>`"；取消系统保存窗口静默结束 |
| 主题切换校验失败 | Toast "主题 'X' 校验失败" + 不切换 + 保留当前主题 |

### 4.6 启动期 / 进程级失败

| 场景 | UI 反馈 |
|---|---|
| `hook_server` 未启动（端口占用） | 启动时 Toast "hook 服务启动失败：端口被占用"；UI 不感知后续 hook 事件 |
| 启动期 no reactor panic（ADR-0003） | 进程退出 + 系统对话框 "服务启动异常，请查看日志" |
| `config.json` 缺失 / 非法 | 启动时使用默认值 + 日志；UI 不弹错 |

---

## 5. 核心状态机

### 5.1 窗口可见性（[ui-design.md §7.1](./ui-design.md)）

```
[Hidden]   --(托盘"显示窗口")-->     [Visible]
[Visible]  --(用户点 X)-->            [Hidden]    // 关窗 = 隐藏
[任意]     --(托盘"退出")-->         [Terminating]
[Visible]  --(单实例新启动)-->        [Visible]   // 聚焦
```

> ✅ 实现状态：托盘「显示窗口」/「退出」、关窗 = 隐藏、单实例聚焦均已在 Rust 侧落地（`src-tauri/src/tray.rs` + `on_window_event`）。

### 5.2 设备生命周期

```
                   ┌──────────────┐
                   │Disconnected  │ ← 初始态 / 60s 超时 / 主动断开
                   └──────�───────┘
                          │ invoke connect_device(addr)
                          ▼
                   ┌──────────────┐
                   │ Connecting   │ 进入蓝牙或 USB 握手
                   └──────┬───────┘
              握手失败 ↓  ↓ 成功
              ┌────────┘  └────────┐
              ▼                    ▼
       [Disconnected]       ┌──────────────┐
                            │ Connected    │ ← 设备就绪
                            └──────┬───────┘
                          链路异常 ↓
                                   ▼
                            ┌──────────────┐
                            │Reconnecting  │ 退避重连 N 次
                            └──────�───────┘
                          成功 ↓   ↓ 失败 N 次
                              ▼   ▼
                       [Connected] [Disconnected]
```

**UI 反馈映射**：

| 状态 | DeviceCard 视觉 | Tag | 可点击操作 |
|---|---|---|---|
| `Disconnected`（无记忆） | 占位卡 + 虚线边框 | "未连接"（灰） | [去连接]（跳转 /devices） |
| `Disconnected`（已记住） | Devices 页常驻完整身份卡，实时字段为 `—` | "未连接"（灰） | [重新连接] / [忘记设备] |
| `Connecting` | spinner + "连接中..." | "连接中"（warn） | 禁用 |
| `Connected` | 完整字段 | "已连接"（accent） | [断开连接] / [忘记设备] |
| `Reconnecting` | 常驻身份卡 + spinner | "重连中"（warn） | [停止重连] / [忘记设备] |
| `WaitingForDevice`（§4.4.1） | 常驻身份卡 | "等待设备上线" | [停止等待] / [忘记设备] |

> ✅ 实现状态：`Connected ↔ Disconnected` 双向已实现；记忆状态与连接状态独立，已记住设备在离线时仍保留恢复卡；`Reconnecting` 支持停止重连或忘记设备；连接代次使旧重连任务在主动操作后失效。

### 5.3 业务状态

最新的非幂等状态事件接管灯效，驻留时长由主题配置。 [ADR-0005](../decisions/ADR-0005-最近活动唯一仲裁策略.md) · [KAD-21](./architecture.md#kad-21-回合完成提示到期后进入等待)

```
[任意]
    --(任意来源的非幂等状态事件)--> [新状态]
[SUCCESS]
    --(hold_ms 到期)--> [WAITING]
[其他设置了驻留截止时间的状态]
    --(hold_ms 到期)--> [IDLE]
[任意]
    --(reset_outputs)--> [IDLE]
```

状态切换通过 `business-state-changed` 同步到 SceneLightPreview、StatusHero 和托盘（§3.1）。

Rust 管理驻留计时，并将到期后的场景通过同一出站队列下发给设备。`SUCCESS` 到期时保留来源和会话，进入持续等待。新输入进入 `WORKING`。有会话关闭事件的客户端可回到 `IDLE`。Antigravity 没有独立关闭事件。只有调用序号为数字 `0` 才可跨会话接管，其他调用只延续当前会话或在无主时开始工作。配对回调只更新当前来源和会话。相同 ID 跨轮迟到的结束无法可靠区分（KAD-25）。新状态接管后，旧的驻留计时随即失效。

### 5.4 主题编辑器模式

```
[Closed] --(点 [以此主题创建])--> [Open, quick, WORKING]
[Open, quick] --(切 workbench)--> [Open, workbench, WORKING]   // 精确字段展开
[Open, workbench] --(切 quick)--> [Open, quick, WORKING]       // 精确字段隐藏
[Open, 任何模式] --(切 state-tab)--> [Open, 相同模式, 新 state] // 数据保留
[Open, 任何模式] --(点 取消/Esc)--> [Closed]                  // 丢弃修改
[Open, 任何模式] --(点 保存)--> [Closed, 写文件]               // 校验 + 持久化
[Open, 任何模式] --(点 另存为)--> [Closed + 命名 Dialog]       // 同上
```

**关键不变量**：
- 模式切换**不丢**用户已填数据（数据在 `STATE_DATA` 对象中保留）
- `editingState` 切换**不丢**当前模式的字段
- 标准 5 态不可删除；允许创建和删除自定义状态
- 用户界面不以“相位”为主要标签，使用“灯光顺序 / 出场时间”
- 取消、右上角关闭或 Esc 时存在未保存修改 → 主编辑器切换为应用内确认 Dialog；[继续编辑] 恢复编辑器，[放弃修改] 才关闭，禁止依赖原生 `window.confirm`
- [逐灯精确调整] 位于基础编辑内容末尾，以 `aria-expanded` 控制紧邻其后的精确字段；展开态不得使用主操作色
- [借用主题效果] 为完整 accordion：标题/说明全宽触发，展开后按“来源主题 + 来源状态”与“覆盖目标 + 借用此效果”两行排列
- 右侧预览标题持续显示当前 `editingState` 的中文名，状态切换时同步 patch

---

## 6. L2 页面层组件

> 本章开始按统一子节模板（§1.4）逐个描述 L2 页面层组件。

### 6.1 `Sidebar`

**6.1.1 用途**
主窗口左侧固定 220px 宽侧边栏，提供 5 项一级导航 + 设置入口；底部默认展示连接状态，版本号与端口位于「高级信息」折叠项。

**6.1.2 对外契约**

| 类别 | 项 | 说明 |
|---|---|---|
| Props | `currentRoute` | string，当前激活路由 |
| Props | `serviceVersion` | string |
| Props | `servicePort` | number |
| Props | `deviceConnected` | boolean |
| Emit | `onNavigate(route)` | 用户点击导航项 |
| 订阅 | `device-connection-changed` | 更新底部状态点 |
| 订阅 | `business-state-changed` | （V2：托盘菜单显示当前状态；P1 仅 sidebar 底部状态点） |

**6.1.3 视觉态全集**

| 态 | 触发条件 | 视觉 | 可交互 |
|---|---|---|---|
| `default` | 未激活导航项 | fg-2 / fg-3 图标 | hover → fg + bg 微亮 |
| `active` | `currentRoute == item.route` | accent / accent-soft / accent 图标 | 同 hover |
| `disabled` | (none) | — | — |

**6.1.4 联动矩阵**

| Source Event | 字段 | 同步方式 |
|---|---|---|
| `device-connection-changed` | `Sidebar.statusDot.color` | patch |
| Dark OLED（P1 固定） | (none) | — |
| 用户点击 nav-item | `currentRoute` | full |

**6.1.5 边界条件**
- 启动时 `serviceVersion = "0.0.0"` / `servicePort = 0`：显示 `--` 占位
- 端口 0：表示 hook 服务启动失败；底部红点提示
- 「高级信息」使用原生 `<details>/<summary>`，默认收起

**6.1.6 无障碍**
- 导航项 = `<a>` + `aria-current="page"`
- Tab 顺序 = 视觉顺序
- Esc 在导航项聚焦时无操作

---

### 6.2 `StatusHero`

**6.2.1 用途**
Dashboard 顶部大卡：当前主题三灯实时模拟 + 状态名（大号 32px）+ 副标题（一行中文）。

**6.2.2 对外契约**

| 类别 | 项 | 说明 |
|---|---|---|
| Props | `currentState` | `BusinessState`（IDLE/WORKING/WAITING/SUCCESS/ERROR/自定义） |
| 数据 | `activeTheme` | 读取完整主题并解析当前状态映射与 SCENE |
| Props | `sinceTs` | number（毫秒时间戳） |
| 订阅 | `business-state-changed` | 全部字段 |
| 订阅 | `theme-changed` | 重新读取当前主题 |

**6.2.3 视觉态全集**

| 态 | 触发条件 | 视觉 | 可交互 |
|---|---|---|---|
| `default` | 任意状态 | 3 灯按当前主题 SCENE 的曲线、周期、相位与亮度运行 | 无 |
| `finite-ended` | `repeat > 0` 且周期用尽 | 固定在 `end_level` 对应的 OFF / LOW / HIGH | 无 |
| `disconnected` | 设备未连接 | 软件模拟保持运行；设备连接状态由 DeviceCard 独立表达 | 无 |
| `reduced-motion` | 系统偏好 | 停止逐帧动画，展示目标静态帧 | 无 |

**6.2.4 联动矩阵**

| Source Event | 字段 | 同步方式 |
|---|---|---|
| `business-state-changed` | `currentState` | patch |
| `theme-changed` | `activeTheme` / SCENE | full |

**6.2.5 边界条件**
- 模拟灯优先使用当前状态映射。缺少映射时使用 `IDLE`，两者均无映射时显示全灭。 [主题格式 §5](./theme-format.md)
- 自定义状态名长度 > 16 字符 → 截断 + tooltip
- 模拟灯按 `transition_ms` 从当前 RGB 线性过渡到新轨道，并沿用 Rust 的 `business-state-changed` 事件展示 `hold_ms` 到期后的状态。
- 灯轨模拟字段为 `curve / low / high / brightness / period_ms / phase_deg / duty_percent / repeat / end_level`；声音不播放

**6.2.6 无障碍**
- 状态名 = `<h1>` + `aria-live="polite"`（业务状态变化时朗读）
- 红绿灯组 = `role="status"` + `aria-label="当前状态：<state>"`
- `prefers-reduced-motion: reduce` 时关闭呼吸/闪烁

---

### 6.3 `DeviceCard`

**6.3.1 用途**
Dashboard 与 Devices 页共用：Dashboard 展示当前连接摘要；Devices 页分别展示由 `rememberedDevice` 驱动的「我的设备」卡与当前扫描结果。记忆状态不等于连接状态。

**6.3.2 对外契约**

| 类别 | 项 | 说明 |
|---|---|---|
| Props | `device` | `AppState.device`（见 [ipc-contract.md §2.1](./ipc-contract.md)） |
| Props | `mode` | `'dashboard' \| 'scan-result' \| 'detail'` |
| Props | `connected` | boolean |
| Props | `rememberedDevice` | Devices 页的持久身份；非 null 时卡片常驻 |
| Emit | `onClickConnect(device)` | 使用蓝牙地址或 USB UID |
| 订阅 | `device-connection-changed` | 完整设备快照，含当前连接类型 |
| 订阅 | `device-power-changed` | `capabilityBits` / `batteryMv` / `batteryPercent` / `powerFlags` / `powerSource` / `chargeState` |
| 订阅 | `device-fault` | 设备页告警数据见 §3.4 |

**6.3.3 视觉态全集**

| 态 | 触发条件 | 视觉 | 可交互 |
|---|---|---|---|
| `disconnected` | `!connected && !rememberedDevice` | 占位卡 + 虚线边框 + "未连接" tag | hover → [去连接] |
| `rememberedOffline` | 有记忆设备且处于 `Disconnected` | 常驻身份卡 + "未连接" tag，实时字段 `—` | [重新连接] / [忘记设备] |
| `connecting` | `state == 'Connecting'` | spinner + "连接中..." | 禁用 |
| `connected` | `connected == true` | 完整字段 + "已连接" tag（accent） | [断开连接] / [忘记设备] |
| `reconnecting` | `state == 'Reconnecting'` | 常驻身份卡 + "重连中..." | [停止重连] / [忘记设备] |
| `waitingForDevice` | `rememberedDevice && waitingForDevice` | 常驻身份卡 + "等待设备上线"，无 spinner | [停止等待] / [忘记设备] |
| `charging` | `chargeState == 'CHARGING'` | 电池格 + ⚡ 充电图标 | 同 `connected` |
| `full` | `chargeState == 'FULL'` | 电池格 100% + ✓ | 同 `connected` |
| `lowBattery` | `batteryPercent < 20` | 电池格 warning 色 + Toast 警告 | 同 `connected` |
| `fault` | 已连接蓝牙收到 `device-fault`，或当前 USB 的 `usbFaultFlags` 非零 | 设备页显示故障告警 | 同 `connected` |

**6.3.4 联动矩阵**

| Source Event | 字段 | 同步方式 |
|---|---|---|
| `device-connection-changed` | `connected` / `address` / `name` / `reconnecting` / `waitingForDevice` | full |
| `device-power-changed` | `capabilityBits` / `batteryMv` / `batteryPercent` / `powerFlags` / `powerSource` / `chargeState` | patch |
| `device-fault` | 设备页告警 | patch |
| `update_config` | (none) | — |
| 初始化 config / `config-changed` | `rememberedDevice` | full |

**6.3.5 边界条件**
- USB 设备卡展示 USB 供电、固件和硬件版本，连接后提供 [读取硬件状态]。随固件能力显示蜂鸣读回或「未配备蜂鸣」。电量和 RSSI 适用于蓝牙。
- Dashboard 摘要的设备名最多显示两行，超出后省略并提供全文提示；连接状态与电量位于独立元信息行，电量和导航箭头保持可见且不参与名称宽度竞争
- `powerFlags.Bit0 = 0`，或无运行时快照且 `capabilityBits.Bit4 = 0` → 电量格显示 "无电池"
- `powerFlags.Bit0 = 1 && batteryPercent = null` → 显示 "电量未标定"；`batteryMv` 可用时追加显示原始 mV
- 有电池能力但尚无运行时电源快照 → 显示 "电池状态未知"
- `rssi` 不可用 → 信号条显示 0 格 + "信号未知"
- `sinceTs > 30s` 未更新 → 同步时间显示 "30+ 秒前"（warning 色）

**6.3.6 无障碍**
- 整个卡 = `<article>` + `aria-label`
- 电池格 = `<progress>` + `aria-valuenow`
- 信号条 = 纯视觉（无文本等价）；色盲时仅靠格数

---

### 6.4 `ThemeCard`

**6.4.1 用途**
Dashboard 主题卡 + Themes 页主题网格卡：3 灯条色块缩略 + 主题名 + 描述 + [使用此主题] / [正在使用] 按钮。

**6.4.2 对外契约**

| 类别 | 项 | 说明 |
|---|---|---|
| Props | `theme` | `{ name, builtin, description, previewColors: [color × 3] }` |
| Props | `isActive` | boolean |
| Props | `mode` | `'dashboard' \| 'grid'` |
| Props | `deleting` | boolean；仅用户主题删除中 |
| Props | `exporting` | boolean；仅用户主题导出中 |
| Emit | `onClickApply(themeName)` | 仅 `mode = 'grid'` |
| Emit | `onClickExport(themeName)` | 仅 `mode = 'grid' && builtin == false` |
| Emit | `onClickDelete(theme)` | 仅 `mode = 'grid' && builtin == false` |
| Emit | `onClickChangeTheme` | 仅 `mode = 'dashboard'` → 跳转 `/themes` |
| 订阅 | `theme-changed` | `isActive` |
| 订阅 | `get_themes` | 网格全量 |

**6.4.3 视觉态全集**

| 态 | 触发条件 | 视觉 | 可交互 |
|---|---|---|---|
| `default` | 非当前主题 | bg-elev + border-soft | hover → border + shadow |
| `active` | `isActive == true` | accent 边框 + box-shadow-glow + "当前使用" tag | 同 hover |
| `applying` | 点击 [使用此主题] 后 | button = loading 态（spinner） | 禁用 |
| `exporting` | 点击用户主题 [导出] 后 | 导出按钮 = loading 态 | 禁用当前卡片全部操作 |
| `deleting` | 确认删除用户主题后 | 删除按钮 = loading 态 | 禁用全部卡片操作 |
| `error` | `set_active_theme` 失败 | button 抖动 + 错误 Toast | hover → border-destructive |

**6.4.4 联动矩阵**

| Source Event | 字段 | 同步方式 |
|---|---|---|
| `theme-changed` | `isActive` | patch |
| `get_themes` | 网格全量 | full |
| 用户点击 [使用此主题] | `isActive` 本地乐观更新 → 等待 event 确认 | patch |
| `export_theme` 完成 | 成功 Toast；取消静默；不刷新网格 | none |
| `delete_theme` 成功 | 删除用户主题卡；若删除当前主题则 `default` 进入 active | full |

**6.4.5 边界条件**
- 用户主题导入成功 → 自动刷新网格
- 用户主题可导出；内置主题不渲染导出控件，后端仍强制返回 `THEME_BUILTIN`
- 导出文件默认名为 `<name>.ailight-theme.json`，可由现有导入流程重新导入；导出不改变当前主题或设备输出
- 用户主题删除 → 自动移除卡
- 内置主题不渲染删除控件，后端仍强制返回 `THEME_BUILTIN`
- 删除当前用户主题 → Dialog 明示自动切换 `default`；成功后关闭对应详情
- `previewColors` 缺失 → 显示默认 3 灰块
- ThemeGrid 使用以 280px 卡片宽度为基准的自适应列数；全屏不固定为三列，容器不足时逐级减少到单列且不得横向溢出
- 用户主题操作区中应用按钮独占首行，导出与删除按钮在次行等分；按钮文字、loading 态及禁用态均不得突破卡片边界

**6.4.6 无障碍**
- 卡片 = `<button>`（整卡可点）+ `aria-pressed="isActive"`
- [使用此主题] 按钮 = `<button type="button">`
- [导出] = 带可见文字与 `aria-label="导出主题 <name>"` 的按钮
- [删除] = 带可见文字与 `aria-label="删除主题 <name>"` 的危险按钮；确认 Dialog 支持 Esc 与焦点归还

---

### 6.5 `IntegrationCard`

**6.5.1 用途**
Integrations 页的官方 Adapter 卡（Google Antigravity / Claude Code / Codex / Qoder / TraeCode / WorkBuddy）。

**6.5.2 对外契约**

| 类别 | 项 | 说明 |
|---|---|---|
| Props | `client` | `{ id, name, description, nextStep }`；`nextStep` 含标题、说明、编号步骤与是否需要手动设置 |
| Props | `status` | `'connected' \| 'unconnected'` + `path` / `paths?` 配置路径 |
| Props | `confirmPending` | Adapter 缺失或不兼容时的内联确认态（按钮为「确认并安装」/「确认并升级」，卡片展示说明 InlineAlert） |
| Emit | `onClickConnect(clientId)` | 先检查运行环境；就绪→安装 Adapter 并写入托管 Hook；Adapter 缺失→进入确认态 |
| Emit | `onClickDisconnect(clientId)` | 仅移除托管 Hook |
| Invoke | `get_integration_status/install_integration/uninstall_integration` | 统一经 ToolchainService 解析的工具链执行（ADR-0006） |
| Invoke | `get_toolchain_status` | 连接前强制复验（`force: true`） |

**6.5.3 视觉态全集**

| 态 | 触发条件 | 视觉 | 可交互 |
|---|---|---|---|
| `connected` | Adapter 托管条目完整 | success tag「配置已写入」+ 断开按钮 + 下一步引导 | hover |
| `manual-step` | Antigravity / Codex / TraeCode 写入后引导检查或放行 | warning 语义引导卡 + 编号步骤 | hover |
| `ready-to-verify` | Claude Code / Qoder / WorkBuddy 配置已写入 | success 语义引导卡 + 真实任务验证步骤 | hover |
| `hook-disabled` | Antigravity 定义已停用 | 「已停用」与启用提示，仍可断开 | hover |
| `needs-update` | Antigravity 有旧路径或部分托管条目 | 「待更新」并可更新配置或断开 | hover |
| `unconnected` | 未安装或托管条目不完整 | warn tag「未配置」+ 主按钮「连接」 | hover |
| `loading` | 连接/断开执行中 | button loading | 禁止重复触发 |
| `error` | 管理命令失败 | 状态保持原值 + 含恢复方向的 Toast | hover |

**6.5.4 联动矩阵**

| Source Event | 字段 | 同步方式 |
|---|---|---|
| `business-state-changed` | (none) | — |
| `update_config` | (none) | — |

**6.5.5 边界条件**
- Antigravity 使用随应用提供的 Adapter，复用 Node 和 npm 检测，无全局安装提示。写入后引导检查 `ai-light`、发起本地任务并在同一会话追问。禁用状态或旧路径不得误报为配置已写入。
- 对使用外部 Adapter 的工具，Adapter 未安装或版本不兼容时，[连接] 先进入内联安装/升级确认态，用户确认后由后端经已解析工具链（Node + npm-cli.js）安装明确兼容版本；失败 Toast 展示脱敏 stderr 摘要。
- Node/npm 未就绪时连接直接停止，由 RuntimeEnvironmentCard 恢复卡承接（不再把错误吞成「未连接」）。
- 配置解析失败时不写文件，Toast 明确要求先修复原配置。
- [断开] 只移除 AI-Light 标记的托管条目，其他 Hook 保持不变；Adapter 不可用时返回 `ADAPTER_NOT_FOUND`（needs_repair 语义）。
- Qoder 卡按存在性管理 `~/.qoder/settings.json` / `~/.qoder-cn/settings.json`，两者并存时展示两条路径且要求全部完整才进入 connected；连接后提示用真实任务验证 Runtime 已加载配置。
- Codex 卡在配置写入后引导用户前往「设置 → Hooks」，审核并信任标记为新钩子的 AI-Light Hook；不把项目/工作区信任误写为 Hook 信任。
- TraeCode 卡管理 `~/.trae-cn/hooks.json` schema v1；配置写入后引导用户在「设置 → Hooks」开启全局 Hook，不启用或修改 Claude Hook 导入设置。沙箱运行时，Node.js 与 Adapter 路径必须可执行。
- Qoder 不展示额外设置步骤；Claude Code 的 `/hooks` 仅作为检查和排错信息。所有客户端都以真实低风险任务事件作为最终验收。
- 目标客户端的信任/开关状态当前不可由 AI-Light 可靠读取；引导不得显示自动完成勾选或把用户确认持久化成已验证状态。

**6.5.6 无障碍**
- 连接和断开均为带文字按钮，不依赖图标表达状态。
- loading 使用原生 `disabled`，Toast 通过现有 `aria-live` 区域播报。
- 下一步使用原生有序列表；手动操作与可验证状态同时使用图标、文字和边框语义，不依赖颜色区分。

---

### 6.6 `SettingRow`

**6.6.1 用途**
Settings 页分组内的单行设置项：左图标 + 名称 + 可选说明，右控件（Switch / SegControl / ModeOption 卡片 / StatusTag / 主题预览入口等）。

**6.6.2 对外契约**

| 类别 | 项 | 说明 |
|---|---|---|
| Props | `icon` | Lucide 图标 |
| Props | `title` | string（行名称） |
| Props | `description?` | string（用户友好说明，可省略） |
| Props | `stacked?` | boolean（控件需要整行铺开时使用） |
| Props | `children` | React 子节点（控件） |
| Emit | 由 control 触发 | — |
| Invoke | `update_config(patch)` | 由控件 change 触发 |

**6.6.3 视觉态全集**

| 态 | 触发条件 | 视觉 | 可交互 |
|---|---|---|---|
| `default` | 初始 | bg-elev + 描述 fg-2 | 控件交互 |
| `disabled` | `disabled == true` 或控制权不在用户 | opacity 0.5 | 禁用 |
| `saving` | `update_config` 调用中 | 控件 loading | 禁用 |
| `error` | `update_config` 失败 | Toast + 控件回滚到原值 | 同 default |

**6.6.4 联动矩阵**

| Source Event | 字段 | 同步方式 |
|---|---|---|
| `update_config` 成功 | 应用新值到 UI | patch |
| `update_config` 失败 | 回滚 + Toast | patch |

**6.6.5 边界条件**
- 端口切换：需重启服务 → Toast "服务重启中..." → 成功后 Toast "端口已切换"
- 自启动：✅ 已实装（tauri-plugin-autostart 2.5.1，KAD-09）；失败路径 `AUTOSTART_FAILED` → Toast + 控件回滚到原值；OS 登录项为唯一事实源，config 为启动校准缓存
- 仲裁固定为最近活动优先，不提供设置控件；最后上报的工具接管灯效（ADR-0005 / KAD-13）
- 应用更新作为系统组直接子项展示；初始态显示当前版本与 [检查更新]，检查中禁用重复触发；有新版时展示目标版本与 [下载]。启动检查失败静默，主动检查失败显示中性 Toast。下载按国内镜像优先顺序探测，均不可用时打开 Release 页面，不自动执行安装包
- API 接口文档作为系统组直接子项展示；按钮根据 `service.port` 打开 `http://127.0.0.1:{port}/docs/`，调用中进入 loading 并禁用，状态未就绪时 disabled，打开失败 Toast，成功不额外反馈

**6.6.6 无障碍**
- 行名 = 可见 `<strong>`；控件自带 `aria-label`（如"开机自启"）
- 说明为纯展示文本，不承担控件命名职责

---

### 6.7 `RuntimeEnvironmentCard`

**6.7.1 用途**
Integrations 页顶部的运行环境卡（Node.js / npm / Adapter 工具链状态摘要与恢复入口）；详情列表 `ToolchainDetailsList` 同时被 Settings「外部运行环境」折叠区复用（ADR-0006）。

**6.7.2 对外契约**

| 类别 | 项 | 说明 |
|---|---|---|
| Props | `status` | `ToolchainStatus \| null`（仅 checking 为 true 时表示检查中占位） |
| Props | `error` | 请求/恢复操作错误，失败保留 status 并内联展示 |
| Props | `checking` | 重新检测 / 手动选择执行中 |
| Emit | `onRefresh()` | [重新检测] → `get_toolchain_status(force=true)` |
| Emit | `onReset()` | [改用自动检测] → `reset_toolchain_overrides()`（manual 或 store_invalid；后者文案为 [重建配置并检测]） |
| Emit | `onSelect({ kind })` | [选择 Node/npm 路径] → `select_executable(kind)`（后端原生文件选择器 + 立即验证） |
| Invoke | `get_toolchain_status / set_toolchain_overrides / reset_toolchain_overrides / select_executable` | — |

**6.7.3 视觉态全集**

| 态 | 触发条件 | 视觉 | 可交互 |
|---|---|---|---|
| `checking` | `checking === true` | neutral tag「检查中」/ 按钮 loading | 重新检测禁用 |
| `failed`（展示态） | error、INTERNAL issue，或检测结束后仍无有效结果 | danger tag「检测失败」，保留上次结果和具体原因 | [重新检测] / [复制诊断信息] |
| `ready` | `state === "ready"` | success tag「可用」+ 一行摘要 + [查看详情] [重新检测] | 全部可用 |
| `adapter_missing` | `state === "adapter_missing"` | warning tag「需要安装接入组件」+ 点击下方连接的说明 | 连接卡承接安装确认 |
| `adapter_incompatible` | `state === "adapter_incompatible"` | warning tag「接入组件需要升级」+ 点击下方连接的说明 | 连接卡承接升级确认 |
| `store_invalid` | 配置损坏、非法或 schema 不兼容 | danger tag「环境配置需要重建」+ 恢复卡 | 仅恢复动作 [重建配置并检测]（保留重新检测和详情） |
| `recovery` | 其余非 ready 态 | danger tag + 恢复卡（问题说明 + 搜索范围 + 恢复动作）内联展示 | [选择路径] / [改用自动检测] |

**6.7.4 联动矩阵**

| Source Event | 字段 | 同步方式 |
|---|---|---|
| `get_toolchain_status` | `ToolchainStatus` | 摘要 / 状态 tag / 详情列表重渲染 |
| `select_executable` | 新 ToolchainStatus | 手动选择成功即时刷新；失败内联持久展示具体错误并强制复验，取消不提示成功 |

**6.7.5 边界条件**
- 状态摘要下常驻「接入是如何工作的？」说明区：中性底色、独立于异常告警；解释 `@ai-light/adapter` 配置 Hook 并向本机 AI-Light 上报任务状态，展示「AI 客户端 → 接入组件 → 本机 AI-Light → 状态灯」流程。包名链接通过系统浏览器打开 npm 页面，失败内联显示可复制 URL；补充 Node.js 20+ / npm 依赖及首次连接的兼容版本安装确认。流程可换行，包名链接保留键盘焦点与外链标识，深浅色复用现有语义色。
- 状态摘要成功时只占一行，接入说明常驻，问题存在才展开恢复卡；不使用仅 Tooltip 的路径展示
- 详情列表路径等宽字体、允许换行并带复制按钮；来源显示为用户语言（环境 PATH / Node 同安装族 / npm 全局目录 / 版本管理器等）
- 文件选择取消不改变现有配置（返回当前状态），不提示成功；选择/重建的结果由卡片持续展示。
- Node/npm 提供内联安装/修复步骤和官方浏览器入口，手动选择为次要动作并说明文件类型。
- 详情列出全部 issue 与高级文件选择；Adapter 的推荐修复路径始终由下方连接卡承接。
- 配置损坏的 issue 优先于候选问题；[重建配置并检测] 明示清除手动路径。
- [重新检测] 保留手动路径，[改用自动检测] 清除全部手动路径；错误不只使用 Toast。
- `mode === "manual"`（存在 override）时提供 [改用自动检测]
- `state === "store_invalid"` 时，无论 mode 均提供 [重建配置并检测]；明确操作前不得覆盖原文件或执行接入写操作
- Node/npm 是 Adapter 的执行机制：选定 Node 能成功运行 npm 的版本查询和全局 prefix 查询即视为可用；`mixedInstallation` 只作诊断，不进入 recovery 态

**6.7.6 无障碍**
- 卡片状态变化通过 `aria-live="polite"` 区域宣告（页面级隐藏文本）
- [查看详情] 为 `aria-expanded` 按钮；复制按钮带 `aria-label="复制 <工具> 路径"`
- 状态同时使用图标、文字和颜色表达

**6.7.7 Settings 主动升级扩展**

- 仅 `adapter.state === "ready"` 时渲染 `AdapterUpdateControl`；Integrations 页的缺失/不兼容必需安装链保持独立。
- [检查更新] 调用 `check_adapter_update`，不得在页面加载、定时器或后台生命周期中自动调用。
- 查询成功展示当前版本与目标兼容版本；仅 `updateAvailable === true` 时展示 [升级至 `<targetVersion>`]。
- 升级只把该精确 `targetVersion` 传给 `upgrade_adapter`。按钮执行中禁用检查与升级，避免重复 npm 写操作。
- 成功以响应中的新 ToolchainStatus 刷新详情并提示版本；后端 doctor 失败视为整体失败，不显示“升级完成”。
- 辅助文案明确“仅手动访问 npm registry、不会自动升级”，不得提供自动更新 Switch。

---

## 7. L3 区域层组件

### 7.1 Dashboard 区域

**用途**：3 个 L2 组件的栅格布局规则

**组件顺序**（视觉顺序）：
```
┌─────────────────────────┐
│       StatusHero        │
├─────────────┬───────────�
│ DeviceCard  │ ThemeCard │
└─────────────┴───────────┘
```

**联动**：3 个组件均订阅 `business-state-changed` / `device-*` / `theme-changed`，但**无交叉联动**（彼此独立）。

**空态**：
- DeviceCard `disconnected` → "去连接" 按钮 hover → focus
- ThemeCard `default` → 正常显示

**错误态**：见 §4。

---

### 7.2 Devices 区域

**组件顺序**：
```
┌─────────────────────────┐
│ 标题 + [重新查找设备]按钮 │
├─────────────────────────┤
│     ScanProgress        │ ← 扫描中显示
├─────────────────────────┤
│      FaultAlert         │ ← 有设备故障时显示
├─────────────────────────┤
│    DeviceDetailCard     │ ← 我的设备
├─────────────────────────┤
│   ScanResultList        │ ← 卡片列表
└─────────────────────────┘
```

**联动**：
- ScanProgress ↔ ScanResultList（同一扫描的进度 + 结果）
- DeviceDetailCard 独立
- FaultAlert 独立

**边界条件**：
- 两种发现完成后隐藏 ScanProgress。两类候选均为空时显示空态。
- 扫描进行态至少展示 400ms；页头与空态重试按钮统一为「重新查找设备」
- 蓝牙和 USB 并行发现，每种结果返回后即可操作。访问失败分别在页面显示，查找期间重试按钮禁用。
- 「我的设备」位于扫描结果之前且独立于扫描；`rememberedDevice != null` 时始终展示。
- 扫描项在 `snapshot.device.connected` 为真且身份相同时显示禁用的「已连接」。已记住且离线的蓝牙地址或 USB UID 显示「已记住」和「重新连接」。
- 蓝牙保留 `recognized === true` 的候选，USB 使用 `scan_usb_devices` 返回的候选。
- 排序依次比较记住关系、USB 优先、RSSI 和稳定设备标识。两类候选均为空时显示「未发现状态灯」。

---

### 7.3 Themes 区域

**组件顺序**：
```
┌─────────────────────────┐
│ 标题 + [编辑当前主题]    │
│ 标题 + [导入新主题]      │
├─────────────────────────┤
│       ThemeGrid         │ 按容器宽度自适应列数
├─────────────────────────┤
│    ThemeDetailPanel     │ （V2）选中主题时展开
├─────────────────────────┤
│   DeleteThemeDialog     │ 用户主题删除确认
└─────────────────────────┘
```

**联动**：
- ThemeGrid 点击 → 设置当前选中主题（本地 state）→ DetailPanel 同步
- [编辑当前主题] → 打开 ThemeEditorDialog（独占模式）
- [导入新主题] → 打开 ImportThemeDialog（独占模式）
- 用户主题 [删除] → 打开 DeleteThemeDialog；当前主题额外说明自动切换 default
- 用户主题 [导出] → 调用 `export_theme` 打开系统保存窗口；取消后保持 Themes 页原状态

**Dialog 层级**：ThemeEditor > DeleteTheme / ImportTheme > 主窗口；同一时刻仅一个 Dialog。

---

### 7.4 Integrations 区域

**组件顺序**：
```
┌─────────────────────────┐
│ 标题 + 描述              │
├─────────────────────────┤
│ IntegrationCard × 6    │
├─────────────────────────┤
│     HelpFooter          │ "这些配置在做什么？" 解释卡
└─────────────────────────┘
```

六张 IntegrationCard 分别管理各自的配置。HelpFooter 只展示说明。

---

### 7.5 Preview 区域

**组件顺序**：
```
┌─────────────────────────┐
│ 标题 + 当前主题显示      │
├─────────────────────────┤
│ 未连接说明（状态仍可模拟）│
├─────────────────────────┤
│ StandardStateButtonGroup│ 5 标准按钮（只显示统一中文名）
├─────────────────────────┤
│   CustomStateInput      │ 输入框 + [触发]
├─────────────────────────┤
│ CustomStateQuickList    │ 最近 5 个自定义状态
├─────────────────────────┤
│ DevicePreviewAction     │ 连接后试听实际灯光与声音
├─────────────────────────┤
│  ResetOutputsButton     │ "恢复为空闲"
└─────────────────────────┘
```

**联动**：
- StandardStateButtonGroup 点击 → `trigger_state` → `business-state-changed` → SceneLightPreview 联动（Dashboard 也会变）
- CustomStateInput Enter 键 → 同点击 [触发]
- CustomStateQuickList 点击 → 同上 + 同时把名字加入最近列表（FIFO）
- DevicePreviewAction → `preview_scene`；设备未连接时禁用并由页面说明原因
- ResetOutputsButton → `reset_outputs` → 全停 + 业务复位 IDLE

**快捷键**（详见 [ui-interactions.md 附录 A.8](./ui-interactions.md)）：
- `1`~`5`：标准状态
- `0`：全部重置
- `Esc`：清空输入框 focus

**边界条件**：
- 设备未连接 → 状态模拟按钮保持可用，仅 DevicePreviewAction 禁用
- 主题映射缺失自定义状态 → 常驻 helper 说明回退为「空闲」效果

---

### 7.6 Settings 区域

**组件顺序**：
```
┌─────────────────────────┐
│  标题                    │
├─────────────────────────┤
│ SettingGroup: 显示       │ themeMode + badgeOrientation + 当前主题
├─────────────────────────┤
│ SettingGroup: 系统       │ autostart + 应用更新 + 外部运行环境 + API 接口文档
└─────────────────────────┘
```

**联动**：每 SettingGroup 内的 SettingRow 互不联动；Group 间独立。

**7.6.1 显示组**：外观模式 = 三张 ModeOption 卡片（亮色 / 暗色 / 跟随系统，图标 + 一句说明），切换经 `update_config(themeMode)` 持久化，`html[data-theme]` 即时更新；"跟随系统"下 `data-theme` 随 `prefers-color-scheme` 变化。灯组朝向（SegControl 横排/纵向）；当前主题 = 主题预览入口（Link → /themes）：3 个灯色圆点（取当前主题 WORKING/SUCCESS/ERROR 场景实际 `leds.high`/`low` 色）+ 主题名 + 可选「提示音」标记 + ChevronRight。预览随 `config.activeTheme` 变化刷新；主题读取失败回退为纯名称。

**7.6.2 系统组**：依次展示开机自启、应用更新、外部运行环境、API 接口文档。开机自启使用 Switch（`aria-checked` + 开启态视觉 = 品牌绿底 + 滑块右移 16px）；应用更新显示当前/目标版本并提供检查与下载按钮，6 小时缓存避免重复请求，所有网络失败均不影响应用使用；外部运行环境摘要后紧随详情 disclosure；API 接口文档为直接可见的 SettingRow，按钮使用系统默认浏览器打开实际监听端口下的 `/docs/` Swagger UI，不使用可能因启动退避而失真的 `portPreference`。

---

## 8. L4 通用组件库

> 本章列出所有 L4 可复用组件。每个组件使用统一子节模板（§1.4）。视觉具体由 ui-design.md 代币落地，本文只描述行为。

### 8.1 `LightDot`（红绿灯灯位）

**8.1.1 用途**
单颗红绿灯灯位（圆形 40px 横排 / 28px 竖排）。在 TrafficBadge、state-tab dots、preview 按钮缩略图等位置复用。

**8.1.2 对外契约**

| 类别 | 项 | 说明 |
|---|---|---|
| Props | `color` | `'red' \| 'yellow' \| 'green' \| 'off'` |
| Props | `animation` | `'none' \| 'breath' \| 'blink'` |
| Props | `size` | `'normal' \| 'compact'`（normal=40px, compact=28px） |

**8.1.3 视觉态全集**

| 态 | 触发条件 | 视觉 |
|---|---|---|
| `default` | `color != 'off'` | radial-gradient + inset shadow |
| `off` | `color == 'off'` | var(--muted) + opacity 0.42 |
| `breath` | `animation == 'breath'` | 2s ease-in-out infinite（opacity 1 � 0.62） |
| `blink` | `animation == 'blink'` | 1Hz 闪烁（50% on / 50% off） |
| `reduced-motion` | 系统偏好 | 移除 breath / blink 动画 |

**8.1.4 联动矩阵**：纯展示组件，由父组件传入 props。

**8.1.5 边界条件**
- `color` 非法值 → fallback `'off'`
- `animation == 'breath'` 仅当 `color == 'green'` 有效

**8.1.6 无障碍**
- `role="status"` + `aria-label="<color> 灯"`
- `prefers-reduced-motion: reduce` → 移除所有动画类

---

### 8.2 `SceneLightPreview`（主题三灯模拟 + 朝向）

**8.2.1 用途**
Dashboard StatusHero 与 ThemeEditor 共用的主题 SCENE 模拟；Dashboard 支持横排 / 竖排，编辑器固定纵排。

**8.2.2 对外契约**

| 类别 | 项 | 说明 |
|---|---|---|
| Props | `scene` | 当前主题状态映射引用的 SCENE |
| Props | `transitionMs` | 状态映射的 `transition_ms` |
| Props | `orientation` | `'horizontal' \| 'vertical'` |

**8.2.3 视觉态全集**

| 态 | 触发条件 | 视觉 |
|---|---|---|
| `horizontal` | `orientation == 'horizontal'` | 3 灯横排 |
| `vertical` | `orientation == 'vertical'` | 3 灯竖排 |
| `animated` | 持续或有限灯轨运行中 | 按 V0.4 §7.1~§7.4 逐帧采样 |
| `finite-ended` | 有限灯轨周期耗尽 | 固定在 `end_level` |

**8.2.4 联动矩阵**：见 §3.1

**8.2.5 边界条件**
- `scene == null`：三灯暗；有限重复默认终态为 `OFF`
- `prefers-reduced-motion: reduce`：停止逐帧动画并展示目标静态帧

**8.2.6 无障碍**
- 父 `<div role="img" aria-label="当前主题三灯模拟">`
- 顶 / 中 / 底标签与业务状态标题共同提供非颜色语义

---

### 8.3 `StateChip`（主题创作器状态切换）

**8.3.1 用途**
主题创作器内标准 5 态 + 用户自定义状态芯片；显示中文名、英文编码与状态色点。

**8.3.2 对外契约**

| 类别 | 项 | 说明 |
|---|---|---|
| Props | `state` | `BusinessState` |
| Props | `label` | 中文名（`IDLE→空闲` 等；自定义状态回退为 `state`） |
| Props | `code` | 状态英文编码 |
| Props | `accent` | 状态色点颜色（`idle/waiting→gray/amber`、`working/success→green`、`error→red`、自定义→violet） |
| Props | `isActive` | boolean |
| Emit | `onClick(state)` | 切换 editingState |

**8.3.3 视觉态全集**

| 态 | 触发条件 | 视觉 |
|---|---|---|
| `default` | 非激活 | bg-elev + border-soft |
| `active` | `isActive == true` | accent-soft + accent border |
| `hover` | 鼠标悬停 | border 提升 |

**8.3.4 联动矩阵**

| Source Event | 字段 | 同步方式 |
|---|---|---|
| 用户点击 | `editingState` | patch |
| `theme-changed` | 色点 / 状态列表 | patch |

**8.3.5 边界条件**
- 标准 5 态严格按固定顺序且不可删除
- 自定义状态显示在标准状态之后，可添加、删除
- 状态名仅 `[A-Za-z0-9_-]{1,64}`；新增时校验

**8.3.6 无障碍**
- 芯片 = `<button>` + `aria-selected`
- 父容器 `role="tablist"`，子项 `role="tab"`

---

### 8.4 `MotionPresetCard`（6 个运动预设）

**8.4.1 用途**
第一步动效：常亮 / 呼吸 / 闪烁 / 流动 / 渐亮 / 渐弱。协议曲线名不对用户展示；卡片内嵌波形图示（`MotionGlyph`）。

**8.4.2 对外契约**

| 类别 | 项 | 说明 |
|---|---|---|
| Props | `motion` | `steady / breathe / blink / flow / fade-in / fade-out` |
| Props | `isActive` | boolean |
| Props | `curve` | `LedTrack["curve"]`（用于波形图示） |
| Emit | `onClick(motion)` | 生成对应三灯轨道参数 |

**8.4.3 视觉态全集**

| 态 | 触发条件 | 视觉 |
|---|---|---|
| `default` | 非激活 | bg + border-soft + 波形 SVG |
| `active` | `isActive == true` | accent-soft + accent border + box-shadow 1px accent |
| `hover` | 鼠标悬停 | border 提升 |

**8.4.4 联动矩阵**：纯展示 + 触发。`isActive` 由当前场景**主导曲线**（第一条非熄灭灯轨的 `curve`）推导，不随选中灯切换。

**8.4.5 边界条件**
- 6 种运动效果严格按固定顺序
- 点击任一预设会把当前场景**全部三条灯轨**设为该曲线（非 `CONSTANT` 时自动补"低点颜色"为高点色的 0.4 倍暗色）
- SINE 协议枚举预留但 UI 不暴露（V0.4 §7.2）

**8.4.6 无障碍**
- `<button>` + `aria-pressed`

---

### 8.5 `LedColorRow`（单灯颜色行）

**8.5.1 用途**
顶 / 中 / 底三灯各一行的颜色与亮度编辑；熄灭灯显示"熄灭"虚线色板与提示。

**8.5.2 对外契约**

| 类别 | 项 | 说明 |
|---|---|---|
| Props | `trackLabel` | `'顶' \| '中' \| '底'` |
| Props | `highColor` | string |
| Props | `brightness` | number (0~100) |
| Props | `off` | boolean（`leds[i] == null`） |
| Props | `advanced` | boolean（显示低点颜色等精确参数） |
| Emit | `onChangeHigh(color)` / `onChangeBrightness(b)` | — |

**8.5.3 视觉态全集**

| 态 | 触发条件 | 视觉 |
|---|---|---|
| `default` | 灯有颜色 | 色板 + 亮度滑块 |
| `off` | `leds[i] == null` | 「熄灭」标签 + 「点亮此灯」按钮 + 提示文案；不渲染颜色与亮度控件 |
| `advanced` | `advanced == true` | 展开低点颜色、周期、出场时间等 |

**8.5.4 联动矩阵**

| Source Event | 字段 | 同步方式 |
|---|---|---|
| `editingState` 切换 | 重置为新状态的当前值 | full |

**8.5.5 边界条件**
- `leds[i] == null` → 该灯在预览熄灭；用户点击「点亮此灯」后创建 `CONSTANT` 默认灯轨，再显示颜色与亮度控件
- 颜色控件不接受 alpha；[熄灭此灯] 将灯轨设为 `null`，[点亮此灯] 创建合法默认灯轨，作为“透明/无颜色”的协议内表达
- `CONSTANT` 波形：低点颜色隐藏；`SQUARE` 额外显示占空比
- `brightness == 0` → 视觉上等于 off；`leds[i] == null` 与 `brightness == 0` 语义不同（前者灯轨不存在）

**8.5.6 无障碍**
- 颜色 picker = `<input type="color">` + `aria-label`
- 滑块 = `<input type="range">` + `aria-label`（父 label 文本）

---

### 8.6 `BrightnessSlider`（亮度滑块 0-100）

**8.6.1 用途**
灯轨亮度调节。

**8.6.2 对外契约**

| 类别 | 项 | 说明 |
|---|---|---|
| Props | `value` | number (0~100) |
| Emit | `onChange(value)` | — |

**8.6.3 视觉态全集**

| 态 | 触发条件 | 视觉 |
|---|---|---|
| `default` | 初始 | thumb = accent + glow |
| `hover` | 鼠标悬停 thumb | thumb 略放大 |
| `disabled` | CONSTANT 波形且锁定 | opacity 0.5 |

**8.6.4 联动矩阵**：纯交互。

**8.6.5 边界条件**
- `value == 0` → 视觉显示为 0%；不允许负数

**8.6.6 无障碍**
- `<input type="range" min="0" max="100">` + `aria-valuenow`

---

### 8.7 `EntryTimingSlider`（出场时间 0-360°）

**8.7.1 用途**
轨道工作台的精确出场时间滑块。角度只是精确值，主标签不得显示“相位”。

**8.7.2 对外契约**

| 类别 | 项 | 说明 |
|---|---|---|
| Props | `value` | number (0~360) |
| Emit | `onChange(value)` | — |

**8.7.3 视觉态全集**

| 态 | 触发条件 | 视觉 |
|---|---|---|
| `default` | 初始 | thumb = accent |
| `snap` | 值靠近预设（0/120/240） | thumb 吸附 + 视觉提示 |

**8.7.4 联动矩阵**

| Source Event | 字段 | 同步方式 |
|---|---|---|
| LightOrderPreset 切换 | `value` 设置为预设组合 | patch |

**8.7.5 边界条件**
- `value > 360` → clamp 到 360
- `value < 0` → clamp 到 0
- 用户拖动后 → 灯光顺序进入自定义

**8.7.6 无障碍**
- `<input type="range">` + `aria-label="该灯在一轮动画中的出场位置"`

---

### 8.8 `BuzzerSwitch`（蜂鸣开关）

**8.8.1 用途**
蜂鸣器总开关。

**8.8.2 对外契约**

| 类别 | 项 | 说明 |
|---|---|---|
| Props | `on` | boolean |
| Emit | `onChange(on)` | — |

**8.8.3 视觉态全集**

| 态 | 触发条件 | 视觉 |
|---|---|---|
| `default` | `on == false` | bg-secondary |
| `on` | `on == true` | accent + thumb 右侧 |
| `hover` | 鼠标悬停 | thumb 略放大 |

**8.8.4 联动矩阵**

| Source Event | 字段 | 同步方式 |
|---|---|---|
| 用户切换 | `on` | patch |

**8.8.5 边界条件**
- 设备无蜂鸣能力（`PASSIVE_BUZZER` 位未置位）→ 显示禁用 + tooltip "设备无蜂鸣器"

**8.8.6 无障碍**
- `<button role="switch" aria-checked>` + 键盘 Space 切换

---

### 8.9 `BuzzerSegmentChip`（蜂鸣片段 chip）

**8.9.1 用途**
蜂鸣轨道内的单个音调 / 静音片段。

**8.9.2 对外契约**

| 类别 | 项 | 说明 |
|---|---|---|
| Props | `index` | number（1~16） |
| Props | `freq` | number (Hz) |
| Props | `duration` | number (ms) |
| Props | `volume` | number (0~100) |
| Emit | `onEdit(index)` | 点击 chip 弹出编辑 popover |
| Emit | `onDelete(index)` | — |

**8.9.3 视觉态全集**

| 态 | 触发条件 | 视觉 |
|---|---|---|
| `default` | 初始 | bg + border-soft + 3 字段并列 |
| `hover` | 鼠标悬停 | border 提升 + 删除图标浮现 |
| `edit` | 正在编辑 | accent border |

**8.9.4 联动矩阵**：纯交互。

**8.9.5 边界条件**
- 最多 16 段（V0.4 协议硬上限）
- `freq == 0` → 显示为 "静音" + 灰色
- 字段超出设备能力范围 → 红色边框 + tooltip

**8.9.6 无障碍**
- 整个 chip = `<button>` + `aria-label="第 N 段：<freq>Hz <duration>ms 音量 <vol>%"`

---

### 8.10 `LightOrderPreset`（灯光顺序预设）

**8.10.1 用途**
快速创作和轨道工作台共用的四个直觉预设：一起 / 从上往下 / 从下往上 / 交错。

**8.10.2 对外契约**

| 类别 | 项 | 说明 |
|---|---|---|
| Props | `active` | `'together' \| 'top-down' \| 'bottom-up' \| 'staggered' \| 'custom'` |
| Emit | `onClick(value)` | — |

**8.10.3 视觉态全集**

| 态 | 触发条件 | 视觉 |
|---|---|---|
| `default` | 非激活 | bg + fg-2 |
| `active` | 当前预设 | accent-soft + accent border + accent text |
| `hover` | 鼠标悬停 | border 提升 |

**8.10.4 联动矩阵**

| Source Event | 字段 | 同步方式 |
|---|---|---|
| EntryTimingSlider 自定义值 | `active = 'custom'` | patch |
| 用户点击预设 | 三灯 `phase_deg` 写入对应组合 | patch |

**8.10.5 边界条件**
- 4 个预设严格按固定顺序

**8.10.6 无障碍**
- `<button>` + `aria-pressed`

---

### 8.11 `SegControl`（segment control）

**8.11.1 用途**
分段单选控件（灯组朝向横排/纵向等）。外观模式（亮/暗/跟随系统）已实装为三张 ModeOption 卡片（见 §7.6.2），不使用本控件。

**8.11.2 对外契约**

| 类别 | 项 | 说明 |
|---|---|---|
| Props | `options` | `[{ value, label }]` |
| Props | `value` | 当前选中 |
| Emit | `onChange(value)` | — |

**8.11.3 视觉态全集**

| 态 | 触发条件 | 视觉 |
|---|---|---|
| `default` | 初始 | 圆角容器 + N 个按钮 |
| `selected` | `btn.value == value` | bg-secondary + 文本高亮 |
| `hover` | 鼠标悬停 | 按钮 bg 微亮 |

**8.11.4 联动矩阵**

| Source Event | 字段 | 同步方式 |
|---|---|---|
| `update_config.badgeOrientation` | 当前 value | patch |

**8.11.5 边界条件**
- N >= 2；典型 3 个
- 选项 label 过长 → 截断 + tooltip

**8.11.6 无障碍**
- 容器 = `role="radiogroup"`
- 选项 = `<button role="radio" aria-checked>`

---

### 8.12 `Switch`（通用开关）

**8.12.1 用途**
通用开关（autostart / buzzer 等）。

**8.12.2 对外契约**

| 类别 | 项 | 说明 |
|---|---|---|
| Props | `on` | boolean |
| Props | `disabled` | boolean |
| Emit | `onChange(on)` | — |

**8.12.3 视觉态全集**：同 BuzzerSwitch

> ✅ 已落地：开启态 = `background: var(--accent)` + 滑块 `translateX(16px)`（`.switch[aria-checked="true"]`）；保存中 `disabled` 半透明。

**8.12.4 联动矩阵**

| Source Event | 字段 | 同步方式 |
|---|---|---|
| `update_config` 成功 | 当前 on 状态 | patch |
| `update_config` 失败 | 回滚 + Toast | patch |

**8.12.5 边界条件**
- `disabled == true` → 鼠标悬停仍显示焦点环但不响应

**8.12.6 无障碍**
- `<button role="switch" aria-checked aria-disabled>` + Space 切换

---

### 8.13 `Select`（通用选择器）

**8.13.1 用途**
下拉选择器（主题编辑器 end_level / 场景选择等）。

**8.13.2 对外契约**

| 类别 | 项 | 说明 |
|---|---|---|
| Props | `options` | `[{ value, label }]` |
| Props | `value` | 当前选中 |
| Props | `placeholder` | string |
| Emit | `onChange(value)` | — |

**8.13.3 视觉态全集**

| 态 | 触发条件 | 视觉 |
|---|---|---|
| `default` | 初始 | bg + border-soft |
| `open` | 下拉展开 | 列表 + 当前选中 highlight |
| `disabled` | 不可用 | opacity 0.5 |

**8.13.4 联动矩阵**

| Source Event | 字段 | 同步方式 |
|---|---|---|
| `update_config` 成功 | 当前 value | patch |
| `update_config` 失败 | 回滚 + Toast | patch |

**8.13.5 边界条件**
- 选项列表为空 → 显示 "无可选项"
- 键盘 ↑/↓ 切换选项；Enter 确认；Esc 关闭

**8.13.6 无障碍**
- `<button aria-haspopup="listbox">`
- 列表 = `role="listbox"` + 选项 = `role="option"`

---

### 8.14 `Input`（通用输入）

**8.14.1 用途**
文本输入（主题名 / 自定义状态名 等）。

**8.14.2 对外契约**

| 类别 | 项 | 说明 |
|---|---|---|
| Props | `value` | string |
| Props | `placeholder` | string |
| Props | `maxLength` | number |
| Props | `pattern` | RegExp（如 `[a-zA-Z0-9_-]+`） |
| Props | `error` | string \| null |
| Emit | `onChange(value)` / `onSubmit(value)` | — |

**8.14.3 视觉态全集**

| 态 | 触发条件 | 视觉 |
|---|---|---|
| `default` | 初始 | bg-2 + border-soft |
| `focus` | 聚焦 | accent border + ring |
| `error` | `error != null` | destructive border + 下方错误文字 |
| `disabled` | 不可用 | opacity 0.5 |

**8.14.4 联动矩阵**：纯交互。

**8.14.5 边界条件**
- `pattern` 校验失败 → 提交时阻止 + 显示错误
- 超 `maxLength` → 截断（不弹错）

**8.14.6 无障碍**
- `<input>` + `<label for>` 关联
- `aria-invalid="true"` 当 error

---

### 8.15 `Toast`（Sonner 通用反馈）

**8.15.1 用途**
通用 Toast（错误 / 成功 / 信息）。

**8.15.2 对外契约**

| 类别 | 项 | 说明 |
|---|---|---|
| Props | `type` | `'error' \| 'success' \| 'info' \| 'warning'` |
| Props | `message` | string |
| Props | `duration` | number（ms，默认 4000） |
| Props | `action` | `{ label, onClick }` \| null |
| API | `toast.error(msg, opts?)` / `toast.success(...)` / 等 | 全局 API |

**8.15.3 视觉态全集**

| 态 | 触发条件 | 视觉 |
|---|---|---|
| `error` | `type == 'error'` | 左侧红条 + 错误图标 |
| `success` | `type == 'success'` | 左侧绿条 + ✓ |
| `info` | `type == 'info'` | 左侧灰条 + ℹ |
| `warning` | `type == 'warning'` | 左侧黄条 + ⚠ |

**8.15.4 联动矩阵**：无（被外部调用）。

**8.15.5 边界条件**
- 多 Toast 堆叠：最多 3 个同时显示，超出排队
- 用户点击 × 立即关闭
- `duration == 0` = 不自动关闭（需用户手动）

**8.15.6 无障碍**
- `role="status"` 或 `role="alert"`（error/warning 用 alert）
- `aria-live="polite" / "assertive"`

---

### 8.16 `Dialog`（模态对话框）

**8.16.1 用途**
模态对话框（ThemeEditor / ImportTheme / 断开确认 等）。

**8.16.2 对外契约**

| 类别 | 项 | 说明 |
|---|---|---|
| Props | `open` | boolean |
| Props | `title` | string |
| Props | `description` | string |
| Props | `children` | React 子节点 |
| Props | `footer` | React 子节点（按钮组） |
| Props | `onClose` | () => void |
| Props | `maskClosable` | boolean（默认 true） |

**8.16.3 视觉态全集**

| 态 | 触发条件 | 视觉 |
|---|---|---|
| `closed` | `open == false` | 隐藏 |
| `opening` | 打开过渡中 | fade-in 150ms |
| `open` | 打开 | 居中 + backdrop blur |
| `closing` | 关闭过渡中 | fade-out 150ms |

**8.16.4 联动矩阵**

| Source Event | 字段 | 同步方式 |
|---|---|---|
| 用户点 Esc / 关闭按钮 | `open = false` | patch |
| 用户点 backdrop | `open = false`（若 maskClosable） | patch |

**8.16.5 边界条件**
- 同时仅一个 Dialog 打开（新的覆盖旧的）
- Esc 关闭最上层
- 打开时禁止主窗口滚动

**8.16.6 无障碍**
- `role="dialog" aria-modal="true" aria-labelledby aria-describedby`
- 焦点陷阱（Tab 在 Dialog 内循环）
- 打开时焦点移到第一个可交互元素；关闭时焦点回到触发元素

---

### 8.17 `Progress`（进度条）

**8.17.1 用途**
扫描倒计时进度条。

**8.17.2 对外契约**

| 类别 | 项 | 说明 |
|---|---|---|
| Props | `value` | number (0~100) |
| Props | `duration` | number（ms，扫描总时长） |
| Props | `indeterminate` | boolean |

**8.17.3 视觉态全集**

| 态 | 触发条件 | 视觉 |
|---|---|---|
| `default` | 初始 | 4px 高条 + accent gradient |
| `indeterminate` | 不知道进度 | pulse 动画 |

**8.17.4 联动矩阵**

| Source Event | 字段 | 同步方式 |
|---|---|---|
| 扫描计时器 | `value` | patch（每 100ms） |
| 扫描完成 | 隐藏 | toggle |

**8.17.5 边界条件**
- 进度条满 = 扫描完成（5s）

**8.17.6 无障碍**
- `<progress>` 语义标签

---

### 8.18 `Alert`（设备故障 / 扫描失败）

**8.18.1 用途**
错误提示卡（红色 Alert）。

**8.18.2 对外契约**

| 类别 | 项 | 说明 |
|---|---|---|
| Props | `title` | string |
| Props | `description` | string |
| Props | `variant` | `'error' \| 'warning' \| 'info'` |
| Props | `dismissible` | boolean |
| Emit | `onDismiss()` | — |

**8.18.3 视觉态全集**

| 态 | 触发条件 | 视觉 |
|---|---|---|
| `error` | `variant == 'error'` | 红色边框 + 错误图标 |
| `warning` | `variant == 'warning'` | 黄色边框 + ⚠ |
| `info` | `variant == 'info'` | 蓝色边框 + ℹ |

**8.18.4 联动矩阵**

| Source Event | 字段 | 同步方式 |
|---|---|---|
| `device-fault` | 更新设备页故障 Alert | patch |
| 用户点 × | 移除 | remove |

**8.18.5 边界条件**
- 多个 Alert 堆叠：最多 3 个同时显示
- 设备故障 Alert 随连接解除清除。USB 的故障位归零时也会清除。

**8.18.6 无障碍**
- `role="alert"` + `aria-live="assertive"`

---

### 8.19 `Tag`（状态标签）

**8.19.1 用途**
状态标签（已连接 / 未连接 / 当前使用 / 预留）。

**8.19.2 对外契约**

| 类别 | 项 | 说明 |
|---|---|---|
| Props | `variant` | `'default' \| 'accent' \| 'warn' \| 'destructive'` |
| Props | `withDot` | boolean |
| Props | `dotAnimation` | `'pulse' \| 'static' \| 'none'` |

**8.19.3 视觉态全集**

| 态 | 触发条件 | 视觉 |
|---|---|---|
| `default` | 初始 | bg + fg-2 + 边框 |
| `accent` | `variant == 'accent'` | accent-soft + accent 文本 + dot |
| `warn` | `variant == 'warn'` | warn 配色 |
| `destructive` | `variant == 'destructive'` | 红色配色 |
| `pulse` | `dotAnimation == 'pulse'` | dot 闪烁（仅 accent + warn） |

**8.19.4 联动矩阵**：纯展示。

**8.19.5 边界条件**
- 长文本截断 + tooltip

**8.19.6 无障碍**
- `<span>` 纯展示

---

### 8.20 `CodeBlock`（JSON 配置折叠展示 + 复制）

**8.20.1 用途**
Integrations 页 JSON 配置展示：折叠 + 复制。

**8.20.2 对外契约**

| 类别 | 项 | 说明 |
|---|---|---|
| Props | `code` | string（JSON 文本） |
| Props | `language` | `'json' \| 'toml'`（默认 json） |
| Props | `collapsible` | boolean |
| Props | `defaultCollapsed` | boolean |

**8.20.3 视觉态全集**

| 态 | 触发条件 | 视觉 |
|---|---|---|
| `collapsed` | 默认折叠 | 仅 summary "查看配置" |
| `expanded` | 用户点击 | pre + 复制按钮 |
| `copied` | 复制成功 | 按钮文字 "已复制" 2 秒后恢复 |

**8.20.4 联动矩阵**

| Source Event | 字段 | 同步方式 |
|---|---|---|
| 用户点复制 | 写入剪贴板 | （外部） |

**8.20.5 边界条件**
- `code` 长度 > 5KB → 横向滚动 + 折叠默认展开（避免折叠无用）

**8.20.6 无障碍**
- `<details>` / `<summary>` 原生语义

---

### 8.21 `SignalBars`（4 格信号条）

**8.21.1 用途**
设备信号强度展示。

**8.21.2 对外契约**

| 类别 | 项 | 说明 |
|---|---|---|
| Props | `rssi` | number \| null |
| Props | `levels` | number（格数，默认 4） |

**8.21.3 视觉态全集**

| 态 | 触发条件 | 视觉 |
|---|---|---|
| `strong` | `rssi > -60` | 4 格全亮 accent |
| `medium` | `-60 >= rssi > -75` | 3 格亮 + 1 格灰 |
| `weak` | `-75 >= rssi > -85` | 2 格亮 + 2 格灰 |
| `poor` | `rssi <= -85` | 1 格亮 + 3 格灰 |
| `unknown` | `rssi == null` | 4 格全灰 |

**8.21.4 联动矩阵**

| Source Event | 字段 | 同步方式 |
|---|---|---|
| 设备能力变化 | `rssi` | patch |

**8.21.5 边界条件**
- RSSI 值映射：>-60 强、-60~-75 中、-75~-85 弱、<=-85 极弱

**8.21.6 无障碍**
- 视觉信号 + 文字 "信号 <strong/medium/weak/poor>"
- 色盲不影响（格数即信号强度）

---

## 9. 组件生命周期与资源清理

> V1.1 增量章节。定义每个 L4 组件的 mount / update / unmount 行为 + 资源清理契约。
> 配套代码：`useEffect` cleanup 函数、`AbortController`、`unlisten` 句柄等。

### 9.1 组件生命周期三阶段

每个有副作用的组件（L2 页面层 + L3 区域层 + L4 通用组件库中带订阅/计时器/监听的）必须实现以下三阶段契约：

```
[Mount]
  ↓ 初始化 props 派生 state
  ↓ 注册事件订阅 / 启动计时器 / 建立 IPC channel
  ↓ 触发首次渲染
[Update]
  ↓ props 变化 → 重新派生 state（useMemo / useCallback 避免不必要渲染）
  ↓ state 变化 → 触发重渲染
  ↓ 订阅 event 触发 → 同步更新 state
[Unmount]
  ↓ 取消所有事件订阅（unlisten）
  ↓ 清理所有计时器（clearTimeout / clearInterval）
  ↓ 取消所有 in-flight 请求（AbortController）
  ↓ 释放所有引用（refs = null）
```

### 9.2 资源清理检查清单

每个组件 unmount 时必须清理的资源：

| 资源类型 | 来源 | 清理方式 |
|---|---|---|
| Tauri event 订阅 | `listen(eventName, handler)` | 返回的 `UnlistenFn` 在 cleanup 中调用 |
| Tauri command 调用 | `invoke(cmd, args)` | AbortController 或 timeout |
| `setTimeout` / `setInterval` | 扫描倒计时、Toast 关闭、Toast 自动消失 | `clearTimeout` / `clearInterval` |
| `requestAnimationFrame` | 呼吸/闪烁动画 | `cancelAnimationFrame` |
| 焦点监听 | `document.addEventListener('focus', ...)` | `removeEventListener` |
| 全局键盘监听 | Dialog 快捷键、Preview 数字键 | `removeEventListener('keydown', ...)` |
| `ResizeObserver` / `IntersectionObserver` | 响应式布局 | `disconnect()` |
| `WebSocket` / `EventSource` | V2 实时推送 | `close()` |
| 第三方库实例 | Sonner / Tailwind / Lucide | 包内自带 cleanup（无需手动） |
| 内部 ref | DOM ref、对象 ref | `ref.current = null` |

### 9.3 事件订阅的精确生命周期

```typescript
// 推荐模式：useEffect + listen + cleanup
useEffect(() => {
  const unlisten = listen<TEventPayload>('event-name', (event) => {
    // 处理事件
  });
  return () => {
    unlisten.then((fn) => fn());  // 取消订阅
  };
}, []);  // 空依赖：仅 mount/unmount 时执行

// 多事件订阅模式
useEffect(() => {
  const unlistens: UnlistenFn[] = [];
  listen('event-a', handlerA).then((fn) => unlistens.push(fn));
  listen('event-b', handlerB).then((fn) => unlistens.push(fn));
  return () => {
    unlistens.forEach((fn) => fn());
  };
}, []);
```

### 9.4 计时器与异步请求的统一模式

```typescript
useEffect(() => {
  const controller = new AbortController();
  const timer = setTimeout(async () => {
    try {
      await invoke('some_command', { args }, { signal: controller.signal });
    } catch (err) {
      if (err.name !== 'AbortError') {
        toast.error('操作失败');
      }
    }
  }, 1000);
  return () => {
    clearTimeout(timer);
    controller.abort();
  };
}, [deps]);
```

### 9.5 焦点与键盘监听的清理

Dialog / Preview 页等需要全局键盘监听的组件：

```typescript
useEffect(() => {
  if (!open) return;
  const handler = (e: KeyboardEvent) => {
    if (e.key === 'Escape') onClose();
    if (e.key === '1') handleState('IDLE');
    // ...
  };
  document.addEventListener('keydown', handler);
  return () => document.removeEventListener('keydown', handler);
}, [open, onClose]);
```

### 9.6 Toast 的自动关闭

Toast 组件（Sonner）自带 lifecycle 管理：

- 显示 → duration ms 后自动关闭（默认 4000）
- 错误 Toast 默认 duration = 6000（多给用户读时间）
- 用户点击 × 立即关闭
- `duration = 0` 表示不自动关闭（必须用户手动）
- 多个 Toast 堆叠：最多 3 个同时显示；超出排队等待
- 路由切换时：当前页面的 Toast 不主动清理（Sonner 默认跨页面持续），V2 评估是否路由切换时清空

### 9.7 Dialog 的焦点陷阱与还原

打开 Dialog 时：
1. 记录当前 focus 元素：`document.activeElement`
2. 移动焦点到 Dialog 内第一个可交互元素
3. Tab 键在 Dialog 内循环（不跳出）

关闭 Dialog 时：
1. 焦点还原到打开前的元素
2. 移除全局键盘监听（Esc 关闭）

### 9.8 组件实例复用与重置

某些 L4 组件在 props 变化时不重新 mount 而是复用，需显式重置 state：

| 组件 | props 变化 | 重置行为 |
|---|---|---|
| `ThemeEditor` | `editingState` 变化 | 局部 state 重置；保留 `STATE_DATA` |
| `Dialog` | `open` true→false→true | 子组件 state 重置（key 变化） |
| `ScanResultList` | `scanning` false→true | 清空上次结果 |
| `LightDot` | `color` 变化 | CSS 过渡自动；无需手动 |

### 9.9 内存泄漏自检清单

每次 PR 涉及组件改动时，由 reviewer 检查：

- [ ] 所有 `listen` 都有对应 `unlisten`
- [ ] 所有 `setTimeout` / `setInterval` 在 cleanup 中清理
- [ ] 所有 `addEventListener` 在 cleanup 中移除
- [ ] 所有 async 操作有 AbortController 或 timeout 保护
- [ ] Dialog 关闭后焦点正确还原
- [ ] 没有循环引用（如 useRef 引用自己）
- [ ] 大对象（如主题 JSON 完整内容）在 unmount 时解除引用

---

## 10. 变更日志

| 版本 | 日期 | 变更 |
|---|---|---|
| V1.53 | 2026-12-31 | 对齐报告。§5.3 明确首次调用和非持有者回调的边界。已核对 §3 事件、§4 错误码与蓝牙结果码、§6 至 §8 主题字段及 ADR、KAD 编号，IPC 继续使用 `ADAPTER_COMMAND_FAILED`。 |
| V1.52 | 2026-12-31 | 对齐报告。§2.2、§5.3、§6.5、§7.4 对齐会话归属和第六张接入卡。已核对 §3 与 IPC §5 的事件、§4.1 与 IPC §4 的错误码、§4.2 与蓝牙 V0.4 §3.6 的结果码、§6 至 §8 的主题字段，以及 ADR 和 KAD 引用。 |
| V1.51 | 2026-11-21 | 对齐报告。§3.2、§3.4、§4.3.1、§6.3、§7.2 和 §8.18 同步 USB 故障、蜂鸣读回和独立发现。已核对 §3 IPC 事件、§4.1 错误码、§4.2 蓝牙结果码、§6～§8 主题字段和 ADR/KAD 引用。 |
| V1.50 | 2026-11-21 | 对齐报告。§3.2、§4.1、§4.3.1、§5.2、§6.3 和 §7.2 同步 USB 快照、连接、状态读回及设备列表。核对 §3 IPC 事件、§4.1 错误码、§4.2 蓝牙结果码、§6～§8 主题字段和 ADR/KAD 引用。 |
| V1.49 | 2026-11-21 | 对齐报告。§3.2 补齐启动恢复的 IPC 字段及原因值。§4.3 校准蓝牙握手已实现步骤和手动连接失败反馈，§5.2 和 §6.3 补齐等待设备的展示条件。已核对 §3 IPC 事件、§4.1 错误码、§4.2 蓝牙结果码、§6～§8 主题字段及 ADR/KAD 引用。 |
| V1.48 | 2026-11-19 | 对齐报告。§5.3 和 §6.2 同步完成驻留到期后进入 `WAITING` 的状态流转与预览。§3 IPC 事件、§4.1 错误码、§4.2 蓝牙结果码、§6～§8 主题字段及 ADR/KAD-21 引用均已核对。 |
| V1.47 | 2026-11-19 | 对齐报告。§3.6 移除旧端口设置，§4.1 补齐 IPC 错误码，§5.3 修复 ADR 链接并校准最近活动仲裁与驻留到期行为，§6.2 修正模拟灯的主题规范引用。§3 IPC 事件、§4.1 AppError.code、§4.2 蓝牙结果码、§6～§8 主题字段及 ADR/KAD 引用均已核对。 |
| V1.46 | 2026-09-12 | §3/§4.4.1/§6.3 新增启动期长期恢复和 `waitingForDevice` 视觉态，与运行中 `reconnecting` 分离。对齐报告（变更后自动，5 项语义硬检查通过）：§3 Source Event `device-connection-changed` 存在于 ipc-contract §5，字段与 reason 已同步；§4.1 AppError.code 未变；§4.2 蓝牙 result code 未变且与 V0.4 §3.6 一致；§6～§8 未新增主题字段；ADR-0007、KAD-20 引用有效。 |
| V1.45 | 2026-09-12 | §6.4/§7.3 将 ThemeGrid 从固定三列改为以 280px 卡片宽度为基准的自适应列数；用户主题操作区改为应用按钮独占首行、导出与删除等分次行，保证按钮在卡片内。对齐报告（变更后自动，5 项语义硬检查通过）：§3 Source Events 未变且均存在于 ipc-contract §5；§4.1 AppError.code 未变且均存在于 ipc-contract §4；§4.2 蓝牙 result code 未变且与 V0.4 §3.6 一致；§6~§8 未新增或修改主题字段；ADR-0001~0006、KAD-01~17 引用有效。 |
| V1.44 | 2026-09-08 | §3.1/§6.2 将 Dashboard 固定 `TrafficBadge` 替换为随 `business-state-changed` 和 `theme-changed` 更新的 `SceneLightPreview`；与主题编辑器共享 V0.4 曲线模拟，覆盖有限重复、结束电平和 `transition_ms`，声音仅作配置标记；`hold_ms` 保持 Rust 唯一事实源。对齐报告（变更后自动，5 项语义硬检查通过）：§3 Source Events 与 ipc-contract §5 一致；§4.1 AppError.code 未变且与 ipc-contract §4 一致；§4.2 result code 未变且与 V0.4 §3.6 一致；§6~§8 使用字段均存在于 theme-format；ADR-0001~0006、KAD-01~17 引用有效。 |
| V1.43 | 2026-09-05 | §6.6/§7.6 新增应用更新 SettingRow：启动延迟与缓存检查、手动检查、多元数据源竞争、国内镜像下载探测、Release 页面兜底；不自动安装。对齐报告（变更后自动，5 项语义硬检查通过）：§3 Source Events 与 ipc-contract §5 一致；§4.1 新增 `UPDATE_CHECK_FAILED` 并已同步 ipc-contract §4；§4.2 蓝牙 result code 与 V0.4 §3.6 一致；§6~§8 未新增主题字段；ADR-0001~0006、KAD-01~17 引用有效。 |
| V1.42 | 2026-09-05 | §6.5 将 IntegrationCard 的完整托管状态文案改为“配置已写入”，新增 `manual-step` / `ready-to-verify` 两类下一步区域：Codex 信任 Hook、TraeCode 开启全局 Hook、Qoder 无额外操作、Claude Code 直接验证；禁止把不可观测的第三方设置伪装为自动完成。对齐报告（变更后自动，5 项语义硬检查通过）：§3 Source Events 与 ipc-contract §5 一致；§4.1 AppError.code 未变；§4.2 蓝牙 result code 与 V0.4 §3.6 一致；§6~§8 未新增主题字段；ADR-0001~0006、KAD-01~17 引用有效。 |
| V1.41 | 2026-09-05 | §6.5 新增 TraeCode IntegrationCard，沿用既有连接、确认安装、断开及无障碍契约；配置路径为 `~/.trae-cn/hooks.json`，不依赖 Claude Hook 导入。对齐报告（变更后自动，5 项语义硬检查通过）：§3 Source Events 与 ipc-contract §5 一致；§4.1 AppError.code 未变；§4.2 蓝牙 result code 与 V0.4 §3.6 一致；§6~§8 未新增主题字段；ADR-0001~0006、KAD-01~17 引用有效。 |
| V1.40 | 2026-09-05 | Qoder IntegrationCard 增加国际版/国内版双路径契约：存在性驱动目标选择，并存时展示全部路径并要求全部 Hook 完整。对齐报告：§3 IPC Source Events 未变且均存在于 ipc-contract §5；§4.1 AppError.code 未变；§4.2 result code 与蓝牙 V0.4 §3.6 一致；§6~§8 未新增主题字段；KAD-16 引用有效。 |
| V1.39 | 2026-09-05 | IntegrationCard 正式增加 Qoder：接入页四张卡均可连接，Qoder 通过 Adapter 0.1.5 管理 `~/.qoder/settings.json`，桌面端与 CLI 共用兼容 Hooks。对齐报告：§3 IPC Source Events 未变且均存在于 ipc-contract §5；§4.1 AppError.code 未变；§4.2 result code 与蓝牙 V0.4 §3.6 一致；§6~§8 未新增主题字段；KAD-15 引用有效。 |
| V1.38 | 2026-09-05 | 附近设备仅展示 `recognized === true` 的状态灯候选，过滤后为空时展示状态灯空态；保留记忆关系与 RSSI 排序。对齐报告：§3 IPC events、§4.1 错误码、§4.2 蓝牙 result 名称核对通过；§6~§8 主题字段未变且引用存在；ADR/KAD 引用有效。同步澄清 ipc-contract §2.3：扫描标记按广播名前缀计算，连接后服务发现与握手负责验证。 |
| V1.37 | 2026-09-05 | 运行环境卡新增常驻接入原理说明：npm 包链接、Hook 状态流、Node/npm 依赖和首次安装确认；中性底色与错误告警区分，流程自适应换行，外链失败内联反馈。对齐报告：§3 IPC events、§4.1 错误码、§4.2 蓝牙 result 名称核对通过；§6~§8 仅增加说明区，未新增主题字段；ADR/KAD 引用有效。 |
| V1.36 | 2026-09-05 | 运行环境恢复闭环：请求/解析异常展示失败并可重试，保留旧结果；Node/npm 内联安装指引；Adapter 安装与升级分开标识；手动文件选择收纳到详情；恢复失败持久展示、取消不报成功，配置损坏优先引导重建。对齐报告：§3 IPC Source Events 均存在（prefers-color-scheme 为浏览器媒体查询，非 IPC event）；§4.1 错误码全部存在于 ipc-contract §4；§4.2 result 名称均存在于蓝牙 V0.4 §3.6；§6~§8 仅修改工具链展示，主题字段未变；ADR/KAD 引用有效。 |
| V1.35 | 2026-09-04 | §6.6/§7.6 移除设置页“连接安全”与“服务”分组，将 API 接口文档迁入“系统”并直接展示；系统项顺序统一为开机自启、外部运行环境、API 接口文档。对齐报告（变更后自动，5 项语义硬检查通过）：§3 Source Events 与 ipc-contract §5 一致；§4.1 AppError.code 未变且均存在于 ipc-contract §4；§4.2 蓝牙 result code 未变且与 V0.4 §3.6 一致；§6~§8 未新增主题字段且与 theme-format 一致；ADR-0001~0006、KAD-01~14 引用有效。 |
| V1.34 | 2026-09-04 | §6.5 新增 WorkBuddy IntegrationCard，沿用既有连接、确认安装、断开及无障碍契约；配置路径为 `~/.workbuddy/settings.json`。对齐报告（变更后自动，5 项语义硬检查通过）：§3 Source Events 与 ipc-contract §5 一致；§4.1 AppError.code 未变；§4.2 蓝牙 result code 与 V0.4 §3.6 一致；§6~§8 未新增主题字段；ADR-0001~0006、KAD-01~14 引用有效。 |
| V1.33 | 2026-09-04 | §6.3 补充 Dashboard DeviceCard 长名称边界：名称最多两行并提供全文提示，连接状态与电量拆为独立元信息行，电量和导航箭头保持可见。对齐报告（变更后自动，5 项语义硬检查通过）：§3 Source Events 与 ipc-contract §5 一致；§4.1 AppError.code 未变；§4.2 蓝牙 result code 与 V0.4 §3.6 一致；§6~§8 未新增主题字段；ADR-0001~0006、KAD 引用有效。 |
| V1.32 | 2026-09-04 | §4.1/§6.7 将 Node/npm 兼容性收敛为真实执行能力：`mixedInstallation` 仅诊断，不再阻塞自动选择或进入 recovery。对齐报告（变更后自动）：§3 Source Events 未变且与 ipc-contract §5 一致；§4.1 未新增错误码，`NPM_NOT_FOUND` 仍存在于 ipc-contract §4；§4.2 蓝牙 result code 未变；§6~§8 未新增主题字段；ADR-0006 追加决策可解析，KAD 引用未变。 |
| V1.31 | 2026-09-01 | §3.3/§6.3 修复电池存在性、运行时在位与百分比测量值的语义混淆；Dashboard 与 Devices 共用四态派生模型，事件和快照补齐 `capabilityBits` / `batteryMv`。对齐报告（变更后自动，5 项语义硬检查通过）：§3 Source Events 与 ipc-contract §5 一致（`device-power-changed` payload 已同步）；§4.1 错误码未变；§4.2 result code 未变且与蓝牙 V0.4 §3.6 一致；§6~§8 主题字段未变；ADR-0001~0006、KAD 引用有效。 |
| V1.30 | 2026-08-31 | §7.2 增加附近设备稳定排序契约：已记住设备优先、已识别状态灯其次、同类按 RSSI 从强到弱，地址兜底；设备页提示与空态统一使用「状态灯」，移除 `AgentCore-Light` 字样。对齐报告（变更后自动，5 项语义硬检查通过）：§3 Source Events 与 ipc-contract §5 一致；§4.1 错误码未变；§4.2 result code 与蓝牙 V0.4 §3.6 一致；§6~§8 主题字段未变；ADR-0001~0006、KAD 引用有效。 |
| V1.29 | 2026-08-31 | §3.2/§5.2/§6.3/§7.2 分离设备记忆状态与真实连接状态：Devices 页增加由 `rememberedDevice` 驱动的常驻 ManagedDeviceCard，离线仍可重连/忘记；扫描项仅在 `connected && address 相同` 时显示已连接，历史设备离线时显示已记住/重新连接；全量快照补齐 `reconnecting` 以支持事件丢失后的自愈。对齐报告（变更后自动，5 项语义硬检查通过）：§3 Source Events 与 ipc-contract §5 一致（无新增事件，既有字段已同步）；§4.1 错误码均存在于 ipc-contract §4；§4.2 蓝牙 result code 与 V0.4 §3.6 一致；§6~§8 主题字段未变且与 theme-format 一致；ADR-0001~0006、KAD 引用有效。 |
| V1.28 | 2026-08-30 | §4.1 新增 `ADAPTER_UPDATE_FAILED`；§6.7 增加 Settings `AdapterUpdateControl` 契约：用户触发 registry 查询、兼容精确版本升级、完成后重解析与 doctor，无后台自动更新。对齐报告（变更后自动，5 项语义硬检查通过）：§3 Source Events 与 ipc-contract §5 一致（无新增事件）；§4.1 错误码均存在于 ipc-contract §4；§4.2 蓝牙 result code 与 V0.4 §3.6 一致；§6~§8 主题字段未变且与 theme-format 一致；ADR-0001~0006、KAD 引用有效。 |
| V1.27 | 2026-08-30 | 工具链核心不变量收敛：§4.1 增加 `TOOLCHAIN_STORE_INVALID` 显式恢复；§6.5 将 `adapter_incompatible` 纳入确认升级；§6.7 增加 `store_invalid` 只读保护态。对齐报告（变更后自动，5 项语义硬检查通过）：§3 Source Events 与 ipc-contract §5 一致（无新增事件）；§4.1 错误码均存在于 ipc-contract §4；§4.2 蓝牙 result code 与 V0.4 §3.6 一致；§6~§8 主题字段未变且与 theme-format 一致；ADR-0001~0006、KAD 引用有效。 |
| V1.26 | 2026-08-30 | 工具链发现落地（ADR-0006）：新增 §6.7 `RuntimeEnvironmentCard` 组件契约（摘要/恢复卡/手动选择路径/详情列表）；§6.5 IntegrationCard 增加安装确认态（confirmPending）与工具链 Invokes；§4.1 失败路径矩阵新增 `NODE_NOT_FOUND` / `NODE_INCOMPATIBLE` / `NPM_NOT_FOUND`（工具链语义）/ `TOOLCHAIN_OVERRIDE_INVALID` / `TOOLCHAIN_AMBIGUOUS` / `TOOLCHAIN_PERMISSION_DENIED` / `EXECUTABLE_TIMEOUT` 行。对齐报告（变更后自动，5 项语义硬检查通过）：§3 Source Events 与 ipc-contract §5 一致（无新增事件）；§4.1 全部错误码均存在于 ipc-contract §4（与 ADR-0006 新码同步）；§4.2 蓝牙 result code 与 V0.4 §3.6 一致（未触碰蓝牙章节）；§6~§8 主题字段与 theme-format 字段表一致（未触碰）；ADR-0001~0006、KAD-03/04/06/08/09/10/11/13 引用有效。 |
| V1.25 | 2026-08-30 | ThemeCard 为所有用户主题新增导出操作与 exporting 态；系统保存窗口取消静默，成功/失败 Toast 反馈，Rust 强制保护内置主题。对齐报告：§3 Source Events 与 ipc-contract §5 一致；§4.1 AppError.code 均存在于 ipc-contract §4；§4.2 蓝牙 result code 与 V0.4 §3.6 一致；§6~§8 主题字段未变；ADR/KAD 引用有效。 |
| V1.24 | 2026-08-30 | ThemeCard 为用户主题新增删除操作与 deleting 态；新增 DeleteThemeDialog，当前主题删除会自动回退 default；Rust 端强制保护内置主题。对齐报告：§3 Source Events 与 ipc-contract §5 一致；§4.1 AppError.code 未新增；§4.2 蓝牙 result code 与 V0.4 §3.6 一致；§6~§8 主题字段未变；ADR/KAD 引用有效。 |
| V1.23 | 2026-08-30 | 设置页移除仲裁 ModeOption；最近活动成为唯一策略（ADR-0005 / KAD-13）。对齐报告：§3 Source Events 与 ipc-contract §5 一致；§4.1 AppError.code 未变；§4.2 蓝牙 result code 与 V0.4 §3.6 一致；§6~§8 主题字段未变；ADR/KAD 引用有效。 |
| V1.22 | 2026-08-22 | KAD-12 仲裁语义澄清：§6.6.5 明确同一工具按最新生命周期状态推进，两个 ModeOption 只决定多个工具冲突时的显示规则。对齐报告：§3 Source Events 与 ipc-contract §5 一致；§4.1 AppError.code 未变；§4.2 蓝牙 result code 与 V0.4 §3.6 一致；§6~§8 主题字段未变；ADR/KAD 引用有效，新增 KAD-12 可解析。 |
| V1.21 | 2026-08-22 | §6.5 IntegrationCard 切换为 Node Adapter 一键连接/断开契约，移除复制配置、伪测试及固定 Codex Desktop 限制；§6.6 设置页不再提供端口编辑。对齐报告：§3 Source Events 未变且均存在于 ipc-contract §5；Adapter AppError.code 已同步 ipc-contract §4；蓝牙 result code 与 V0.4 §3.6 一致；§6~§8 未新增主题字段；ADR-0001/0002/0003/0004、KAD-03/04/06/08/09/10/11 引用有效。 |
| V1.20 | 2026-08-22 | §6.6/§7.6 新增 Hook API 文档快捷入口契约：使用实际 `service.port` 在默认浏览器打开 `/docs/`，补齐 loading、disabled 与失败 Toast。对齐报告：§3 Source Events 未变且均存在于 ipc-contract §5；§4.1 未新增 AppError.code；§4.2 蓝牙 result code 与 V0.4 §3.6 一致；§6~§8 未新增主题字段，与 theme-format 一致；ADR-0001/0002/0003/0004、KAD-03/04/06/08/09/10 引用有效。 |
| V1.19 | 2026-08-22 | 设备与服务闭环：§3.2 扩展主动断开/忘记 reason；§3.6 新增 `portPreference` 热重启联动；§5.2/§6.3 实装断开、忘记与连接代次取消重连。对齐报告：§3 Source Events 均存在于 ipc-contract §5；§4.1 AppError.code 均在 ipc-contract §4；蓝牙 result code 与 V0.4 §3.6 一致；§6~§8 主题字段与 theme-format 一致；ADR-0001/0002/0003/0004、KAD-03/04/06/08/09/10 引用有效。 |
| V1.18 | 2026-08-22 | 全页面 UX review 优化：§6.1 将版本/端口折叠为高级信息；§6.5 更新 incompatible/reserved 支持状态和动作可用性；§6.6/§7.6 将仲裁与接入保护改写为用户语言并折叠服务端口；§7.2 补扫描最短反馈；§7.4 隐藏未支持客户端的无效操作；§7.5 区分状态模拟与设备试听；§8.5 熄灯态隐藏不可生效的颜色/亮度控件。对齐报告（变更后自动，5 项语义硬检查通过）：§3 Source Events 均存在于 ipc-contract §5（无新增事件）；§4.1 AppError.code 均在 ipc-contract §4（错误路径未变）；§4.2 result code 与蓝牙 V0.4 §3.6 一致（协议行为未变）；§6~§8 的 `leds` / `high` / `brightness` 与 theme-format 字段一致；ADR-0001/0002/0003/0004、KAD-03/04/06/08/09 引用有效。 |
| V1.17 | 2026-08-22 | 主题创作器关闭与熄灯交互修复：§5.4 取消/关闭/Esc 改为应用内放弃修改确认 Dialog；§8.5 明确颜色不支持 alpha，“透明/无颜色”以灯轨 `null` 表达并提供点亮/熄灭双向控制。对齐报告（变更后自动，5 项语义硬检查通过）：§3 Source Events 均存在于 ipc-contract §5（无新增事件）；§4.1 AppError.code 均在 ipc-contract §4（错误路径未变）；§4.2 result code 与蓝牙 V0.4 §3.6 一致；§6~§8 的 `leds` / `high` 与 theme-format 字段一致；ADR-0001/0002/0003/0004、KAD-03/04/06/08/09 引用有效。 |
| V1.16 | 2026-08-22 | 主题创作器布局 review 优化：§5.4 补充逐灯精确调整 disclosure、借用效果 accordion 与预览状态标题契约；进阶入口移至基础编辑末尾，展开内容与触发器相邻，且不使用主操作色。对齐报告（变更后自动，5 项语义硬检查通过）：§3 Source Events 均存在于 ipc-contract §5（无新增事件）；§4.1 AppError.code 均在 ipc-contract §4（错误路径未变）；§4.2 result code 与蓝牙 V0.4 §3.6 一致（协议行为未变）；§6~§8 主题字段与 theme-format 字段表一致（未增删字段）；ADR-0001/0002/0003/0004、KAD-03/04/06/08/09 引用有效。 |
| V1.15 | 2026-08-22 | 主题创作器组件契约重构（以代码为事实源，用户触发审计）：§8.3 `StateTab` 改名为 `StateChip`，契约改为中文名+编码+状态色点；§8.4 `MotionPresetCard` 补充 `curve` prop 与"主导曲线判定 + 三灯一起应用"边界；§8.5 `ColorPickerRow` 改名为 `LedColorRow`，新增 `off` 态（`leds[i]==null` → 虚线色板 + 熄灭标签）与 `advanced` 态；§8.4/8.5 注明软件动画预览（LivePreview）按真实曲线/周期/相位/亮度模拟。对齐报告（变更后自动，5 项语义硬检查通过）：§3 Source Events 均存在于 ipc-contract §5（无新增事件）；§4.1 AppError.code 均在 ipc-contract §4（沿用 `THEME_INVALID` / `CONFLICT` / `BAD_REQUEST` / `INTERNAL`）；§4.2 result code 与蓝牙 V0.4 §3.6 一致（本次未触碰蓝牙章节）；§6~§8 主题字段与 theme-format 字段表一致（仅 UI 改名，字段未变）：`curve / low / high / brightness / period_ms / phase_deg / duty_percent / repeat / end_level / transition_ms / hold_ms / buzzer.segments` 均在 DTO Schema；ADR-0001/0002/0003/0004、KAD-03/04/06/08/09 引用有效。 |
| V1.14 | 2026-08-21 | 外观模式实装（亮/暗/跟随系统，用户触发）：§3.6 配置层联动表新增 `themeMode` 行（`html[data-theme]` + Settings 卡片选中态）；§7.6 Settings 区域显示组加入 themeMode；§7.6.2 补充三张 ModeOption 卡片契约（`update_config(themeMode)` 持久化 + `prefers-color-scheme` 实时响应）；§8.11 SegControl 用途示例更新（外观模式改用卡片）。对齐报告（变更后自动，5 项语义硬检查通过）：§3 Source Events 均存在于 ipc-contract §5；§4.1 AppError.code 均在 ipc-contract §4（沿用 `BAD_REQUEST`）；§4.2 result code 与蓝牙 V0.4 §3.6 一致；§6~§8 主题字段与 theme-format 字段表一致；ADR-0001/0002/0003/0004、KAD-03/04/06/08/09 引用有效。 |
| V1.13 | 2026-08-21 | 设置页 UI 对账（以代码为事实源，用户触发审计）：§3.6 `arbitrationMode` 联动目标更新为选项卡片；§6.6 `SettingRow` 契约改为 `icon/title/description?/stacked?/children`；§7.6 Settings 区域补充仲裁模式选项卡片（ModeOption）与当前主题预览入口；§8.12 Switch 补开启态视觉；§8.13 Select 注明仲裁模式已改用卡片；§7.5 快捷键引用从失效的 §13.8 修正为附录 A.8。5 项语义硬检查通过：§3 Source Events 均存在于 ipc-contract §5（含新增 `open-config`）；§4.1 AppError.code 均在 ipc-contract §4；§4.2 result code 与蓝牙 V0.4 §3.6 一致；§6~§8 主题字段与 theme-format 字段表一致；ADR-0001/0003/0004、KAD-04/06/08/09 引用有效。 |
| V1.12 | 2026-08-21 | G-06 开机自启实装对账（KAD-09 / ADR-0004）：§3.6 配置层联动表新增 `autostart` 行并移除 P2 标注；§6.6.5 边界条件改为真实切换 + `AUTOSTART_FAILED` 失败路径；§7 Settings 组 autostart 由禁用态改为可切换。5 项语义硬检查通过：§3 Source Events 均存在于 ipc-contract §5；§4.1 AppError.code 均在 ipc-contract §4（含新增 `AUTOSTART_FAILED`）；§4.2 result code 与蓝牙 V0.4 §3.6 一致；§6~§8 主题字段与 theme-format 字段表一致；ADR-0001/0003/0004、KAD-04/06/08/09 引用有效。同步修正版本头漂移（V1.10 → V1.12）。 |
| V1.11 | 2026-08-21 | 断连 UX 闭环：§3.2 payload 增加 `reconnecting` / `reason`（值域 `link_lost` / `reconnect_failed`，由 Rust 侧 emit）；§4.4、§5.2 更新为前端 `Reconnecting` 视觉态与 Toast 已实装。5 项语义硬检查通过：§3 Source Events 均存在于 ipc-contract §5；§4.1 AppError.code 均在 ipc-contract §4；§4.2 result code 与蓝牙 V0.4 §3.6 一致；§6~§8 主题字段与 theme-format 字段表一致；ADR-0001/0003、KAD-04/06/08 引用有效。 |
| V1.10 | 2026-08-21 | G-04 托盘实装对账：§3.6 新增 `config-changed` 事件联动（✅，设置页与托盘共用 update_config 路径）；§5.1 窗口可见性状态机标注已实装（托盘「显示窗口」/「退出」/关窗隐藏/单实例聚焦）。5 项语义硬检查通过：§3 Source Events 均存在于 ipc-contract §5；§4.1 AppError.code 均在 ipc-contract §4；§4.2 result code 与蓝牙 V0.4 §3.6 一致；§6~§8 主题字段与 theme-format 字段表一致；ADR-0001/0003、KAD-04/06/08 引用有效。 |
| V1.9 | 2026-08-21 | 实现状态对账（G-01~G-03 闭环）：§3.2~§3.4 事件实现状态更新为 ✅；§3.7 协议主动事件全部接线（BUTTON_EVENT 仅日志）；§4.3 握手阶段 1~8 已实现；§4.4 断连监听与退避重连已实现（前端 Reconnecting 视觉态待办）；§5.2 `Connected ↔ Disconnected` 双向已实现。5 项语义硬检查通过：§3 Source Events 均存在于 ipc-contract §5；§4.1 AppError.code 均在 ipc-contract §4；§4.2 result code 与蓝牙 V0.4 §3.6 一致；§6~§8 主题字段与 theme-format 字段表一致；ADR-0001/0003、KAD-04/06/08 引用有效。 |
| V1.8 | 2026-08-21 | 实现状态对账（以代码为事实源，用户触发审计）：§3.2~§3.4、§3.7 标注事件未接线（`device-connection-changed` 仅连接方向；`device-power-changed` / `device-fault` / 协议主动事件未 emit）；§4.3 握手失败路径标注部分实现；§4.4 断连宽限、§5.2 `Reconnecting` 标注未实现。5 项语义硬检查通过：§3 Source Events 均存在于 ipc-contract §5；§4.1 AppError.code 均在 ipc-contract §4；§4.2 result code 与蓝牙 V0.4 §3.6 一致；§6~§8 主题字段与 theme-format 字段表一致；ADR-0001/0003、KAD-04/06/08 引用有效。 |
| V1.0 | 2026-08-20 | 首版：6 层金字塔 + 全局联动矩阵 + 失败路径矩阵 + 4 状态机 + L2/L3/L4 共 33 个组件详表 |
| V1.1 | 2026-08-20 | 增量：§9 组件生命周期与资源清理（mount/update/unmount 三阶段 + 资源清理检查清单 + 6 个常见模式 + 内存泄漏自检清单） |
| V1.2 | 2026-08-20 | 增量：AGENTS.md 新增"触发式双文档审计"条款——ipc-contract / theme-format / 蓝牙 V0.4 / ADR 变更前必须强制对齐 ui-interactions.md 与 ui-interaction-spec.md |
| V1.3 | 2026-08-20 | 重构：废除"季度 + 触发式"双条款，改为单一"内容驱动审计"——5 个内容信号触发（会话入口 / 变更前 / 变更后自动 / 用户触发 / 漂移信号），无时间边界 |
| V1.4 | 2026-08-20 | 对齐报告：前端实现后完成 5 项语义硬检查。§3 Source Events 全部存在于 ipc-contract §5；§4.1 AppError.code 全部存在于 ipc-contract §4；§4.2 result code 与蓝牙 V0.4 §3.6 一致；§6~§8 主题字段与 theme-format 一致；ADR / KAD 引用均可解析。修复 `badgeOrientation` IPC、`INTERNAL` 错误码与导航计数漂移。 |
| V1.5 | 2026-08-21 | 主题创作器重构：快速创作隐藏协议术语，以运动、速度、灯序和声音预设生成 SCENE；轨道工作台将相位改述为出场时间；状态 tab 支持自定义状态。对齐报告：§3 Source Events、§4.1 AppError、§4.2 result code、§6~§8 theme-format 字段和 ADR/KAD 引用五项均通过；`brightness` / `volume` 统一为 0~100。 |
| V1.6 | 2026-08-21 | 对齐报告：Theme JSON Schema 与主题指南落地后完成 5 项语义硬检查。§3 Source Events 均存在于 ipc-contract §5；§4.1 AppError.code 与 ipc-contract §4 一致；§4.2 result code 与蓝牙 V0.4 §3.6 一致（保留值 0x08 无 UI 行为）；§6~§8 使用的主题字段均存在于 theme-format 与 Theme Schema；ADR-0001/0003、KAD-04 引用有效。同步修正文档版本头漂移。 |
| V1.7 | 2026-08-21 | 对齐报告：主题定义迁移为 Rust DTO + JsonSchema 单一来源后完成 5 项语义硬检查。§3 Source Events、§4.1 AppError.code、§4.2 蓝牙 result code 均与上游契约一致；§6~§8 使用的字段完整存在于 DTO 生成的 Theme Schema；ADR/KAD 引用有效。强类型 `Curve` / `EndLevel` 的序列化值与现有 UI 一致，`LedTrackDef oneOf` 未改变交互契约。 |
