//! L1 接入层 HTTP 服务（hook-api V1.0）
//!
//! - `POST /hook`：状态事件上报（source/event/state/session/ts/meta）
//! - `GET /api/status`：业务状态 + 设备状态 + 服务信息快照
//! - `GET /api/health`：健康检查
//! - 仅监听 127.0.0.1；默认端口 25679，启动占用时向后退避；可选 Bearer token

use std::net::SocketAddr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, RwLock};

use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use tokio::sync::mpsc;
use utoipa::{Modify, OpenApi, ToSchema};
use utoipa_swagger_ui::SwaggerUi;

use crate::arbiter::{Arbiter, SessionPolicy};
use crate::config::{DeviceTransport, DEFAULT_PORT, PORT_FALLBACK_ATTEMPTS};
use crate::engine;
use crate::protocol::OutputScene;
use crate::theme::ThemeFile;

/// 状态名/source 命名约束（hook-api §6）
pub fn valid_name(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 64
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

// ---- 对外快照结构（ipc-contract get_app_state / hook-api /api/status） ----

#[derive(Debug, Clone, Serialize, Default, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct DeviceSnapshot {
    /// 当前是否已经连接到状态灯。
    #[schema(example = true)]
    pub connected: bool,
    /// 断连后是否正在执行客户端自动重连。
    #[schema(example = false)]
    pub reconnecting: bool,
    /// 启动恢复是否已进入长期低频等待。
    #[schema(example = false)]
    pub waiting_for_device: bool,
    /// 当前或正在恢复的设备使用的连接类型。
    pub transport: Option<DeviceTransport>,
    /// 设备的系统蓝牙地址；未连接时为 null。
    #[schema(example = "AA:BB:CC:DD:EE:FF")]
    pub address: Option<String>,
    /// USB 灯牌的持久序列号。
    pub usb_uid: Option<String>,
    /// USB 会话最新一次轮询的故障位；未连接 USB 时为 null。
    pub usb_fault_flags: Option<u16>,
    /// 设备名称；未连接或设备未提供时为 null。
    #[schema(example = "StatusLight-1A2B")]
    pub name: Option<String>,
    /// 设备固件版本；设备未提供时为 null。
    #[schema(example = "1.0.0")]
    pub fw_version: Option<String>,
    /// 硬件变体编号；设备未提供时为 null。
    #[schema(example = 1)]
    pub hardware_variant: Option<u8>,
    /// USB 硬件修订号。
    pub hardware_revision: Option<u16>,
    /// 设备能力位；设备未提供时为 null。
    #[schema(example = 63)]
    pub capability_bits: Option<u32>,
    /// 电池电压（mV）；设备未提供或协议值为 0xFFFF 时为 null。
    #[schema(example = 3993)]
    pub battery_mv: Option<u16>,
    /// 剩余电量百分比，范围 0~100；未标定或无电池能力时为 null。
    #[schema(example = 75, minimum = 0, maximum = 100)]
    pub battery_percent: Option<u8>,
    /// 电源来源协议枚举值；设备未提供时为 null。
    #[schema(example = 1)]
    pub power_source: Option<u8>,
    /// 充电状态协议枚举值；设备未提供时为 null。
    #[schema(example = 0)]
    pub charge_state: Option<u8>,
    /// 电源标志位协议枚举值；设备未提供时为 null。
    #[schema(example = 7)]
    pub power_flags: Option<u16>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct BusinessSnapshot {
    /// 当前仲裁生效的标准状态或自定义状态。
    #[schema(example = "WORKING")]
    pub state: String,
    /// 当前状态的事件来源；空闲且无来源时为 null。
    #[schema(example = "codex")]
    pub source: Option<String>,
    /// 调用方会话标识；未提供时为 null。
    #[schema(example = "task-001")]
    pub session: Option<String>,
    /// 当前状态开始生效的 Unix 毫秒时间戳。
    #[schema(example = 1724040000000_u64, minimum = 0)]
    pub since_ts: u64,
    /// 当前生效的主题名称。
    #[schema(example = "default")]
    pub theme: String,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ServiceSnapshot {
    /// AI-Light 应用版本。
    #[schema(example = "0.1.1")]
    pub version: String,
    /// Hook Server 实际监听端口。
    #[schema(example = 25679, minimum = 1024, maximum = 65535)]
    pub port: u16,
    /// 是否已经启用 Bearer Token 校验。
    #[schema(example = false)]
    pub token_enabled: bool,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct StatusSnapshot {
    /// Hook Server 自身信息。
    pub service: ServiceSnapshot,
    /// 当前设备连接与能力快照。
    pub device: DeviceSnapshot,
    /// 当前业务状态仲裁结果。
    pub business: BusinessSnapshot,
}

/// 共享状态（Rust 唯一事实源，KAD-03）
pub struct SharedState {
    pub app_version: String,
    pub arbiter: RwLock<Arbiter>,
    /// 当前生效主题（hold_ms 查询与 SCENE 编译）
    pub theme: RwLock<Option<ThemeFile>>,
    pub theme_name: RwLock<String>,
    pub device: RwLock<DeviceSnapshot>,
    pub token: RwLock<Option<String>>,
    pub port: RwLock<u16>,
    pub now_ms: Box<dyn Fn() -> u64 + Send + Sync>,
    signal_sequence: AtomicU64,
    /// 编译后的 SCENE 出站队列（Engine 后台任务消费下发）
    outbound: mpsc::UnboundedSender<OutboundScene>,
    outbound_rx_slot: RwLock<Option<mpsc::UnboundedReceiver<OutboundScene>>>,
}

/// 已完成仲裁和主题编译、等待设备下发的场景。
#[derive(Debug)]
pub struct OutboundScene {
    pub scene: OutputScene,
    pub signal_id: String,
    pub state: String,
}

impl SharedState {
    pub fn new(app_version: &str, now_ms: impl Fn() -> u64 + Send + Sync + 'static) -> Arc<Self> {
        let now = now_ms();
        let (outbound_tx, outbound_rx) = mpsc::unbounded_channel();
        Arc::new(Self {
            app_version: app_version.to_string(),
            arbiter: RwLock::new(Arbiter::new(now)),
            theme: RwLock::new(None),
            theme_name: RwLock::new("default".into()),
            device: RwLock::new(DeviceSnapshot::default()),
            token: RwLock::new(None),
            port: RwLock::new(DEFAULT_PORT),
            now_ms: Box::new(now_ms),
            signal_sequence: AtomicU64::new(0),
            outbound: outbound_tx,
            outbound_rx_slot: RwLock::new(Some(outbound_rx)),
        })
    }

    /// 取出 outbound 消费端（仅一次；由 Engine 调用）
    pub fn outbound_rx(&self) -> mpsc::UnboundedReceiver<OutboundScene> {
        self.outbound_rx_slot
            .write()
            .ok()
            .and_then(|mut s| s.take())
            .expect("outbound receiver 已被取出（Engine 只能创建一次）")
    }

    /// 投递一个编译后的 SCENE 到出站队列
    pub fn send_outbound(&self, outbound: OutboundScene) -> Result<(), String> {
        self.outbound
            .send(outbound)
            .map_err(|_| "outbound 队列已关闭".into())
    }

    pub fn next_signal_id(&self) -> String {
        let sequence = self.signal_sequence.fetch_add(1, Ordering::Relaxed) + 1;
        format!("sig-{:x}-{sequence:x}", (self.now_ms)())
    }

    /// 由调用方驱动驻留到期，同时将新状态的场景加入出站队列。
    pub fn tick(&self) -> Option<crate::arbiter::BusinessState> {
        let mut arbiter = self.arbiter.write().ok()?;
        let previous = arbiter.current().clone();
        let current = arbiter.tick((self.now_ms)())?;
        let signal_id = self.next_signal_id();
        tracing::info!(
            event = "business_state_transition",
            %signal_id,
            from_state = %previous.state,
            to_state = %current.state,
            source = previous.source.as_deref().unwrap_or("none"),
            reason = "hold_expired",
            "业务状态驻留到期"
        );
        if let Err(error) = engine::enqueue_state_scene(self, &current.state, &signal_id) {
            tracing::error!(
                event = "scene_enqueue_failed",
                %signal_id,
                state = %current.state,
                %error,
                "驻留到期场景入队失败"
            );
        }
        Some(current)
    }
}

// ---- hook 请求/响应（hook-api §3） ----

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct HookRequest {
    /// 事件来源标识，如 codex、claude-code 或 manual。
    #[schema(
        example = "codex",
        min_length = 1,
        max_length = 64,
        pattern = "^[A-Za-z0-9_-]+$"
    )]
    pub source: String,
    /// 事件类型。V1 仅支持 state_change。
    #[schema(example = "state_change")]
    pub event: String,
    /// 标准状态或当前主题定义的自定义状态。
    #[schema(
        example = "WORKING",
        min_length = 1,
        max_length = 64,
        pattern = "^[A-Za-z0-9_-]+$"
    )]
    pub state: String,
    /// 调用方会话标识。显式使用 meta.sessionPolicy 时也用于校验归属。
    #[schema(example = "task-001")]
    #[serde(default)]
    pub session: Option<String>,
    /// Unix 毫秒时间戳；省略时使用服务端接收时间。
    #[schema(example = 1724040000000_u64, minimum = 0)]
    #[serde(default)]
    pub ts: Option<u64>,
    /// 可选元数据。sessionPolicy 为 claim 时交接会话，current 仅更新当前来源和会话，resume 还允许无主时开始工作。
    #[schema(value_type = Object, example = json!({"detail": "running tests", "progress": 60}))]
    #[serde(default)]
    pub meta: Option<serde_json::Map<String, serde_json::Value>>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct HookResponse {
    /// 请求是否成功受理；成功响应固定为 true。
    #[schema(example = true)]
    pub ok: bool,
    /// 是否实际改变了灯效；false 表示被幂等去重。
    #[schema(example = true)]
    pub applied: bool,
    /// 便于人工排障的处理结果说明。
    #[schema(example = "state=WORKING applied=true")]
    pub detail: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ErrorResponse {
    /// 错误响应固定为 false。
    #[schema(example = false)]
    pub ok: bool,
    /// 稳定的机器可读错误码。
    #[schema(example = "INVALID_REQUEST")]
    pub code: &'static str,
    /// 面向开发者的错误原因。
    #[schema(example = "event 不支持: unknown")]
    pub detail: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct HealthResponse {
    /// Hook Server 是否正常运行；成功响应固定为 true。
    #[schema(example = true)]
    pub ok: bool,
    /// AI-Light 应用版本。
    #[schema(example = "0.1.1")]
    pub version: String,
}

#[derive(OpenApi)]
#[openapi(
    info(
        title = "AI-Light Hook API",
        version = "1.0.0",
        description = "本机智能体状态上报、状态查询与健康检查接口。服务仅监听回环地址。"
    ),
    paths(hook_handler, status_handler, health_handler),
    components(schemas(
        HookRequest,
        HookResponse,
        ErrorResponse,
        StatusSnapshot,
        ServiceSnapshot,
        DeviceSnapshot,
        BusinessSnapshot,
        HealthResponse
    )),
    modifiers(&ApiMetadata),
    tags(
        (name = "Events", description = "智能体生命周期事件"),
        (name = "Service", description = "服务状态与诊断")
    )
)]
struct ApiDoc;

struct ApiMetadata;

impl Modify for ApiMetadata {
    fn modify(&self, openapi: &mut utoipa::openapi::OpenApi) {
        use utoipa::openapi::security::{HttpAuthScheme, HttpBuilder, SecurityScheme};

        openapi.servers = Some(vec![utoipa::openapi::ServerBuilder::new()
            .url("/")
            .description(Some("当前 Hook Server；自动适配实际监听端口"))
            .build()]);
        openapi
            .components
            .get_or_insert_default()
            .add_security_scheme(
                "bearerAuth",
                SecurityScheme::Http(
                    HttpBuilder::new()
                        .scheme(HttpAuthScheme::Bearer)
                        .description(Some("仅在应用设置中启用接入密码后需要"))
                        .build(),
                ),
            );
    }
}

fn err(code: &'static str, detail: impl Into<String>) -> (StatusCode, Json<ErrorResponse>) {
    (
        if code == "INTERNAL_ERROR" {
            StatusCode::INTERNAL_SERVER_ERROR
        } else {
            StatusCode::BAD_REQUEST
        },
        Json(ErrorResponse {
            ok: false,
            code,
            detail: detail.into(),
        }),
    )
}

// ---- 路由 ----

pub fn router(state: Arc<SharedState>) -> Router {
    let openapi = ApiDoc::openapi();
    let docs: Router<Arc<SharedState>> =
        SwaggerUi::new("/docs").url("/openapi.json", openapi).into();

    Router::new()
        .route("/hook", post(hook_handler))
        .route("/api/status", get(status_handler))
        .route("/api/health", get(health_handler))
        .merge(docs)
        .with_state(state)
}

#[utoipa::path(
    post,
    path = "/hook",
    tag = "Events",
    request_body(content = HookRequest, description = "智能体状态变化事件", content_type = "application/json"),
    responses(
        (status = 200, description = "事件已受理", body = HookResponse),
        (status = 400, description = "事件类型或名称格式非法", body = ErrorResponse),
        (status = 401, description = "Bearer Token 缺失或不匹配", body = ErrorResponse),
        (status = 422, description = "JSON 缺少必填字段、字段类型错误或包含未知字段"),
        (status = 500, description = "事件处理或场景编译失败", body = ErrorResponse)
    ),
    security((), ("bearerAuth" = []))
)]
async fn hook_handler(
    State(state): State<Arc<SharedState>>,
    headers: HeaderMap,
    Json(req): Json<HookRequest>,
) -> Result<Json<HookResponse>, (StatusCode, Json<ErrorResponse>)> {
    let signal_id = state.next_signal_id();
    tracing::info!(
        event = "hook_signal_received",
        %signal_id,
        source = %req.source,
        signal_event = %req.event,
        state = %req.state,
        has_session = req.session.is_some(),
        client_ts_ms = req.ts,
        "收到 Hook 信号"
    );
    // token 校验（hook-api §7）
    if let Some(expected) = state.token.read().map(|t| t.clone()).unwrap_or(None) {
        let provided = headers
            .get("authorization")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.strip_prefix("Bearer "))
            .unwrap_or("");
        if provided != expected {
            tracing::warn!(event = "hook_signal_rejected", %signal_id, reason = "unauthorized", "Hook 信号被拒绝");
            return Err((
                StatusCode::UNAUTHORIZED,
                Json(ErrorResponse {
                    ok: false,
                    code: "UNAUTHORIZED",
                    detail: "token 不匹配".into(),
                }),
            ));
        }
    }

    // 事件类型：当前仅 state_change（hook-api §3.1，V2 扩展 direct_scene）
    if req.event != "state_change" {
        tracing::warn!(event = "hook_signal_rejected", %signal_id, reason = "unsupported_event", signal_event = %req.event, "Hook 信号被拒绝");
        return Err(err(
            "INVALID_REQUEST",
            format!("event 不支持: {}", req.event),
        ));
    }
    if !valid_name(&req.source) || !valid_name(&req.state) {
        tracing::warn!(event = "hook_signal_rejected", %signal_id, reason = "invalid_name", "Hook 信号被拒绝");
        return Err(err(
            "INVALID_REQUEST",
            "source/state 命名非法（允许字母数字_-，≤64）",
        ));
    }

    // 仲裁 + 编译 + 入出站队列（engine 后台任务下发）
    let policy = match req
        .meta
        .as_ref()
        .and_then(|meta| meta.get("sessionPolicy"))
        .and_then(|value| value.as_str())
    {
        Some("claim") => SessionPolicy::Claim,
        Some("resume") => SessionPolicy::Resume,
        Some("current") => SessionPolicy::Current,
        _ => SessionPolicy::Latest,
    };
    let applied = engine::process_scoped_event(
        &state,
        &req.source,
        &req.state,
        req.session.as_deref(),
        req.ts,
        Some(&signal_id),
        policy,
    )
    .map_err(|e| {
        tracing::error!(event = "hook_signal_failed", %signal_id, error = %e, "Hook 信号处理失败");
        err("INTERNAL_ERROR", e.to_string())
    })?;

    tracing::info!(event = "hook_signal_accepted", %signal_id, applied, "Hook 信号处理完成");

    Ok(Json(HookResponse {
        ok: true,
        applied,
        detail: format!(
            "state={} applied={}",
            req.state,
            if applied { "true" } else { "false" }
        ),
    }))
}

#[utoipa::path(
    get,
    path = "/api/status",
    tag = "Service",
    responses((status = 200, description = "服务、设备及当前业务状态", body = StatusSnapshot))
)]
async fn status_handler(State(state): State<Arc<SharedState>>) -> Json<StatusSnapshot> {
    let theme_name = state
        .theme_name
        .read()
        .map(|t| t.clone())
        .unwrap_or_default();
    let business = match state.arbiter.read() {
        Ok(guard) => {
            let b = guard.current();
            BusinessSnapshot {
                state: b.state.clone(),
                source: b.source.clone(),
                session: b.session.clone(),
                since_ts: b.since_ms,
                theme: theme_name,
            }
        }
        Err(_) => BusinessSnapshot {
            state: crate::arbiter::ST_IDLE.into(),
            source: None,
            session: None,
            since_ts: 0,
            theme: theme_name,
        },
    };
    let device = state.device.read().map(|d| d.clone()).unwrap_or_default();
    let port = state.port.read().map(|p| *p).unwrap_or(DEFAULT_PORT);
    let token_enabled = state.token.read().map(|t| t.is_some()).unwrap_or(false);
    Json(StatusSnapshot {
        service: ServiceSnapshot {
            version: state.app_version.clone(),
            port,
            token_enabled,
        },
        device,
        business,
    })
}

#[utoipa::path(
    get,
    path = "/api/health",
    tag = "Service",
    responses((status = 200, description = "Hook Server 正常运行", body = HealthResponse))
)]
async fn health_handler(State(state): State<Arc<SharedState>>) -> Json<HealthResponse> {
    Json(HealthResponse {
        ok: true,
        version: state.app_version.clone(),
    })
}

pub struct HookServer {
    pub port: u16,
    handle: tokio::task::JoinHandle<()>,
}

impl HookServer {
    pub fn stop(self) {
        self.handle.abort();
    }
}

/// 在指定端口启动 HTTP 服务；端口占用时直接返回错误。
pub async fn serve_on(state: Arc<SharedState>, port: u16) -> Result<HookServer, String> {
    let app = router(state.clone());
    let addr: SocketAddr = format!("127.0.0.1:{port}")
        .parse()
        .map_err(|e| format!("端口非法: {e}"))?;
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .map_err(|e| format!("端口 {port} 无法使用: {e}"))?;
    let handle = tokio::spawn(async move {
        if let Err(e) = axum::serve(listener, app).await {
            tracing::error!(event = "hook_server_failed", port, error = %e, "Hook Server 异常退出");
        }
    });
    tracing::info!(
        event = "hook_server_started",
        port,
        bind = "127.0.0.1",
        "Hook Server 开始监听"
    );
    Ok(HookServer { port, handle })
}

/// 启动期从首选端口向后退避；最多尝试首选端口及其后 10 个端口。
pub async fn serve(state: Arc<SharedState>, preferred: u16) -> Result<HookServer, String> {
    let last = preferred.saturating_add(PORT_FALLBACK_ATTEMPTS);
    for port in preferred..=last {
        match serve_on(state.clone(), port).await {
            Ok(server) => return Ok(server),
            Err(e) => {
                tracing::warn!(event = "hook_server_port_fallback", port, error = %e, "端口不可用，尝试下一端口")
            }
        }
    }
    Err(format!("端口 {preferred}~{last} 全部被占用"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::{Request, StatusCode as HttpStatus};
    use http_body_util::BodyExt;
    use tower::ServiceExt;

    fn test_state() -> Arc<SharedState> {
        let state = SharedState::new("test", || 1000);
        // 挂一个最小主题（hold_ms 查询用）
        let theme = serde_json::from_str::<ThemeFile>(
            r#"{"theme":{"name":"t","version":1},
                "scenes":{"s":{"leds":[null,null,null]}},
                "states":{"SUCCESS":{"scene":"s","hold_ms":5000},"WORKING":{"scene":"s"}}}"#,
        )
        .unwrap();
        *state.theme.write().unwrap() = Some(theme);
        state
    }

    async fn post_json(
        app: &Router,
        path: &str,
        body: &str,
        token: Option<&str>,
    ) -> (HttpStatus, serde_json::Value) {
        let mut builder = Request::builder()
            .method("POST")
            .uri(path)
            .header("content-type", "application/json");
        if let Some(t) = token {
            builder = builder.header("authorization", format!("Bearer {t}"));
        }
        let resp = app
            .clone()
            .oneshot(builder.body(Body::from(body.to_string())).unwrap())
            .await
            .unwrap();
        let status = resp.status();
        let bytes = resp.into_body().collect().await.unwrap().to_bytes();
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(serde_json::json!({})),
        )
    }

    #[tokio::test]
    async fn hook_applies_state() {
        let app = router(test_state());
        let (status, json) = post_json(
            &app,
            "/hook",
            r#"{"source":"claude-code","event":"state_change","state":"WORKING"}"#,
            None,
        )
        .await;
        assert_eq!(status, HttpStatus::OK);
        assert_eq!(json["ok"], true);
        assert_eq!(json["applied"], true);
        // 幂等：相同 source+state 第二次 applied=false
        let (_, json) = post_json(
            &app,
            "/hook",
            r#"{"source":"claude-code","event":"state_change","state":"WORKING"}"#,
            None,
        )
        .await;
        assert_eq!(json["applied"], false);
    }

    #[tokio::test]
    async fn scoped_hooks_keep_ownership_across_turns_and_compile_the_default_theme() {
        let now = Arc::new(AtomicU64::new(1000));
        let clock = now.clone();
        let shared = SharedState::new("test", move || clock.load(Ordering::Relaxed));
        *shared.theme.write().unwrap() = crate::theme::load_builtin("default");
        *shared.token.write().unwrap() = Some("isolated".into());
        let mut scenes = shared.outbound_rx();
        let app = router(shared.clone());
        for (session, policy, state, applied) in [
            // 没有持有者时，配对事件不能自行接管，正在运行的模型调用可以。
            ("A", "current", "SUCCESS", false),
            ("A", "current", "WAITING", false),
            ("A", "current", "WORKING", false),
            ("", "resume", "WORKING", false),
            ("C", "resume", "WORKING", true),
            ("A", "claim", "WORKING", true),
            ("A", "claim", "WORKING", false),
            ("B", "claim", "WORKING", true),
            ("B", "current", "WAITING", true),
            // A 的后续模型调用、工具回调和各类 Stop 均不能覆盖 B 的提问。
            ("A", "resume", "WORKING", false),
            ("A", "resume", "WORKING", false),
            ("A", "current", "WAITING", false),
            ("A", "current", "WORKING", false),
            ("A", "current", "SUCCESS", false),
            ("A", "current", "IDLE", false),
            ("A", "current", "ERROR", false),
            ("B", "current", "WORKING", true),
            ("B", "current", "SUCCESS", true),
            // 下一轮即使没有重新编号，当前持有者仍可工作。
            ("B", "resume", "WORKING", true),
            ("B", "current", "SUCCESS", true),
            ("A", "resume", "WORKING", false),
        ] {
            let before = shared.arbiter.read().unwrap().current().clone();
            let body = serde_json::json!({
                "source": "antigravity", "event": "state_change", "session": session,
                "state": state, "meta": { "sessionPolicy": policy }
            });
            let (status, response) =
                post_json(&app, "/hook", &body.to_string(), Some("isolated")).await;
            assert_eq!(status, HttpStatus::OK);
            assert_eq!(response["applied"], applied);
            if applied {
                let outbound = scenes.try_recv().unwrap();
                assert_eq!(outbound.state, state);
                assert_eq!(outbound.scene, engine::compile_current(&shared).unwrap());
                if state == "SUCCESS" {
                    assert!(outbound.scene.buzzer.segments.is_empty());
                }
                assert_eq!(
                    shared.arbiter.read().unwrap().current().session.as_deref(),
                    Some(session)
                );
            } else {
                assert_eq!(*shared.arbiter.read().unwrap().current(), before);
            }
            assert!(scenes.try_recv().is_err());
        }
        now.store(5999, Ordering::Relaxed);
        let late = r#"{"source":"antigravity","event":"state_change","state":"WORKING","session":"A","meta":{"sessionPolicy":"resume"}}"#;
        let (_, ignored) = post_json(&app, "/hook", late, Some("isolated")).await;
        assert_eq!(ignored["applied"], false);
        assert!(scenes.try_recv().is_err());
        assert!(shared.tick().is_none());
        now.store(6000, Ordering::Relaxed);
        assert_eq!(shared.tick().unwrap().state, "WAITING");
        assert_eq!(scenes.try_recv().unwrap().state, "WAITING");

        // A 的真实首次调用可接管。换成其他工具后，同名会话的迟到事件也被拒绝。
        let first = r#"{"source":"antigravity","event":"state_change","state":"WORKING","session":"A","meta":{"sessionPolicy":"claim"}}"#;
        let (_, result) = post_json(&app, "/hook", first, Some("isolated")).await;
        assert_eq!(result["applied"], true);
        assert!(engine::process_event(&shared, "codex", "WORKING", Some("B"), None).unwrap());
        let stop = r#"{"source":"antigravity","event":"state_change","state":"IDLE","session":"B","meta":{"sessionPolicy":"current"}}"#;
        let (_, result) = post_json(&app, "/hook", stop, Some("isolated")).await;
        assert_eq!(result["applied"], false);
        let next = r#"{"source":"antigravity","event":"state_change","state":"WORKING","session":"B","meta":{"sessionPolicy":"claim"}}"#;
        let (_, result) = post_json(&app, "/hook", next, Some("isolated")).await;
        assert_eq!(result["applied"], true);
    }

    #[tokio::test]
    async fn hook_rejects_bad_requests() {
        let app = router(test_state());
        // 坏事件类型
        let (status, _) = post_json(
            &app,
            "/hook",
            r#"{"source":"x","event":"weird","state":"WORKING"}"#,
            None,
        )
        .await;
        assert_eq!(status, HttpStatus::BAD_REQUEST);
        // 非法状态名
        let (status, _) = post_json(
            &app,
            "/hook",
            r#"{"source":"x","event":"state_change","state":"BAD NAME!"}"#,
            None,
        )
        .await;
        assert_eq!(status, HttpStatus::BAD_REQUEST);
        // 缺字段 → axum 默认 Json 反序列化失败返回 422
        let (status, _) = post_json(&app, "/hook", r#"{"source":"x"}"#, None).await;
        assert_eq!(status, HttpStatus::UNPROCESSABLE_ENTITY);
    }

    #[tokio::test]
    async fn token_auth() {
        let state = test_state();
        *state.token.write().unwrap() = Some("secret".into());
        let app = router(state);
        // 无 token → 401
        let (status, _) = post_json(
            &app,
            "/hook",
            r#"{"source":"x","event":"state_change","state":"WORKING"}"#,
            None,
        )
        .await;
        assert_eq!(status, HttpStatus::UNAUTHORIZED);
        // 错误 token → 401
        let (status, _) = post_json(
            &app,
            "/hook",
            r#"{"source":"x","event":"state_change","state":"WORKING"}"#,
            Some("wrong"),
        )
        .await;
        assert_eq!(status, HttpStatus::UNAUTHORIZED);
        // 正确 token → 200
        let (status, json) = post_json(
            &app,
            "/hook",
            r#"{"source":"x","event":"state_change","state":"WORKING"}"#,
            Some("secret"),
        )
        .await;
        assert_eq!(status, HttpStatus::OK);
        assert_eq!(json["applied"], true);
    }

    #[tokio::test]
    async fn status_and_health() {
        let app = router(test_state());
        let resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/status")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), HttpStatus::OK);
        let bytes = resp.into_body().collect().await.unwrap().to_bytes();
        let json: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(json["service"]["version"], "test");
        assert_eq!(json["business"]["state"], "IDLE");
        assert_eq!(json["device"]["reconnecting"], false);

        let resp = app
            .oneshot(
                Request::builder()
                    .uri("/api/health")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), HttpStatus::OK);
    }

    #[tokio::test]
    async fn serves_openapi_and_swagger_ui() {
        let app = router(test_state());
        let resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/openapi.json")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), HttpStatus::OK);
        assert_eq!(
            resp.headers().get("content-type").unwrap(),
            "application/json"
        );
        let bytes = resp.into_body().collect().await.unwrap().to_bytes();
        let spec: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(spec["openapi"], "3.1.0");
        for path in ["/hook", "/api/status", "/api/health"] {
            assert!(spec["paths"].get(path).is_some(), "OpenAPI 缺少 {path}");
        }
        assert_eq!(
            spec["components"]["securitySchemes"]["bearerAuth"]["scheme"],
            "bearer"
        );
        assert_eq!(spec["servers"][0]["url"], "/");

        let hook = &spec["components"]["schemas"]["HookRequest"];
        assert!(hook["properties"]["source"]["description"]
            .as_str()
            .is_some_and(|value| !value.is_empty()));
        assert_eq!(hook["properties"]["source"]["pattern"], "^[A-Za-z0-9_-]+$");
        assert_eq!(hook["properties"]["source"]["maxLength"], 64);
        assert!(hook["properties"]["meta"]["description"]
            .as_str()
            .unwrap()
            .contains("sessionPolicy"));

        let service = &spec["components"]["schemas"]["ServiceSnapshot"];
        assert!(service["properties"].get("tokenEnabled").is_some());
        assert!(service["properties"].get("token_enabled").is_none());
        assert!(service["properties"]["tokenEnabled"]["description"]
            .as_str()
            .is_some_and(|value| !value.is_empty()));

        let health = &spec["components"]["schemas"]["HealthResponse"];
        for field in ["ok", "version"] {
            assert!(health["properties"][field]["description"]
                .as_str()
                .is_some_and(|value| !value.is_empty()));
        }

        let resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/docs/")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), HttpStatus::OK);
        let bytes = resp.into_body().collect().await.unwrap().to_bytes();
        let html = std::str::from_utf8(&bytes).unwrap();
        assert!(!html.contains("unpkg.com"));

        let resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/docs/swagger-initializer.js")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), HttpStatus::OK);
        let bytes = resp.into_body().collect().await.unwrap().to_bytes();
        let initializer = std::str::from_utf8(&bytes).unwrap();
        assert!(initializer.contains("/openapi.json"));
        assert!(!initializer.contains("unpkg.com"));

        let resp = app
            .oneshot(
                Request::builder()
                    .uri("/docs/swagger-ui.css")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), HttpStatus::OK);
        assert!(resp.headers()["content-type"]
            .to_str()
            .unwrap()
            .starts_with("text/css"));
    }

    #[tokio::test]
    async fn port_fallback() {
        let blocker = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let occupied = blocker.local_addr().unwrap().port();
        let state = test_state();
        let server = serve(state.clone(), occupied).await.unwrap();
        assert_eq!(server.port, occupied + 1);
        server.stop();
        drop(blocker);
    }

    #[test]
    fn name_validation() {
        assert!(valid_name("claude-code"));
        assert!(valid_name("a_b-1"));
        assert!(!valid_name(""));
        assert!(!valid_name("bad name"));
        assert!(!valid_name(&"x".repeat(65)));
    }
}
