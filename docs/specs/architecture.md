# AI-Light 客户端技术架构（决策日志）

| 项目 | 内容 |
|---|---|
| 文档版本 | V1.0 |
| 文档性质 | **技术方案决策日志**（非蓝图式设计文档）——记录"为什么这么设计" |
| 方法论 | ADR（Nygard）+ Y-Statements 摘要 + MADR 备选记录 + RFC 2119 表述 |
| 生效日期 | 2026-08-19 |
| 上游 | `docs/requirements/product-boundary.md`（六层边界）、ADR-0001/0002/0003、hook-api V1.0、theme-format V1.0 |

> **写给谁**：未来接手开发的工程师、以及未来的自己。本文不描述系统现状（那是代码的事），只回答"每个技术决策为什么这么做、考虑过什么、后果是什么"。
> **未定稿处**：标 ⚠️ 的决策/假设需实现期或实测验证后回填结论。

---

## 1. 目的与读者

- **目的**：把六层边界（L1~L6）落地为 Tauri 代码结构时，需要做的**实现级架构决策**，逐条记录背景、决定、备选、后果
- **读者**：前端开发者（React 侧）、后端/协议开发者（Rust 侧）、适配器开发者、主题作者、维护者
- **不包含**：接口细节（见 hook-api.md / theme-format.md）、协议细节（见硬件 V0.4）、已定业务决策（见 ADR-0001/0002/0003）

## 2. 架构图景（六层 → 代码结构）

```text
┌────────────────────────────────────────────────────────┐
│ AI-Light（Tauri v2 应用）                              │
│                                                        │
│  Frontend — React 19 + TS（L5 展示层）                  │
│  ├─ 配置窗口：主题编辑器 / 设备管理 / 状态展示 / 手动触发 │
│  └─ 托盘菜单（常驻，窗口可关，Q2 落地）                  │
│        ▲           ▲                                   │
│        │ events    │ invoke                             │
│        │（状态推送）│（配置操作）                        │
│  Rust Core                                             │
│  ├─ L1 hook_server   HTTP 25679（hook-api V1.0）       │
│  ├─ L2 arbiter       最近活动仲裁（ADR-0005 / KAD-13） │
│  ├─ L2 theme         主题加载/校验/编译（theme-format） │
│  ├─ L3 protocol      V0.4 编解码（借鉴 pyPcTest 分层）  │
│  ├─ L3 transport     单 writer 队列 + 重试幂等          │
│  ├─ L4 ble           btpleug 设备管理/重连              │
│  ├─ config/logging/托盘/单实例                          │
│  └─ 唯一事实源：Rust 侧"当前业务状态 + 设备状态"        │
└────────────────────────────────────────────────────────┘
```

**模块对应表**（Rust `src-tauri/src/` 下）：

| 模块 | 层 | 职责（一句话） |
|---|---|---|
| `main.rs` / `app` | — | 应用入口、生命周期、托盘、单实例 |
| `hook_server` | L1 | HTTP 服务：/hook /api/status /api/health，token 校验 |
| `arbiter` | L2 | 状态仲裁：最近活动 → 当前业务状态（唯一事实源） |
| `theme` | L2 | 主题加载/整体校验/SCENE 编译（JSON → V0.4 字节） |
| `protocol` | L3 | 帧编解码、命令构造、结果码映射（纯函数，无 IO） |
| `transport` | L3 | 单 writer 发送队列、超时重试、幂等对账 |
| `ble` | L4 | btleplug 封装：扫描/连接/握手/断连重连 |
| `config` | — | config.json + themes/ 管理 |
| `logging` | — | tracing 初始化、滚动文件 |

---

## 3. 关键架构决策（KAD）

### KAD-01 BLE 访问层：btleplug

> **【摘要】** 在需要一套 Rust 代码覆盖 mac/win/linux 的 BLE 访问的背景下，我们决定采用 **btleplug**，以达成跨平台一致性与最小维护成本，接受其 Windows 服务缓存问题需自行规避（协议层已要求禁用缓存重新发现，pyPcTest/Bleak 有同款经验）。

- **背景**：设备为 GATT Server（BLE Peripheral）；客户端需扫描、连接、服务发现、Notify 订阅、Write。跨三平台。
- **决策**：使用 `btleplug`（MUST）。BLE 操作在独立异步执行器上运行，不得阻塞 Tauri 主线程与 command 线程（SHOULD：使用单独 tokio runtime 承载 btleplug 事件流）。
- **备选方案**：
  1. 各平台原生绑定（CoreBluetooth / WinRT / BlueZ 直写）——工作量 ×3，双端维护，否决
  2. Python sidecar（复用 pyPcTest 的 Bleak 栈）——双运行时、IPC 复杂度、分发体积，否决
- **后果**：跨平台一致性✅；Windows 服务缓存与偶发连接问题需专门处理⚠️；btleplug 事件循环与 Tauri async 的线程模型整合需 spike 验证⚠️。
- **验证**：三平台冒烟（扫描→连接→握手→SET_SCENE 全链路）。状态：✅ 已实现（`ble.rs`：扫描 / 连接 / 特征发现与 TX 订阅 / V0.4 §5 握手 / 主动事件分发 / 断连监听 / 热切换）；三平台实机冒烟（U-01）待完成。

### KAD-02 本地 HTTP server：axum

> **【摘要】** 在 L1 需要极简本地 HTTP 服务（3 端点 + 可选 token）的背景下，我们决定采用 **axum**，以达成后续可扩展性与开箱的中间件支持，接受其依赖体积（tokio 已被 Tauri 2 依赖，边际成本低）。

- **背景**：hook-api V1.0 要求 `POST /hook` + `GET /api/status` + `GET /api/health`，JSON、可选 Bearer token、端口冲突退避（25680~25689）。
- **决策**：使用 `axum`（MUST），监听 `127.0.0.1`（MUST NOT 绑定非回环地址）。token 校验用中间件（SHOULD）。端口占用时自动退避（MUST，hook-api §1）。
- **备选方案**：
  1. `tiny_http`——极轻但路由/JSON/中间件全手写，扩展 direct_scene（V2）时成本高，否决
  2. `actix-web`——运行时与 Tauri 的 tokio 生态割裂，否决
  3. 原生 `std::net::TcpListener` 手写 HTTP——不可维护，否决
- **后果**：依赖 +编译时间少量增加（tokio 已存在）✅；axum server 需与 Tauri async runtime 共存（独立 runtime 或 tauri 的 tokio 复用）⚠️。
- **验证**：构建体积/编译时间对比、端口退避行为。状态：✅ 已实现（`hook_server` 基于 axum，含 OpenAPI 生成与 token 校验单测；端口 25679 退避至 25689）；编译体积对比待回填。

### KAD-03 状态流架构：Rust 侧唯一事实源 + events 推前端

> **【摘要】** 在灯效下发、设备重连都在 Rust 侧、且托盘常驻场景前端可能长时间不打开的背景下，我们决定**业务状态与设备状态的唯一事实源放在 Rust 侧**，前端通过 Tauri events 订阅展示，以达成"灯效不依赖前端存活"，接受前端与 Rust 的状态同步需要明确事件契约。

- **背景**：仲裁（L2）产出当前业务状态；BLE 断连重连、场景下发在 Rust 侧；窗口可关（Q2），前端生命周期与核心服务解耦。
- **决策**：当前业务状态（`{state, source, session, since}`）与设备状态（连接/电量/固件）仅存于 Rust（MUST）；状态变化经 `app://state-changed` 等事件推送给前端（MUST）；前端只读展示 + invoke 执行配置类操作（MUST）。hook 事件、设备事件（POWER_CHANGED/FAULT_EVENT）统一走 events（SHOULD）。
- **备选方案**：
  1. 前端 zustand 主导状态、Rust 透传——双事实源，重连/仲裁逻辑无处安放，否决
  2. 状态全放前端——设备层与协议层被迫依赖前端存活，违背托盘常驻定位，否决
- **后果**：灯效链路（hook→仲裁→下发）不依赖 UI ✅；前端刷新/关闭不影响核心 ✅；需要维护一份 events 契约文档（状态：随实现补充）。
- **验证**：前端关闭时 hook 触发灯效正常（核心验收项）。状态：✅ 设计确定，实现期验证。

### KAD-04 配置与主题存储

> **【摘要】** 在配置量级为"几个键 + 若干主题文件"的背景下，我们决定用 **JSON 文件**（config.json + themes/ 目录）落在 Tauri app config dir，以达成零依赖与主题可分享，拒绝引入数据库。

- **背景**：设置项（token、记住的设备、端口偏好）+ 主题资产（默认主题 + 用户导入主题）。
- **决策**：
  - 配置文件：`config.json` 于 app config dir（MUST）；结构小而平，非敏感（token 可选，存明文前提示风险或未来引入系统钥匙串——SHOULD 记录为改进项）
  - 主题：`themes/*.ailight-theme.json`（MUST）；**默认主题作为资源编译进二进制**（include_str），用户主题放 themes/（MUST）
  - 主题导入/导出通过 UI 完成（SHOULD），不引导用户手改文件
- **备选方案**：SQLite（tauri-plugin-sql）——配置量级过度设计，否决；注册表/plist——平台分裂，否决。
- **后果**：零依赖✅；主题分享 = 一个 JSON 文件✅；token 明文存储是已知风险⚠️。
- **验证**：三平台路径行为（mac `~/Library/Application Support/…`、win `%APPDATA%`、linux `~/.config`）。状态：✅ 设计确定。

### KAD-05 日志：tracing + tracing-appender

> **【摘要】** 在需要结构化日志与滚动文件、且协议要求 DEBUG 日志可编译关闭的背景下，我们决定采用 **tracing** 生态，以达成可观测性与性能双要求。

- **背景**：排障（hook 事件流、BLE 时序、协议收发）、滚动文件防膨胀；协议 §14.2 要求 DEBUG 日志可编译关闭。
- **决策**：`tracing` + `tracing-subscriber` + `tracing-appender`（MUST）；日志目录用 app log dir；级别默认 info、调试构建 debug（MUST）；协议层 DEBUG 日志由 feature flag 控制编译开关（MUST，对齐协议 §14.2 性能验收）。
- **备选方案**：`log` + `env_logger`——无结构化与滚动，否决；`fern`——滚动手写，否决。
- **后果**：结构化、可滚动✅；hook 事件全量记录（含 source/state）便于追溯✅。
- **验证**：release 构建下无协议 DEBUG 输出（协议性能验收项）。状态：✅ 设计确定。

### KAD-06 托盘常驻与窗口生命周期

> **【摘要】** 在产品形态为托盘常驻、窗口可关（Q2）的背景下，我们决定**关闭窗口 = 隐藏而非退出**，并启用单实例，以达成"灯效服务与 UI 生命周期解耦"，接受托盘图标跨平台行为差异需适配。

- **背景**：常驻服务（hook 监听、BLE 保持）不应随窗口关闭而终止。
- **决策**：
  - 托盘图标 + 菜单（显示状态 / 打开配置 / 退出）（MUST）
  - 窗口 `on_close_requested` → 隐藏（prevent_close + hide），托盘"退出"才终止进程（MUST）
  - `tauri-plugin-single-instance`（MUST，防多开导致端口/设备冲突）
  - 开机自启（tauri-plugin-autostart）作为设置项（SHOULD，第一期可暂缓）
- **备选方案**：窗口常驻不隐藏——违背 Q2，否决；无托盘——无法后台，否决。
- **后果**：服务与 UI 解耦✅；mac 菜单栏 / win 通知区 / linux 各 DE 的托盘行为需逐平台适配⚠️。
- **验证**：三平台托盘菜单与关闭行为冒烟。状态：✅ 已实现（`tray.rs`：图标 / 菜单 / 动态联动 / 退出入口）；图标占位待替换，三平台冒烟（U-05）待实机。开机自启见 KAD-09。

### KAD-07 单 writer 发送队列

> **【摘要】** 在协议要求"同一时刻只允许一个完整协议事务在途"（V0.4 §15.6）的背景下，我们决定在 transport 层实现 **mpsc 队列 + 事务状态机**，以达成协议合规与无交错，接受队列背压与超时逻辑需仔细设计。

- **背景**：SET_SCENE 可跨多个 BLE 数据块；业务命令不得与分片写入交错；500ms 超时、最多重发 2 次、保持原序列号（协议 §3.5）；重复请求设备幂等（§3.5/§8.4）。
- **决策**：
  - 所有出站命令（握手、业务、查询）走同一 mpsc channel（MUST），由单一 writer 任务消费
  - 事务状态机：`Idle → Sending(seq) → Awaiting(seq) → Retry/Timeout → Done`（MUST）；同一时刻仅一个在途事务
  - 业务去重在前：主题编译后与当前有效 SCENE 比较（APPLY_IF_CHANGED），相同则不上队列（MUST，协议 §8.4 矩阵）
  - 断线重连后：重发当前业务 SCENE（APPLY_IF_CHANGED）+ GET_OUTPUT_STATUS 对账（MUST，协议 §15.5）
- **备选方案**：每个命令直接 await 写入——分片交错风险，否决；每命令独立锁——优先级反转/死锁风险，否决。
- **后果**：协议合规✅；背压（设备无应答时队列堆积）需限长策略⚠️（超时丢弃旧事务，保留最新业务意图）。
- **验证**：粘包/分包、重试幂等、断连对账（协议 §18.2 验收项）。状态：✅ 设计确定。

### KAD-08 Async 执行模型边界：core 不绑 runtime，setup 契约显式化

> **【摘要】** 在 `ailight-core` 仅依赖 `tokio` 而不引入 Tauri 的前提下，由调用方（Tauri 侧 setup 回调）显式保证 `tokio::spawn` 调用点位于 runtime 上下文内；core 在 `Transport::new` / `Engine::new` 内做 `debug_assert` 兜底，把"必须有 runtime"从注释约定提升为调试期可验证事实。

- **背景**：启动期 macOS 上 `there is no reactor running` panic 触发 abort（详见 ADR-0003）；根因是 Tauri `setup` 回调运行在 AppKit 主线程（不在 Tokio runtime），而 `core` 在构造期裸用 `tokio::spawn` 启动 writer 任务。
- **决策**：
  - `ailight-core` **不引入 Tauri 依赖**，runtime 上下文契约由调用方负责（MUST）
  - `src-tauri/src/lib.rs` 在 `Engine::new` 之前用 `tauri::async_runtime::handle().inner().enter()` 的 guard 进入 runtime 上下文（MUST，ADR-0003 D-02）
  - `core` 的 `Transport::new` / `Engine::new` 加 `debug_assert!(tokio::runtime::Handle::try_current().is_ok(), ...)` 并在文档注释中显式声明契约（MUST，ADR-0003 D-03）
  - `setup` 回调里**禁止**裸调 `tokio::spawn`，新增常驻任务一律走 `tauri::async_runtime::spawn`（MUST，ADR-0003 D-04）
- **备选方案**：core 内置自起 runtime——行为不可预测，否决；改 `Transport::new` 签名为返回 future pair——更彻底但牵动测试，留作 V1.1+ 候选（ADR-0003 备选 B）。
- **后果**：启动 panic 解决；core 保持分层独立；契约调试期可见；新增 setup 任务的"裸 spawn"风险被长期禁止规则覆盖✅。
- **验证**：跨平台启动冒烟（mac / win / linux 三套 setup 路径）。状态：✅ 设计确定。

---

### KAD-09 开机自启：OS 登录项为唯一事实源，config 只做校准缓存

> **【摘要】** 在托盘常驻形态下"登录即就位"是核心 SHOULD 的背景下，我们决定接入官方 `tauri-plugin-autostart`（macOS LaunchAgent / Windows Run key / Linux XDG autostart），以 **OS 登录项为唯一事实源、`config.autostart` 为启动校准缓存**，统一经 `update_config` 先 OS 后 config，以达成真实可切换且双向一致，接受平台机制差异需逐平台实机适配。

- **背景**：`config.autostart` 字段此前仅持久化，Settings 页展示禁用态（"待平台支持"）；KAD-06 已把开机自启列为设置项 SHOULD。设计方案见 `docs/design/开机自启设计方案.md`。
- **决策**：
  - `tauri-plugin-autostart = "2"`（当前 2.5.1，`auto-launch 0.5` 内核）；macOS 走 LaunchAgent（**非** SMAppService，**不要求正式签名**，ad-hoc 可用）（MUST）
  - 不引入 JS 绑定；自启动变更统一走 `update_config`：先 OS enable/disable，成功才写 config + emit `config-changed`，失败返回 `AUTOSTART_FAILED` 且 config 不变（MUST）
  - setup 内 `is_enabled()` 校准写回 config；读取失败不阻塞启动，保留本地缓存（MUST）
  - 注册参数 `--autostart` 预留登录启动辨识（本期登录启动与手动启动行为一致）
- **备选方案**：前端直调插件 JS 绑定——绕过 config 一致性，否决；macOS 换 SMAppService——要求正式签名 + `/Applications` 部署，与当前 ad-hoc CI 冲突，V2 评估。
- **后果**：真实切换闭环✅；mac Ventura+ 首次启用弹一次"在后台运行"通知、app 移动后 plist 路径可能失效、Linux 桌面环境差异等平台细节待实机（U-08）⚠️。
- **验证**：`cargo check` + 前端 `pnpm check/typecheck/build` 全绿；功能层 F-01~F-05 本机验证；三平台实机冒烟（U-08）。状态：✅ 已实现（2026-08-21）。

### KAD-10 Hook Server 可替换生命周期：先建后切的端口热重启

> **【摘要】** 在用户需要修改本机 Hook 端口、同时不能中断 BLE 与业务状态的背景下，Hook Server 任务由 Tauri `AppState` 持有；端口变更采用“候选端口监听成功 → 配置持久化 → 替换旧任务”的事务顺序。

- **决策**：默认端口 25679；启动时从 `portPreference` 向后最多退避 10 个端口；用户主动保存时精确绑定 1024~65535 内的指定端口，不自动漂移。
- **失败语义**：候选端口占用或配置持久化失败时终止候选任务，旧 Hook Server 与原配置保持不变；不重建应用、Engine、BLE 或 `SharedState`。
- **后果**：切换成功前会有极短的新旧监听并存窗口，但二者共享同一 Rust 事实源；避免先停旧服务造成的不可恢复中断。
- **验证**：端口冲突测试、启动退避测试、失败保留旧服务的 command 验收；状态：✅ 已实现。

### KAD-11 Adapter 共享目录与运行时发现取代用户端口配置

> **【摘要】** 在 npm Adapter CLI 需要跨进程读取 Desktop 运行时地址、且 macOS 私有容器不适合作为共享边界的背景下，我们决定使用当前用户私有的 `~/.ailight` 作为共享目录，并关闭用户端口编辑，以达到无端口心智和 CLI 可读，接受 V1 macOS 不采用 App Sandbox。

- **决策**：配置、主题、日志与 `runtime.json` 迁至 `~/.ailight`（`AILIGHT_HOME` 可覆盖）；目录/敏感文件权限为 `0700`/`0600`；旧 app config dir 首次启动幂等迁移。
- **传输**：Hook Server 始终从 25679 启动并自动退避至 25689；实际回环地址与随机启动 Token 原子写入 `runtime.json`；端口编辑命令返回 `BAD_REQUEST`。
- **Adapter**：Claude Code/Codex 统一由 npm CLI 读取 stdin、归一化后调用 Hook API；Desktop 只调用 CLI 管理 Hook，不直接编辑第三方配置。
- **后果**：官网/GitHub 分发可继续 Developer ID 签名、公证与 Hardened Runtime；Mac App Store/App Sandbox 若未来进入范围，必须追加签名 Helper/XPC 决策。
- **验证**：CLI 单元/集成测试、Tauri 编译、三平台配置路径与真实 Hook→灯效闭环。状态：🚧 已实现代码路径，npm 发布与实机闭环待验证。

### KAD-12 生命周期推进与跨来源优先级分离（已由 KAD-13 取代）

> **【摘要】** 优先级用于多个 AI 工具竞争同一灯牌，不用于阻止单个工具自身的生命周期推进。

- **背景**：Claude Code 已正确发送 `PermissionRequest → WAITING`，但旧仲裁规则因 `WAITING` 优先级低于 `WORKING` 而拒绝更新，导致权限等待无法显示。
- **决策**：同一 `source` 的非幂等状态变化始终生效；不同 `source` 之间继续按 `ERROR > SUCCESS > WORKING > WAITING > IDLE` 仲裁；`IDLE` 保持显式清除特例。
- **后果**：`WORKING → WAITING → SUCCESS/ERROR` 可表达真实任务生命周期，同时保留多工具并发时的优先级抢占。
- **验证**：新增同 source 生命周期回归测试，并保留不同 source 低优先级不得覆盖的测试。

### KAD-13 最近活动成为唯一仲裁策略

> **【摘要】** 最后上报的工具始终接管灯效，不再按状态优先级阻止事件上屏。

- **背景**：实机验证表明，来源标识和并发路径无法稳定满足 KAD-12 的同 source 假设，等待用户输入后的新 `WORKING` 仍可能被旧高优先级状态阻止。
- **决策**：采用单一最近活动策略；移除仲裁模式配置、IPC 和设置项。旧配置字段由向前兼容反序列化忽略。
- **后果**：KAD-12 被本决策取代；状态优先级仅保留为主题视觉强度语义。
- **验证**：见 ADR-0005 与 arbiter 跨来源低强度状态覆盖回归测试。

### KAD-14 WorkBuddy 复用兼容协议并隔离配置命名空间

> **【摘要】** WorkBuddy 从 CodeBuddy fork 且保留 Claude Code 兼容 Hook 协议，但使用独立的 `.workbuddy` 用户配置目录。

- **决策**：Adapter `0.1.3` 增加 `workbuddy` source，只管理 `~/.workbuddy/settings.json`；复用 command hook 转换与投递机制，不读取或修改 `.codebuddy`。支持 WorkBuddy 的 Desktop 将 Adapter 兼容下限设为 `0.1.3`，不得把旧版误判为可用。
- **事件边界**：仅注入 WorkBuddy 文档明确支持的 `SessionStart`、`UserPromptSubmit`、`PreToolUse`、`Stop`、`SessionEnd`；没有可靠失败事件时不基于文本推断 `ERROR`。
- **后果**：WorkBuddy 与 CodeBuddy 可并存且配置互不影响；当前可表达 `IDLE / WORKING / WAITING / SUCCESS`，暂不能表达可靠失败态。
- **验证**：配置路径、幂等合并、用户 Hook 保留、安全卸载和事件翻译自动测试；真实客户端闭环仍需实机验收。

### KAD-15 Qoder 复用 Adapter CLI 并管理独立配置命名空间

> **【摘要】** Qoder 桌面端与 Qoder CLI 使用兼容的 Hooks 结构，并从用户级 `~/.qoder/settings.json` 合并配置；AI-Light 继续通过 Adapter CLI 接入，不为 Qoder 引入独立 HTTP 配置路径。

- **决策**：Adapter `0.1.5` 增加 `qoder` source，只管理 `~/.qoder/settings.json` 中带 AI-Light 标记的 command Hooks；Desktop 将 Adapter 兼容下限提升到 `0.1.5`。
- **事件边界**：`SessionStart/SessionEnd → IDLE`，`UserPromptSubmit/PermissionDenied/ElicitationResult/PostToolUseFailure → WORKING`，`PermissionRequest/Elicitation → WAITING`，`Stop → SUCCESS`，`StopFailure → ERROR`；携带 `agent_id` 的子智能体事件不改变主任务灯效。
- **后果**：桌面端与 CLI 共用一张 Qoder 接入卡和同一配置；已有用户 Hooks 被保留，重复安装幂等，卸载只移除 AI-Light 托管项。HTTP handler 虽受 Qoder 支持，但不绕过 Adapter 的运行时发现、短期 Token、日志与失败开放语义。
- **验证**：配置路径、事件集合、幂等合并、用户 Hook 保留、安全卸载、子智能体过滤和事件翻译自动测试；真实 Qoder Runtime 加载与灯牌闭环仍需实机验收。

### KAD-16 Qoder 国际版与国内版配置采用存在性驱动的多目标管理

> **【摘要】** Qoder 在不同发行版中分别使用 `~/.qoder` 与 `~/.qoder-cn`，且两者可能并存；单路径优先级会造成另一 Runtime 未接入却显示已连接。

- **决策**：只管理已存在的 Qoder 配置目录；仅存在一个时管理该目录，两者并存时同时管理两份 `settings.json`，均不存在时默认创建 `~/.qoder/settings.json`。
- **检测语义**：所有发现到的目标均包含完整 AI-Light Hooks 才返回已连接；响应以 `paths` 暴露完整目标列表，同时保留首项 `path` 兼容旧调用方。
- **写入语义**：写前解析全部目标，任一配置不可解析则不开始写入；每个目标独立备份并原子替换。底层文件系统不提供跨文件事务，写入中途失败必须显式报错，后续检测不得把部分成功伪装为完整连接。
- **验证**：覆盖仅国际版、仅国内版、双目录并存和均不存在四种路径选择；双目录测试验证幂等安装、用户 Hook 保留、安全卸载与完整检测。

### KAD-17 TraeCode 使用原生全局 Hook 配置

> **【摘要】** TraeCode 接入使用其原生 `~/.trae-cn/hooks.json`，不依赖“导入 Claude Code Hook”，避免两个客户端共享配置所有权。

- **决策**：Adapter `0.1.6` 增加 `trae` source，Desktop 将兼容下限同步提升为 `0.1.6`；按 TraeCode schema v1 幂等管理全局 Hook，保留已有 Hook，断开时只移除 AI-Light 标记的命令。Windows 写入 PowerShell 命令，macOS/Linux 写入 Bash 可执行命令。
- **事件边界**：`SessionStart → IDLE`、`UserPromptSubmit/PostToolUse → WORKING`、提问及交互类 `PreToolUse/Notification → WAITING`、`Stop/idle_prompt → SUCCESS`。TraeCode 的默认 Agent（`solo_agent`）和自定义 Agent（`custom`）作为顶层任务都会携带 `agent_id`，且当前 Hook 载荷没有可靠的嵌套标记，因此 TraeCode 不使用 `agent_id` 过滤事件；其他客户端继续按 `agent_id` 忽略子智能体事件。协议没有可靠失败事件，不从输出文本或 `tool_response` 推断 `ERROR`。
- **后果**：TraeCode 和 Claude Code 配置可独立连接、断开；同一终态由 `Stop` 与异步 `idle_prompt` 重复上报是允许的幂等行为。
- **验证**：覆盖配置路径、schema 版本、幂等合并、用户 Hook 保留、安全卸载和完整事件翻译；真实 TraeCode → Desktop → 灯效闭环仍需实机验收。

### KAD-18 本地日志采用稳定事件名与业务信号关联 ID

> **【摘要】** KAD-05 已确定 tracing 技术栈，但零散自然语言日志不能稳定还原 Hook 到灯效下发的因果链。

- **决策**：关键日志使用稳定 `event` 字段；每次 Hook 或手动状态信号生成进程内唯一 `signal_id`，贯穿接收、仲裁、主题编译、出站队列和 SCENE 下发。BLE 事务继续以 `cmd + seq` 关联，连接任务以 `generation` 区分。
- **级别**：生命周期、真实状态变化与最终成功使用 INFO；幂等事件和协议阶段使用 DEBUG；可恢复拒绝、重试与降级使用 WARN；最终失败使用 ERROR。
- **隐私**：不记录 token、Authorization、Hook 正文或 `meta`、完整主题/SCENE、环境变量和原始协议载荷；session 默认只记录存在性。
- **持久化**：修复 non-blocking writer guard 生命周期，由 Tauri 应用状态持有到退出。仍沿用 stderr + 按日文件，不引入远程遥测。
- **详细契约**：事件目录、字段和排障流程见 [logging.md](./logging.md)。
- **验证**：core 测试、Tauri 编译检查、结构化字段人工审查；BLE 真实时序仍属于 U-01 实机验证边界。

### KAD-19 Desktop 日志采用期限与目录容量双重保留策略

> **【摘要】** 按日滚动只能切分文件，不能约束历史日志长期占用的磁盘空间。

- **决策**：Desktop 日志保留 14 天，并设置 100 MiB 目录软上限；先删除过期文件，再按最旧优先删除，直至回到上限内。
- **活动文件保护**：始终保护修改时间最新的匹配日志，因此不截断当前 writer，100 MiB 是软上限。
- **清理范围**：只处理 Desktop 日志目录内 `ailight.log.*` 普通文件，不跟随符号链接，不影响 Adapter 日志或其他文件。
- **调度与失败语义**：应用启动时清理，随后每 6 小时清理；失败只记录 WARN，不阻塞启动、Hook、仲裁或 BLE。
- **配置边界**：V1 使用代码常量，不增加设置项，不升级 `config.json` schema。
- **验证**：覆盖容量清理、最新文件保护、非日志文件及符号链接隔离；详细契约见 [logging.md](./logging.md)。

### KAD-20 启动期已记住设备采用长期低频恢复

> **【摘要】** 蓝牙 V0.4 §13 的有限快速重连只解决运行中链路丢失；启动时未上电的已记住设备在快速阶段后转入 60～75 秒低频恢复，直到连接成功或用户意图取消。

- **决策**：运行中断线仍限 5 次快速重连；启动恢复在相同快速阶段后无限期低频尝试，不新增配置项。
- **并发边界**：复用 `connection_generation`；主动断开、忘记、手动连接或新的恢复代次使旧任务退出。
- **状态边界**：快速阶段对外为 `reconnecting`；长期阶段为 `waitingForDevice`，便于快照自愈与前端避免持续 spinner。
- **详细决策**：[ADR-0007](../decisions/ADR-0007-启动期已记住设备长期恢复策略.md)。
- **验证**：恢复策略纯逻辑测试 + core 全量测试 + Tauri 编译；Windows 登录启动后设备延迟上电属 U-01/U-08 实机验证。

### KAD-21 回合完成提示到期后进入等待

- **决策**。`SUCCESS` 的 `hold_ms` 到期后进入 `WAITING` 并保留原始来源与会话。自动进入的 `WAITING` 持续到新的状态事件。其他状态的驻留到期进入 `IDLE`。本条更新 ADR-0001 Q2 中 `SUCCESS` 的到期目标。
- **状态同步**。到期迁移与 Hook 事件共用场景下发队列。仲裁与场景入队按照相同顺序执行，前端仍订阅 `business-state-changed`。
- **默认主题**。内置主题的成功提示驻留 5 秒。主题设为 `hold_ms: 0` 或省略字段时，完成状态保持到下一状态事件。

### KAD-22 USB HID 设备接入

- **设备层**。活动连接槽一次持有一个 BLE 或 USB 会话。引擎提交场景与清空操作，各后端负责封装。旧设备地址继续用于蓝牙，USB 设备通过协议校验后的 UID 恢复。
- **USB 链路**。HID 枚举和打开共用常驻线程，保证 macOS IOKit 使用的 run loop 存活。每个句柄由一个会话 worker 管理握手、收发、心跳、重试和关闭。按 USB V1.0 §3～§7 校验应答和设备能力，会话内优先发送到期心跳。
- **状态发布**。连接成功后重发当前业务场景、读取 USB 状态并发布完整设备快照。USB 运行中会话失效后按 KAD-20 的快速退避和长期等待流程恢复。
- **产品标识**。构建配置提供获授权的 VID/PID，开发构建支持显式覆盖。打开候选后必须通过 `ACLU`、V1.0、能力和 UID 校验。

### KAD-23 USB 运行状态与故障反馈

- USB 和蓝牙独立发现，设备页在任一路返回时即可操作相应结果。
- USB 会话 worker 每隔 2 秒在有空档时发出 `GET_RUNTIME_STATUS`，沿用已有的序号、重试和租期约束。到期心跳和显式操作优先。手动状态读取同样更新故障位。
- 连接快照携带首次读回的故障位。连接期间将变更写入当前 USB 设备快照，并通过 `device-fault` 推送。场景被拒绝时仍可读回故障，失效会话交给重连流程。

---

### KAD-24 Antigravity 的原生 Hook、内置接入组件和会话归属

- **接入层**。由 Adapter 的 `AntigravityHooks` 管理全局命名配置，`AntigravityAdapter` 转换原生事件。Core 不识别任何外部工具的 JSON 结构。
- **分发**。延续 ADR-0006 的 Node、npm 检测与受控执行。Antigravity 使用同源 Adapter 单文件，随桌面应用发布。Vite 在桌面构建时生成并独立运行脚本测试，Rust 将文件嵌入可执行程序。应用在专用目录中原子更新脚本，避免依赖 AppImage 的临时挂载路径。全局 npm Adapter 的兼容范围和其他接入不变。
- **会话**。在 KAD-13 的最近活动规则下，支持明确标注新活动和配对回调。新模型调用用 `claim` 交接归属，提问、答复与结束用 `current` 校验归属。校验与状态写入共用仲裁锁，未标注的客户端维持原行为。完成驻留沿用 KAD-21。
- **验证**。见[事件与实测步骤](../user-guide/antigravity.md)、`tests/bundled-adapter.test.mjs` 和 `hook_server.rs` 的跨会话场景队列测试。

### KAD-25 Antigravity 仅首次模型调用可跨会话接管

对 KAD-24 的会话规则作进一步限定。仅 `PreInvocation` 的 `invocationNum` 严格等于数字 `0` 时使用 `claim`。后续调用、缺号和无效编号使用 `resume`，允许持有者续行或在尚无来源时开始工作。配对回调仍用 `current`。不满足归属条件的事件不得下发场景或刷新计时。旧工具策略不变。

同一会话没有已知的跨轮唯一配对键。人工乱序重放已复现上一轮的 `Stop` 可能提前结束新一轮，真实宿主未证实。组件等待本次 HTTP 响应或超时，不在后台重发，不用时间窗猜测轮次。

## 4. 不确定性清单（open questions）

| # | 不确定项 | 关联 | 处置 |
|---|---|---|---|
| U-01 | btleplug 三平台实际行为（Win 缓存规避、Linux BlueZ 依赖） | KAD-01 | ✅ 代码已落地；三平台实机冒烟待完成 |
| U-02 | axum 对构建体积/编译时间影响 | KAD-02 | ✅ 已实现（含 OpenAPI/token 单测）；编译体积对比待回填 |
| U-03 | Claude Code lifecycle command hook 真实时序 | Adapter CLI | 官方事件契约已实现；本机真实会话与灯牌闭环待验收 |
| U-04 | Codex lifecycle hooks 的版本兼容与信任确认 | Adapter CLI | 官方 `hooks.json` command 契约已实现；当前本机 Codex 安装异常，修复后验收 |
| U-05 | 托盘图标三平台差异（mac 菜单栏/win 通知区/linux DE） | KAD-06 | ✅ 托盘已实装（图标占位待替换）；三平台行为冒烟待实机 |
| U-06 | Tauri async command 与 btleplug 事件循环线程模型整合 | KAD-01/03 | ✅ 已落地：见 KAD-08 + ADR-0003（setup 侧已通过 `enter()` guard 解决；BLE 线程侧始终在 async fn 内部，原本安全） |
| U-07 | token 明文存储风险 | KAD-04 | 改进项：系统钥匙串（mac Keychain/win Credential Manager/linux secret-service），V2 |
| U-08 | 开机自启三平台实机行为（mac LaunchAgent / win Run key / linux XDG autostart） | KAD-09 | ✅ 已实现（2026-08-21）；三平台实机冒烟待完成 |

## 5. 影响（对他人的影响）

| 受众 | 影响 |
|---|---|
| **前端开发者** | 状态流只读（events）+ 配置操作（invoke）；主题编辑器数据模型 = theme-format V1.0；不持有业务状态 |
| **适配器开发者** | 在 `@ai-light/adapter` 内实现事件翻译与 hook 配置，不让最终用户接触端口和第三方配置差异；内部投递遵循 hook-api V1.0 |
| **主题作者** | 格式 = theme-format V1.0（`.ailight-theme.json`），整体校验 + 默认主题兜底 |
| **维护者** | 决策追溯链：本文档 ← ADR-0001/0002/0003 ← product-boundary.md；新决策追加 KAD-N 或新 ADR，不改写历史 |

---

## 6. 决策索引

| 决策 | 状态 |
|---|---|
| KAD-01 BLE = btleplug | ✅ 已实现（U-01 三平台冒烟待完成） |
| KAD-02 HTTP = axum | ✅ 已实现（含 OpenAPI/token 单测） |
| KAD-03 状态流 = Rust 唯一事实源 + events | ✅ 设计确定 |
| KAD-04 配置/主题 = JSON 文件（config.json + themes/） | ✅ 设计确定 |
| KAD-05 日志 = tracing 生态 + 协议 DEBUG 编译开关 | ✅ 设计确定 |
| KAD-06 托盘常驻 + 关窗隐藏 + 单实例 | ✅ 已实现（U-05 三平台冒烟待完成） |
| KAD-07 单 writer 队列 + 事务状态机 | ✅ 设计确定 |
| KAD-08 core 不绑 runtime + setup 契约显式化（ADR-0003） | ✅ 设计确定 |
| KAD-09 开机自启 = OS 事实源 + config 校准缓存（tauri-plugin-autostart） | ✅ 已实现（2026-08-21；U-08 三平台冒烟待完成） |
| KAD-10 Hook Server 端口热重启 = 先建后切、失败保留旧服务 | ✅ 已实现 |
| KAD-11 Adapter 共享目录 + runtime 自动发现 | 🚧 代码已实现；npm 发布与真机闭环待验收 |
| KAD-12 同 source 生命周期推进，跨 source 才按优先级仲裁 | ⛔ 已由 KAD-13 取代 |
| KAD-13 最近活动成为唯一仲裁策略（ADR-0005） | ✅ 已实现并回归测试 |
| KAD-18 稳定日志事件 + `signal_id` 因果链 | ✅ 已实现（BLE 真机日志待 U-01 验证） |
| KAD-19 日志期限 + 目录容量双重保留 | ✅ 已实现 |
| KAD-20 启动恢复 = 快速阶段 + 长期低频等待（ADR-0007） | ✅ 已实现（U-01/U-08 实机验证待完成） |
| KAD-21 回合完成提示到期后进入等待 | ✅ 已实现 |
| KAD-22 USB HID 设备接入 | ✅ 已实现 |
| KAD-23 USB 运行状态与故障反馈 | ✅ 已实现 |

*本文档随开发推进回填 ⚠️ 项；已定决策如需变更，追加新 KAD 说明变更原因，不改写旧记录。*
